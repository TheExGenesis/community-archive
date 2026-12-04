// Quote/retweet targets name a tweet ID and the handle the archive saw. A
// blocked account that later changed its handle is caught only through the
// target tweet's author account ID: from public.tweets with corpus reads on,
// from ClickHouse with them off. A stand-in for postgres.js evaluates the
// policy query's resolution rules (COALESCE of archive account ID, target
// author, blocked-username lookup; then the ID-or-username block check) over
// a small in-memory policy state, so no database is needed.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ArchiveClickHouseError,
  ArchiveClickHouseSink,
  TWEET_AUTHOR_LOOKUP_CHUNK,
  type ArchiveClickHouseBatch,
  attemptArchiveClickHouseDelivery,
  buildArchiveClickHouseBatch,
  collectArchivePolicyCandidates,
  createArchiveClickHouseManifest,
} from './archive_clickhouse'
import { resolveArchivePolicyDecisions } from './process_archive_upload'

const BLOCKED_ID = '4242'
const OLD_HANDLE = 'old_handle'
const NEW_HANDLE = 'new_handle'
const QUOTED_TWEET = '555'
const RETWEETED_TWEET = '556'

// Policy state as tes.blocked_scraping_users / optin record it: the stable
// account ID and the handle at block time.
const blockedById = new Map([[BLOCKED_ID, OLD_HANDLE]])
// public.tweets (flag on) and ClickHouse tweet_content_versions (flag off)
// both know who wrote the targets.
const tweetAuthors = new Map([
  [QUOTED_TWEET, BLOCKED_ID],
  [RETWEETED_TWEET, BLOCKED_ID],
])

const archive = {
  account: [
    {
      account: {
        accountId: '111',
        username: 'member',
        accountDisplayName: 'Member',
        createdAt: '2020-01-01T00:00:00.000Z',
      },
    },
  ],
  tweets: [
    {
      tweet: {
        id_str: '100',
        created_at: '2024-01-01T00:00:00.000Z',
        full_text: 'look at this https://t.co/q',
        entities: {
          urls: [
            {
              url: 'https://t.co/q',
              expanded_url: `https://x.com/${NEW_HANDLE}/status/${QUOTED_TWEET}`,
            },
          ],
          user_mentions: [],
        },
      },
    },
    {
      tweet: {
        id_str: '101',
        created_at: '2024-01-02T00:00:00.000Z',
        // No user_mentions entry with an ID: only the target tweet's author
        // can identify the account.
        full_text: `RT @${NEW_HANDLE}: blocked words SENTINEL`,
        retweeted_status_id_str: RETWEETED_TWEET,
        entities: { urls: [], user_mentions: [] },
      },
    },
  ],
}

type Item = {
  key: string
  accountId: string | null
  username: string | null
  tweetId: string | null
  targetAccountId?: string | null
}

/** Evaluates resolveArchivePolicyDecisions' query against the state above. */
function policySql() {
  const statements: string[] = []
  const blockedUsername = (username: string | null) =>
    [...blockedById].find(
      ([, name]) => username && name.toLowerCase() === username.toLowerCase(),
    )?.[0] ?? null
  const isBlocked = (accountId: string | null, username: string | null) =>
    (accountId !== null && blockedById.has(accountId)) ||
    blockedUsername(username) !== null

  const sql: any = (strings: TemplateStringsArray, ...values: any[]) => {
    let text = strings[0]
    let items: Item[] = []
    values.forEach((value, i) => {
      if (value?.__fragment) text += value.text
      else if (value && '__json' in value) {
        items = value.__json
        text += '$json'
      } else text += '$'
      text += strings[i + 1]
    })
    text = text.replace(/\s+/g, ' ').trim()
    return {
      __fragment: true,
      text,
      then(resolve: (rows: unknown[]) => unknown, reject: (e: unknown) => unknown) {
        statements.push(text)
        if (!/policy_account_is_blocked\(account_id, username\)/.test(text)) {
          return Promise.resolve([]).then(resolve, reject)
        }
        const joinsTweets = /LEFT JOIN public\.tweets AS target/.test(text)
        const readsTarget = /candidate\.target_account_id/.test(text)
        const rows = items.map((item) => {
          const target = joinsTweets
            ? (item.tweetId && tweetAuthors.get(item.tweetId)) || null
            : readsTarget
              ? item.targetAccountId ?? null
              : null
          const accountId =
            item.accountId ?? target ?? blockedUsername(item.username)
          return {
            key: item.key,
            account_id: accountId,
            blocked: isBlocked(accountId, item.username),
          }
        })
        return Promise.resolve(rows).then(resolve, reject)
      },
    }
  }
  sql.json = (value: unknown) => ({ __json: value })
  return { sql, statements }
}

