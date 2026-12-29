-- Core tables (moved from prod.sql)

-- Generated research is deliberately outside the exposed Data API schemas.
-- A subject may be known only by a linked Cuties ID, without an archive account.
CREATE TABLE IF NOT EXISTS "private"."profile_intelligence_runs" (
    "subject_key" text NOT NULL,
    "cuties_user_id" uuid,
    "ca_account_id" text,
    "profile_run_id" text NOT NULL,
    "blurb_id" text NOT NULL,
    "long_profile" text NOT NULL,
    "profile_data" jsonb NOT NULL,
    "blurb_text" text NOT NULL,
    "blurb_data" jsonb NOT NULL,
    "provenance" jsonb NOT NULL,
    "profile_generated_at" timestamptz NOT NULL,
    "blurb_generated_at" timestamptz NOT NULL,
    "imported_at" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "profile_intelligence_runs_pkey"
      PRIMARY KEY ("subject_key", "profile_run_id", "blurb_id"),
    CONSTRAINT "profile_intelligence_runs_subject_check"
      CHECK ("cuties_user_id" IS NOT NULL OR "ca_account_id" IS NOT NULL)
);

-- private.logs
CREATE TABLE IF NOT EXISTS "private"."logs" (
    "log_id" integer NOT NULL,
    "log_timestamp" timestamp with time zone DEFAULT "now"() NOT NULL,
    "error_type" "text",
    "error_message" "text",
    "error_code" "text",
    "context" "jsonb"
);
ALTER TABLE "private"."logs" OWNER TO "postgres";

-- private.tweet_user
CREATE TABLE IF NOT EXISTS "private"."tweet_user" (
    "tweet_id" "text" NOT NULL,
    "user_id" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);
ALTER TABLE "private"."tweet_user" OWNER TO "postgres";

-- private.user_intercepted_stats
CREATE TABLE IF NOT EXISTS "private"."user_intercepted_stats" (
    "user_id" "text" NOT NULL,
    "date" "date" NOT NULL,
    "type" "text" NOT NULL,
    "count" integer NOT NULL
);
ALTER TABLE "private"."user_intercepted_stats" OWNER TO "postgres";

-- Dedicated queue for admin-initiated jobs consumed by the Hetzner
-- admin-delete-worker. Kept separate from private.job_queue because
-- private.process_jobs() (pg_cron-driven) would silently mark unknown
-- job_names DONE. See migration 20260523180000_add_admin_jobs.sql.
CREATE TABLE IF NOT EXISTS "private"."admin_jobs" (
    "key" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "job_name" "text" NOT NULL,
    "status" "text" DEFAULT 'QUEUED'::"text" NOT NULL,
    "args" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "admin_jobs_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "admin_jobs_status_check" CHECK (("status" = ANY (ARRAY['QUEUED'::"text", 'PROCESSING'::"text", 'DONE'::"text", 'FAILED'::"text"])))
);
ALTER TABLE "private"."admin_jobs" OWNER TO "postgres";
COMMENT ON TABLE "private"."admin_jobs" IS 'Admin-initiated jobs consumed by out-of-process workers (e.g. services/admin-delete-worker). Deliberately separate from private.job_queue, which is consumed by private.process_jobs() via pg_cron and would silently mark unknown job_names DONE.';
REVOKE ALL ON TABLE "private"."admin_jobs" FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE "private"."admin_jobs" TO "service_role";

-- Content-free manifest for policy-safe Firehose Parquet/DLQ objects. Objects
-- are deleted wholesale when any indexed author becomes policy-blocked.
CREATE TABLE IF NOT EXISTS "private"."policy_storage_objects" (
    "storage_class" "text" NOT NULL,
    "object_path" "text" NOT NULL,
    "account_ids" "text"[] NOT NULL,
    "username_hashes" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "policy_storage_objects_pkey" PRIMARY KEY ("storage_class", "object_path"),
    CONSTRAINT "policy_storage_objects_storage_class_check" CHECK (("storage_class" = ANY (ARRAY['private'::"text", 'public'::"text"]))),
    CONSTRAINT "policy_storage_objects_object_path_check" CHECK (("object_path" ~ '^policy_safe_v1/'::"text")),
    CONSTRAINT "policy_storage_objects_account_ids_check" CHECK ((cardinality("account_ids") > 0)),
    CONSTRAINT "policy_storage_objects_account_ids_check1" CHECK ((array_position("account_ids", NULL::"text") IS NULL)),
    CONSTRAINT "policy_storage_objects_username_hashes_check" CHECK ((array_position("username_hashes", NULL::"text") IS NULL)),
    CONSTRAINT "policy_storage_objects_username_hashes_check1" CHECK (((cardinality("username_hashes") = 0) OR (array_to_string("username_hashes", ','::"text") ~ '^([0-9a-f]{64})(,[0-9a-f]{64})*$'::"text")))
);
ALTER TABLE "private"."policy_storage_objects" OWNER TO "postgres";
REVOKE ALL ON TABLE "private"."policy_storage_objects" FROM PUBLIC, "anon", "authenticated", "readclient";
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "private"."policy_storage_objects" TO "service_role";

-- Durable keyset checkpoint for the bounded legacy liked-tweet policy sweep.
-- The operator is PostgreSQL-only; no API role can read or change its cursor.
CREATE TABLE IF NOT EXISTS "private"."policy_backfill_progress" (
    "job_name" "text" PRIMARY KEY,
    "last_tweet_id" "text",
    "rows_processed" bigint DEFAULT 0 NOT NULL,
    "authors_backfilled" bigint DEFAULT 0 NOT NULL,
    "tombstones_written" bigint DEFAULT 0 NOT NULL,
    "completed_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "policy_backfill_progress_job_check" CHECK (("job_name" = 'legacy_liked_tweets_v1'::"text")),
    CONSTRAINT "policy_backfill_progress_counts_check" CHECK ((("rows_processed" >= 0) AND ("authors_backfilled" >= 0) AND ("tombstones_written" >= 0)))
);
ALTER TABLE "private"."policy_backfill_progress" OWNER TO "postgres";
REVOKE ALL ON TABLE "private"."policy_backfill_progress" FROM PUBLIC, "anon", "authenticated", "readclient", "service_role";

