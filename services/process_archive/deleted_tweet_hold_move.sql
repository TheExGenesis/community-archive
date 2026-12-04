-- The hold move: the exact statements the archive processor runs as
-- ca_tweet_hold_mover after it has written the deletion tombstones
-- (tombstoneTweets in website services/process_archive/archive_clickhouse.ts)
-- and before it marks the purge request completed. README "Processor
-- contract" has the rules; this file is the source of truth for the SQL and
-- is executed verbatim by scratch-test.sh.
--
-- One query parameter, always the same value within a run:
--   {batch:Array(Tuple(UInt64, UInt64, String, String))}
--   = [(account_id, tweet_id, request_id, reason), ...]
--   account_id: the requesting member (the author); tweet_id: a tweet the
--   request names; request_id: private.archive_clickhouse_graph_purge.id as
--   text; reason: 'delete_own_tweets' or 'operator_backfill'.
--   Over HTTP: param_batch=[(123,456,'789','delete_own_tweets'),...]
--
-- Run the steps in file order, each as one HTTP request, stopping at the first
-- error or failed check. Every step is safe to repeat after a crash at any
-- point: (a) and (c) and (e) only read, (b) skips rows already held, (d)
-- deletes only rows that are held, and the derived-copy steps are
-- idempotent. On any failure leave the request pending; the next run repeats
-- the whole sequence.
--
-- "-- step:" lines delimit statements for scratch-test.sh. Keep one statement
-- per step.

-- step: a_not_tombstoned
-- (a) Pairs whose latest content or analytics version (argMax by
-- (observed_at, source, event_id), as every reader orders them) is not a
-- tombstone. Expected: no rows. Any row means the tweet is live again
-- (re-ingested after the tombstone, or the tombstone write failed): leave
-- those pairs out of the batch, keep their request pending and rerun
-- tombstoneTweets first. A pair with no rows at all in ClickHouse is not
-- listed; it has nothing to hold and steps (b)-(e) are no-ops for it.
-- (Aliases must not reuse a column name: the filter would bind to the text.)
SELECT toString(account_id) AS author_id_text, toString(tweet_id) AS tweet_id_text, 'tweet_content_versions' AS source_table
FROM community_archive.tweet_content_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
GROUP BY account_id, tweet_id
HAVING argMax(is_tombstone, (observed_at, source, event_id)) = 0
UNION ALL
SELECT toString(account_id), toString(tweet_id), 'tweet_analytics_versions'
FROM community_archive.tweet_analytics_versions
WHERE (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
GROUP BY account_id, tweet_id
HAVING argMax(is_tombstone, (observed_at, source, event_id)) = 0
FORMAT TSV;

-- step: b_copy_content
-- (b) Copy every non-tombstone content version of these tweets by this author
-- into the hold, skipping rows already held (same row_hash).
INSERT INTO community_archive_private.deleted_tweet_hold
    (tweet_id, account_id, source_table, row_source, row_event_id, row_observed_at, row_json, row_hash, reason, request_id)
SELECT v.tweet_id, v.account_id, 'tweet_content_versions', v.source, v.event_id, v.observed_at,
       v.row_json, sipHash64(v.row_json), r.reason, r.request_id
FROM
(
    SELECT tweet_id, account_id, source, event_id, observed_at, formatRowNoNewline('JSONEachRow', *) AS row_json
    FROM community_archive.tweet_content_versions
    WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND is_tombstone = 0
) AS v
INNER JOIN
(
    SELECT b.1 AS account_id, b.2 AS tweet_id, b.3 AS request_id, b.4 AS reason
    FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b)
    LIMIT 1 BY account_id, tweet_id
) AS r ON r.account_id = v.account_id AND r.tweet_id = v.tweet_id
WHERE (v.tweet_id, sipHash64(v.row_json)) NOT IN
(
    SELECT tweet_id, row_hash FROM community_archive_private.deleted_tweet_hold
    WHERE source_table = 'tweet_content_versions'
      AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
);

-- step: b_copy_engagement
-- tweet_engagement_observations has no author column: the batch's (a)-checked
-- pairs decide the tweets. Every row except the deletion tombstone
-- (source 'member_tweet_deletion', zero counts) is copied.
INSERT INTO community_archive_private.deleted_tweet_hold
    (tweet_id, account_id, source_table, row_source, row_event_id, row_observed_at, row_json, row_hash, reason, request_id)
SELECT v.tweet_id, r.account_id, 'tweet_engagement_observations', v.source, v.event_id, v.observed_at,
       v.row_json, sipHash64(v.row_json), r.reason, r.request_id
