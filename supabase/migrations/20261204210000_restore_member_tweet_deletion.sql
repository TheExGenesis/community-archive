-- Restoring a member-deleted tweet (control panel
-- ops/clickhouse-deleted-tweet-hold, README "Restore"). The ClickHouse side
-- copies the held rows back; before it runs, PostgreSQL must stop treating
-- the tweet as deleted, or
--   - a 'tweets' purge request still waiting for the daily purge would see
--     the restored tweet live, go back to pending and tombstone it again, and
--   - writers that consult private.member_tweet_deletions (firehose,
--     autorefresh, archive uploads) would keep turning new captures into
--     tombstones.
--
-- private.restore_member_tweet_deletion(account_id, tweet_ids) does both in
-- one transaction: it removes the deletion records for those (account, tweet)
-- pairs and closes every non-completed 'tweets' purge request of the account
-- that names them. A request that also names other tweets is narrowed to
-- those, so they are still purged. It records what it did in
-- private.member_tweet_restore_log (content-free) and returns it. Callable
-- by the database owner and service_role only.

CREATE TABLE IF NOT EXISTS "private"."member_tweet_restore_log" (
    "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    "account_id" "text" NOT NULL,
    "tweet_ids" "text"[] NOT NULL,
    "deletions_removed" integer NOT NULL,
    "requests_closed" bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    "requests_narrowed" bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    "restored_by" "text" NOT NULL,
    "restored_role" "text",
    "restored_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "member_tweet_restore_log_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "member_tweet_restore_log_account_id_check" CHECK (("account_id" ~ '^(0|[1-9][0-9]{0,19})$'::"text")),
    CONSTRAINT "member_tweet_restore_log_tweet_ids_check" CHECK (((cardinality("tweet_ids") >= 1) AND (cardinality("tweet_ids") <= 100) AND (array_position("tweet_ids", NULL::"text") IS NULL) AND (array_to_string("tweet_ids", ','::"text") ~ '^((0|[1-9][0-9]{0,19}),)*(0|[1-9][0-9]{0,19})$'::"text"))),
    CONSTRAINT "member_tweet_restore_log_deletions_removed_check" CHECK (("deletions_removed" >= 0))
);
ALTER TABLE "private"."member_tweet_restore_log" OWNER TO "postgres";
ALTER TABLE "private"."member_tweet_restore_log" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "private"."member_tweet_restore_log" FROM PUBLIC, "anon", "authenticated", "service_role";
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'readclient') THEN
    REVOKE ALL ON TABLE "private"."member_tweet_restore_log" FROM "readclient";
  END IF;
END;
$$;
COMMENT ON TABLE "private"."member_tweet_restore_log" IS 'Content-free audit of operator restores of member-deleted tweets (private.restore_member_tweet_deletion): which deletion records were removed and which tweets purge requests were closed or narrowed, by whom and when.';

CREATE OR REPLACE FUNCTION private.restore_member_tweet_deletion(
  p_account_id text,
  p_tweet_ids text[]
)
RETURNS TABLE (
  restore_id bigint,
  deletions_removed integer,
  requests_closed bigint[],
  requests_narrowed bigint[]
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tweet_ids text[];
  v_removed integer;
  v_closed bigint[];
  v_narrowed bigint[];
  v_restore_id bigint;
BEGIN
  IF p_account_id IS NULL OR p_account_id !~ '^(0|[1-9][0-9]{0,19})$'
     OR p_account_id::numeric > 18446744073709551615 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'invalid account id';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT requested.tweet_id ORDER BY requested.tweet_id), ARRAY[]::text[])
  INTO v_tweet_ids
  FROM unnest(p_tweet_ids) AS requested(tweet_id);

  IF cardinality(v_tweet_ids) = 0 OR cardinality(v_tweet_ids) > 100
     OR EXISTS (
       SELECT 1 FROM unnest(v_tweet_ids) AS requested(tweet_id)
       WHERE requested.tweet_id IS NULL
          OR requested.tweet_id !~ '^(0|[1-9][0-9]{0,19})$'
          OR requested.tweet_id::numeric > 18446744073709551615
     ) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'between 1 and 100 valid tweet ids are required';
  END IF;

  -- The same lock delete_own_tweets takes for the account, so a restore and
  -- a new deletion of the same account never interleave.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('delete_own_tweets:' || p_account_id, 0)
  );

  DELETE FROM private.member_tweet_deletions AS deletion
  WHERE deletion.account_id = p_account_id
    AND deletion.tweet_id = ANY (v_tweet_ids);
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  -- Non-completed requests of the account naming only restored tweets are
  -- closed; ones that also name other tweets keep those.
  WITH affected AS (
    SELECT purge.id
    FROM private.archive_clickhouse_graph_purge AS purge
    WHERE purge.purge_scope = 'tweets'
      AND purge.account_id = p_account_id
      AND purge.purge_state <> 'completed'
      AND purge.tweet_ids && v_tweet_ids
    FOR UPDATE
  ), closed AS (
    UPDATE private.archive_clickhouse_graph_purge AS purge
    SET
      purge_state = 'completed',
      completed_at = now(),
      last_error_code = 'restored_by_operator',
      updated_at = now()
    FROM affected
    WHERE purge.id = affected.id
      AND purge.tweet_ids <@ v_tweet_ids
    RETURNING purge.id
  ), narrowed AS (
    UPDATE private.archive_clickhouse_graph_purge AS purge
    SET
      tweet_ids = ARRAY(
        SELECT kept.tweet_id
        FROM unnest(purge.tweet_ids) WITH ORDINALITY AS kept(tweet_id, position)
        WHERE NOT (kept.tweet_id = ANY (v_tweet_ids))
        ORDER BY kept.position
      ),
      updated_at = now()
    FROM affected
    WHERE purge.id = affected.id
      AND NOT (purge.tweet_ids <@ v_tweet_ids)
    RETURNING purge.id
  )
  SELECT
    COALESCE((SELECT array_agg(closed.id ORDER BY closed.id) FROM closed), ARRAY[]::bigint[]),
    COALESCE((SELECT array_agg(narrowed.id ORDER BY narrowed.id) FROM narrowed), ARRAY[]::bigint[])
  INTO v_closed, v_narrowed;

  INSERT INTO private.member_tweet_restore_log
    (account_id, tweet_ids, deletions_removed, requests_closed, requests_narrowed, restored_by, restored_role)
  VALUES (
    p_account_id, v_tweet_ids, v_removed, v_closed, v_narrowed,
    session_user, NULLIF(pg_catalog.current_setting('role', true), 'none')
  )
  RETURNING id INTO v_restore_id;

  RETURN QUERY SELECT v_restore_id, v_removed, v_closed, v_narrowed;
END;
$$;

ALTER FUNCTION private.restore_member_tweet_deletion(text, text[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.restore_member_tweet_deletion(text, text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.restore_member_tweet_deletion(text, text[])
  TO service_role;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'readclient') THEN
    REVOKE ALL ON FUNCTION private.restore_member_tweet_deletion(text, text[]) FROM readclient;
  END IF;
END;
$$;

COMMENT ON FUNCTION private.restore_member_tweet_deletion(text, text[]) IS 'Operator restore of member-deleted tweets, run before the control panel copies held rows back: removes the (account, tweet) deletion records, closes the account''s non-completed tweets purge requests that name only these tweets and narrows those that name others, and logs it in private.member_tweet_restore_log. Owner and service_role only.';
