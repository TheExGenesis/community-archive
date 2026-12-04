// ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED: which PostgreSQL statements one
// upload runs in each mode. A recording stand-in for postgres.js captures the
// statements, so no database is needed.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ArchiveUploadProcessor,
  archiveAccountCounts,
  corpusWritesConfigError,
  parseCorpusWritesFlag,
  resolveArchivePolicyDecisions,
} from './process_archive_upload'
import { realisticArchive } from './archive_test_fixture'

type Statement = { text: string; helpers: unknown[] }

const isHelper = (value: unknown): value is { __helper: unknown } =>
  typeof value === 'object' && value !== null && '__helper' in value

const CORPUS_TABLE =
  /\b(?:public\.)?(tweets|mentioned_users|user_mentions|tweet_urls|tweet_media|quote_tweets|retweets|likes|liked_tweets|followers|following|conversations)\b/

function recordingSql(respond: (text: string) => unknown[] = () => []) {
  const executed: Statement[] = []
  const render = (value: any): string => {
    if (value?.__fragment) return value.text
    if (isHelper(value)) {
      const helper = value.__helper
      if (typeof helper === 'string') return helper
      if (Array.isArray(helper) && helper.every((v) => typeof v === 'string')) {
        return helper.join(', ')
      }
      return '<helper>'
    }
    return '$'
  }
  const sql: any = (first: any, ...rest: any[]) => {
    if (Array.isArray(first) && 'raw' in first) {
      let text = first[0]
      rest.forEach((value, i) => {
        text += render(value) + first[i + 1]
      })
      const normalized = text.replace(/\s+/g, ' ').trim()
      const helpers = rest
        .filter(isHelper)
        .map((value) => value.__helper)
      return {
        __fragment: true,
        text: normalized,
        then(resolve: (rows: unknown[]) => unknown, reject: (e: unknown) => unknown) {
          executed.push({ text: normalized, helpers })
          return Promise.resolve(respond(normalized)).then(resolve, reject)
        },
      }
    }
    return { __helper: first }
  }
  sql.begin = async (callback: (trx: unknown) => unknown) => callback(sql)
  sql.json = (value: unknown) => ({ __helper: value })
  return { sql, executed }
}

const policyResponder = (blocked: boolean) => (text: string) =>
  /policy_account_is_blocked/.test(text) ? [{ blocked }] : []

async function runUpload(corpusWrites: boolean, blocked = false) {
  const archive = realisticArchive(40, 25, '13232322')
  const { sql, executed } = recordingSql(policyResponder(blocked))
  await new ArchiveUploadProcessor(sql, 77, { corpusWrites }).processArchive(
    archive,
  )
  return { archive, executed }
}

const insertedTables = (executed: Statement[]) =>
  executed
    .map((s) => s.text.match(/^INSERT INTO ([\w.]+)/)?.[1])
    .filter((t): t is string => Boolean(t))
    .map((t) => t.replace(/^public\./, ''))

const accountRows = (executed: Statement[]) =>
  executed
    .filter((s) => /^INSERT INTO all_account /.test(s.text))
    .flatMap((s) => s.helpers.filter((h) => Array.isArray(h) && Array.isArray(h[0])))

test('flag parser: default on, explicit false, anything else rejected', () => {
  assert.equal(parseCorpusWritesFlag(undefined), true)
  assert.equal(parseCorpusWritesFlag(''), true)
  assert.equal(parseCorpusWritesFlag('true'), true)
  assert.equal(parseCorpusWritesFlag(' TRUE '), true)
  assert.equal(parseCorpusWritesFlag('false'), false)
  assert.equal(parseCorpusWritesFlag('False'), false)
  assert.throws(() => parseCorpusWritesFlag('0'))
  assert.throws(() => parseCorpusWritesFlag('no'))
})

test('flag off requires the ClickHouse sink and likes/follows delivery', () => {
  const ok = { clickHouseSink: true, clickHouseGraph: true }
  assert.equal(corpusWritesConfigError({ corpusWrites: true, clickHouseSink: false, clickHouseGraph: false }), null)
  assert.equal(corpusWritesConfigError({ corpusWrites: false, ...ok }), null)
  assert.match(
    corpusWritesConfigError({ corpusWrites: false, clickHouseSink: false, clickHouseGraph: true }) ?? '',
    /ARCHIVE_CLICKHOUSE_SINK_ENABLED/,
  )
  assert.match(
    corpusWritesConfigError({ corpusWrites: false, clickHouseSink: true, clickHouseGraph: false }) ?? '',
    /ARCHIVE_CLICKHOUSE_GRAPH_ENABLED/,
  )
})