FROM
(
    SELECT tweet_id, source, event_id, observed_at, formatRowNoNewline('JSONEachRow', *) AS row_json
    FROM community_archive.tweet_engagement_observations
    WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND source != 'member_tweet_deletion'
) AS v
INNER JOIN
(
    SELECT b.1 AS account_id, b.2 AS tweet_id, b.3 AS request_id, b.4 AS reason
    FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b)
    LIMIT 1 BY tweet_id
) AS r ON r.tweet_id = v.tweet_id
WHERE (v.tweet_id, sipHash64(v.row_json)) NOT IN
(
    SELECT tweet_id, row_hash FROM community_archive_private.deleted_tweet_hold
    WHERE source_table = 'tweet_engagement_observations'
      AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
);

-- step: b_copy_analytics
INSERT INTO community_archive_private.deleted_tweet_hold
    (tweet_id, account_id, source_table, row_source, row_event_id, row_observed_at, row_json, row_hash, reason, request_id)
SELECT v.tweet_id, v.account_id, 'tweet_analytics_versions', v.source, v.event_id, v.observed_at,
       v.row_json, sipHash64(v.row_json), r.reason, r.request_id
FROM
(
    SELECT tweet_id, account_id, source, event_id, observed_at, formatRowNoNewline('JSONEachRow', *) AS row_json
    FROM community_archive.tweet_analytics_versions
    WHERE (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND is_tombstone = 0
) AS v
INNER JOIN
(
    SELECT b.1 AS account_id, b.2 AS tweet_id, b.3 AS request_id, b.4 AS reason
    FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b)
    LIMIT 1 BY account_id, tweet_id
) AS r ON r.account_id = v.account_id AND r.tweet_id = v.tweet_id
WHERE (v.tweet_id, sipHash64(v.row_json)) NOT IN
(
    SELECT tweet_id, row_hash FROM community_archive_private.deleted_tweet_hold
    WHERE source_table = 'tweet_analytics_versions'
      AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
);

-- step: c_unheld
-- (c) Rows step (d) would delete that are not in the hold, by version identity
-- (tweet_id, source, event_id, observed_at). Expected: three rows, every
-- count 0. A non-zero count means a version arrived after (b): rerun from (a).
SELECT 'tweet_content_versions' AS source_table, count() AS unheld
FROM community_archive.tweet_content_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND is_tombstone = 0
  AND (tweet_id, source, event_id, observed_at) NOT IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'tweet_content_versions'
        AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
UNION ALL
SELECT 'tweet_engagement_observations', count()
FROM community_archive.tweet_engagement_observations
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND source != 'member_tweet_deletion'
  AND (tweet_id, source, event_id, observed_at) NOT IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'tweet_engagement_observations'
        AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