const clickHouseLookup = () => {
  const calls: string[][] = []
  const lookup = async (ids: string[]) => {
    calls.push(ids)
    return new Map(
      ids.filter((id) => tweetAuthors.has(id)).map((id) => [id, tweetAuthors.get(id)!]),
    )
  }
  return { lookup, calls }
}

function assertTargetsTombstoned(batch: ArchiveClickHouseBatch) {
  for (const tweetId of [QUOTED_TWEET, RETWEETED_TWEET]) {
    const rows = batch.tweet_content_versions.filter((r) => r.tweet_id === tweetId)
    assert.ok(rows.length > 0, `tombstone for target ${tweetId}`)
    for (const row of rows) {
      assert.equal(row.is_tombstone, 1)
      assert.equal(row.account_id, BLOCKED_ID)
    }
  }
  assert.ok(
    batch.account_observations.some(
      (row) => row.account_id === BLOCKED_ID && row.is_tombstone === 1,
    ),
  )
  const retweet = batch.tweet_content_versions.find((r) => r.tweet_id === '101')
  assert.equal(retweet?.full_text, '')
  assert.equal(JSON.stringify(batch).includes('SENTINEL'), false)
}

async function decide(corpusReads: boolean, lookup = clickHouseLookup().lookup) {
  const { sql, statements } = policySql()
  const decisions = await resolveArchivePolicyDecisions(
    sql,
    collectArchivePolicyCandidates(archive),
    corpusReads,
    lookup,
  )
  return { decisions, statements }
}

const batchFor = (decisions: Awaited<ReturnType<typeof decide>>['decisions']) =>
  buildArchiveClickHouseBatch(
    archive,
    createArchiveClickHouseManifest(archive, '9'),
    decisions,
    '2026-12-04T00:00:00.000Z',
  )

test('without an author lookup a changed handle slips through (the gap)', async () => {
  // The gap: without an author lookup the new handle matches nothing.
  const { decisions } = await decide(false, async () => new Map())
  assert.ok([...decisions.values()].every((d) => !d.blocked))
})

test('blocked author with a changed handle is caught with corpus reads on (public.tweets)', async () => {
  const { lookup, calls } = clickHouseLookup()
  const { decisions, statements } = await decide(true, lookup)
  assert.equal(calls.length, 0, 'flag on never asks ClickHouse')
  assert.match(statements[0], /LEFT JOIN public\.tweets AS target/)
  assert.ok([...decisions.values()].every((d) => d.blocked))
  assertTargetsTombstoned(batchFor(decisions))
})

test('blocked author with a changed handle is caught with corpus reads off (ClickHouse)', async () => {
  const { lookup, calls } = clickHouseLookup()
  const { decisions, statements } = await decide(false, lookup)
  assert.doesNotMatch(statements[0], /public\.tweets/)
  assert.deepEqual(calls, [[QUOTED_TWEET, RETWEETED_TWEET]])
  assert.ok(
    [...decisions.values()].every((d) => d.blocked && d.accountId === BLOCKED_ID),
  )
  assertTargetsTombstoned(batchFor(decisions))
})

test('both modes reach the same decisions', async () => {
  const on = await decide(true)
  const off = await decide(false)
  assert.deepEqual([...off.decisions], [...on.decisions])
})

test('only candidates without an archive account ID are looked up', async () => {
  const { lookup, calls } = clickHouseLookup()
  const { sql } = policySql()
  await resolveArchivePolicyDecisions(
    sql,
    [
      { key: 'reply', accountId: '7', username: 'x', tweetId: '900' },
      { key: 'mention', accountId: null, username: 'y', tweetId: null },
      { key: 'quote', accountId: null, username: 'z', tweetId: '901' },
    ],
    false,
    lookup,
  )
  assert.deepEqual(calls, [['901']])
})

