-- The deleted-tweet hold: the exact statements the archive processor runs as
-- ca_tweet_hold_mover. README "Processor contract" has the rules and the two
-- step sequences; this file is the source of truth for the SQL and is
-- executed verbatim by scratch-test.sh.
--
--   hold (per request, BEFORE tombstoneTweets writes anything; inserts
--   only, seconds):
--     a_ownership, b_copy_content, b_copy_engagement, b_copy_analytics,
--     b_copy_liked, b_copy_enriched, c_unheld
--   It must come first: tweet_analytics_versions (ORDER BY account_id,
--   tweet_id) and liked_tweet_versions (ORDER BY tweet_id) are
--   ReplacingMergeTree, so a merge after the tombstone discards the live row
--   it replaces. If the hold is still incomplete 10 minutes after the request
--   was first picked up, tombstone anyway and record hold_incomplete
--   (README "Processor contract").
--   then tombstoneTweets (the processor's own write), then
--   unserve (per request, right after tombstoneTweets; inserts only, seconds):
--     a_ownership, a_not_tombstoned, u_liked_tombstone, u_bangers_blank,
--     s_served
--   purge (batched: every due request in one batch, at most once a day;
--   b_copy_* again hold anything that appeared since the hold phase):
--     p_preflight, a_ownership, a_not_tombstoned,
--     b_copy_content, b_copy_engagement, b_copy_analytics, b_copy_liked,
--     b_copy_enriched, c_unheld,
--     d_delete_content, d_delete_engagement, d_delete_analytics,
--     d_delete_liked, d_delete_enriched,
--     r_current_content, r_current_engagement, r_current_analytics,
--     d_current_delete, d_bangers_delete, d_bangers_next_delete,
--     e_remaining
--   Run p_preflight again before every d_ step (each is a mutation); issue
--   the d_ step only when its first column (unfinished_mutations) is 0.
--
-- One query parameter, always the same value within a run:
--   {batch:Array(Tuple(UInt64, UInt64, String, String))}
--   = [(account_id, tweet_id, request_id, reason), ...]
--   account_id: the requesting member; tweet_id: a tweet the request names;
--   request_id: private.archive_clickhouse_graph_purge.id as text; reason:
--   'delete_own_tweets' or 'operator_backfill'.
--   Over HTTP: param_batch=[(123,456,'789','delete_own_tweets'),...]
--
-- Ownership. The website accepts tweet ids PostgreSQL cannot check, so every
-- statement acts only on owned tweets, decided inside the statement by the
-- same predicate (the "owned tweet" block, identical everywhere): tweet X
-- named by requester A is owned when
--   - A is named as X's author at least once: a tweet_content_versions row
--     of X (live or tombstone), a liked_tweet_versions row whose
--     author_account_id is A, or a held row of either table, and
--   - no other account is seen as X's author: account_id of every live
--     tweet_content_versions and tweet_analytics_versions row, every held
--     row of those two tables and of liked_tweet_versions, and every non-null
--     liked_tweet_versions.author_account_id, and
--   - no other account in the same batch names X.
-- The move never changes that evidence (it moves rows into the hold with
-- their author, and deletes liked rows only of owned tweets; a liked row is
-- held under the requester), so a rerun decides the same. A tweet known only
-- through likes (no content row) is owned this way too; the content,
-- analytics, current, banger and enriched steps then simply find nothing. a_ownership reports every pair as owned, not_owned or
-- absent; nothing touches a pair that is not owned. (Plain IN/NOT IN
-- subqueries: ClickHouse 26.6 rejects UNION inside a mutation's subquery.)
--
-- Every step is safe to repeat after a crash at any point. On any failure
-- leave the request pending; the next run repeats the whole sequence.
--
-- "-- step:" lines delimit statements for scratch-test.sh. Keep one statement
-- per step.

-- step: a_ownership
-- One row per distinct (requester, tweet) pair: owned (proceed); not_owned
-- (another author is seen, the requester is never named as author, or another
-- account in the batch names the same tweet: mark the pair not-owned and do
-- not retry it; nothing was or will be touched); absent (no author seen at
-- all: nothing in ClickHouse to hold; complete it).
SELECT toString(r.1) AS requester_text, toString(r.2) AS tweet_text,
       multiIf(( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
           (r.2 IN (SELECT tweet_id FROM community_archive.tweet_content_versions
               WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
            OR r.2 IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
               WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
                 AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
            OR r.2 IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
               WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
                 AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
           AND r.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
               WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
           AND r.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
               WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
           AND r.2 NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
               WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
                 AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
           AND r.2 NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
               WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
                 AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
           AND r.2 NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
       ), 'owned',
               r.2 IN (SELECT tweet_id FROM community_archive.tweet_content_versions WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}))
               OR r.2 IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}))
               OR r.2 IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
                   WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions'))
               OR r.2 IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
                   WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL), 'not_owned',
               'absent') AS status