UNION ALL
SELECT 'tweet_analytics_versions', count()
FROM community_archive.tweet_analytics_versions
WHERE (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND is_tombstone = 0
  AND (tweet_id, source, event_id, observed_at) NOT IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'tweet_analytics_versions'
        AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
FORMAT TSV;

-- step: d_delete_content
-- (d) Delete exactly the held versions. ALTER TABLE ... DELETE, synchronous:
-- the parts holding them are rewritten, so the bytes are gone from the live
-- table when the statement returns (README "Delete method"). A version that
-- arrived after (b) is not held and is not deleted; step (e) then fails.
ALTER TABLE community_archive.tweet_content_versions DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND is_tombstone = 0
  AND (tweet_id, source, event_id, observed_at) IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'tweet_content_versions'
        AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
SETTINGS mutations_sync = 2;

-- step: d_delete_engagement
ALTER TABLE community_archive.tweet_engagement_observations DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND source != 'member_tweet_deletion'
  AND (tweet_id, source, event_id, observed_at) IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'tweet_engagement_observations'
        AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
SETTINGS mutations_sync = 2;

-- step: d_delete_analytics
ALTER TABLE community_archive.tweet_analytics_versions DELETE
WHERE (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND is_tombstone = 0
  AND (tweet_id, source, event_id, observed_at) IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'tweet_analytics_versions'
        AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
SETTINGS mutations_sync = 2;

-- step: d_current_refresh_content
-- Derived copy tweet_current (ops/clickhouse-tweet-current). Its capture
-- views see inserts only, so its unmerged partial rows still carry the old
-- body. First append the state rebuilt from the version tables (now only
-- tombstones for these tweets), so a reader never sees the tweet without its
-- tombstone; then delete every partial row that still carries text, reply
-- fields or non-zero counts. Same SQL as refresh-ids.sql, without its
-- lightweight DELETE.
INSERT INTO community_archive_serving.tweet_current (tweet_id, head, created, body, content_versions)
SELECT
    tweet_id,
    max((is_tombstone, observed_at, toString(source), event_id, account_id, reply_to_tweet_id, reply_to_user_id,
        reply_to_username)),
    max((toUInt8(is_tombstone = 0), observed_at, toString(source), event_id, created_at)),
    max((is_tombstone, toUInt64(lengthUTF8(full_text)), observed_at, toString(source), event_id, full_text)),
    toUInt64(count())
FROM community_archive.tweet_content_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
GROUP BY tweet_id;

-- step: d_current_refresh_engagement
INSERT INTO community_archive_serving.tweet_current (tweet_id, engagement)
SELECT
    tweet_id,
    max((observed_at, toString(source), event_id, favorite_count, retweet_count))
FROM community_archive.tweet_engagement_observations
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
GROUP BY tweet_id;

-- step: d_current_refresh_analytics
INSERT INTO community_archive_serving.tweet_current (tweet_id, body, analytics_observed_at)
SELECT
    tweet_id,
    max((toUInt8(0), toUInt64(if(is_tombstone = 1, 0, lengthUTF8(full_text))), observed_at, toString(source),
        event_id, if(is_tombstone = 1, '', full_text))),
    max(observed_at)
FROM community_archive.tweet_analytics_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
GROUP BY tweet_id;

-- step: d_current_delete
ALTER TABLE community_archive_serving.tweet_current DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (tupleElement(body, 'full_text') != ''
       OR tupleElement(head, 'reply_to_tweet_id') IS NOT NULL
       OR tupleElement(head, 'reply_to_user_id') IS NOT NULL
       OR tupleElement(head, 'reply_to_username') IS NOT NULL
       OR tupleElement(engagement, 'favorite_count') > 0
       OR tupleElement(engagement, 'retweet_count') > 0)
SETTINGS mutations_sync = 2;

-- step: d_latest_delete
-- Derived copy tweet_latest (ops/clickhouse-tweet-serving): the refresher
-- appends a content-free row within 10 minutes of the tombstone, but the old
-- row stays in the part until a merge or the weekly rebuild.
ALTER TABLE community_archive_serving.tweet_latest DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND is_tombstone = 0
SETTINGS mutations_sync = 2;

-- step: d_bangers_delete
-- Derived copy banger_rankings (ops/clickhouse-bangers): the incremental run
-- only recomputes tweets quoted again, so a deleted banger keeps its row and
-- its text (and is served) until the next full rebuild.
ALTER TABLE community_archive.banger_rankings DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
SETTINGS mutations_sync = 2;

-- step: d_bangers_next_delete
-- The previous generation after a full rebuild (EXCHANGE TABLES).
ALTER TABLE community_archive.banger_rankings_next DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
SETTINGS mutations_sync = 2;

-- step: e_remaining
-- (e) Nothing content-bearing is left outside the hold. Expected: seven rows,
-- every count 0. Otherwise keep the request pending and rerun from (a).
SELECT 'tweet_content_versions' AS object, count() AS remaining
FROM community_archive.tweet_content_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND is_tombstone = 0
UNION ALL
SELECT 'tweet_engagement_observations', count()
FROM community_archive.tweet_engagement_observations
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND source != 'member_tweet_deletion'
UNION ALL
SELECT 'tweet_analytics_versions', count()
FROM community_archive.tweet_analytics_versions
WHERE (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND is_tombstone = 0
UNION ALL
SELECT 'tweet_current', count()
FROM community_archive_serving.tweet_current
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (tupleElement(body, 'full_text') != ''
       OR tupleElement(head, 'reply_to_tweet_id') IS NOT NULL
       OR tupleElement(head, 'reply_to_user_id') IS NOT NULL
       OR tupleElement(head, 'reply_to_username') IS NOT NULL
       OR tupleElement(engagement, 'favorite_count') > 0
       OR tupleElement(engagement, 'retweet_count') > 0)
UNION ALL
SELECT 'tweet_latest', count()
FROM community_archive_serving.tweet_latest
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND is_tombstone = 0
UNION ALL
SELECT 'banger_rankings', count()
FROM community_archive.banger_rankings
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
UNION ALL
SELECT 'banger_rankings_next', count()
FROM community_archive.banger_rankings_next
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
FORMAT TSV;
