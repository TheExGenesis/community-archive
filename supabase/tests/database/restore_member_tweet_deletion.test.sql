BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;

SELECT plan(14);

-- Account A deleted tweets 1-4 (two requests) and 9; account B deleted 1.
INSERT INTO private.member_tweet_deletions (account_id, tweet_id, source) VALUES
  ('990000000000000301', '1', 'delete_own_tweets'),
  ('990000000000000301', '2', 'delete_own_tweets'),
  ('990000000000000301', '3', 'delete_own_tweets'),
  ('990000000000000301', '4', 'delete_own_tweets'),
  ('990000000000000301', '9', 'delete_own_tweets'),
  ('990000000000000302', '1', 'delete_own_tweets');

INSERT INTO private.archive_clickhouse_graph_purge
  (id, purge_scope, account_id, reason, tweet_ids, purge_state, unserved_at, completed_at)
OVERRIDING SYSTEM VALUE
VALUES
  -- only restored tweets, waiting for the daily purge: closed
  (990000301, 'tweets', '990000000000000301', 'delete_own_tweets', ARRAY['1','2'], 'unserved', now(), NULL),
  -- a restored tweet and another one, pending: narrowed to the other
  (990000302, 'tweets', '990000000000000301', 'delete_own_tweets', ARRAY['4','2','3'], 'pending', NULL, NULL),
  -- already completed: untouched
  (990000303, 'tweets', '990000000000000301', 'delete_own_tweets', ARRAY['1'], 'completed', NULL, now()),
  -- not named: untouched
  (990000304, 'tweets', '990000000000000301', 'delete_own_tweets', ARRAY['9'], 'pending', NULL, NULL),
  -- another account's request for the same tweet id: untouched
  (990000305, 'tweets', '990000000000000302', 'delete_own_tweets', ARRAY['1'], 'pending', NULL, NULL);

SELECT is(
  (SELECT row(deletions_removed, requests_closed, requests_narrowed)::text
   FROM private.restore_member_tweet_deletion('990000000000000301', ARRAY['2', '1', '2'])),
  row(2, ARRAY[990000301]::bigint[], ARRAY[990000302]::bigint[])::text,
  'restore removes the deletion records and reports the closed and narrowed requests'
);

SELECT is(
  (SELECT array_agg(tweet_id ORDER BY tweet_id) FROM private.member_tweet_deletions WHERE account_id = '990000000000000301'),
  ARRAY['3', '4', '9'],
  'only the restored pairs lose their deletion record'
);

SELECT ok(
  EXISTS (SELECT 1 FROM private.member_tweet_deletions WHERE account_id = '990000000000000302' AND tweet_id = '1'),
  'another account''s deletion of the same tweet id stays'
);

SELECT is(
  (SELECT row(purge_state, last_error_code, completed_at IS NOT NULL)::text FROM private.archive_clickhouse_graph_purge WHERE id = 990000301),
  row('completed', 'restored_by_operator', true)::text,
  'a request naming only restored tweets is closed'
);

SELECT is(
  (SELECT row(purge_state, tweet_ids)::text FROM private.archive_clickhouse_graph_purge WHERE id = 990000302),
  row('pending', ARRAY['4', '3'])::text,
  'a request also naming other tweets keeps purging those, in order'
);

SELECT is(
  (SELECT array_agg(row(id, purge_state, tweet_ids)::text ORDER BY id) FROM private.archive_clickhouse_graph_purge WHERE id IN (990000303, 990000304, 990000305)),
  ARRAY[
    row(990000303::bigint, 'completed', ARRAY['1'])::text,
    row(990000304::bigint, 'pending', ARRAY['9'])::text,
    row(990000305::bigint, 'pending', ARRAY['1'])::text
  ],
  'completed, unrelated and other accounts'' requests are untouched'
);

SELECT is(
  (SELECT row(account_id, tweet_ids, deletions_removed, requests_closed, requests_narrowed, restored_by IS NOT NULL)::text
   FROM private.member_tweet_restore_log WHERE account_id = '990000000000000301'),
  row('990000000000000301', ARRAY['1', '2'], 2, ARRAY[990000301]::bigint[], ARRAY[990000302]::bigint[], true)::text,
  'the restore is logged without content'
);

SELECT is(
  (SELECT row(deletions_removed, requests_closed, requests_narrowed)::text
   FROM private.restore_member_tweet_deletion('990000000000000301', ARRAY['1'])),
  row(0, ARRAY[]::bigint[], ARRAY[]::bigint[])::text,
  'a second restore of the same tweet changes nothing and says so'
);

SELECT throws_ok(
  $$SELECT * FROM private.restore_member_tweet_deletion('990000000000000301', ARRAY[]::text[])$$,
  '22023', NULL, 'at least one tweet id is required'
);

SELECT throws_ok(
  $$SELECT * FROM private.restore_member_tweet_deletion('990000000000000301', ARRAY['1); DROP'])$$,
  '22023', NULL, 'tweet ids must be unsigned 64-bit integers'
);

SELECT throws_ok(
  $$SELECT * FROM private.restore_member_tweet_deletion('not-an-id', ARRAY['1'])$$,
  '22023', NULL, 'the account id must be an unsigned 64-bit integer'
);

SELECT ok(
  NOT has_function_privilege('anon', 'private.restore_member_tweet_deletion(text, text[])', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.restore_member_tweet_deletion(text, text[])', 'EXECUTE'),
  'members and anonymous callers cannot restore'
);

SELECT ok(
  has_function_privilege('service_role', 'private.restore_member_tweet_deletion(text, text[])', 'EXECUTE'),
  'service_role can restore'
);

SELECT ok(
  NOT has_table_privilege('service_role', 'private.member_tweet_restore_log', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'private.member_tweet_restore_log', 'SELECT')
  AND NOT has_table_privilege('anon', 'private.member_tweet_restore_log', 'SELECT'),
  'API roles cannot read the restore log'
);

SELECT * FROM finish();
ROLLBACK;