FROM (SELECT DISTINCT arrayJoin(arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})) AS r)
ORDER BY r.1, r.2
FORMAT TSV;

-- step: a_not_tombstoned
-- Owned pairs whose latest content or analytics version (argMax by
-- (observed_at, source, event_id), as every reader orders them) is not a
-- tombstone. Expected: no rows. Any row means the tweet is live again
-- (re-ingested after the tombstone, or the tombstone write failed): leave
-- those pairs out of the batch, keep their request pending and rerun
-- tombstoneTweets first.
-- (Aliases must not reuse a column name: the filter would bind to the alias.)
SELECT toString(account_id) AS author_id_text, toString(tweet_id) AS tweet_id_text, 'tweet_content_versions' AS source_table
FROM community_archive.tweet_content_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
GROUP BY account_id, tweet_id
HAVING argMax(is_tombstone, (observed_at, source, event_id)) = 0
UNION ALL
SELECT toString(account_id), toString(tweet_id), 'tweet_analytics_versions'
FROM community_archive.tweet_analytics_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
GROUP BY account_id, tweet_id
HAVING argMax(is_tombstone, (observed_at, source, event_id)) = 0
FORMAT TSV;

-- step: u_liked_tombstone
-- Unserve liked-tweet text: append a content-free tombstone that outranks
-- every earlier version of the tweet (readers take the tuple argMax by
-- (observed_at, source, event_id); the gateway then returns no text and no
-- author). Same shape as the archive processor's own like tombstones; the
-- event id is tweet_purge:<request_id>:liked_tweet:<tweet_id>. Only for owned
-- tweets whose current version is live or carries text; a rerun adds
-- nothing.
INSERT INTO community_archive.liked_tweet_versions
    (tweet_id, author_account_id, full_text, is_tombstone, source, event_id, observed_at)
SELECT l.tweet_id, NULL, '', 1, 'member_tweet_deletion',
       concat('tweet_purge:', r.request_id, ':liked_tweet:', toString(l.tweet_id)),
       greatest(now64(3, 'UTC'), l.max_observed + toIntervalMillisecond(1))
FROM
(
    SELECT tweet_id, argMax(tuple(is_tombstone, full_text), (observed_at, source, event_id)) AS current_version,
           max(observed_at) AS max_observed
    FROM community_archive.liked_tweet_versions
    WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
    GROUP BY tweet_id
    HAVING tupleElement(current_version, 1) = 0 OR tupleElement(current_version, 2) != ''
) AS l
INNER JOIN (
    SELECT b.1 AS account_id, b.2 AS tweet_id, b.3 AS request_id, b.4 AS reason
    FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b)
    WHERE ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
        (b.2 IN (SELECT tweet_id FROM community_archive.tweet_content_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
         OR b.2 IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
              AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
         OR b.2 IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
              AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
              AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
              AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
    )
    LIMIT 1 BY tweet_id
) AS r ON r.tweet_id = l.tweet_id;

-- step: u_bangers_blank
-- Unserve a ranked banger: banger_rankings is ReplacingMergeTree(refreshed_at)
-- ORDER BY tweet_id and every reader uses FINAL with active = 1, so a newer
-- row with active = 0 and no text replaces it at once. Only for owned tweets
-- whose newest row is not already this blank row (quote_count 0, active 0).
-- banger_rankings_next is not served (staging and the previous generation);
-- purge deletes its rows.
INSERT INTO community_archive.banger_rankings
    (tweet_id, quote_count, quoting_accounts, self_quotes_removed, account_id, created_at, full_text,
     favorite_count, retweet_count, username, display_name, avatar_media_url, active, refreshed_at)
