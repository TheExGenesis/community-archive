CREATE OR REPLACE FUNCTION private.policy_authority_fingerprint()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH policy_identity AS (
    SELECT 'id:' || BTRIM(blocked.account_id) AS identity
    FROM tes.blocked_scraping_users AS blocked
    WHERE NULLIF(BTRIM(blocked.account_id), '') IS NOT NULL

    UNION

    SELECT 'username:' || lower(BTRIM(blocked.username))
    FROM tes.blocked_scraping_users AS blocked
    WHERE NULLIF(BTRIM(blocked.username), '') IS NOT NULL

    UNION

    SELECT 'id:' || BTRIM(consent.twitter_user_id)
    FROM public.optin AS consent
    WHERE consent.explicit_optout IS TRUE
      AND NULLIF(BTRIM(consent.twitter_user_id), '') IS NOT NULL

    UNION

    SELECT 'username:' || lower(BTRIM(consent.username))
    FROM public.optin AS consent
    WHERE consent.explicit_optout IS TRUE
      AND NULLIF(BTRIM(consent.username), '') IS NOT NULL
  )
  SELECT encode(
    extensions.digest(
      COALESCE(string_agg(identity, E'\n' ORDER BY identity), ''),
      'sha256'
    ),
    'hex'
  )
  FROM policy_identity;
$$;

ALTER FUNCTION private.policy_authority_fingerprint() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.policy_authority_fingerprint()
  FROM PUBLIC, anon, authenticated, readclient, service_role;

-- 031_functions_prereq.sql carries bootstrap copies of the policy helpers below;
-- keep both copies byte-identical.
CREATE OR REPLACE FUNCTION public.policy_account_is_blocked(
  p_account_id text DEFAULT NULL,
  p_username text DEFAULT NULL
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM tes.blocked_scraping_users AS blocked
    WHERE (
      NULLIF(BTRIM(p_account_id), '') IS NOT NULL
      AND blocked.account_id = BTRIM(p_account_id)
    ) OR (
      NULLIF(BTRIM(p_username), '') IS NOT NULL
      AND lower(blocked.username) = lower(BTRIM(p_username))
    )
  ) OR EXISTS (
    SELECT 1
    FROM public.optin AS consent
    WHERE consent.explicit_optout IS TRUE
      AND (
        (
          NULLIF(BTRIM(p_account_id), '') IS NOT NULL
          AND consent.twitter_user_id = BTRIM(p_account_id)
        ) OR (
          NULLIF(BTRIM(p_username), '') IS NOT NULL
          AND lower(consent.username) = lower(BTRIM(p_username))
        )
      )
  ) OR EXISTS (
    -- Close the short interval where consent is known by username but the
    -- derived stable-ID block has not yet been written. The account PK and the
    -- partial consent-name index make this a bounded metadata lookup.
    SELECT 1
    FROM public.all_account AS account
    JOIN public.optin AS consent
      ON lower(consent.username) = lower(account.username)
    WHERE NULLIF(BTRIM(p_account_id), '') IS NOT NULL
      AND account.account_id = BTRIM(p_account_id)
      AND consent.explicit_optout IS TRUE
  );
$$;

