-- Deleted-tweet private hold (control panel ops/clickhouse-deleted-tweet-hold):
-- a 'tweets' purge request now has three steps. The archive processor first
-- copies the tweets' content into the 90-day hold and then unserves them
-- (seconds, per request); a purge at most once a day deletes the originals
-- and completes the request.
--
-- 0. Hold state, per request, before the tombstone: hold_started_at (first
--    picked up), hold_state (NULL while being tried, 'held', or 'incomplete'
--    when 10 minutes passed and the request went on anyway) and hold_unheld
--    (the tables c_unheld last reported, or 'error').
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
--    queue age for requests waiting on the purge, and the count of
--    hold_incomplete requests (alert on any increase) and failed_requests,
--    tweets requests at the attempt cap (alert on any).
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

ALTER TABLE "private"."archive_clickhouse_graph_purge"
  ADD COLUMN IF NOT EXISTS "hold_started_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "hold_state" "text",
  ADD COLUMN IF NOT EXISTS "hold_unheld" "text";

ALTER TABLE "private"."archive_clickhouse_graph_purge"
  DROP CONSTRAINT IF EXISTS "archive_clickhouse_graph_purge_hold_check";
ALTER TABLE "private"."archive_clickhouse_graph_purge"
  ADD CONSTRAINT "archive_clickhouse_graph_purge_hold_check" CHECK (((("hold_started_at" IS NULL) AND ("hold_state" IS NULL) AND ("hold_unheld" IS NULL)) OR (("purge_scope" = 'tweets'::"text") AND ("hold_started_at" IS NOT NULL) AND (("hold_state" IS NULL) OR ("hold_state" = ANY (ARRAY['held'::"text", 'incomplete'::"text"]))) AND (("hold_unheld" IS NULL) OR ("hold_unheld" ~ '^(error|[a-z_]{1,64}(,[a-z_]{1,64}){0,9})$'::"text")) AND (("hold_state" IS DISTINCT FROM 'incomplete'::"text") OR ("hold_unheld" IS NOT NULL)))));

CREATE INDEX IF NOT EXISTS "archive_clickhouse_graph_purge_unserved_idx"
ON "private"."archive_clickhouse_graph_purge" ("unserved_at", "id")
WHERE ("purge_state" = 'unserved'::"text");

COMMENT ON COLUMN "private"."archive_clickhouse_graph_purge"."hold_started_at" IS 'Tweets scope with the deleted-tweet hold on: when the request was first picked up for its hold, which runs before any tombstone; after 10 minutes without a complete hold the request is tombstoned anyway.';
COMMENT ON COLUMN "private"."archive_clickhouse_graph_purge"."hold_state" IS 'NULL while the hold is being tried, ''held'' once every content-bearing row was in the hold, ''incomplete'' when the request went on without that (a restore may be partial).';
COMMENT ON COLUMN "private"."archive_clickhouse_graph_purge"."hold_unheld" IS 'Table names c_unheld last reported non-zero (comma-separated), or ''error'' for an incomplete hold that never got an answer. Content-free.';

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

-- The column list is the control panel's exporter contract
-- (ops/monitoring/alloy/archive-pipeline-queries.yaml); a changed return
-- type needs the drop, and the grants below are re-applied.
DROP FUNCTION IF EXISTS private.community_archive_monitoring_tweet_hold_purge();

CREATE OR REPLACE FUNCTION private.community_archive_monitoring_tweet_hold_purge()
RETURNS TABLE (
  awaiting_purge_requests double precision,
  oldest_unserved_age_seconds double precision,
  max_purge_attempts double precision,
  last_purge_started_age_seconds double precision,
  hold_incomplete_requests double precision,
  failed_requests double precision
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
  -- hold_incomplete_requests counts every request tombstoned without a
  -- complete hold (it only grows): alert on any increase.
  -- failed_requests counts tweets requests that hit the attempt cap
  -- (purge_state 'failed'): alert on any non-zero value.
  RETURN QUERY
  SELECT
    COUNT(*)::double precision,
    COALESCE(EXTRACT(EPOCH FROM (now() - MIN(purge.unserved_at))), 0)::double precision,
    COALESCE(MAX(purge.attempt_count), 0)::double precision,
    COALESCE(
      (SELECT EXTRACT(EPOCH FROM (now() - MAX(run.started_at)))
       FROM private.archive_tweet_hold_purge_run AS run),
      -1
    )::double precision,
    (SELECT COUNT(*) FROM private.archive_clickhouse_graph_purge AS held
     WHERE held.hold_state = 'incomplete')::double precision,
    (SELECT COUNT(*) FROM private.archive_clickhouse_graph_purge AS f
     WHERE f.purge_scope = 'tweets' AND f.purge_state = 'failed')::double precision AS failed_requests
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
