-- Functions split from prod.sql (kept behavior identical)

-- Queue jobs on archive changes
CREATE OR REPLACE FUNCTION "private"."queue_archive_changes"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RAISE NOTICE 'queue_archive_changes: Queueing job: archive_changes';
    -- Insert with UUID key - no ON CONFLICT since UUIDs are unique
    INSERT INTO private.job_queue (key, job_name, status)
    VALUES (gen_random_uuid(), 'archive_changes', 'QUEUED');
    
    RETURN NEW;
END;
$$;

ALTER FUNCTION "private"."queue_archive_changes"() OWNER TO "postgres";


-- Queue materialized view refresh
CREATE OR REPLACE FUNCTION "private"."queue_refresh_activity_summary"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RAISE NOTICE 'queue_refresh_activity_summary: Queueing job: refresh_activity_summary';
    -- Insert with UUID key
    INSERT INTO private.job_queue (key, job_name, status)
    VALUES (gen_random_uuid(), 'refresh_activity_summary', 'QUEUED');
    
    RETURN NEW;
END;
$$;

ALTER FUNCTION "private"."queue_refresh_activity_summary"() OWNER TO "postgres";


-- Queue conversation id updates
CREATE OR REPLACE FUNCTION "private"."queue_update_conversation_ids"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RAISE NOTICE 'queue_update_conversation_ids: Queueing job: update_conversation_ids';
    -- Insert with UUID key
    INSERT INTO private.job_queue (key, job_name, status)
    VALUES (gen_random_uuid(), 'update_conversation_ids', 'QUEUED');
    
    RETURN NEW;
END;
$$;

ALTER FUNCTION "private"."queue_update_conversation_ids"() OWNER TO "postgres";


-- Update updated_at and track opt-in/out timestamps on optin table
CREATE OR REPLACE FUNCTION "public"."update_optin_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
    NEW.updated_at = NOW();

    -- Inserts have no OLD row, so initialize state timestamps explicitly.
    IF TG_OP = 'INSERT' THEN
        IF NEW.explicit_optout IS TRUE THEN
            NEW.opted_in = false;
            NEW.opted_out_at = NOW();
        ELSIF NEW.opted_in IS TRUE THEN
            NEW.opted_in_at = NOW();
            NEW.opted_out_at = NULL;
            NEW.explicit_optout = false;
            NEW.opt_out_reason = NULL;
        END IF;

        RETURN NEW;
    END IF;

    -- State timestamps are server-owned. Ignore caller-supplied rewrites unless
    -- the opt-in state actually changes below.
    NEW.opted_in_at = OLD.opted_in_at;
    NEW.opted_out_at = OLD.opted_out_at;

    -- Explicit opt-outs always override opt-in state.
    IF NEW.explicit_optout IS TRUE THEN
        NEW.opted_in = false;
        IF OLD.explicit_optout IS DISTINCT FROM TRUE
           OR OLD.opted_in IS TRUE
           OR NEW.opted_out_at IS NULL THEN
            NEW.opted_out_at = NOW();
        END IF;
    -- Track opt-in/opt-out timestamps.
    ELSIF OLD.opted_in IS FALSE AND NEW.opted_in IS TRUE THEN
        NEW.opted_in_at = NOW();
        NEW.opted_out_at = NULL;
        NEW.explicit_optout = false;
        NEW.opt_out_reason = NULL;
    ELSIF OLD.opted_in IS TRUE AND NEW.opted_in IS FALSE THEN
        NEW.opted_out_at = NOW();
    ELSIF NEW.opted_in IS TRUE AND NEW.opted_in_at IS NULL THEN
        -- Repair legacy opted-in rows the next time they are updated.
        NEW.opted_in_at = COALESCE(OLD.opted_in_at, OLD.created_at, OLD.updated_at, NOW());
    END IF;

    RETURN NEW;
END;
$$;

ALTER FUNCTION "public"."update_optin_updated_at"() OWNER TO "postgres";


-- Explicit opt-outs are a hard scrape deny. Consent-derived and administrator
-- blocks have separate source rows so a later opt-in removes only the former.
CREATE OR REPLACE FUNCTION "public"."propagate_explicit_optout_scrape_block"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_new_account_id text;
  v_old_account_id text;
BEGIN
  v_new_account_id := NULLIF(BTRIM(NEW.twitter_user_id), '');
  IF v_new_account_id IS NULL AND NULLIF(BTRIM(NEW.username), '') IS NOT NULL THEN
    SELECT account.account_id
    INTO v_new_account_id
    FROM public.all_account AS account
    WHERE lower(account.username) = lower(BTRIM(NEW.username))
    ORDER BY account.updated_at DESC NULLS LAST
    LIMIT 1;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_old_account_id := NULLIF(BTRIM(OLD.twitter_user_id), '');
    IF v_old_account_id IS NULL AND NULLIF(BTRIM(OLD.username), '') IS NOT NULL THEN
      SELECT account.account_id
      INTO v_old_account_id
      FROM public.all_account AS account
      WHERE lower(account.username) = lower(BTRIM(OLD.username))
      ORDER BY account.updated_at DESC NULLS LAST
      LIMIT 1;
    END IF;

    IF v_old_account_id IS NOT NULL
       AND (
         NEW.explicit_optout IS NOT TRUE
         OR v_old_account_id IS DISTINCT FROM v_new_account_id
       ) THEN
      DELETE FROM tes.blocked_scraping_users
      WHERE account_id = v_old_account_id
        AND block_source = 'explicit_optout';
    END IF;
  END IF;

  IF NEW.explicit_optout IS TRUE AND v_new_account_id IS NOT NULL THEN
    INSERT INTO tes.blocked_scraping_users (account_id, block_source)
    VALUES (v_new_account_id, 'explicit_optout')
    ON CONFLICT (account_id, block_source) DO NOTHING;
  ELSIF v_new_account_id IS NOT NULL THEN
    DELETE FROM tes.blocked_scraping_users
    WHERE account_id = v_new_account_id
      AND block_source = 'explicit_optout';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION "public"."propagate_explicit_optout_scrape_block"() OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."propagate_explicit_optout_scrape_block"()
  FROM PUBLIC, "anon", "authenticated";


-- Generic updated_at column maintainer
CREATE OR REPLACE FUNCTION "public"."update_updated_at_column"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
   BEGIN
       NEW.updated_at = CURRENT_TIMESTAMP;
       RETURN NEW;
   END;
   $$;

ALTER FUNCTION "public"."update_updated_at_column"() OWNER TO "postgres";

-- Minimal private auth helpers used by grants/policies
CREATE OR REPLACE FUNCTION "private"."get_provider_id"() RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  return (
    select provider_id from auth.identities
    where (select auth.uid()) = user_id
  );
end;
$$;

ALTER FUNCTION "private"."get_provider_id"() OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "private"."get_provider_id_internal"() RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
    SELECT provider_id
    FROM auth.identities
    WHERE user_id = auth.uid()
    LIMIT 1;
$$;

ALTER FUNCTION "private"."get_provider_id_internal"() OWNER TO "postgres";

-- =========================
-- Hourly scraping stats (ca_website + public wrapper)
-- =========================

CREATE OR REPLACE FUNCTION "ca_website"."compute_hourly_scraping_stats"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) RETURNS TABLE("period_start" timestamp with time zone, "period_end" timestamp with time zone, "tweet_count" bigint, "unique_scrapers" integer)
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RETURN QUERY
    WITH hours AS (
        SELECT 
            date_trunc('hour', h) as hour_start,
            date_trunc('hour', h) + interval '1 hour' as hour_end
        FROM generate_series(
            date_trunc('hour', p_start_date),
            date_trunc('hour', p_end_date),
            interval '1 hour'
        ) h
    ),
    stats AS (
        SELECT
            h.hour_start,
            h.hour_end,
            COUNT(t.tweet_id) as tweet_count,
            0 as unique_scrapers  -- For now, not tracked for streamed tweets
        FROM hours h
        LEFT JOIN public.tweets t ON 
            t.created_at >= h.hour_start AND 
            t.created_at < h.hour_end AND
            t.archive_upload_id IS NULL  -- Only streamed tweets
        GROUP BY h.hour_start, h.hour_end
    )
    SELECT 
        s.hour_start as period_start,
        s.hour_end as period_end,
        COALESCE(s.tweet_count, 0) as tweet_count,
        COALESCE(s.unique_scrapers, 0) as unique_scrapers
    FROM stats s
    ORDER BY s.hour_start;
END;
$$;

ALTER FUNCTION "ca_website"."compute_hourly_scraping_stats"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."compute_hourly_scraping_stats"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) RETURNS TABLE("period_start" timestamp with time zone, "period_end" timestamp with time zone, "tweet_count" bigint, "unique_scrapers" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
    RETURN QUERY
    SELECT * FROM ca_website.compute_hourly_scraping_stats(p_start_date, p_end_date);
END;
$$;

ALTER FUNCTION "public"."compute_hourly_scraping_stats"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) OWNER TO "postgres";

-- =========================
-- Conversation ID helpers
-- =========================

CREATE OR REPLACE FUNCTION "private"."update_conversation_ids"() RETURNS integer
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    affected_rows INTEGER := 0;
    current_tweet RECORD;
    current_conversation_id BIGINT;
    error_message TEXT;
    lock_key BIGINT;
BEGIN
    lock_key := hashtext('private' || '.' || 'update_conversation_ids')::BIGINT;
    
    -- Obtain an advisory lock using the calculated key
    PERFORM pg_advisory_lock(lock_key);
    -- Create a temporary table to store processed tweets
    CREATE TEMPORARY TABLE temp_processed_tweets (
        tweet_id text PRIMARY KEY,
        conversation_id text
    );

    -- Create an index on the temporary table
    CREATE INDEX idx_temp_conversation_id ON temp_processed_tweets(conversation_id);

    -- Process tweets in order
    FOR current_tweet IN (SELECT tweet_id, reply_to_tweet_id FROM tweets ORDER BY tweet_id) LOOP
        IF current_tweet.reply_to_tweet_id IS NULL THEN
            current_conversation_id := current_tweet.tweet_id;
        ELSE
            SELECT conversation_id INTO current_conversation_id
            FROM temp_processed_tweets
            WHERE tweet_id = current_tweet.reply_to_tweet_id;

            IF current_conversation_id IS NULL THEN
                CONTINUE;
            END IF;
        END IF;

        -- Insert or update the conversation record
        INSERT INTO conversations (tweet_id, conversation_id)
        VALUES (current_tweet.tweet_id, current_conversation_id)
        ON CONFLICT (tweet_id) DO UPDATE
        SET conversation_id = EXCLUDED.conversation_id
        WHERE conversations.conversation_id IS DISTINCT FROM EXCLUDED.conversation_id;

        -- Insert into the temporary table
        INSERT INTO temp_processed_tweets (tweet_id, conversation_id)
        VALUES (current_tweet.tweet_id, current_conversation_id);

        affected_rows := affected_rows + 1;
    END LOOP;

    -- Clean up
    DROP TABLE temp_processed_tweets;
    PERFORM pg_advisory_unlock(lock_key);
    RETURN affected_rows;
EXCEPTION
    WHEN OTHERS THEN
        DROP TABLE IF EXISTS temp_processed_tweets;
        PERFORM pg_advisory_unlock(lock_key);
        GET STACKED DIAGNOSTICS error_message = MESSAGE_TEXT;
        RAISE EXCEPTION 'An error occurred in update_conversation_ids: %', error_message;
END;
$$;

ALTER FUNCTION "private"."update_conversation_ids"() OWNER TO "postgres";

COMMENT ON FUNCTION "private"."update_conversation_ids"() IS 'Updates conversation_ids for tweets';


