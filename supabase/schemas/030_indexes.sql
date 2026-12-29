-- Indexes for core tables moved out of prod.sql

CREATE INDEX IF NOT EXISTS "idx_profile_intelligence_cuties_recent"
  ON "private"."profile_intelligence_runs"
  ("cuties_user_id", "profile_generated_at" DESC, "blurb_generated_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_profile_intelligence_account_recent"
  ON "private"."profile_intelligence_runs"
  ("ca_account_id", "profile_generated_at" DESC, "blurb_generated_at" DESC)
  WHERE "ca_account_id" IS NOT NULL;

-- public.all_profile
CREATE INDEX "idx_all_profile_archive_upload_id" ON "public"."all_profile" USING "btree" ("archive_upload_id");

-- public.archive_upload
CREATE INDEX "idx_archive_upload_account_id" ON "public"."archive_upload" USING "btree" ("account_id");
CREATE INDEX "idx_archive_upload_username" ON "public"."archive_upload" USING "btree" ("username");

-- public.conversations
CREATE INDEX "idx_conversation_id" ON "public"."conversations" USING "btree" ("conversation_id");

-- public.followers
CREATE INDEX "idx_followers_account_id" ON "public"."followers" USING "btree" ("account_id");
CREATE INDEX "idx_followers_archive_upload_id" ON "public"."followers" USING "btree" ("archive_upload_id");

-- public.following
CREATE INDEX "idx_following_account_id" ON "public"."following" USING "btree" ("account_id");
CREATE INDEX "idx_following_archive_upload_id" ON "public"."following" USING "btree" ("archive_upload_id");

-- public.likes
CREATE INDEX "idx_likes_account_id" ON "public"."likes" USING "btree" ("account_id");
CREATE INDEX "idx_likes_archive_upload_id" ON "public"."likes" USING "btree" ("archive_upload_id");
CREATE INDEX "idx_likes_liked_tweet_id" ON "public"."likes" USING "btree" ("liked_tweet_id");

-- public.mentioned_users
CREATE INDEX "idx_mentioned_users_user_id" ON "public"."mentioned_users" USING "btree" ("user_id");
CREATE INDEX "mentioned_users_screen_name_lower_idx" ON "public"."mentioned_users" USING "btree" ("lower"("screen_name")) WHERE ("screen_name" <> ''::"text");

-- public.tweet_media
CREATE INDEX "idx_tweet_media_archive_upload_id" ON "public"."tweet_media" USING "btree" ("archive_upload_id");
CREATE INDEX "idx_tweet_media_tweet_id" ON "public"."tweet_media" USING "btree" ("tweet_id");

-- public.optin
CREATE INDEX "idx_optin_opted_in" ON "public"."optin" USING "btree" ("opted_in") WHERE ("opted_in" = true);
CREATE INDEX "idx_optin_explicit_optout" ON "public"."optin" USING "btree" ("explicit_optout") WHERE ("explicit_optout" = true);
CREATE INDEX "optin_explicit_optout_twitter_user_id_idx" ON "public"."optin" USING "btree" ("twitter_user_id") WHERE (("explicit_optout" IS TRUE) AND ("twitter_user_id" IS NOT NULL));
CREATE INDEX "optin_explicit_optout_username_lower_idx" ON "public"."optin" USING "btree" (lower("username")) WHERE ("explicit_optout" IS TRUE);
-- Prefilter probes for public.resolve_directory_identity.
CREATE INDEX "optin_opted_in_twitter_user_id_idx" ON "public"."optin" USING "btree" ("twitter_user_id") WHERE ("opted_in" = true);
CREATE INDEX "optin_opted_in_username_lower_idx" ON "public"."optin" USING "btree" (lower("username")) WHERE ("opted_in" = true);

CREATE INDEX "blocked_scraping_users_username_idx" ON "tes"."blocked_scraping_users" USING "btree" (lower("username")) WHERE ("username" IS NOT NULL);

CREATE INDEX "liked_tweets_author_account_id_idx" ON "public"."liked_tweets" USING "btree" ("author_account_id") WHERE ("author_account_id" IS NOT NULL);
CREATE INDEX "idx_optin_user_id" ON "public"."optin" USING "btree" ("user_id");
CREATE INDEX "idx_optin_username" ON "public"."optin" USING "btree" ("username");

-- public.tweet_urls
CREATE INDEX "idx_tweet_urls_expanded_url_gin" ON "public"."tweet_urls" USING "gin" ("expanded_url" "public"."gin_trgm_ops");
CREATE INDEX "idx_tweet_urls_tweet_id" ON "public"."tweet_urls" USING "btree" ("tweet_id");

-- public.profile_curation / public.tweet_link_previews
CREATE INDEX "profile_curation_scope_idx" ON "public"."profile_curation" USING "btree" ("account_id", "section", "position");
CREATE INDEX "tweet_link_previews_expires_at_idx" ON "public"."tweet_link_previews" USING "btree" ("expires_at");

-- public.tweets
CREATE INDEX "idx_tweets_account_id" ON "public"."tweets" USING "btree" ("account_id");
CREATE INDEX "idx_tweets_archive_upload_id" ON "public"."tweets" USING "btree" ("archive_upload_id");
CREATE INDEX "idx_tweets_created_at" ON "public"."tweets" USING "btree" ("created_at" DESC);
CREATE INDEX "idx_tweets_created_at_fts" ON "public"."tweets" USING "btree" ("created_at" DESC) WHERE ("fts" IS NOT NULL);
CREATE INDEX "idx_tweets_created_at_range" ON "public"."tweets" USING "brin" ("created_at") WITH ("pages_per_range"='128');
CREATE INDEX "idx_tweets_engagement" ON "public"."tweets" USING "btree" ("account_id", (("retweet_count" + "favorite_count")) DESC);
CREATE INDEX "idx_tweets_favorite_count" ON "public"."tweets" USING "btree" ("favorite_count");
CREATE INDEX "idx_tweets_null_archive_upload_id" ON "public"."tweets" USING "btree" ("updated_at" DESC) WHERE ("archive_upload_id" IS NULL);
CREATE INDEX "idx_tweets_reply_to_tweet_id" ON "public"."tweets" USING "btree" ("reply_to_tweet_id");
CREATE INDEX "idx_tweets_reply_to_user_id" ON "public"."tweets" USING "btree" ("reply_to_user_id");
CREATE INDEX "tweets_reply_to_username_lower_idx" ON "public"."tweets" USING "btree" ("lower"("reply_to_username")) WHERE ("reply_to_username" IS NOT NULL);
CREATE INDEX "tweets_retweeted_username_lower_idx" ON "public"."tweets" USING "btree" (lower(substring("full_text" FROM '^RT @([A-Za-z0-9_]{1,15}):'::"text"))) WHERE ("full_text" ~ '^RT @[A-Za-z0-9_]{1,15}:'::"text");
CREATE INDEX "idx_tweets_streaming" ON "public"."tweets" USING "btree" ("created_at") WHERE ("archive_upload_id" IS NULL);
CREATE INDEX "idx_tweets_updated_at" ON "public"."tweets" USING "btree" ("updated_at" DESC);
CREATE INDEX "idx_tweets_updated_at_tweet_id" ON "public"."tweets" USING "btree" ("updated_at", "tweet_id");
CREATE INDEX "text_fts" ON "public"."tweets" USING "gin" ("fts");
CREATE INDEX "idx_tweets_full_text_trgm" ON "public"."tweets" USING "gin" ("full_text" "public"."gin_trgm_ops");
CREATE INDEX "idx_tweets_fts_simple" ON "public"."tweets" USING "gin" (to_tsvector('simple'::regconfig, "full_text"));
CREATE INDEX "tweets_account_id_favorite_idx" ON "public"."tweets" USING "btree" ("account_id", "favorite_count" DESC);
CREATE INDEX "tweets_account_id_retweet_idx" ON "public"."tweets" USING "btree" ("account_id", "retweet_count" DESC);
CREATE INDEX "idx_tweets_account_created" ON public.tweets (account_id, created_at);

-- public.user_mentions
CREATE INDEX "idx_user_mentions_mentioned_user_id" ON "public"."user_mentions" USING "btree" ("mentioned_user_id");
CREATE INDEX "idx_user_mentions_tweet_id" ON "public"."user_mentions" USING "btree" ("tweet_id");


CREATE INDEX IF NOT EXISTS idx_quote_tweets_tweet_id ON public.quote_tweets (tweet_id);
CREATE INDEX IF NOT EXISTS idx_quote_tweets_quoted_tweet_id ON public.quote_tweets (quoted_tweet_id);

CREATE INDEX IF NOT EXISTS idx_retweets_tweet_id ON public.retweets (tweet_id);
CREATE INDEX IF NOT EXISTS idx_retweets_retweeted_tweet_id ON public.retweets (retweeted_tweet_id);

-- public.user_action_log
CREATE INDEX IF NOT EXISTS user_action_log_account_id_created_at_idx
  ON public.user_action_log (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS user_action_log_user_id_created_at_idx
  ON public.user_action_log (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS user_action_log_action_type_created_at_idx
  ON public.user_action_log (action_type, created_at DESC);

-- public.all_account: username is a hot lookup key (search_tweets from:/to:,
-- get_tweet_page_data, client .eq/.in('username')). See #387.
CREATE INDEX IF NOT EXISTS "idx_all_account_username"
  ON "public"."all_account" USING "btree" ("username");
CREATE INDEX IF NOT EXISTS "idx_all_account_lower_username"
  ON "public"."all_account" USING "btree" ("lower"("username"));
-- PostgREST's .ilike('username', value) uses the ILIKE operator directly, so
-- the btree indexes above cannot prevent a full-table scan. Trigrams support
-- both exact and wildcard ILIKE lookups.
CREATE INDEX IF NOT EXISTS "idx_all_account_username_trgm"
  ON "public"."all_account" USING "gin" ("username" "public"."gin_trgm_ops");
CREATE INDEX IF NOT EXISTS "idx_all_account_display_name_trgm"
  ON "public"."all_account" USING "gin" ("account_display_name" "public"."gin_trgm_ops");

-- private.tweet_user: every get_streaming_stats_* function filters on created_at.
CREATE INDEX IF NOT EXISTS "idx_tweet_user_created_at"
  ON "private"."tweet_user" USING "btree" ("created_at");

-- private.admin_jobs: the worker claims the oldest QUEUED row per job_name;
-- PROCESSING rows stay in the partial index for stuck-job checks.
CREATE INDEX IF NOT EXISTS "idx_admin_jobs_claim"
  ON "private"."admin_jobs" USING "btree" ("job_name", "created_at")
  WHERE ("status" = ANY (ARRAY['QUEUED'::"text", 'PROCESSING'::"text"]));
CREATE INDEX IF NOT EXISTS "idx_admin_jobs_job_name_status"
  ON "private"."admin_jobs" USING "btree" ("job_name", "status");
CREATE INDEX IF NOT EXISTS "digest_runs_date_created_idx"
  ON "public"."digest_runs" ("digest_date" DESC, "created_at" DESC);

CREATE INDEX IF NOT EXISTS "digest_runs_prompt_version_idx"
  ON "public"."digest_runs" ("prompt_version_id");

CREATE UNIQUE INDEX IF NOT EXISTS "digest_runs_workflow_run_id_key"
  ON "public"."digest_runs" ("workflow_run_id")
  WHERE "workflow_run_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "digest_runs_parent_run_idx"
  ON "public"."digest_runs" ("parent_run_id", "created_at" DESC)
  WHERE "parent_run_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "digest_editions_source_run_idx"
  ON "public"."digest_editions" ("source_run_id", "version" DESC);

-- One subscription per address, case-insensitively.
CREATE UNIQUE INDEX IF NOT EXISTS "digest_email_subscriptions_email_key"
  ON "public"."digest_email_subscriptions" (lower("email"));

CREATE INDEX IF NOT EXISTS "digest_email_subscriptions_account_idx"
  ON "public"."digest_email_subscriptions" ("account_id")
  WHERE "account_id" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "digest_runs_one_nightly_run_per_date_idx"
  ON "public"."digest_runs" ("digest_date")
  WHERE "created_by" IS NULL
    AND "parent_run_id" IS NULL
    AND "workflow_run_id" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "digest_editions_one_published_per_date_idx"
  ON "public"."digest_editions" ("digest_date")
  WHERE "status" = 'published';

CREATE INDEX IF NOT EXISTS "digest_editions_public_archive_idx"
  ON "public"."digest_editions" ("digest_date" DESC, "published_at" DESC)
  WHERE "status" = 'published';

CREATE INDEX IF NOT EXISTS "digest_edition_likes_edition_idx"
  ON "public"."digest_edition_likes" ("edition_id");

CREATE INDEX IF NOT EXISTS "ca_tweet_likes_tweet_created_idx"
  ON "public"."ca_tweet_likes" ("tweet_id", "created_at" DESC);

-- Find the summary covering any tweet, and search summaries by topic.
CREATE INDEX IF NOT EXISTS "tweet_page_summaries_tweet_ids_idx"
  ON "public"."tweet_page_summaries" USING gin ("tweet_ids");
CREATE INDEX IF NOT EXISTS "tweet_page_summaries_search_idx"
  ON "public"."tweet_page_summaries" USING gin ("search_vector");

-- Per-member daily counts and history, and the global daily cost total.
CREATE INDEX IF NOT EXISTS "agent_search_runs_account_started_idx"
  ON "public"."agent_search_runs" ("account_id", "started_at" DESC);
CREATE INDEX IF NOT EXISTS "agent_search_runs_started_idx"
  ON "public"."agent_search_runs" ("started_at");
CREATE INDEX IF NOT EXISTS "agent_search_runs_conversation_idx"
  ON "public"."agent_search_runs" ("conversation_id", "started_at");
CREATE INDEX IF NOT EXISTS "agent_search_runs_account_live_idx"
  ON "public"."agent_search_runs" ("account_id", "started_at" DESC)
  WHERE "deleted_at" IS NULL;
-- Deleting all of a member's history removes their shares.
CREATE INDEX IF NOT EXISTS "agent_search_shared_conversations_account_idx"
  ON "public"."agent_search_shared_conversations" ("account_id");

CREATE INDEX IF NOT EXISTS "digest_edition_comments_edition_created_idx"
  ON "public"."digest_edition_comments" ("edition_id", "created_at");

CREATE INDEX IF NOT EXISTS "strand_likes_strand_idx"
  ON "public"."strand_likes" ("strand_id");

CREATE INDEX IF NOT EXISTS "strand_comments_strand_created_idx"
  ON "public"."strand_comments" ("strand_id", "created_at");
CREATE INDEX IF NOT EXISTS "policy_storage_objects_account_ids_idx"
ON "private"."policy_storage_objects" USING "gin" ("account_ids");

CREATE INDEX IF NOT EXISTS "policy_storage_objects_username_hashes_idx"
ON "private"."policy_storage_objects" USING "gin" ("username_hashes");

CREATE INDEX IF NOT EXISTS "archive_clickhouse_delivery_pending_idx"
ON "private"."archive_clickhouse_delivery" ("next_attempt_at", "archive_upload_id")
WHERE ("delivery_state" = 'pending'::"text");

CREATE INDEX IF NOT EXISTS "archive_clickhouse_graph_purge_pending_idx"
ON "private"."archive_clickhouse_graph_purge" ("next_attempt_at", "id")
WHERE ("purge_state" = 'pending'::"text");

CREATE INDEX IF NOT EXISTS "archive_clickhouse_graph_purge_unserved_idx"
ON "private"."archive_clickhouse_graph_purge" ("unserved_at", "id")
WHERE ("purge_state" = 'unserved'::"text");

CREATE INDEX IF NOT EXISTS "archive_clickhouse_graph_purge_tweet_requests_idx"
ON "private"."archive_clickhouse_graph_purge" ("account_id", "queued_at")
WHERE ("purge_scope" = 'tweets'::"text");

CREATE INDEX IF NOT EXISTS "member_tweet_deletions_tweet_id_idx"
ON "private"."member_tweet_deletions" ("tweet_id");
CREATE INDEX IF NOT EXISTS "community_projects_status_submitted_at_idx"
  ON "public"."community_projects" ("status", "submitted_at" DESC);
CREATE INDEX IF NOT EXISTS "community_project_likes_project_id_idx"
  ON "public"."community_project_likes" ("project_id");
CREATE INDEX IF NOT EXISTS "community_project_comments_project_id_created_at_idx"
  ON "public"."community_project_comments" ("project_id", "created_at");

CREATE INDEX IF NOT EXISTS "trend_stories_date_position_idx"
  on "public"."trend_stories" ("trend_date" desc, "position");

-- Opt-out removal deletes by account.
CREATE INDEX IF NOT EXISTS forecast_track_record_authors_account_idx
  ON private.forecast_track_record_authors (account_id);

-- Search alerts and notifications.
CREATE INDEX IF NOT EXISTS "search_alerts_user_live_idx"
  ON "public"."search_alerts" ("user_id", "created_at")
  WHERE "deleted_at" IS NULL;
CREATE INDEX IF NOT EXISTS "search_alerts_live_checked_idx"
  ON "public"."search_alerts" ("last_checked_at")
  WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "search_alerts_user_search_key"
  ON "public"."search_alerts" ("user_id", lower("query"), "mode", coalesce("from_user", ''))
  WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "notifications_one_unread_per_alert"
  ON "public"."notifications" ("alert_id")
  WHERE "read_at" IS NULL;
CREATE INDEX IF NOT EXISTS "notifications_user_created_idx"
  ON "public"."notifications" ("user_id", "updated_at" DESC);
CREATE INDEX IF NOT EXISTS "search_alert_matches_alert_idx"
  ON "public"."search_alert_matches" ("alert_id", "created_at");
CREATE INDEX IF NOT EXISTS "search_alert_matches_unsent_idx"
  ON "public"."search_alert_matches" ("user_id", "created_at")
  WHERE "email_send_id" IS NULL;
CREATE INDEX IF NOT EXISTS "search_alert_matches_send_idx"
  ON "public"."search_alert_matches" ("email_send_id")
  WHERE "email_send_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "search_alert_email_sends_user_idx"
  ON "public"."search_alert_email_sends" ("user_id", "created_at");

-- Private Saved collections (likes & bookmarks, v1).
CREATE INDEX IF NOT EXISTS saved_sources_owner_user_idx
  ON private.saved_sources (owner_user_id);
CREATE INDEX IF NOT EXISTS saved_devices_active_source_idx
  ON private.saved_devices (owner_account_id, kind, generation)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS saved_items_owner_kind_state_updated_idx
  ON private.saved_items (owner_account_id, kind, state, updated_at DESC);
CREATE INDEX IF NOT EXISTS saved_items_owner_kind_revision_idx
  ON private.saved_items (owner_account_id, kind, revision DESC);
CREATE INDEX IF NOT EXISTS saved_outbox_pending_idx
  ON private.saved_outbox (delivery_state, created_at, id)
  WHERE delivery_state = 'pending';
CREATE INDEX IF NOT EXISTS saved_outbox_owner_kind_gen_rev_idx
  ON private.saved_outbox (owner_account_id, kind, generation, revision);
