-- Deleted-tweet private hold (control panel ops/clickhouse-deleted-tweet-hold):
-- a 'tweets' purge request now has two steps. The archive processor first
-- unserves the tweets (seconds, per request), then a purge at most once a day
-- moves their content into the 90-day hold and completes the request.
--
-- 1. purge_state 'unserved' (tweets scope only) with unserved_at: nothing is
--    served any more and the request waits for the daily purge. Waiting is not
--    a failed attempt: attempt_count restarts at 0 when a request is unserved
--    and counts only failed purges. private.community_archive_monitoring_graph_purge()
--    keeps reading only 'pending' and 'failed', so its age alert measures time
--    to unserve, as before.
-- 2. private.archive_tweet_hold_purge_run: one row per UTC day on which a purge
--    started, claimed with INSERT ... ON CONFLICT DO NOTHING in autocommit
--    before the purge, so the cron (every 10 minutes) runs it at most once a
--    day and no transaction or lock is held while it runs.
-- 3. private.community_archive_monitoring_tweet_hold_purge(): aggregates for
--    an "unserved too long" alert (oldest_unserved_age_seconds), which replaces
--    queue age for requests waiting on the purge.
--
-- Additive: the running processor never writes 'unserved' until
-- ARCHIVE_TWEET_HOLD_ENABLED=true, so this can ship before or with it.

ALTER TABLE "private"."archive_clickhouse_graph_purge"
  ADD COLUMN IF NOT EXISTS "unserved_at" timestamp with time zone;

ALTER TABLE "private"."archive_clickhouse_graph_purge"
  DROP CONSTRAINT IF EXISTS "archive_clickhouse_graph_purge_state_check";
ALTER TABLE "private"."archive_clickhouse_graph_purge"
  ADD CONSTRAINT "archive_clickhouse_graph_purge_state_check" CHECK ((("purge_state" = ANY (ARRAY['pending'::"text", 'completed'::"text"])) OR (("purge_state" = ANY (ARRAY['failed'::"text", 'unserved'::"text"])) AND ("purge_scope" = 'tweets'::"text"))));

ALTER TABLE "private"."archive_clickhouse_graph_purge"
  DROP CONSTRAINT IF EXISTS "archive_clickhouse_graph_purge_unserved_check";
ALTER TABLE "private"."archive_clickhouse_graph_purge"
  ADD CONSTRAINT "archive_clickhouse_graph_purge_unserved_check" CHECK ((("purge_state" <> 'unserved'::"text") OR ("unserved_at" IS NOT NULL)));

CREATE INDEX IF NOT EXISTS "archive_clickhouse_graph_purge_unserved_idx"
ON "private"."archive_clickhouse_graph_purge" ("unserved_at", "id")
WHERE ("purge_state" = 'unserved'::"text");

COMMENT ON COLUMN "private"."archive_clickhouse_graph_purge"."unserved_at" IS 'Tweets scope with the deleted-tweet hold on: when the tweets stopped being served (purge_state ''unserved''); the daily purge then moves them into the hold and completes the request.';

CREATE TABLE IF NOT EXISTS "private"."archive_tweet_hold_purge_run" (
    "run_date" date NOT NULL,
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "finished_at" timestamp with time zone,
    "requests" integer,
    "outcome" "text",
    CONSTRAINT "archive_tweet_hold_purge_run_pkey" PRIMARY KEY ("run_date"),
    CONSTRAINT "archive_tweet_hold_purge_run_requests_check" CHECK ((("requests" IS NULL) OR ("requests" >= 0))),
    CONSTRAINT "archive_tweet_hold_purge_run_outcome_check" CHECK ((("outcome" IS NULL) OR ("outcome" ~ '^[a-z0-9_]{1,80}$'::"text")))
);
ALTER TABLE "private"."archive_tweet_hold_purge_run" OWNER TO "postgres";
ALTER TABLE "private"."archive_tweet_hold_purge_run" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "private"."archive_tweet_hold_purge_run" FROM PUBLIC, "anon", "authenticated", "service_role";
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'readclient') THEN
    REVOKE ALL ON TABLE "private"."archive_tweet_hold_purge_run" FROM "readclient";
  END IF;
END;
$$;
COMMENT ON TABLE "private"."archive_tweet_hold_purge_run" IS 'One row per UTC day on which the archive processor started the deleted-tweet hold purge (content-free); claiming the day first keeps the purge to at most once a day.';

CREATE OR REPLACE FUNCTION private.community_archive_monitoring_tweet_hold_purge()
RETURNS TABLE (
  awaiting_purge_requests double precision,
  oldest_unserved_age_seconds double precision,
  max_purge_attempts double precision,
  last_purge_started_age_seconds double precision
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

  -- Requests unserved and waiting for the daily purge. With a purge every
  -- day, oldest_unserved_age_seconds stays under about 24 hours plus the
  -- 15-minute settle time; above two days the purge is not completing.
  -- last_purge_started_age_seconds is -1 before the first purge.
  RETURN QUERY
  SELECT
    COUNT(*)::double precision,
    COALESCE(EXTRACT(EPOCH FROM (now() - MIN(purge.unserved_at))), 0)::double precision,
    COALESCE(MAX(purge.attempt_count), 0)::double precision,
    COALESCE(
      (SELECT EXTRACT(EPOCH FROM (now() - MAX(run.started_at)))
       FROM private.archive_tweet_hold_purge_run AS run),
      -1
    )::double precision
  FROM private.archive_clickhouse_graph_purge AS purge
  WHERE purge.purge_state = 'unserved';
END;
$$;

ALTER FUNCTION private.community_archive_monitoring_tweet_hold_purge() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.community_archive_monitoring_tweet_hold_purge()
  FROM PUBLIC, anon, authenticated, service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'readclient') THEN
    REVOKE ALL ON FUNCTION private.community_archive_monitoring_tweet_hold_purge() FROM readclient;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'archive_metrics_exporter') THEN
    GRANT USAGE ON SCHEMA private TO archive_metrics_exporter;
    GRANT EXECUTE
      ON FUNCTION private.community_archive_monitoring_tweet_hold_purge()
      TO archive_metrics_exporter;
  END IF;
END;
$$;
