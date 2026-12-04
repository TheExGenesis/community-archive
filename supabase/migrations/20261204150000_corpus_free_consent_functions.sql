-- Consent and delete-my-data functions that keep working without the
-- PostgreSQL tweet corpus, and member tweet deletions that reach ClickHouse.
--
-- 1. tombstone_policy_account, delete_user_archive and delete_single_archive
--    touch each corpus relation (tweets, likes, liked_tweets, user_mentions,
--    mentioned_users, conversations, tweet_urls, tweet_media, quote_tweets,
--    retweets, followers, following, private.tweet_user) only through
--    to_regclass-guarded dynamic SQL. While a relation exists they delete or
--    tombstone exactly the rows they did before; once it is dropped (or moved
--    out of its schema) the statement is skipped. Policy state, app state and
--    the ClickHouse likes/follows purge request are written in both states.
--
-- 2. delete_own_tweets no longer needs public.tweets. It records each
--    requested ID in private.member_tweet_deletions (durable app state), deletes
--    the member's own PostgreSQL rows while the corpus exists, and enqueues a
--    'tweets' request on private.archive_clickhouse_graph_purge. The archive
--    processor drains it by writing content-free tombstone versions for the
--    tweets whose current ClickHouse owner is the requesting account.
--
-- 3. Read helpers: public.own_tweet_deletion_ids (signed-in member, own
--    requests only) hides a deleted tweet from the settings list before the
--    processor runs; public.policy_deleted_tweet_ids (service_role) is the
--    per-tweet policy contract for ingestion writers.

-- ---------------------------------------------------------------------------
-- Durable record of member tweet deletion requests.

CREATE TABLE IF NOT EXISTS "private"."member_tweet_deletions" (
    "account_id" "text" NOT NULL,
    "tweet_id" "text" NOT NULL,
    "source" "text" NOT NULL,
    "requested_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_requested_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "member_tweet_deletions_pkey" PRIMARY KEY ("account_id", "tweet_id"),
    CONSTRAINT "member_tweet_deletions_account_id_check" CHECK (("account_id" ~ '^(0|[1-9][0-9]{0,19})$'::"text")),
    CONSTRAINT "member_tweet_deletions_tweet_id_check" CHECK (("tweet_id" ~ '^(0|[1-9][0-9]{0,19})$'::"text")),
    CONSTRAINT "member_tweet_deletions_source_check" CHECK (("source" = ANY (ARRAY['delete_own_tweets'::"text", 'operator_backfill'::"text"])))
);
ALTER TABLE "private"."member_tweet_deletions" OWNER TO "postgres";
ALTER TABLE "private"."member_tweet_deletions" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "private"."member_tweet_deletions" FROM PUBLIC, "anon", "authenticated", "readclient", "service_role";
COMMENT ON TABLE "private"."member_tweet_deletions" IS 'Content-free record of tweets a member asked to delete (account_id, tweet_id). Authoritative per-tweet deletion policy: kept after the ClickHouse purge so writers can refuse re-ingestion.';

CREATE INDEX IF NOT EXISTS "member_tweet_deletions_tweet_id_idx"
ON "private"."member_tweet_deletions" ("tweet_id");

-- ---------------------------------------------------------------------------
-- The ClickHouse purge outbox also carries tweet-ID purges.

ALTER TABLE "private"."archive_clickhouse_graph_purge"
  ADD COLUMN IF NOT EXISTS "tweet_ids" "text"[] DEFAULT '{}'::"text"[] NOT NULL;

ALTER TABLE "private"."archive_clickhouse_graph_purge"
  DROP CONSTRAINT IF EXISTS "archive_clickhouse_graph_purge_scope_check";
ALTER TABLE "private"."archive_clickhouse_graph_purge"
  ADD CONSTRAINT "archive_clickhouse_graph_purge_scope_check" CHECK (((("purge_scope" = 'account'::"text") AND ("archive_upload_id" IS NULL) AND ("reason" = ANY (ARRAY['delete_user_archive'::"text", 'policy_tombstone'::"text"])) AND (cardinality("tweet_ids") = 0)) OR (("purge_scope" = 'archive_upload'::"text") AND ("archive_upload_id" IS NOT NULL) AND ("reason" = 'delete_single_archive'::"text") AND (cardinality("tweet_ids") = 0)) OR (("purge_scope" = 'tweets'::"text") AND ("archive_upload_id" IS NULL) AND ("reason" = ANY (ARRAY['delete_own_tweets'::"text", 'operator_backfill'::"text"])) AND (cardinality("tweet_ids") >= 1) AND (cardinality("tweet_ids") <= 100))));
ALTER TABLE "private"."archive_clickhouse_graph_purge"
  DROP CONSTRAINT IF EXISTS "archive_clickhouse_graph_purge_tweet_ids_check";
ALTER TABLE "private"."archive_clickhouse_graph_purge"
  ADD CONSTRAINT "archive_clickhouse_graph_purge_tweet_ids_check" CHECK (((array_position("tweet_ids", NULL::"text") IS NULL) AND ((cardinality("tweet_ids") = 0) OR (array_to_string("tweet_ids", ','::"text") ~ '^((0|[1-9][0-9]{0,19}),)*(0|[1-9][0-9]{0,19})$'::"text"))));