ALTER FUNCTION public.policy_account_is_blocked(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.policy_account_is_blocked(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.policy_account_is_blocked(text, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.policy_json_contains_blocked_author(
  p_payload jsonb
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM (
      SELECT value #>> '{}' AS account_id, NULL::text AS username
      FROM jsonb_path_query(COALESCE(p_payload, '{}'::jsonb), 'lax $.**.accountId') AS value
      UNION ALL
      SELECT value #>> '{}', NULL::text
      FROM jsonb_path_query(COALESCE(p_payload, '{}'::jsonb), 'lax $.**.account_id') AS value
      UNION ALL
      SELECT NULL::text, value #>> '{}'
      FROM jsonb_path_query(COALESCE(p_payload, '{}'::jsonb), 'lax $.**.username') AS value
      UNION ALL
      SELECT NULL::text, value #>> '{}'
      FROM jsonb_path_query(COALESCE(p_payload, '{}'::jsonb), 'lax $.**.screen_name') AS value
    ) AS identity
    WHERE public.policy_account_is_blocked(
      identity.account_id,
      identity.username
    )
  );
$$;

ALTER FUNCTION public.policy_json_contains_blocked_author(jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.policy_json_contains_blocked_author(jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.policy_json_contains_blocked_author(jsonb)
  TO service_role;

CREATE OR REPLACE FUNCTION public.policy_blocked_account_id(p_username text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT candidate.account_id
  FROM (
    SELECT consent.twitter_user_id AS account_id, 1 AS priority
    FROM public.optin AS consent
    WHERE consent.explicit_optout IS TRUE
      AND lower(consent.username) = lower(BTRIM(p_username))
      AND NULLIF(BTRIM(consent.twitter_user_id), '') IS NOT NULL

    UNION ALL

    SELECT blocked.account_id, 2 AS priority
    FROM tes.blocked_scraping_users AS blocked
    WHERE lower(blocked.username) = lower(BTRIM(p_username))

    UNION ALL

    SELECT account.account_id, 3 AS priority
    FROM public.all_account AS account
    JOIN tes.blocked_scraping_users AS blocked
      ON blocked.account_id = account.account_id
    WHERE lower(account.username) = lower(BTRIM(p_username))
  ) AS candidate
  ORDER BY candidate.priority
  LIMIT 1;
$$;

ALTER FUNCTION public.policy_blocked_account_id(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.policy_blocked_account_id(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.policy_blocked_account_id(text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.lock_policy_account(p_account_id text)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_advisory_xact_lock(
    hashtextextended('community-archive-policy:' || COALESCE(p_account_id, ''), 0)
  );
$$;

ALTER FUNCTION public.lock_policy_account(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.lock_policy_account(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lock_policy_account(text) TO service_role;

CREATE OR REPLACE FUNCTION public.archive_upload_is_allowed(
  p_account_id text,
  p_username text
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT NULLIF(BTRIM(p_account_id), '') IS NOT NULL
     AND NULLIF(BTRIM(p_username), '') IS NOT NULL
     AND public.policy_account_is_blocked(p_account_id, p_username) IS NOT TRUE;
$$;

ALTER FUNCTION public.archive_upload_is_allowed(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.archive_upload_is_allowed(text, text)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assert_archive_upload_allowed(
  p_account_id text,
  p_username text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_provider_id text := auth.jwt()->'app_metadata'->>'provider_id';
  v_username text := auth.jwt()->'app_metadata'->>'user_name';
BEGIN
  IF session_user <> 'postgres'
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND (
    NULLIF(BTRIM(v_provider_id), '') IS NULL
    OR v_provider_id <> p_account_id
    OR NULLIF(BTRIM(v_username), '') IS NULL
    OR lower(v_username) <> lower(p_username)
  ) THEN
    RAISE EXCEPTION 'archive identity does not match the authenticated account'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.archive_upload_is_allowed(p_account_id, p_username) THEN
    RAISE EXCEPTION 'archive owner is blocked by current policy'
      USING ERRCODE = '42501';
  END IF;

  RETURN true;
END;
$$;

ALTER FUNCTION public.assert_archive_upload_allowed(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.assert_archive_upload_allowed(text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assert_archive_upload_allowed(text, text)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.enqueue_policy_archive_cleanup(
  p_account_id text,
  p_username text,
  p_reason text DEFAULT 'Policy block'
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key uuid;
BEGIN
  IF NULLIF(BTRIM(p_username), '') IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT job.key
  INTO v_key
  FROM private.admin_jobs AS job
  WHERE job.job_name = 'admin_delete_with_export'
    AND job.status IN ('QUEUED', 'PROCESSING')
    AND job.args->>'username' = BTRIM(p_username)
  ORDER BY job.created_at
  LIMIT 1;

  IF v_key IS NOT NULL THEN
    RETURN v_key;
  END IF;

  INSERT INTO private.admin_jobs (job_name, status, args)
  VALUES (
    'admin_delete_with_export',
    'QUEUED',
    jsonb_strip_nulls(jsonb_build_object(
      'account_id', NULLIF(BTRIM(p_account_id), ''),
      'username', BTRIM(p_username),
      'reason', COALESCE(NULLIF(BTRIM(p_reason), ''), 'Policy block'),
      'enqueued_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ))
  )
  RETURNING key INTO v_key;

  RETURN v_key;
END;
$$;

ALTER FUNCTION public.enqueue_policy_archive_cleanup(text, text, text)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enqueue_policy_archive_cleanup(text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_policy_archive_cleanup(text, text, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_policy_account_tombstone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_block_source text;
BEGIN
  IF public.policy_account_is_blocked(NEW.account_id, NEW.username) THEN
    -- A username-only consent row must become a stable account-id policy
    -- association before this trigger blanks the username. Otherwise a later
    -- direct tweet insert could no longer discover the block.
    v_block_source := CASE WHEN EXISTS (
      SELECT 1
      FROM public.optin AS consent
      WHERE consent.explicit_optout IS TRUE
        AND (
          consent.twitter_user_id = NEW.account_id
          OR lower(consent.username) = lower(BTRIM(NEW.username))
        )
    ) OR EXISTS (
      SELECT 1
      FROM tes.blocked_scraping_users AS blocked
      WHERE blocked.account_id = NEW.account_id
        AND blocked.block_source = 'explicit_optout'
    ) THEN 'explicit_optout' ELSE 'admin' END;

    INSERT INTO tes.blocked_scraping_users (
      account_id, block_source, username
    ) VALUES (
      NEW.account_id, v_block_source, NULLIF(BTRIM(NEW.username), '')
    )
    ON CONFLICT (account_id, block_source) DO UPDATE
    SET username = COALESCE(
      NULLIF(BTRIM(tes.blocked_scraping_users.username), ''),
      EXCLUDED.username
    );

    NEW.created_via := 'policy_tombstone';
    NEW.username := '';
    NEW.created_at := '1970-01-01 00:00:00+00';
    NEW.account_display_name := '';
    NEW.num_tweets := 0;
    NEW.num_following := 0;
    NEW.num_followers := 0;
    NEW.num_likes := 0;
    NEW.is_tombstone := true;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_policy_tweet_tombstone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_retweeted_username text;
BEGIN
  IF public.policy_account_is_blocked(NEW.account_id, NULL) THEN
    NEW.created_at := '1970-01-01 00:00:00+00';
    NEW.full_text := '';
    NEW.favorite_count := 0;
    NEW.retweet_count := 0;
    NEW.reply_to_tweet_id := NULL;
    NEW.reply_to_user_id := NULL;
    NEW.reply_to_username := NULL;
    NEW.archive_upload_id := NULL;
    NEW.is_tombstone := true;
    RETURN NEW;
  END IF;

  v_retweeted_username := substring(NEW.full_text FROM '^RT @([A-Za-z0-9_]{1,15}):');
  IF v_retweeted_username IS NOT NULL
     AND public.policy_account_is_blocked(NULL, v_retweeted_username) THEN
    -- The row is the allowed account's retweet interaction, not a tombstone;
    -- remove only the blocked author's copied payload.
    NEW.full_text := '';
  END IF;

  IF public.policy_account_is_blocked(
    NEW.reply_to_user_id,
    NEW.reply_to_username
  ) THEN
    -- Preserve the stable reply relationship while removing blocked identity
    -- metadata copied onto the allowed outer tweet.
    NEW.reply_to_username := NULL;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_policy_mentioned_user_tombstone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.policy_account_is_blocked(NEW.user_id, NEW.screen_name) THEN
    NEW.name := '';
    NEW.screen_name := '';
    NEW.is_tombstone := true;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_policy_liked_tweet_tombstone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NULLIF(BTRIM(NEW.author_account_id), '') IS NULL
     OR public.policy_account_is_blocked(NEW.author_account_id, NULL) THEN
    NEW.full_text := '';
    NEW.is_tombstone := true;
  END IF;
  RETURN NEW;
END;
$$;

-- Reconcile legacy liked-tweet payloads without a table-wide transaction.
-- Canonical tweets are the only accepted source of author provenance. Rows
-- that still cannot be attributed, or whose canonical author is blocked, keep
-- only their stable tweet ID. A durable keyset cursor makes every call bounded,
-- idempotent, and resumable after an operator or connection failure.
CREATE OR REPLACE FUNCTION private.reconcile_legacy_liked_tweets_batch(
  p_batch_size integer DEFAULT 1000
) RETURNS TABLE (
  batch_rows integer,
  batch_authors_backfilled integer,
  batch_tombstones_written integer,
  checkpoint_tweet_id text,
  completed boolean,
  total_rows_processed bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '5s'
SET statement_timeout = '2min'
AS $$
DECLARE
  v_job_name constant text := 'legacy_liked_tweets_v1';
  v_cursor text;
  v_tweet_ids text[];
  v_last_tweet_id text;
  v_batch_rows integer := 0;
  v_authors_backfilled integer := 0;
  v_tombstones_written integer := 0;
  v_completed boolean := false;
  v_total_rows_processed bigint := 0;
BEGIN
  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 10000 THEN
    RAISE EXCEPTION 'p_batch_size must be between 1 and 10000';
  END IF;

  -- Serialize checkpoint advancement. Individual author locks below also
  -- close the race with an opt-out arriving during a batch.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'community-archive-policy-backfill:' || v_job_name,
      0
    )
  );

  INSERT INTO private.policy_backfill_progress (job_name)
  VALUES (v_job_name)
  ON CONFLICT (job_name) DO NOTHING;

  SELECT progress.last_tweet_id
  INTO v_cursor
  FROM private.policy_backfill_progress AS progress
  WHERE progress.job_name = v_job_name
  FOR UPDATE;

  SELECT
    pg_catalog.array_agg(candidate.tweet_id ORDER BY candidate.tweet_id),
    pg_catalog.max(candidate.tweet_id)
  INTO v_tweet_ids, v_last_tweet_id
  FROM (
    SELECT liked.tweet_id
    FROM public.liked_tweets AS liked
    WHERE (v_cursor IS NULL OR liked.tweet_id > v_cursor)
      AND liked.author_account_id IS NULL
      AND liked.is_tombstone IS FALSE
    ORDER BY liked.tweet_id
    LIMIT p_batch_size
  ) AS candidate;

  v_batch_rows := COALESCE(pg_catalog.cardinality(v_tweet_ids), 0);

  IF v_batch_rows > 0 THEN
    -- Acquire account locks in a stable order. If a policy change owns one of
    -- these locks, this batch waits and re-checks the committed block state.
    PERFORM public.lock_policy_account(author.account_id)
    FROM (
      SELECT DISTINCT tweet.account_id
      FROM public.tweets AS tweet
      WHERE tweet.tweet_id = ANY(v_tweet_ids)
        AND NULLIF(pg_catalog.btrim(tweet.account_id), '') IS NOT NULL
      ORDER BY tweet.account_id
    ) AS author;

    WITH sources AS MATERIALIZED (
      SELECT
        candidate.tweet_id,
        tweet.account_id,
        tweet.is_tombstone AS source_is_tombstone,
        CASE
          WHEN tweet.account_id IS NULL THEN true
          ELSE public.policy_account_is_blocked(tweet.account_id, NULL)
        END AS source_is_blocked
      FROM pg_catalog.unnest(v_tweet_ids) AS candidate(tweet_id)
      LEFT JOIN public.tweets AS tweet
        ON tweet.tweet_id = candidate.tweet_id
    ), updated AS (
      UPDATE public.liked_tweets AS liked
      SET author_account_id = source.account_id,
          full_text = CASE
            WHEN source.account_id IS NULL
              OR source.source_is_tombstone IS TRUE
              OR source.source_is_blocked
            THEN ''
            ELSE liked.full_text
          END,
          is_tombstone = (
            source.account_id IS NULL
            OR source.source_is_tombstone IS TRUE
            OR source.source_is_blocked
          )
      FROM sources AS source
      WHERE liked.tweet_id = source.tweet_id
      RETURNING
        source.account_id IS NOT NULL AS author_backfilled,
        (
          source.account_id IS NULL
          OR source.source_is_tombstone IS TRUE
          OR source.source_is_blocked
        ) AS tombstone_written
    )
    SELECT
      pg_catalog.count(*) FILTER (WHERE updated.author_backfilled)::integer,
      pg_catalog.count(*) FILTER (WHERE updated.tombstone_written)::integer
    INTO v_authors_backfilled, v_tombstones_written
    FROM updated;
  END IF;

  v_completed := v_batch_rows < p_batch_size;

  UPDATE private.policy_backfill_progress AS progress
  SET last_tweet_id = COALESCE(v_last_tweet_id, progress.last_tweet_id),
      rows_processed = progress.rows_processed + v_batch_rows,
      authors_backfilled = progress.authors_backfilled + v_authors_backfilled,
      tombstones_written = progress.tombstones_written + v_tombstones_written,
      completed_at = CASE
        WHEN v_completed THEN COALESCE(progress.completed_at, pg_catalog.now())
        ELSE NULL
      END,
      updated_at = pg_catalog.now()
  WHERE progress.job_name = v_job_name
  RETURNING progress.rows_processed
  INTO v_total_rows_processed;

  RETURN QUERY SELECT
    v_batch_rows,
    v_authors_backfilled,
    v_tombstones_written,
    COALESCE(v_last_tweet_id, v_cursor),
    v_completed,
    v_total_rows_processed;
END;
$$;

ALTER FUNCTION private.reconcile_legacy_liked_tweets_batch(integer)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION private.reconcile_legacy_liked_tweets_batch(integer)
  FROM PUBLIC, anon, authenticated, readclient, service_role;

CREATE OR REPLACE FUNCTION public.reject_policy_blocked_account_detail()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account_id text := to_jsonb(NEW)->>TG_ARGV[0];
  v_username text := to_jsonb(NEW)->>'username';
BEGIN
  IF public.policy_account_is_blocked(v_account_id, v_username) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_policy_tombstone_tweet_detail()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tweet_id text := to_jsonb(NEW)->>TG_ARGV[0];
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.tweets AS tweet
    WHERE tweet.tweet_id = v_tweet_id
      AND (
        tweet.is_tombstone IS TRUE
        OR public.policy_account_is_blocked(tweet.account_id, NULL)
      )
  ) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_policy_blocked_json_payload()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_index integer;
  v_payload jsonb;
BEGIN
  FOR v_index IN 0..TG_NARGS - 1 LOOP
    v_payload := to_jsonb(NEW)->TG_ARGV[v_index];
    IF public.policy_json_contains_blocked_author(v_payload) THEN
      RAISE EXCEPTION 'durable JSON payload contains a blocked author'
        USING ERRCODE = '42501';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_policy_tombstone_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.is_tombstone IS TRUE THEN
    RAISE EXCEPTION 'policy tombstone % cannot be deleted',
      COALESCE(to_jsonb(OLD)->>'tweet_id', to_jsonb(OLD)->>'account_id')
      USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_policy_archive_object()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_username text;
BEGIN
  IF NEW.bucket_id <> 'archives' THEN
    RETURN NEW;
  END IF;
  v_username := (storage.foldername(NEW.name))[1];
  IF public.policy_account_is_blocked(NULL, v_username) THEN
    RAISE EXCEPTION 'raw archive object for blocked owner is forbidden'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.capture_policy_block_username()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NULLIF(BTRIM(NEW.username), '') IS NULL THEN
    SELECT COALESCE(
      NULLIF(BTRIM(account.username), ''),
      NULLIF(BTRIM(consent.username), '')
    )
    INTO NEW.username
    FROM (SELECT NEW.account_id AS account_id) AS identity
    LEFT JOIN public.all_account AS account
      ON account.account_id = identity.account_id
    LEFT JOIN public.optin AS consent
      ON consent.twitter_user_id = identity.account_id
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.enqueue_archive_clickhouse_graph_purge(
  p_purge_scope text,
  p_account_id text,
  p_archive_upload_id bigint,
  p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- ClickHouse stores UInt64 account IDs only. Legacy placeholders such as
  -- policy_unknown:* cannot own likes or follows there, and must never make
  -- a deletion or opt-out transaction fail.
  IF p_account_id IS NULL
     OR p_account_id !~ '^(0|[1-9][0-9]{0,19})$'
     OR p_account_id::numeric > 18446744073709551615 THEN
    RETURN;
  END IF;

  -- Every deletion gets its own request; requests are idempotent and the
  -- processor reads current state under the account policy lock when it runs
  -- one. Never wait for that lock here: API callers run with an 8-second
  -- lock_timeout, and a deletion must not fail because an upload is being
  -- processed.
  INSERT INTO private.archive_clickhouse_graph_purge (
    purge_scope,
    account_id,
    archive_upload_id,
    reason
  ) VALUES (
    p_purge_scope,
    p_account_id,
    p_archive_upload_id,
    p_reason
  );
END;
$$;

ALTER FUNCTION private.enqueue_archive_clickhouse_graph_purge(text, text, bigint, text)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION private.enqueue_archive_clickhouse_graph_purge(text, text, bigint, text)
  FROM PUBLIC, anon, authenticated, readclient, service_role;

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

-- An archive upload writes only its owner's tweets: one keyed read of the
-- owner's deletion set instead of every tweet ID. Only the owner's own records
-- count. One text[] so a PostgREST max-rows cap can never truncate it.
CREATE OR REPLACE FUNCTION public.policy_deleted_tweet_ids_for_account(
  p_account_id text
)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_account_id IS NULL
     OR p_account_id !~ '^(0|[1-9][0-9]{0,19})$' THEN
    RAISE EXCEPTION 'a numeric account ID is required'
      USING ERRCODE = '22023';
  END IF;

  RETURN COALESCE((
    SELECT array_agg(deletion.tweet_id ORDER BY deletion.tweet_id)
    FROM private.member_tweet_deletions AS deletion
    WHERE deletion.account_id = p_account_id
  ), ARRAY[]::text[]);
END;
$$;

ALTER FUNCTION public.policy_deleted_tweet_ids_for_account(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.policy_deleted_tweet_ids_for_account(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.policy_deleted_tweet_ids_for_account(text)
  TO service_role;

COMMENT ON FUNCTION public.policy_deleted_tweet_ids_for_account(text) IS 'Every tweet ID the given account asked to delete (private.member_tweet_deletions). Writers of that account''s own tweets drop these before writing; service_role only.';

CREATE OR REPLACE FUNCTION public.apply_policy_block_tombstone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_outer_account_id text := current_setting(
    'community_archive.policy_tombstone_account_id', true
  );
BEGIN
  -- tombstone_policy_account backfills this table's username, which re-fires
  -- this trigger for the account it is already scrubbing. Skip only that
  -- self-recursion. A block written by another trigger, such as an explicit
  -- opt-out propagated from public.optin, must still tombstone synchronously,
  -- so this must not be a pg_trigger_depth() guard.
  IF v_outer_account_id = NEW.account_id THEN
    RETURN NEW;
  END IF;

  PERFORM set_config(
    'community_archive.policy_tombstone_account_id', NEW.account_id, true
  );
  PERFORM public.lock_policy_account(NEW.account_id);
  PERFORM public.tombstone_policy_account(NEW.account_id);
  PERFORM set_config(
    'community_archive.policy_tombstone_account_id',
    COALESCE(v_outer_account_id, ''),
    true
  );
  RETURN NEW;
END;
$$;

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
