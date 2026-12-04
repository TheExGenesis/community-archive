// ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED: which PostgreSQL statements one
// upload runs in each mode. A recording stand-in for postgres.js captures the
// statements, so no database is needed.
import assert from 'node:assert/strict'
import test from 'node:test'
import postgres from 'postgres'
import {
  ArchiveUploadProcessor,
  archiveAccountCounts,
  buildPolicySafeCanonicalArchiveBatch,
  corpusWritesConfigError,
  parseCorpusWritesFlag,
  resolveArchivePolicyDecisions,
} from './process_archive_upload'
import { realisticArchive } from './archive_test_fixture'
import { createArchiveClickHouseManifest } from './archive_clickhouse'
import { buildCanonicalArchiveMutations } from './canonical_archive'

type Statement = { text: string; helpers: unknown[]; values: unknown[] }

const isHelper = (value: unknown): value is { __helper: unknown } =>
  typeof value === 'object' && value !== null && '__helper' in value

const CORPUS_TABLE =
  /\b(?:public\.)?(tweets|mentioned_users|user_mentions|tweet_urls|tweet_media|quote_tweets|retweets|likes|liked_tweets|followers|following|conversations)\b/

function recordingSql(
  respond: (text: string, values: unknown[]) => unknown[] = () => [],
) {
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
      const values = rest.filter((value) => !isHelper(value) && !value?.__fragment)
      return {
        __fragment: true,
        text: normalized,
        then(resolve: (rows: unknown[]) => unknown, reject: (e: unknown) => unknown) {
          executed.push({ text: normalized, helpers, values })
          return Promise.resolve()
            .then(() => respond(normalized, values))
            .then(resolve, reject)
        },
      }
    }
    return { __helper: first }
  }
  sql.begin = async (callback: (trx: unknown) => unknown) => callback(sql)
  sql.json = (value: unknown) => ({ __helper: value })
  return { sql, executed }
}

const OWNER = '13232322'

// The owner's member_tweet_deletions, keyed by account as
// public.policy_deleted_tweet_ids_for_account reads them.
type Deletions = Map<string, string[]> | 'unavailable'

const policyResponder =
  (blocked: boolean, deletions: Deletions = new Map()) =>
  (text: string, values: unknown[]) => {
    if (/policy_account_is_blocked/.test(text)) return [{ blocked }]
    if (/policy_deleted_tweet_ids_for_account/.test(text)) {
      if (deletions === 'unavailable') throw new Error('connection reset SENTINEL')
      return [{ ids: deletions.get(String(values[0])) ?? [] }]
    }
    return []
  }