SELECT tweet_id, 0, 0, 0, argMax(account_id, refreshed_at), argMax(created_at, refreshed_at), '',
       0, 0, '', '', '', 0, greatest(now64(3, 'UTC'), max(refreshed_at) + toIntervalMillisecond(1))
FROM community_archive.banger_rankings
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
GROUP BY tweet_id
HAVING argMax(active, refreshed_at) = 1 OR argMax(quote_count, refreshed_at) > 0;

-- step: s_served
-- End of unserve: what readers would still serve for owned tweets. Expected:
-- four rows, every count 0. tweet_latest is not listed: its refresher
-- replaces the row within 10 minutes of the tombstone (purge's e_remaining
-- checks it).
SELECT 'content_or_analytics_live' AS object, count() AS served
FROM
(
    SELECT tweet_id FROM community_archive.tweet_content_versions
    WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
          (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
           OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
                AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
           OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
                AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
                AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
                AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
      )
    GROUP BY tweet_id
    HAVING argMax(is_tombstone, (observed_at, source, event_id)) = 0
)
UNION ALL
SELECT 'tweet_current', count()
FROM
(
    SELECT tweet_id FROM community_archive_serving.tweet_current
    WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
          (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
           OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
                AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
           OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
                AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
                AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
                AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
      )
    GROUP BY tweet_id
    HAVING tupleElement(max(head), 'is_tombstone') = 0 OR tupleElement(max(body), 'full_text') != ''
)
UNION ALL
SELECT 'liked_tweet_versions', count()
FROM
(
    SELECT tweet_id FROM community_archive.liked_tweet_versions
    WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
          (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
           OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
                AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
           OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
                AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
                AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
                AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
      )
    GROUP BY tweet_id
    HAVING argMax(tuple(is_tombstone, full_text), (observed_at, source, event_id)) != tuple(toUInt8(1), '')
)
UNION ALL
SELECT 'banger_rankings', count()
FROM
(
    SELECT tweet_id FROM community_archive.banger_rankings
    WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
          (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
           OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
                AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
           OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
                AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
                AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
              WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
                AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
          AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
      )
    GROUP BY tweet_id
    HAVING argMax(active, refreshed_at) = 1
)
FORMAT TSV;

-- step: p_preflight
-- Run before purge and again before every d_ step. One row:
-- unfinished_mutations (not done, on any table the move mutates),
-- failing_mutations (of those, with a fail reason), free_bytes (least free
-- space of any disk), ok (no unfinished mutation and at least 40 GiB free:
-- required before purge starts). Issue a d_ step only when
-- unfinished_mutations = 0. A mutation outlives its HTTP request: after a
-- timeout or a dropped connection never re-send the d_ step; poll this step
-- every 30 s until unfinished_mutations = 0, then rerun the whole purge
-- sequence. A failing mutation does not finish on its own: stop and page the
-- operator (KILL MUTATION is an operator decision).
SELECT
    countIf(NOT is_done) AS unfinished_mutations,
    countIf(NOT is_done AND latest_fail_reason != '') AS failing_mutations,
    (SELECT min(free_space) FROM system.disks) AS free_bytes,
    toUInt8(unfinished_mutations = 0 AND free_bytes >= 42949672960) AS ok -- 40 GiB
FROM system.mutations
WHERE (database, table) IN (
    ('community_archive', 'tweet_content_versions'), ('community_archive', 'tweet_engagement_observations'),
    ('community_archive', 'tweet_analytics_versions'), ('community_archive', 'liked_tweet_versions'),
    ('community_archive', 'enriched_tweets'), ('community_archive_serving', 'tweet_current'),
    ('community_archive', 'banger_rankings'), ('community_archive', 'banger_rankings_next'))
FORMAT TSV;

-- step: b_copy_content
-- (b) Copy every non-tombstone content version of owned tweets into the
-- hold, skipping rows already held (same row_hash).
INSERT INTO community_archive_private.deleted_tweet_hold
    (tweet_id, account_id, source_table, row_source, row_event_id, row_observed_at, row_json, row_hash, reason, request_id)
