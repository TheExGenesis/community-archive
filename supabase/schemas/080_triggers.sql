-- Triggers split from prod.sql (kept behavior identical)

CREATE OR REPLACE TRIGGER "queue_job_on_upload_complete" AFTER UPDATE OF "upload_phase" ON "public"."archive_upload" FOR EACH ROW WHEN (("new"."upload_phase" = 'completed'::"public"."upload_phase_enum")) EXECUTE FUNCTION "private"."queue_archive_changes"();

CREATE OR REPLACE TRIGGER "queue_job_on_upload_delete" AFTER DELETE ON "public"."archive_upload" FOR EACH ROW EXECUTE FUNCTION "private"."queue_archive_changes"();

CREATE OR REPLACE TRIGGER "update_all_account_updated_at" BEFORE UPDATE ON "public"."all_account" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();

CREATE OR REPLACE TRIGGER "update_all_profile_updated_at" BEFORE UPDATE ON "public"."all_profile" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();

CREATE OR REPLACE TRIGGER "update_followers_updated_at" BEFORE UPDATE ON "public"."followers" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();

CREATE OR REPLACE TRIGGER "update_following_updated_at" BEFORE UPDATE ON "public"."following" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();

CREATE OR REPLACE TRIGGER "update_likes_updated_at" BEFORE UPDATE ON "public"."likes" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();

CREATE OR REPLACE TRIGGER "update_digest_email_subscriptions_updated_at" BEFORE UPDATE ON "public"."digest_email_subscriptions" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();

CREATE OR REPLACE TRIGGER "update_optin_timestamp" BEFORE INSERT OR UPDATE ON "public"."optin" FOR EACH ROW EXECUTE FUNCTION "public"."update_optin_updated_at"();

-- Production created this trigger outside migrations; see
-- 20261016192016_trust_twitter_identity_for_account_claims.sql.
CREATE OR REPLACE TRIGGER "sync_user_meta_data" BEFORE INSERT OR UPDATE ON "auth"."users" FOR EACH ROW EXECUTE FUNCTION "public"."sync_meta_data"();

CREATE OR REPLACE TRIGGER "propagate_explicit_optout_scrape_block" AFTER INSERT OR UPDATE OF "explicit_optout", "twitter_user_id", "username" ON "public"."optin" FOR EACH ROW EXECUTE FUNCTION "public"."propagate_explicit_optout_scrape_block"();

CREATE OR REPLACE TRIGGER "update_tweet_media_updated_at" BEFORE UPDATE ON "public"."tweet_media" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();

CREATE OR REPLACE TRIGGER "update_tweet_urls_updated_at" BEFORE UPDATE ON "public"."tweet_urls" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();
CREATE OR REPLACE TRIGGER "update_profile_settings_updated_at" BEFORE UPDATE ON "public"."profile_settings" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();
CREATE OR REPLACE TRIGGER "update_profile_curation_updated_at" BEFORE UPDATE ON "public"."profile_curation" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();
CREATE OR REPLACE TRIGGER "update_tweet_link_previews_updated_at" BEFORE UPDATE ON "public"."tweet_link_previews" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();

CREATE OR REPLACE TRIGGER "update_tweets_updated_at" BEFORE UPDATE ON "public"."tweets" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();

CREATE OR REPLACE TRIGGER "update_user_mentions_updated_at" BEFORE UPDATE ON "public"."user_mentions" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();

CREATE OR REPLACE TRIGGER "update_archive_clickhouse_delivery_updated_at" BEFORE UPDATE ON "private"."archive_clickhouse_delivery" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();
CREATE OR REPLACE TRIGGER "update_archive_clickhouse_graph_purge_updated_at" BEFORE UPDATE ON "private"."archive_clickhouse_graph_purge" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();

CREATE OR REPLACE TRIGGER "update_tes_blocked_scraping_timestamp" BEFORE UPDATE ON "tes"."blocked_scraping_users" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();

CREATE OR REPLACE TRIGGER "capture_policy_block_username" BEFORE INSERT OR UPDATE OF "account_id", "username" ON "tes"."blocked_scraping_users" FOR EACH ROW EXECUTE FUNCTION "public"."capture_policy_block_username"();

CREATE OR REPLACE TRIGGER "apply_policy_block_tombstone" AFTER INSERT OR UPDATE OF "account_id", "username" ON "tes"."blocked_scraping_users" FOR EACH ROW EXECUTE FUNCTION "public"."apply_policy_block_tombstone"();

-- Policy is evaluated once at each trusted ingestion boundary. Keep only the
-- rare block-event triggers above so a newly recorded opt-out synchronously
-- tombstones existing rows; do not re-read consent on every corpus write.



-- Record completed archive uploads in user_action_log.
CREATE OR REPLACE TRIGGER trg_log_archive_upload_event
  AFTER INSERT OR UPDATE OF upload_phase ON public.archive_upload
  FOR EACH ROW EXECUTE FUNCTION public.log_archive_upload_event();

CREATE TRIGGER preserve_archive_storage_reference
BEFORE UPDATE ON public.archive_upload FOR EACH ROW
EXECUTE FUNCTION private.preserve_archive_storage_reference();

CREATE OR REPLACE TRIGGER cleanup_saved_for_deleted_user
BEFORE DELETE ON auth.users FOR EACH ROW
EXECUTE FUNCTION private.cleanup_saved_for_deleted_user();

-- Rows a user writes must name the caller's own handle and folder.
CREATE OR REPLACE TRIGGER enforce_archive_upload_owner
BEFORE INSERT OR UPDATE OF username, storage_path ON public.archive_upload
FOR EACH ROW EXECUTE FUNCTION private.enforce_archive_upload_owner();

-- Only the trusted worker may commit an upload; a committing row holds a lease.
CREATE OR REPLACE TRIGGER enforce_archive_upload_transition
BEFORE INSERT OR UPDATE ON public.archive_upload
FOR EACH ROW EXECUTE FUNCTION private.enforce_archive_upload_transition();

CREATE OR REPLACE TRIGGER fill_community_like_slug
BEFORE INSERT ON public.community_project_likes
FOR EACH ROW EXECUTE FUNCTION public.fill_community_like_slug();

CREATE OR REPLACE TRIGGER guard_all_account_owner_write
BEFORE INSERT OR UPDATE ON public.all_account
FOR EACH ROW EXECUTE FUNCTION private.guard_all_account_owner_write();

CREATE OR REPLACE TRIGGER purge_forecast_track_record_on_block
AFTER INSERT OR UPDATE OF account_id, username ON tes.blocked_scraping_users
FOR EACH ROW EXECUTE FUNCTION private.purge_forecast_track_record_on_block();

CREATE TRIGGER "search_alerts_enforce_cap"
  BEFORE INSERT ON "public"."search_alerts"
  FOR EACH ROW EXECUTE FUNCTION "public"."enforce_search_alert_cap"();