-- Durable phase checkpoints for the direct historical policy reconciliation.
CREATE TABLE IF NOT EXISTS "private"."policy_historical_reconcile_progress" (
    "job_name" "text" NOT NULL,
    "phase" "text" NOT NULL,
    "policy_version" "text" DEFAULT 'universal_policy_tombstones_v1'::"text" NOT NULL,
    "policy_fingerprint" "text" NOT NULL,
    "rows_affected" bigint DEFAULT 0 NOT NULL,
    "completed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "policy_historical_reconcile_progress_pkey" PRIMARY KEY ("job_name", "phase"),
    CONSTRAINT "policy_historical_reconcile_version_check" CHECK (("policy_version" = 'universal_policy_tombstones_v1'::"text")),
    CONSTRAINT "policy_historical_reconcile_fingerprint_check" CHECK (("policy_fingerprint" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "policy_historical_reconcile_rows_check" CHECK (("rows_affected" >= 0))
);
ALTER TABLE "private"."policy_historical_reconcile_progress" OWNER TO "postgres";
REVOKE ALL ON TABLE "private"."policy_historical_reconcile_progress" FROM PUBLIC, "anon", "authenticated", "readclient", "service_role";

-- Content-free stable-ID retry control for the direct archive-to-ClickHouse
-- sink. It intentionally has no foreign key to archive_upload because an
-- opt-out deletes upload metadata while its tombstone delivery must survive.
CREATE TABLE IF NOT EXISTS "private"."archive_clickhouse_delivery" (
    "archive_upload_id" bigint PRIMARY KEY,
    "account_id" "text" NOT NULL,
    "tweet_ids" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "delivery_state" "text" DEFAULT 'pending'::"text" NOT NULL,
    "attempt_count" integer DEFAULT 0 NOT NULL,
    "last_error_code" "text",
    "next_attempt_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "delivered_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "archive_clickhouse_delivery_account_id_check" CHECK (("account_id" ~ '^(0|[1-9][0-9]*)$'::"text")),
    CONSTRAINT "archive_clickhouse_delivery_tweet_ids_nonnull_check" CHECK ((array_position("tweet_ids", NULL::"text") IS NULL)),
    CONSTRAINT "archive_clickhouse_delivery_tweet_ids_format_check" CHECK (((cardinality("tweet_ids") = 0) OR (array_to_string("tweet_ids", ','::"text") ~ '^((0|[1-9][0-9]*),)*(0|[1-9][0-9]*)$'::"text"))),
    CONSTRAINT "archive_clickhouse_delivery_state_check" CHECK (("delivery_state" = ANY (ARRAY['pending'::"text", 'delivered'::"text"]))),
    CONSTRAINT "archive_clickhouse_delivery_attempt_count_check" CHECK (("attempt_count" >= 0)),
    CONSTRAINT "archive_clickhouse_delivery_error_code_check" CHECK ((("last_error_code" IS NULL) OR ("last_error_code" ~ '^[a-z0-9_]{1,80}$'::"text")))
);
ALTER TABLE "private"."archive_clickhouse_delivery" OWNER TO "postgres";
ALTER TABLE "private"."archive_clickhouse_delivery" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "private"."archive_clickhouse_delivery" FROM PUBLIC, "anon", "authenticated", "readclient", "service_role";
COMMENT ON TABLE "private"."archive_clickhouse_delivery" IS 'Content-free stable-ID retry control for independent new archive ClickHouse delivery; never a source for content reconstruction or historical backfill.';

CREATE TABLE IF NOT EXISTS "private"."archive_clickhouse_graph_purge" (
    "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    "purge_scope" "text" NOT NULL,
    "account_id" "text" NOT NULL,
    "archive_upload_id" bigint,
    "reason" "text" NOT NULL,
    "purge_state" "text" DEFAULT 'pending'::"text" NOT NULL,
    "attempt_count" integer DEFAULT 0 NOT NULL,
    "last_error_code" "text",
    "next_attempt_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    "queued_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "tweet_ids" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "unserved_at" timestamp with time zone,
    "hold_started_at" timestamp with time zone,
    "hold_state" "text",
    "hold_unheld" "text",
    CONSTRAINT "archive_clickhouse_graph_purge_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "archive_clickhouse_graph_purge_account_id_check" CHECK (("account_id" ~ '^(0|[1-9][0-9]*)$'::"text")),
    CONSTRAINT "archive_clickhouse_graph_purge_scope_check" CHECK (((("purge_scope" = 'account'::"text") AND ("archive_upload_id" IS NULL) AND ("reason" = ANY (ARRAY['delete_user_archive'::"text", 'policy_tombstone'::"text"])) AND (cardinality("tweet_ids") = 0)) OR (("purge_scope" = 'archive_upload'::"text") AND ("archive_upload_id" IS NOT NULL) AND ("reason" = 'delete_single_archive'::"text") AND (cardinality("tweet_ids") = 0)) OR (("purge_scope" = 'tweets'::"text") AND ("archive_upload_id" IS NULL) AND ("reason" = ANY (ARRAY['delete_own_tweets'::"text", 'operator_backfill'::"text"])) AND (cardinality("tweet_ids") >= 1) AND (cardinality("tweet_ids") <= 100)))),
    CONSTRAINT "archive_clickhouse_graph_purge_tweet_ids_check" CHECK (((array_position("tweet_ids", NULL::"text") IS NULL) AND ((cardinality("tweet_ids") = 0) OR (array_to_string("tweet_ids", ','::"text") ~ '^((0|[1-9][0-9]{0,19}),)*(0|[1-9][0-9]{0,19})$'::"text")))),
    CONSTRAINT "archive_clickhouse_graph_purge_state_check" CHECK ((("purge_state" = ANY (ARRAY['pending'::"text", 'completed'::"text"])) OR (("purge_state" = ANY (ARRAY['failed'::"text", 'unserved'::"text"])) AND ("purge_scope" = 'tweets'::"text")))),
    CONSTRAINT "archive_clickhouse_graph_purge_unserved_check" CHECK ((("purge_state" <> 'unserved'::"text") OR ("unserved_at" IS NOT NULL))),
    CONSTRAINT "archive_clickhouse_graph_purge_hold_check" CHECK (((("hold_started_at" IS NULL) AND ("hold_state" IS NULL) AND ("hold_unheld" IS NULL)) OR (("purge_scope" = 'tweets'::"text") AND ("hold_started_at" IS NOT NULL) AND (("hold_state" IS NULL) OR ("hold_state" = ANY (ARRAY['held'::"text", 'incomplete'::"text"]))) AND (("hold_unheld" IS NULL) OR ("hold_unheld" ~ '^(error|[a-z_]{1,64}(,[a-z_]{1,64}){0,9})$'::"text")) AND (("hold_state" IS DISTINCT FROM 'incomplete'::"text") OR ("hold_unheld" IS NOT NULL))))),
    CONSTRAINT "archive_clickhouse_graph_purge_attempt_count_check" CHECK (("attempt_count" >= 0)),
    CONSTRAINT "archive_clickhouse_graph_purge_error_code_check" CHECK ((("last_error_code" IS NULL) OR ("last_error_code" ~ '^[a-z0-9_]{1,80}$'::"text")))
);
ALTER TABLE "private"."archive_clickhouse_graph_purge" OWNER TO "postgres";
ALTER TABLE "private"."archive_clickhouse_graph_purge" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "private"."archive_clickhouse_graph_purge" FROM PUBLIC, "anon", "authenticated", "readclient", "service_role";
COMMENT ON TABLE "private"."archive_clickhouse_graph_purge" IS 'Content-free outbox of ClickHouse deletions: archive likes/follows (account and archive_upload scopes) and member tweet deletions (tweets scope, tweet IDs only); drained by the archive processor.';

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

-- Content-free record of member tweet deletion requests; the per-tweet
-- deletion policy that outlives the corpus and the ClickHouse purge.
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

-- Content-free commit receipts and entity ordering guards for the independent
-- canonical PostgreSQL queue consumer. These tables are intentionally private
-- and unavailable to every Data API role, including service_role.
CREATE TABLE IF NOT EXISTS "private"."canonical_ingest_receipts" (
    "event_id" "text" PRIMARY KEY,
    "stream_id" "text" UNIQUE NOT NULL,
    "source" "text" NOT NULL,
    "source_batch_id_hash" "text" NOT NULL,
    "payload_hash" "text" NOT NULL,
    "projected_payload_hash" "text" NOT NULL,
    "mutation_count" integer NOT NULL,
    "committed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "canonical_ingest_receipts_event_id_check" CHECK (("event_id" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "canonical_ingest_receipts_stream_id_check" CHECK (("stream_id" ~ '^[0-9]+-[0-9]+$'::"text")),
    CONSTRAINT "canonical_ingest_receipts_source_check" CHECK (("source" = ANY (ARRAY['extension'::"text", 'autorefresh'::"text", 'archive_upload'::"text", 'manual'::"text", 'backfill'::"text", 'admin_delete'::"text", 'user_delete'::"text"]))),
    CONSTRAINT "canonical_ingest_receipts_source_batch_hash_check" CHECK (("source_batch_id_hash" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "canonical_ingest_receipts_payload_hash_check" CHECK (("payload_hash" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "canonical_ingest_receipts_projected_hash_check" CHECK (("projected_payload_hash" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "canonical_ingest_receipts_mutation_count_check" CHECK ((("mutation_count" > 0) AND ("mutation_count" <= 500)))
);
ALTER TABLE "private"."canonical_ingest_receipts" OWNER TO "postgres";
ALTER TABLE "private"."canonical_ingest_receipts" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "private"."canonical_ingest_receipts" FROM PUBLIC, "anon", "authenticated", "readclient", "service_role";
COMMENT ON TABLE "private"."canonical_ingest_receipts" IS 'Content-free commit receipts for the canonical PostgreSQL queue consumer.';

CREATE TABLE IF NOT EXISTS "private"."canonical_ingest_entity_versions" (
    "entity_type" "text" NOT NULL,
    "entity_key_hash" "text" NOT NULL,
    "version" numeric(40, 0) NOT NULL,
    "event_id" "text" NOT NULL,
    "operation_rank" smallint DEFAULT 1 NOT NULL,
    "applied_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "canonical_ingest_entity_versions_pkey" PRIMARY KEY ("entity_type", "entity_key_hash"),
    CONSTRAINT "canonical_ingest_entity_versions_type_check" CHECK (("entity_type" = ANY (ARRAY['account'::"text", 'tweet_content'::"text", 'tweet_engagement'::"text", 'media'::"text", 'url'::"text", 'mention'::"text", 'relationship'::"text", 'archive_upload'::"text"]))),
    CONSTRAINT "canonical_ingest_entity_versions_key_hash_check" CHECK (("entity_key_hash" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "canonical_ingest_entity_versions_version_check" CHECK (("version" >= (0)::numeric)),
    CONSTRAINT "canonical_ingest_entity_versions_event_id_check" CHECK (("event_id" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "canonical_ingest_entity_versions_operation_rank_check" CHECK (("operation_rank" = ANY (ARRAY[1, 2])))
);
ALTER TABLE "private"."canonical_ingest_entity_versions" OWNER TO "postgres";
ALTER TABLE "private"."canonical_ingest_entity_versions" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "private"."canonical_ingest_entity_versions" FROM PUBLIC, "anon", "authenticated", "readclient", "service_role";
COMMENT ON TABLE "private"."canonical_ingest_entity_versions" IS 'Content-free latest-version guards for idempotent canonical PostgreSQL projection.';

-- public.all_account
CREATE TABLE IF NOT EXISTS "public"."all_account" (
    "account_id" "text" NOT NULL,
    "created_via" "text" NOT NULL,
    "username" "text" NOT NULL,
    "created_at" timestamp with time zone NOT NULL,
    "account_display_name" "text" NOT NULL,
    "num_tweets" integer DEFAULT 0,
    "num_following" integer DEFAULT 0,
    "num_followers" integer DEFAULT 0,
    "num_likes" integer DEFAULT 0,
    "is_tombstone" boolean DEFAULT false NOT NULL,
    "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.05');
ALTER TABLE "public"."all_account" OWNER TO "postgres";
COMMENT ON COLUMN "public"."all_account"."is_tombstone" IS 'True for a policy-minimal account placeholder; authorized imports hydrate it in place.';

-- public.archive_upload
CREATE TABLE IF NOT EXISTS "public"."archive_upload" (
    "id" bigint NOT NULL,
    "account_id" "text" NOT NULL,
    "archive_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    "keep_private" boolean DEFAULT false,
    "upload_likes" boolean DEFAULT true,
    "start_date" "date",
    "end_date" "date",
    "upload_phase" "public"."upload_phase_enum" DEFAULT 'uploading'::"public"."upload_phase_enum",
    "username" "text",
    "storage_path" "text",
    "storage_sha256" "text",
    "commit_claim_id" uuid,
    "commit_heartbeat_at" timestamp with time zone,
    "commit_attempts" integer DEFAULT 0 NOT NULL,
    CONSTRAINT archive_upload_commit_lease CHECK (
      commit_attempts >= 0 AND (
        upload_phase IS DISTINCT FROM 'committing'
        OR (commit_claim_id IS NOT NULL AND commit_heartbeat_at IS NOT NULL)
      )
    ),
    CONSTRAINT archive_upload_storage_reference CHECK (
      (storage_path IS NULL AND storage_sha256 IS NULL) OR
      (storage_path IS NOT NULL AND storage_sha256 IS NOT NULL AND username IS NOT NULL
       AND storage_sha256 ~ '^[a-f0-9]{64}$'
       AND storage_path ~ '^[a-z0-9_]{1,15}/[a-f0-9-]{36}/archive[.]json$'
       AND split_part(storage_path, '/', 1) = lower(username))
    )
);
ALTER TABLE "public"."archive_upload" OWNER TO "postgres";
COMMENT ON COLUMN "public"."archive_upload"."username" IS 'Username/handle at the time of archive upload - used to locate archive files in storage';
COMMENT ON COLUMN "public"."archive_upload"."commit_claim_id" IS 'Archive-worker claim for a row in the committing phase; NULL in every other phase.';
COMMENT ON COLUMN "public"."archive_upload"."commit_heartbeat_at" IS 'Last archive-worker heartbeat for the committing claim; an expired heartbeat lets the next run reclaim the row.';
COMMENT ON COLUMN "public"."archive_upload"."commit_attempts" IS 'Number of times an expired committing claim was reclaimed; the worker fails the upload once it reaches its limit.';

-- public.likes
CREATE TABLE IF NOT EXISTS "public"."likes" (
    "id" bigint NOT NULL,
    "account_id" "text" NOT NULL,
    "liked_tweet_id" "text" NOT NULL,
    "archive_upload_id" bigint,
    "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "public"."likes" OWNER TO "postgres";

-- public.mentioned_users
CREATE TABLE IF NOT EXISTS "public"."mentioned_users" (
    "user_id" "text" NOT NULL,
    "name" "text" NOT NULL,
    "screen_name" "text" NOT NULL,
    "is_tombstone" boolean DEFAULT false NOT NULL,
    "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.05');
ALTER TABLE "public"."mentioned_users" OWNER TO "postgres";

-- public.tweets
CREATE TABLE IF NOT EXISTS "public"."tweets" (
    "tweet_id" "text" NOT NULL,
    "account_id" "text" NOT NULL,
    "created_at" timestamp with time zone NOT NULL,
    "full_text" "text" NOT NULL,
    "retweet_count" integer,
    "favorite_count" integer NOT NULL,
    "reply_to_tweet_id" "text",
    "reply_to_user_id" "text",
    "reply_to_username" "text",
    "archive_upload_id" bigint,
    "is_tombstone" boolean DEFAULT false NOT NULL,
    "fts" "tsvector" GENERATED ALWAYS AS ("to_tsvector"('"english"'::"regconfig", "full_text")) STORED,
    "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP
)
WITH ("autovacuum_vacuum_scale_factor"='0.10', "autovacuum_analyze_scale_factor"='0.05', "fillfactor"='90');
ALTER TABLE "public"."tweets" OWNER TO "postgres";
COMMENT ON COLUMN "public"."tweets"."is_tombstone" IS 'True for a policy-minimal tweet placeholder containing stable IDs but no authored content.';

-- public.user_mentions
CREATE TABLE IF NOT EXISTS "public"."user_mentions" (
    "id" bigint NOT NULL,
    "mentioned_user_id" "text" NOT NULL,
    "tweet_id" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.05');
ALTER TABLE "public"."user_mentions" OWNER TO "postgres";

-- public.all_profile
CREATE TABLE IF NOT EXISTS "public"."all_profile" (
    "account_id" "text" NOT NULL,
    "bio" "text",
    "website" "text",
    "location" "text",
    "avatar_media_url" "text",
    "header_media_url" "text",
    "archive_upload_id" bigint,
    "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.05');
ALTER TABLE "public"."all_profile" OWNER TO "postgres";

-- public.conversations
CREATE TABLE IF NOT EXISTS "public"."conversations" (
    "tweet_id" "text" NOT NULL,
    "conversation_id" "text"
);
ALTER TABLE "public"."conversations" OWNER TO "postgres";

-- public.tweet_urls
CREATE TABLE IF NOT EXISTS "public"."tweet_urls" (
    "id" bigint NOT NULL,
    "url" "text" NOT NULL,
    "expanded_url" "text",
    "display_url" "text" NOT NULL,
    "tweet_id" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.05');
ALTER TABLE "public"."tweet_urls" OWNER TO "postgres";

-- public.followers
CREATE TABLE IF NOT EXISTS "public"."followers" (
    "id" bigint NOT NULL,
    "account_id" "text" NOT NULL,
    "follower_account_id" "text" NOT NULL,
    "archive_upload_id" bigint,
    "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.05');
ALTER TABLE "public"."followers" OWNER TO "postgres";

-- public.following
CREATE TABLE IF NOT EXISTS "public"."following" (
    "id" bigint NOT NULL,
    "account_id" "text" NOT NULL,
    "following_account_id" "text" NOT NULL,
    "archive_upload_id" bigint,
    "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP
)
WITH ("autovacuum_vacuum_scale_factor"='0.05', "autovacuum_analyze_scale_factor"='0.05');
ALTER TABLE "public"."following" OWNER TO "postgres";

-- public.liked_tweets
CREATE TABLE IF NOT EXISTS "public"."liked_tweets" (
    "tweet_id" "text" NOT NULL,
    "full_text" "text" NOT NULL,
    "author_account_id" "text",
    "is_tombstone" boolean DEFAULT false NOT NULL,
    "fts" "tsvector" GENERATED ALWAYS AS ("to_tsvector"('"english"'::"regconfig", "full_text")) STORED
);
ALTER TABLE "public"."liked_tweets" OWNER TO "postgres";

-- public.tweet_media
CREATE TABLE IF NOT EXISTS "public"."tweet_media" (
    "media_id" bigint NOT NULL,
    "tweet_id" "text" NOT NULL,
    "media_url" "text" NOT NULL,
    "media_type" "text" NOT NULL,
    "width" integer,
    "height" integer,
    "archive_upload_id" bigint,
    "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "public"."tweet_media" OWNER TO "postgres";

-- public.scraper_count
CREATE TABLE IF NOT EXISTS "public"."scraper_count" (
    "count" bigint
);
ALTER TABLE "public"."scraper_count" OWNER TO "postgres";

-- public.optin
CREATE TABLE IF NOT EXISTS "public"."optin" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "username" "text" NOT NULL,
    "twitter_user_id" "text",
    "opted_in" boolean DEFAULT false NOT NULL,
    "terms_version" "text" DEFAULT 'v1.0'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "opted_in_at" timestamp with time zone,
    "opted_out_at" timestamp with time zone,
    "explicit_optout" boolean DEFAULT false,
    "opt_out_reason" "text"
);
ALTER TABLE "public"."optin" OWNER TO "postgres";

-- tes.blocked_scraping_users
CREATE TABLE IF NOT EXISTS "tes"."blocked_scraping_users" (
    "account_id" "text" NOT NULL,
    "block_source" "text" DEFAULT 'admin'::"text" NOT NULL,
    "username" "text",
    "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "tes"."blocked_scraping_users" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS public.quote_tweets (
    tweet_id TEXT NOT NULL,
    quoted_tweet_id TEXT NOT NULL,
    
    -- Composite primary key
    PRIMARY KEY (tweet_id, quoted_tweet_id)
);

ALTER TABLE "public"."quote_tweets" OWNER TO "postgres";
COMMENT ON TABLE "public"."quote_tweets" IS 'Stores relationships between tweets and their quoted tweets';
COMMENT ON COLUMN "public"."quote_tweets"."tweet_id" IS 'The ID of the tweet that contains the quote';
COMMENT ON COLUMN "public"."quote_tweets"."quoted_tweet_id" IS 'The ID of the tweet being quoted';

CREATE TABLE IF NOT EXISTS public.retweets (
    tweet_id TEXT NOT NULL PRIMARY KEY,
    retweeted_tweet_id TEXT NULL
);

ALTER TABLE "public"."retweets" OWNER TO "postgres";
COMMENT ON TABLE "public"."retweets" IS 'Stores relationships between tweets and their retweeted tweets';
COMMENT ON COLUMN "public"."retweets"."tweet_id" IS 'The ID of the retweet';
COMMENT ON COLUMN "public"."retweets"."retweeted_tweet_id" IS 'The ID of the original tweet being retweeted';

-- ca_autorefresh.account_refresh_log
-- No PK or FK to all_account is declared: migrations never create them
-- (20260520020000 creates only the column). Production may still have the
-- legacy FK noted in 20260318160000; add an idempotent migration before
-- declaring it here.
CREATE TABLE IF NOT EXISTS "ca_autorefresh"."account_refresh_log" (
    "account_id" "text" NOT NULL
);
ALTER TABLE "ca_autorefresh"."account_refresh_log" OWNER TO "postgres";

-- Append-only event log of user actions in the archive: uploads, opt-in/out state
-- changes, and deletes. account_id (= twitter account, JWT provider_id) and user_id
-- (auth.users.id at the time) are both nullable so events recorded after a delete
-- still land cleanly. metadata is for ad-hoc per-event details (archive_upload_id,
-- archive_at, etc.); notes is free-form.
CREATE TABLE IF NOT EXISTS "public"."user_action_log" (
    "id"          BIGSERIAL PRIMARY KEY,
    "account_id"  TEXT,
    "user_id"     UUID,
    "action_type" TEXT NOT NULL,
    "metadata"    JSONB,
    "notes"       TEXT,
    "created_at"  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE "public"."user_action_log" OWNER TO "postgres";

-- Daily Digest editorial state. Analytical candidates come from ClickHouse,
-- while PostgreSQL owns prompt/run history and publication status.
CREATE TABLE IF NOT EXISTS "public"."digest_prompt_versions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "version" bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    "label" text NOT NULL,
    "system_prompt" text NOT NULL,
    "user_prompt_template" text NOT NULL,
    "model" text NOT NULL,
    "parameters" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "created_by" uuid,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "digest_prompt_versions_label_length" CHECK (char_length(label) BETWEEN 1 AND 120),
    CONSTRAINT "digest_prompt_versions_system_prompt_length" CHECK (char_length(system_prompt) BETWEEN 1 AND 20000),
    CONSTRAINT "digest_prompt_versions_user_prompt_length" CHECK (char_length(user_prompt_template) BETWEEN 1 AND 20000),
    CONSTRAINT "digest_prompt_versions_model_length" CHECK (char_length(model) BETWEEN 1 AND 120),
    CONSTRAINT "digest_prompt_versions_parameters_object" CHECK (jsonb_typeof(parameters) = 'object')
);
ALTER TABLE "public"."digest_prompt_versions" OWNER TO "postgres";
COMMENT ON TABLE "public"."digest_prompt_versions" IS 'Immutable prompt and model configurations for reproducible Daily Digest experiments.';

CREATE TABLE IF NOT EXISTS "public"."digest_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "digest_date" date NOT NULL,
    "status" text NOT NULL DEFAULT 'candidates_ready',
    "prompt_version_id" uuid NOT NULL REFERENCES "public"."digest_prompt_versions"("id"),
    "window_start" timestamptz NOT NULL,
    "window_end" timestamptz NOT NULL,
    "candidates" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "model_request" jsonb,
    "raw_response" jsonb,
    "parsed_output" jsonb,
    "events" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "response_id" text,
    "model" text,
    "input_tokens" integer,
    "output_tokens" integer,
    "total_tokens" integer,
    "duration_ms" integer,
    "error" text,
    "created_by" uuid,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "started_at" timestamptz,
    "completed_at" timestamptz,
    "updated_at" timestamptz NOT NULL DEFAULT now(),
    "workflow_run_id" text,
    "parent_run_id" uuid REFERENCES "public"."digest_runs"("id"),
    "revision_instruction" text,
    CONSTRAINT "digest_runs_status_check" CHECK (status IN ('candidates_ready', 'running', 'completed', 'failed')),
    CONSTRAINT "digest_runs_window_check" CHECK (window_end > window_start),
    CONSTRAINT "digest_runs_candidates_array" CHECK (jsonb_typeof(candidates) = 'array'),
    CONSTRAINT "digest_runs_events_array" CHECK (jsonb_typeof(events) = 'array'),
    CONSTRAINT "digest_runs_model_request_object" CHECK (model_request IS NULL OR jsonb_typeof(model_request) = 'object'),
    CONSTRAINT "digest_runs_raw_response_object" CHECK (raw_response IS NULL OR jsonb_typeof(raw_response) = 'object'),
    CONSTRAINT "digest_runs_parsed_output_object" CHECK (parsed_output IS NULL OR jsonb_typeof(parsed_output) = 'object'),
    CONSTRAINT "digest_runs_token_counts_nonnegative" CHECK (coalesce(input_tokens, 0) >= 0 AND coalesce(output_tokens, 0) >= 0 AND coalesce(total_tokens, 0) >= 0),
    CONSTRAINT "digest_runs_duration_nonnegative" CHECK (duration_ms IS NULL OR duration_ms >= 0),
    CONSTRAINT "digest_runs_revision_instruction_length" CHECK (revision_instruction IS NULL OR char_length(revision_instruction) BETWEEN 1 AND 2000),
    CONSTRAINT "digest_runs_revision_parent_check" CHECK ((revision_instruction IS NULL AND parent_run_id IS NULL) OR (revision_instruction IS NOT NULL AND parent_run_id IS NOT NULL))
);
ALTER TABLE "public"."digest_runs" OWNER TO "postgres";
COMMENT ON TABLE "public"."digest_runs" IS 'Observable Daily Digest runs with exact candidates, model request/response, parsed output, usage, and event trace.';
COMMENT ON COLUMN "public"."digest_runs"."workflow_run_id" IS 'Vercel Workflow run that durably executes this generation after the initiating request returns.';
COMMENT ON COLUMN "public"."digest_runs"."parent_run_id" IS 'Completed digest run whose output an editorial revision builds on.';
COMMENT ON COLUMN "public"."digest_runs"."revision_instruction" IS 'Editor request applied by this immutable revision generation run.';

CREATE TABLE IF NOT EXISTS "public"."digest_editions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "issue_number" bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    "digest_date" date NOT NULL,
    "version" integer NOT NULL,
    "status" text NOT NULL DEFAULT 'draft',
    "source_run_id" uuid NOT NULL REFERENCES "public"."digest_runs"("id"),
    "content" jsonb NOT NULL,
    "created_by" uuid,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "published_at" timestamptz,
    "updated_at" timestamptz NOT NULL DEFAULT now(),
    "view_count" bigint NOT NULL DEFAULT 0,
    CONSTRAINT "digest_editions_date_version_key" UNIQUE ("digest_date", "version"),
    CONSTRAINT "digest_editions_version_positive" CHECK (version > 0),
    CONSTRAINT "digest_editions_view_count_nonnegative" CHECK (view_count >= 0),
    CONSTRAINT "digest_editions_status_check" CHECK (status IN ('draft', 'published', 'archived')),
    CONSTRAINT "digest_editions_content_object" CHECK (jsonb_typeof(content) = 'object'),
    CONSTRAINT "digest_editions_publication_time_check" CHECK ((status = 'published' AND published_at IS NOT NULL) OR status <> 'published')
);
ALTER TABLE "public"."digest_editions" OWNER TO "postgres";
COMMENT ON TABLE "public"."digest_editions" IS 'Versioned static Daily Digest artifacts. Only rows with status=published are publicly readable.';

-- Daily Digest email subscriptions. Single opt-in: a row exists only after
-- someone submits their address, confirmed_at is stamped at that moment,
-- sends go only to rows with confirmed_at set, and unsubscribed_at
-- permanently wins over both. Service-role only; tokens are the sole
-- credential in unsubscribe links, so rows must never be readable by anon or
-- authenticated clients.
CREATE TABLE IF NOT EXISTS "public"."digest_email_subscriptions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "email" text NOT NULL,
    -- Trusted Twitter provider id captured when the subscriber was signed in,
    -- so settings can show and manage the subscription. Nullable: guests
    -- subscribe with just an email.
    "account_id" text,
    "token" uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    "confirmed_at" timestamptz,
    "unsubscribed_at" timestamptz,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "updated_at" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "digest_email_subscriptions_email_length" CHECK (char_length(email) BETWEEN 3 AND 320),
    CONSTRAINT "digest_email_subscriptions_email_format" CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$')
);
ALTER TABLE "public"."digest_email_subscriptions" OWNER TO "postgres";

-- One row per (edition, subscription) delivery so a re-run of the send cron
-- can never email the same edition to the same address twice.
CREATE TABLE IF NOT EXISTS "public"."digest_email_sends" (
    "edition_id" uuid NOT NULL REFERENCES "public"."digest_editions"("id") ON DELETE CASCADE,
    "subscription_id" uuid NOT NULL REFERENCES "public"."digest_email_subscriptions"("id") ON DELETE CASCADE,
    "message_id" text,
    "sent_at" timestamptz NOT NULL DEFAULT now(),
    "open_token" uuid UNIQUE,
    "opened_at" timestamptz,
    PRIMARY KEY ("edition_id", "subscription_id")
);
ALTER TABLE "public"."digest_email_sends" OWNER TO "postgres";

-- Reader appreciation for a published edition. One like per user per edition;
-- writes go through the API's service-role client after session verification.
CREATE TABLE IF NOT EXISTS "public"."digest_edition_likes" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "edition_id" uuid NOT NULL REFERENCES "public"."digest_editions"("id") ON DELETE CASCADE,
    "user_id" uuid NOT NULL REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "digest_edition_likes_edition_user_key" UNIQUE ("edition_id", "user_id")
);
ALTER TABLE "public"."digest_edition_likes" OWNER TO "postgres";

-- Generated editorial titles and summaries for archive permalink pages. One
-- row per connected sequence (a single tweet or a thread), shared by every
-- permalink inside it. Ineligible outcomes are stored too, so a low-content
-- post is judged once. Writes come only from the server's service-role client.
CREATE TABLE IF NOT EXISTS "public"."tweet_page_summaries" (
    "subject_key" text PRIMARY KEY,
    "kind" text NOT NULL CHECK ("kind" IN ('tweet', 'thread')),
    "tweet_ids" text[] NOT NULL CHECK (cardinality("tweet_ids") > 0),
    "eligible" boolean NOT NULL,
    "title" text,
    "description" text,
    "ineligible_reason" text,
    "model" text NOT NULL,
    "prompt_version" integer NOT NULL,
    "generated_at" timestamptz NOT NULL DEFAULT now(),
    "search_vector" tsvector GENERATED ALWAYS AS (
        to_tsvector('english', coalesce("title", '') || ' ' || coalesce("description", ''))
    ) STORED,
    CONSTRAINT "tweet_page_summaries_eligible_has_copy" CHECK (
        NOT "eligible" OR ("title" IS NOT NULL AND "description" IS NOT NULL)
    )
);
ALTER TABLE "public"."tweet_page_summaries" OWNER TO "postgres";

-- One row per agentic search question, keyed by a search run id the server
-- picks before the workflow starts (older rows use their workflow run id).
-- Private to the asker: only the server's service-role client reads or writes
-- it, and route code checks ownership. Also backs the per-member and global
-- budgets.
CREATE TABLE IF NOT EXISTS "public"."agent_search_runs" (
    "id" text PRIMARY KEY,
    "account_id" text NOT NULL,
    "conversation_id" text CHECK (length("conversation_id") <= 100),
    "question" text NOT NULL CHECK (length("question") <= 1000),
    "status" text NOT NULL CHECK ("status" IN ('running', 'completed', 'failed')),
    "model" text NOT NULL,
    "started_at" timestamptz NOT NULL DEFAULT now(),
    "completed_at" timestamptz,
    "answer" text,
    "cited_tweet_ids" text[] NOT NULL DEFAULT '{}',
    "invalid_citation_ids" text[] NOT NULL DEFAULT '{}',
    "tool_calls" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "input_tokens" integer NOT NULL DEFAULT 0,
    "output_tokens" integer NOT NULL DEFAULT 0,
    "cost_usd" numeric NOT NULL DEFAULT 0,
    "error" text,
    -- The answer's message parts with tweets reduced to ids; tweets are
    -- fetched again through the gateway when a past answer is opened.
    "parts" jsonb,
    -- The Workflow run executing it; null until the workflow has started.
    "workflow_run_id" text,
    -- Who paid for the planner: the house key or the member's own key. The
    -- key itself is never stored.
    "key_source" text NOT NULL DEFAULT 'house' CONSTRAINT "agent_search_runs_key_source_check" CHECK ("key_source" IN ('house', 'own')),
    -- Set when the member deletes the run: its content is cleared and its
    -- accounting stays, so deleting never gives back questions or budget.
    "deleted_at" timestamptz
);
ALTER TABLE "public"."agent_search_runs" OWNER TO "postgres";

-- Conversations their asker chose to share. A row makes the conversation
-- readable by anyone with its link, signed in or not, as long as every run
-- in it belongs to account_id; removing the row stops sharing. Deleting the
-- conversation removes it too. Service role only, like the runs.
CREATE TABLE IF NOT EXISTS "public"."agent_search_shared_conversations" (
    "conversation_id" text PRIMARY KEY CHECK (length("conversation_id") <= 100),
    "account_id" text NOT NULL,
    "shared_at" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE "public"."agent_search_shared_conversations" OWNER TO "postgres";

-- Reader comments on a published edition. The display identity is captured at
-- write time so rendering never joins auth.users; writes go through the API's
-- service-role client after session verification. Deletes are soft so a thread
-- keeps its shape.
CREATE TABLE IF NOT EXISTS "public"."digest_edition_comments" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "edition_id" uuid NOT NULL REFERENCES "public"."digest_editions"("id") ON DELETE CASCADE,
    "user_id" uuid NOT NULL REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "content" text NOT NULL,
    "username" text,
    "display_name" text,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "updated_at" timestamptz NOT NULL DEFAULT now(),
    "deleted_at" timestamptz,
    CONSTRAINT "digest_edition_comments_content_length_check"
      CHECK (char_length("content") BETWEEN 1 AND 2000)
);
ALTER TABLE "public"."digest_edition_comments" OWNER TO "postgres";

-- Likes made on Community Archive itself, distinct from the archived X likes
-- in "likes"/"liked_tweets". One row is one public record shaped for a later
-- atproto port: "id" is the record key, "account_id" the actor, "tweet_id" the
-- subject, "created_at" the record time. One like per X account per tweet;
-- "user_id" only ties the row to the auth user for cascade deletion. The
-- subject is not a foreign key because tweets may live only in ClickHouse.
CREATE TABLE IF NOT EXISTS "public"."ca_tweet_likes" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "user_id" uuid NOT NULL REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "account_id" text NOT NULL,
    "tweet_id" text NOT NULL,
    "username" text,
    "display_name" text,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "ca_tweet_likes_account_tweet_key" UNIQUE ("account_id", "tweet_id"),
    CONSTRAINT "ca_tweet_likes_account_id_check" CHECK ("account_id" ~ '^[1-9][0-9]{0,19}$'),
    CONSTRAINT "ca_tweet_likes_tweet_id_check" CHECK ("tweet_id" ~ '^[1-9][0-9]{0,19}$')
);
ALTER TABLE "public"."ca_tweet_likes" OWNER TO "postgres";

-- Reader likes and comments on strands. Strands live in the community app
-- data snapshot rather than a table, so rows key on the seed tweet id. Both
-- tables are service-role only: visibility is decided in application code.
CREATE TABLE IF NOT EXISTS "public"."strand_likes" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "strand_id" text NOT NULL,
    "user_id" uuid NOT NULL REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "strand_likes_strand_user_key" UNIQUE ("strand_id", "user_id"),
    CONSTRAINT "strand_likes_strand_id_check" CHECK ("strand_id" ~ '^[0-9]{1,20}$')
);
ALTER TABLE "public"."strand_likes" OWNER TO "postgres";

CREATE TABLE IF NOT EXISTS "public"."strand_comments" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "strand_id" text NOT NULL,
    "user_id" uuid NOT NULL REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "content" text NOT NULL,
    "username" text,
    "display_name" text,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "updated_at" timestamptz NOT NULL DEFAULT now(),
    "deleted_at" timestamptz,
    CONSTRAINT "strand_comments_strand_id_check" CHECK ("strand_id" ~ '^[0-9]{1,20}$'),
    CONSTRAINT "strand_comments_content_length_check"
      CHECK (char_length("content") BETWEEN 1 AND 2000)
);
ALTER TABLE "public"."strand_comments" OWNER TO "postgres";

-- Moderated Community Gallery submissions. Signed-in users submit through the
-- server; only published rows are exposed to public clients. Covers remain in
-- a private Storage bucket and are served through a status-gated route.
CREATE TABLE IF NOT EXISTS "public"."community_projects" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "slug" text NOT NULL UNIQUE,
    "name" text NOT NULL,
    "project_url" text NOT NULL,
    "creator_name" text NOT NULL,
    "creator_handle" text,
    "category" text NOT NULL,
    "description" text NOT NULL,
    "summary" text,
    "archive_use" text NOT NULL,
    "source_post_url" text NOT NULL,
    "tags" text[] NOT NULL DEFAULT ARRAY[]::text[],
    "cover_storage_path" text,
    "cover_mime_type" text,
    "submitted_by" uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    "submitter_username" text NOT NULL,
    "status" text NOT NULL DEFAULT 'pending',
    "featured" boolean NOT NULL DEFAULT false,
    "submitted_at" timestamptz NOT NULL DEFAULT now(),
    "published_by" uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    "published_at" timestamptz,
    CONSTRAINT "community_projects_name_length" CHECK (char_length(name) BETWEEN 1 AND 120),
    CONSTRAINT "community_projects_creator_name_length" CHECK (char_length(creator_name) BETWEEN 1 AND 120),
    CONSTRAINT "community_projects_creator_handle_length" CHECK (creator_handle IS NULL OR char_length(creator_handle) BETWEEN 1 AND 80),
    CONSTRAINT "community_projects_description_length" CHECK (char_length(description) BETWEEN 1 AND 360),
    CONSTRAINT "community_projects_summary_length" CHECK (summary IS NULL OR char_length(summary) BETWEEN 1 AND 160),
    CONSTRAINT "community_projects_archive_use_length" CHECK (char_length(archive_use) BETWEEN 1 AND 500),
    CONSTRAINT "community_projects_category_check" CHECK (category IN ('Tools', 'Experiments', 'Research', 'Games')),
    CONSTRAINT "community_projects_status_check" CHECK (status IN ('pending', 'published')),
    CONSTRAINT "community_projects_tags_count" CHECK (cardinality(tags) <= 8),
    CONSTRAINT "community_projects_cover_pair" CHECK ((cover_storage_path IS NULL) = (cover_mime_type IS NULL)),
    CONSTRAINT "community_projects_cover_mime" CHECK (cover_mime_type IS NULL OR cover_mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
    CONSTRAINT "community_projects_publication_state" CHECK (
      (status = 'published' AND published_at IS NOT NULL)
      OR (status = 'pending' AND published_at IS NULL AND published_by IS NULL)
    )
);
ALTER TABLE "public"."community_projects" OWNER TO "postgres";

-- Community Gallery likes. Slugs remain stable when a checked-in project is
-- later added to community_projects. project_id is optional for catalog-only
-- entries; writes are performed by server code after the session identity gate.
CREATE TABLE IF NOT EXISTS "public"."community_project_likes" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "project_slug" text NOT NULL,
    "project_id" uuid REFERENCES public.community_projects(id) ON DELETE CASCADE,
    "user_id" uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "community_project_likes_project_user_key" UNIQUE ("project_id", "user_id"),
    CONSTRAINT "community_project_likes_slug_user_key" UNIQUE ("project_slug", "user_id")
);
ALTER TABLE "public"."community_project_likes" OWNER TO "postgres";

-- Community Gallery comments. Soft-deleted so a reader can retract a comment
-- without breaking the thread. The commenter's Twitter username and display
-- name are persisted at write time from the trusted session identity, so the
-- public list never needs to join auth.users.
CREATE TABLE IF NOT EXISTS "public"."community_project_comments" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "project_id" uuid NOT NULL REFERENCES public.community_projects(id) ON DELETE CASCADE,
    "user_id" uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    "content" text NOT NULL,
    "username" text,
    "display_name" text,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "deleted_at" timestamptz,
    CONSTRAINT "community_project_comments_content_length"
      CHECK (char_length("content") >= 1 AND char_length("content") <= 2000)
);
ALTER TABLE "public"."community_project_comments" OWNER TO "postgres";

-- Public profile preferences. PostgreSQL remains authoritative for this
-- owner-controlled policy state; analytical stores only consume the result.
CREATE TABLE IF NOT EXISTS "public"."profile_settings" (
    "account_id" TEXT NOT NULL,
    "download_archive_visible" BOOLEAN NOT NULL DEFAULT TRUE,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE "public"."profile_settings" OWNER TO "postgres";

-- Sparse owner overrides for the generated sections on the overall profile.
-- Year chapters remain entirely generated and are intentionally out of scope.
CREATE TABLE IF NOT EXISTS "public"."profile_curation" (
    "account_id" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "is_hidden" BOOLEAN NOT NULL DEFAULT FALSE,
    "is_featured" BOOLEAN NOT NULL DEFAULT FALSE,
    "position" INTEGER,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE "public"."profile_curation" OWNER TO "postgres";

-- Normalized, server-fetched link metadata shared by every tweet surface.
-- Only service-role code writes this cache; public clients can read it.
CREATE TABLE IF NOT EXISTS "public"."tweet_link_previews" (
    "url_hash" TEXT NOT NULL,
    "normalized_url" TEXT NOT NULL,
    "canonical_url" TEXT,
    "title" TEXT,
    "description" TEXT,
    "image_url" TEXT,
    "site_name" TEXT,
    "content_type" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "fetched_at" TIMESTAMPTZ,
    "expires_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE "public"."tweet_link_previews" OWNER TO "postgres";

-- Private Bulletin opportunities
CREATE TABLE bulletin.decisions (
  tweet_id text PRIMARY KEY,
  account_id text,
  posted_at timestamptz,
  content_hash text NOT NULL,
  version text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','positive','negative','failed')),
  attempts integer NOT NULL DEFAULT 0,
  last_attempt_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bulletin_pending_idx ON bulletin.decisions(updated_at)
  WHERE status IN ('pending','failed');

CREATE TABLE bulletin.opportunities (
  tweet_id text PRIMARY KEY REFERENCES bulletin.decisions(tweet_id) ON DELETE CASCADE,
  content_hash text NOT NULL,
  side text NOT NULL CHECK (side IN ('ask','offer')),
  kind text NOT NULL CHECK (kind IN ('help','feedback','intro','free','invite','opportunity')),
  summary text NOT NULL CHECK (length(summary) BETWEEN 1 AND 500),
  evidence text NOT NULL CHECK (length(evidence)>0),
  topics text[] NOT NULL,
  respond text NOT NULL CHECK (respond IN ('dm','reply','link','like','unknown')),
  standing boolean NOT NULL,
  expires_at date,
  place text,
  model text NOT NULL,
  resolution_state text NOT NULL DEFAULT 'unknown'
    CHECK (resolution_state IN ('unknown','open','resolved')),
  resolution_tweet_id text,
  resolution_content_hash text,
  context_digest text,
  context_checked_at timestamptz,
  CONSTRAINT bulletin_resolution_evidence CHECK (
    (resolution_state='unknown' AND resolution_tweet_id IS NULL AND resolution_content_hash IS NULL)
    OR (resolution_state IN ('open','resolved') AND resolution_tweet_id ~ '^[0-9]{1,20}$'
      AND resolution_content_hash ~ '^[0-9a-f]{64}$'
      AND resolution_tweet_id IS NOT NULL AND resolution_content_hash IS NOT NULL)),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bulletin_resolution_recheck_idx
  ON bulletin.opportunities(context_checked_at NULLS FIRST,tweet_id);

-- Usage survives tweet deletion; it contains no tweet IDs, text or author data.
CREATE TABLE bulletin.calls (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  reserved_usd numeric NOT NULL CHECK (reserved_usd>=0),
  actual_usd numeric CHECK (actual_usd>=0),
  status text NOT NULL DEFAULT 'reserved'
);
CREATE INDEX bulletin_calls_created_idx ON bulletin.calls(created_at);

CREATE TABLE bulletin.worker_state (
  id integer PRIMARY KEY CHECK (id=1),
  cursor_at timestamptz NOT NULL DEFAULT now()-interval '1 day',
  cursor_id text NOT NULL DEFAULT '',
  scan_until timestamptz,
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_success_at timestamptz,
  status text NOT NULL DEFAULT 'not_started',
  counts jsonb NOT NULL DEFAULT '{}'
);
INSERT INTO bulletin.worker_state(id) VALUES (1);

-- Prompt versions are append-only for the application service role.
CREATE TABLE bulletin.prompt_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  body text NOT NULL CHECK (length(btrim(body)) > 0 AND octet_length(body) <= 16000),
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
-- Aggregate run history contains no tweet text or author identifiers.
CREATE TABLE bulletin.runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running',
  counts jsonb NOT NULL DEFAULT '{}',
  model text NOT NULL,
  classifier_version text NOT NULL,
  prompt_version_id bigint REFERENCES bulletin.prompt_versions(id)
);
ALTER TABLE bulletin.calls ADD COLUMN run_id bigint REFERENCES bulletin.runs(id);
CREATE INDEX bulletin_calls_run_idx ON bulletin.calls(run_id);

CREATE TABLE bulletin.scans (
  scan_key text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL,
  cursor_id text NOT NULL DEFAULT '0',
  complete boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (window_end>window_start AND window_end-window_start<=interval '15 days')
);

-- Admin-triggered refreshes are durable, bounded jobs consumed by the worker.
CREATE TABLE bulletin.refresh_requests (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL,
  prompt_version_id bigint NOT NULL REFERENCES bulletin.prompt_versions(id),
  budget_usd numeric NOT NULL CHECK (budget_usd > 0 AND budget_usd <= 1),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','complete','stopped')),
  last_status text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (window_end > window_start AND window_end-window_start <= interval '15 days')
);
CREATE UNIQUE INDEX bulletin_one_active_refresh ON bulletin.refresh_requests ((true))
  WHERE status IN ('queued','running');
ALTER TABLE bulletin.decisions ADD COLUMN refresh_request_id uuid REFERENCES bulletin.refresh_requests(id);
CREATE INDEX bulletin_refresh_pending_idx ON bulletin.decisions(refresh_request_id,updated_at)
  WHERE status IN ('pending','failed');

CREATE INDEX bulletin_runs_refresh_idx ON bulletin.runs ((counts->>'refresh_request_id'))
  WHERE counts ? 'refresh_request_id';

-- Notices a reader hid as not relevant. Private per-reader feedback, kept so
-- recommendations can later learn from it. Undo deletes the row.
CREATE TABLE bulletin.dismissals (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tweet_id text NOT NULL CHECK (tweet_id ~ '^[0-9]{1,20}$'),
  account_id text CHECK (account_id ~ '^[0-9]{1,20}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, tweet_id)
);

-- Jev is prepared beside the legacy processor. The single switch makes
-- publication and rollback atomic without deleting legacy notices.
CREATE TABLE bulletin.pipeline_state (
  id integer PRIMARY KEY CHECK (id=1),
  active text NOT NULL DEFAULT 'legacy' CHECK (active IN ('legacy','jev'))
);
INSERT INTO bulletin.pipeline_state(id) VALUES (1);

CREATE TABLE bulletin.jev_items (
  tweet_id text PRIMARY KEY,
  account_id text NOT NULL,
  posted_at timestamptz NOT NULL,
  content_hash text NOT NULL,
  version text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','failed','ready','rejected')),
  phase text NOT NULL DEFAULT 'disposition' CHECK (phase IN ('disposition','enrich','value')),
  attempts integer NOT NULL DEFAULT 0,
  last_attempt_at timestamptz,
  disposition jsonb,
  enrichment jsonb,
  value_answer jsonb,
  p_opportunity numeric CHECK (p_opportunity BETWEEN 0 AND 1),
  p_direct numeric CHECK (p_direct BETWEEN 0 AND 1),
  p_joke numeric CHECK (p_joke BETWEEN 0 AND 1),
  value_score numeric CHECK (value_score BETWEEN 0 AND 4),
  side text CHECK (side IN ('ask','offer')),
  kind text CHECK (kind IN ('help','feedback','intro','free','invite','opportunity','other')),
  summary text CHECK (length(summary) BETWEEN 1 AND 500),
  evidence text,
  topics text[] NOT NULL DEFAULT '{}',
  respond text CHECK (respond IN ('dm','reply','link','like','unknown')),
  standing boolean NOT NULL DEFAULT false,
  expires_at date,
  place text,
  model text NOT NULL DEFAULT 'typesafe/jev-1.13',
  resolution_state text NOT NULL DEFAULT 'unknown' CHECK (resolution_state IN ('unknown','open','resolved')),
  resolution_tweet_id text,
  resolution_content_hash text,
  context_digest text,
  context_checked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'ready' OR (side IS NOT NULL AND kind IS NOT NULL AND summary IS NOT NULL AND evidence IS NOT NULL)),
  CHECK ((resolution_state='unknown' AND resolution_tweet_id IS NULL AND resolution_content_hash IS NULL)
    OR (resolution_state IN ('open','resolved') AND resolution_tweet_id ~ '^[0-9]{1,20}$'
      AND resolution_content_hash ~ '^[0-9a-f]{64}$'))
);
CREATE INDEX bulletin_jev_pending_idx ON bulletin.jev_items(updated_at)
  WHERE status IN ('pending','failed');
CREATE INDEX bulletin_jev_ready_idx ON bulletin.jev_items(posted_at DESC)
  WHERE status='ready';
CREATE INDEX bulletin_jev_resolution_idx ON bulletin.jev_items(context_checked_at NULLS FIRST,tweet_id)
  WHERE status='ready';

-- Self-service keys for the public read API at analytics.community-archive.org/v1.
-- A consumer is the signed-in owner and keeps a stable ID across key rotation;
-- each key is a revocable credential. Only the SHA-256 of a key is stored. The
-- website issues and revokes keys; the gateway resolves them through a
-- server-to-server website route and never holds database credentials.
CREATE TABLE private.public_api_consumers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id text CHECK (account_id ~ '^[0-9]{1,20}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE private.public_api_keys (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9]{16}$'),
  consumer_id uuid NOT NULL REFERENCES private.public_api_consumers(id) ON DELETE CASCADE,
  label text CHECK (label IS NULL OR length(label) BETWEEN 1 AND 80),
  key_sha256 text NOT NULL UNIQUE CHECK (key_sha256 ~ '^[0-9a-f]{64}$'),
  scopes text[] NOT NULL DEFAULT ARRAY['corpus:read']::text[]
    CHECK (cardinality(scopes) > 0 AND scopes <@ ARRAY['corpus:read']::text[]),
  requests_per_minute integer NOT NULL DEFAULT 60 CHECK (requests_per_minute BETWEEN 1 AND 6000),
  requests_per_day integer NOT NULL DEFAULT 20000 CHECK (requests_per_day BETWEEN 1 AND 5000000),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  -- Approximate: refreshed when the gateway re-verifies the key (at most every
  -- two minutes per key), never by a write on each data request.
  last_used_at timestamptz,
  revoked_at timestamptz,
  CHECK (expires_at IS NULL OR expires_at > created_at)
);
CREATE INDEX public_api_keys_consumer_idx ON private.public_api_keys(consumer_id, created_at DESC);

-- Collection preference is separate from membership and destructive policy blocks.
-- No row preserves legacy behavior. Never feed this table into policy_account_is_blocked.
CREATE TABLE public.account_collection_preferences (
  account_id text PRIMARY KEY CHECK (account_id ~ '^[1-9][0-9]{0,19}$'),
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_collection_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_collection_preferences FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.account_collection_preferences TO service_role;
COMMENT ON TABLE public.account_collection_preferences IS
  'Owner collection preference. False discards automatic observations without deleting content or blocking owner uploads. Absent rows preserve legacy behavior.';

-- Editorial directory visibility only; never changes membership or consent.
CREATE TABLE public.directory_hidden_users (
    visibility_key text PRIMARY KEY,
    account_id text,
    username text NOT NULL,
    hidden_by uuid,
    hidden_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT directory_hidden_users_identity CHECK (
        username ~ '^[a-z0-9_]{1,15}$' AND
        ((account_id IS NOT NULL AND account_id ~ '^[0-9]{1,20}$'
          AND visibility_key = 'id:' || account_id)
         OR (account_id IS NULL AND visibility_key = 'username:' || username))
    )
);

-- AI-written stories for the homepage trending terms, one row per story per day.
CREATE TABLE IF NOT EXISTS "public"."trend_stories" (
  "id" uuid primary key default gen_random_uuid(),
  -- The UTC day the terms were featured on the homepage (the trend window's
  -- exclusive end; the window covers the seven days before it).
  "trend_date" date not null,
  "slug" text not null check ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length("slug") <= 80),
  "position" smallint not null check ("position" between 0 and 20),
  "lane" text not null check ("lane" in ('emerging', 'rising', 'falling')),
  -- Every homepage term this story absorbed; the first is the display term.
  "terms" text[] not null check (cardinality("terms") between 1 and 6),
  "label" text not null check (length("label") between 1 and 60),
  "title" text not null check (length("title") between 4 and 140),
  "tooltip" text not null check (length("tooltip") between 10 and 280),
  "summary" text not null check (length("summary") between 20 and 1200),
  "bullets" jsonb not null default '[]'::jsonb check (jsonb_typeof("bullets") = 'array'),
  -- Frozen PortalTweet snapshots, like digest edition stories.
  "tweets" jsonb not null default '[]'::jsonb check (jsonb_typeof("tweets") = 'array'),
  -- Counts behind the terms at generation time (per-term tweets/authors/change).
  "stats" jsonb not null default '{}'::jsonb check (jsonb_typeof("stats") = 'object'),
  "window_since" date not null,
  "window_until" date not null,
  "model" text,
  "generated_at" timestamptz not null default now(),
  unique ("trend_date", "slug")
);
ALTER TABLE "public"."trend_stories" OWNER TO "postgres";

-- Forecast track record (admin-only research tool). One uploaded run of the
-- control-panel track_record pipeline: aggregates in the run row, and each
-- member's forecasts and score in an author row. Only the latest run is kept.
CREATE TABLE IF NOT EXISTS private.forecast_track_record_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  as_of date,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  -- Aggregate counts only: funnel, method, calibration, spread test, audits.
  summary jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(summary) = 'object')
);
ALTER TABLE private.forecast_track_record_runs OWNER TO postgres;

CREATE TABLE IF NOT EXISTS private.forecast_track_record_authors (
  run_id bigint NOT NULL REFERENCES private.forecast_track_record_runs(id) ON DELETE CASCADE,
  account_id text NOT NULL CHECK (account_id ~ '^[1-9][0-9]{0,19}$'),
  username text NOT NULL,
  score jsonb,
  profile jsonb,
  claims jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(claims) = 'array'),
  PRIMARY KEY (run_id, account_id)
);
ALTER TABLE private.forecast_track_record_authors OWNER TO postgres;

-- Keyword search alerts and generic notifications (service-role only).
CREATE TABLE IF NOT EXISTS "public"."search_alerts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "user_id" uuid NOT NULL REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "query" text NOT NULL,
    "mode" text NOT NULL DEFAULT 'all',
    "from_user" text,
    "email_enabled" boolean NOT NULL DEFAULT false,
    -- Last successful check; the cron checks the stalest alerts first. Which
    -- tweets are new is decided by search_alert_matches, not by this time.
    "last_checked_at" timestamptz NOT NULL DEFAULT now(),
    "last_seen_tweet_id" text,
    "last_error" text,
    "last_error_at" timestamptz,
    -- Also the history floor: tweets created before the alert are never
    -- reported, so a new alert does not flood with old matches.
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "updated_at" timestamptz NOT NULL DEFAULT now(),
    "deleted_at" timestamptz,
    CONSTRAINT "search_alerts_query_length" CHECK (char_length(btrim("query")) BETWEEN 1 AND 200),
    CONSTRAINT "search_alerts_mode_check" CHECK ("mode" IN ('phrase', 'all')),
    CONSTRAINT "search_alerts_from_user_format" CHECK ("from_user" IS NULL OR "from_user" ~ '^[a-z0-9_]{1,15}$'),
    CONSTRAINT "search_alerts_seen_tweet_format" CHECK ("last_seen_tweet_id" IS NULL OR "last_seen_tweet_id" ~ '^[0-9]{1,20}$')
);
ALTER TABLE "public"."search_alerts" OWNER TO "postgres";
COMMENT ON TABLE "public"."search_alerts" IS 'Saved keyword searches checked hourly for new matching tweets. Service-role only; at most 10 live alerts per user.';

-- Generic in-site notifications. kind names the producer; payload is that
-- producer's JSON. search_alert rows hold {count, tweetIds, firstMatchedAt,
-- latestAt}: firstMatchedAt is when the first match of the unread batch was
-- recorded (not a tweet creation boundary). At most one unread row per alert.
CREATE TABLE IF NOT EXISTS "public"."notifications" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "user_id" uuid NOT NULL REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "kind" text NOT NULL,
    "alert_id" uuid REFERENCES "public"."search_alerts"("id") ON DELETE CASCADE,
    "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "updated_at" timestamptz NOT NULL DEFAULT now(),
    "read_at" timestamptz,
    CONSTRAINT "notifications_kind_check" CHECK ("kind" IN ('search_alert')),
    CONSTRAINT "notifications_payload_object" CHECK (jsonb_typeof("payload") = 'object'),
    CONSTRAINT "notifications_search_alert_has_alert" CHECK ("kind" <> 'search_alert' OR "alert_id" IS NOT NULL)
);
ALTER TABLE "public"."notifications" OWNER TO "postgres";

-- One row per daily roll-up email. Claiming a user's unsent matches inserts
-- the row and stamps the matches with it in one transaction, so concurrent or
-- repeated runs never send the same matches twice. A failed send deletes the
-- row, which releases its matches for the next run.
CREATE TABLE IF NOT EXISTS "public"."search_alert_email_sends" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "user_id" uuid NOT NULL REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "status" text NOT NULL DEFAULT 'sending',
    "message_id" text,
    -- Sole credential of the email's one-click unsubscribe link.
    "unsubscribe_token" uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "sent_at" timestamptz,
    CONSTRAINT "search_alert_email_sends_status_check" CHECK ("status" IN ('sending', 'sent'))
);
ALTER TABLE "public"."search_alert_email_sends" OWNER TO "postgres";

-- Every tweet ever reported for an alert, one row per (alert, tweet). The
-- unique key is what makes a tweet "new": the cron inserts what it sees and
-- counts only the rows actually inserted. The matches page and the roll-up
-- email read it; email_send_id marks a row as emailed.
CREATE TABLE IF NOT EXISTS "public"."search_alert_matches" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "alert_id" uuid NOT NULL REFERENCES "public"."search_alerts"("id") ON DELETE CASCADE,
    "user_id" uuid NOT NULL REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "tweet_id" text NOT NULL,
    "reply_to_tweet_id" text,
    "tweet_created_at" timestamptz NOT NULL,
    "email_send_id" uuid REFERENCES "public"."search_alert_email_sends"("id") ON DELETE SET NULL,
    -- When the cron first saw the tweet.
    "created_at" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "search_alert_matches_alert_tweet_key" UNIQUE ("alert_id", "tweet_id"),
    CONSTRAINT "search_alert_matches_tweet_format" CHECK ("tweet_id" ~ '^[0-9]{1,20}$'),
    CONSTRAINT "search_alert_matches_reply_format" CHECK ("reply_to_tweet_id" IS NULL OR "reply_to_tweet_id" ~ '^[0-9]{1,20}$')
);
ALTER TABLE "public"."search_alert_matches" OWNER TO "postgres";

-- Private Saved collections (likes & bookmarks, v1).
-- Authoritative state stays in the unexposed `private` schema and is accessed
-- only through service_role-only `public.saved_*` RPCs. Semantic search runtime
-- is deferred to v2; these tables remain extensible without storing tweet text
-- or public corpus data.
CREATE TABLE private.saved_sources (
  owner_account_id text NOT NULL CHECK (owner_account_id ~ '^[0-9]{1,20}$'),
  kind text NOT NULL CHECK (kind IN ('like', 'bookmark')),
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  paused boolean NOT NULL DEFAULT false,
  generation bigint NOT NULL DEFAULT 1 CHECK (generation >= 1),
  write_revision bigint NOT NULL DEFAULT 0 CHECK (write_revision >= 0),
  removal_revision bigint NOT NULL DEFAULT 0 CHECK (removal_revision >= 0),
  last_synced_at timestamptz,
  last_observed_at timestamptz,
  backfill_status text NOT NULL DEFAULT 'idle'
    CHECK (backfill_status IN ('idle', 'in_progress', 'partial', 'complete', 'paused', 'error')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_account_id, kind),
  CHECK (removal_revision <= write_revision)
);
ALTER TABLE private.saved_sources OWNER TO postgres;

CREATE TABLE private.saved_devices (
  owner_account_id text NOT NULL CHECK (owner_account_id ~ '^[0-9]{1,20}$'),
  installation_id text NOT NULL CHECK (installation_id ~ '^[A-Za-z0-9._:-]{8,128}$'),
  kind text NOT NULL CHECK (kind IN ('like', 'bookmark')),
  generation bigint NOT NULL CHECK (generation >= 1),
  status text NOT NULL CHECK (status IN ('active', 'revoked')),
  binding_sha256 text NOT NULL CHECK (binding_sha256 ~ '^[0-9a-f]{64}$'),
  last_accepted_sequence bigint NOT NULL DEFAULT 0 CHECK (last_accepted_sequence >= 0),
  sync_window_started_at timestamptz,
  sync_window_batches integer NOT NULL DEFAULT 0 CHECK (sync_window_batches >= 0),
  sync_window_events integer NOT NULL DEFAULT 0 CHECK (sync_window_events >= 0),
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_account_id, installation_id, kind),
  FOREIGN KEY (owner_account_id, kind)
    REFERENCES private.saved_sources(owner_account_id, kind) ON DELETE CASCADE,
  CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);
ALTER TABLE private.saved_devices OWNER TO postgres;

CREATE TABLE private.saved_items (
  owner_account_id text NOT NULL CHECK (owner_account_id ~ '^[0-9]{1,20}$'),
  kind text NOT NULL CHECK (kind IN ('like', 'bookmark')),
  tweet_id text NOT NULL CHECK (tweet_id ~ '^[1-9][0-9]{0,19}$'),
  state text NOT NULL CHECK (state IN ('present', 'removed')),
  provenance text NOT NULL DEFAULT 'stream'
    CHECK (provenance IN ('stream', 'reconcile', 'archive', 'manual')),
  saved_at timestamptz,
  observed_at timestamptz NOT NULL,
  removed_at timestamptz,
  source_position integer CHECK (source_position IS NULL OR source_position >= 0),
  generation bigint NOT NULL CHECK (generation >= 1),
  revision bigint NOT NULL CHECK (revision >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_account_id, kind, tweet_id),
  FOREIGN KEY (owner_account_id, kind)
    REFERENCES private.saved_sources(owner_account_id, kind) ON DELETE CASCADE
);
ALTER TABLE private.saved_items OWNER TO postgres;

CREATE TABLE private.saved_outbox (
  id bigserial PRIMARY KEY,
  owner_account_id text NOT NULL CHECK (owner_account_id ~ '^[0-9]{1,20}$'),
  kind text NOT NULL CHECK (kind IN ('like', 'bookmark')),
  generation bigint NOT NULL CHECK (generation >= 1),
  revision bigint NOT NULL CHECK (revision >= 0),
  has_removal boolean NOT NULL DEFAULT false,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  delivery_state text NOT NULL DEFAULT 'pending'
    CHECK (delivery_state IN ('pending', 'delivered', 'expired')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);
ALTER TABLE private.saved_outbox OWNER TO postgres;