test('flag on (default): writes the PostgreSQL corpus as before', async () => {
  const { executed } = await runUpload(true)
  const tables = new Set(insertedTables(executed))
  for (const table of [
    'all_account',
    'all_profile',
    'tweets',
    'mentioned_users',
    'user_mentions',
    'tweet_urls',
    'tweet_media',
    'quote_tweets',
    'retweets',
    'liked_tweets',
    'likes',
    'following',
    'followers',
    'private.archive_clickhouse_delivery',
  ]) {
    assert.ok(tables.has(table), `expected an insert into ${table}`)
  }
  assert.ok(
    executed.some((s) => /FROM public\.tweets WHERE tweet_id/.test(s.text)),
    'nested quote/retweet targets are looked up in public.tweets',
  )
})

test('flag off: only app state, no corpus statement at all', async () => {
  const { executed } = await runUpload(false)
  assert.deepEqual(
    executed.map((s) => s.text.match(/^(?:SELECT|INSERT INTO) [\w.]+/)?.[0]),
    [
      'SELECT public.lock_policy_account',
      'SELECT public.policy_account_is_blocked',
      'INSERT INTO all_account',
      'INSERT INTO all_profile',
      'INSERT INTO private.archive_clickhouse_delivery',
    ],
  )
  for (const statement of executed) {
    assert.doesNotMatch(
      statement.text.replace(/private\.archive_clickhouse_delivery|all_account|all_profile/g, ''),
      CORPUS_TABLE,
    )
  }
})

test('flag off: all_account and all_profile get the same values as flag on', async () => {
  const on = await runUpload(true)
  const off = await runUpload(false)
  assert.deepEqual(accountRows(off.executed), accountRows(on.executed))
  const profile = (executed: Statement[]) =>
    executed
      .filter((s) => /^INSERT INTO all_profile /.test(s.text))
      .flatMap((s) => s.helpers.filter((h) => Array.isArray(h) && Array.isArray(h[0])))
  assert.deepEqual(profile(off.executed), profile(on.executed))

  const [[row]] = accountRows(off.executed) as unknown[][][]
  const counts = archiveAccountCounts(off.archive)
  assert.deepEqual(counts, {
    num_tweets: 40,
    num_following: 5,
    num_followers: 7,
    num_likes: 25,
  })
  // account_id, created_via, username, created_at, display name, then counts.
  assert.deepEqual(row.slice(5), [40, 5, 7, 25, false])
})

test('flag off: the delivery manifest still lists every archive tweet', async () => {
  const { executed } = await runUpload(false)
  const delivery = executed.find((s) =>
    /^INSERT INTO private\.archive_clickhouse_delivery/.test(s.text),
  )
  assert.ok(delivery)
  assert.match(delivery.text, /'pending'/)
})

test('blocked owner: account tombstone and delivery kept, tweet tombstones only with the flag on', async () => {
  const on = await runUpload(true, true)
  assert.ok(on.executed.some((s) => /^INSERT INTO public\.tweets/.test(s.text)))

  const off = await runUpload(false, true)
  assert.deepEqual(insertedTables(off.executed), [
    'all_account',
    'private.archive_clickhouse_delivery',
  ])
  assert.match(
    off.executed.find((s) => /^INSERT INTO public\.all_account/.test(s.text))!.text,
    /'policy_tombstone'/,
  )
})

test('policy resolution reads public.tweets only with corpus reads on', async () => {
  const candidates = [
    { key: 'k1', accountId: null, username: 'someone', tweetId: '123' },
  ]
  const respond = () => [{ key: 'k1', account_id: '9', blocked: true }]

  const on = recordingSql(respond)
  const decisionsOn = await resolveArchivePolicyDecisions(on.sql, candidates, true)
  assert.match(on.executed[0].text, /LEFT JOIN public\.tweets AS target/)
  assert.deepEqual(decisionsOn.get('k1'), { accountId: '9', blocked: true })

  const off = recordingSql(respond)
  const looked: string[][] = []
  const decisionsOff = await resolveArchivePolicyDecisions(
    off.sql,
    candidates,
    false,
    async (ids) => {
      looked.push(ids)
      return new Map([['123', '9']])
    },
  )
  assert.deepEqual(looked, [['123']])
  assert.doesNotMatch(off.executed[0].text, CORPUS_TABLE)
  assert.match(off.executed[0].text, /candidate\.target_account_id/)
  assert.match(off.executed[0].text, /policy_blocked_account_id\(candidate\.username\)/)
  assert.match(off.executed[0].text, /policy_account_is_blocked\(account_id, username\)/)
  assert.deepEqual(decisionsOff.get('k1'), { accountId: '9', blocked: true })
})