test('a failed author lookup fails closed: no decisions, delivery stays pending', async () => {
  const failing = async () => {
    throw new ArchiveClickHouseError('clickhouse_http_503')
  }
  await assert.rejects(decide(false, failing), /clickhouse_http_503/)

  const manifest = createArchiveClickHouseManifest(archive, '9')
  const writes: unknown[] = []
  const pending: string[] = []
  const result = await attemptArchiveClickHouseDelivery({
    delivery: {
      archive_upload_id: '9',
      account_id: '111',
      tweet_ids: manifest.tweetIds,
      username: 'member',
    },
    archive,
    withOwnerPolicyLock: async (_accountId, operation) =>
      operation({
        ownerBlocked: false,
        graphEligible: false,
        resolvePolicies: (candidates) =>
          resolveArchivePolicyDecisions(policySql().sql, candidates, false, failing),
        resolveDeletedTweetIds: async () => new Set(),
        markDelivered: async () => {
          throw new Error('must not be marked delivered')
        },
      }),
    sink: { writeBatch: async (batch) => void writes.push(batch) },
    markPending: async (code) => void pending.push(code),
  })
  assert.deepEqual(result, { status: 'pending', errorCode: 'clickhouse_http_503' })
  assert.deepEqual(pending, ['clickhouse_http_503'])
  assert.equal(writes.length, 0)
})

function mockFetch(respond: (ids: string[]) => Response) {
  const original = globalThis.fetch
  const requests: { query: string; ids: string[]; url: URL }[] = []
  globalThis.fetch = (async (input: any, init: any) => {
    const url = new URL(String(input))
    const raw = url.searchParams.get('param_tweet_ids') ?? '[]'
    const ids = raw.slice(1, -1).split(',').filter(Boolean)
    requests.push({ query: String(init?.body), ids, url })
    return respond(ids)
  }) as typeof fetch
  return { requests, restore: () => void (globalThis.fetch = original) }
}

const sink = () =>
  new ArchiveClickHouseSink('http://clickhouse.test:8123', 'community_archive', 'u', 'p')

test('ClickHouse lookup: bounded chunks of typed point lookups, deduplicated', async () => {
  const ids = Array.from({ length: 2_500 }, (_, i) => String(1_000 + i))
  const { requests, restore } = mockFetch(
    (chunk) => new Response(chunk.map((id) => `${id}\t${Number(id) * 2}\n`).join('')),
  )
  try {
    const authors = await sink().lookupTweetAuthors([...ids, ids[0], 'not-an-id'])
    assert.equal(authors.size, 2_500)
    assert.equal(authors.get('1000'), '2000')
    assert.deepEqual(
      requests.map((r) => r.ids.length),
      [TWEET_AUTHOR_LOOKUP_CHUNK, TWEET_AUTHOR_LOOKUP_CHUNK, 500],
    )
    for (const request of requests) {
      assert.match(request.query, /FROM community_archive\.tweet_content_versions/)
      assert.match(request.query, /tweet_id IN \{tweet_ids:Array\(UInt64\)\}/)
      assert.match(request.query, /account_id != 0/)
    }
  } finally {
    restore()
  }
})

test('ClickHouse lookup: missing tweets are absent; bad rows and HTTP errors throw', async () => {
  let mock = mockFetch(() => new Response(''))
  try {
    assert.equal((await sink().lookupTweetAuthors(['1'])).size, 0)
  } finally {
    mock.restore()
  }

  mock = mockFetch(() => new Response('2\t9\n'))
  try {
    await assert.rejects(sink().lookupTweetAuthors(['1']), /clickhouse_tweet_author_invalid/)
  } finally {
    mock.restore()
  }

  mock = mockFetch(() => new Response('1\tabc\n'))
  try {
    await assert.rejects(sink().lookupTweetAuthors(['1']), /clickhouse_tweet_author_invalid/)
  } finally {
    mock.restore()
  }

  mock = mockFetch(() => new Response('denied', { status: 403 }))
  try {
    await assert.rejects(sink().lookupTweetAuthors(['1']), /clickhouse_http_403/)
    await assert.rejects(
      sink().tweetAuthorLookupHealthCheck(),
      /clickhouse_tweet_author_lookup_failed/,
    )
  } finally {
    mock.restore()
  }
})