SELECT v.tweet_id, v.account_id, 'tweet_content_versions', v.source, v.event_id, v.observed_at,
       v.row_json, sipHash64(v.row_json), r.reason, r.request_id
FROM
(
    SELECT tweet_id, account_id, source, event_id, observed_at, formatRowNoNewline('JSONEachRow', *) AS row_json
    FROM community_archive.tweet_content_versions
    WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND is_tombstone = 0
) AS v
INNER JOIN (
    SELECT b.1 AS account_id, b.2 AS tweet_id, b.3 AS request_id, b.4 AS reason
    FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b)
    WHERE ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
        (b.2 IN (SELECT tweet_id FROM community_archive.tweet_content_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
         OR b.2 IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
              AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
         OR b.2 IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
              AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
              AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
              AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
    )
    LIMIT 1 BY tweet_id
) AS r ON r.account_id = v.account_id AND r.tweet_id = v.tweet_id
WHERE (v.tweet_id, sipHash64(v.row_json)) NOT IN
(
    SELECT tweet_id, row_hash FROM community_archive_private.deleted_tweet_hold
    WHERE source_table = 'tweet_content_versions' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
);

-- step: b_copy_engagement
-- tweet_engagement_observations has no author column: owned tweets decide.
-- Every row except the deletion tombstone (source 'member_tweet_deletion',
-- zero counts) is copied.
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
INNER JOIN (
    SELECT b.1 AS account_id, b.2 AS tweet_id, b.3 AS request_id, b.4 AS reason
    FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b)
    WHERE ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
        (b.2 IN (SELECT tweet_id FROM community_archive.tweet_content_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
         OR b.2 IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
              AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
         OR b.2 IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
              AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
              AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
              AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
    )
    LIMIT 1 BY tweet_id
) AS r ON r.tweet_id = v.tweet_id
WHERE (v.tweet_id, sipHash64(v.row_json)) NOT IN
(
    SELECT tweet_id, row_hash FROM community_archive_private.deleted_tweet_hold
    WHERE source_table = 'tweet_engagement_observations' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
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
    WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND is_tombstone = 0
) AS v
INNER JOIN (
    SELECT b.1 AS account_id, b.2 AS tweet_id, b.3 AS request_id, b.4 AS reason
    FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b)
    WHERE ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
        (b.2 IN (SELECT tweet_id FROM community_archive.tweet_content_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
         OR b.2 IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
              AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
         OR b.2 IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
              AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
              AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
              AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
    )
    LIMIT 1 BY tweet_id
) AS r ON r.account_id = v.account_id AND r.tweet_id = v.tweet_id
WHERE (v.tweet_id, sipHash64(v.row_json)) NOT IN
(
    SELECT tweet_id, row_hash FROM community_archive_private.deleted_tweet_hold
    WHERE source_table = 'tweet_analytics_versions' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
);