async function runUpload(
  corpusWrites: boolean,
  blocked = false,
  deletions: Deletions = new Map(),
) {
  const archive = realisticArchive(40, 25, OWNER)
  const { sql, executed } = recordingSql(policyResponder(blocked, deletions))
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

// Rows each corpus INSERT wrote, by table (first column is the tweet ID for
// every tweet-keyed table).
const insertedRows = (executed: Statement[], table: string) =>
  executed
    .filter((s) => new RegExp(`^INSERT INTO (?:public\\.)?${table} `).test(s.text))
    .flatMap((s) =>
      s.helpers.filter((h) => Array.isArray(h) && Array.isArray(h[0])) as unknown[][][],
    )
    .flat()

const TWEET_KEYED = ['tweets', 'user_mentions', 'tweet_urls', 'tweet_media', 'quote_tweets', 'retweets']
// Fixture tweet IDs are 1_000_000 + i: i=3 mentions, 5 quotes, 7 has media,
// 9 is a retweet, so these cover every derived table.
const DELETED = ['1000003', '1000005', '1000007', '1000009']

test('member tweet deletions: a re-uploaded deleted tweet is not re-inserted into the PostgreSQL corpus', async () => {
  const baseline = await runUpload(true)
  const guarded = await runUpload(true, false, new Map([[OWNER, DELETED]]))

  const lookup = guarded.executed.find((s) =>
    /policy_deleted_tweet_ids_for_account/.test(s.text),
  )
  assert.ok(lookup, 'the owner deletion set is read once')
  assert.deepEqual(lookup.values, [OWNER])
  assert.equal(
    guarded.executed.filter((s) => /policy_deleted_tweet_ids/.test(s.text)).length,
    1,
  )
  const lockAt = guarded.executed.findIndex((s) => /lock_policy_account/.test(s.text))
  assert.ok(lockAt >= 0 && lockAt < guarded.executed.indexOf(lookup), 'read under the policy lock')

  for (const table of TWEET_KEYED) {
    assert.ok(
      insertedRows(baseline.executed, table).some((row) => DELETED.includes(String(row[0]))),
      `the fixture writes a deleted tweet's ${table} row without the guard`,
    )
    const ids = insertedRows(guarded.executed, table).map((row) => String(row[0]))
    for (const deleted of DELETED) {
      assert.ok(!ids.includes(deleted), `${table} must not contain ${deleted}`)
    }
    // Every other row is exactly what the unguarded upload wrote.
    assert.deepEqual(
      ids,
      insertedRows(baseline.executed, table)
        .map((row) => String(row[0]))
        .filter((id) => !DELETED.includes(id)),
    )
  }
  assert.equal(insertedRows(guarded.executed, 'tweets').length, 36)
})

test('liked tweets: like.js text never reaches the corpus, even for a member-deleted tweet', async () => {
  // Like records carry tweetId and fullText but no author ID, so the
  // processor cannot match them to a member's deletions; it writes no liked
  // text at all, only content-free tombstones with no author.
  const archive = realisticArchive(40, 25, OWNER)
  archive.like[0].like = { tweetId: DELETED[0], fullText: 'deleted tweet text SENTINEL' }
  const { sql, executed } = recordingSql(policyResponder(false, new Map([[OWNER, DELETED]])))
  await new ArchiveUploadProcessor(sql, 77, { corpusWrites: true }).processArchive(archive)
  const liked = insertedRows(executed, 'liked_tweets')
  assert.equal(liked.length, 25)
  assert.ok(liked.some((row) => String(row[0]) === DELETED[0]))
  for (const row of liked) assert.deepEqual(row.slice(1), ['', null, true])
  assert.ok(!JSON.stringify(executed).includes('SENTINEL'))
})

test("member tweet deletions: another account's record for the same tweet ID does not apply", async () => {
  const baseline = await runUpload(true)
  const other = await runUpload(true, false, new Map([['999', DELETED]]))
  for (const table of TWEET_KEYED) {
    assert.deepEqual(
      insertedRows(other.executed, table),
      insertedRows(baseline.executed, table),
      table,
    )
  }
})

test('member tweet deletions: a failed lookup aborts the corpus write (fails closed)', async () => {
  await assert.rejects(
    runUpload(true, false, 'unavailable'),
    (error: any) =>
      error?.code === 'member_tweet_deletions_unavailable' &&
      !String(error?.message).includes('SENTINEL'),
  )
  const archive = realisticArchive(40, 25, OWNER)
  const { sql, executed } = recordingSql(policyResponder(false, 'unavailable'))
  await assert.rejects(
    new ArchiveUploadProcessor(sql, 77, { corpusWrites: true }).processArchive(archive),
  )
  assert.equal(insertedRows(executed, 'tweets').length, 0)
  assert.equal(
    executed.some((s) => /archive_clickhouse_delivery/.test(s.text)),
    false,
  )
})

test('member tweet deletions: corpus writes off and blocked owners never read the deletion set', async () => {
  for (const [corpusWrites, blocked] of [[false, false], [true, true], [false, true]]) {
    const { executed } = await runUpload(corpusWrites, blocked, 'unavailable')
    assert.equal(
      executed.some((s) => /policy_deleted_tweet_ids/.test(s.text)),
      false,
    )
  }
})

// The canonical queue path (shadow and queue-first) builds its batches in
// buildPolicySafeCanonicalArchiveBatch, separately from the direct sink.
async function canonicalMutations(deletions: Deletions) {
  const archive = realisticArchive(40, 25, OWNER)
  const manifest = createArchiveClickHouseManifest(archive, '77')
  const { sql, executed } = recordingSql(policyResponder(false, deletions))
  const prepared = await buildPolicySafeCanonicalArchiveBatch(
    sql,
    {
      archive_upload_id: '77',
      account_id: OWNER,
      tweet_ids: manifest.tweetIds,
      username: 'fixture_owner',
    },
    archive,
    '2026-12-01T00:00:00.000Z',
  )
  const mutations = [...prepared.batches].flatMap((batch) =>
    buildCanonicalArchiveMutations(batch),
  )
  return { mutations, executed, policyVersion: prepared.policyVersion }
}

const mutationTweetIds = (mutations: { payload: Record<string, unknown> }[]) =>
  mutations
    .map((mutation) => mutation.payload.tweet_id)
    .filter((id) => id !== undefined)
    .map(String)

test('member tweet deletions: the canonical queue batch drops a re-uploaded deleted tweet', async () => {
  const baseline = await canonicalMutations(new Map())
  const guarded = await canonicalMutations(new Map([[OWNER, DELETED]]))
  const lookup = guarded.executed.find((s) =>
    /policy_deleted_tweet_ids_for_account/.test(s.text),
  )
  assert.deepEqual(lookup?.values, [OWNER])

  const baselineIds = mutationTweetIds(baseline.mutations)
  for (const deleted of DELETED) assert.ok(baselineIds.includes(deleted))
  const guardedIds = mutationTweetIds(guarded.mutations)
  for (const deleted of DELETED) assert.ok(!guardedIds.includes(deleted), deleted)
  assert.deepEqual(
    guarded.mutations,
    baseline.mutations.filter(
      (mutation) => !DELETED.includes(String(mutation.payload.tweet_id)),
    ),
  )
  assert.notEqual(guarded.policyVersion, baseline.policyVersion)

  // Another account's record for the same IDs changes nothing.
  const other = await canonicalMutations(new Map([['999', DELETED]]))
  assert.deepEqual(other.mutations, baseline.mutations)
  assert.equal(other.policyVersion, baseline.policyVersion)
})

test('member tweet deletions: the canonical queue batch fails closed when the lookup fails', async () => {
  await assert.rejects(
    canonicalMutations('unavailable'),
    (error: any) => error?.code === 'member_tweet_deletions_unavailable',
  )
})

// Opt-in, against a disposable local Supabase stack with the migrations
// applied: ARCHIVE_LEASE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
// Everything runs in one transaction that is rolled back.
const localDatabaseUrl = process.env.ARCHIVE_LEASE_TEST_DATABASE_URL
test(
  'member tweet deletions: real PostgreSQL re-upload skips only the owner-deleted tweets',
  { skip: localDatabaseUrl ? false : 'ARCHIVE_LEASE_TEST_DATABASE_URL is not set' },
  async () => {
    const sql = postgres(localDatabaseUrl!, { max: 1, prepare: false, onnotice: () => undefined })
    const owner = `9${Date.now()}`.slice(0, 16)
    const other = `8${Date.now()}`.slice(0, 16)
    class Rollback extends Error {}
    try {
      await sql.begin(async (transaction) => {
        const trx = transaction as any
        await trx`
          INSERT INTO public.all_account (account_id, created_via, username, created_at, account_display_name)
          VALUES (${owner}, 'test', 'fixture_owner_x', now(), 'Owner')
        `
        // The local seed can leave the identity sequence behind its rows.
        await trx`
          SELECT setval(
            pg_get_serial_sequence('public.archive_upload', 'id'),
            (SELECT COALESCE(MAX(id), 1) FROM public.archive_upload)
          )
        `
        const [{ id: uploadId }] = await trx`
          INSERT INTO public.archive_upload (account_id, archive_at, username, upload_phase)
          VALUES (${owner}, now(), 'fixture_owner_x', 'ready_for_commit')
          RETURNING id
        `
        // The owner deleted four tweets; another account recorded a deletion
        // for a fifth ID that this archive's owner wrote.
        await trx`
          INSERT INTO private.member_tweet_deletions (account_id, tweet_id, source)
          SELECT ${owner}, unnest(${DELETED}::text[]), 'delete_own_tweets'
          UNION ALL SELECT ${other}, '1000011', 'delete_own_tweets'
        `
        const archive = realisticArchive(40, 25, owner)
        archive.account[0].account.username = 'fixture_owner_x'
        // processArchive opens its own transaction: nest it as a savepoint.
        const nested = new Proxy(trx, {
          get: (target, property) =>
            property === 'begin'
              ? (callback: (sql: unknown) => unknown) => target.savepoint(callback)
              : target[property],
        })
        await new ArchiveUploadProcessor(nested, Number(uploadId), { corpusWrites: true })
          .processArchive(archive)

        const ids = async (table: string) =>
          (await trx.unsafe(
            `SELECT DISTINCT tweet_id::text AS id FROM public.${table} WHERE tweet_id = ANY($1::text[])`,
            [archive.tweets.map((t: any) => t.tweet.id_str)],
          )).map((row: any) => row.id).sort()
        const written = await ids('tweets')
        assert.equal(written.length, 36)
        assert.ok(written.includes('1000011'), "another account's record does not apply")
        for (const table of TWEET_KEYED) {
          const present = await ids(table)
          for (const deleted of DELETED) {
            assert.ok(!present.includes(deleted), `${table} holds ${deleted}`)
          }
        }
        const [delivery] = await trx`
          SELECT cardinality(tweet_ids) AS n FROM private.archive_clickhouse_delivery
          WHERE archive_upload_id = ${uploadId}
        `
        // The delivery manifest still lists the whole archive; the delivery
        // applies the same guard when it writes ClickHouse.
        assert.equal(delivery.n, 40)
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    } finally {
      await sql.end()
    }
  },
)