-- A tweet purge that exhausts its retries stops in 'failed' (the processor
-- backs off, then gives up), so a stuck row can no longer be retried forever.
ALTER TABLE "private"."archive_clickhouse_graph_purge"
  DROP CONSTRAINT IF EXISTS "archive_clickhouse_graph_purge_state_check";
ALTER TABLE "private"."archive_clickhouse_graph_purge"
  ADD CONSTRAINT "archive_clickhouse_graph_purge_state_check" CHECK ((("purge_state" = ANY (ARRAY['pending'::"text", 'completed'::"text"])) OR (("purge_state" = 'failed'::"text") AND ("purge_scope" = 'tweets'::"text"))));

-- delete_own_tweets counts an account's recent requests through this index.
CREATE INDEX IF NOT EXISTS "archive_clickhouse_graph_purge_tweet_requests_idx"
ON "private"."archive_clickhouse_graph_purge" ("account_id", "queued_at")
WHERE ("purge_scope" = 'tweets'::"text");

COMMENT ON TABLE "private"."archive_clickhouse_graph_purge" IS 'Content-free outbox of ClickHouse deletions: archive likes/follows (account and archive_upload scopes) and member tweet deletions (tweets scope, tweet IDs only); drained by the archive processor.';

-- ---------------------------------------------------------------------------
-- Queue a ClickHouse tweet tombstone request.