-- step: b_copy_liked
-- Liked-tweet versions of owned tweets that carry content: live (author and
-- text) or with text. Content-free tombstones (the archive processor's own,
-- and u_liked_tombstone's) stay.
INSERT INTO community_archive_private.deleted_tweet_hold
    (tweet_id, account_id, source_table, row_source, row_event_id, row_observed_at, row_json, row_hash, reason, request_id)
SELECT v.tweet_id, r.account_id, 'liked_tweet_versions', v.source, v.event_id, v.observed_at,
       v.row_json, sipHash64(v.row_json), r.reason, r.request_id
FROM
(
    SELECT tweet_id, source, event_id, observed_at, formatRowNoNewline('JSONEachRow', *) AS row_json
    FROM community_archive.liked_tweet_versions
    WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND (is_tombstone = 0 OR full_text != '')
) AS v
INNER JOIN (
    SELECT b.1 AS account_id, b.2 AS tweet_id, b.3 AS request_id, b.4 AS reason
    FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b)
    WHERE ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
        (b.2 IN (SELECT tweet_id FROM community_archive.tweet_content_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
         OR b.2 IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
              AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
         OR b.2 IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
              AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
              AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
              AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
    )
    LIMIT 1 BY tweet_id
) AS r ON r.tweet_id = v.tweet_id
WHERE (v.tweet_id, sipHash64(v.row_json)) NOT IN
(
    SELECT tweet_id, row_hash FROM community_archive_private.deleted_tweet_hold
    WHERE source_table = 'liked_tweet_versions' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
);

-- step: b_copy_enriched
-- The frozen enriched_tweets snapshot (String ids, no version columns, no
-- writers). Held with row_source '', row_event_id '' and row_observed_at =
-- created_at; (tweet_id, row_observed_at) is the identity d_delete_enriched
-- removes.
INSERT INTO community_archive_private.deleted_tweet_hold
    (tweet_id, account_id, source_table, row_source, row_event_id, row_observed_at, row_json, row_hash, reason, request_id)
SELECT v.tweet_uint, r.account_id, 'enriched_tweets', '', '', v.created_at,
       v.row_json, sipHash64(v.row_json), r.reason, r.request_id
FROM
(
    SELECT toUInt64(account_id) AS account_uint, toUInt64(tweet_id) AS tweet_uint, created_at,
           formatRowNoNewline('JSONEachRow', *) AS row_json
    FROM community_archive.enriched_tweets
    WHERE account_id IN arrayMap(b -> toString(b.1), {batch:Array(Tuple(UInt64, UInt64, String, String))})
      AND tweet_id IN arrayMap(b -> toString(b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
) AS v
INNER JOIN (
    SELECT b.1 AS account_id, b.2 AS tweet_id, b.3 AS request_id, b.4 AS reason
    FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b)
    WHERE ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
        (b.2 IN (SELECT tweet_id FROM community_archive.tweet_content_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
         OR b.2 IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
              AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
         OR b.2 IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
              AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
              AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
            WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
              AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
        AND b.2 NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
    )
    LIMIT 1 BY tweet_id
) AS r ON r.account_id = v.account_uint AND r.tweet_id = v.tweet_uint
WHERE (v.tweet_uint, sipHash64(v.row_json)) NOT IN
(
    SELECT tweet_id, row_hash FROM community_archive_private.deleted_tweet_hold
    WHERE source_table = 'enriched_tweets' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
);

-- step: c_unheld
-- (c) Content-bearing rows of owned tweets that are not in the hold.
-- Expected: five rows, every count 0. In the hold phase, non-zero means the
-- hold is incomplete: rerun the hold phase (bounded, README "Processor
-- contract"). In purge, a version arrived after (b): rerun from p_preflight.
SELECT 'tweet_content_versions' AS source_table, count() AS unheld
FROM community_archive.tweet_content_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND is_tombstone = 0
  AND (tweet_id, source, event_id, observed_at) NOT IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'tweet_content_versions' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
UNION ALL
SELECT 'tweet_engagement_observations', count()
FROM community_archive.tweet_engagement_observations
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND source != 'member_tweet_deletion'
  AND (tweet_id, source, event_id, observed_at) NOT IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'tweet_engagement_observations' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
UNION ALL
SELECT 'tweet_analytics_versions', count()
FROM community_archive.tweet_analytics_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND is_tombstone = 0
  AND (tweet_id, source, event_id, observed_at) NOT IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'tweet_analytics_versions' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
UNION ALL
SELECT 'liked_tweet_versions', count()
FROM community_archive.liked_tweet_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND (is_tombstone = 0 OR full_text != '')
  AND (tweet_id, source, event_id, observed_at) NOT IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'liked_tweet_versions' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
UNION ALL
SELECT 'enriched_tweets', count()
FROM community_archive.enriched_tweets
WHERE account_id IN arrayMap(b -> toString(b.1), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND tweet_id IN arrayMap(b -> toString(b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (toUInt64(account_id), toUInt64(tweet_id)) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (toUInt64(tweet_id) IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR toUInt64(tweet_id) IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR toUInt64(tweet_id) IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND toUInt64(tweet_id) NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND toUInt64(tweet_id) NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND toUInt64(tweet_id) NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND toUInt64(tweet_id) NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND toUInt64(tweet_id) NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND (toUInt64(tweet_id), sipHash64(formatRowNoNewline('JSONEachRow', *))) NOT IN
  (
      SELECT tweet_id, row_hash FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'enriched_tweets' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
FORMAT TSV;

-- step: d_delete_content
-- (d) Delete exactly the held versions of owned tweets. ALTER TABLE ...
-- DELETE, synchronous: the parts holding them are rewritten, so the bytes are
-- gone from the live table when the statement returns (README "Delete
-- method"). A version that arrived after (b) is not held and is not deleted;
-- (e) then fails.
ALTER TABLE community_archive.tweet_content_versions DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND is_tombstone = 0
  AND (tweet_id, source, event_id, observed_at) IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'tweet_content_versions' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
SETTINGS mutations_sync = 2;

-- step: d_delete_engagement
ALTER TABLE community_archive.tweet_engagement_observations DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND source != 'member_tweet_deletion'
  AND (tweet_id, source, event_id, observed_at) IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'tweet_engagement_observations' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
SETTINGS mutations_sync = 2;

-- step: d_delete_analytics
ALTER TABLE community_archive.tweet_analytics_versions DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND is_tombstone = 0
  AND (tweet_id, source, event_id, observed_at) IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'tweet_analytics_versions' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
SETTINGS mutations_sync = 2;

-- step: d_delete_liked
ALTER TABLE community_archive.liked_tweet_versions DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND (is_tombstone = 0 OR full_text != '')
  AND (tweet_id, source, event_id, observed_at) IN
  (
      SELECT tweet_id, row_source, row_event_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'liked_tweet_versions' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
SETTINGS mutations_sync = 2;

-- step: d_delete_enriched
ALTER TABLE community_archive.enriched_tweets DELETE
WHERE account_id IN arrayMap(b -> toString(b.1), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND tweet_id IN arrayMap(b -> toString(b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (toUInt64(account_id), toUInt64(tweet_id)) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (toUInt64(tweet_id) IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR toUInt64(tweet_id) IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR toUInt64(tweet_id) IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND toUInt64(tweet_id) NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND toUInt64(tweet_id) NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND toUInt64(tweet_id) NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND toUInt64(tweet_id) NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND toUInt64(tweet_id) NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND (toUInt64(tweet_id), created_at) IN
  (
      SELECT tweet_id, row_observed_at FROM community_archive_private.deleted_tweet_hold
      WHERE source_table = 'enriched_tweets' AND tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  )
SETTINGS mutations_sync = 2;

-- step: r_current_content
-- Derived copy tweet_current (ops/clickhouse-tweet-current), an
-- AggregatingMergeTree that readers always aggregate with max: the captured
-- tombstone already outranks the old partial rows, so nothing is served, but
-- those rows keep their text on disk until their part merges (large parts
-- rarely do). First append the state rebuilt from the version tables (now
-- only tombstones for owned tweets), so a reader never sees the tweet without
-- its tombstone; then d_current_delete removes every partial row that still
-- carries text, reply fields or non-zero counts. Same SQL as refresh-ids.sql,
-- without its lightweight DELETE.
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
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
GROUP BY tweet_id;

-- step: r_current_engagement
INSERT INTO community_archive_serving.tweet_current (tweet_id, engagement)
SELECT
    tweet_id,
    max((observed_at, toString(source), event_id, favorite_count, retweet_count))
FROM community_archive.tweet_engagement_observations
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
GROUP BY tweet_id;

-- step: r_current_analytics
INSERT INTO community_archive_serving.tweet_current (tweet_id, body, analytics_observed_at)
SELECT
    tweet_id,
    max((toUInt8(0), toUInt64(if(is_tombstone = 1, 0, lengthUTF8(full_text))), observed_at, toString(source),
        event_id, if(is_tombstone = 1, '', full_text))),
    max(observed_at)
FROM community_archive.tweet_analytics_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
GROUP BY tweet_id;

-- step: d_current_delete
ALTER TABLE community_archive_serving.tweet_current DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND (tupleElement(body, 'full_text') != ''
       OR tupleElement(head, 'reply_to_tweet_id') IS NOT NULL
       OR tupleElement(head, 'reply_to_user_id') IS NOT NULL
       OR tupleElement(head, 'reply_to_username') IS NOT NULL
       OR tupleElement(engagement, 'favorite_count') > 0
       OR tupleElement(engagement, 'retweet_count') > 0)
SETTINGS mutations_sync = 2;

-- step: d_bangers_delete
-- banger_rankings rows of owned tweets other than u_bangers_blank's blank row
-- (the incremental run only recomputes tweets quoted again, so the old row
-- and its text would otherwise stay until a merge or the next full rebuild).
ALTER TABLE community_archive.banger_rankings DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND (active = 1 OR quote_count > 0)
SETTINGS mutations_sync = 2;

-- step: d_bangers_next_delete
-- The previous generation after a full rebuild (EXCHANGE TABLES); not served.
ALTER TABLE community_archive.banger_rankings_next DELETE
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
SETTINGS mutations_sync = 2;

-- step: e_remaining
-- (e) Nothing content-bearing of an owned tweet is left outside the hold and
-- nothing is served. Expected: nine rows, every count 0. Otherwise keep the
-- requests pending and rerun purge. tweet_latest is checked as served (FINAL):
-- its old row stays on disk until a merge or the weekly rebuild (README
-- "Derived copies"); non-zero within 10 minutes of the tombstone means the
-- refresher has not caught up yet.
SELECT 'tweet_content_versions' AS object, count() AS remaining
FROM community_archive.tweet_content_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND is_tombstone = 0
UNION ALL
SELECT 'tweet_engagement_observations', count()
FROM community_archive.tweet_engagement_observations
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND source != 'member_tweet_deletion'
UNION ALL
SELECT 'tweet_analytics_versions', count()
FROM community_archive.tweet_analytics_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND is_tombstone = 0
UNION ALL
SELECT 'liked_tweet_versions', count()
FROM community_archive.liked_tweet_versions
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND (is_tombstone = 0 OR full_text != '')
UNION ALL
SELECT 'enriched_tweets', count()
FROM community_archive.enriched_tweets
WHERE account_id IN arrayMap(b -> toString(b.1), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND tweet_id IN arrayMap(b -> toString(b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND (toUInt64(account_id), toUInt64(tweet_id)) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (toUInt64(tweet_id) IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR toUInt64(tweet_id) IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR toUInt64(tweet_id) IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND toUInt64(tweet_id) NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND toUInt64(tweet_id) NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND toUInt64(tweet_id) NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND toUInt64(tweet_id) NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND toUInt64(tweet_id) NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
UNION ALL
SELECT 'tweet_current', count()
FROM community_archive_serving.tweet_current
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND (tupleElement(body, 'full_text') != ''
       OR tupleElement(head, 'reply_to_tweet_id') IS NOT NULL
       OR tupleElement(head, 'reply_to_user_id') IS NOT NULL
       OR tupleElement(head, 'reply_to_username') IS NOT NULL
       OR tupleElement(engagement, 'favorite_count') > 0
       OR tupleElement(engagement, 'retweet_count') > 0)
UNION ALL
SELECT 'tweet_latest_served', count()
FROM community_archive_serving.tweet_latest FINAL
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND is_tombstone = 0
UNION ALL
SELECT 'banger_rankings', count()
FROM community_archive.banger_rankings
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
  AND (active = 1 OR quote_count > 0)
UNION ALL
SELECT 'banger_rankings_next', count()
FROM community_archive.banger_rankings_next
WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))})
  AND ( -- owned tweet (README "Ownership"): the requester is named as author, no other author is seen, one requester
      (tweet_id IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
       OR tweet_id IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))})))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_content_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.tweet_analytics_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive_private.deleted_tweet_hold
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND source_table IN ('tweet_content_versions', 'tweet_analytics_versions', 'liked_tweet_versions')
            AND (account_id, tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT tweet_id FROM community_archive.liked_tweet_versions
          WHERE tweet_id IN arrayMap(b -> b.2, {batch:Array(Tuple(UInt64, UInt64, String, String))}) AND author_account_id IS NOT NULL
            AND (assumeNotNull(author_account_id), tweet_id) NOT IN arrayMap(b -> (b.1, b.2), {batch:Array(Tuple(UInt64, UInt64, String, String))}))
      AND tweet_id NOT IN (SELECT b.2 FROM (SELECT arrayJoin({batch:Array(Tuple(UInt64, UInt64, String, String))}) AS b) GROUP BY b.2 HAVING uniqExact(b.1) > 1)
  )
FORMAT TSV;