CREATE OR REPLACE FUNCTION "private"."update_conversation_ids_since"("since_timestamp" timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS integer
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    affected_rows INTEGER := 0;
    current_tweet RECORD;
    current_conversation_id BIGINT;
    error_message TEXT;
    lock_key BIGINT;
    where_clause TEXT;
BEGIN
    lock_key := hashtext('private' || '.' || 'update_conversation_ids_since')::BIGINT;
    
    PERFORM pg_advisory_lock(lock_key);
    
    CREATE TEMPORARY TABLE temp_processed_tweets (
        tweet_id text PRIMARY KEY,
        conversation_id text
    );

    CREATE INDEX idx_temp_conversation_id ON temp_processed_tweets(conversation_id);

    where_clause := CASE 
        WHEN since_timestamp IS NOT NULL THEN 
            'WHERE updated_at >= ''' || since_timestamp || ''''
        ELSE 
            ''
    END;

    FOR current_tweet IN 
        EXECUTE format('SELECT tweet_id, reply_to_tweet_id FROM tweets %s ORDER BY tweet_id', where_clause)
    LOOP
        IF current_tweet.reply_to_tweet_id IS NULL THEN
            current_conversation_id := current_tweet.tweet_id;
        ELSE
            SELECT conversation_id INTO current_conversation_id
            FROM temp_processed_tweets
            WHERE tweet_id = current_tweet.reply_to_tweet_id;

            IF current_conversation_id IS NULL THEN
                SELECT conversation_id INTO current_conversation_id
                FROM conversations
                WHERE tweet_id = current_tweet.reply_to_tweet_id;
            END IF;

            IF current_conversation_id IS NULL THEN
                CONTINUE;
            END IF;
        END IF;

        INSERT INTO conversations (tweet_id, conversation_id)
        VALUES (current_tweet.tweet_id, current_conversation_id)
        ON CONFLICT (tweet_id) DO UPDATE
        SET conversation_id = EXCLUDED.conversation_id
        WHERE conversations.conversation_id IS DISTINCT FROM EXCLUDED.conversation_id;

        INSERT INTO temp_processed_tweets (tweet_id, conversation_id)
        VALUES (current_tweet.tweet_id, current_conversation_id);

        affected_rows := affected_rows + 1;
    END LOOP;

    DROP TABLE temp_processed_tweets;
    PERFORM pg_advisory_unlock(lock_key);

    RETURN affected_rows;
EXCEPTION
    WHEN OTHERS THEN
        DROP TABLE IF EXISTS temp_processed_tweets;
        PERFORM pg_advisory_unlock(lock_key);
        GET STACKED DIAGNOSTICS error_message = MESSAGE_TEXT;
        RAISE EXCEPTION 'An error occurred in update_conversation_ids_since: %', error_message;
END;
$$;

ALTER FUNCTION "private"."update_conversation_ids_since"("since_timestamp" timestamp with time zone) OWNER TO "postgres";

COMMENT ON FUNCTION "private"."update_conversation_ids_since"("since_timestamp" timestamp with time zone) IS 'Optimized version of update_conversation_ids that can process only tweets updated since a given timestamp. 
When since_timestamp is NULL, processes all tweets (same as original function).
When since_timestamp is provided, only processes tweets with updated_at >= since_timestamp.
This allows for efficient incremental updates instead of reprocessing all tweets.';


CREATE OR REPLACE FUNCTION "private"."update_conversation_ids_since_v2"("since_timestamp" timestamp with time zone DEFAULT NULL::timestamp with time zone, "batch_size" integer DEFAULT 10000) RETURNS "json"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    affected_rows INTEGER := 0;
    processed_batches INTEGER := 0;
    current_tweet RECORD;
    current_conversation_id BIGINT;
    error_message TEXT;
    lock_key BIGINT;
    start_time TIMESTAMP WITH TIME ZONE;
    end_time TIMESTAMP WITH TIME ZONE;
    cursor_tweets CURSOR(ts TIMESTAMP WITH TIME ZONE) FOR
        SELECT tweet_id, reply_to_tweet_id 
        FROM tweets 
        WHERE (ts IS NULL OR updated_at >= ts)
        ORDER BY tweet_id
        LIMIT batch_size;
BEGIN
    start_time := clock_timestamp();
    
    lock_key := hashtext('private' || '.' || 'update_conversation_ids_since_v2')::BIGINT;
    
    IF NOT pg_try_advisory_lock(lock_key) THEN
        RAISE EXCEPTION 'Could not obtain lock - another conversation update is running';
    END IF;

    OPEN cursor_tweets(since_timestamp);
    
    LOOP
        FETCH cursor_tweets INTO current_tweet;
        EXIT WHEN NOT FOUND;
        
        IF current_tweet.reply_to_tweet_id IS NULL THEN
            current_conversation_id := current_tweet.tweet_id;
        ELSE
            SELECT conversation_id INTO current_conversation_id
            FROM conversations
            WHERE tweet_id = current_tweet.reply_to_tweet_id;
            
            IF current_conversation_id IS NULL THEN
                CONTINUE;
            END IF;
        END IF;
        
        INSERT INTO conversations (tweet_id, conversation_id)
        VALUES (current_tweet.tweet_id, current_conversation_id)
        ON CONFLICT (tweet_id) DO UPDATE
        SET conversation_id = EXCLUDED.conversation_id
        WHERE conversations.conversation_id IS DISTINCT FROM EXCLUDED.conversation_id;
        
        affected_rows := affected_rows + 1;
        
        IF affected_rows % 1000 = 0 THEN
            COMMIT;
        END IF;
    END LOOP;
    
    CLOSE cursor_tweets;
    processed_batches := 1;
    
    PERFORM pg_advisory_unlock(lock_key);
    
    end_time := clock_timestamp();
    
    RETURN json_build_object(
        'tweets_processed', affected_rows,
        'batches_processed', processed_batches,
        'duration_ms', EXTRACT(EPOCH FROM (end_time - start_time)) * 1000,
        'start_time', start_time,
        'end_time', end_time,
        'since_timestamp', since_timestamp,
        'batch_size', batch_size
    );
    
EXCEPTION
    WHEN OTHERS THEN
        IF cursor_tweets%ISOPEN THEN
            CLOSE cursor_tweets;
        END IF;
        
        PERFORM pg_advisory_unlock(lock_key);
        
        GET STACKED DIAGNOSTICS error_message = MESSAGE_TEXT;
        RAISE EXCEPTION 'An error occurred in update_conversation_ids_since_v2: %', error_message;
END;
$$;

ALTER FUNCTION "private"."update_conversation_ids_since_v2"("since_timestamp" timestamp with time zone, "batch_size" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."update_conversation_ids_since_v3"("since_timestamp" timestamp with time zone DEFAULT NULL::timestamp with time zone, "batch_size" integer DEFAULT 10000) RETURNS "json"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    affected_rows INTEGER := 0;
    processed_tweets INTEGER := 0;
    current_tweet RECORD;
    current_conversation_id BIGINT;
    error_message TEXT;
    lock_key BIGINT;
    start_time TIMESTAMP WITH TIME ZONE;
    end_time TIMESTAMP WITH TIME ZONE;
BEGIN
    start_time := clock_timestamp();
    
    lock_key := hashtext('private' || '.' || 'update_conversation_ids_since_v3')::BIGINT;
    
    IF NOT pg_try_advisory_lock(lock_key) THEN
        RAISE EXCEPTION 'Could not obtain lock - another conversation update is running';
    END IF;

    FOR current_tweet IN
        SELECT tweet_id, reply_to_tweet_id 
        FROM tweets 
        WHERE (since_timestamp IS NULL OR updated_at >= since_timestamp)
        ORDER BY tweet_id
        LIMIT batch_size
    LOOP
        processed_tweets := processed_tweets + 1;
        
        IF current_tweet.reply_to_tweet_id IS NULL THEN
            current_conversation_id := current_tweet.tweet_id;
        ELSE
            SELECT conversation_id INTO current_conversation_id
            FROM conversations
            WHERE tweet_id = current_tweet.reply_to_tweet_id;
            
            IF current_conversation_id IS NULL THEN
                CONTINUE;
            END IF;
        END IF;
        
        INSERT INTO conversations (tweet_id, conversation_id)
        VALUES (current_tweet.tweet_id, current_conversation_id)
        ON CONFLICT (tweet_id) DO UPDATE
        SET conversation_id = EXCLUDED.conversation_id
        WHERE conversations.conversation_id IS DISTINCT FROM EXCLUDED.conversation_id;
        
        IF FOUND THEN
            affected_rows := affected_rows + 1;
        END IF;
    END LOOP;
    
    PERFORM pg_advisory_unlock(lock_key);
    
    end_time := clock_timestamp();
    
    RETURN json_build_object(
        'tweets_processed', processed_tweets,
        'conversations_updated', affected_rows,
        'duration_ms', EXTRACT(EPOCH FROM (end_time - start_time)) * 1000,
        'tweets_per_second', ROUND(processed_tweets / GREATEST(EXTRACT(EPOCH FROM (end_time - start_time)), 0.001)),
        'start_time', start_time,
        'end_time', end_time,
        'since_timestamp', since_timestamp,
        'batch_size', batch_size
    );
    
EXCEPTION
    WHEN OTHERS THEN
        PERFORM pg_advisory_unlock(lock_key);
        
        GET STACKED DIAGNOSTICS error_message = MESSAGE_TEXT;
        RAISE EXCEPTION 'An error occurred in update_conversation_ids_since_v3: %', error_message;
END;
$$;

ALTER FUNCTION "private"."update_conversation_ids_since_v3"("since_timestamp" timestamp with time zone, "batch_size" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."time_conversation_update"("since_timestamp" timestamp with time zone) RETURNS "json"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    start_time TIMESTAMP WITH TIME ZONE;
    end_time TIMESTAMP WITH TIME ZONE;
    result INTEGER;
    duration_ms NUMERIC;
BEGIN
    start_time := clock_timestamp();
    
    SELECT private.update_conversation_ids_since(since_timestamp) INTO result;
    
    end_time := clock_timestamp();
    duration_ms := EXTRACT(EPOCH FROM (end_time - start_time)) * 1000;
    
    RETURN json_build_object(
        'tweets_processed', result,
        'duration_ms', duration_ms,
        'start_time', start_time,
        'end_time', end_time,
        'since_timestamp', since_timestamp
    );
END;
$$;

ALTER FUNCTION "private"."time_conversation_update"("since_timestamp" timestamp with time zone) OWNER TO "postgres";

-- =========================
-- Temp tables + FK/policy utilities
-- =========================

CREATE OR REPLACE FUNCTION "public"."create_temp_tables"("p_suffix" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_provider_id TEXT;
BEGIN
    -- Get provider_id from JWT
    SELECT ((auth.jwt()->'app_metadata'->>'provider_id')::text) INTO v_provider_id;
    
    -- Verify the JWT provider_id matches the suffix
    IF current_user NOT IN ('postgres', 'service_role') AND (v_provider_id IS NULL OR v_provider_id != p_suffix) THEN

        RAISE EXCEPTION 'Unauthorized: provider_id % does not match account_id %', v_provider_id, p_suffix;
    END IF;

    -- Check if the user is authenticated or is the postgres/service_role
    IF auth.uid() IS NULL AND current_user NOT IN ('postgres', 'service_role') THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    -- Drop the temporary tables if they exist
    PERFORM public.drop_temp_tables(p_suffix);

    -- Create new tables
    EXECUTE format('CREATE TABLE temp.archive_upload_%s (LIKE public.archive_upload INCLUDING ALL)', p_suffix);
    EXECUTE format('CREATE TABLE temp.account_%s (LIKE public.account INCLUDING ALL)', p_suffix);
    EXECUTE format('CREATE TABLE temp.profile_%s (LIKE public.profile INCLUDING ALL)', p_suffix);
    EXECUTE format('CREATE TABLE temp.tweets_%s (LIKE public.tweets INCLUDING ALL)', p_suffix);
    EXECUTE format('CREATE TABLE temp.mentioned_users_%s (LIKE public.mentioned_users INCLUDING ALL)', p_suffix);
    EXECUTE format('CREATE TABLE temp.user_mentions_%s (LIKE public.user_mentions INCLUDING ALL)', p_suffix);
    EXECUTE format('CREATE TABLE temp.tweet_urls_%s (LIKE public.tweet_urls INCLUDING ALL)', p_suffix);
    EXECUTE format('CREATE TABLE temp.tweet_media_%s (LIKE public.tweet_media INCLUDING ALL)', p_suffix);
    EXECUTE format('CREATE TABLE temp.followers_%s (LIKE public.followers INCLUDING ALL)', p_suffix);
    EXECUTE format('CREATE TABLE temp.following_%s (LIKE public.following INCLUDING ALL)', p_suffix);
    EXECUTE format('CREATE TABLE temp.liked_tweets_%s (LIKE public.liked_tweets INCLUDING ALL)', p_suffix);
    EXECUTE format('CREATE TABLE temp.likes_%s (LIKE public.likes INCLUDING ALL)', p_suffix);
END;
$$;

ALTER FUNCTION "public"."create_temp_tables"("p_suffix" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."drop_temp_tables"("p_suffix" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_provider_id TEXT;
BEGIN
    -- Get provider_id from JWT
    SELECT ((auth.jwt()->'app_metadata'->>'provider_id')::text) INTO v_provider_id;
    
    -- Basic auth check
    IF auth.uid() IS NULL AND current_user NOT IN ('postgres', 'service_role') THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    -- Verify the JWT provider_id matches the suffix
    IF current_user NOT IN ('postgres', 'service_role') AND (v_provider_id IS NULL OR v_provider_id != p_suffix) THEN
        RAISE EXCEPTION 'Unauthorized: provider_id % does not match account_id %', v_provider_id, p_suffix;
    END IF;

    RAISE NOTICE 'drop_temp_tables called with suffix: %', p_suffix;

    EXECUTE format('DROP TABLE IF EXISTS temp.account_%s', p_suffix);
    EXECUTE format('DROP TABLE IF EXISTS temp.archive_upload_%s', p_suffix);
    EXECUTE format('DROP TABLE IF EXISTS temp.profile_%s', p_suffix);
    EXECUTE format('DROP TABLE IF EXISTS temp.tweets_%s', p_suffix);
    EXECUTE format('DROP TABLE IF EXISTS temp.mentioned_users_%s', p_suffix);
    EXECUTE format('DROP TABLE IF EXISTS temp.user_mentions_%s', p_suffix);
    EXECUTE format('DROP TABLE IF EXISTS temp.tweet_urls_%s', p_suffix);
    EXECUTE format('DROP TABLE IF EXISTS temp.tweet_media_%s', p_suffix);
    EXECUTE format('DROP TABLE IF EXISTS temp.followers_%s', p_suffix);
    EXECUTE format('DROP TABLE IF EXISTS temp.following_%s', p_suffix);
    EXECUTE format('DROP TABLE IF EXISTS temp.liked_tweets_%s', p_suffix);
    EXECUTE format('DROP TABLE IF EXISTS temp.likes_%s', p_suffix);
END;
$$;

ALTER FUNCTION "public"."drop_temp_tables"("p_suffix" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."drop_all_policies"("schema_name" "text", "table_name" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    policy_name TEXT;
BEGIN
    FOR policy_name IN (
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = schema_name AND tablename = table_name
    ) LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', policy_name, schema_name, table_name);
    END LOOP;
END;
$$;

ALTER FUNCTION "public"."drop_all_policies"("schema_name" "text", "table_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_foreign_keys"("old_table_name" "text", "new_table_name" "text", "schema_name" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    constraint_record record;
BEGIN
    -- Begin transaction
    BEGIN
        FOR constraint_record IN 
            SELECT 
                tc.table_name,
                tc.constraint_name,
                kcu.column_name
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
                ON tc.constraint_name = kcu.constraint_name
                AND tc.table_schema = kcu.table_schema
            JOIN information_schema.constraint_column_usage ccu
                ON ccu.constraint_name = tc.constraint_name
            WHERE tc.constraint_type = 'FOREIGN KEY'
                AND ccu.table_name = old_table_name
                AND tc.table_schema = schema_name
        LOOP
            -- Drop old constraint
            EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I',
                schema_name,
                constraint_record.table_name,
                constraint_record.constraint_name
            );
            -- Add new constraint without validation
            EXECUTE format(
                'ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I(%I) NOT VALID',
                schema_name,
                constraint_record.table_name,
                constraint_record.constraint_name,
                constraint_record.column_name,
                schema_name,
                new_table_name,
                constraint_record.column_name
            );
            -- Validate the constraint
            EXECUTE format(
                'ALTER TABLE %I.%I VALIDATE CONSTRAINT %I',
                schema_name,
                constraint_record.table_name,
                constraint_record.constraint_name
            );
            RAISE NOTICE 'Updated foreign key for table: %.%', schema_name, constraint_record.table_name;
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        -- If there's an error, rollback everything
        RAISE NOTICE 'Error occurred: %', SQLERRM;
        RAISE;
    END;
END;
$$;

ALTER FUNCTION "public"."update_foreign_keys"("old_table_name" "text", "new_table_name" "text", "schema_name" "text") OWNER TO "postgres";

-- =========================
-- RLS helpers (moved from prod.sql)
-- =========================

CREATE OR REPLACE FUNCTION "public"."apply_public_entities_rls_policies"("schema_name" "text", "table_name" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    policy_name TEXT;
BEGIN
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', schema_name, table_name);
    FOR policy_name IN (
        SELECT policyname FROM pg_policies WHERE schemaname = schema_name AND tablename = table_name
    ) LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', policy_name, schema_name, table_name);
    END LOOP;
    EXECUTE format('
        CREATE POLICY "Entities are publicly visible" ON %I.%I
        FOR SELECT
        USING (true)', schema_name, table_name);
    EXECUTE format('
        CREATE POLICY "Entities are modifiable by their users" ON %I.%I TO authenticated
        USING (
            EXISTS (
                SELECT 1 FROM public.tweets dt 
                WHERE dt.tweet_id = %I.tweet_id 
                AND dt.account_id = (SELECT auth.jwt() ->> ''sub'')
            )
        ) 
        WITH CHECK (
            EXISTS (
                SELECT 1 FROM public.tweets dt 
                WHERE dt.tweet_id = %I.tweet_id 
                AND dt.account_id = (SELECT auth.jwt() ->> ''sub'')
            )
        )', schema_name, table_name, table_name, table_name);
END;
$$;

ALTER FUNCTION "public"."apply_public_entities_rls_policies"("schema_name" "text", "table_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."apply_public_liked_tweets_rls_policies"("schema_name" "text", "table_name" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
    policy_name TEXT;
BEGIN
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', schema_name, table_name);
    FOR policy_name IN (
        SELECT policyname FROM pg_policies WHERE schemaname = schema_name AND tablename = table_name
    ) LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', policy_name, schema_name, table_name);
    END LOOP;
    EXECUTE format('CREATE POLICY "Entities are publicly visible" ON %I.%I FOR SELECT USING (true)', schema_name, table_name);
    EXECUTE format('CREATE POLICY "Entities are modifiable by their users" ON %I.%I to authenticated  USING (EXISTS (SELECT 1 FROM public.account dt WHERE dt.account_id = (select auth.jwt()) -> ''app_metadata'' ->> ''provider_id'')) WITH CHECK (EXISTS (SELECT 1 FROM public.account dt WHERE dt.account_id = (select auth.jwt()) -> ''app_metadata'' ->> ''provider_id''))', schema_name, table_name, schema_name, table_name, schema_name, table_name);
END;
$$;

ALTER FUNCTION "public"."apply_public_liked_tweets_rls_policies"("schema_name" "text", "table_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."apply_public_rls_policies"("schema_name" "text", "table_name" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    policy_name TEXT;
BEGIN
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', schema_name, table_name);
    FOR policy_name IN (
        SELECT policyname FROM pg_policies WHERE schemaname = schema_name AND tablename = table_name
    ) LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', policy_name, schema_name, table_name);
    END LOOP; 
    EXECUTE format('
        CREATE POLICY "Data is publicly visible" ON %I.%I
        FOR SELECT
        USING (true)', schema_name, table_name);
    EXECUTE format('
        CREATE POLICY "Data is modifiable by their users" ON %I.%I TO authenticated 
        USING (
            account_id = (SELECT auth.jwt()) -> ''app_metadata'' ->> ''provider_id''
        ) 
        WITH CHECK (
            account_id = (SELECT auth.jwt()) -> ''app_metadata'' ->> ''provider_id''
        )', schema_name, table_name);
END;
$$;

ALTER FUNCTION "public"."apply_public_rls_policies"("schema_name" "text", "table_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."apply_public_rls_policies_not_private"("schema_name" "text", "table_name" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    policy_name TEXT;
BEGIN
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', schema_name, table_name);
    FOR policy_name IN (
        SELECT policyname FROM pg_policies WHERE schemaname = schema_name AND tablename = table_name
    ) LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', policy_name, schema_name, table_name);
    END LOOP; 
    EXECUTE format('CREATE POLICY "Data is publicly visible" ON %I.%I FOR SELECT USING (true)', schema_name, table_name);
    EXECUTE format('
        CREATE POLICY "Data is modifiable by their users" ON %I.%I TO authenticated 
        USING (
            account_id = (SELECT auth.jwt()) -> ''app_metadata'' ->> ''provider_id''
        ) 
        WITH CHECK (
            account_id = (SELECT auth.jwt()) -> ''app_metadata'' ->> ''provider_id''
        )', schema_name, table_name);
END;
$$;

ALTER FUNCTION "public"."apply_public_rls_policies_not_private"("schema_name" "text", "table_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."apply_readonly_rls_policies"("schema_name" "text", "table_name" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    policy_name TEXT;
BEGIN
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', schema_name, table_name);
    FOR policy_name IN (
        SELECT policyname FROM pg_policies WHERE schemaname = schema_name AND tablename = table_name
    ) LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', policy_name, schema_name, table_name);
    END LOOP; 
    EXECUTE format('CREATE POLICY "Public read access" ON %I.%I FOR SELECT USING (true)', schema_name, table_name);
END;
$$;

ALTER FUNCTION "public"."apply_readonly_rls_policies"("schema_name" "text", "table_name" "text") OWNER TO "postgres";

-- =========================
-- Commit + delete helpers
-- =========================

CREATE OR REPLACE FUNCTION "public"."commit_temp_data"("p_suffix" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "statement_timeout" TO '30min'
    SET "search_path" TO ''
    AS $_$
DECLARE
    v_archive_upload_id BIGINT;
    v_account_id TEXT;
    v_username TEXT;
    v_archive_at TIMESTAMP WITH TIME ZONE;
    v_keep_private BOOLEAN;
    v_upload_likes BOOLEAN;
    v_start_date DATE;
    v_end_date DATE;
    v_phase_start TIMESTAMP;
    v_total_start TIMESTAMP;
    v_provider_id TEXT;
    v_count BIGINT;
    v_inserted BIGINT;
    v_total BIGINT;
BEGIN
    v_total_start := clock_timestamp();
    
    -- Get provider_id from JWT
    SELECT ((auth.jwt()->'app_metadata'->>'provider_id')::text) INTO v_provider_id;
    
    -- Use p_suffix as account_id
    v_account_id := p_suffix;
    
    -- Verify the JWT provider_id matches the account_id
    IF (v_provider_id IS NULL OR v_provider_id != v_account_id) 
       AND current_user NOT IN ('postgres', 'service_role') THEN
        RAISE EXCEPTION 'Unauthorized: provider_id %, account_id %, user %', 
            v_provider_id, v_account_id, current_user::text;
    END IF;

    IF auth.uid() IS NULL AND current_user != 'postgres' THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;
    RAISE NOTICE 'commit_temp_data called with suffix: %', p_suffix;
    
    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 1: Getting account and archive data';
    -- Remove the account_id query since we already have it
    RAISE NOTICE 'Phase 1 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 2: Getting archive upload data';
    -- Get the archive upload that's ready for commit
    SELECT id, archive_at, keep_private, upload_likes, start_date, end_date, username
    INTO v_archive_upload_id, v_archive_at, v_keep_private, v_upload_likes, v_start_date, v_end_date, v_username
    FROM public.archive_upload
    WHERE account_id = v_account_id
    AND upload_phase = 'ready_for_commit'
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;

    IF v_archive_upload_id IS NULL THEN
        RAISE EXCEPTION 'No archive_upload found in ready_for_commit state for account %', v_account_id ;
    END IF;

    -- Update the upload phase to committing
    UPDATE public.archive_upload
    SET upload_phase = 'committing'
    WHERE id = v_archive_upload_id;

    RAISE NOTICE 'Phase 2 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 4: Inserting profile data';
    -- Insert profile data
    EXECUTE format('
        INSERT INTO public.all_profile (bio, website, location, avatar_media_url, header_media_url, account_id, archive_upload_id)
        SELECT p.bio, p.website, p.location, p.avatar_media_url, p.header_media_url, p.account_id, $1
        FROM temp.profile_%s p
        ON CONFLICT (account_id) DO UPDATE SET
            bio = EXCLUDED.bio,
            website = EXCLUDED.website,
            location = EXCLUDED.location,
            avatar_media_url = EXCLUDED.avatar_media_url,
            header_media_url = EXCLUDED.header_media_url,
            archive_upload_id = EXCLUDED.archive_upload_id
    ', p_suffix) USING v_archive_upload_id;
    RAISE NOTICE 'Phase 4 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 5: Inserting tweets data';
    -- Log count before insert
    EXECUTE format('SELECT COUNT(*) FROM temp.tweets_%s', p_suffix) INTO v_count;
    RAISE NOTICE 'About to insert % tweets', v_count;
    
    -- Insert tweets data
    EXECUTE format('
        INSERT INTO public.tweets (tweet_id, account_id, created_at, full_text, retweet_count, favorite_count, reply_to_tweet_id, reply_to_user_id, reply_to_username, archive_upload_id)
        SELECT t.tweet_id, t.account_id, t.created_at, t.full_text, t.retweet_count, t.favorite_count, t.reply_to_tweet_id, t.reply_to_user_id, t.reply_to_username, $1
        FROM temp.tweets_%s t
        ON CONFLICT (tweet_id) DO UPDATE SET
            full_text = EXCLUDED.full_text,
            retweet_count = EXCLUDED.retweet_count,
            favorite_count = EXCLUDED.favorite_count,
            reply_to_tweet_id = EXCLUDED.reply_to_tweet_id,
            reply_to_user_id = EXCLUDED.reply_to_user_id,
            reply_to_username = EXCLUDED.reply_to_username,
            archive_upload_id = EXCLUDED.archive_upload_id
    ', p_suffix) USING v_archive_upload_id;
    
    -- Log how many were actually inserted/updated
    EXECUTE format('
        SELECT 
            COUNT(*) FILTER (WHERE tweets.archive_upload_id = $1) as inserted,
            COUNT(*) FILTER (WHERE tweets.tweet_id IN (SELECT tweet_id FROM temp.tweets_%s)) as total
        FROM public.tweets
    ', p_suffix) USING v_archive_upload_id INTO v_inserted, v_total;
    RAISE NOTICE 'Inserted/Updated % out of % tweets', v_inserted, v_total;
    RAISE NOTICE 'Phase 5 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 6: Inserting tweet media data';
    -- Insert tweet_media data
    EXECUTE format('
        INSERT INTO public.tweet_media (media_id, tweet_id, media_url, media_type, width, height, archive_upload_id)
        SELECT tm.media_id, tm.tweet_id, tm.media_url, tm.media_type, tm.width, tm.height, $1
        FROM temp.tweet_media_%s tm
        ON CONFLICT (media_id) DO UPDATE SET
            media_url = EXCLUDED.media_url,
            media_type = EXCLUDED.media_type,
            width = EXCLUDED.width,
            height = EXCLUDED.height,
            archive_upload_id = EXCLUDED.archive_upload_id
    ', p_suffix) USING v_archive_upload_id;
    RAISE NOTICE 'Phase 6 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 7: Inserting mentioned users data';
    -- Insert mentioned_users data
    EXECUTE format('
        INSERT INTO public.mentioned_users (user_id, name, screen_name, updated_at)
        SELECT user_id, name, screen_name, updated_at
        FROM temp.mentioned_users_%s
        ON CONFLICT (user_id) DO UPDATE SET
            name = EXCLUDED.name,
            screen_name = EXCLUDED.screen_name,
            updated_at = EXCLUDED.updated_at
    ', p_suffix);
    RAISE NOTICE 'Phase 7 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 8: Inserting user mentions data';
    -- Insert user_mentions data
    EXECUTE format('
        INSERT INTO public.user_mentions (mentioned_user_id, tweet_id)
        SELECT um.mentioned_user_id, um.tweet_id
        FROM temp.user_mentions_%s um
        JOIN public.mentioned_users mu ON um.mentioned_user_id = mu.user_id
        JOIN public.tweets t ON um.tweet_id = t.tweet_id
        ON CONFLICT (mentioned_user_id, tweet_id) DO NOTHING
    ', p_suffix);
    RAISE NOTICE 'Phase 8 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 9: Inserting tweet URLs data';
    -- Insert tweet_urls data
    EXECUTE format('
        INSERT INTO public.tweet_urls (url, expanded_url, display_url, tweet_id)
        SELECT tu.url, tu.expanded_url, tu.display_url, tu.tweet_id
        FROM temp.tweet_urls_%s tu
        JOIN public.tweets t ON tu.tweet_id = t.tweet_id
        ON CONFLICT (tweet_id, url) DO NOTHING
    ', p_suffix);
    RAISE NOTICE 'Phase 9 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 10: Inserting followers data';
    -- Insert followers data
    EXECUTE format('
        INSERT INTO public.followers (account_id, follower_account_id, archive_upload_id)
        SELECT f.account_id, f.follower_account_id, $1
        FROM temp.followers_%s f
        ON CONFLICT (account_id, follower_account_id) DO UPDATE SET
            archive_upload_id = EXCLUDED.archive_upload_id
    ', p_suffix) USING v_archive_upload_id;
    RAISE NOTICE 'Phase 10 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 11: Inserting following data';
    -- Insert following data
    EXECUTE format('
        INSERT INTO public.following (account_id, following_account_id, archive_upload_id)
        SELECT f.account_id, f.following_account_id, $1
        FROM temp.following_%s f
        ON CONFLICT (account_id, following_account_id) DO UPDATE SET
            archive_upload_id = EXCLUDED.archive_upload_id
    ', p_suffix) USING v_archive_upload_id;
    RAISE NOTICE 'Phase 11 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 12: Inserting liked tweets data';
    -- Insert liked_tweets data
    EXECUTE format('
        INSERT INTO public.liked_tweets (tweet_id, full_text)
        SELECT lt.tweet_id, lt.full_text
        FROM temp.liked_tweets_%s lt
        ON CONFLICT (tweet_id) DO NOTHING
    ', p_suffix);
    RAISE NOTICE 'Phase 12 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 13: Inserting likes data';
    -- Insert likes data
    EXECUTE format('
        INSERT INTO public.likes (account_id, liked_tweet_id, archive_upload_id)
        SELECT l.account_id, l.liked_tweet_id, $1
        FROM temp.likes_%s l
        ON CONFLICT (account_id, liked_tweet_id) DO UPDATE SET
            archive_upload_id = EXCLUDED.archive_upload_id
    ', p_suffix) USING v_archive_upload_id;
    RAISE NOTICE 'Phase 13 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 14: Dropping temporary tables';
    -- Drop temporary tables after committing
    PERFORM public.drop_temp_tables(p_suffix);
    RAISE NOTICE 'Phase 14 completed in %', clock_timestamp() - v_phase_start;

    v_phase_start := clock_timestamp();
    RAISE NOTICE 'Phase 15: Updating upload phase to completed';
    -- Update upload_phase to 'completed' after successful execution
    UPDATE public.archive_upload
    SET upload_phase = 'completed'
    WHERE id = v_archive_upload_id;
    RAISE NOTICE 'Phase 15 completed in %', clock_timestamp() - v_phase_start;

    RAISE NOTICE 'Total execution time: %', clock_timestamp() - v_total_start;
END;
$_$;

ALTER FUNCTION "public"."commit_temp_data"("p_suffix" "text") OWNER TO "postgres";

COMMENT ON FUNCTION "public"."commit_temp_data"("p_suffix" "text") IS 'Commits temporary data to permanent tables and handles upload options';


CREATE OR REPLACE FUNCTION "public"."delete_tweets"("p_tweet_ids" "text"[]) RETURNS TABLE("deleted_tweets" integer, "deleted_conversations" integer, "deleted_tweet_media" integer, "deleted_user_mentions" integer, "deleted_tweet_urls" integer, "deleted_private_tweet_user" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "statement_timeout" TO '10min'
    SET "search_path" TO ''
    AS $$
DECLARE
    v_deleted_tweets INTEGER := 0;
    v_deleted_conversations INTEGER := 0;
    v_deleted_tweet_media INTEGER := 0;
    v_deleted_user_mentions INTEGER := 0;
    v_deleted_tweet_urls INTEGER := 0;
    v_deleted_private_tweet_user INTEGER := 0;
    v_quote_tweets_affected BOOLEAN := FALSE;
BEGIN
    -- Validate input
    IF p_tweet_ids IS NULL OR array_length(p_tweet_ids, 1) = 0 THEN
        RAISE EXCEPTION 'tweet_ids array cannot be null or empty';
    END IF;

    -- Remove any null or empty values from the array
    p_tweet_ids := array_remove(p_tweet_ids, NULL);
    p_tweet_ids := array_remove(p_tweet_ids, '');
    
    IF array_length(p_tweet_ids, 1) = 0 THEN
        RAISE EXCEPTION 'No valid tweet IDs provided after filtering';
    END IF;

    -- Start transaction block for atomic operations
    BEGIN
        -- Check if any of the tweets to be deleted are referenced in quote_tweets
        -- This will help us decide if we need to refresh the materialized view
        SELECT EXISTS(
            SELECT 1 FROM public.quote_tweets 
            WHERE tweet_id = ANY(p_tweet_ids) OR quoted_tweet_id = ANY(p_tweet_ids)
        ) INTO v_quote_tweets_affected;

        -- Delete from dependent tables first (to handle foreign key constraints)
        
        -- 1. Delete from conversations
        WITH deleted AS (
            DELETE FROM public.conversations 
            WHERE tweet_id = ANY(p_tweet_ids)
            RETURNING 1
        )
        SELECT COUNT(*) INTO v_deleted_conversations FROM deleted;

        -- 2. Delete from tweet_media
        WITH deleted AS (
            DELETE FROM public.tweet_media 
            WHERE tweet_id = ANY(p_tweet_ids)
            RETURNING 1
        )
        SELECT COUNT(*) INTO v_deleted_tweet_media FROM deleted;

        -- 3. Delete from user_mentions
        WITH deleted AS (
            DELETE FROM public.user_mentions 
            WHERE tweet_id = ANY(p_tweet_ids)
            RETURNING 1
        )
        SELECT COUNT(*) INTO v_deleted_user_mentions FROM deleted;

        -- 4. Delete from tweet_urls
        WITH deleted AS (
            DELETE FROM public.tweet_urls 
            WHERE tweet_id = ANY(p_tweet_ids)
            RETURNING 1
        )
        SELECT COUNT(*) INTO v_deleted_tweet_urls FROM deleted;

        -- 5. Delete from private.tweet_user (if it exists and has data)
        BEGIN
            WITH deleted AS (
                DELETE FROM private.tweet_user 
                WHERE tweet_id = ANY(p_tweet_ids)
                RETURNING 1
            )
            SELECT COUNT(*) INTO v_deleted_private_tweet_user FROM deleted;
        EXCEPTION
            WHEN undefined_table THEN
                -- Table doesn't exist, that's fine
                v_deleted_private_tweet_user := 0;
            WHEN insufficient_privilege THEN
                -- No access to private schema, that's fine
                v_deleted_private_tweet_user := 0;
        END;

        -- 6. Finally delete from the main tweets table
        WITH deleted AS (
            DELETE FROM public.tweets 
            WHERE tweet_id = ANY(p_tweet_ids)
            RETURNING 1
        )
        SELECT COUNT(*) INTO v_deleted_tweets FROM deleted;

        -- 7. Refresh quote_tweets materialized view if needed (optional async)
        IF v_quote_tweets_affected THEN
            -- Optionally notify/refresh
            -- REFRESH MATERIALIZED VIEW CONCURRENTLY public.quote_tweets;
        END IF;

        -- Return the results
        RETURN QUERY SELECT 
            v_deleted_tweets,
            v_deleted_conversations,
            v_deleted_tweet_media,
            v_deleted_user_mentions,
            v_deleted_tweet_urls,
            v_deleted_private_tweet_user;

    EXCEPTION WHEN OTHERS THEN
        -- Log the error and re-raise
        RAISE NOTICE 'Error deleting tweets %: %', array_to_string(p_tweet_ids, ', '), SQLERRM;
        RAISE;
    END;
END;
$$;

ALTER FUNCTION "public"."delete_tweets"("p_tweet_ids" "text"[]) OWNER TO "postgres";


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

-- Cleanup of streamed tweets from accounts outside the allowlist (members and
-- explicit opt-ins). Backfilled from production by
-- 20260404184000_add_non_allowlist_stream_cleanup_functions.sql.
CREATE OR REPLACE FUNCTION "public"."get_non_allowlist_streamed_tweet_candidates"("p_limit" integer DEFAULT 500) RETURNS TABLE("tweet_id" text, "account_id" text, "created_at" timestamp with time zone, "reply_to_tweet_id" text, "is_quote" boolean)
    LANGUAGE "sql" SECURITY DEFINER
    SET "statement_timeout" TO '10min'
    SET "search_path" TO 'pg_catalog', 'public', 'private', 'temp', 'tes', 'ca_website', 'auth', 'extensions'
    AS $$
    WITH allowed_accounts AS (
        SELECT a.account_id
        FROM public.account AS a

        UNION

        SELECT o.twitter_user_id AS account_id
        FROM public.optin AS o
        WHERE o.opted_in IS TRUE
          AND o.explicit_optout IS NOT TRUE
          AND o.twitter_user_id IS NOT NULL

        UNION

        SELECT a.account_id
        FROM public.optin AS o
        JOIN public.all_account AS a
          ON lower(a.username) = lower(o.username)
        WHERE o.opted_in IS TRUE
          AND o.explicit_optout IS NOT TRUE
    ),
    streamed_non_allowlist_tweets AS (
        SELECT
            t.tweet_id,
            t.account_id,
            t.created_at,
            t.reply_to_tweet_id
        FROM public.tweets AS t
        LEFT JOIN allowed_accounts AS aa
          ON aa.account_id = t.account_id
        WHERE t.archive_upload_id IS NULL
          AND aa.account_id IS NULL
    ),
    preserved_replies AS (
        SELECT DISTINCT t.tweet_id
        FROM streamed_non_allowlist_tweets AS t
        JOIN public.tweets AS replied_to_tweet
          ON replied_to_tweet.tweet_id = t.reply_to_tweet_id
        JOIN allowed_accounts AS aa
          ON aa.account_id = replied_to_tweet.account_id
    ),
    preserved_quotes AS (
        SELECT DISTINCT t.tweet_id
        FROM streamed_non_allowlist_tweets AS t
        JOIN public.quote_tweets AS qt
          ON qt.tweet_id = t.tweet_id
        JOIN public.tweets AS quoted_tweet
          ON quoted_tweet.tweet_id = qt.quoted_tweet_id
        JOIN allowed_accounts AS aa
          ON aa.account_id = quoted_tweet.account_id
    ),
    ordered_candidates AS (
        SELECT
            t.tweet_id,
            t.account_id,
            t.created_at,
            t.reply_to_tweet_id,
            EXISTS (
                SELECT 1
                FROM public.quote_tweets AS qt
                WHERE qt.tweet_id = t.tweet_id
            ) AS is_quote,
            row_number() OVER (
                ORDER BY t.created_at NULLS LAST, t.tweet_id
            ) AS row_num
        FROM streamed_non_allowlist_tweets AS t
        LEFT JOIN preserved_replies AS pr
          ON pr.tweet_id = t.tweet_id
        LEFT JOIN preserved_quotes AS pq
          ON pq.tweet_id = t.tweet_id
        WHERE pr.tweet_id IS NULL
          AND pq.tweet_id IS NULL
    )
    SELECT
        oc.tweet_id,
        oc.account_id,
        oc.created_at,
        oc.reply_to_tweet_id,
        oc.is_quote
    FROM ordered_candidates AS oc
    WHERE p_limit IS NULL OR oc.row_num <= p_limit
    ORDER BY oc.row_num;
$$;
ALTER FUNCTION "public"."get_non_allowlist_streamed_tweet_candidates"("p_limit" integer) OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."get_non_allowlist_streamed_tweet_candidates"("p_limit" integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."get_non_allowlist_streamed_tweet_candidates"("p_limit" integer) FROM "anon";
REVOKE ALL ON FUNCTION "public"."get_non_allowlist_streamed_tweet_candidates"("p_limit" integer) FROM "authenticated";
GRANT ALL ON FUNCTION "public"."get_non_allowlist_streamed_tweet_candidates"("p_limit" integer) TO "service_role";

CREATE OR REPLACE FUNCTION "public"."delete_non_allowlist_streamed_tweet_batch"("p_limit" integer DEFAULT 500) RETURNS TABLE("requested_tweets" integer, "deleted_tweets" integer, "deleted_conversations" integer, "deleted_tweet_media" integer, "deleted_user_mentions" integer, "deleted_tweet_urls" integer, "deleted_private_tweet_user" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "statement_timeout" TO '10min'
    SET "search_path" TO 'pg_catalog', 'public', 'private', 'temp', 'tes', 'ca_website', 'auth', 'extensions'
    AS $$
DECLARE
    v_tweet_ids text[];
    v_requested_count integer := 0;
BEGIN
    IF p_limit IS NULL OR p_limit <= 0 THEN
        RAISE EXCEPTION 'p_limit must be a positive integer';
    END IF;

    SELECT COALESCE(array_agg(candidate.tweet_id), ARRAY[]::text[])
    INTO v_tweet_ids
    FROM public.get_non_allowlist_streamed_tweet_candidates(p_limit) AS candidate;

    v_requested_count := COALESCE(array_length(v_tweet_ids, 1), 0);

    IF v_requested_count = 0 THEN
        RETURN QUERY
        SELECT 0, 0, 0, 0, 0, 0, 0;
        RETURN;
    END IF;

    RETURN QUERY
    SELECT
        v_requested_count,
        deleted.deleted_tweets,
        deleted.deleted_conversations,
        deleted.deleted_tweet_media,
        deleted.deleted_user_mentions,
        deleted.deleted_tweet_urls,
        deleted.deleted_private_tweet_user
    FROM public.delete_tweets(v_tweet_ids) AS deleted;
END;
$$;
ALTER FUNCTION "public"."delete_non_allowlist_streamed_tweet_batch"("p_limit" integer) OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."delete_non_allowlist_streamed_tweet_batch"("p_limit" integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."delete_non_allowlist_streamed_tweet_batch"("p_limit" integer) FROM "anon";
REVOKE ALL ON FUNCTION "public"."delete_non_allowlist_streamed_tweet_batch"("p_limit" integer) FROM "authenticated";
GRANT ALL ON FUNCTION "public"."delete_non_allowlist_streamed_tweet_batch"("p_limit" integer) TO "service_role";

-- Daily pg_cron refresh of the legacy global activity snapshot. Backfilled
-- from production by 20260404173000_schedule_daily_global_activity_summary_refresh.sql.
-- 20261016203822_restrict_refresh_global_activity_summary_execute.sql revoked
-- the default EXECUTE grants; the pg_cron job runs as the owner (postgres).
CREATE OR REPLACE FUNCTION "public"."refresh_global_activity_summary"() RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "statement_timeout" TO '20min'
    SET "search_path" TO 'pg_catalog', 'public', 'private', 'temp', 'tes', 'ca_website', 'auth', 'extensions'
    AS $$
BEGIN
    BEGIN
        REFRESH MATERIALIZED VIEW CONCURRENTLY public.global_activity_summary;
    EXCEPTION
        WHEN OTHERS THEN
            IF SQLERRM LIKE '%not populated%' THEN
                REFRESH MATERIALIZED VIEW public.global_activity_summary;
            ELSE
                RAISE;
            END IF;
    END;
END;
$$;
ALTER FUNCTION "public"."refresh_global_activity_summary"() OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."refresh_global_activity_summary"() FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."refresh_global_activity_summary"() FROM "anon";
REVOKE ALL ON FUNCTION "public"."refresh_global_activity_summary"() FROM "authenticated";
GRANT EXECUTE ON FUNCTION "public"."refresh_global_activity_summary"() TO "service_role";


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


-- =========================
-- Auth identity claims
-- =========================

-- Runs as sync_user_meta_data on auth.users (080_triggers.sql). Account
-- identity comes from the Twitter/X identity, never raw_user_meta_data.
CREATE OR REPLACE FUNCTION "public"."sync_meta_data"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
    v_app jsonb := COALESCE(NEW.raw_app_meta_data, '{}'::jsonb);
    v_provider_id text;
    v_user_name text;
BEGIN
    -- GoTrue writes auth.identities from the OAuth provider's response, and
    -- users cannot edit it.
    SELECT i.provider_id,
           COALESCE(NULLIF(i.identity_data->>'user_name', ''),
                    NULLIF(i.identity_data->>'preferred_username', ''))
    INTO v_provider_id, v_user_name
    FROM auth.identities i
    WHERE i.user_id = NEW.id
      AND i.provider IN ('twitter', 'x')
    ORDER BY i.created_at, i.id
    LIMIT 1;

    IF v_provider_id IS NOT NULL THEN
        v_app := v_app || jsonb_build_object('provider_id', v_provider_id);
        IF v_user_name IS NOT NULL THEN
            v_app := v_app || jsonb_build_object('user_name', v_user_name);
        END IF;
    ELSIF TG_OP = 'INSERT' THEN
        -- GoTrue's OAuth sign-up inserts the user before its identity, with
        -- raw_user_meta_data set to the provider's claims. app_metadata.provider
        -- is set by GoTrue, so a client sign-up (provider 'email', 'phone' or
        -- anonymous) never reaches this branch.
        IF v_app->>'provider' IN ('twitter', 'x') THEN
            v_app := v_app || jsonb_strip_nulls(jsonb_build_object(
                'provider_id', NULLIF(NEW.raw_user_meta_data->>'provider_id', ''),
                'user_name', NULLIF(NEW.raw_user_meta_data->>'user_name', '')
            ));
        END IF;
    ELSE
        -- Without a Twitter identity, keep the values the row was created with.
        v_app := (v_app - 'provider_id' - 'user_name') || jsonb_strip_nulls(jsonb_build_object(
            'provider_id', OLD.raw_app_meta_data->'provider_id',
            'user_name', OLD.raw_app_meta_data->'user_name'
        ));
    END IF;

    NEW.raw_app_meta_data := v_app;
    RETURN NEW;
END;
$$;

ALTER FUNCTION "public"."sync_meta_data"() OWNER TO "postgres";


-- =========================
-- TES helpers (account + follower relations)
-- =========================

CREATE OR REPLACE FUNCTION "tes"."get_current_account_id"() RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_account_id TEXT;
BEGIN
    SELECT a.account_id INTO v_account_id
    FROM auth.identities i
    JOIN public.account a ON a.account_id = i.provider_id
    WHERE i.user_id = auth.uid()
      AND i.provider IN ('twitter', 'x')
    ORDER BY i.created_at, i.id
    LIMIT 1;

    RETURN v_account_id;
END;
$$;

ALTER FUNCTION "tes"."get_current_account_id"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "tes"."get_followers"() RETURNS TABLE("account_id" "text", "username" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_account_id TEXT;
BEGIN
    -- Get the current user's account_id
    v_account_id := tes.get_current_account_id();

    RETURN QUERY
    SELECT
        f1.follower_account_id AS account_id,
        mu.screen_name AS username
    FROM public.followers f1
    LEFT JOIN public.mentioned_users mu ON mu.user_id = f1.follower_account_id
    WHERE f1.account_id = v_account_id and mu.screen_name is not null;
END;
$$;

ALTER FUNCTION "tes"."get_followers"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "tes"."get_followings"() RETURNS TABLE("account_id" "text", "username" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_account_id TEXT;
BEGIN
    -- Get the current user's account_id
    v_account_id := tes.get_current_account_id();

    RETURN QUERY
    SELECT
        f2.following_account_id AS account_id,
        mu.screen_name AS username
    FROM public.following f2
    LEFT JOIN public.mentioned_users mu ON mu.user_id = f2.following_account_id
    WHERE f2.account_id = v_account_id and mu.screen_name is not null;
END;
$$;

ALTER FUNCTION "tes"."get_followings"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "tes"."get_moots"() RETURNS TABLE("account_id" "text", "username" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_account_id TEXT;
BEGIN
    -- Get the current user's account_id
    v_account_id := tes.get_current_account_id();

    RETURN QUERY
    SELECT
        f1.follower_account_id as account_id,
        mu.screen_name as username
    FROM public.followers f1
    INNER JOIN public.following f2
        ON f1.account_id = f2.account_id
        AND f1.follower_account_id = f2.following_account_id
    left join public.mentioned_users mu on mu.user_id = f1.follower_account_id
    where f1.account_id = v_account_id;
END;
$$;

ALTER FUNCTION "tes"."get_moots"() OWNER TO "postgres";

-- =========================
-- Streaming + scraper stats
-- =========================

CREATE OR REPLACE FUNCTION "public"."get_streaming_stats"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone, "p_granularity" "text" DEFAULT 'hour'::"text", "p_streamed_only" boolean DEFAULT true) RETURNS TABLE("period_start" timestamp with time zone, "period_end" timestamp with time zone, "tweet_count" bigint, "unique_scrapers" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    IF p_streamed_only THEN
        -- Use streamed-only functions (exclude system)
        IF p_granularity = 'hour' THEN
            RETURN QUERY SELECT * FROM public.get_streaming_stats_hourly_streamed_only(p_start_date, p_end_date);
        ELSIF p_granularity = 'day' THEN
            RETURN QUERY SELECT * FROM public.get_streaming_stats_daily_streamed_only(p_start_date, p_end_date);
        ELSIF p_granularity = 'week' THEN
            RETURN QUERY SELECT * FROM public.get_streaming_stats_weekly_streamed_only(p_start_date, p_end_date);
        ELSE
            RAISE EXCEPTION 'Invalid granularity: %. Must be hour, day, or week', p_granularity;
        END IF;
    ELSE
        -- Use total functions (include all)
        IF p_granularity = 'hour' THEN
            RETURN QUERY SELECT * FROM public.get_streaming_stats_hourly(p_start_date, p_end_date);
        ELSIF p_granularity = 'day' THEN
            RETURN QUERY SELECT * FROM public.get_streaming_stats_daily(p_start_date, p_end_date);
        ELSIF p_granularity = 'week' THEN
            RETURN QUERY SELECT * FROM public.get_streaming_stats_weekly(p_start_date, p_end_date);
        ELSE
            RAISE EXCEPTION 'Invalid granularity: %. Must be hour, day, or week', p_granularity;
        END IF;
    END IF;
END;
$$;

ALTER FUNCTION "public"."get_streaming_stats"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone, "p_granularity" "text", "p_streamed_only" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_streaming_stats_daily"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) RETURNS TABLE("period_start" timestamp with time zone, "period_end" timestamp with time zone, "tweet_count" bigint, "unique_scrapers" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    RETURN QUERY
    WITH days AS (
        SELECT 
            date_trunc('day', d) as day_start,
            date_trunc('day', d) + interval '1 day' as day_end
        FROM generate_series(
            date_trunc('day', p_start_date),
            date_trunc('day', p_end_date),
            interval '1 day'
        ) d
    ),
    stats AS (
        SELECT
            date_trunc('day', tu.created_at) as day,
            COUNT(*)::bigint as tweet_count,
            COUNT(DISTINCT tu.user_id)::integer as unique_scrapers
        FROM private.tweet_user tu
        WHERE tu.created_at >= p_start_date 
          AND tu.created_at < p_end_date
        GROUP BY date_trunc('day', tu.created_at)
    )
    SELECT
        d.day_start as period_start,
        d.day_end as period_end,
        COALESCE(s.tweet_count, 0) as tweet_count,
        COALESCE(s.unique_scrapers, 0) as unique_scrapers
    FROM days d
    LEFT JOIN stats s ON s.day = d.day_start
    ORDER BY d.day_start;
END;
$$;

ALTER FUNCTION "public"."get_streaming_stats_daily"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_streaming_stats_daily_streamed_only"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) RETURNS TABLE("period_start" timestamp with time zone, "period_end" timestamp with time zone, "tweet_count" bigint, "unique_scrapers" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    RETURN QUERY
    WITH days AS (
        SELECT 
            date_trunc('day', d) as day_start,
            date_trunc('day', d) + interval '1 day' as day_end
        FROM generate_series(
            date_trunc('day', p_start_date),
            date_trunc('day', p_end_date),
            interval '1 day'
        ) d
    ),
    stats AS (
        SELECT
            date_trunc('day', tu.created_at) as day,
            COUNT(*)::bigint as tweet_count,
            COUNT(DISTINCT tu.user_id)::integer as unique_scrapers
        FROM private.tweet_user tu
        WHERE tu.created_at >= p_start_date 
          AND tu.created_at < p_end_date
          AND tu.user_id != 'system'  -- Exclude archive uploads
        GROUP BY date_trunc('day', tu.created_at)
    )
    SELECT
        d.day_start as period_start,
        d.day_end as period_end,
        COALESCE(s.tweet_count, 0) as tweet_count,
        COALESCE(s.unique_scrapers, 0) as unique_scrapers
    FROM days d
    LEFT JOIN stats s ON s.day = d.day_start
    ORDER BY d.day_start;
END;
$$;

ALTER FUNCTION "public"."get_streaming_stats_daily_streamed_only"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_streaming_stats_hourly"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) RETURNS TABLE("period_start" timestamp with time zone, "period_end" timestamp with time zone, "tweet_count" bigint, "unique_scrapers" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    RETURN QUERY
    WITH hours AS (
        SELECT 
            date_trunc('hour', h) as hour_start,
            date_trunc('hour', h) + interval '1 hour' as hour_end
        FROM generate_series(
            date_trunc('hour', p_start_date),
            date_trunc('hour', p_end_date),
            interval '1 hour'
        ) h
    ),
    stats AS (
        SELECT
            date_trunc('hour', tu.created_at) as hour,
            COUNT(*)::bigint as tweet_count,
            COUNT(DISTINCT tu.user_id)::integer as unique_scrapers
        FROM private.tweet_user tu
        WHERE tu.created_at >= p_start_date 
          AND tu.created_at < p_end_date
        GROUP BY date_trunc('hour', tu.created_at)
    )
    SELECT
        h.hour_start as period_start,
        h.hour_end as period_end,
        COALESCE(s.tweet_count, 0) as tweet_count,
        COALESCE(s.unique_scrapers, 0) as unique_scrapers
    FROM hours h
    LEFT JOIN stats s ON s.hour = h.hour_start
    ORDER BY h.hour_start;
END;
$$;

ALTER FUNCTION "public"."get_streaming_stats_hourly"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_streaming_stats_hourly_streamed_only"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) RETURNS TABLE("period_start" timestamp with time zone, "period_end" timestamp with time zone, "tweet_count" bigint, "unique_scrapers" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    RETURN QUERY
    WITH hours AS (
        SELECT 
            date_trunc('hour', h) as hour_start,
            date_trunc('hour', h) + interval '1 hour' as hour_end
        FROM generate_series(
            date_trunc('hour', p_start_date),
            date_trunc('hour', p_end_date),
            interval '1 hour'
        ) h
    ),
    stats AS (
        SELECT
            date_trunc('hour', tu.created_at) as hour,
            COUNT(*)::bigint as tweet_count,
            COUNT(DISTINCT tu.user_id)::integer as unique_scrapers
        FROM private.tweet_user tu
        WHERE tu.created_at >= p_start_date 
          AND tu.created_at < p_end_date
          AND tu.user_id != 'system'  -- Exclude archive uploads
        GROUP BY date_trunc('hour', tu.created_at)
    )
    SELECT
        h.hour_start as period_start,
        h.hour_end as period_end,
        COALESCE(s.tweet_count, 0) as tweet_count,
        COALESCE(s.unique_scrapers, 0) as unique_scrapers
    FROM hours h
    LEFT JOIN stats s ON s.hour = h.hour_start
    ORDER BY h.hour_start;
END;
$$;

ALTER FUNCTION "public"."get_streaming_stats_hourly_streamed_only"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_streaming_stats_weekly"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) RETURNS TABLE("period_start" timestamp with time zone, "period_end" timestamp with time zone, "tweet_count" bigint, "unique_scrapers" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    RETURN QUERY
    WITH weeks AS (
        SELECT 
            date_trunc('week', w) as week_start,
            date_trunc('week', w) + interval '1 week' as week_end
        FROM generate_series(
            date_trunc('week', p_start_date),
            date_trunc('week', p_end_date),
            interval '1 week'
        ) w
    ),
    stats AS (
        SELECT
            date_trunc('week', tu.created_at) as week,
            COUNT(*)::bigint as tweet_count,
            COUNT(DISTINCT tu.user_id)::integer as unique_scrapers
        FROM private.tweet_user tu
        WHERE tu.created_at >= p_start_date 
          AND tu.created_at < p_end_date
        GROUP BY date_trunc('week', tu.created_at)
    )
    SELECT
        w.week_start as period_start,
        w.week_end as period_end,
        COALESCE(s.tweet_count, 0) as tweet_count,
        COALESCE(s.unique_scrapers, 0) as unique_scrapers
    FROM weeks w
    LEFT JOIN stats s ON s.week = w.week_start
    ORDER BY w.week_start;
END;
$$;

ALTER FUNCTION "public"."get_streaming_stats_weekly"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_streaming_stats_weekly_streamed_only"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) RETURNS TABLE("period_start" timestamp with time zone, "period_end" timestamp with time zone, "tweet_count" bigint, "unique_scrapers" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
    RETURN QUERY
    WITH weeks AS (
        SELECT 
            date_trunc('week', w) as week_start,
            date_trunc('week', w) + interval '1 week' as week_end
        FROM generate_series(
            date_trunc('week', p_start_date),
            date_trunc('week', p_end_date),
            interval '1 week'
        ) w
    ),
    stats AS (
        SELECT
            date_trunc('week', tu.created_at) as week,
            COUNT(*)::bigint as tweet_count,
            COUNT(DISTINCT tu.user_id)::integer as unique_scrapers
        FROM private.tweet_user tu
        WHERE tu.created_at >= p_start_date 
          AND tu.created_at < p_end_date
          AND tu.user_id != 'system'  -- Exclude archive uploads
        GROUP BY date_trunc('week', tu.created_at)
    )
    SELECT
        w.week_start as period_start,
        w.week_end as period_end,
        COALESCE(s.tweet_count, 0) as tweet_count,
        COALESCE(s.unique_scrapers, 0) as unique_scrapers
    FROM weeks w
    LEFT JOIN stats s ON s.week = w.week_start
    ORDER BY w.week_start;
END;
$$;

ALTER FUNCTION "public"."get_streaming_stats_weekly_streamed_only"("p_start_date" timestamp with time zone, "p_end_date" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_scraper_counts_by_granularity"("start_date" timestamp with time zone, "end_date" timestamp with time zone, "granularity" "text") RETURNS TABLE("scraper_date" timestamp without time zone, "unique_scrapers" bigint)
    LANGUAGE "plpgsql"
    AS $_$
BEGIN
    RAISE NOTICE 'Executing get_scraper_counts_by_granularity with start_date %, end_date %, and granularity %', start_date, end_date, granularity;
    
    -- Validate granularity parameter
    IF granularity NOT IN ('minute', 'hour', 'day', 'week', 'month', 'year') THEN
        RAISE EXCEPTION 'Invalid granularity. Must be "minute", "hour", "day", "week", "month", or "year".';
    END IF;

    -- Query private.tweet_user to get unique scraper counts by time interval
    -- Exclude system users and group by the specified time granularity
    RETURN QUERY EXECUTE format('
    SELECT 
        date_trunc(%L, created_at AT TIME ZONE ''UTC'') AS scraper_date, 
        COUNT(DISTINCT user_id) AS unique_scrapers
    FROM 
        private.tweet_user 
    WHERE
        created_at >= $1
        AND created_at < $2
        AND user_id != ''system''
    GROUP BY 
        date_trunc(%L, created_at AT TIME ZONE ''UTC'')
    ORDER BY 
        scraper_date
    ', granularity, granularity)
    USING start_date, end_date;
END;
$_$;

ALTER FUNCTION "public"."get_scraper_counts_by_granularity"("start_date" timestamp with time zone, "end_date" timestamp with time zone, "granularity" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_simple_streamed_tweet_counts"("start_date" timestamp with time zone, "end_date" timestamp with time zone, "granularity" "text") RETURNS TABLE("tweet_date" timestamp without time zone, "tweet_count" bigint)
    LANGUAGE "plpgsql"
    AS $_$
BEGIN
    -- Only support hour granularity for last day view
    IF granularity != 'hour' THEN
        RAISE EXCEPTION 'Only hour granularity is supported for simplified stream monitor';
    END IF;

    -- Only allow queries for the last 25 hours to keep it simple and fast
    IF start_date < (now() - interval '25 hours') THEN
        RAISE EXCEPTION 'Only queries for the last 25 hours are supported';
    END IF;

    RETURN QUERY EXECUTE format('
        SELECT 
            date_trunc(%L, created_at AT TIME ZONE ''UTC'') AS tweet_date, 
            COUNT(*) AS tweet_count 
        FROM 
            public.tweets 
        WHERE
            created_at >= $1
            AND created_at < $2
            AND archive_upload_id IS NULL
        GROUP BY 
            date_trunc(%L, created_at AT TIME ZONE ''UTC'')
        ORDER BY 
            tweet_date
        ', granularity, granularity)
        USING start_date, end_date;
END;
$_$;

ALTER FUNCTION "public"."get_simple_streamed_tweet_counts"("start_date" timestamp with time zone, "end_date" timestamp with time zone, "granularity" "text") OWNER TO "postgres";

-- =========================
-- Time-window tweet stats
-- =========================

CREATE OR REPLACE FUNCTION "public"."get_hourly_scraping_stats"("p_hours_back" integer DEFAULT 24) RETURNS TABLE("period_start" timestamp with time zone, "period_end" timestamp with time zone, "tweet_count" bigint, "unique_scrapers" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_start_date timestamp with time zone;
    v_end_date timestamp with time zone;
BEGIN
    -- Calculate date range
    v_end_date := now();
    v_start_date := v_end_date - (p_hours_back || ' hours')::interval;
    
    -- Limit hours to prevent timeout
    IF p_hours_back > 168 THEN  -- Max 1 week
        RAISE EXCEPTION 'Maximum 168 hours (1 week) allowed';
    END IF;
    
    -- Optimized query with limited date range
    RETURN QUERY
    WITH hours AS (
        SELECT 
            date_trunc('hour', h) as hour_start,
            date_trunc('hour', h) + interval '1 hour' as hour_end
        FROM generate_series(
            date_trunc('hour', v_start_date),
            date_trunc('hour', v_end_date),
            interval '1 hour'
        ) h
    ),
    tweet_counts AS (
        SELECT
            date_trunc('hour', t.created_at) as hour,
            COUNT(*) as cnt
        FROM public.tweets t
        WHERE 
            t.created_at >= v_start_date AND 
            t.created_at < v_end_date AND
            t.archive_upload_id IS NULL
        GROUP BY date_trunc('hour', t.created_at)
    )
    SELECT
        h.hour_start as period_start,
        h.hour_end as period_end,
        COALESCE(tc.cnt, 0)::bigint as tweet_count,
        0::integer as unique_scrapers
    FROM hours h
    LEFT JOIN tweet_counts tc ON tc.hour = h.hour_start
    ORDER BY h.hour_start;
END;
$$;

ALTER FUNCTION "public"."get_hourly_scraping_stats"("p_hours_back" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_hourly_stats_simple"("p_hours_back" integer DEFAULT 24) RETURNS TABLE("period_start" timestamp with time zone, "tweet_count" bigint)
    LANGUAGE "sql" STABLE
    AS $$
    SELECT
        date_trunc('hour', created_at) as period_start,
        COUNT(*)::bigint as tweet_count
    FROM public.tweets
    WHERE 
        created_at >= now() - (p_hours_back || ' hours')::interval AND
        archive_upload_id IS NULL
    GROUP BY date_trunc('hour', created_at)
    ORDER BY period_start;
$$;

ALTER FUNCTION "public"."get_hourly_stats_simple"("p_hours_back" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_monthly_tweet_counts"() RETURNS TABLE("month" timestamp with time zone, "tweet_count" bigint)
    LANGUAGE "plpgsql"
    SET "statement_timeout" TO '5min'
    AS $$
BEGIN
    RETURN QUERY
    SELECT 
        DATE_TRUNC('month', created_at) AS month,
        COUNT(tweet_id) AS tweet_count
    FROM 
        public.tweets
    GROUP BY 
        month
    ORDER BY 
        month;
END;
$$;

ALTER FUNCTION "public"."get_monthly_tweet_counts"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_monthly_tweet_counts_fast"("p_account_id" "text" DEFAULT NULL::"text", "p_start_date" "date" DEFAULT NULL::"date", "p_end_date" "date" DEFAULT NULL::"date") RETURNS TABLE("month" "date", "account_id" "text", "tweet_count" bigint, "days_active" bigint, "avg_favorites" numeric, "avg_retweets" numeric)
    LANGUAGE "sql" STABLE
    AS $$
    SELECT 
        month::date,
        account_id,
        tweet_count,
        days_active,
        avg_favorites,
        avg_retweets
    FROM public.monthly_tweet_counts_mv
    WHERE 
        (p_account_id IS NULL OR account_id = p_account_id)
        AND (p_start_date IS NULL OR month >= p_start_date)
        AND (p_end_date IS NULL OR month <= p_end_date)
    ORDER BY month DESC, account_id;
$$;

ALTER FUNCTION "public"."get_monthly_tweet_counts_fast"("p_account_id" "text", "p_start_date" "date", "p_end_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_tweet_count_by_date"("start_date" timestamp with time zone, "end_date" timestamp with time zone) RETURNS TABLE("tweet_date" timestamp with time zone, "tweet_count" bigint)
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RETURN QUERY
    SELECT 
        (DATE(created_at) AT TIME ZONE 'UTC')::timestamp with time zone AS tweet_date, 
        COUNT(*) AS tweet_count 
    FROM 
        public.tweets 
    WHERE
        created_at >= start_date
        AND created_at < end_date + INTERVAL '1 day'
    GROUP BY 
        DATE(created_at) 
    ORDER BY 
        tweet_date;
END;
$$;

ALTER FUNCTION "public"."get_tweet_count_by_date"("start_date" timestamp with time zone, "end_date" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_tweet_count_by_date"("start_date" timestamp with time zone, "end_date" timestamp with time zone, "granularity" "text") RETURNS TABLE("tweet_date" timestamp without time zone, "tweet_count" bigint)
    LANGUAGE "plpgsql"
    AS $_$
BEGIN
    IF granularity NOT IN ('day', 'week', 'month', 'year') THEN
        RAISE EXCEPTION 'Invalid granularity. Must be "day", "week", "month", or "year".';
    END IF;

    RETURN QUERY EXECUTE format('
    SELECT 
        date_trunc(%L, created_at AT TIME ZONE ''UTC'') AS tweet_date, 
        COUNT(*) AS tweet_count 
    FROM 
        public.tweets 
    WHERE
        created_at >= $1
        AND created_at < $2 + INTERVAL ''1 %s''
    GROUP BY 
        date_trunc(%L, created_at AT TIME ZONE ''UTC'')
    ORDER BY 
        tweet_date
    ', granularity, granularity, granularity)
    USING start_date, end_date;
END;
$_$;

ALTER FUNCTION "public"."get_tweet_count_by_date"("start_date" timestamp with time zone, "end_date" timestamp with time zone, "granularity" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_trending_tweets"("hours_back" integer DEFAULT 24, "limit_count" integer DEFAULT 20) RETURNS TABLE("tweet_id" "text", "account_id" "text", "full_text" "text", "created_at" timestamp with time zone, "favorite_count" integer, "retweet_count" integer, "engagement_score" integer)
    LANGUAGE "sql" STABLE PARALLEL SAFE
    AS $$
    SELECT 
        tweet_id,
        account_id,
        full_text,
        created_at,
        favorite_count,
        retweet_count,
        (favorite_count + retweet_count) as engagement_score
    FROM public.tweets
    WHERE created_at >= now() - (hours_back || ' hours')::interval
    ORDER BY (favorite_count + retweet_count) DESC, created_at DESC
    LIMIT limit_count;
$$;

ALTER FUNCTION "public"."get_trending_tweets"("hours_back" integer, "limit_count" integer) OWNER TO "postgres";

-- =========================
-- Account-centric stats
-- =========================

CREATE OR REPLACE FUNCTION "public"."get_account_most_liked_tweets_archive_users"("username_" "text", "limit_" integer DEFAULT NULL::integer) RETURNS TABLE("tweet_id" "text", "account_id" "text", "created_at" timestamp with time zone, "full_text" "text", "retweet_count" integer, "favorite_count" integer, "reply_to_tweet_id" "text", "reply_to_user_id" "text", "reply_to_username" "text", "archive_upload_id" bigint, "num_likes" bigint)
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RETURN QUERY
    SELECT 
        t.tweet_id, 
        t.account_id, 
        t.created_at, 
        t.full_text, 
        t.retweet_count, 
        t.favorite_count, 
        t.reply_to_tweet_id, 
        t.reply_to_user_id, 
        t.reply_to_username, 
        t.archive_upload_id, 
        COUNT(l.liked_tweet_id) AS num_likes 
    FROM 
        public.tweets t 
    JOIN 
        public.account a ON t.account_id = a.account_id 
    LEFT JOIN 
        public.likes l ON t.tweet_id = l.liked_tweet_id 
    WHERE 
        a.username = username_ 
    GROUP BY 
        t.tweet_id, 
        t.full_text 
    ORDER BY 
        num_likes DESC
    LIMIT limit_;
END;
$$;

ALTER FUNCTION "public"."get_account_most_liked_tweets_archive_users"("username_" "text", "limit_" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_account_most_mentioned_accounts"("username_" "text", "limit_" integer) RETURNS TABLE("user_id" "text", "name" "text", "screen_name" "text", "mention_count" bigint)
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    user_id text;
BEGIN
    SELECT account_id INTO user_id
    FROM public.account
    WHERE username = username_;

    IF user_id IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY
    WITH TopMentionedUsers AS (
        SELECT
            um.mentioned_user_id,
            COUNT(*) AS mention_count
        FROM
            public.user_mentions um
        JOIN
            public.tweets t ON um.tweet_id = t.tweet_id
        WHERE
            t.account_id = user_id
            AND um.mentioned_user_id <> '-1'
        GROUP BY
            um.mentioned_user_id
        ORDER BY
            mention_count DESC
        LIMIT limit_
    )
    SELECT
        t.mentioned_user_id as user_id,
        mu.name,
        mu.screen_name,
        t.mention_count
    FROM
        TopMentionedUsers t
    LEFT JOIN
        public.mentioned_users mu ON t.mentioned_user_id = mu.user_id
    ORDER BY
        t.mention_count DESC;
END;
$$;

ALTER FUNCTION "public"."get_account_most_mentioned_accounts"("username_" "text", "limit_" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_account_most_replied_tweets_by_archive_users"("username_" "text", "limit_" integer) RETURNS TABLE("tweet_id" "text", "account_id" "text", "created_at" timestamp with time zone, "full_text" "text", "retweet_count" integer, "favorite_count" integer, "reply_to_tweet_id" "text", "reply_to_user_id" "text", "reply_to_username" "text", "archive_upload_id" bigint, "num_replies" bigint)
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RETURN QUERY
    SELECT 
        t.tweet_id, 
        t.account_id, 
        t.created_at, 
        t.full_text, 
        t.retweet_count, 
        t.favorite_count, 
        t.reply_to_tweet_id, 
        t.reply_to_user_id, 
        t.reply_to_username, 
        t.archive_upload_id , 
        COUNT(r.reply_to_tweet_id) AS num_replies 
    FROM 
        public.tweets t 
    JOIN 
        public.account a ON t.account_id = a.account_id 
    LEFT JOIN 
        public.tweets r ON t.tweet_id = r.reply_to_tweet_id 
    WHERE 
        a.username = username_
    GROUP BY 
        t.tweet_id, 
        t.full_text 
    ORDER BY 
        num_replies DESC 
    LIMIT 
        limit_;
END;
$$;

ALTER FUNCTION "public"."get_account_most_replied_tweets_by_archive_users"("username_" "text", "limit_" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_account_top_favorite_count_tweets"("username_" "text", "limit_" integer) RETURNS TABLE("tweet_id" "text", "account_id" "text", "created_at" timestamp with time zone, "full_text" "text", "retweet_count" integer, "favorite_count" integer, "reply_to_tweet_id" "text", "reply_to_user_id" "text", "reply_to_username" "text", "archive_upload_id" bigint)
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RETURN QUERY
    SELECT 
        t.tweet_id, 
        t.account_id, 
        t.created_at, 
        t.full_text, 
        t.retweet_count, 
        t.favorite_count, 
        t.reply_to_tweet_id, 
        t.reply_to_user_id, 
        t.reply_to_username, 
        t.archive_upload_id 
    FROM 
        public.tweets t 
    JOIN 
        public.account a ON t.account_id = a.account_id 
    WHERE 
        a.username = username_
    ORDER BY 
        t.favorite_count DESC 
    LIMIT 
        limit_;
END;
$$;

ALTER FUNCTION "public"."get_account_top_favorite_count_tweets"("username_" "text", "limit_" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_account_top_retweet_count_tweets"("username_" "text", "limit_" integer) RETURNS TABLE("tweet_id" "text", "account_id" "text", "created_at" timestamp with time zone, "full_text" "text", "retweet_count" integer, "favorite_count" integer, "reply_to_tweet_id" "text", "reply_to_user_id" "text", "reply_to_username" "text", "archive_upload_id" bigint)
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RETURN QUERY
    SELECT 
        t.tweet_id, 
        t.account_id, 
        t.created_at, 
        t.full_text, 
        t.retweet_count, 
        t.favorite_count, 
        t.reply_to_tweet_id, 
        t.reply_to_user_id, 
        t.reply_to_username, 
        t.archive_upload_id 
    FROM 
        public.tweets t 
    JOIN 
        public.account a ON t.account_id = a.account_id 
    WHERE 
        a.username = username_
    ORDER BY 
        t.retweet_count DESC 
    LIMIT 
        limit_;
END;
$$;

ALTER FUNCTION "public"."get_account_top_retweet_count_tweets"("username_" "text", "limit_" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_top_liked_users"() RETURNS TABLE("tweet_id" "text", "full_text" "text", "like_count" bigint, "reply_to_tweet_id" "text", "reply_to_user_id" "text", "reply_to_username" "text")
    LANGUAGE "plpgsql"
    SET "statement_timeout" TO '30min'
    AS $$
BEGIN
    RETURN QUERY
    WITH TopLikedUsers AS (
        SELECT
            lt.tweet_id,
            lt.full_text,
            COUNT(*) AS like_count
        FROM
            public.likes l
        JOIN
            public.liked_tweets lt ON l.liked_tweet_id = lt.tweet_id
        GROUP BY
            lt.tweet_id
        ORDER BY
            like_count DESC
        LIMIT
            100
    )
    SELECT
        tl.tweet_id,
        tl.full_text,
        tl.like_count,
        t.reply_to_tweet_id,
        t.reply_to_user_id,
        t.reply_to_username
    FROM
        TopLikedUsers tl
    JOIN
        public.tweets t ON t.reply_to_tweet_id = tl.tweet_id
    JOIN
        public.mentioned_users um ON um.user_id = t.reply_to_user_id
    ORDER BY
        tl.like_count DESC;
END;
$$;

ALTER FUNCTION "public"."get_top_liked_users"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_top_retweeted_tweets_by_username"("username_" "text", "limit_" integer) RETURNS TABLE("tweet_id" "text", "account_id" "text", "created_at" timestamp with time zone, "full_text" "text", "retweet_count" integer, "favorite_count" integer, "reply_to_tweet_id" "text", "reply_to_user_id" "text", "reply_to_username" "text", "archive_upload_id" bigint)
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RETURN QUERY
    SELECT 
        t.tweet_id, 
        t.account_id, 
        t.created_at, 
        t.full_text, 
        t.retweet_count, 
        t.favorite_count, 
        t.reply_to_tweet_id, 
        t.reply_to_user_id, 
        t.reply_to_username, 
        t.archive_upload_id 
    FROM 
        public.tweets t 
    JOIN 
        public.account a ON t.account_id = a.account_id 
    WHERE 
        a.username = username_
    ORDER BY 
        t.retweet_count DESC 
    LIMIT 
        limit_;
END;
$$;

ALTER FUNCTION "public"."get_top_retweeted_tweets_by_username"("username_" "text", "limit_" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_most_liked_tweets_by_username"("username_" "text") RETURNS TABLE("tweet_id" "text", "full_text" "text", "num_likes" bigint)
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RETURN QUERY
    SELECT 
        t.tweet_id, 
        t.full_text, 
        COUNT(l.liked_tweet_id) AS num_likes 
    FROM 
        public.tweets t 
    JOIN 
        public.account a ON t.account_id = a.account_id 
    LEFT JOIN 
        public.likes l ON t.tweet_id = l.liked_tweet_id 
    WHERE 
        a.username = username_ 
    GROUP BY 
        t.tweet_id, 
        t.full_text 
    ORDER BY 
        num_likes DESC;
END;
$$;

ALTER FUNCTION "public"."get_most_liked_tweets_by_username"("username_" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_most_mentioned_accounts_by_username"("username_" "text") RETURNS TABLE("mentioned_user_id" "text", "mentioned_username" "text", "mention_count" bigint)
    LANGUAGE "plpgsql"
    AS $$
DECLARE
    user_id text;
BEGIN
    SELECT account_id INTO user_id
    FROM public.account
    WHERE username = username_;
    IF user_id IS NULL THEN
        RETURN;
    END IF;
    RETURN QUERY
    WITH TopMentionedUsers AS (
        SELECT
            um.mentioned_user_id,
            COUNT(*) AS mention_count
        FROM
            public.user_mentions um
        JOIN
            public.tweets t ON um.tweet_id = t.tweet_id
        WHERE
            t.account_id = user_id
        GROUP BY
            um.mentioned_user_id
        ORDER BY
            mention_count DESC
        LIMIT 100
    )
    SELECT
        t.mentioned_user_id,
        mu.screen_name AS mentioned_username,
        t.mention_count
    FROM
        TopMentionedUsers t
    LEFT JOIN
        public.mentioned_users mu ON t.mentioned_user_id = mu.user_id
    ORDER BY
        t.mention_count DESC;
END;
$$;

ALTER FUNCTION "public"."get_most_mentioned_accounts_by_username"("username_" "text") OWNER TO "postgres";

-- =========================
-- Search and thread helpers
-- =========================

CREATE OR REPLACE FUNCTION "public"."word_occurrences"("search_word" "text", "start_date" timestamp with time zone DEFAULT NULL::timestamp with time zone, "end_date" timestamp with time zone DEFAULT NULL::timestamp with time zone, "user_ids" "text"[] DEFAULT NULL::"text"[]) RETURNS TABLE("month" "text", "word_count" bigint)
    LANGUAGE "plpgsql"
    AS $$BEGIN
    RETURN QUERY
    SELECT
        to_char(t.created_at, 'YYYY-MM') AS month,
        COUNT(*) AS word_count
    FROM
        public.tweets t
    WHERE
        t.fts @@ to_tsquery(replace(search_word, ' ', '+'))
        AND (t.created_at BETWEEN start_date AND end_date OR start_date IS NULL OR end_date IS NULL)
        AND (t.account_id = ANY(user_ids) OR user_ids IS NULL)
    GROUP BY
        month
    ORDER BY
        month;
END;$$;

ALTER FUNCTION "public"."word_occurrences"("search_word" "text", "start_date" timestamp with time zone, "end_date" timestamp with time zone, "user_ids" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."search_tweets"("search_query" "text", "limit_count" integer DEFAULT 20, "account_filter" "text" DEFAULT NULL::"text", "date_from" timestamp without time zone DEFAULT NULL::timestamp without time zone, "date_to" timestamp without time zone DEFAULT NULL::timestamp without time zone) RETURNS TABLE("tweet_id" "text", "account_id" "text", "full_text" "text", "created_at" timestamp with time zone, "favorite_count" integer, "retweet_count" integer, "relevance" real)
    LANGUAGE "sql" STABLE PARALLEL SAFE
    AS $$
    SELECT 
        t.tweet_id,
        t.account_id,
        t.full_text,
        t.created_at,
        t.favorite_count,
        t.retweet_count,
        ts_rank(t.fts, query) as relevance
    FROM 
        public.tweets t,
        plainto_tsquery(search_query) query
    WHERE 
        t.fts @@ query
        AND (account_filter IS NULL OR t.account_id = account_filter)
        AND (date_from IS NULL OR t.created_at >= date_from)
        AND (date_to IS NULL OR t.created_at <= date_to)
    ORDER BY 
        ts_rank(t.fts, query) DESC,
        t.created_at DESC
    LIMIT limit_count;
$$;

ALTER FUNCTION "public"."search_tweets"("search_query" "text", "limit_count" integer, "account_filter" "text", "date_from" timestamp without time zone, "date_to" timestamp without time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."search_tweets"("search_query" "text", "from_user" "text" DEFAULT NULL::"text", "to_user" "text" DEFAULT NULL::"text", "since_date" "date" DEFAULT NULL::"date", "until_date" "date" DEFAULT NULL::"date", "limit_" integer DEFAULT 50, "offset_" integer DEFAULT 0) RETURNS TABLE("tweet_id" "text", "account_id" "text", "created_at" timestamp with time zone, "full_text" "text", "retweet_count" integer, "favorite_count" integer, "reply_to_tweet_id" "text", "avatar_media_url" "text", "archive_upload_id" bigint, "username" "text", "account_display_name" "text", "media" "jsonb")
    LANGUAGE "plpgsql" SECURITY INVOKER
    SET "statement_timeout" TO '5min'
    SET "search_path" TO ''
    AS $$
DECLARE
    from_account_id TEXT;
    to_account_id TEXT;
    current_user_account_id TEXT;
BEGIN
    BEGIN
        current_user_account_id := (SELECT (auth.jwt() -> 'app_metadata'::text) ->> 'account_id'::text);
    EXCEPTION
        WHEN OTHERS THEN
            current_user_account_id := NULL;
    END;

    IF from_user IS NOT NULL THEN
        SELECT a.account_id INTO from_account_id
        FROM public.all_account AS a
        WHERE LOWER(a.username) = LOWER(from_user);

        IF from_account_id IS NULL THEN
            RETURN;
        END IF;
    END IF;

    IF to_user IS NOT NULL THEN
        SELECT a.account_id INTO to_account_id
        FROM public.all_account AS a
        WHERE LOWER(a.username) = LOWER(to_user);

        IF to_account_id IS NULL THEN
            RETURN;
        END IF;
    END IF;

    RETURN QUERY
    WITH matching_tweets AS (
        SELECT t.tweet_id
        FROM public.tweets t
        LEFT JOIN public.archive_upload au ON t.archive_upload_id = au.id
        WHERE (search_query = '' OR search_query IS NULL OR t.fts @@ to_tsquery('english', search_query))
          AND t.full_text NOT LIKE 'RT @%'
          AND (from_account_id IS NULL OR t.account_id = from_account_id)
          AND (to_account_id IS NULL OR t.reply_to_user_id = to_account_id)
          AND (since_date IS NULL OR t.created_at >= since_date)
          AND (until_date IS NULL OR t.created_at <= until_date)
          AND (au.id IS NULL OR au.keep_private IS FALSE OR t.account_id = current_user_account_id OR current_user_account_id IS NULL)
        ORDER BY t.created_at DESC
        OFFSET offset_
        LIMIT limit_
    )
    SELECT
        t.tweet_id,
        t.account_id,
        t.created_at,
        t.full_text,
        t.retweet_count,
        t.favorite_count,
        t.reply_to_tweet_id,
        p.avatar_media_url,
        p.archive_upload_id AS profile_archive_upload_id,
        a.username,
        a.account_display_name,
        (
            SELECT jsonb_agg(jsonb_build_object(
                'media_url', tm.media_url,
                'media_type', tm.media_type,
                'width', tm.width,
                'height', tm.height
            ) ORDER BY tm.media_id)
            FROM public.tweet_media tm
            WHERE tm.tweet_id = t.tweet_id
        ) AS media
    FROM matching_tweets mt
    JOIN public.tweets t ON mt.tweet_id = t.tweet_id
    JOIN public.all_account a ON t.account_id = a.account_id
    LEFT JOIN LATERAL (
        SELECT prof.avatar_media_url, prof.archive_upload_id
        FROM public.all_profile AS prof
        WHERE prof.account_id = t.account_id
        ORDER BY prof.archive_upload_id DESC NULLS LAST, prof.updated_at DESC
        LIMIT 1
    ) p ON true
    ORDER BY t.created_at DESC;
END;
$$;

ALTER FUNCTION "public"."search_tweets"("search_query" "text", "from_user" "text", "to_user" "text", "since_date" "date", "until_date" "date", "limit_" integer, "offset_" integer) OWNER TO "postgres";


-- Exact phrase search using ILIKE (bypasses PostgREST 8s timeout with 5min limit).
-- PostgreSQL FTS drops English stop words, so ILIKE is the only reliable way to
-- find exact substrings in full_text for phrases like "you can just do things".
-- The pg_trgm GIN index on full_text makes the ILIKE fast.
CREATE OR REPLACE FUNCTION "public"."search_tweets_exact_phrase"("exact_phrase" "text", "from_user" "text" DEFAULT NULL::"text", "to_user" "text" DEFAULT NULL::"text", "since_date" "date" DEFAULT NULL::"date", "until_date" "date" DEFAULT NULL::"date", "limit_" integer DEFAULT 50, "offset_" integer DEFAULT 0) RETURNS TABLE("tweet_id" "text", "account_id" "text", "created_at" timestamp with time zone, "full_text" "text", "retweet_count" integer, "favorite_count" integer, "reply_to_tweet_id" "text", "avatar_media_url" "text", "archive_upload_id" bigint, "username" "text", "account_display_name" "text", "media" "jsonb")
    LANGUAGE "plpgsql" SECURITY INVOKER
    SET "statement_timeout" TO '5min'
    SET "search_path" TO ''
    AS $$
DECLARE
    from_account_id TEXT;
    to_account_id TEXT;
    current_user_account_id TEXT;
BEGIN
    BEGIN
        current_user_account_id := (SELECT (auth.jwt() -> 'app_metadata'::text) ->> 'account_id'::text);
    EXCEPTION
        WHEN OTHERS THEN
            current_user_account_id := NULL;
    END;

    IF from_user IS NOT NULL THEN
        SELECT a.account_id INTO from_account_id
        FROM public.all_account AS a
        WHERE LOWER(a.username) = LOWER(from_user);

        IF from_account_id IS NULL THEN
            RETURN;
        END IF;
    END IF;

    IF to_user IS NOT NULL THEN
        SELECT a.account_id INTO to_account_id
        FROM public.all_account AS a
        WHERE LOWER(a.username) = LOWER(to_user);

        IF to_account_id IS NULL THEN
            RETURN;
        END IF;
    END IF;

    RETURN QUERY
    WITH matching_tweets AS (
        SELECT t.tweet_id
        FROM public.tweets t
        LEFT JOIN public.archive_upload au ON t.archive_upload_id = au.id
        WHERE to_tsvector('simple'::regconfig, t.full_text) @@ phraseto_tsquery('simple'::regconfig, exact_phrase)
          AND t.full_text NOT LIKE 'RT @%'
          AND (from_account_id IS NULL OR t.account_id = from_account_id)
          AND (to_account_id IS NULL OR t.reply_to_user_id = to_account_id)
          AND (since_date IS NULL OR t.created_at >= since_date)
          AND (until_date IS NULL OR t.created_at <= until_date)
          AND (au.id IS NULL OR au.keep_private IS FALSE OR t.account_id = current_user_account_id OR current_user_account_id IS NULL)
        ORDER BY t.created_at DESC
        OFFSET offset_
        LIMIT limit_
    )
    SELECT
        t.tweet_id,
        t.account_id,
        t.created_at,
        t.full_text,
        t.retweet_count,
        t.favorite_count,
        t.reply_to_tweet_id,
        p.avatar_media_url,
        p.archive_upload_id AS profile_archive_upload_id,
        a.username,
        a.account_display_name,
        (
            SELECT jsonb_agg(jsonb_build_object(
                'media_url', tm.media_url,
                'media_type', tm.media_type,
                'width', tm.width,
                'height', tm.height
            ) ORDER BY tm.media_id)
            FROM public.tweet_media tm
            WHERE tm.tweet_id = t.tweet_id
        ) AS media
    FROM matching_tweets mt
    JOIN public.tweets t ON mt.tweet_id = t.tweet_id
    JOIN public.all_account a ON t.account_id = a.account_id
    LEFT JOIN LATERAL (
        SELECT prof.avatar_media_url, prof.archive_upload_id
        FROM public.all_profile AS prof
        WHERE prof.account_id = t.account_id
        ORDER BY prof.archive_upload_id DESC NULLS LAST, prof.updated_at DESC
        LIMIT 1
    ) p ON true
    ORDER BY t.created_at DESC;
END;
$$;

ALTER FUNCTION "public"."search_tweets_exact_phrase"("exact_phrase" "text", "from_user" "text", "to_user" "text", "since_date" "date", "until_date" "date", "limit_" integer, "offset_" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_latest_tweets"("count" integer, "p_account_id" "text" DEFAULT NULL::"text") RETURNS TABLE("tweet_id" "text", "account_id" "text", "created_at" timestamp with time zone, "full_text" "text", "retweet_count" integer, "favorite_count" integer, "reply_to_tweet_id" "text", "avatar_media_url" "text", "username" "text", "account_display_name" "text")
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RETURN QUERY
    SELECT 
        t.tweet_id,
        t.account_id,
        t.created_at,
        t.full_text,
        t.retweet_count,
        t.favorite_count,
        t.reply_to_tweet_id,
        p.avatar_media_url,
        a.username,
        a.account_display_name
    FROM 
        public.tweets t
    INNER JOIN 
        public.account a ON t.account_id = a.account_id
    INNER JOIN 
        (SELECT DISTINCT ON (p.account_id)
            p.account_id,
            p.avatar_media_url
         FROM public.profile p
         ORDER BY p.account_id, p.archive_upload_id DESC
        ) p ON a.account_id = p.account_id
    WHERE 
        t.reply_to_tweet_id IS NULL
        AND (p_account_id IS NULL OR t.account_id = p_account_id)
    ORDER BY 
        t.created_at DESC
    LIMIT COUNT;
END;
$$;

ALTER FUNCTION "public"."get_latest_tweets"("count" integer, "p_account_id" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_main_thread"("p_conversation_id" "text") RETURNS TABLE("tweet_id" "text", "conversation_id" "text", "reply_to_tweet_id" "text", "account_id" "text", "depth" integer, "max_depth" integer, "favorite_count" integer, "retweet_count" integer)
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    RETURN QUERY
    WITH RECURSIVE main_thread AS (
        SELECT tweets.tweet_id, c.conversation_id, tweets.reply_to_tweet_id,
               tweets.account_id,
               0 AS depth, tweets.favorite_count, tweets.retweet_count
        FROM tweets 
        LEFT JOIN conversations c ON tweets.tweet_id = c.tweet_id
        WHERE c.conversation_id = p_conversation_id
          AND tweets.reply_to_tweet_id IS NULL
       
        UNION ALL
       
        SELECT t.tweet_id, c.conversation_id, t.reply_to_tweet_id, t.account_id,
               mt.depth + 1, t.favorite_count, t.retweet_count
        FROM tweets t
        LEFT JOIN conversations c ON t.tweet_id = c.tweet_id
        JOIN main_thread mt ON t.reply_to_tweet_id = mt.tweet_id
        WHERE t.account_id = mt.account_id
          AND c.conversation_id = p_conversation_id
    ),
    thread_summary AS (
        SELECT main_thread.conversation_id,
               main_thread.account_id,
               MAX(main_thread.depth) AS max_depth
        FROM main_thread
        GROUP BY main_thread.conversation_id, main_thread.account_id
    )
    SELECT mt.tweet_id, mt.conversation_id, mt.reply_to_tweet_id, mt.account_id, 
           mt.depth, ts.max_depth, mt.favorite_count, mt.retweet_count
    FROM main_thread mt
    JOIN thread_summary ts ON mt.conversation_id = ts.conversation_id AND mt.account_id = ts.account_id;
END;
$$;

ALTER FUNCTION "public"."get_main_thread"("p_conversation_id" "text") OWNER TO "postgres";


-- =========================
-- Tweet page data (single RPC to replace ~24 HTTP calls)
-- =========================

CREATE OR REPLACE FUNCTION "public"."get_tweet_page_data"("p_tweet_id" "text")
RETURNS "jsonb"
LANGUAGE "plpgsql" STABLE SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_result jsonb;
    v_tweet_row record;
    v_conversation_id text;
    v_conversation_tweet_ids text[];
BEGIN
    SELECT * INTO v_tweet_row
    FROM public.enriched_tweets
    WHERE tweet_id = p_tweet_id;

    IF v_tweet_row IS NULL THEN
        RETURN jsonb_build_object(
            'tweet', NULL,
            'media', '[]'::jsonb,
            'mentioned_users', '[]'::jsonb,
            'conversation_tweets', '[]'::jsonb,
            'conversation_media', '[]'::jsonb,
            'quoted_tweets', '[]'::jsonb,
            'quoting_tweet_count', 0,
            'quoting_tweets', '[]'::jsonb
        );
    END IF;

    v_conversation_id := v_tweet_row.conversation_id;

    SELECT array_agg(sub.tweet_id) INTO v_conversation_tweet_ids
    FROM (
        SELECT et.tweet_id
        FROM public.enriched_tweets et
        WHERE (
            (v_conversation_id IS NOT NULL AND et.conversation_id = v_conversation_id)
            OR
            (v_conversation_id IS NULL AND (
                et.tweet_id = p_tweet_id
                OR et.reply_to_tweet_id = p_tweet_id
            ))
        )
        ORDER BY et.created_at ASC
        LIMIT 500
    ) sub;

    SELECT jsonb_build_object(
        'tweet', to_jsonb(v_tweet_row),
        'media', COALESCE((
            SELECT jsonb_agg(to_jsonb(tm))
            FROM public.tweet_media tm
            WHERE tm.tweet_id = p_tweet_id
        ), '[]'::jsonb),
        'mentioned_users', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'tweet_id', um.tweet_id,
                'user_id', mu.user_id,
                'name', mu.name,
                'screen_name', mu.screen_name,
                'account_id', aa.account_id,
                'account_username', aa.username,
                'account_display_name', aa.account_display_name,
                'avatar_media_url', ap.avatar_media_url
            ))
            FROM public.user_mentions um
            JOIN public.mentioned_users mu ON um.mentioned_user_id = mu.user_id
            LEFT JOIN public.all_account aa ON aa.username = mu.screen_name
            LEFT JOIN LATERAL (
                SELECT all_profile.avatar_media_url
                FROM public.all_profile
                WHERE all_profile.account_id = aa.account_id
                ORDER BY all_profile.archive_upload_id DESC
                LIMIT 1
            ) ap ON true
            WHERE um.tweet_id = p_tweet_id
        ), '[]'::jsonb),
        'conversation_tweets', COALESCE((
            SELECT jsonb_agg(to_jsonb(ct) ORDER BY ct.created_at)
            FROM public.enriched_tweets ct
            WHERE ct.tweet_id = ANY(v_conversation_tweet_ids)
        ), '[]'::jsonb),
        'conversation_media', COALESCE((
            SELECT jsonb_agg(to_jsonb(cm))
            FROM public.tweet_media cm
            WHERE cm.tweet_id = ANY(v_conversation_tweet_ids)
        ), '[]'::jsonb),
        'quoted_tweets', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'tweet_id', qt_tweet.tweet_id,
                'source_tweet_id', qt.tweet_id,
                'account_id', qt_tweet.account_id,
                'created_at', qt_tweet.created_at,
                'full_text', qt_tweet.full_text,
                'retweet_count', qt_tweet.retweet_count,
                'favorite_count', qt_tweet.favorite_count,
                'username', qt_tweet.username,
                'account_display_name', qt_tweet.account_display_name,
                'avatar_media_url', qt_tweet.avatar_media_url,
                'media', COALESCE((
                    SELECT jsonb_agg(to_jsonb(qtm))
                    FROM public.tweet_media qtm
                    WHERE qtm.tweet_id = qt_tweet.tweet_id
                ), '[]'::jsonb)
            ))
            FROM public.quote_tweets qt
            JOIN public.enriched_tweets qt_tweet ON qt_tweet.tweet_id = qt.quoted_tweet_id
            WHERE qt.tweet_id = ANY(v_conversation_tweet_ids)
            AND qt.quoted_tweet_id IS NOT NULL
        ), '[]'::jsonb),
        'quoting_tweet_count', (
            SELECT COUNT(DISTINCT incoming_quote.tweet_id)
            FROM public.quote_tweets incoming_quote
            WHERE incoming_quote.quoted_tweet_id = p_tweet_id
        ),
        'quoting_tweets', COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object(
                    'tweet_id', quoting_tweet.tweet_id,
                    'account_id', quoting_tweet.account_id,
                    'created_at', quoting_tweet.created_at,
                    'full_text', quoting_tweet.full_text,
                    'retweet_count', quoting_tweet.retweet_count,
                    'favorite_count', quoting_tweet.favorite_count,
                    'reply_to_tweet_id', quoting_tweet.reply_to_tweet_id,
                    'reply_to_username', quoting_tweet.reply_to_username,
                    'quoted_tweet_id', p_tweet_id,
                    'username', quoting_tweet.username,
                    'account_display_name', quoting_tweet.account_display_name,
                    'avatar_media_url', quoting_tweet.avatar_media_url,
                    'media', COALESCE((
                        SELECT jsonb_agg(to_jsonb(qtm))
                        FROM public.tweet_media qtm
                        WHERE qtm.tweet_id = quoting_tweet.tweet_id
                    ), '[]'::jsonb)
                )
                ORDER BY quoting_tweet.favorite_count DESC NULLS LAST,
                         quoting_tweet.created_at DESC
            )
            FROM (
                SELECT
                    t.tweet_id,
                    t.account_id,
                    t.created_at,
                    t.full_text,
                    t.retweet_count,
                    t.favorite_count,
                    t.reply_to_tweet_id,
                    t.reply_to_username,
                    a.username,
                    a.account_display_name,
                    profile.avatar_media_url
                FROM public.quote_tweets incoming_quote
                JOIN public.tweets t ON t.tweet_id = incoming_quote.tweet_id
                JOIN public.all_account a ON a.account_id = t.account_id
                LEFT JOIN LATERAL (
                    SELECT ap.avatar_media_url
                    FROM public.all_profile ap
                    WHERE ap.account_id = t.account_id
                    ORDER BY ap.archive_upload_id DESC
                    LIMIT 1
                ) profile ON true
                WHERE incoming_quote.quoted_tweet_id = p_tweet_id
                ORDER BY t.favorite_count DESC NULLS LAST, t.created_at DESC
                LIMIT 12
            ) quoting_tweet
        ), '[]'::jsonb)
    ) INTO v_result;

    RETURN v_result;
END;
$$;

ALTER FUNCTION "public"."get_tweet_page_data"("p_tweet_id" "text") OWNER TO "postgres";
GRANT EXECUTE ON FUNCTION "public"."get_tweet_page_data"("p_tweet_id" "text") TO "anon", "authenticated";


-- log_archive_upload_event(): write an 'archive_upload' row to public.user_action_log
-- whenever archive_upload transitions into the 'completed' phase. SECURITY DEFINER
-- so it bypasses RLS on user_action_log regardless of who marked the upload complete.
CREATE OR REPLACE FUNCTION public.log_archive_upload_event() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.upload_phase = 'completed'
     AND (TG_OP = 'INSERT' OR OLD.upload_phase IS DISTINCT FROM 'completed')
  THEN
    INSERT INTO public.user_action_log (account_id, action_type, metadata)
    VALUES (
      NEW.account_id,
      'archive_upload',
      jsonb_build_object(
        'archive_upload_id', NEW.id,
        'archive_at',        NEW.archive_at
      )
    );
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.log_archive_upload_event() OWNER TO postgres;


-- admin_list_blocked_scraping_users / admin_set_scrape_block: wrap
-- tes.blocked_scraping_users so the admin dashboard can read/write the
-- scrape blocklist without depending on PostgREST exposing the `tes` schema.
CREATE OR REPLACE FUNCTION "public"."admin_list_blocked_scraping_users"(
  "p_account_ids" text[]
) RETURNS text[]
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    array_agg(DISTINCT blocked.account_id),
    ARRAY[]::text[]
  )
  FROM tes.blocked_scraping_users AS blocked
  WHERE p_account_ids IS NULL
     OR blocked.account_id = ANY(p_account_ids);
$$;
ALTER FUNCTION "public"."admin_list_blocked_scraping_users"(text[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION "public"."admin_list_blocked_scraping_users"(text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION "public"."admin_list_blocked_scraping_users"(text[])
  TO service_role;

CREATE OR REPLACE FUNCTION "public"."admin_set_scrape_block"(
  "p_account_id" text,
  "p_blocked" boolean
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_account_id IS NULL OR p_account_id = '' THEN
    RAISE EXCEPTION 'p_account_id is required';
  END IF;

  IF p_blocked THEN
    INSERT INTO tes.blocked_scraping_users (account_id, block_source)
    VALUES (p_account_id, 'admin')
    ON CONFLICT (account_id, block_source) DO NOTHING;
  ELSE
    DELETE FROM tes.blocked_scraping_users
    WHERE account_id = p_account_id
      AND block_source = 'admin';
  END IF;
END;
$$;
ALTER FUNCTION "public"."admin_set_scrape_block"(text, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION "public"."admin_set_scrape_block"(text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION "public"."admin_set_scrape_block"(text, boolean)
  TO service_role;

-- admin_enqueue_delete_with_export: Vercel-side entry point for queuing
-- an admin delete-with-export job. Inserts into private.admin_jobs
-- (which is NOT exposed via PostgREST), so the Hetzner
-- admin-delete-worker can claim and process it. Returns the job key.
--
-- service_role-only EXECUTE; anon/authenticated can never reach this.
CREATE OR REPLACE FUNCTION public.admin_enqueue_delete_with_export(
  p_account_id          text,
  p_username            text,
  p_reason              text DEFAULT NULL,
  p_requested_by_user_id uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key uuid;
BEGIN
  -- Input validation — the worker filters on (job_name, account_id,
  -- username) for forensics, so we hard-require both.
  IF p_account_id IS NULL OR p_account_id = '' THEN
    RAISE EXCEPTION 'p_account_id is required';
  END IF;
  IF p_username IS NULL OR p_username = '' THEN
    RAISE EXCEPTION 'p_username is required';
  END IF;

  INSERT INTO private.admin_jobs (job_name, status, args)
  VALUES (
    'admin_delete_with_export',
    'QUEUED',
    jsonb_build_object(
      'account_id',          p_account_id,
      'username',            p_username,
      'reason',              COALESCE(p_reason, 'Admin manual opt-out'),
      'requested_by_user_id', p_requested_by_user_id,
      -- Wire-format match for what the worker reads — ExportArgs.enqueuedAt
      -- becomes the timestamp prefix on the export folder.
      'enqueued_at',         to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    )
  )
  RETURNING key INTO v_key;

  RETURN v_key;
END;
$$;
ALTER FUNCTION public.admin_enqueue_delete_with_export(text, text, text, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_enqueue_delete_with_export(text, text, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_enqueue_delete_with_export(text, text, text, uuid)
  TO service_role;
COMMENT ON FUNCTION public.admin_enqueue_delete_with_export(text, text, text, uuid) IS
  'Vercel-side entry point for queuing an admin delete-with-export job. '
  'Inserts a row into private.admin_jobs (which is not PostgREST-exposed), '
  'so the Hetzner admin-delete-worker can claim it. Returns the job key.';

-- admin_list_recent_delete_jobs: service-role-only read bridge for the
-- dashboard. private.admin_jobs remains outside PostgREST's exposed schemas.
CREATE OR REPLACE FUNCTION public.admin_list_recent_delete_jobs(
  p_limit integer DEFAULT 20
) RETURNS TABLE (
  job_key uuid,
  status text,
  account_id text,
  username text,
  reason text,
  created_at timestamptz,
  updated_at timestamptz,
  error text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    j.key AS job_key,
    j.status,
    j.args->>'account_id' AS account_id,
    j.args->>'username' AS username,
    j.args->>'reason' AS reason,
    j.created_at,
    j.updated_at,
    j.args->>'error' AS error
  FROM private.admin_jobs AS j
  WHERE j.job_name = 'admin_delete_with_export'
  ORDER BY j.updated_at DESC, j.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
$$;
ALTER FUNCTION public.admin_list_recent_delete_jobs(integer) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.admin_list_recent_delete_jobs(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_recent_delete_jobs(integer)
  TO service_role;
COMMENT ON FUNCTION public.admin_list_recent_delete_jobs(integer) IS
  'Returns recent admin archive-delete jobs for the service-role-gated admin dashboard.';

CREATE OR REPLACE FUNCTION "public"."publish_digest_edition"("p_edition_id" uuid)
RETURNS "public"."digest_editions"
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
declare
  target "public"."digest_editions";
begin
  select *
    into target
    from "public"."digest_editions"
   where id = p_edition_id
   for update;

  if not found then
    raise exception 'Digest edition not found';
  end if;

  if target.status = 'archived' then
    raise exception 'Archived digest editions cannot be published';
  end if;

  update "public"."digest_editions"
     set status = 'archived',
         updated_at = now()
   where digest_date = target.digest_date
     and status = 'published'
     and id <> target.id;

  update "public"."digest_editions"
     set status = 'published',
         published_at = coalesce(published_at, now()),
         updated_at = now()
   where id = target.id
   returning * into target;

  return target;
end;
$$;

REVOKE EXECUTE ON FUNCTION "public"."publish_digest_edition"(uuid)
  FROM PUBLIC, "anon", "authenticated";
GRANT EXECUTE ON FUNCTION "public"."publish_digest_edition"(uuid)
  TO "service_role";

CREATE OR REPLACE FUNCTION "public"."community_archive_monitoring_digest"()
RETURNS TABLE (
  "publication_age_seconds" double precision,
  "expected_date_published" double precision,
  "automated_run_failed" double precision,
  "healthy" double precision
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH expected AS (
    SELECT
      ((CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '6 hours')::date
        AS digest_date,
      (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AS checked_at
  ), latest_published AS (
    SELECT edition.digest_date, edition.published_at
    FROM public.digest_editions AS edition
    WHERE edition.status = 'published'
    ORDER BY edition.digest_date DESC, edition.version DESC
    LIMIT 1
  ), state AS (
    SELECT
      expected.digest_date AS expected_date,
      expected.checked_at,
      latest_published.digest_date AS published_date,
      latest_published.published_at,
      EXISTS (
        SELECT 1
        FROM public.digest_runs AS run
        WHERE run.digest_date = expected.digest_date
          AND run.status = 'failed'
          AND run.created_by IS NULL
          AND run.parent_run_id IS NULL
          AND run.workflow_run_id IS NOT NULL
      ) AS run_failed
    FROM expected
    LEFT JOIN latest_published ON TRUE
  )
  SELECT
    COALESCE(
      EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - state.published_at)),
      1000000000000
    )::double precision AS publication_age_seconds,
    COALESCE(state.published_date = state.expected_date, FALSE)::integer::double precision
      AS expected_date_published,
    state.run_failed::integer::double precision AS automated_run_failed,
    (
      CASE
        WHEN state.published_date = state.expected_date THEN 1
        WHEN state.run_failed THEN 0
        WHEN state.checked_at < state.expected_date::timestamp + INTERVAL '8 hours'
          THEN 1
        ELSE 0
      END
    )::double precision AS healthy
  FROM state;
$$;
ALTER FUNCTION "public"."community_archive_monitoring_digest"() OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."community_archive_monitoring_digest"()
  FROM PUBLIC, "anon", "authenticated", "service_role";
GRANT EXECUTE ON FUNCTION "public"."community_archive_monitoring_digest"()
  TO "readclient";

-- Search alerts health for Grafana: one row of aggregates, no ids, queries,
-- emails or user data. The hourly cron checks the stalest alerts first, so
-- any live alert unchecked for three hours means the cron is not running or
-- is failing. The daily email claims every unsent match, so one left unsent
-- for 36 hours means the email cron is not running. With no alerts the
-- feature is idle and healthy.
CREATE OR REPLACE FUNCTION "public"."community_archive_monitoring_search_alerts"()
RETURNS TABLE (
  "live_alerts" double precision,
  "stalest_check_age_seconds" double precision,
  "alerts_with_errors" double precision,
  "unsent_email_backlog_age_seconds" double precision,
  "healthy" double precision
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH live AS (
    SELECT
      count(*) AS live_alerts,
      count(*) FILTER (WHERE a.last_error IS NOT NULL) AS alerts_with_errors,
      min(a.last_checked_at) AS stalest_checked_at
    FROM public.search_alerts AS a
    WHERE a.deleted_at IS NULL
  ), backlog AS (
    SELECT min(m.created_at) AS oldest_unsent_at
    FROM public.search_alert_matches AS m
    JOIN public.search_alerts AS a ON a.id = m.alert_id
    WHERE m.email_send_id IS NULL
      AND m.created_at > current_timestamp - interval '7 days'
      AND a.deleted_at IS NULL
      AND a.email_enabled
  ), ages AS (
    SELECT
      live.live_alerts,
      live.alerts_with_errors,
      greatest(
        coalesce(extract(epoch FROM (current_timestamp - live.stalest_checked_at)), 0),
        0
      ) AS stalest_check_age_seconds,
      greatest(
        coalesce(extract(epoch FROM (current_timestamp - backlog.oldest_unsent_at)), 0),
        0
      ) AS unsent_email_backlog_age_seconds
    FROM live, backlog
  )
  SELECT
    ages.live_alerts::double precision AS live_alerts,
    ages.stalest_check_age_seconds::double precision AS stalest_check_age_seconds,
    ages.alerts_with_errors::double precision AS alerts_with_errors,
    ages.unsent_email_backlog_age_seconds::double precision
      AS unsent_email_backlog_age_seconds,
    (
      ages.stalest_check_age_seconds <= 10800
      AND ages.unsent_email_backlog_age_seconds <= 129600
    )::integer::double precision AS healthy
  FROM ages;
$$;
ALTER FUNCTION "public"."community_archive_monitoring_search_alerts"() OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."community_archive_monitoring_search_alerts"()
  FROM PUBLIC, "anon", "authenticated", "service_role";
GRANT EXECUTE ON FUNCTION "public"."community_archive_monitoring_search_alerts"()
  TO "readclient";

CREATE OR REPLACE FUNCTION "public"."search_user_suggestions"(
  "search_text" text,
  "result_limit" integer DEFAULT 30
)
RETURNS TABLE (
  "account_id" text,
  "username" text,
  "account_display_name" text,
  "num_followers" integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH input AS (
    SELECT lower(trim(leading '@' FROM trim(search_text))) AS term
  )
  SELECT
    account.account_id,
    account.username,
    account.account_display_name,
    account.num_followers
  FROM public.all_account AS account
  CROSS JOIN input
  WHERE length(input.term) BETWEEN 2 AND 50
    AND account.is_tombstone IS NOT TRUE
    AND (
      (length(input.term) = 2 AND lower(account.username) = input.term)
      OR (
        length(input.term) >= 3
        AND (
          account.username ILIKE '%' || input.term || '%'
          OR account.account_display_name ILIKE '%' || input.term || '%'
          OR account.username OPERATOR(public.%) input.term
          OR account.account_display_name OPERATOR(public.%) input.term
        )
      )
    )
  ORDER BY
    CASE
      WHEN lower(account.username) = input.term THEN 0
      WHEN lower(account.username) LIKE input.term || '%' THEN 1
      WHEN lower(account.account_display_name) = input.term THEN 2
      WHEN lower(account.account_display_name) LIKE input.term || '%' THEN 3
      WHEN lower(account.username) LIKE '%' || input.term || '%' THEN 4
      WHEN lower(account.account_display_name) LIKE '%' || input.term || '%' THEN 5
      ELSE 6
    END,
    greatest(
      public.similarity(lower(account.username), input.term),
      public.similarity(lower(account.account_display_name), input.term)
    ) DESC,
    account.num_followers DESC NULLS LAST,
    lower(account.username),
    account.account_id
  LIMIT least(greatest(coalesce(result_limit, 30), 1), 60);
$$;
ALTER FUNCTION "public"."search_user_suggestions"(text, integer)
  OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."search_user_suggestions"(text, integer)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "public"."search_user_suggestions"(text, integer)
  TO "anon", "authenticated", "readclient", "service_role";

-- Resolve one profile identifier against public.user_directory, skipping the
-- view when neither all_account nor an opted-in optin row has a candidate.
-- SECURITY INVOKER keeps the caller's RLS on the prefilter and the view.
CREATE OR REPLACE FUNCTION public.resolve_directory_identity(identifier text)
RETURNS TABLE (account_id text, username text)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  -- All-digit identifiers are account IDs; anything else is a handle. A
  -- numeric handle never matches a username, mirroring the application.
  IF identifier ~ '^[0-9]+$' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.all_account a WHERE a.account_id = identifier
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.optin o
      WHERE o.opted_in = true
        AND o.twitter_user_id = identifier
    ) THEN
      RETURN;
    END IF;

    RETURN QUERY
    SELECT d.account_id, d.username
    FROM public.user_directory d
    WHERE d.account_id = identifier
    LIMIT 1;
  ELSE
    IF NOT EXISTS (
      SELECT 1
      FROM public.all_account a
      WHERE lower(a.username) = lower(identifier)
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.optin o
      WHERE o.opted_in = true
        AND lower(o.username) = lower(identifier)
    ) THEN
      RETURN;
    END IF;

    RETURN QUERY
    SELECT d.account_id, d.username
    FROM public.user_directory d
    WHERE lower(d.username) = lower(identifier)
    LIMIT 1;
  END IF;
END;
$$;

ALTER FUNCTION public.resolve_directory_identity(text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.resolve_directory_identity(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_directory_identity(text)
  TO anon, authenticated, service_role;

-- Resolve current directory members for a bounded list of handles. Same
-- membership, account, and avatar semantics as public.user_directory, but every
-- lookup is index-driven instead of rebuilding the full opted-in branch. Reads
-- stay live: membership and opt-out decisions are never cached.
-- SECURITY INVOKER keeps the caller's RLS, exactly as with the view.
CREATE OR REPLACE FUNCTION public.directory_members_by_username(
  p_usernames text[]
)
RETURNS TABLE (
  account_id text,
  username text,
  has_archive boolean,
  avatar_media_url text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH names AS (
    SELECT DISTINCT lower(name) AS name
    FROM unnest(p_usernames[1:1000]) AS name
  ),
  archived AS (
    SELECT a.account_id, a.username
    FROM public.all_account a
    WHERE EXISTS (
        SELECT 1 FROM public.archive_upload u
        WHERE u.account_id = a.account_id AND u.upload_phase = 'completed'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.optin blocked
        WHERE blocked.explicit_optout IS TRUE
          AND blocked.twitter_user_id = a.account_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.optin blocked
        WHERE blocked.explicit_optout IS TRUE
          AND lower(blocked.username) = lower(a.username)
      )
  ),
  matched_optins AS (
    SELECT o.id, o.twitter_user_id
    FROM names
    JOIN public.optin o ON o.opted_in = true AND lower(o.username) = names.name
  ),
  opted_in AS (
    SELECT DISTINCT ON (COALESCE(c.account_id, 'username:' || lower(c.username)))
      c.account_id, c.username
    FROM (
      SELECT
        COALESCE(a.account_id, o.twitter_user_id) AS account_id,
        o.username,
        o.id,
        COALESCE(o.opted_in_at, o.created_at, o.updated_at) AS joined_at
      FROM public.optin o
      LEFT JOIN public.all_account a
        ON o.twitter_user_id IS NOT NULL AND a.account_id = o.twitter_user_id
      WHERE o.opted_in = true
        AND o.explicit_optout IS NOT TRUE
        AND (
          o.id IN (SELECT id FROM matched_optins)
          OR o.twitter_user_id IN (SELECT twitter_user_id FROM matched_optins)
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.optin blocked
          WHERE blocked.explicit_optout IS TRUE
            AND o.twitter_user_id IS NOT NULL
            AND blocked.twitter_user_id = o.twitter_user_id
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.optin blocked
          WHERE blocked.explicit_optout IS TRUE
            AND lower(blocked.username) = lower(o.username)
        )
        AND NOT EXISTS (
          SELECT 1 FROM archived m
          WHERE (o.twitter_user_id IS NOT NULL AND m.account_id = o.twitter_user_id)
            OR lower(m.username) = lower(o.username)
        )
    ) c
    ORDER BY
      COALESCE(c.account_id, 'username:' || lower(c.username)),
      c.joined_at ASC NULLS LAST,
      'optin:' || c.id::text
  )
  SELECT m.account_id, m.username, true AS has_archive, p.avatar_media_url
  FROM names
  JOIN archived m ON lower(m.username) = names.name
  LEFT JOIN public.all_profile p ON p.account_id = m.account_id
  UNION ALL
  SELECT o.account_id, o.username, false AS has_archive, p.avatar_media_url
  FROM opted_in o
  LEFT JOIN public.all_profile p ON p.account_id = o.account_id
  WHERE lower(o.username) IN (SELECT name FROM names);
$$;

ALTER FUNCTION public.directory_members_by_username(text[]) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.directory_members_by_username(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.directory_members_by_username(text[])
  TO anon, authenticated, service_role;

-- One directory member by stable account ID, without evaluating the whole
-- public.user_directory view.
--
-- A keyed read of the view (WHERE account_id = $1) still rebuilds its complete
-- opted-in branch, about 31,000 buffers and 1 to 9 seconds per profile request.
-- This function applies the same membership rules to one account only, so every
-- step is an index probe. It returns the view's columns and at most one row.
--
-- It is SECURITY DEFINER on purpose. The view is SECURITY INVOKER, and RLS on
-- public.optin shows the anon role only rows with opted_in = true, so under the
-- website's anon key the view cannot see an explicit opt-out row at all. Here
-- the opt-out checks always see every public.optin row, whichever role calls.
-- Because the definer bypasses RLS, the one public-visibility rule the view
-- inherits from RLS is written out: a tombstoned all_account row is treated as
-- absent ("Data is publicly visible": is_tombstone IS NOT TRUE). The result is
-- therefore the view as anon sees it, minus anything an explicit opt-out
-- excludes. It exposes only fields the directory already publishes.
--
-- Reads stay live: membership and opt-out decisions are never cached.
CREATE OR REPLACE FUNCTION public.directory_member_by_account_id(
  p_account_id text
)
RETURNS TABLE (
  account_id text,
  username text,
  account_display_name text,
  created_at timestamptz,
  num_tweets integer,
  num_followers integer,
  num_following integer,
  num_likes integer,
  bio text,
  website text,
  location text,
  avatar_media_url text,
  archive_at timestamptz,
  archive_uploaded_at timestamptz,
  directory_id text,
  has_archive boolean,
  is_opted_in boolean,
  opted_in_at timestamptz,
  joined_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH acct AS MATERIALIZED (
    SELECT a.*
    FROM public.all_account a
    WHERE a.account_id = p_account_id
      AND a.is_tombstone IS NOT TRUE
  ),
  archived AS MATERIALIZED (
    SELECT
      a.account_id,
      a.username,
      a.account_display_name,
      a.created_at,
      a.num_tweets,
      a.num_followers,
      a.num_following,
      a.num_likes,
      p.bio,
      p.website,
      p.location,
      p.avatar_media_url,
      au.archive_at,
      au.created_at AS archive_uploaded_at,
      'archive:' || a.account_id AS directory_id,
      true AS has_archive,
      oi.is_opted_in IS TRUE AS is_opted_in,
      oi.opted_in_at,
      LEAST(
        au.first_archive_uploaded_at,
        COALESCE(oi.opted_in_at, oi.created_at, au.first_archive_uploaded_at)
      ) AS joined_at
    FROM acct a
    JOIN LATERAL (
      SELECT
        candidate.archive_at,
        candidate.created_at,
        min(candidate.created_at) OVER () AS first_archive_uploaded_at
      FROM public.archive_upload candidate
      WHERE candidate.account_id = a.account_id
        AND candidate.upload_phase = 'completed'
      ORDER BY candidate.id DESC
      LIMIT 1
    ) au ON true
    -- all_profile has one row per account (primary key), as public.profile does
    -- for an account with an upload.
    LEFT JOIN public.all_profile p ON p.account_id = a.account_id
    LEFT JOIN LATERAL (
      SELECT
        bool_or(true) AS is_opted_in,
        min(COALESCE(o.opted_in_at, o.created_at, o.updated_at)) AS opted_in_at,
        min(o.created_at) AS created_at
      FROM public.optin o
      WHERE o.opted_in = true
        AND (
          o.twitter_user_id = a.account_id
          OR lower(o.username) = lower(a.username)
        )
    ) oi ON true
    WHERE NOT EXISTS (
        SELECT 1 FROM public.optin blocked
        WHERE blocked.explicit_optout IS TRUE
          AND blocked.twitter_user_id = a.account_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.optin blocked
        WHERE blocked.explicit_optout IS TRUE
          AND lower(blocked.username) = lower(a.username)
      )
  ),
  opted_in AS (
    SELECT
      COALESCE(a.account_id, o.twitter_user_id) AS account_id,
      o.username,
      COALESCE(NULLIF(a.account_display_name, ''), o.username)
        AS account_display_name,
      a.created_at,
      a.num_tweets,
      a.num_followers,
      a.num_following,
      a.num_likes,
      p.bio,
      p.website,
      p.location,
      p.avatar_media_url,
      NULL::timestamptz AS archive_at,
      NULL::timestamptz AS archive_uploaded_at,
      'optin:' || o.id::text AS directory_id,
      false AS has_archive,
      true AS is_opted_in,
      o.opted_in_at,
      COALESCE(o.opted_in_at, o.created_at, o.updated_at) AS joined_at
    FROM public.optin o
    LEFT JOIN acct a ON true
    LEFT JOIN public.all_profile p ON p.account_id = a.account_id
    WHERE o.twitter_user_id = p_account_id
      AND o.opted_in = true
      AND o.explicit_optout IS NOT TRUE
      AND NOT EXISTS (
        SELECT 1 FROM public.optin blocked
        WHERE blocked.explicit_optout IS TRUE
          AND blocked.twitter_user_id = o.twitter_user_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.optin blocked
        WHERE blocked.explicit_optout IS TRUE
          AND lower(blocked.username) = lower(o.username)
      )
      -- The archive entry wins: by this account ID ...
      AND NOT EXISTS (SELECT 1 FROM archived)
      -- ... or by an archived member that holds the opt-in handle.
      AND NOT EXISTS (
        SELECT 1
        FROM public.all_account m
        WHERE lower(m.username) = lower(o.username)
          AND m.is_tombstone IS NOT TRUE
          AND EXISTS (
            SELECT 1 FROM public.archive_upload u
            WHERE u.account_id = m.account_id
              AND u.upload_phase = 'completed'
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.optin blocked
            WHERE blocked.explicit_optout IS TRUE
              AND blocked.twitter_user_id = m.account_id
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.optin blocked
            WHERE blocked.explicit_optout IS TRUE
              AND lower(blocked.username) = lower(m.username)
          )
      )
    -- Same pick as the view's DISTINCT ON for one account.
    ORDER BY joined_at ASC NULLS LAST, directory_id
    LIMIT 1
  )
  SELECT * FROM archived
  UNION ALL
  SELECT * FROM opted_in;
$$;

ALTER FUNCTION public.directory_member_by_account_id(text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.directory_member_by_account_id(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.directory_member_by_account_id(text)
  TO anon, authenticated, service_role;

-- Private, aggregate-only monitoring bridges for the least-privilege
-- archive_metrics_exporter role. The functions intentionally expose no user,
-- account, archive, or free-form metadata labels.

-- Exporter view of the purge backlog. RLS hides the outbox itself, so the
-- restricted monitoring role reads three aggregates through this function.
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

-- Aggregate-only counts of public API consumers and keys for the Grafana
-- exporter role. No key ID, consumer ID, label, or owner leaves the database.
CREATE OR REPLACE FUNCTION private.community_archive_monitoring_public_api_keys()
RETURNS TABLE (
  consumers double precision,
  suspended_consumers double precision,
  consumers_with_active_key double precision,
  active_keys double precision,
  revoked_keys double precision,
  expired_keys double precision,
  active_keys_never_used double precision,
  active_keys_used_24h double precision,
  active_keys_used_7d double precision,
  active_keys_used_30d double precision,
  keys_created_24h double precision,
  keys_created_7d double precision,
  keys_created_30d double precision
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

  -- A key is active when the gateway would accept it: not revoked, not
  -- expired, and owned by an active consumer. last_used_at is approximate
  -- (refreshed on gateway re-verification), which is enough for day windows.
  RETURN QUERY
  WITH keys AS (
    SELECT
      k.consumer_id,
      k.created_at,
      k.last_used_at,
      CASE
        WHEN k.revoked_at IS NOT NULL THEN 'revoked'
        WHEN k.expires_at IS NOT NULL AND k.expires_at <= now() THEN 'expired'
        WHEN c.status <> 'active' THEN 'suspended'
        ELSE 'active'
      END AS state
    FROM private.public_api_keys AS k
    JOIN private.public_api_consumers AS c ON c.id = k.consumer_id
  )
  SELECT
    (SELECT COUNT(*) FROM private.public_api_consumers)::double precision,
    (SELECT COUNT(*) FROM private.public_api_consumers AS c
      WHERE c.status = 'suspended')::double precision,
    COUNT(DISTINCT keys.consumer_id) FILTER (WHERE keys.state = 'active')::double precision,
    COUNT(*) FILTER (WHERE keys.state = 'active')::double precision,
    COUNT(*) FILTER (WHERE keys.state = 'revoked')::double precision,
    COUNT(*) FILTER (WHERE keys.state = 'expired')::double precision,
    COUNT(*) FILTER (
      WHERE keys.state = 'active' AND keys.last_used_at IS NULL
    )::double precision,
    COUNT(*) FILTER (
      WHERE keys.state = 'active' AND keys.last_used_at > now() - interval '24 hours'
    )::double precision,
    COUNT(*) FILTER (
      WHERE keys.state = 'active' AND keys.last_used_at > now() - interval '7 days'
    )::double precision,
    COUNT(*) FILTER (
      WHERE keys.state = 'active' AND keys.last_used_at > now() - interval '30 days'
    )::double precision,
    COUNT(*) FILTER (WHERE keys.created_at > now() - interval '24 hours')::double precision,
    COUNT(*) FILTER (WHERE keys.created_at > now() - interval '7 days')::double precision,
    COUNT(*) FILTER (WHERE keys.created_at > now() - interval '30 days')::double precision
  FROM keys;
END;
$$;
ALTER FUNCTION private.community_archive_monitoring_public_api_keys() OWNER TO postgres;

CREATE OR REPLACE FUNCTION private.community_archive_monitoring_membership()
RETURNS TABLE (currently_opted_in double precision)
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

  RETURN QUERY
  SELECT COUNT(*)::double precision
  FROM public.user_directory;
END;
$$;
ALTER FUNCTION private.community_archive_monitoring_membership() OWNER TO postgres;

CREATE OR REPLACE FUNCTION private.community_archive_monitoring_activity_day(
  p_days integer DEFAULT 90
)
RETURNS TABLE (
  activity_day text,
  activity text,
  events double precision
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_days integer := LEAST(GREATEST(COALESCE(p_days, 90), 1), 180);
BEGIN
  IF session_user <> 'archive_metrics_exporter' THEN
    RAISE EXCEPTION 'monitoring function is restricted'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH days AS (
    SELECT generate_series(
      date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
        - ((v_days - 1) * INTERVAL '1 day'),
      date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
      INTERVAL '1 day'
    ) AS day_start
  ), daily AS (
    SELECT
      date_trunc('day', created_at AT TIME ZONE 'UTC') AS day_start,
      COUNT(*) FILTER (
        WHERE action_type = 'opt_in'
      )::double precision AS opt_ins,
      COUNT(*) FILTER (
        WHERE action_type LIKE 'opt_out%'
      )::double precision AS opt_outs
    FROM public.user_action_log
    WHERE created_at >= date_trunc('day', CURRENT_TIMESTAMP)
      - ((v_days - 1) * INTERVAL '1 day')
    GROUP BY 1
  )
  SELECT
    to_char(days.day_start, 'YYYY-MM-DD') AS activity_day,
    daily_activity.activity,
    daily_activity.events
  FROM days
  LEFT JOIN daily USING (day_start)
  CROSS JOIN LATERAL (
    VALUES
      ('opt_in'::text, COALESCE(daily.opt_ins, 0)),
      ('opt_out'::text, COALESCE(daily.opt_outs, 0))
  ) AS daily_activity(activity, events)
  ORDER BY days.day_start, daily_activity.activity;
END;
$$;
ALTER FUNCTION private.community_archive_monitoring_activity_day(integer)
  OWNER TO postgres;

REVOKE ALL ON FUNCTION private.community_archive_monitoring_membership()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.community_archive_monitoring_activity_day(integer)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.community_archive_monitoring_graph_purge()
  FROM PUBLIC, anon, authenticated, readclient, service_role;
REVOKE ALL ON FUNCTION private.community_archive_monitoring_public_api_keys()
  FROM PUBLIC, anon, authenticated, readclient, service_role;
REVOKE ALL ON FUNCTION private.community_archive_monitoring_tweet_hold_purge()
  FROM PUBLIC, anon, authenticated, readclient, service_role;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'archive_metrics_exporter'
  ) THEN
    REVOKE SELECT ON public.optin, public.user_action_log
      FROM archive_metrics_exporter;
    GRANT USAGE ON SCHEMA private TO archive_metrics_exporter;
    GRANT EXECUTE
      ON FUNCTION private.community_archive_monitoring_membership()
      TO archive_metrics_exporter;
    GRANT EXECUTE
      ON FUNCTION private.community_archive_monitoring_activity_day(integer)
      TO archive_metrics_exporter;
    GRANT EXECUTE
      ON FUNCTION private.community_archive_monitoring_graph_purge()
      TO archive_metrics_exporter;
    GRANT EXECUTE
      ON FUNCTION private.community_archive_monitoring_public_api_keys()
      TO archive_metrics_exporter;
    GRANT EXECUTE
      ON FUNCTION private.community_archive_monitoring_tweet_hold_purge()
      TO archive_metrics_exporter;
  END IF;
END;
$$;

-- An accepted upload cannot be repointed to different bytes. Deletion remains
-- available through the established policy workflow.
CREATE OR REPLACE FUNCTION private.preserve_archive_storage_reference()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.storage_path IS NOT NULL AND (
    NEW.storage_path IS DISTINCT FROM OLD.storage_path OR
    NEW.storage_sha256 IS DISTINCT FROM OLD.storage_sha256 OR
    NEW.account_id IS DISTINCT FROM OLD.account_id
  ) THEN
    RAISE EXCEPTION 'Archive input reference is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- Trusted callers are the service_role JWT and direct database logins, which
-- have no request JWT and are not PostgREST's authenticator. current_role is
-- not used: inside a SECURITY DEFINER caller it is the function owner.
CREATE OR REPLACE FUNCTION private.enforce_archive_upload_owner()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_role text := auth.jwt()->>'role';
  v_user_name text := auth.jwt()->'app_metadata'->>'user_name';
BEGIN
  IF v_role = 'service_role'
     OR (v_role IS NULL AND session_user <> 'authenticator') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.username IS NOT DISTINCT FROM OLD.username
     AND NEW.storage_path IS NOT DISTINCT FROM OLD.storage_path THEN
    RETURN NEW;
  END IF;

  IF NULLIF(BTRIM(v_user_name), '') IS NULL
     OR lower(NEW.username) IS DISTINCT FROM lower(v_user_name) THEN
    RAISE EXCEPTION 'archive upload username does not match the authenticated account'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.storage_path IS NOT NULL
     AND split_part(NEW.storage_path, '/', 1) IS DISTINCT FROM lower(NEW.username) THEN
    RAISE EXCEPTION 'archive storage path is outside the authenticated account folder'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION private.enforce_archive_upload_owner() OWNER TO postgres;

-- archive_upload phases: browser clients may only create an upload and hand it
-- to the worker (uploading <-> ready_for_commit, either -> failed); trusted
-- callers own committing and completed. A committing row carries the worker's
-- lease, set on entry and cleared on exit. See
-- 20261108163000_archive_upload_commit_lease.sql.
CREATE OR REPLACE FUNCTION private.enforce_archive_upload_transition()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_role text := auth.jwt()->>'role';
  v_trusted boolean := COALESCE(v_role = 'service_role', false)
    OR (v_role IS NULL AND session_user <> 'authenticator');
BEGIN
  IF NOT v_trusted THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.upload_phase IS DISTINCT FROM 'uploading'
         OR NEW.commit_claim_id IS NOT NULL
         OR NEW.commit_heartbeat_at IS NOT NULL
         OR NEW.commit_attempts <> 0 THEN
        RAISE EXCEPTION 'archive upload must start in the uploading phase'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.commit_claim_id IS DISTINCT FROM OLD.commit_claim_id
         OR NEW.commit_heartbeat_at IS DISTINCT FROM OLD.commit_heartbeat_at
         OR NEW.commit_attempts IS DISTINCT FROM OLD.commit_attempts THEN
        RAISE EXCEPTION 'archive upload commit lease is managed by the archive worker'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.upload_phase IS DISTINCT FROM OLD.upload_phase AND NOT (
        (OLD.upload_phase = 'uploading'
          AND NEW.upload_phase IN ('ready_for_commit', 'failed'))
        OR (OLD.upload_phase = 'ready_for_commit'
          AND NEW.upload_phase IN ('uploading', 'failed'))
      ) THEN
        RAISE EXCEPTION 'archive upload cannot move from % to %',
          OLD.upload_phase, NEW.upload_phase
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF NEW.upload_phase = 'committing' THEN
    IF TG_OP = 'INSERT' OR OLD.upload_phase IS DISTINCT FROM 'committing' THEN
      NEW.commit_claim_id := COALESCE(NEW.commit_claim_id, pg_catalog.gen_random_uuid());
      NEW.commit_heartbeat_at := COALESCE(NEW.commit_heartbeat_at, pg_catalog.now());
    END IF;
  ELSE
    NEW.commit_claim_id := NULL;
    NEW.commit_heartbeat_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION private.enforce_archive_upload_transition() OWNER TO postgres;

-- Private dashboard read. No consent or archive data is changed by this function.
CREATE OR REPLACE FUNCTION public.admin_activity_page(
  p_before_at timestamptz DEFAULT NULL,
  p_before_id text DEFAULT NULL,
  p_kind text DEFAULT NULL,
  p_search text DEFAULT '',
  p_limit integer DEFAULT 26
) RETURNS TABLE (
  id text, kind text, occurred_at timestamptz, account_id text, username text,
  status text, detail text, reason text, error text, date_basis text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Admin service access required' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NOT NULL AND p_kind NOT IN ('archive_upload','opt_in','opt_out','archive_delete') THEN
    RAISE EXCEPTION 'Invalid activity type' USING ERRCODE = '22023';
  END IF;
  IF length(COALESCE(p_search, '')) > 64 OR length(COALESCE(p_before_id, '')) > 100 THEN
    RAISE EXCEPTION 'Invalid activity filter' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH events AS (
    SELECT 'upload:' || a.id::text AS id, 'archive_upload'::text AS kind,
      a.created_at AS occurred_at, a.account_id, a.username,
      COALESCE(a.upload_phase::text, 'unknown') AS status,
      'Archive upload #' || a.id::text AS detail,
      NULL::text AS reason, NULL::text AS error, 'received'::text AS date_basis
    FROM public.archive_upload a
    UNION ALL
    SELECT 'optin:' || o.id::text, 'opt_in', COALESCE(o.opted_in_at, o.created_at),
      o.twitter_user_id, o.username, 'Opted in', 'Currently opted in', NULL, NULL,
      CASE WHEN o.opted_in_at IS NOT NULL THEN 'opted in' ELSE 'record created' END
    FROM public.optin o WHERE o.opted_in AND NOT COALESCE(o.explicit_optout, false)
    UNION ALL
    SELECT 'optout:' || o.id::text, 'opt_out', COALESCE(o.opted_out_at, o.updated_at, o.created_at),
      o.twitter_user_id, o.username, 'Opted out', 'Currently explicitly opted out', o.opt_out_reason, NULL,
      CASE WHEN o.opted_out_at IS NOT NULL THEN 'opted out'
        WHEN o.updated_at IS NOT NULL THEN 'record updated' ELSE 'record created' END
    FROM public.optin o WHERE o.explicit_optout
    UNION ALL
    SELECT 'job:' || j.key::text, 'archive_delete', j.created_at,
      j.args->>'account_id', j.args->>'username',
      CASE j.status::text WHEN 'DONE' THEN 'Deleted' WHEN 'FAILED' THEN 'Failed'
        WHEN 'QUEUED' THEN 'Queued' WHEN 'PROCESSING' THEN 'Processing' ELSE 'Unknown' END,
      'Admin archive deletion', j.args->>'reason', j.args->>'error', 'requested'
    FROM private.admin_jobs j WHERE j.job_name = 'admin_delete_with_export'
    UNION ALL
    SELECT 'action:' || l.id::text,
      CASE WHEN l.action_type = 'archive_upload' THEN 'archive_upload'
        WHEN l.action_type = 'opt_in' THEN 'opt_in'
        WHEN l.action_type IN ('opt_out_only','opt_out_streaming') THEN 'opt_out'
        ELSE 'archive_delete' END,
      l.created_at, l.account_id, COALESCE(o.username, a.username), 'Logged',
      CASE l.action_type WHEN 'delete_archive' THEN 'Self-service archive deletion'
        WHEN 'opt_out_and_delete' THEN 'Self-service deletion and opt-out'
        WHEN 'archive_upload' THEN 'Completed archive upload (upload record no longer present)'
        WHEN 'opt_in' THEN 'Self-service opt-in report; current status may differ'
        WHEN 'opt_out_only' THEN 'Self-service opt-out report; current status may differ'
        WHEN 'opt_out_streaming' THEN 'Self-service streaming opt-out report; current status may differ'
        ELSE 'Self-service deletion of all archives' END,
      NULL, NULL, 'logged'
    FROM public.user_action_log l
    LEFT JOIN LATERAL (
      SELECT opt.username FROM public.optin opt WHERE opt.twitter_user_id = l.account_id
      ORDER BY opt.created_at DESC NULLS LAST, opt.id LIMIT 1
    ) o ON true
    LEFT JOIN public.all_account a ON a.account_id = l.account_id
    WHERE l.action_type IN ('delete_archive','delete_all_archives','opt_out_and_delete','opt_in','opt_out_only','opt_out_streaming')
       OR (l.action_type = 'archive_upload' AND NOT EXISTS (
         SELECT 1 FROM public.archive_upload u WHERE u.id::text = l.metadata->>'archive_upload_id'
       ))
  )
  SELECT e.id, e.kind, e.occurred_at, e.account_id, e.username,
    e.status, e.detail, e.reason, e.error, e.date_basis
  FROM events e
  WHERE (p_kind IS NULL OR e.kind = p_kind)
    AND (COALESCE(p_search, '') = ''
      OR strpos(lower(COALESCE(e.username, '')), lower(ltrim(p_search, '@'))) > 0
      OR e.account_id = p_search)
    AND (p_before_id IS NULL OR
      (COALESCE(e.occurred_at, '-infinity'::timestamptz), e.id COLLATE "C") <
      (COALESCE(p_before_at, '-infinity'::timestamptz), p_before_id COLLATE "C"))
  ORDER BY e.occurred_at DESC NULLS LAST, e.id COLLATE "C" DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 26), 1), 51);
END;
$$;
ALTER FUNCTION public.admin_activity_page(timestamptz, text, text, text, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_activity_page(timestamptz, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_activity_page(timestamptz, text, text, text, integer) TO service_role;

-- Private Bulletin opportunities
-- Backend-only read path: always recheck current policy, source content and expiry.
CREATE FUNCTION public.get_bulletin_opportunities(max_results integer DEFAULT 50)
RETURNS TABLE(tweet_id text,account_id text,username text,posted_at timestamptz,
  full_text text,side text,kind text,summary text,evidence text,topics text[],
  respond text,standing boolean,expires_at date,place text,model text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $$
 SELECT t.tweet_id,t.account_id,a.username,t.created_at,t.full_text,
   o.side,o.kind,o.summary,o.evidence,o.topics,o.respond,o.standing,o.expires_at,o.place,o.model
 FROM bulletin.opportunities o JOIN public.tweets t USING (tweet_id)
 JOIN bulletin.allowed_accounts a ON a.account_id=t.account_id
 WHERE NOT t.is_tombstone AND t.reply_to_tweet_id IS NULL
   AND t.full_text NOT LIKE 'RT @%'
   AND NOT EXISTS (SELECT 1 FROM public.retweets r WHERE r.tweet_id=t.tweet_id)
   AND o.content_hash=encode(sha256(convert_to(t.full_text,'UTF8')),'hex')
   AND (o.expires_at IS NULL OR o.expires_at >= (now() AT TIME ZONE 'UTC')::date)
   AND (o.standing OR o.expires_at IS NOT NULL OR t.created_at >= now()-interval '30 days')
 ORDER BY t.created_at DESC,t.tweet_id DESC
 LIMIT greatest(0,least(coalesce(max_results,50),200))
$$;

CREATE OR REPLACE FUNCTION public.get_bulletin_runs(before_id bigint DEFAULT NULL, max_results integer DEFAULT 26)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object(
   'runs', coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY page.id::bigint DESC) FROM (
     SELECT r.id::text AS id,r.started_at,r.finished_at,r.status,r.counts,r.model,r.classifier_version,
       r.prompt_version_id::text AS prompt_version_id,p.body AS prompt_body,
       coalesce(c.actual_usd,0) AS actual_usd,coalesce(c.unpriced_reserved_usd,0) AS unpriced_reserved_usd
     FROM bulletin.runs r LEFT JOIN bulletin.prompt_versions p ON p.id=r.prompt_version_id LEFT JOIN LATERAL (
       SELECT sum(actual_usd) AS actual_usd,
         sum(reserved_usd) FILTER (WHERE actual_usd IS NULL) AS unpriced_reserved_usd
       FROM bulletin.calls WHERE run_id=r.id
     ) c ON true
     WHERE before_id IS NULL OR r.id<before_id
     ORDER BY r.id DESC LIMIT greatest(1,least(coalesce(max_results,26),51))
   ) page),'[]'::jsonb),
   'queue', CASE WHEN (SELECT active FROM bulletin.pipeline_state WHERE id=1)='jev'
     THEN (SELECT jsonb_build_object(
       'pending',count(*) FILTER (WHERE status='pending'),
       'retrying',count(*) FILTER (WHERE status='failed' AND attempts<3),
       'exhausted',count(*) FILTER (WHERE status='failed' AND attempts>=3)) FROM bulletin.jev_items)
     ELSE (SELECT jsonb_build_object(
       'pending',count(*) FILTER (WHERE status='pending'),
       'retrying',count(*) FILTER (WHERE status='failed' AND attempts<3),
       'exhausted',count(*) FILTER (WHERE status='failed' AND attempts>=3)) FROM bulletin.decisions) END,
   'last_success_at',(SELECT last_success_at FROM bulletin.worker_state WHERE id=1)
 )
$$;

CREATE OR REPLACE FUNCTION public.get_bulletin_prompts(before_id bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object(
   'active', (SELECT to_jsonb(p) FROM (SELECT id::text AS id,body,note,created_at,created_by FROM bulletin.prompt_versions ORDER BY id::bigint DESC LIMIT 1) p),
   'versions', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id::bigint DESC) FROM (
     SELECT id::text AS id,body,note,created_at,created_by FROM bulletin.prompt_versions
     WHERE before_id IS NULL OR id<before_id ORDER BY id::bigint DESC LIMIT 21
   ) p),'[]'::jsonb)
 )
$$;

CREATE OR REPLACE FUNCTION public.save_bulletin_prompt(expected_id bigint, prompt_body text, change_note text, actor_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE active_id bigint; active_body text; new_id bigint;
BEGIN
  -- Serialize saves, but never block an already-running worker.
  PERFORM pg_advisory_xact_lock(712606571);
  SELECT id,body INTO active_id,active_body FROM bulletin.prompt_versions ORDER BY id DESC LIMIT 1;
  IF expected_id IS DISTINCT FROM active_id THEN
    RAISE EXCEPTION 'Prompt changed; reload before saving' USING ERRCODE='40001';
  END IF;
  IF actor_id IS NULL THEN RAISE EXCEPTION 'Admin identity required' USING ERRCODE='22023'; END IF;
  IF prompt_body IS NOT DISTINCT FROM active_body THEN
    RAISE EXCEPTION 'Prompt is unchanged' USING ERRCODE='22023';
  END IF;
  INSERT INTO bulletin.prompt_versions(body,note,created_by)
    VALUES(prompt_body,change_note,actor_id) RETURNING id INTO new_id;
  RETURN new_id::text;
END
$$;

CREATE OR REPLACE FUNCTION public.get_bulletin_board_state(max_results integer DEFAULT 2000)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(notice) ORDER BY notice.posted_at DESC,notice.tweet_id DESC),'[]'::jsonb)
 FROM (
   SELECT o.tweet_id,o.content_hash,o.side,o.kind,o.summary,o.evidence,o.topics,o.respond,
     o.standing,o.expires_at,o.place,o.model,o.resolution_state,o.resolution_tweet_id,
     o.resolution_content_hash,d.account_id,d.posted_at,a.username,
     NULL::numeric AS p_opportunity,NULL::numeric AS p_direct,NULL::numeric AS p_joke,
     NULL::numeric AS value_score
   FROM bulletin.opportunities o JOIN bulletin.decisions d USING(tweet_id)
   JOIN bulletin.allowed_accounts a ON a.account_id=d.account_id
   WHERE (SELECT active FROM bulletin.pipeline_state WHERE id=1)='legacy'
   UNION ALL
   SELECT j.tweet_id,j.content_hash,j.side,j.kind,j.summary,j.evidence,j.topics,j.respond,
     j.standing,j.expires_at,j.place,j.model,j.resolution_state,j.resolution_tweet_id,
     j.resolution_content_hash,j.account_id,j.posted_at,a.username,
     j.p_opportunity,j.p_direct,j.p_joke,j.value_score
   FROM bulletin.jev_items j JOIN bulletin.allowed_accounts a ON a.account_id=j.account_id
   WHERE j.status='ready' AND (SELECT active FROM bulletin.pipeline_state WHERE id=1)='jev'
   ORDER BY posted_at DESC,tweet_id DESC
   LIMIT greatest(0,least(coalesce(max_results,2000),2000))
 ) notice
$$;

CREATE OR REPLACE FUNCTION public.get_bulletin_relationships(viewer_username text DEFAULT NULL, viewer_account_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH viewer AS MATERIALIZED (
   SELECT account_id,username FROM bulletin.allowed_accounts
   WHERE (viewer_account_id IS NOT NULL AND account_id=viewer_account_id)
      OR (viewer_account_id IS NULL AND lower(username)=lower(viewer_username)) LIMIT 1
 ), outgoing AS (
   SELECT f.following_account_id AS account_id FROM public.following f JOIN viewer v ON v.account_id=f.account_id
   UNION
   SELECT f.account_id FROM public.followers f JOIN viewer v ON v.account_id=f.follower_account_id
 ), incoming AS (
   SELECT f.follower_account_id AS account_id FROM public.followers f JOIN viewer v ON v.account_id=f.account_id
   UNION
   SELECT f.account_id FROM public.following f JOIN viewer v ON v.account_id=f.following_account_id
 )
 SELECT jsonb_build_object('account_id',v.account_id,'username',v.username,'available',true,
   'following',(SELECT coalesce(jsonb_agg(a.account_id),'[]'::jsonb) FROM outgoing o JOIN bulletin.allowed_accounts a USING(account_id)),
   'followers',(SELECT coalesce(jsonb_agg(a.account_id),'[]'::jsonb) FROM incoming i JOIN bulletin.allowed_accounts a USING(account_id))) FROM viewer v
$$;

CREATE FUNCTION public.request_bulletin_refresh(request_id uuid, selection text, expected_prompt_id bigint, budget_usd numeric, actor_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE start_at timestamptz; end_at timestamptz; active_id bigint;
BEGIN
  -- Share the prompt-save lock so the version shown at submission is pinned.
  PERFORM pg_advisory_xact_lock(712606571);
  IF actor_id IS NULL OR request_id IS NULL OR selection IS NULL OR selection NOT IN ('latest','two_weeks')
    OR budget_usd IS NULL OR NOT (budget_usd > 0 AND budget_usd <= 1) THEN
    RAISE EXCEPTION 'Invalid refresh request' USING ERRCODE='22023';
  END IF;
  -- Retries of the same submission never create another billable job.
  IF EXISTS (SELECT 1 FROM bulletin.refresh_requests r WHERE r.id=request_id AND r.created_by=actor_id) THEN
    RETURN request_id::text;
  END IF;
  SELECT id INTO active_id FROM bulletin.prompt_versions ORDER BY id DESC LIMIT 1;
  IF expected_prompt_id IS DISTINCT FROM active_id OR active_id IS NULL THEN
    RAISE EXCEPTION 'Prompt changed; reload' USING ERRCODE='40001';
  END IF;
  IF EXISTS (SELECT 1 FROM bulletin.refresh_requests WHERE status IN ('queued','running')) THEN
    RAISE EXCEPTION 'A refresh is already active' USING ERRCODE='55000';
  END IF;
  IF selection='latest' THEN
    SELECT (counts->>'window_start')::timestamptz,(counts->>'window_end')::timestamptz
      INTO start_at,end_at FROM bulletin.runs
      WHERE counts->>'source'='clickhouse' AND counts ? 'window_start' AND counts ? 'window_end'
      ORDER BY id DESC LIMIT 1;
    IF start_at IS NULL OR end_at IS NULL THEN
      RAISE EXCEPTION 'No previous scan window' USING ERRCODE='22023';
    END IF;
  ELSE
    end_at := date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
    start_at := end_at-interval '14 days';
  END IF;
  INSERT INTO bulletin.refresh_requests(id,created_by,window_start,window_end,prompt_version_id,budget_usd)
    VALUES(request_id,actor_id,start_at,end_at,active_id,budget_usd);
  RETURN request_id::text;
END
$$;

CREATE FUNCTION public.get_bulletin_refreshes()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(item) ORDER BY item.created_at DESC),'[]'::jsonb) FROM (
    SELECT r.*,r.prompt_version_id::text AS prompt_id,
      coalesce(cost.spent,0) AS spent_usd,latest.counts
    FROM bulletin.refresh_requests r
    LEFT JOIN LATERAL (
      SELECT sum(coalesce(c.actual_usd,c.reserved_usd)) AS spent
      FROM bulletin.runs run JOIN bulletin.calls c ON c.run_id=run.id
      WHERE run.counts->>'refresh_request_id'=r.id::text
    ) cost ON true
    LEFT JOIN LATERAL (
      SELECT run.counts FROM bulletin.runs run
      WHERE run.counts->>'refresh_request_id'=r.id::text ORDER BY run.id DESC LIMIT 1
    ) latest ON true
    ORDER BY r.created_at DESC LIMIT 10
  ) item
$$;
CREATE FUNCTION public.get_bulletin_dismissals(viewer_id uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT coalesce(array_agg(d.tweet_id),'{}'::text[]) FROM (
    SELECT tweet_id FROM bulletin.dismissals
    WHERE user_id=viewer_id ORDER BY created_at DESC LIMIT 5000
  ) d
$$;

-- A NULL notice with dismissed=false restores everything the reader hid.
CREATE FUNCTION public.set_bulletin_dismissal(viewer_id uuid, viewer_account_id text, notice_tweet_id text, dismissed boolean)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF viewer_id IS NULL OR dismissed IS NULL OR (dismissed AND notice_tweet_id IS NULL) THEN
    RAISE EXCEPTION 'Invalid dismissal' USING ERRCODE='22023';
  END IF;
  IF dismissed THEN
    INSERT INTO bulletin.dismissals(user_id,tweet_id,account_id)
      VALUES(viewer_id,notice_tweet_id,nullif(viewer_account_id,''))
      ON CONFLICT (user_id,tweet_id) DO NOTHING;
  ELSE
    DELETE FROM bulletin.dismissals
      WHERE user_id=viewer_id AND (notice_tweet_id IS NULL OR tweet_id=notice_tweet_id);
  END IF;
END
$$;
-- Old deployments still insert likes by project_id during the database-first
-- rollout. Fill the slug before the new NOT NULL and unique checks run.
CREATE OR REPLACE FUNCTION public.fill_community_like_slug()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.project_slug IS NULL AND NEW.project_id IS NOT NULL THEN
    SELECT slug INTO NEW.project_slug
    FROM public.community_projects
    WHERE id = NEW.project_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.record_digest_view(p_edition_id uuid)
RETURNS bigint
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  UPDATE public.digest_editions
  SET view_count = view_count + 1
  WHERE id = p_edition_id AND status = 'published'
  RETURNING view_count;
$$;
REVOKE ALL ON FUNCTION public.record_digest_view(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_digest_view(uuid) TO service_role;

-- Like count per tweet, plus whether the given X account liked it.
CREATE OR REPLACE FUNCTION public.ca_tweet_like_summary(p_tweet_ids text[], p_viewer_account_id text)
RETURNS TABLE (tweet_id text, like_count bigint, viewer_liked boolean)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  select
    likes.tweet_id,
    count(*) as like_count,
    coalesce(bool_or(likes.account_id = p_viewer_account_id), false) as viewer_liked
  from public.ca_tweet_likes as likes
  where likes.tweet_id = any(p_tweet_ids)
  group by likes.tweet_id;
$$;
REVOKE ALL ON FUNCTION public.ca_tweet_like_summary(text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ca_tweet_like_summary(text[], text) TO service_role;

-- Adds one model call's or one paid tool's tokens and cost to an agent search
-- run as the spend happens, so the global daily cap counts runs in progress
-- and a stopped run keeps what it spent. Increments only: concurrent steps of
-- one run cannot overwrite each other's spend.
CREATE OR REPLACE FUNCTION public.agent_search_add_usage(
  p_run_id text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cost_usd numeric
)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_run_id IS NULL
    OR coalesce(p_input_tokens, 0) < 0
    OR coalesce(p_output_tokens, 0) < 0
    OR coalesce(p_cost_usd, 0) < 0
  THEN
    RAISE EXCEPTION 'Invalid agent search usage' USING ERRCODE = '22023';
  END IF;
  UPDATE public.agent_search_runs
  SET input_tokens = input_tokens + coalesce(p_input_tokens, 0),
      output_tokens = output_tokens + coalesce(p_output_tokens, 0),
      cost_usd = cost_usd + coalesce(p_cost_usd, 0)
  WHERE id = p_run_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agent search run % not found', p_run_id USING ERRCODE = 'P0002';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION public.agent_search_add_usage(text, integer, integer, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_search_add_usage(text, integer, integer, numeric) TO service_role;

-- Admits one agent search question: in one transaction, under one lock, it
-- checks that nobody else owns the conversation, the member's daily and
-- monthly counts and running run, and the global daily spend, then inserts
-- the run as running. Returns 'ok' or the reason it refused. Two requests can
-- never both take the last slot, and the run row exists before any paid work
-- starts. A house question counts against the member's house questions; an
-- own-key question counts against all of their questions, under the higher
-- limits the caller passes for it. cost_usd holds house spend only.
CREATE OR REPLACE FUNCTION public.agent_search_admit(
  p_run_id text,
  p_account_id text,
  p_conversation_id text,
  p_question text,
  p_model text,
  p_daily_limit integer,
  p_global_daily_usd numeric,
  p_stale_after_seconds integer,
  p_key_source text,
  p_monthly_limit integer
)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  month_start timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
BEGIN
  IF p_run_id IS NULL OR p_account_id IS NULL OR p_conversation_id IS NULL
    OR p_question IS NULL OR p_model IS NULL
    OR p_daily_limit IS NULL OR p_daily_limit < 0
    OR p_global_daily_usd IS NULL OR p_global_daily_usd < 0
    OR p_stale_after_seconds IS NULL OR p_stale_after_seconds < 0
    OR p_key_source IS NULL OR p_key_source NOT IN ('house', 'own')
    OR p_monthly_limit IS NULL OR p_monthly_limit < 0
  THEN
    RAISE EXCEPTION 'Invalid agent search admission' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('public.agent_search_admit'));

  IF EXISTS (
    SELECT 1 FROM public.agent_search_runs
    WHERE conversation_id = p_conversation_id AND account_id <> p_account_id
  ) THEN
    RETURN 'not_found';
  END IF;

  IF (
    SELECT count(*) FROM public.agent_search_runs
    WHERE account_id = p_account_id
      AND started_at >= day_start
      AND (p_key_source = 'own' OR key_source = 'house')
  ) >= p_daily_limit THEN
    RETURN 'daily_limit';
  END IF;

  IF (
    SELECT count(*) FROM public.agent_search_runs
    WHERE account_id = p_account_id
      AND started_at >= month_start
      AND (p_key_source = 'own' OR key_source = 'house')
  ) >= p_monthly_limit THEN
    RETURN 'monthly_limit';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.agent_search_runs
    WHERE account_id = p_account_id
      AND status = 'running'
      AND started_at > now() - make_interval(secs => p_stale_after_seconds)
  ) THEN
    RETURN 'run_in_progress';
  END IF;

  IF (
    SELECT coalesce(sum(cost_usd), 0) FROM public.agent_search_runs
    WHERE started_at >= day_start
  ) >= p_global_daily_usd THEN
    RETURN 'global_budget';
  END IF;

  INSERT INTO public.agent_search_runs (id, account_id, conversation_id, question, status, model, key_source)
  VALUES (p_run_id, p_account_id, p_conversation_id, p_question, 'running', p_model, p_key_source);
  RETURN 'ok';
END
$$;
REVOKE ALL ON FUNCTION public.agent_search_admit(text, text, text, text, text, integer, numeric, integer, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_search_admit(text, text, text, text, text, integer, numeric, integer, text, integer) TO service_role;

-- Public API keys. Callers are website server routes using the service role
-- after verifying the session; these functions enforce ownership and caps.
CREATE FUNCTION public.create_public_api_key(owner_user_id uuid, owner_account_id text, new_key_id text, new_key_sha256 text, key_label text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  consumer private.public_api_consumers;
  created private.public_api_keys;
BEGIN
  IF owner_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid API key owner' USING ERRCODE='22023';
  END IF;
  -- The upsert locks the consumer row, serializing concurrent creations by
  -- one owner so the caps below cannot be raced.
  INSERT INTO private.public_api_consumers AS c(user_id, account_id)
    VALUES(owner_user_id, nullif(owner_account_id,''))
    ON CONFLICT (user_id) DO UPDATE
      SET account_id = coalesce(EXCLUDED.account_id, c.account_id), updated_at = now()
    RETURNING * INTO consumer;
  IF consumer.status <> 'active' THEN
    RAISE EXCEPTION 'api_access_suspended' USING ERRCODE='42501';
  END IF;
  IF (SELECT count(*) FROM private.public_api_keys k
      WHERE k.consumer_id = consumer.id AND k.revoked_at IS NULL
        AND (k.expires_at IS NULL OR k.expires_at > now())) >= 5 THEN
    RAISE EXCEPTION 'active_key_limit' USING ERRCODE='P0001';
  END IF;
  IF (SELECT count(*) FROM private.public_api_keys k
      WHERE k.consumer_id = consumer.id AND k.created_at > now() - interval '1 day') >= 10 THEN
    RAISE EXCEPTION 'daily_creation_limit' USING ERRCODE='P0001';
  END IF;
  INSERT INTO private.public_api_keys(id, consumer_id, label, key_sha256)
    VALUES(new_key_id, consumer.id, nullif(btrim(key_label),''), new_key_sha256)
    RETURNING * INTO created;
  RETURN jsonb_build_object(
    'id', created.id, 'consumer_id', created.consumer_id, 'label', created.label,
    'scopes', to_jsonb(created.scopes),
    'requests_per_minute', created.requests_per_minute,
    'requests_per_day', created.requests_per_day,
    'created_at', created.created_at, 'expires_at', created.expires_at,
    'last_used_at', created.last_used_at, 'revoked_at', created.revoked_at);
END
$$;

-- Active keys plus keys revoked in the last 30 days, newest first.
CREATE FUNCTION public.list_public_api_keys(owner_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', k.id, 'label', k.label, 'scopes', to_jsonb(k.scopes),
    'requests_per_minute', k.requests_per_minute,
    'requests_per_day', k.requests_per_day,
    'created_at', k.created_at, 'expires_at', k.expires_at,
    'last_used_at', k.last_used_at, 'revoked_at', k.revoked_at
  ) ORDER BY k.created_at DESC), '[]'::jsonb)
  FROM private.public_api_keys k
  JOIN private.public_api_consumers c ON c.id = k.consumer_id
  WHERE c.user_id = owner_user_id
    AND (k.revoked_at IS NULL OR k.revoked_at > now() - interval '30 days')
$$;

-- True when this owner's active key was revoked by this call.
CREATE FUNCTION public.revoke_public_api_key(owner_user_id uuid, target_key_id text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $$
  WITH revoked AS (
    UPDATE private.public_api_keys k SET revoked_at = now()
    FROM private.public_api_consumers c
    WHERE k.id = target_key_id AND k.consumer_id = c.id
      AND c.user_id = owner_user_id AND k.revoked_at IS NULL
    RETURNING k.id
  )
  SELECT EXISTS (SELECT 1 FROM revoked)
$$;

-- Gateway key resolution. Unknown, mismatched, revoked, expired, and suspended
-- keys are indistinguishable to the caller.
CREATE FUNCTION public.verify_public_api_key(target_key_id text, presented_key_sha256 text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE
  found_key private.public_api_keys;
  consumer_status text;
BEGIN
  SELECT k.* INTO found_key FROM private.public_api_keys k WHERE k.id = target_key_id;
  SELECT c.status INTO consumer_status
  FROM private.public_api_consumers c WHERE c.id = found_key.consumer_id;
  IF found_key.id IS NULL
    OR found_key.key_sha256 IS DISTINCT FROM presented_key_sha256
    OR found_key.revoked_at IS NOT NULL
    OR (found_key.expires_at IS NOT NULL AND found_key.expires_at <= now())
    OR consumer_status IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object('valid', false);
  END IF;
  UPDATE private.public_api_keys SET last_used_at = now()
  WHERE id = found_key.id
    AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute');
  RETURN jsonb_build_object('valid', true, 'key', jsonb_build_object(
    'id', found_key.id, 'consumer_id', found_key.consumer_id,
    'scopes', to_jsonb(found_key.scopes),
    'requests_per_minute', found_key.requests_per_minute,
    'requests_per_day', found_key.requests_per_day,
    'expires_at', found_key.expires_at));
END
$$;

-- Owner-write guard for all_account (20261106210000_guard_owner_writes).
-- SECURITY DEFINER so the policy check runs regardless of the caller's grants.
CREATE OR REPLACE FUNCTION private.guard_all_account_owner_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_role text := auth.jwt()->>'role';
  v_user_name text := NULLIF(BTRIM(auth.jwt()->'app_metadata'->>'user_name'), '');
BEGIN
  IF v_role = 'service_role'
     OR (v_role IS NULL AND session_user <> 'authenticator') THEN
    RETURN NEW;
  END IF;

  IF v_user_name IS NULL THEN
    RAISE EXCEPTION 'account rows can only be written with a trusted handle'
      USING ERRCODE = '42501';
  END IF;
  NEW.username := v_user_name;

  -- A policy tombstone stays while the stable account ID is blocked; once
  -- the block is lifted the owner's upload may hydrate the placeholder.
  IF TG_OP = 'INSERT' THEN
    NEW.is_tombstone := false;
  ELSIF OLD.is_tombstone THEN
    NEW.is_tombstone := public.policy_account_is_blocked(NEW.account_id, NULL);
  ELSE
    NEW.is_tombstone := false;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION private.guard_all_account_owner_write() OWNER TO postgres;

-- Replace the forecast track record with one uploaded run. Consent is applied
-- here, at ingestion: an author who is not a current account, or whose account
-- is blocked or opted out, is never written. Serving reads rows as stored.
CREATE OR REPLACE FUNCTION public.replace_forecast_track_record(
  p_as_of date,
  p_summary jsonb,
  p_authors jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_run_id bigint;
  v_given integer;
  v_kept integer;
BEGIN
  IF jsonb_typeof(p_summary) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_authors) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_summary must be an object and p_authors an array';
  END IF;

  -- safeupdate rejects an unqualified DELETE from API sessions.
  DELETE FROM private.forecast_track_record_runs WHERE id IS NOT NULL;
  INSERT INTO private.forecast_track_record_runs (as_of, summary)
  VALUES (p_as_of, p_summary)
  RETURNING id INTO v_run_id;

  v_given := jsonb_array_length(p_authors);

  INSERT INTO private.forecast_track_record_authors
    (run_id, account_id, username, score, profile, claims)
  SELECT DISTINCT ON (acct.account_id)
    v_run_id, acct.account_id, acct.username,
    NULLIF(item->'score', 'null'::jsonb),
    NULLIF(item->'profile', 'null'::jsonb),
    COALESCE(item->'claims', '[]'::jsonb)
  FROM jsonb_array_elements(p_authors) AS item
  JOIN public.all_account AS acct
    ON lower(acct.username) = lower(BTRIM(item->>'username', ' @'))
   AND acct.is_tombstone IS NOT TRUE
  WHERE jsonb_typeof(COALESCE(item->'claims', '[]'::jsonb)) = 'array'
    AND NOT public.policy_account_is_blocked(acct.account_id, acct.username)
  ORDER BY acct.account_id;

  GET DIAGNOSTICS v_kept = ROW_COUNT;
  RETURN jsonb_build_object(
    'run_id', v_run_id,
    'authors_given', v_given,
    'authors_kept', v_kept,
    'authors_dropped', v_given - v_kept
  );
END;
$$;
ALTER FUNCTION public.replace_forecast_track_record(date, jsonb, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.replace_forecast_track_record(date, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_forecast_track_record(date, jsonb, jsonb)
  TO service_role;

-- The stored run for the admin page, or NULL when none was uploaded.
CREATE OR REPLACE FUNCTION public.get_forecast_track_record()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'as_of', run.as_of,
    'uploaded_at', run.uploaded_at,
    'summary', run.summary,
    'authors', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'username', author.username,
        'score', author.score,
        'profile', author.profile,
        'claims', author.claims
      ) ORDER BY lower(author.username))
      FROM private.forecast_track_record_authors AS author
      WHERE author.run_id = run.id
    ), '[]'::jsonb)
  )
  FROM private.forecast_track_record_runs AS run
  ORDER BY run.uploaded_at DESC
  LIMIT 1;
$$;
ALTER FUNCTION public.get_forecast_track_record() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_forecast_track_record()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_forecast_track_record() TO service_role;

-- A policy block (explicit opt-out or admin block) removes the account's
-- forecasts in the same transaction that records the block.
CREATE OR REPLACE FUNCTION private.purge_forecast_track_record_on_block()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM private.forecast_track_record_authors AS author
  WHERE author.account_id = NEW.account_id
     OR (NULLIF(BTRIM(NEW.username), '') IS NOT NULL
         AND lower(author.username) = lower(BTRIM(NEW.username)));
  RETURN NEW;
END;
$$;
ALTER FUNCTION private.purge_forecast_track_record_on_block() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.purge_forecast_track_record_on_block()
  FROM PUBLIC, anon, authenticated, service_role;

-- At most 10 live alerts per user. The per-user advisory lock makes the count
-- and the insert one step, so parallel creates cannot overshoot.
CREATE OR REPLACE FUNCTION "public"."enforce_search_alert_cap"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('search_alerts:' || NEW.user_id::text, 0));
  IF (
    SELECT count(*) FROM public.search_alerts
    WHERE user_id = NEW.user_id AND deleted_at IS NULL
      AND id IS DISTINCT FROM NEW.id
  ) >= 10 THEN
    RAISE EXCEPTION 'search alert limit reached' USING ERRCODE = 'P0001', HINT = 'search_alert_cap';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION "public"."enforce_search_alert_cap"() OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."enforce_search_alert_cap"() FROM PUBLIC, "anon", "authenticated";

-- Records one successful check of one alert in a single transaction: inserts
-- the tweets not yet recorded for it (never ones created before the alert),
-- folds the newly inserted ones into the alert's unread notification, and
-- stamps the check. p_tweets is [{id, replyToId, createdAt}]. Overlapping
-- runs are harmless: the (alert_id, tweet_id) key lets each tweet in once.
-- Returns how many tweets were new, or -1 when the alert no longer exists.
CREATE OR REPLACE FUNCTION "public"."record_search_alert_check"(
  "p_alert_id" uuid,
  "p_checked_at" timestamptz,
  "p_tweets" jsonb
)
RETURNS integer
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_alert public.search_alerts%ROWTYPE;
  v_inserted integer;
  v_new_ids jsonb;
BEGIN
  SELECT * INTO v_alert
  FROM public.search_alerts
  WHERE id = p_alert_id AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN -1;
  END IF;

  WITH incoming AS (
    SELECT t.value ->> 'id' AS tweet_id,
           nullif(t.value ->> 'replyToId', '') AS reply_to_tweet_id,
           (t.value ->> 'createdAt')::timestamptz AS tweet_created_at
    FROM jsonb_array_elements(coalesce(p_tweets, '[]'::jsonb)) AS t(value)
  ),
  inserted AS (
    INSERT INTO public.search_alert_matches
      (alert_id, user_id, tweet_id, reply_to_tweet_id, tweet_created_at)
    SELECT v_alert.id, v_alert.user_id, i.tweet_id, i.reply_to_tweet_id, i.tweet_created_at
    FROM incoming i
    WHERE i.tweet_created_at >= v_alert.created_at
    ON CONFLICT ("alert_id", "tweet_id") DO NOTHING
    RETURNING tweet_id, tweet_created_at
  )
  SELECT count(*)::integer,
         coalesce(
           (SELECT jsonb_agg(n.tweet_id ORDER BY n.tweet_created_at DESC, n.tweet_id DESC)
            FROM (SELECT * FROM inserted ORDER BY tweet_created_at DESC, tweet_id DESC LIMIT 5) n),
           '[]'::jsonb)
  INTO v_inserted, v_new_ids
  FROM inserted;

  UPDATE public.search_alerts
  SET last_checked_at = greatest(last_checked_at, p_checked_at),
      last_seen_tweet_id = coalesce(v_new_ids ->> 0, last_seen_tweet_id),
      last_error = NULL,
      last_error_at = NULL
  WHERE id = v_alert.id;

  IF v_inserted = 0 THEN
    RETURN 0;
  END IF;

  INSERT INTO public.notifications (user_id, kind, alert_id, payload)
  VALUES (
    v_alert.user_id,
    'search_alert',
    v_alert.id,
    jsonb_build_object(
      'count', v_inserted,
      'tweetIds', v_new_ids,
      'firstMatchedAt', now(),
      'latestAt', p_checked_at
    )
  )
  ON CONFLICT ("alert_id") WHERE "read_at" IS NULL DO UPDATE
  SET payload = jsonb_build_object(
        'count', coalesce((public.notifications.payload ->> 'count')::integer, 0) + v_inserted,
        'tweetIds', (
          SELECT coalesce(jsonb_agg(ids.value ORDER BY ids.ordinality), '[]'::jsonb)
          FROM jsonb_array_elements(
            v_new_ids || coalesce(public.notifications.payload -> 'tweetIds', '[]'::jsonb)
          ) WITH ORDINALITY AS ids(value, ordinality)
          WHERE ids.ordinality <= 5
        ),
        'firstMatchedAt', coalesce(public.notifications.payload -> 'firstMatchedAt', to_jsonb(now())),
        'latestAt', p_checked_at
      ),
      updated_at = now();
  RETURN v_inserted;
END;
$$;
ALTER FUNCTION "public"."record_search_alert_check"(uuid, timestamptz, jsonb) OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."record_search_alert_check"(uuid, timestamptz, jsonb) FROM PUBLIC, "anon", "authenticated";
GRANT EXECUTE ON FUNCTION "public"."record_search_alert_check"(uuid, timestamptz, jsonb) TO "service_role";

-- Claims one user's unsent matches on email-enabled live alerts from the last
-- p_max_age for a roll-up email. Returns the send id, or NULL when there is
-- nothing new (no row is left behind).
CREATE OR REPLACE FUNCTION "public"."claim_search_alert_email"(
  "p_user_id" uuid,
  "p_max_age" interval DEFAULT interval '7 days'
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_send_id uuid;
  v_claimed integer;
BEGIN
  INSERT INTO public.search_alert_email_sends (user_id)
  VALUES (p_user_id)
  RETURNING id INTO v_send_id;

  UPDATE public.search_alert_matches m
  SET email_send_id = v_send_id
  FROM public.search_alerts a
  WHERE m.alert_id = a.id
    AND m.user_id = p_user_id
    AND m.email_send_id IS NULL
    AND m.created_at > now() - p_max_age
    AND a.deleted_at IS NULL
    AND a.email_enabled;
  GET DIAGNOSTICS v_claimed = ROW_COUNT;

  IF v_claimed = 0 THEN
    DELETE FROM public.search_alert_email_sends WHERE id = v_send_id;
    RETURN NULL;
  END IF;
  RETURN v_send_id;
END;
$$;
ALTER FUNCTION "public"."claim_search_alert_email"(uuid, interval) OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."claim_search_alert_email"(uuid, interval) FROM PUBLIC, "anon", "authenticated";
GRANT EXECUTE ON FUNCTION "public"."claim_search_alert_email"(uuid, interval) TO "service_role";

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

-- ============================================================================
-- Private Saved collections (likes & bookmarks, v1).
-- Narrow service_role-only RPCs over private.saved_* tables.
-- Semantic search runtime is deferred to v2; shapes stay cleanly extensible.
-- ============================================================================

CREATE OR REPLACE FUNCTION private.cleanup_saved_for_deleted_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- BEFORE DELETE runs while private.saved_sources still maps OLD.id -> owner_account_id,
  -- allowing full purge of private.saved_outbox (which has no FK to saved_sources).
  DELETE FROM private.saved_outbox AS o
  USING private.saved_sources AS s
  WHERE s.owner_user_id = OLD.id
    AND o.owner_account_id = s.owner_account_id
    AND o.kind = s.kind;

  DELETE FROM private.saved_items AS i
  USING private.saved_sources AS s
  WHERE s.owner_user_id = OLD.id
    AND i.owner_account_id = s.owner_account_id
    AND i.kind = s.kind;

  DELETE FROM private.saved_devices AS d
  USING private.saved_sources AS s
  WHERE s.owner_user_id = OLD.id
    AND d.owner_account_id = s.owner_account_id
    AND d.kind = s.kind;

  DELETE FROM private.saved_sources AS s
  WHERE s.owner_user_id = OLD.id;

  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.saved_get_status(
  p_owner_account_id text,
  p_installation_id text DEFAULT NULL,
  p_binding_sha256 text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_kind text;
  v_source private.saved_sources;
  v_device private.saved_devices;
  v_active_devices integer;
  v_has_pending_purge boolean;
  v_latest_purge_state text;
  v_kind_purge_status text;
  v_top_purge_status text := 'none';
  v_any_pending_purge boolean := false;
  v_any_complete_purge boolean := false;
  v_sources jsonb := '{}'::jsonb;
  v_any_authorized boolean := false;
  v_any_revoked boolean := false;
  v_installation_status text := NULL;
  v_binding_ok boolean;
BEGIN
  IF p_owner_account_id IS NULL OR p_owner_account_id !~ '^[0-9]{1,20}$' THEN
    RAISE EXCEPTION 'Invalid owner account id' USING ERRCODE = '22023';
  END IF;

  v_binding_ok := (
    p_binding_sha256 IS NOT NULL
    AND p_binding_sha256 ~ '^[0-9a-f]{64}$'
  );

  FOREACH v_kind IN ARRAY ARRAY['like', 'bookmark'] LOOP
    v_source := NULL;
    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = v_kind;

    SELECT EXISTS (
      SELECT 1
      FROM private.saved_outbox AS o
      WHERE o.owner_account_id = p_owner_account_id
        AND o.kind = v_kind
        AND o.payload->>'action' = 'delete_data'
        AND o.delivery_state = 'pending'
    ) INTO v_has_pending_purge;

    IF v_has_pending_purge THEN
      v_kind_purge_status := 'pending';
    ELSE
      v_latest_purge_state := NULL;
      SELECT o.delivery_state INTO v_latest_purge_state
      FROM private.saved_outbox AS o
      WHERE o.owner_account_id = p_owner_account_id
        AND o.kind = v_kind
        AND o.payload->>'action' = 'delete_data'
      ORDER BY o.id DESC
      LIMIT 1;

      IF v_latest_purge_state = 'delivered'
         AND NOT EXISTS (
           SELECT 1
           FROM private.saved_items AS i
           WHERE i.owner_account_id = p_owner_account_id
             AND i.kind = v_kind
         ) THEN
        v_kind_purge_status := 'complete';
      ELSE
        v_kind_purge_status := 'none';
      END IF;
    END IF;

    IF p_installation_id IS NULL THEN
      IF v_kind_purge_status = 'pending' THEN
        v_any_pending_purge := true;
      ELSIF v_kind_purge_status = 'complete' THEN
        v_any_complete_purge := true;
      END IF;

      IF v_source.owner_account_id IS NOT NULL THEN
        SELECT count(*)::integer INTO v_active_devices
        FROM private.saved_devices AS d
        WHERE d.owner_account_id = p_owner_account_id
          AND d.kind = v_kind
          AND d.status = 'active'
          AND d.generation = v_source.generation;

        v_sources := jsonb_set(
          v_sources,
          ARRAY[v_kind],
          jsonb_build_object(
            'authorized', true,
            'status', NULL,
            'enabled', v_source.enabled,
            'paused', v_source.paused,
            'generation', v_source.generation,
            'writeRevision', v_source.write_revision,
            'removalRevision', v_source.removal_revision,
            'lastAcceptedSequence', NULL,
            'lastSyncedAt', v_source.last_synced_at,
            'lastObservedAt', v_source.last_observed_at,
            'backfillStatus', v_source.backfill_status,
            'purgeStatus', v_kind_purge_status,
            'updatedAt', v_source.updated_at,
            'activeDeviceCount', v_active_devices
          )
        );
      ELSE
        v_sources := jsonb_set(
          v_sources,
          ARRAY[v_kind],
          jsonb_build_object(
            'authorized', true,
            'status', NULL,
            'enabled', false,
            'paused', false,
            'generation', 1,
            'writeRevision', 0,
            'removalRevision', 0,
            'lastAcceptedSequence', NULL,
            'lastSyncedAt', NULL,
            'lastObservedAt', NULL,
            'backfillStatus', 'idle',
            'purgeStatus', v_kind_purge_status,
            'updatedAt', NULL,
            'activeDeviceCount', 0
          )
        );
      END IF;
    ELSE
      v_device := NULL;
      SELECT d.* INTO v_device
      FROM private.saved_devices AS d
      WHERE d.owner_account_id = p_owner_account_id
        AND d.installation_id = p_installation_id
        AND d.kind = v_kind;

      -- Require active device, matching generation, enabled source, AND matching binding_sha256.
      IF v_source.owner_account_id IS NOT NULL
         AND v_source.enabled IS TRUE
         AND v_device.installation_id IS NOT NULL
         AND v_device.status = 'active'
         AND v_device.generation = v_source.generation
         AND v_binding_ok
         AND v_device.binding_sha256 = p_binding_sha256 THEN
        v_any_authorized := true;
        IF v_kind_purge_status = 'pending' THEN
          v_any_pending_purge := true;
        ELSIF v_kind_purge_status = 'complete' THEN
          v_any_complete_purge := true;
        END IF;

        v_sources := jsonb_set(
          v_sources,
          ARRAY[v_kind],
          jsonb_build_object(
            'authorized', true,
            'status', 'active',
            'enabled', v_source.enabled,
            'paused', v_source.paused,
            'generation', v_source.generation,
            'writeRevision', v_source.write_revision,
            'removalRevision', v_source.removal_revision,
            'lastAcceptedSequence', v_device.last_accepted_sequence,
            'lastSyncedAt', v_source.last_synced_at,
            'lastObservedAt', v_source.last_observed_at,
            'backfillStatus', v_source.backfill_status,
            'purgeStatus', v_kind_purge_status,
            'updatedAt', v_source.updated_at,
            'activeDeviceCount', NULL
          )
        );
      ELSE
        IF v_device.installation_id IS NOT NULL THEN
          v_any_revoked := true;
        END IF;
        -- Never expose current generation, checkpoints, or purge state to revoked/stale/unmatched callers.
        v_sources := jsonb_set(
          v_sources,
          ARRAY[v_kind],
          jsonb_build_object(
            'authorized', false,
            'status', CASE WHEN v_device.installation_id IS NOT NULL THEN 'revoked' ELSE 'unregistered' END,
            'enabled', NULL,
            'paused', NULL,
            'generation', NULL,
            'writeRevision', NULL,
            'removalRevision', NULL,
            'lastAcceptedSequence', NULL,
            'lastSyncedAt', NULL,
            'lastObservedAt', NULL,
            'backfillStatus', NULL,
            'purgeStatus', NULL,
            'updatedAt', NULL,
            'activeDeviceCount', NULL
          )
        );
      END IF;
    END IF;
  END LOOP;

  IF p_installation_id IS NOT NULL THEN
    v_installation_status := CASE
      WHEN v_any_authorized THEN 'active'
      WHEN v_any_revoked THEN 'revoked'
      ELSE 'unregistered'
    END;
    v_top_purge_status := CASE
      WHEN NOT v_any_authorized THEN NULL
      WHEN v_any_pending_purge THEN 'pending'
      WHEN v_any_complete_purge THEN 'complete'
      ELSE 'none'
    END;
  ELSE
    v_top_purge_status := CASE
      WHEN v_any_pending_purge THEN 'pending'
      WHEN v_any_complete_purge THEN 'complete'
      ELSE 'none'
    END;
  END IF;

  RETURN jsonb_build_object(
    'authorized', CASE WHEN p_installation_id IS NULL THEN true ELSE v_any_authorized END,
    'installationStatus', v_installation_status,
    'purgeStatus', v_top_purge_status,
    'sources', v_sources
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.saved_manage_connection(
  p_owner_user_id uuid,
  p_owner_account_id text,
  p_kind text,
  p_action text,
  p_installation_id text DEFAULT NULL,
  p_binding_sha256 text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_source private.saved_sources;
  v_device private.saved_devices;
  v_revoked_count integer := 0;
  v_active_devices integer := 0;
  v_installation_json jsonb := NULL;
BEGIN
  IF p_owner_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid owner user id' USING ERRCODE = '22023';
  END IF;
  IF p_owner_account_id IS NULL OR p_owner_account_id !~ '^[0-9]{1,20}$' THEN
    RAISE EXCEPTION 'Invalid owner account id' USING ERRCODE = '22023';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('like', 'bookmark') THEN
    RAISE EXCEPTION 'Invalid saved kind' USING ERRCODE = '22023';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('connect', 'pause', 'resume', 'disconnect') THEN
    RAISE EXCEPTION 'Invalid connection action' USING ERRCODE = '22023';
  END IF;

  IF p_action = 'connect' AND p_installation_id IS NOT NULL THEN
    IF p_installation_id !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR p_binding_sha256 IS NULL
       OR p_binding_sha256 !~ '^[0-9a-f]{64}$' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'invalid_installation');
    END IF;
  END IF;

  IF p_action = 'connect' THEN
    INSERT INTO private.saved_sources (
      owner_account_id, kind, owner_user_id, enabled, paused,
      generation, write_revision, removal_revision, backfill_status, updated_at
    ) VALUES (
      p_owner_account_id, p_kind, p_owner_user_id, true, false,
      1, 0, 0,
      CASE WHEN p_installation_id IS NOT NULL THEN 'in_progress' ELSE 'idle' END,
      now()
    )
    ON CONFLICT (owner_account_id, kind) DO NOTHING;

    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    FOR UPDATE;

    IF v_source.owner_user_id IS DISTINCT FROM p_owner_user_id THEN
      RETURN jsonb_build_object('ok', false, 'code', 'owner_mismatch');
    END IF;

    IF p_installation_id IS NOT NULL THEN
      SELECT d.* INTO v_device
      FROM private.saved_devices AS d
      WHERE d.owner_account_id = p_owner_account_id
        AND d.installation_id = p_installation_id
        AND d.kind = p_kind
      FOR UPDATE;

      IF v_device.installation_id IS NOT NULL
         AND v_device.status = 'active'
         AND v_device.generation = v_source.generation
         AND v_device.binding_sha256 = p_binding_sha256 THEN
        UPDATE private.saved_devices AS d
        SET last_seen_at = now()
        WHERE d.owner_account_id = p_owner_account_id
          AND d.installation_id = p_installation_id
          AND d.kind = p_kind
        RETURNING d.* INTO v_device;
      ELSE
        INSERT INTO private.saved_devices (
          owner_account_id, installation_id, kind, generation, status,
          binding_sha256, last_accepted_sequence, last_seen_at, revoked_at, created_at
        ) VALUES (
          p_owner_account_id, p_installation_id, p_kind, v_source.generation, 'active',
          p_binding_sha256, 0, now(), NULL, now()
        )
        ON CONFLICT (owner_account_id, installation_id, kind) DO UPDATE
        SET
          generation = EXCLUDED.generation,
          status = 'active',
          binding_sha256 = EXCLUDED.binding_sha256,
          last_accepted_sequence = 0,
          last_seen_at = now(),
          revoked_at = NULL
        RETURNING * INTO v_device;
      END IF;

      v_installation_json := jsonb_build_object(
        'id', v_device.installation_id,
        'status', v_device.status,
        'authorized', true,
        'generation', v_device.generation,
        'lastAcceptedSequence', v_device.last_accepted_sequence
      );
    END IF;

    SELECT count(*)::integer INTO v_active_devices
    FROM private.saved_devices AS d
    WHERE d.owner_account_id = p_owner_account_id
      AND d.kind = p_kind
      AND d.status = 'active'
      AND d.generation = v_source.generation;

    -- Do not mark backfill_status 'in_progress' when zero active devices are registered.
    UPDATE private.saved_sources AS s
    SET
      enabled = true,
      paused = false,
      backfill_status = CASE
        WHEN s.backfill_status = 'complete' THEN 'complete'
        WHEN v_active_devices > 0 THEN 'in_progress'
        ELSE 'idle'
      END,
      updated_at = now()
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    RETURNING s.* INTO v_source;

  ELSIF p_action = 'pause' THEN
    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    FOR UPDATE;

    IF v_source.owner_account_id IS NOT NULL
       AND v_source.owner_user_id IS DISTINCT FROM p_owner_user_id THEN
      RETURN jsonb_build_object('ok', false, 'code', 'owner_mismatch');
    END IF;
    IF v_source.owner_account_id IS NULL OR v_source.enabled IS FALSE THEN
      RETURN jsonb_build_object('ok', false, 'code', 'source_not_connected');
    END IF;

    UPDATE private.saved_sources AS s
    SET
      paused = true,
      backfill_status = CASE
        WHEN s.backfill_status = 'in_progress' THEN 'paused'
        ELSE s.backfill_status
      END,
      updated_at = now()
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    RETURNING s.* INTO v_source;

    SELECT count(*)::integer INTO v_active_devices
    FROM private.saved_devices AS d
    WHERE d.owner_account_id = p_owner_account_id
      AND d.kind = p_kind
      AND d.status = 'active'
      AND d.generation = v_source.generation;

  ELSIF p_action = 'resume' THEN
    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    FOR UPDATE;

    IF v_source.owner_account_id IS NOT NULL
       AND v_source.owner_user_id IS DISTINCT FROM p_owner_user_id THEN
      RETURN jsonb_build_object('ok', false, 'code', 'owner_mismatch');
    END IF;
    IF v_source.owner_account_id IS NULL OR v_source.enabled IS FALSE THEN
      RETURN jsonb_build_object('ok', false, 'code', 'source_not_connected');
    END IF;

    SELECT count(*)::integer INTO v_active_devices
    FROM private.saved_devices AS d
    WHERE d.owner_account_id = p_owner_account_id
      AND d.kind = p_kind
      AND d.status = 'active'
      AND d.generation = v_source.generation;

    UPDATE private.saved_sources AS s
    SET
      paused = false,
      backfill_status = CASE
        WHEN s.backfill_status = 'paused' AND v_active_devices > 0 THEN 'in_progress'
        WHEN s.backfill_status = 'paused' THEN 'idle'
        ELSE s.backfill_status
      END,
      updated_at = now()
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    RETURNING s.* INTO v_source;

  ELSIF p_action = 'disconnect' THEN
    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    FOR UPDATE;

    IF v_source.owner_account_id IS NULL THEN
      RETURN jsonb_build_object(
        'ok', true,
        'action', 'disconnect',
        'kind', p_kind,
        'enabled', false,
        'paused', false,
        'generation', 1,
        'writeRevision', 0,
        'removalRevision', 0,
        'backfillStatus', 'idle',
        'activeDeviceCount', 0,
        'installation', NULL,
        'revokedDeviceCount', 0,
        'updatedAt', now()
      );
    END IF;
    IF v_source.owner_user_id IS DISTINCT FROM p_owner_user_id THEN
      RETURN jsonb_build_object('ok', false, 'code', 'owner_mismatch');
    END IF;

    -- Disconnect revokes installations WITHOUT bumping generation or revisions,
    -- so retained bookmarks/likes remain readable on reconnect. Only saved_delete_data
    -- advances generation.
    UPDATE private.saved_sources AS s
    SET
      enabled = false,
      paused = false,
      backfill_status = 'idle',
      updated_at = now()
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    RETURNING s.* INTO v_source;

    UPDATE private.saved_devices AS d
    SET
      status = 'revoked',
      revoked_at = now()
    WHERE d.owner_account_id = p_owner_account_id
      AND d.kind = p_kind
      AND d.status = 'active';
    GET DIAGNOSTICS v_revoked_count = ROW_COUNT;

    v_active_devices := 0;

    IF p_installation_id IS NOT NULL THEN
      SELECT d.* INTO v_device
      FROM private.saved_devices AS d
      WHERE d.owner_account_id = p_owner_account_id
        AND d.installation_id = p_installation_id
        AND d.kind = p_kind;

      IF v_device.installation_id IS NOT NULL THEN
        v_installation_json := jsonb_build_object(
          'id', v_device.installation_id,
          'status', v_device.status,
          'authorized', false,
          'generation', v_device.generation,
          'lastAcceptedSequence', v_device.last_accepted_sequence
        );
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'action', p_action,
    'kind', p_kind,
    'enabled', v_source.enabled,
    'paused', v_source.paused,
    'generation', v_source.generation,
    'writeRevision', v_source.write_revision,
    'removalRevision', v_source.removal_revision,
    'backfillStatus', v_source.backfill_status,
    'activeDeviceCount', v_active_devices,
    'installation', v_installation_json,
    'revokedDeviceCount', v_revoked_count,
    'updatedAt', v_source.updated_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.saved_apply_sync_batch(
  p_owner_account_id text,
  p_kind text,
  p_generation bigint,
  p_installation_id text,
  p_binding_sha256 text,
  p_events jsonb,
  p_backfill_status text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_source private.saved_sources;
  v_device private.saved_devices;
  v_event jsonb;
  v_batch_len integer;
  v_first_seq bigint;
  v_last_seq bigint;
  v_prev_seq bigint;
  v_seq bigint;
  v_seq_text text;
  v_base_rev_text text;
  v_base_rev bigint;
  v_op text;
  v_tweet_id text;
  v_observed_text text;
  v_observed_at timestamptz;
  v_saved_text text;
  v_saved_at timestamptz;
  v_pos_text text;
  v_position integer;
  v_is_reconcile boolean;
  v_has_unknown_key boolean;
  v_item private.saved_items;
  v_batch_revision bigint;
  v_new_write_revision bigint;
  v_new_removal_revision bigint;
  v_has_removal boolean := false;
  v_applied_count integer := 0;
  v_stale_count integer := 0;
  v_rejected_count integer := 0;
  v_outcomes jsonb := '[]'::jsonb;
  v_applied_events jsonb := '[]'::jsonb;
  v_max_observed_at timestamptz := NULL;
  v_new_state text;
  v_new_saved_at timestamptz;
  v_new_removed_at timestamptz;
  v_new_observed_at timestamptz;
  v_new_position integer;
  v_new_provenance text;
  v_ts_valid boolean;
  v_idx integer;
  v_win_start timestamptz;
  v_win_batches integer;
  v_win_events integer;
  v_retry_after integer;
  v_rate_window constant interval := interval '60 seconds';
  v_max_batches_per_window constant integer := 60;
  v_max_events_per_window constant integer := 10000;
  v_min_ts constant timestamptz := '2000-01-01T00:00:00Z'::timestamptz;
  v_max_ts constant timestamptz := '2100-01-01T00:00:00Z'::timestamptz;
  v_iso_pattern constant text := '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$';
BEGIN
  IF p_owner_account_id IS NULL OR p_owner_account_id !~ '^[0-9]{1,20}$'
     OR p_kind IS NULL OR p_kind NOT IN ('like', 'bookmark')
     OR p_generation IS NULL OR p_generation < 1
     OR p_installation_id IS NULL OR p_installation_id !~ '^[A-Za-z0-9._:-]{8,128}$'
     OR p_binding_sha256 IS NULL OR p_binding_sha256 !~ '^[0-9a-f]{64}$'
     OR (p_backfill_status IS NOT NULL AND p_backfill_status NOT IN ('in_progress', 'partial', 'complete'))
     OR p_events IS NULL OR jsonb_typeof(p_events) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_batch');
  END IF;

  v_batch_len := jsonb_array_length(p_events);
  IF v_batch_len < 1 OR v_batch_len > 500 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_batch');
  END IF;

  SELECT s.* INTO v_source
  FROM private.saved_sources AS s
  WHERE s.owner_account_id = p_owner_account_id
    AND s.kind = p_kind
  FOR UPDATE;

  SELECT d.* INTO v_device
  FROM private.saved_devices AS d
  WHERE d.owner_account_id = p_owner_account_id
    AND d.installation_id = p_installation_id
    AND d.kind = p_kind
  FOR UPDATE;

  -- Authenticate installation, binding hash, and generation before exposing source state.
  IF v_device.installation_id IS NULL OR v_device.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'installation_revoked');
  END IF;
  IF v_device.binding_sha256 IS DISTINCT FROM p_binding_sha256 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'binding_mismatch');
  END IF;
  -- Never leak current generation on mismatch.
  IF v_source.owner_account_id IS NULL
     OR v_source.generation <> p_generation
     OR v_device.generation <> p_generation THEN
    RETURN jsonb_build_object('ok', false, 'code', 'generation_mismatch');
  END IF;

  IF v_source.enabled IS FALSE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'source_disabled');
  END IF;
  IF v_source.paused IS TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'source_paused');
  END IF;

  -- Consent enforcement at write boundary.
  IF public.policy_account_is_blocked(p_owner_account_id, NULL) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'consent_denied');
  END IF;

  -- First pass: verify batch elements are objects with contiguous ascending sequences.
  v_prev_seq := NULL;
  FOR v_idx IN 0 .. v_batch_len - 1 LOOP
    v_event := p_events->v_idx;
    IF jsonb_typeof(v_event) <> 'object'
       OR jsonb_typeof(v_event->'sequence') <> 'number' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'invalid_batch');
    END IF;
    v_seq_text := v_event->>'sequence';
    IF v_seq_text !~ '^[1-9][0-9]{0,18}$' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'invalid_batch');
    END IF;
    BEGIN
      v_seq := v_seq_text::bigint;
    EXCEPTION WHEN others THEN
      RETURN jsonb_build_object('ok', false, 'code', 'invalid_batch');
    END;
    IF v_idx = 0 THEN
      v_first_seq := v_seq;
    ELSIF v_seq <> v_prev_seq + 1 THEN
      RETURN jsonb_build_object('ok', false, 'code', 'invalid_batch');
    END IF;
    v_prev_seq := v_seq;
    v_last_seq := v_seq;
  END LOOP;

  -- Idempotent retry: entire batch already acknowledged (excluded from rate limiting).
  IF v_last_seq <= v_device.last_accepted_sequence THEN
    FOR v_idx IN 0 .. v_batch_len - 1 LOOP
      v_event := p_events->v_idx;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', (v_event->>'sequence')::bigint,
        'tweetId', CASE WHEN jsonb_typeof(v_event->'tweetId') = 'string' THEN v_event->>'tweetId' ELSE NULL END,
        'status', 'stale_ignored',
        'reason', 'already_acknowledged',
        'itemRevision', NULL
      ));
    END LOOP;

    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'generation', v_source.generation,
      'kind', p_kind,
      'nextSequence', v_device.last_accepted_sequence + 1,
      'writeRevision', v_source.write_revision,
      'removalRevision', v_source.removal_revision,
      'backfillStatus', v_source.backfill_status,
      'appliedCount', 0,
      'staleCount', v_batch_len,
      'rejectedCount', 0,
      'outcomes', v_outcomes
    );
  END IF;

  -- Sequence gap: reject without mutating state and return expected checkpoint.
  IF v_first_seq > v_device.last_accepted_sequence + 1 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'sequence_gap',
      'expectedSequence', v_device.last_accepted_sequence + 1
    );
  END IF;

  -- Durable per-(owner, kind, installation) 60-second sync throttling.
  IF v_device.sync_window_started_at IS NULL
     OR v_device.sync_window_started_at <= now() - v_rate_window THEN
    v_win_start := now();
    v_win_batches := 0;
    v_win_events := 0;
  ELSE
    v_win_start := v_device.sync_window_started_at;
    v_win_batches := v_device.sync_window_batches;
    v_win_events := v_device.sync_window_events;
  END IF;

  IF v_win_batches + 1 > v_max_batches_per_window
     OR v_win_events + v_batch_len > v_max_events_per_window THEN
    v_retry_after := GREATEST(
      1,
      CEIL(EXTRACT(EPOCH FROM ((v_win_start + v_rate_window) - now())))::integer
    );
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'rate_limited',
      'retryAfterSeconds', v_retry_after
    );
  END IF;

  v_batch_revision := v_source.write_revision + 1;
  v_new_write_revision := v_source.write_revision;
  v_new_removal_revision := v_source.removal_revision;

  -- Second pass: validate and apply each event independently.
  FOR v_idx IN 0 .. v_batch_len - 1 LOOP
    v_event := p_events->v_idx;
    v_seq := (v_event->>'sequence')::bigint;
    v_tweet_id := CASE WHEN jsonb_typeof(v_event->'tweetId') = 'string' THEN v_event->>'tweetId' ELSE NULL END;

    -- Partial overlap with already-acknowledged prefix.
    IF v_seq <= v_device.last_accepted_sequence THEN
      v_stale_count := v_stale_count + 1;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', v_seq,
        'tweetId', v_tweet_id,
        'status', 'stale_ignored',
        'reason', 'already_acknowledged',
        'itemRevision', NULL
      ));
      CONTINUE;
    END IF;

    -- Reject unknown keys.
    SELECT EXISTS (
      SELECT 1
      FROM jsonb_object_keys(v_event) AS k
      WHERE k NOT IN (
        'sequence', 'baseRevision', 'operation', 'tweetId',
        'observedAt', 'savedAt', 'position', 'reconcile'
      )
    ) INTO v_has_unknown_key;
    IF v_has_unknown_key THEN
      v_rejected_count := v_rejected_count + 1;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', v_seq, 'tweetId', v_tweet_id,
        'status', 'rejected', 'reason', 'unknown_field', 'itemRevision', NULL
      ));
      CONTINUE;
    END IF;

    -- Validate tweetId (canonical positive UInt64 decimal string).
    IF v_tweet_id IS NULL OR v_tweet_id !~ '^[1-9][0-9]{0,19}$'
       OR v_tweet_id::numeric > 18446744073709551615::numeric THEN
      v_rejected_count := v_rejected_count + 1;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', v_seq, 'tweetId', v_tweet_id,
        'status', 'rejected', 'reason', 'invalid_tweet_id', 'itemRevision', NULL
      ));
      CONTINUE;
    END IF;

    -- Validate operation.
    IF jsonb_typeof(v_event->'operation') <> 'string'
       OR (v_event->>'operation') NOT IN ('add', 'remove', 'observe', 'reconcile') THEN
      v_rejected_count := v_rejected_count + 1;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', v_seq, 'tweetId', v_tweet_id,
        'status', 'rejected', 'reason', 'invalid_operation', 'itemRevision', NULL
      ));
      CONTINUE;
    END IF;
    v_op := v_event->>'operation';

    -- Validate optional reconcile boolean.
    IF v_event ? 'reconcile' AND jsonb_typeof(v_event->'reconcile') NOT IN ('boolean', 'null') THEN
      v_rejected_count := v_rejected_count + 1;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', v_seq, 'tweetId', v_tweet_id,
        'status', 'rejected', 'reason', 'invalid_reconcile', 'itemRevision', NULL
      ));
      CONTINUE;
    END IF;
    v_is_reconcile := (v_op = 'reconcile') OR COALESCE((v_event->>'reconcile')::boolean, false);

    -- Validate baseRevision (non-negative integer or null).
    v_base_rev := NULL;
    IF v_event ? 'baseRevision' AND jsonb_typeof(v_event->'baseRevision') <> 'null' THEN
      IF jsonb_typeof(v_event->'baseRevision') <> 'number' THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_base_revision', 'itemRevision', NULL
        ));
        CONTINUE;
      END IF;
      v_base_rev_text := v_event->>'baseRevision';
      IF v_base_rev_text !~ '^[0-9]{1,19}$' THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_base_revision', 'itemRevision', NULL
        ));
        CONTINUE;
      END IF;
      BEGIN
        v_base_rev := v_base_rev_text::bigint;
      EXCEPTION WHEN others THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_base_revision', 'itemRevision', NULL
        ));
        CONTINUE;
      END;
    END IF;

    -- Validate required observedAt timestamp.
    v_observed_at := NULL;
    v_ts_valid := false;
    IF jsonb_typeof(v_event->'observedAt') = 'string' THEN
      v_observed_text := v_event->>'observedAt';
      IF v_observed_text ~ v_iso_pattern THEN
        BEGIN
          v_observed_at := v_observed_text::timestamptz;
          v_ts_valid := (v_observed_at >= v_min_ts AND v_observed_at <= v_max_ts);
        EXCEPTION WHEN others THEN
          v_ts_valid := false;
        END;
      END IF;
    END IF;
    IF NOT v_ts_valid THEN
      v_rejected_count := v_rejected_count + 1;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', v_seq, 'tweetId', v_tweet_id,
        'status', 'rejected', 'reason', 'invalid_timestamp', 'itemRevision', NULL
      ));
      CONTINUE;
    END IF;

    -- Validate nullable savedAt timestamp (never substitute observedAt).
    v_saved_at := NULL;
    IF v_event ? 'savedAt' AND jsonb_typeof(v_event->'savedAt') <> 'null' THEN
      v_ts_valid := false;
      IF jsonb_typeof(v_event->'savedAt') = 'string' THEN
        v_saved_text := v_event->>'savedAt';
        IF v_saved_text ~ v_iso_pattern THEN
          BEGIN
            v_saved_at := v_saved_text::timestamptz;
            v_ts_valid := (v_saved_at >= v_min_ts AND v_saved_at <= v_max_ts);
          EXCEPTION WHEN others THEN
            v_ts_valid := false;
          END;
        END IF;
      END IF;
      IF NOT v_ts_valid THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_timestamp', 'itemRevision', NULL
        ));
        CONTINUE;
      END IF;
    END IF;

    -- Validate nullable position (non-negative 32-bit integer).
    v_position := NULL;
    IF v_event ? 'position' AND jsonb_typeof(v_event->'position') <> 'null' THEN
      IF jsonb_typeof(v_event->'position') <> 'number' THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_position', 'itemRevision', NULL
        ));
        CONTINUE;
      END IF;
      v_pos_text := v_event->>'position';
      IF v_pos_text !~ '^[0-9]{1,10}$' OR v_pos_text::numeric > 2147483647::numeric THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_position', 'itemRevision', NULL
        ));
        CONTINUE;
      END IF;
      v_position := v_pos_text::integer;
    END IF;

    IF v_max_observed_at IS NULL OR v_observed_at > v_max_observed_at THEN
      v_max_observed_at := v_observed_at;
    END IF;

    -- Per-item lookup and conflict check against saved_items.revision.
    v_item := NULL;
    SELECT i.* INTO v_item
    FROM private.saved_items AS i
    WHERE i.owner_account_id = p_owner_account_id
      AND i.kind = p_kind
      AND i.tweet_id = v_tweet_id
    FOR UPDATE;

    IF v_item.tweet_id IS NULL THEN
      IF v_base_rev IS NOT NULL AND v_base_rev > 0 THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_base_revision', 'itemRevision', 0
        ));
        CONTINUE;
      END IF;

      IF v_op = 'remove' THEN
        v_new_state := 'removed';
        v_new_saved_at := NULL;
        v_new_removed_at := COALESCE(v_saved_at, v_observed_at);
        v_has_removal := true;
      ELSE
        v_new_state := 'present';
        v_new_saved_at := v_saved_at;
        v_new_removed_at := NULL;
      END IF;
      v_new_observed_at := v_observed_at;
      v_new_position := v_position;
      v_new_provenance := CASE WHEN v_is_reconcile THEN 'reconcile' ELSE 'stream' END;

      INSERT INTO private.saved_items (
        owner_account_id, kind, tweet_id, state, provenance,
        saved_at, observed_at, removed_at, source_position,
        generation, revision, updated_at
      ) VALUES (
        p_owner_account_id, p_kind, v_tweet_id, v_new_state, v_new_provenance,
        v_new_saved_at, v_new_observed_at, v_new_removed_at, v_new_position,
        v_source.generation, v_batch_revision, now()
      );
    ELSE
      -- Check per-item baseRevision for ALL operations including reconcile
      -- (allow same-batch sequential writes).
      IF v_item.revision <> v_batch_revision THEN
        IF v_base_rev IS NULL THEN
          IF v_is_reconcile THEN
            v_stale_count := v_stale_count + 1;
            v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
              'sequence', v_seq, 'tweetId', v_tweet_id,
              'status', 'stale_ignored', 'reason', 'stale_reconcile', 'itemRevision', v_item.revision
            ));
            CONTINUE;
          END IF;
        ELSIF v_base_rev < v_item.revision THEN
          v_stale_count := v_stale_count + 1;
          v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
            'sequence', v_seq, 'tweetId', v_tweet_id,
            'status', 'stale_ignored',
            'reason', CASE WHEN v_is_reconcile THEN 'stale_reconcile' ELSE 'stale_base_revision' END,
            'itemRevision', v_item.revision
          ));
          CONTINUE;
        ELSIF v_base_rev > v_item.revision THEN
          v_rejected_count := v_rejected_count + 1;
          v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
            'sequence', v_seq, 'tweetId', v_tweet_id,
            'status', 'rejected', 'reason', 'invalid_base_revision', 'itemRevision', v_item.revision
          ));
          CONTINUE;
        END IF;
      END IF;

      IF v_item.state = 'removed' THEN
        IF v_op = 'remove' THEN
          v_stale_count := v_stale_count + 1;
          v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
            'sequence', v_seq, 'tweetId', v_tweet_id,
            'status', 'stale_ignored', 'reason', 'already_removed', 'itemRevision', v_item.revision
          ));
          CONTINUE;
        ELSIF v_is_reconcile THEN
          -- Stale reconcile must NEVER resurrect a newer removal: require strictly newer observed_at.
          IF (v_item.removed_at IS NOT NULL AND v_observed_at <= v_item.removed_at)
             OR (v_item.removed_at IS NULL AND v_observed_at <= v_item.observed_at) THEN
            v_stale_count := v_stale_count + 1;
            v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
              'sequence', v_seq, 'tweetId', v_tweet_id,
              'status', 'stale_ignored', 'reason', 'stale_reconcile', 'itemRevision', v_item.revision
            ));
            CONTINUE;
          END IF;
        ELSIF v_op = 'observe' THEN
          v_stale_count := v_stale_count + 1;
          v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
            'sequence', v_seq, 'tweetId', v_tweet_id,
            'status', 'stale_ignored', 'reason', 'removed_precedence', 'itemRevision', v_item.revision
          ));
          CONTINUE;
        ELSIF v_op = 'add'
              AND NOT (v_saved_at IS NOT NULL AND (v_item.removed_at IS NULL OR v_saved_at > v_item.removed_at)) THEN
          v_stale_count := v_stale_count + 1;
          v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
            'sequence', v_seq, 'tweetId', v_tweet_id,
            'status', 'stale_ignored', 'reason', 'removed_precedence', 'itemRevision', v_item.revision
          ));
          CONTINUE;
        END IF;

        -- Restore via newer confirmed add or strictly newer reconcile.
        v_new_state := 'present';
        v_new_saved_at := COALESCE(v_saved_at, v_item.saved_at);
        v_new_removed_at := NULL;
        v_new_observed_at := GREATEST(v_item.observed_at, v_observed_at);
        v_new_position := COALESCE(v_position, v_item.source_position);
        v_new_provenance := CASE WHEN v_is_reconcile THEN 'reconcile' ELSE 'stream' END;
      ELSE
        -- Currently present.
        IF v_op = 'remove' THEN
          v_new_state := 'removed';
          v_new_saved_at := v_item.saved_at;
          v_new_removed_at := COALESCE(v_saved_at, v_observed_at);
          v_new_observed_at := GREATEST(v_item.observed_at, v_observed_at);
          v_new_position := v_item.source_position;
          v_new_provenance := 'stream';
          v_has_removal := true;
        ELSIF v_op = 'add' THEN
          IF v_saved_at IS NOT NULL AND v_item.saved_at IS NULL THEN
            v_new_state := 'present';
            v_new_saved_at := v_saved_at;
            v_new_removed_at := NULL;
            v_new_observed_at := GREATEST(v_item.observed_at, v_observed_at);
            v_new_position := COALESCE(v_position, v_item.source_position);
            v_new_provenance := CASE WHEN v_is_reconcile THEN 'reconcile' ELSE 'stream' END;
          ELSE
            v_stale_count := v_stale_count + 1;
            v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
              'sequence', v_seq, 'tweetId', v_tweet_id,
              'status', 'stale_ignored', 'reason', 'already_present', 'itemRevision', v_item.revision
            ));
            CONTINUE;
          END IF;
        ELSE
          -- observe or reconcile on already-present item: only apply if new date or position fills in.
          IF (v_saved_at IS NOT NULL AND v_item.saved_at IS NULL)
             OR (v_position IS NOT NULL AND v_position IS DISTINCT FROM v_item.source_position) THEN
            IF v_is_reconcile AND v_observed_at <= v_item.observed_at THEN
              v_stale_count := v_stale_count + 1;
              v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
                'sequence', v_seq, 'tweetId', v_tweet_id,
                'status', 'stale_ignored', 'reason', 'stale_reconcile', 'itemRevision', v_item.revision
              ));
              CONTINUE;
            END IF;
            v_new_state := 'present';
            v_new_saved_at := COALESCE(v_item.saved_at, v_saved_at);
            v_new_removed_at := NULL;
            v_new_observed_at := GREATEST(v_item.observed_at, v_observed_at);
            v_new_position := COALESCE(v_position, v_item.source_position);
            v_new_provenance := CASE WHEN v_is_reconcile THEN 'reconcile' ELSE v_item.provenance END;
          ELSE
            v_stale_count := v_stale_count + 1;
            v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
              'sequence', v_seq, 'tweetId', v_tweet_id,
              'status', 'stale_ignored',
              'reason', CASE WHEN v_is_reconcile AND v_observed_at <= v_item.observed_at THEN 'stale_reconcile' ELSE 'duplicate_observation' END,
              'itemRevision', v_item.revision
            ));
            CONTINUE;
          END IF;
        END IF;
      END IF;

      UPDATE private.saved_items AS i
      SET
        state = v_new_state,
        provenance = v_new_provenance,
        saved_at = v_new_saved_at,
        observed_at = v_new_observed_at,
        removed_at = v_new_removed_at,
        source_position = v_new_position,
        generation = v_source.generation,
        revision = v_batch_revision,
        updated_at = now()
      WHERE i.owner_account_id = p_owner_account_id
        AND i.kind = p_kind
        AND i.tweet_id = v_tweet_id;
    END IF;

    v_applied_count := v_applied_count + 1;
    v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
      'sequence', v_seq, 'tweetId', v_tweet_id,
      'status', 'applied', 'reason', NULL, 'itemRevision', v_batch_revision
    ));
    v_applied_events := v_applied_events || jsonb_build_array(jsonb_build_object(
      'sequence', v_seq,
      'operation', v_op,
      'tweetId', v_tweet_id,
      'state', v_new_state,
      'savedAt', v_new_saved_at,
      'observedAt', v_new_observed_at,
      'removedAt', v_new_removed_at,
      'position', v_new_position,
      'reconcile', v_is_reconcile,
      'revision', v_batch_revision
    ));
  END LOOP;

  -- Advance accepted sequence and durable 60s rate-limit counters.
  UPDATE private.saved_devices AS d
  SET
    last_accepted_sequence = v_last_seq,
    sync_window_started_at = v_win_start,
    sync_window_batches = v_win_batches + 1,
    sync_window_events = v_win_events + v_batch_len,
    last_seen_at = now()
  WHERE d.owner_account_id = p_owner_account_id
    AND d.installation_id = p_installation_id
    AND d.kind = p_kind;

  IF v_applied_count > 0 THEN
    v_new_write_revision := v_batch_revision;
    IF v_has_removal THEN
      v_new_removal_revision := v_batch_revision;
    END IF;

    INSERT INTO private.saved_outbox (
      owner_account_id, kind, generation, revision, has_removal, payload
    ) VALUES (
      p_owner_account_id,
      p_kind,
      v_source.generation,
      v_batch_revision,
      v_has_removal,
      jsonb_build_object(
        'action', 'sync_batch',
        'installationId', p_installation_id,
        'events', v_applied_events
      )
    );
  END IF;

  UPDATE private.saved_sources AS s
  SET
    write_revision = v_new_write_revision,
    removal_revision = v_new_removal_revision,
    last_synced_at = now(),
    last_observed_at = CASE
      WHEN v_max_observed_at IS NULL THEN s.last_observed_at
      WHEN s.last_observed_at IS NULL THEN v_max_observed_at
      ELSE GREATEST(s.last_observed_at, v_max_observed_at)
    END,
    backfill_status = COALESCE(p_backfill_status, s.backfill_status),
    updated_at = now()
  WHERE s.owner_account_id = p_owner_account_id
    AND s.kind = p_kind
  RETURNING s.* INTO v_source;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'generation', v_source.generation,
    'kind', p_kind,
    'nextSequence', v_last_seq + 1,
    'writeRevision', v_new_write_revision,
    'removalRevision', v_new_removal_revision,
    'backfillStatus', v_source.backfill_status,
    'appliedCount', v_applied_count,
    'staleCount', v_stale_count,
    'rejectedCount', v_rejected_count,
    'outcomes', v_outcomes
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.saved_delete_data(
  p_owner_user_id uuid,
  p_owner_account_id text,
  p_scope text
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_kinds text[];
  v_kind text;
  v_source private.saved_sources;
  v_new_gen bigint;
  v_deleted_count integer;
  v_revoked_count integer;
  v_outbox_id bigint;
  v_results jsonb := '[]'::jsonb;
BEGIN
  IF p_owner_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid owner user id' USING ERRCODE = '22023';
  END IF;
  IF p_owner_account_id IS NULL OR p_owner_account_id !~ '^[0-9]{1,20}$' THEN
    RAISE EXCEPTION 'Invalid owner account id' USING ERRCODE = '22023';
  END IF;
  IF p_scope IS NULL OR p_scope NOT IN ('like', 'bookmark', 'all') THEN
    RAISE EXCEPTION 'Invalid delete scope' USING ERRCODE = '22023';
  END IF;

  v_kinds := CASE p_scope
    WHEN 'all' THEN ARRAY['like', 'bookmark']
    ELSE ARRAY[p_scope]
  END;

  -- Verify ownership and lock rows for all target kinds before mutating any state.
  FOREACH v_kind IN ARRAY v_kinds LOOP
    v_source := NULL;
    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = v_kind
    FOR UPDATE;

    IF v_source.owner_account_id IS NOT NULL
       AND v_source.owner_user_id IS DISTINCT FROM p_owner_user_id THEN
      RAISE EXCEPTION 'owner_mismatch' USING ERRCODE = '42501';
    END IF;
  END LOOP;

  FOREACH v_kind IN ARRAY v_kinds LOOP
    v_source := NULL;
    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = v_kind
    FOR UPDATE;

    DELETE FROM private.saved_items AS i
    WHERE i.owner_account_id = p_owner_account_id
      AND i.kind = v_kind;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    UPDATE private.saved_devices AS d
    SET
      status = 'revoked',
      revoked_at = now()
    WHERE d.owner_account_id = p_owner_account_id
      AND d.kind = v_kind
      AND d.status = 'active';
    GET DIAGNOSTICS v_revoked_count = ROW_COUNT;

    IF v_source.owner_account_id IS NOT NULL THEN
      v_new_gen := v_source.generation + 1;
      UPDATE private.saved_sources AS s
      SET
        enabled = false,
        paused = false,
        generation = v_new_gen,
        write_revision = 0,
        removal_revision = 0,
        last_synced_at = NULL,
        last_observed_at = NULL,
        backfill_status = 'idle',
        updated_at = now()
      WHERE s.owner_account_id = p_owner_account_id
        AND s.kind = v_kind;
    ELSE
      v_new_gen := 1;
      INSERT INTO private.saved_sources (
        owner_account_id, kind, owner_user_id, enabled, paused,
        generation, write_revision, removal_revision,
        last_synced_at, last_observed_at, backfill_status, updated_at
      ) VALUES (
        p_owner_account_id, v_kind, p_owner_user_id, false, false,
        v_new_gen, 0, 0, NULL, NULL, 'idle', now()
      );
    END IF;

    -- Purge all prior outbox history for this owner/kind so deleted tweet IDs
    -- and installation metadata do not linger after deletion.
    DELETE FROM private.saved_outbox AS o
    WHERE o.owner_account_id = p_owner_account_id
      AND o.kind = v_kind;

    -- Insert a single minimal content-free invalidation row (zero tweet or installation IDs).
    INSERT INTO private.saved_outbox (
      owner_account_id, kind, generation, revision, has_removal, payload
    ) VALUES (
      p_owner_account_id,
      v_kind,
      v_new_gen,
      0,
      true,
      jsonb_build_object(
        'action', 'delete_data',
        'scope', p_scope,
        'generation', v_new_gen
      )
    )
    RETURNING id INTO v_outbox_id;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'kind', v_kind,
      'generation', v_new_gen,
      'writeRevision', 0,
      'removalRevision', 0,
      'deletedItems', v_deleted_count,
      'revokedDevices', v_revoked_count,
      'outboxId', v_outbox_id
    ));
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'scope', p_scope,
    'kinds', v_results
  );
END;
$$;

ALTER FUNCTION private.cleanup_saved_for_deleted_user() OWNER TO postgres;
ALTER FUNCTION public.saved_get_status(text, text, text) OWNER TO postgres;
ALTER FUNCTION public.saved_manage_connection(uuid, text, text, text, text, text) OWNER TO postgres;
ALTER FUNCTION public.saved_apply_sync_batch(text, text, bigint, text, text, jsonb, text) OWNER TO postgres;
ALTER FUNCTION public.saved_delete_data(uuid, text, text) OWNER TO postgres;

REVOKE ALL ON FUNCTION private.cleanup_saved_for_deleted_user() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.saved_get_status(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.saved_manage_connection(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.saved_apply_sync_batch(text, text, bigint, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.saved_delete_data(uuid, text, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.saved_get_status(text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.saved_manage_connection(uuid, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.saved_apply_sync_batch(text, text, bigint, text, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.saved_delete_data(uuid, text, text) TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'readclient') THEN
    REVOKE ALL ON FUNCTION private.cleanup_saved_for_deleted_user() FROM readclient;
    REVOKE ALL ON FUNCTION public.saved_get_status(text, text, text) FROM readclient;
    REVOKE ALL ON FUNCTION public.saved_manage_connection(uuid, text, text, text, text, text) FROM readclient;
    REVOKE ALL ON FUNCTION public.saved_apply_sync_batch(text, text, bigint, text, text, jsonb, text) FROM readclient;
    REVOKE ALL ON FUNCTION public.saved_delete_data(uuid, text, text) FROM readclient;
  END IF;
END;
$$;

COMMENT ON FUNCTION private.cleanup_saved_for_deleted_user() IS 'BEFORE DELETE trigger on auth.users that removes all private.saved_outbox, saved_items, saved_devices, and saved_sources rows owned by the deleted user.';
COMMENT ON FUNCTION public.saved_get_status(text, text, text) IS 'Returns per-kind private Saved source status and purgeStatus. Exposes current generation, checkpoints, and purge state only to website sessions (p_installation_id IS NULL) or active installations at the current generation with a matching binding_sha256. service_role only.';
COMMENT ON FUNCTION public.saved_manage_connection(uuid, text, text, text, text, text) IS 'Manages connect, pause, resume, and disconnect for private Saved sources and installation bindings. Disconnect revokes active devices without bumping generation so retained data stays readable on reconnect. service_role only.';
COMMENT ON FUNCTION public.saved_apply_sync_batch(text, text, bigint, text, text, jsonb, text) IS 'Applies an ordered, idempotent private Saved sync batch with installation/binding/generation/consent validation, durable 60s window throttling, per-item baseRevision conflict checks, removal precedence with timestamp+revision-checked reconcile, optional backfill_status updates, and atomic outbox insert. service_role only.';
COMMENT ON FUNCTION public.saved_delete_data(uuid, text, text) IS 'Atomically deletes private Saved items and prior outbox history for a scope (like, bookmark, all), revokes active installations, bumps generation, resets revisions, and enqueues a minimal content-free invalidation row. service_role only.';