CREATE OR REPLACE FUNCTION private.enqueue_clickhouse_tweet_purge(
  p_account_id text,
  p_tweet_ids text[],
  p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_chunk text[];
  v_offset integer := 0;
  v_tweet_ids text[];
BEGIN
  IF p_account_id IS NULL
     OR p_account_id !~ '^(0|[1-9][0-9]{0,19})$'
     OR p_account_id::numeric > 18446744073709551615 THEN
    RAISE EXCEPTION 'a numeric account ID is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT candidate ORDER BY candidate), ARRAY[]::text[])
  INTO v_tweet_ids
  FROM unnest(p_tweet_ids) AS requested(candidate)
  WHERE candidate IS NOT NULL;

  IF cardinality(v_tweet_ids) = 0 THEN
    RETURN;
  END IF;

  -- One request carries at most 100 IDs; never wait for a lock here.
  WHILE v_offset < cardinality(v_tweet_ids) LOOP
    v_chunk := v_tweet_ids[v_offset + 1 : v_offset + 100];
    INSERT INTO private.archive_clickhouse_graph_purge (
      purge_scope,
      account_id,
      archive_upload_id,
      reason,
      tweet_ids
    ) VALUES (
      'tweets',
      p_account_id,
      NULL,
      p_reason,
      v_chunk
    );
    v_offset := v_offset + 100;
  END LOOP;
END;
$$;

ALTER FUNCTION private.enqueue_clickhouse_tweet_purge(text, text[], text)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION private.enqueue_clickhouse_tweet_purge(text, text[], text)
  FROM PUBLIC, anon, authenticated, readclient, service_role;

-- ---------------------------------------------------------------------------
-- Per-tweet deletion policy for ingestion writers.

CREATE OR REPLACE FUNCTION public.policy_deleted_tweet_ids(p_tweet_ids text[])
RETURNS TABLE (tweet_id text, account_id text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- A writer refuses (or tombstones) a tweet when its author matches the
  -- account that asked for the deletion. The writer compares the author; this
  -- function never decides ownership by tweet ID alone.
  SELECT deletion.tweet_id, deletion.account_id
  FROM private.member_tweet_deletions AS deletion
  WHERE deletion.tweet_id = ANY(p_tweet_ids)
  ORDER BY deletion.tweet_id, deletion.account_id;
$$;

ALTER FUNCTION public.policy_deleted_tweet_ids(text[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.policy_deleted_tweet_ids(text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.policy_deleted_tweet_ids(text[])
  TO service_role;

-- ---------------------------------------------------------------------------
-- The signed-in member's own deletion requests among the given IDs.

CREATE OR REPLACE FUNCTION public.own_tweet_deletion_ids(p_tweet_ids text[])
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET statement_timeout TO '10s'
SET search_path = ''
AS $$
DECLARE
  v_provider_id text := NULLIF(auth.jwt()->'app_metadata'->>'provider_id', '');
BEGIN
  IF auth.uid() IS NULL OR v_provider_id IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'A linked Twitter account is required';
  END IF;

  IF COALESCE(cardinality(p_tweet_ids), 0) > 200 THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'At most 200 tweet IDs can be checked at once';
  END IF;

  RETURN COALESCE((
    SELECT array_agg(deletion.tweet_id ORDER BY deletion.tweet_id)
    FROM private.member_tweet_deletions AS deletion
    WHERE deletion.account_id = v_provider_id
      AND deletion.tweet_id = ANY(p_tweet_ids)
  ), ARRAY[]::text[]);
END;
$$;

ALTER FUNCTION public.own_tweet_deletion_ids(text[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.own_tweet_deletion_ids(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.own_tweet_deletion_ids(text[]) TO authenticated, service_role;

COMMENT ON FUNCTION public.own_tweet_deletion_ids(text[]) IS 'Returns which of the given tweet IDs the signed-in member (app_metadata.provider_id) has asked to delete.';

-- ---------------------------------------------------------------------------
-- Member tweet deletion.

CREATE OR REPLACE FUNCTION "public"."delete_own_tweets"("p_tweet_ids" "text"[]) RETURNS TABLE("deleted_tweets" integer, "deleted_conversations" integer, "deleted_tweet_media" integer, "deleted_user_mentions" integer, "deleted_tweet_urls" integer, "deleted_private_tweet_user" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "statement_timeout" TO '30s'
    SET "search_path" TO ''
    AS $$
DECLARE
  v_provider_id text;
  v_tweet_ids text[];
  v_owned_ids text[] := ARRAY[]::text[];
  v_conflict boolean := false;
  v_deleted_conversations integer := 0;
  v_deleted_tweet_media integer := 0;
  v_deleted_user_mentions integer := 0;
  v_deleted_tweet_urls integer := 0;
  v_deleted_private_tweet_user integer := 0;
BEGIN
  v_provider_id := nullif(auth.jwt()->'app_metadata'->>'provider_id', '');

  IF auth.uid() IS NULL
     OR v_provider_id IS NULL
     OR v_provider_id !~ '^(0|[1-9][0-9]{0,19})$' THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'A linked Twitter account is required';
  END IF;

  SELECT array_agg(tweet_id ORDER BY tweet_id)
  INTO v_tweet_ids
  FROM (
    SELECT DISTINCT btrim(candidate) AS tweet_id
    FROM unnest(p_tweet_ids) AS requested(candidate)
    WHERE candidate IS NOT NULL AND btrim(candidate) <> ''
  ) normalized;

  IF coalesce(cardinality(v_tweet_ids), 0) = 0 THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'At least one tweet ID is required';
  END IF;

  IF cardinality(v_tweet_ids) > 100 THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'At most 100 tweets can be deleted at once';
  END IF;

  -- Per-account daily cap: 50 requests (5,000 tweets) in any 24 hours. IDs
  -- that are not the member's cannot touch another account, but every
  -- request still grows the deletion record and the purge queue. The lock
  -- serializes one account's concurrent calls so the count holds.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('delete_own_tweets:' || v_provider_id, 0)
  );
  IF (
    SELECT count(*)
    FROM private.archive_clickhouse_graph_purge AS purge
    WHERE purge.purge_scope = 'tweets'
      AND purge.account_id = v_provider_id
      AND purge.reason = 'delete_own_tweets'
      AND purge.queued_at > now() - interval '24 hours'
  ) >= 50 THEN
    RAISE EXCEPTION USING
      ERRCODE = '54000',
      MESSAGE = 'Daily deletion limit reached: at most 5,000 tweets in 24 hours. Please try again tomorrow.';
  END IF;

  -- Tweet IDs are unsigned 64-bit integers everywhere a deletion can reach.
  IF EXISTS (
    SELECT 1
    FROM unnest(v_tweet_ids) AS requested(tweet_id)
    WHERE requested.tweet_id !~ '^(0|[1-9][0-9]{0,19})$'
       OR requested.tweet_id::numeric > 18446744073709551615
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'One or more tweets cannot be deleted';
  END IF;

  -- While the PostgreSQL corpus exists, refuse the whole request if any ID
  -- belongs to another account there (the generic error discloses nothing).
  -- An ID PostgreSQL does not hold is accepted: ClickHouse holds tweets
  -- PostgreSQL never received, and the ClickHouse purge tombstones a tweet
  -- only when its current owner there is this account.
  IF to_regclass('public.tweets') IS NOT NULL THEN
    EXECUTE
      'SELECT EXISTS ('
      '  SELECT 1 FROM public.tweets AS tweet'
      '  WHERE tweet.tweet_id = ANY($1) AND tweet.account_id IS DISTINCT FROM $2'
      '), COALESCE(('
      '  SELECT array_agg(tweet.tweet_id ORDER BY tweet.tweet_id)'
      '  FROM public.tweets AS tweet'
      '  WHERE tweet.tweet_id = ANY($1) AND tweet.account_id = $2'
      '), ARRAY[]::text[])'
    INTO v_conflict, v_owned_ids
    USING v_tweet_ids, v_provider_id;

    IF v_conflict THEN
      RAISE EXCEPTION USING
        ERRCODE = '42501',
        MESSAGE = 'One or more tweets cannot be deleted';
    END IF;
  END IF;

  -- The durable record outlives the corpus and the ClickHouse purge.
  INSERT INTO private.member_tweet_deletions (account_id, tweet_id, source)
  SELECT v_provider_id, requested.tweet_id, 'delete_own_tweets'
  FROM unnest(v_tweet_ids) AS requested(tweet_id)
  ON CONFLICT (account_id, tweet_id) DO UPDATE
  SET last_requested_at = now();

  PERFORM private.enqueue_clickhouse_tweet_purge(
    v_provider_id, v_tweet_ids, 'delete_own_tweets'
  );

  -- PostgreSQL copies, while they exist: the same tables delete_tweets
  -- cleared, limited to rows this account owns.
  IF cardinality(v_owned_ids) > 0 THEN
    IF to_regclass('public.conversations') IS NOT NULL THEN
      EXECUTE 'DELETE FROM public.conversations WHERE tweet_id = ANY($1)'
      USING v_owned_ids;
      GET DIAGNOSTICS v_deleted_conversations = ROW_COUNT;
    END IF;
    IF to_regclass('public.tweet_media') IS NOT NULL THEN
      EXECUTE 'DELETE FROM public.tweet_media WHERE tweet_id = ANY($1)'
      USING v_owned_ids;
      GET DIAGNOSTICS v_deleted_tweet_media = ROW_COUNT;
    END IF;
    IF to_regclass('public.user_mentions') IS NOT NULL THEN
      EXECUTE 'DELETE FROM public.user_mentions WHERE tweet_id = ANY($1)'
      USING v_owned_ids;
      GET DIAGNOSTICS v_deleted_user_mentions = ROW_COUNT;
    END IF;
    IF to_regclass('public.tweet_urls') IS NOT NULL THEN
      EXECUTE 'DELETE FROM public.tweet_urls WHERE tweet_id = ANY($1)'
      USING v_owned_ids;
      GET DIAGNOSTICS v_deleted_tweet_urls = ROW_COUNT;
    END IF;
    IF to_regclass('private.tweet_user') IS NOT NULL THEN
      EXECUTE 'DELETE FROM private.tweet_user WHERE tweet_id = ANY($1)'
      USING v_owned_ids;
      GET DIAGNOSTICS v_deleted_private_tweet_user = ROW_COUNT;
    END IF;
    EXECUTE 'DELETE FROM public.tweets WHERE tweet_id = ANY($1) AND account_id = $2'
    USING v_owned_ids, v_provider_id;
  END IF;

  -- deleted_tweets counts recorded deletions (every requested ID), so the
  -- settings page's per-batch check holds with or without the corpus; the
  -- other columns count PostgreSQL rows removed (0 once the corpus is gone).
  RETURN QUERY SELECT
    cardinality(v_tweet_ids),
    v_deleted_conversations,
    v_deleted_tweet_media,
    v_deleted_user_mentions,
    v_deleted_tweet_urls,
    v_deleted_private_tweet_user;
END;
$$;

ALTER FUNCTION "public"."delete_own_tweets"("p_tweet_ids" "text"[]) OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."delete_own_tweets"("p_tweet_ids" "text"[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."delete_own_tweets"("p_tweet_ids" "text"[]) FROM "anon";
GRANT EXECUTE ON FUNCTION "public"."delete_own_tweets"("p_tweet_ids" "text"[]) TO "authenticated";
GRANT EXECUTE ON FUNCTION "public"."delete_own_tweets"("p_tweet_ids" "text"[]) TO "service_role";

COMMENT ON FUNCTION "public"."delete_own_tweets"("p_tweet_ids" "text"[]) IS 'Records deletion of up to 100 of the signed-in member''s tweets (app_metadata.provider_id), removes their PostgreSQL copies while the corpus exists, and queues a ClickHouse tombstone that applies only to tweets owned by that account.';

-- ---------------------------------------------------------------------------
-- Delete-my-data: whole account.

CREATE OR REPLACE FUNCTION "public"."delete_user_archive"("p_account_id" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "statement_timeout" TO '20min'
    SET "search_path" TO ''
    AS $_$
DECLARE
    v_archive_upload_ids BIGINT[];
    v_provider_id TEXT;
    v_has_tweets BOOLEAN := to_regclass('public.tweets') IS NOT NULL;
    v_tweet_child TEXT;
    v_edge_table TEXT;
BEGIN
    -- Get provider_id from JWT
    SELECT ((auth.jwt()->'app_metadata'->>'provider_id')::text) INTO v_provider_id;

    -- Verify the JWT provider_id matches the account_id being deleted, unless
    -- the caller is service_role or a direct postgres session. current_role is
    -- always the owner inside SECURITY DEFINER, so identify the caller from the
    -- request JWT that PostgREST sets on every request instead.
    IF NOT (
           COALESCE(auth.jwt()->>'role', '') = 'service_role'
           OR (COALESCE(auth.jwt(), '{}'::jsonb) = '{}'::jsonb AND session_user = 'postgres')
       ) AND
       (v_provider_id IS NULL OR v_provider_id IS DISTINCT FROM p_account_id) THEN
        RAISE EXCEPTION 'Unauthorized: provider_id % does not match account_id %', v_provider_id, p_account_id;
    END IF;

    SELECT ARRAY_AGG(id) INTO v_archive_upload_ids
    FROM public.archive_upload
    WHERE account_id = p_account_id;

    BEGIN
        -- Corpus relations are optional: each statement runs only while its
        -- relation exists, in the order the foreign keys require.
        IF v_has_tweets THEN
            FOREACH v_tweet_child IN ARRAY ARRAY[
                'conversations', 'tweet_media', 'user_mentions', 'tweet_urls'
            ] LOOP
                IF to_regclass('public.' || v_tweet_child) IS NOT NULL THEN
                    EXECUTE format(
                        'DELETE FROM public.%I WHERE tweet_id IN ('
                        'SELECT tweet_id FROM public.tweets '
                        'WHERE archive_upload_id = ANY($1) OR account_id = $2)',
                        v_tweet_child
                    ) USING v_archive_upload_ids, p_account_id;
                END IF;
            END LOOP;

            EXECUTE
                'DELETE FROM public.tweets '
                'WHERE archive_upload_id = ANY($1) OR account_id = $2'
            USING v_archive_upload_ids, p_account_id;
        END IF;

        FOREACH v_edge_table IN ARRAY ARRAY['likes', 'followers', 'following'] LOOP
            IF to_regclass('public.' || v_edge_table) IS NOT NULL THEN
                EXECUTE format(
                    'DELETE FROM public.%I '
                    'WHERE archive_upload_id = ANY($1) OR account_id = $2',
                    v_edge_table
                ) USING v_archive_upload_ids, p_account_id;
            END IF;
        END LOOP;

        DELETE FROM public.all_profile WHERE account_id = p_account_id;

        -- Delete any remaining tweet_media referencing these archive_uploads
        -- (catches orphaned rows not covered by the tweet_id-based delete above)
        IF to_regclass('public.tweet_media') IS NOT NULL THEN
            EXECUTE 'DELETE FROM public.tweet_media WHERE archive_upload_id = ANY($1)'
            USING v_archive_upload_ids;
        END IF;

        DELETE FROM public.archive_upload WHERE id = ANY(v_archive_upload_ids);

        -- Delete from ca_autorefresh before deleting account
        DELETE FROM ca_autorefresh.account_refresh_log WHERE account_id = p_account_id;

        DELETE FROM public.all_account WHERE account_id = p_account_id;

        -- ClickHouse keeps archive likes and follows; the archive processor
        -- removes them once this request is drained (see
        -- private.archive_clickhouse_graph_purge).
        PERFORM private.enqueue_archive_clickhouse_graph_purge(
            'account', p_account_id, NULL, 'delete_user_archive'
        );
    EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE 'Error deleting archives for account %: %', p_account_id, SQLERRM;
        RAISE;
    END;
END;
$_$;

ALTER FUNCTION "public"."delete_user_archive"("p_account_id" "text") OWNER TO "postgres";
-- Archive-delete functions: not callable by anon (#372).
REVOKE EXECUTE ON FUNCTION "public"."delete_user_archive"("p_account_id" "text") FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."delete_user_archive"("p_account_id" "text") TO "authenticated", "service_role";

-- ---------------------------------------------------------------------------
-- Delete-my-data: one archive upload.

CREATE OR REPLACE FUNCTION "public"."delete_single_archive"("p_account_id" "text", "p_archive_upload_id" bigint) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "statement_timeout" TO '20min'
    SET "search_path" TO ''
    AS $_$
DECLARE
    v_provider_id TEXT;
    v_owner_account_id TEXT;
    v_has_tweets BOOLEAN := to_regclass('public.tweets') IS NOT NULL;
    v_tweet_child TEXT;
    v_edge_table TEXT;
BEGIN
    -- Get provider_id from JWT
    SELECT ((auth.jwt()->'app_metadata'->>'provider_id')::text) INTO v_provider_id;

    -- Verify the JWT provider_id matches the account_id being deleted, unless
    -- the caller is service_role or a direct postgres session. current_role is
    -- always the owner inside SECURITY DEFINER, so identify the caller from the
    -- request JWT that PostgREST sets on every request instead.
    IF NOT (
           COALESCE(auth.jwt()->>'role', '') = 'service_role'
           OR (COALESCE(auth.jwt(), '{}'::jsonb) = '{}'::jsonb AND session_user = 'postgres')
       ) AND
       (v_provider_id IS NULL OR v_provider_id IS DISTINCT FROM p_account_id) THEN
        RAISE EXCEPTION 'Unauthorized: provider_id % does not match account_id %', v_provider_id, p_account_id;
    END IF;

    -- Verify the archive_upload belongs to this account
    SELECT account_id INTO v_owner_account_id
    FROM public.archive_upload
    WHERE id = p_archive_upload_id;

    IF v_owner_account_id IS NULL THEN
        RAISE EXCEPTION 'Archive upload % not found', p_archive_upload_id;
    END IF;

    IF v_owner_account_id != p_account_id THEN
        RAISE EXCEPTION 'Archive upload % does not belong to account %', p_archive_upload_id, p_account_id;
    END IF;

    BEGIN
        -- Corpus relations are optional: each statement runs only while its
        -- relation exists, in the order the foreign keys require.
        IF v_has_tweets THEN
            FOREACH v_tweet_child IN ARRAY ARRAY[
                'conversations', 'tweet_media', 'user_mentions', 'tweet_urls'
            ] LOOP
                IF to_regclass('public.' || v_tweet_child) IS NOT NULL THEN
                    EXECUTE format(
                        'DELETE FROM public.%I WHERE tweet_id IN ('
                        'SELECT tweet_id FROM public.tweets '
                        'WHERE archive_upload_id = $1)',
                        v_tweet_child
                    ) USING p_archive_upload_id;
                END IF;
            END LOOP;

            EXECUTE 'DELETE FROM public.tweets WHERE archive_upload_id = $1'
            USING p_archive_upload_id;
        END IF;

        FOREACH v_edge_table IN ARRAY ARRAY['likes', 'followers', 'following'] LOOP
            IF to_regclass('public.' || v_edge_table) IS NOT NULL THEN
                EXECUTE format(
                    'DELETE FROM public.%I WHERE archive_upload_id = $1',
                    v_edge_table
                ) USING p_archive_upload_id;
            END IF;
        END LOOP;

        -- Delete any remaining tweet_media referencing this archive_upload
        IF to_regclass('public.tweet_media') IS NOT NULL THEN
            EXECUTE 'DELETE FROM public.tweet_media WHERE archive_upload_id = $1'
            USING p_archive_upload_id;
        END IF;

        -- Re-point all_profile to another archive for this account (or null if none left)
        UPDATE public.all_profile SET archive_upload_id = (
            SELECT id FROM public.archive_upload
            WHERE account_id = p_account_id AND id != p_archive_upload_id
            ORDER BY created_at DESC LIMIT 1
        ) WHERE archive_upload_id = p_archive_upload_id;

        -- Delete the archive_upload itself
        DELETE FROM public.archive_upload WHERE id = p_archive_upload_id;

        -- Remove only this upload's ClickHouse likes and follows; edges that a
        -- retained upload also contains stay (see
        -- private.archive_clickhouse_graph_purge).
        PERFORM private.enqueue_archive_clickhouse_graph_purge(
            'archive_upload', p_account_id, p_archive_upload_id,
            'delete_single_archive'
        );
    EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE 'Error deleting archive % for account %: %', p_archive_upload_id, p_account_id, SQLERRM;
        RAISE;
    END;
END;
$_$;

ALTER FUNCTION "public"."delete_single_archive"("p_account_id" "text", "p_archive_upload_id" bigint) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."delete_single_archive"("p_account_id" "text", "p_archive_upload_id" bigint) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."delete_single_archive"("p_account_id" "text", "p_archive_upload_id" bigint) TO "authenticated", "service_role";

-- ---------------------------------------------------------------------------
-- Opt-out / admin block.

CREATE OR REPLACE FUNCTION public.tombstone_policy_account(p_account_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET statement_timeout TO '20min'
SET search_path = ''
AS $$
DECLARE
  v_provider_id text;
  v_username text;
  v_archive_upload_ids bigint[];
  v_archive_usernames text[];
  v_archive_username text;
  v_tweet_ids text[] := ARRAY[]::text[];
  v_relation text;
BEGIN
  IF p_account_id IS NULL OR BTRIM(p_account_id) = '' THEN
    RAISE EXCEPTION 'p_account_id is required';
  END IF;

  SELECT auth.jwt()->'app_metadata'->>'provider_id' INTO v_provider_id;
  IF current_role NOT IN ('postgres', 'service_role')
     AND (v_provider_id IS NULL OR v_provider_id <> p_account_id) THEN
    RAISE EXCEPTION
      'Unauthorized: provider_id % does not match account_id %',
      v_provider_id,
      p_account_id;
  END IF;

  SELECT COALESCE(
    NULLIF(BTRIM(account.username), ''),
    NULLIF(BTRIM(blocked.username), ''),
    NULLIF(BTRIM(consent.username), ''),
    NULLIF(BTRIM(archive.username), '')
  )
  INTO v_username
  FROM (SELECT p_account_id AS account_id) AS identity
  LEFT JOIN public.all_account AS account
    ON account.account_id = identity.account_id
  LEFT JOIN LATERAL (
    SELECT candidate.username
    FROM tes.blocked_scraping_users AS candidate
    WHERE candidate.account_id = identity.account_id
      AND NULLIF(BTRIM(candidate.username), '') IS NOT NULL
    LIMIT 1
  ) AS blocked ON true
  LEFT JOIN LATERAL (
    SELECT candidate.username
    FROM public.optin AS candidate
    WHERE candidate.twitter_user_id = identity.account_id
    ORDER BY candidate.updated_at DESC NULLS LAST
    LIMIT 1
  ) AS consent ON true
  LEFT JOIN LATERAL (
    SELECT candidate.username
    FROM public.archive_upload AS candidate
    WHERE candidate.account_id = identity.account_id
      AND NULLIF(BTRIM(candidate.username), '') IS NOT NULL
    ORDER BY candidate.id DESC
    LIMIT 1
  ) AS archive ON true;

  UPDATE tes.blocked_scraping_users
  SET username = v_username
  WHERE account_id = p_account_id
    AND NULLIF(BTRIM(username), '') IS NULL
    AND NULLIF(BTRIM(v_username), '') IS NOT NULL;

  SELECT COALESCE(array_agg(id), ARRAY[]::bigint[])
  INTO v_archive_upload_ids
  FROM public.archive_upload
  WHERE account_id = p_account_id;

  SELECT COALESCE(
    array_agg(DISTINCT BTRIM(username) ORDER BY BTRIM(username)),
    ARRAY[]::text[]
  )
  INTO v_archive_usernames
  FROM public.archive_upload
  WHERE account_id = p_account_id
    AND NULLIF(BTRIM(username), '') IS NOT NULL;

  -- The PostgreSQL tweet corpus is optional: every statement below that names
  -- a corpus relation runs only while that relation exists.
  IF to_regclass('public.tweets') IS NOT NULL THEN
    EXECUTE
      'SELECT COALESCE(array_agg(tweet_id), ARRAY[]::text[]) '
      'FROM public.tweets WHERE account_id = $1'
    INTO v_tweet_ids
    USING p_account_id;
  END IF;

  -- Delete only relationships authored by the blocked outer tweet. Inbound
  -- allowed quote/retweet relationships keep pointing at the tombstone ID.
  FOREACH v_relation IN ARRAY ARRAY[
    'public.conversations',
    'public.tweet_media',
    'public.user_mentions',
    'public.tweet_urls',
    'public.quote_tweets',
    'public.retweets',
    'private.tweet_user'
  ] LOOP
    IF to_regclass(v_relation) IS NOT NULL THEN
      EXECUTE 'DELETE FROM ' || v_relation || ' WHERE tweet_id = ANY($1)'
      USING v_tweet_ids;
    END IF;
  END LOOP;

  FOREACH v_relation IN ARRAY ARRAY[
    'public.likes',
    'public.followers',
    'public.following'
  ] LOOP
    IF to_regclass(v_relation) IS NOT NULL THEN
      EXECUTE 'DELETE FROM ' || v_relation
        || ' WHERE account_id = $1 OR archive_upload_id = ANY($2)'
      USING p_account_id, v_archive_upload_ids;
    END IF;
  END LOOP;

  -- Remove the account's ClickHouse likes and follows, and tombstone liked
  -- tweet text it authored, once the archive processor drains this request.
  PERFORM private.enqueue_archive_clickhouse_graph_purge(
    'account', p_account_id, NULL, 'policy_tombstone'
  );
  DELETE FROM public.all_profile WHERE account_id = p_account_id;
  DELETE FROM public.profile_settings WHERE account_id = p_account_id;
  DELETE FROM public.profile_curation WHERE account_id = p_account_id;

  -- Legacy temporary rows and digest snapshots are durable JSON copies that
  -- bypass the normalized-table tombstone triggers. Remove or replace the
  -- complete snapshot when it contains any blocked nested author.
  IF to_regclass('private.archived_temporary_data') IS NOT NULL THEN
    EXECUTE
      'DELETE FROM private.archived_temporary_data AS archived '
      'WHERE archived.originator_id = $1 '
      'OR public.policy_json_contains_blocked_author(archived.data)'
    USING p_account_id;
  END IF;

  UPDATE public.digest_editions AS edition
  SET status = 'archived',
      published_at = NULL,
      content = jsonb_build_object(
        'policy_tombstone', true,
        'stable_account_id', p_account_id
      )
  WHERE public.policy_json_contains_blocked_author(edition.content);

  UPDATE public.digest_runs AS run
  SET candidates = '[]'::jsonb,
      model_request = NULL,
      raw_response = NULL,
      parsed_output = NULL,
      events = '[]'::jsonb,
      response_id = NULL,
      error = NULL
  WHERE public.policy_json_contains_blocked_author(
    jsonb_build_array(
      run.candidates,
      run.model_request,
      run.raw_response,
      run.parsed_output
    )
  );

  -- Trend stories freeze tweet snapshots; drop any story that cites the account.
  DELETE FROM public.trend_stories AS story
  WHERE public.policy_json_contains_blocked_author(story.tweets);

  IF to_regclass('public.tweet_media') IS NOT NULL THEN
    EXECUTE
      'UPDATE public.tweet_media SET archive_upload_id = NULL '
      'WHERE archive_upload_id = ANY($1)'
    USING v_archive_upload_ids;
  END IF;
  UPDATE public.all_profile
  SET archive_upload_id = NULL
  WHERE archive_upload_id = ANY(v_archive_upload_ids);
  IF to_regclass('public.tweets') IS NOT NULL THEN
    EXECUTE
      'UPDATE public.tweets SET archive_upload_id = NULL '
      'WHERE archive_upload_id = ANY($1)'
    USING v_archive_upload_ids;
  END IF;

  DELETE FROM public.archive_upload WHERE id = ANY(v_archive_upload_ids);
  DELETE FROM ca_autorefresh.account_refresh_log WHERE account_id = p_account_id;

  IF to_regclass('public.tweets') IS NOT NULL THEN
    EXECUTE
      'UPDATE public.tweets '
      'SET created_at = ''1970-01-01 00:00:00+00'', '
      '    full_text = '''', '
      '    favorite_count = 0, '
      '    retweet_count = 0, '
      '    reply_to_tweet_id = NULL, '
      '    reply_to_user_id = NULL, '
      '    reply_to_username = NULL, '
      '    archive_upload_id = NULL, '
      '    is_tombstone = true '
      'WHERE account_id = $1'
    USING p_account_id;

    -- Never fall back to a full corpus scan inside an opt-out transaction. The
    -- release operator builds these exact-expression indexes concurrently.
    IF v_username ~ '^[A-Za-z0-9_]{1,15}$'
       AND EXISTS (
         SELECT 1
         FROM pg_catalog.pg_index AS candidate
         WHERE candidate.indexrelid = pg_catalog.to_regclass(
           'public.tweets_retweeted_username_lower_idx'
         )
           AND candidate.indisvalid
           AND candidate.indisready
       ) THEN
      EXECUTE
        'UPDATE public.tweets '
        'SET full_text = '''' '
        'WHERE account_id <> $1 '
        '  AND full_text ~ ''^RT @[A-Za-z0-9_]{1,15}:'' '
        '  AND lower(substring('
        '    full_text FROM ''^RT @([A-Za-z0-9_]{1,15}):'''
        '  )) = lower($2)'
      USING p_account_id, v_username;
    END IF;

    EXECUTE
      'UPDATE public.tweets '
      'SET reply_to_username = NULL '
      'WHERE account_id <> $1 '
      '  AND reply_to_user_id = $1'
    USING p_account_id;

    IF NULLIF(BTRIM(v_username), '') IS NOT NULL
       AND EXISTS (
         SELECT 1
         FROM pg_catalog.pg_index AS candidate
         WHERE candidate.indexrelid = pg_catalog.to_regclass(
           'public.tweets_reply_to_username_lower_idx'
         )
           AND candidate.indisvalid
           AND candidate.indisready
       ) THEN
      EXECUTE
        'UPDATE public.tweets '
        'SET reply_to_username = NULL '
        'WHERE account_id <> $1 '
        '  AND reply_to_username IS NOT NULL '
        '  AND lower(reply_to_username) = lower($2)'
      USING p_account_id, v_username;
    END IF;
  END IF;

  INSERT INTO public.all_account (
    account_id,
    created_via,
    username,
    created_at,
    account_display_name,
    num_tweets,
    num_following,
    num_followers,
    num_likes,
    is_tombstone
  ) VALUES (
    p_account_id,
    'policy_tombstone',
    '',
    '1970-01-01 00:00:00+00',
    '',
    0,
    0,
    0,
    0,
    true
  )
  ON CONFLICT (account_id) DO UPDATE
  SET created_via = EXCLUDED.created_via,
      username = EXCLUDED.username,
      created_at = EXCLUDED.created_at,
      account_display_name = EXCLUDED.account_display_name,
      num_tweets = 0,
      num_following = 0,
      num_followers = 0,
      num_likes = 0,
      is_tombstone = true;

  IF to_regclass('public.mentioned_users') IS NOT NULL THEN
    EXECUTE
      'UPDATE public.mentioned_users '
      'SET name = '''', screen_name = '''', is_tombstone = true '
      'WHERE user_id = $1'
    USING p_account_id;

    IF NULLIF(BTRIM(v_username), '') IS NOT NULL
       AND EXISTS (
         SELECT 1
         FROM pg_catalog.pg_index AS candidate
         WHERE candidate.indexrelid = pg_catalog.to_regclass(
           'public.mentioned_users_screen_name_lower_idx'
         )
           AND candidate.indisvalid
           AND candidate.indisready
       ) THEN
      EXECUTE
        'UPDATE public.mentioned_users '
        'SET name = '''', screen_name = '''', is_tombstone = true '
        'WHERE screen_name <> '''' '
        '  AND lower(screen_name) = lower($1)'
      USING v_username;
    END IF;
  END IF;

  -- Never sequential-scan the legacy liked-tweet table from an opt-out
  -- transaction. The release operator creates this index concurrently and
  -- reruns the blocked-account sweep before writers resume.
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_index AS candidate
    WHERE candidate.indexrelid = pg_catalog.to_regclass(
      'public.liked_tweets_author_account_id_idx'
    )
      AND candidate.indisvalid
      AND candidate.indisready
  ) THEN
    EXECUTE
      'UPDATE public.liked_tweets '
      'SET full_text = '''', is_tombstone = true '
      'WHERE author_account_id IS NOT NULL '
      '  AND author_account_id = $1'
    USING p_account_id;
  END IF;

  FOREACH v_archive_username IN ARRAY v_archive_usernames LOOP
    PERFORM public.enqueue_policy_archive_cleanup(
      p_account_id,
      v_archive_username,
      'Policy tombstone cleanup'
    );
  END LOOP;
  PERFORM public.enqueue_policy_archive_cleanup(
    p_account_id,
    v_username,
    'Policy tombstone cleanup'
  );
END;
$$;

ALTER FUNCTION public.tombstone_policy_account(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.tombstone_policy_account(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tombstone_policy_account(text)
  TO service_role;

-- ---------------------------------------------------------------------------
-- Purge monitoring also counts tweet purges that stopped in 'failed', so the
-- existing purge-age alert keeps firing until an operator resolves them.

CREATE OR REPLACE FUNCTION private.community_archive_monitoring_graph_purge()
RETURNS TABLE (
  pending_requests double precision,
  oldest_pending_age_seconds double precision,
  max_attempts double precision
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF session_user <> 'archive_metrics_exporter' THEN
    RAISE EXCEPTION 'monitoring function is restricted'
      USING ERRCODE = '42501';
  END IF;

  -- queued_at restarts when a backfill replays a request, so a replay does
  -- not look like an hour-old stall; failed attempts keep their age. A
  -- 'failed' tweet purge counts as pending until an operator resolves it.
  RETURN QUERY
  SELECT
    COUNT(*)::double precision,
    COALESCE(EXTRACT(EPOCH FROM (now() - MIN(purge.queued_at))), 0)::double precision,
    COALESCE(MAX(purge.attempt_count), 0)::double precision
  FROM private.archive_clickhouse_graph_purge AS purge
  WHERE purge.purge_state IN ('pending', 'failed');
END;
$$;

ALTER FUNCTION private.community_archive_monitoring_graph_purge() OWNER TO postgres;
