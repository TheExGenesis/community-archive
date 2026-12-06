import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  type ArchiveClickHouseBatch,
  type ArchiveClickHouseGraphBatch,
  type ArchiveGraphPurgePlan,
  type ArchiveGraphPurgeRequest,
  type ArchivePolicyDecisions,
  type ArchiveTweetPurgeRequest,
  ArchiveClickHouseError,
  ArchiveClickHouseSink,
  attemptArchiveClickHouseDelivery,
  attemptArchiveGraphPurge,
  attemptArchiveTweetPurge,
  ARCHIVE_TWEET_PURGE_MAX_ATTEMPTS,
  attributionTargetsForPurges,
  nextTweetPurgeRetry,
  scraperAttributionPurgerFromEnv,
  type ScraperAttributionPurgeTarget,
  buildArchiveClickHouseBatch,
  buildArchiveGraphBatch,
  buildArchiveTombstoneBatch,
  collectArchivePolicyCandidates,
  createArchiveClickHouseManifest,
  planArchiveGraphPurge,
  planArchiveTweetPurge,
  withoutMemberDeletedTweets,
} from './archive_clickhouse'
import { canonicalArchivePolicyVersion } from './canonical_archive'

const archive = {
  account: [
    {
      account: {
        accountId: '111',
        username: 'allowed_owner',
        accountDisplayName: 'Allowed Owner',
        createdAt: '2020-01-01T00:00:00.000Z',
      },
    },
  ],
  profile: [
    {
      profile: {
        description: {
          bio: 'owner bio',
          website: 'https://owner.example',
          location: 'somewhere',
        },
        avatarMediaUrl: 'https://owner.example/avatar.jpg',
        headerMediaUrl: 'https://owner.example/header.jpg',
      },
    },
  ],
  tweets: [
    {
      tweet: {
        id_str: '100',
        created_at: '2024-01-01T00:00:00.000Z',
        full_text: 'allowed quote commentary https://t.co/q',
        favorite_count: 2,
        retweet_count: 1,
        entities: {
          urls: [
            {
              url: 'https://t.co/q',
              expanded_url: 'https://x.com/blocked_user/status/900',
              display_url: 'x.com/blocked/status/900',
            },
          ],
          user_mentions: [],
          media: [],
        },
      },
    },
    {
      tweet: {
        id_str: '101',
        created_at: '2024-01-02T00:00:00.000Z',
        full_text: 'RT @blocked_user: forbidden target text SENTINEL',
        favorite_count: 4,
        retweet_count: 3,
        retweeted_status_id_str: '901',
        entities: { urls: [], user_mentions: [], media: [] },
      },
    },
    {
      tweet: {
        id_str: '102',
        created_at: '2024-01-03T00:00:00.000Z',
        full_text: 'ordinary allowed tweet',
        favorite_count: 6,
        retweet_count: 5,
        in_reply_to_status_id_str: '902',
        in_reply_to_user_id_str: '333',
        in_reply_to_screen_name: 'blocked_reply',
        entities: {
          urls: [],
          user_mentions: [
            { id_str: '444', screen_name: 'blocked_mention', name: 'Blocked' },
          ],
          media: [],
        },
      },
    },
  ],
  like: [],
  following: [],
  follower: [],
}

function blockedDecisions(): ArchivePolicyDecisions {
  return new Map(
    collectArchivePolicyCandidates(archive).map((candidate) => [
      candidate.key,
      {
        accountId:
          candidate.accountId ??
          (candidate.tweetId === '900' || candidate.tweetId === '901'
            ? '222'
            : null),
        blocked: true,
      },
    ]),
  )
}

test('allowed outers retain stable quote/retweet/reply edges while blocked targets are tombstones', () => {
  const manifest = createArchiveClickHouseManifest(archive, '9')
  const batch = buildArchiveClickHouseBatch(
    archive,
    manifest,
    blockedDecisions(),
    '2026-08-16T12:00:00.000Z',
  )

  const quote = batch.tweet_content_versions.find(
    (row) => row.tweet_id === '100',
  )
  const retweet = batch.tweet_content_versions.find(
    (row) => row.tweet_id === '101',
  )
  assert.equal(quote?.full_text, 'allowed quote commentary https://t.co/q')
  assert.equal(retweet?.full_text, '')
  assert.equal(retweet?.is_tombstone, 0)

  assert.deepEqual(
    batch.tweet_relationships.map((row) => [
      row.tweet_id,
      row.relationship_type,
      row.related_tweet_id,
    ]),
    [
      ['100', 'quote', '900'],
      ['101', 'retweet', '901'],
      ['102', 'reply', '902'],
    ],
  )
  assert.ok(
    batch.tweet_content_versions.some(
      (row) => row.tweet_id === '900' && row.is_tombstone === 1,
    ),
  )
  assert.ok(
    batch.account_observations.some(
      (row) => row.account_id === '222' && row.is_tombstone === 1,
    ),
  )
  assert.ok(
    batch.account_observations.some(
      (row) => row.account_id === '333' && row.is_tombstone === 1,
    ),
  )
  assert.ok(
    batch.account_observations.some(
      (row) => row.account_id === '444' && row.is_tombstone === 1,
    ),
  )
  assert.equal(
    batch.tweet_url_versions.some((row) =>
      String(row.expanded_url).includes('blocked_user'),
    ),
    false,
  )
  assert.equal(
    JSON.stringify(batch).includes('forbidden target text SENTINEL'),
    false,
  )
})

test('blocked-only archive delivery needs no raw source and writes stable-ID tombstones', async () => {
  let written: ArchiveClickHouseBatch | undefined
  let delivered = false
  let loaderCalled = false
  const result = await attemptArchiveClickHouseDelivery({
    delivery: {
      archive_upload_id: '9',
      account_id: '111',
      tweet_ids: ['100', '101', '102'],
      username: 'allowed_owner',
    },
    loadArchive: async () => {
      loaderCalled = true
      throw new Error('must not load')
    },
    withOwnerPolicyLock: async (_accountId, operation) =>
      operation({
        ownerBlocked: true,
        resolvePolicies: async () => new Map(),
        resolveDeletedTweetIds: async () => new Set(),
        markDelivered: async () => {
          delivered = true
        },
      }),
    sink: {
      writeBatch: async (batch) => {
        written = batch
      },
    },
    markPending: async () => assert.fail('must not remain pending'),
    now: () => new Date('2026-08-16T12:00:00.000Z'),
  })

  assert.deepEqual(result, { status: 'delivered' })
  assert.equal(loaderCalled, false)
  assert.equal(delivered, true)
  assert.equal(written?.tweet_content_versions.length, 3)
  assert.equal(written?.tweet_engagement_observations.length, 0)
  assert.equal(written?.tweet_relationships.length, 0)
  assert.equal(JSON.stringify(written).includes('SENTINEL'), false)
})

test('allowed delivery reloads the original archive and never reconstructs content from PostgreSQL', async () => {
  let loaderCalled = false
  let delivered = false
  const manifest = createArchiveClickHouseManifest(archive, '9')
  const result = await attemptArchiveClickHouseDelivery({
    delivery: {
      archive_upload_id: manifest.archiveUploadId,
      account_id: manifest.accountId,
      tweet_ids: manifest.tweetIds,
      username: 'allowed_owner',
    },
    loadArchive: async () => {
      loaderCalled = true
      return archive
    },
    withOwnerPolicyLock: async (_accountId, operation) =>
      operation({
        ownerBlocked: false,
        resolvePolicies: async () => blockedDecisions(),
        resolveDeletedTweetIds: async () => new Set(),
        markDelivered: async () => {
          delivered = true
        },
      }),
    sink: { writeBatch: async () => undefined },
    markPending: async () => assert.fail('must not remain pending'),
  })
  assert.deepEqual(result, { status: 'delivered' })
  assert.equal(loaderCalled, true)
  assert.equal(delivered, true)
})

test('ClickHouse outage cannot roll back PostgreSQL completion and leaves a content-free retry pending', async () => {
  const manifest = createArchiveClickHouseManifest(archive, '9')
  let delivered = false
  let pendingCode = ''
  const result = await attemptArchiveClickHouseDelivery({
    delivery: {
      archive_upload_id: manifest.archiveUploadId,
      account_id: manifest.accountId,
      tweet_ids: manifest.tweetIds,
      username: 'allowed_owner',
    },
    archive,
    withOwnerPolicyLock: async (_accountId, operation) =>
      operation({
        ownerBlocked: false,
        resolvePolicies: async () => new Map(),
        resolveDeletedTweetIds: async () => new Set(),
        markDelivered: async () => {
          delivered = true
        },
      }),
    sink: {
      writeBatch: async () => {
        throw new Error('raw response with SENTINEL')
      },
    },
    markPending: async (code) => {
      pendingCode = code
    },
  })
  assert.deepEqual(result, {
    status: 'pending',
    errorCode: 'archive_clickhouse_delivery_failed',
  })
  assert.equal(delivered, false)
  assert.equal(pendingCode, 'archive_clickhouse_delivery_failed')
  assert.equal(pendingCode.includes('SENTINEL'), false)
})

test('allowed retry fails closed when the original archive is unavailable', async () => {
  let pendingCode = ''
  const result = await attemptArchiveClickHouseDelivery({
    delivery: {
      archive_upload_id: '9',
      account_id: '111',
      tweet_ids: ['100'],
      username: null,
    },
    withOwnerPolicyLock: async (_accountId, operation) =>
      operation({
        ownerBlocked: false,
        resolvePolicies: async () => new Map(),
        resolveDeletedTweetIds: async () => new Set(),
        markDelivered: async () => assert.fail('must not deliver'),
      }),
    sink: { writeBatch: async () => assert.fail('must not write') },
    markPending: async (code) => {
      pendingCode = code
    },
  })
  assert.deepEqual(result, {
    status: 'pending',
    errorCode: 'archive_source_unavailable',
  })
  assert.equal(pendingCode, 'archive_source_unavailable')
})

test('delivery manifest is content-free and historical uploads are not seeded', () => {
  const manifest = createArchiveClickHouseManifest(archive, '9')
  assert.deepEqual(Object.keys(manifest).sort(), [
    'accountId',
    'archiveUploadId',
    'tweetIds',
  ])
  assert.equal(JSON.stringify(manifest).includes('SENTINEL'), false)
  assert.equal(
    JSON.stringify(buildArchiveTombstoneBatch(manifest)).includes('SENTINEL'),
    false,
  )

  const migration = fs.readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../supabase/migrations/20260816200315_add_archive_clickhouse_delivery_state.sql',
    ),
    'utf8',
  )
  assert.equal(
    /INSERT\s+INTO\s+private\.archive_clickhouse_delivery/i.test(migration),
    false,
  )
  assert.equal(/FROM\s+public\.archive_upload/i.test(migration), false)
  assert.equal(
    /\b(full_text|username|profile|media|url)\b/i.test(migration),
    false,
  )

  const processor = fs.readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      'process_archive_upload.ts',
    ),
    'utf8',
  )
  const queueFirst = processor.indexOf(
    'await publishCanonicalArchiveQueueFirst(',
  )
  const compatibilityWrite = processor.indexOf(
    'await processSingleArchive(',
    queueFirst,
  )
  const completion = processor.indexOf(
    'const completed = await finishArchiveUpload(',
  )
  const directSink = processor.indexOf(
    'await attemptClickHouseDelivery(',
    completion,
  )
  const canonicalShadow = processor.indexOf(
    'await attemptCanonicalArchiveShadow(',
    directSink,
  )
  assert.ok(
    queueFirst >= 0 && compatibilityWrite > queueFirst &&
      completion > compatibilityWrite && directSink > completion &&
      canonicalShadow > directSink,
  )
  assert.match(processor, /jsonb_array_elements\(\$\{trx\.json\(items as never\)\}::jsonb\)/)
  assert.doesNotMatch(processor, /JSON\.stringify\(candidates\)/)
})

test('preserves all four extended attachments in the ClickHouse and canonical archive batch', () => {
  const media = ['701', '702', '703', '704'].map((id_str) => ({
    id_str, media_url_https: `https://example.com/${id_str}.jpg`, type: 'photo',
    sizes: { large: { w: 1200, h: 800 } },
  }))
  const source = {
    ...archive,
    tweets: [{ tweet: {
      ...archive.tweets[0].tweet,
      entities: { urls: [], user_mentions: [], media: media.slice(0, 1) },
      extended_entities: { media },
    } }],
  }
  const batch = buildArchiveClickHouseBatch(source, createArchiveClickHouseManifest(source, '9'), new Map(), '2026-09-06T00:00:00Z')
  assert.deepEqual(batch.tweet_media_versions.map((row) => row.media_id), ['701', '702', '703', '704'])
})

const graphArchive = {
  ...archive,
  like: [
    { like: { tweetId: '500', fullText: 'liked third-party text SENTINEL' } },
    { like: { tweetId: '500', fullText: 'duplicate like' } },
    { like: { tweetId: 'not-a-number' } },
    { like: { tweetId: '501' } },
  ],
  follower: [
    { follower: { accountId: '600' } },
    { follower: { accountId: '-1' } },
  ],
  following: [
    { following: { accountId: '700' } },
    { following: { accountId: '600' } },
  ],
}

test('likes and follow edges keep per-upload provenance and never carry liked text', () => {
  const manifest = createArchiveClickHouseManifest(graphArchive, '9')
  const batch = buildArchiveGraphBatch(
    graphArchive,
    manifest,
    '2026-10-16T12:00:00.000Z',
  )

  assert.deepEqual(
    batch.account_likes.map((row) => [
      row.account_id,
      row.liked_tweet_id,
      row.archive_upload_id,
      row.is_tombstone,
    ]),
    [
      ['111', '500', '9', 0],
      ['111', '501', '9', 0],
    ],
  )
  assert.deepEqual(
    batch.liked_tweet_versions.map((row) => [
      row.tweet_id,
      row.author_account_id,
      row.full_text,
      row.is_tombstone,
    ]),
    [
      ['500', null, '', 1],
      ['501', null, '', 1],
    ],
  )
  assert.deepEqual(
    batch.account_follows.map((row) => [
      row.direction,
      row.related_account_id,
      row.archive_upload_id,
    ]),
    [
      ['follower', '600'],
      ['following', '700'],
      ['following', '600'],
    ].map(([direction, id]) => [direction, id, '9']),
  )
  assert.equal(new Set(batch.account_likes.map((row) => row.event_id)).size, 2)
  assert.equal(JSON.stringify(batch).includes('SENTINEL'), false)
})

test('likes and follows are written only for an eligible, unblocked upload', async () => {
  const manifest = createArchiveClickHouseManifest(graphArchive, '9')
  const delivery = {
    archive_upload_id: manifest.archiveUploadId,
    account_id: manifest.accountId,
    tweet_ids: manifest.tweetIds,
    username: 'allowed_owner',
  }
  const attempt = async (ownerBlocked: boolean, graphEligible: boolean) => {
    const graphWrites: ArchiveClickHouseGraphBatch[] = []
    const result = await attemptArchiveClickHouseDelivery({
      delivery,
      archive: graphArchive,
      withOwnerPolicyLock: async (_accountId, operation) =>
        operation({
          ownerBlocked,
          graphEligible,
          resolvePolicies: async () => new Map(),
          resolveDeletedTweetIds: async () => new Set(),
          markDelivered: async () => undefined,
        }),
      sink: {
        writeBatch: async () => undefined,
        writeGraphBatch: async (batch) => {
          graphWrites.push(batch)
        },
      },
      markPending: async () => assert.fail('must not remain pending'),
    })
    assert.deepEqual(result, { status: 'delivered' })
    return graphWrites
  }

  assert.equal((await attempt(false, true))[0]?.account_likes.length, 2)
  // A deleted upload (or a disabled feature flag) must not be re-written.
  assert.equal((await attempt(false, false)).length, 0)
  // An opted-out owner contributes no edges, whatever the flag says.
  assert.equal((await attempt(true, true)).length, 0)
})

test('a failed likes/follows write leaves the whole delivery pending', async () => {
  const manifest = createArchiveClickHouseManifest(graphArchive, '9')
  let delivered = false
  let pendingCode = ''
  const result = await attemptArchiveClickHouseDelivery({
    delivery: {
      archive_upload_id: manifest.archiveUploadId,
      account_id: manifest.accountId,
      tweet_ids: manifest.tweetIds,
      username: 'allowed_owner',
    },
    archive: graphArchive,
    withOwnerPolicyLock: async (_accountId, operation) =>
      operation({
        ownerBlocked: false,
        graphEligible: true,
        resolvePolicies: async () => new Map(),
        resolveDeletedTweetIds: async () => new Set(),
        markDelivered: async () => {
          delivered = true
        },
      }),
    sink: {
      writeBatch: async () => undefined,
      writeGraphBatch: async () => {
        throw new Error('raw ClickHouse response with SENTINEL')
      },
    },
    markPending: async (code) => {
      pendingCode = code
    },
  })
  assert.equal(result.status, 'pending')
  assert.equal(delivered, false)
  assert.equal(pendingCode, 'archive_clickhouse_delivery_failed')
})

test('purge plans match each PostgreSQL deletion path', () => {
  const request = (
    reason: ArchiveGraphPurgeRequest['reason'],
    archiveUploadId: string | null = null,
  ): ArchiveGraphPurgeRequest => ({
    id: '42',
    purge_scope: archiveUploadId ? 'archive_upload' : 'account',
    account_id: '111',
    archive_upload_id: archiveUploadId,
    reason,
  })
  const state = (existingUploadIds: string[], ownerBlocked = false) => ({
    existingUploadIds,
    ownerBlocked,
    maxUploadId: '20',
  })

  assert.deepEqual(planArchiveGraphPurge(request('delete_single_archive', '9'), state(['9', '10'])), {
    accountId: '111',
    archiveUploadId: '9',
    keepUploadIds: [],
    maxUploadId: '20',
    purgeLikedTweetAuthor: false,
    requestId: '42',
  })
  // A re-upload created after "delete all my archives" survives the purge.
  assert.deepEqual(planArchiveGraphPurge(request('delete_user_archive'), state(['12'])).keepUploadIds, ['12'])
  // An opt-out keeps nothing and also tombstones liked text the account wrote.
  const optOut = planArchiveGraphPurge(request('policy_tombstone'), state(['12'], true))
  assert.deepEqual(optOut.keepUploadIds, [])
  assert.equal(optOut.purgeLikedTweetAuthor, true)
  // Replayed after the account opted back in and re-uploaded: keep the new upload.
  assert.deepEqual(planArchiveGraphPurge(request('policy_tombstone'), state(['12'])).keepUploadIds, ['12'])
  assert.throws(
    () => planArchiveGraphPurge({ ...request('policy_tombstone'), account_id: 'policy_unknown:1' }, state([])),
    /invalid_graph_purge_request/,
  )
  assert.throws(
    () => planArchiveGraphPurge(request('delete_single_archive'), state([])),
    /invalid_graph_purge_request/,
  )
})

test('a purge completes its duplicates and runs no ClickHouse work under the lock', async () => {
  const request: ArchiveGraphPurgeRequest = {
    id: '42',
    purge_scope: 'account',
    account_id: '111',
    archive_upload_id: null,
    reason: 'delete_user_archive',
  }
  const events: string[] = []
  let plan: ArchiveGraphPurgePlan | undefined
  let completedIds: string[] = []
  const ok = await attemptArchiveGraphPurge({
    request,
    readStateUnderPolicyLock: async () => {
      events.push('state')
      return {
        requestPending: true,
        existingUploadIds: ['12'],
        ownerBlocked: false,
        maxUploadId: '12',
        coveredRequestIds: ['43', '44'],
      }
    },
    sink: {
      purgeGraph: async (value) => {
        events.push('purge')
        plan = value
      },
    },
    markCompleted: async (ids) => {
      events.push('complete')
      completedIds = ids
    },
    markPending: async () => assert.fail('must not remain pending'),
  })
  assert.deepEqual(ok, { status: 'completed' })
  assert.deepEqual(events, ['state', 'purge', 'complete'])
  assert.deepEqual(plan?.keepUploadIds, ['12'])
  assert.equal(plan?.maxUploadId, '12')
  assert.deepEqual(completedIds, ['42', '43', '44'])

  // Already completed by an earlier duplicate: nothing to do.
  const skipped = await attemptArchiveGraphPurge({
    request,
    readStateUnderPolicyLock: async () => ({
      requestPending: false,
      existingUploadIds: [],
      ownerBlocked: false,
      maxUploadId: '12',
      coveredRequestIds: [],
    }),
    sink: { purgeGraph: async () => assert.fail('must not purge') },
    markCompleted: async () => assert.fail('must not complete again'),
    markPending: async () => assert.fail('must not remain pending'),
  })
  assert.deepEqual(skipped, { status: 'completed' })

  let pendingCode = ''
  const failed = await attemptArchiveGraphPurge({
    request,
    readStateUnderPolicyLock: async () => ({
      requestPending: true,
      existingUploadIds: [],
      ownerBlocked: false,
      maxUploadId: '12',
      coveredRequestIds: ['43'],
    }),
    sink: {
      purgeGraph: async () => {
        throw new Error('ClickHouse said SENTINEL')
      },
    },
    markCompleted: async () => assert.fail('must not complete'),
    markPending: async (code) => {
      pendingCode = code
    },
  })
  assert.equal(failed.status, 'pending')
  assert.equal(pendingCode, 'archive_clickhouse_graph_purge_failed')
})

const tweetPurge = (
  overrides: Partial<ArchiveTweetPurgeRequest> = {},
): ArchiveTweetPurgeRequest => ({
  id: '7',
  purge_scope: 'tweets',
  account_id: '111',
  reason: 'delete_own_tweets',
  tweet_ids: ['30', '20', '30'],
  ...overrides,
})

test('a tweet purge plan keeps only valid, de-duplicated tweet IDs', () => {
  assert.deepEqual(planArchiveTweetPurge(tweetPurge()), {
    accountId: '111',
    tweetIds: ['20', '30'],
    requestId: '7',
  })
  assert.deepEqual(
    planArchiveTweetPurge(tweetPurge({ reason: 'operator_backfill' })).tweetIds,
    ['20', '30'],
  )
  for (const invalid of [
    tweetPurge({ tweet_ids: [] }),
    tweetPurge({ tweet_ids: null }),
    tweetPurge({ tweet_ids: ['20', 'abc'] }),
    tweetPurge({ tweet_ids: ['18446744073709551616'] }),
    tweetPurge({ tweet_ids: Array.from({ length: 101 }, (_, i) => String(i + 1)) }),
    tweetPurge({ account_id: 'policy_unknown:1' }),
    tweetPurge({ reason: 'policy_tombstone' as never }),
    tweetPurge({ purge_scope: 'account' as never }),
  ]) {
    assert.throws(() => planArchiveTweetPurge(invalid), /invalid_tweet_purge_request/)
  }
})

test('tweet purges back off exponentially and stop failed after the attempt cap', () => {
  assert.deepEqual(nextTweetPurgeRetry(0), { state: 'pending', delaySeconds: 300 })
  assert.deepEqual(nextTweetPurgeRetry(1), { state: 'pending', delaySeconds: 600 })
  assert.deepEqual(nextTweetPurgeRetry(3), { state: 'pending', delaySeconds: 2400 })
  // Capped at six hours.
  assert.deepEqual(nextTweetPurgeRetry(7), { state: 'pending', delaySeconds: 21600 })
  assert.deepEqual(
    nextTweetPurgeRetry(ARCHIVE_TWEET_PURGE_MAX_ATTEMPTS - 2),
    { state: 'pending', delaySeconds: 21600 },
  )
  assert.deepEqual(nextTweetPurgeRetry(ARCHIVE_TWEET_PURGE_MAX_ATTEMPTS - 1), { state: 'failed' })
  assert.deepEqual(nextTweetPurgeRetry(99), { state: 'failed' })
  // Garbage attempt counts never shorten the delay below the first step.
  assert.deepEqual(nextTweetPurgeRetry(Number.NaN), { state: 'pending', delaySeconds: 300 })
})

const NO_WAIT = { markerWaitMs: 0 }
const ATTRIBUTION_ENV = {
  ARCHIVE_SCRAPER_ATTRIBUTION_PURGE_ENABLED: 'true',
  ATTRIBUTION_PURGE_CLICKHOUSE_URL: 'http://clickhouse.invalid:8123',
  ATTRIBUTION_PURGE_CLICKHOUSE_USER: 'ca_attribution_purger',
  ATTRIBUTION_PURGE_CLICKHOUSE_PASSWORD: 'secret',
}

/** A fake ClickHouse: answers counts from a script, records every statement. */
function fakeAttributionClickHouse(counts: string[], failWith?: { status: number; code: string }) {
  const calls: Array<{ query: string; params: Record<string, string>; user: string }> = []
  const fetchImpl = (async (input: URL, init: RequestInit) => {
    const params = Object.fromEntries(
      [...input.searchParams].filter(([key]) => key.startsWith('param_')),
    )
    const auth = Buffer.from(String((init.headers as Record<string, string>).Authorization).slice(6), 'base64')
      .toString()
    calls.push({ query: String(init.body), params, user: auth.split(':')[0] })
    if (failWith) {
      return new Response('Code: 81. DB::Exception: echoes 123456', {
        status: failWith.status,
        headers: { 'X-ClickHouse-Exception-Code': failWith.code },
      })
    }
    const body = String(init.body).startsWith('SELECT') ? `${counts.shift() ?? '0'}\n` : ''
    return new Response(body, { status: 200 })
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

test('scraper attribution purge is a no-op unless its flag is on', async () => {
  const { calls, fetchImpl } = fakeAttributionClickHouse([])
  await scraperAttributionPurgerFromEnv({}, fetchImpl)({ kind: 'account', requestId: '1', accountId: '2' })
  assert.equal(calls.length, 0)
})

test('scraper attribution purge fails closed without credentials or the private database', async () => {
  await assert.rejects(
    scraperAttributionPurgerFromEnv({ ARCHIVE_SCRAPER_ATTRIBUTION_PURGE_ENABLED: 'true' })({
      kind: 'account',
      requestId: '1',
      accountId: '2',
    }),
    { code: 'attribution_purge_unconfigured' },
  )
  for (const [code, expected] of [
    ['81', 'attribution_database_missing'],
    ['60', 'attribution_table_missing'],
    ['497', 'attribution_access_denied'],
    // Any other marker failure has its own code.
    ['999', 'attribution_marker_insert_failed'],
  ]) {
    const { fetchImpl } = fakeAttributionClickHouse([], { status: code === '999' ? 500 : 404, code })
    await assert.rejects(
      scraperAttributionPurgerFromEnv(ATTRIBUTION_ENV, fetchImpl, NO_WAIT)({
        kind: 'account',
        requestId: '1',
        accountId: '2',
      }),
      (error: { code: string; message: string }) => {
        assert.equal(error.code, expected)
        // The response body (which can echo ids) never reaches the error.
        assert.doesNotMatch(error.message, /123456/)
        return true
      },
    )
  }
})

test('an opt-out deletes attribution of the account\'s tweets and of its captures', async () => {
  // account: 3 rows then 0; scraper: 2 rows then 0.
  const { calls, fetchImpl } = fakeAttributionClickHouse(['3', '0', '2', '0'])
  await scraperAttributionPurgerFromEnv(ATTRIBUTION_ENV, fetchImpl, NO_WAIT)({
    kind: 'account',
    requestId: '9',
    accountId: '111',
  })
  assert.ok(calls.every((call) => call.user === 'ca_attribution_purger'))
  // Markers first: the account and the scraper, before any count or delete.
  assert.equal(
    calls[0].query,
    "INSERT INTO community_archive_private.tweet_scraper_attribution_purges (kind, value, reason) VALUES ('account', toString({account:UInt64}), 'policy_tombstone'), ('scraper', toString({account:UInt64}), 'policy_tombstone')",
  )
  assert.deepEqual(calls[0].params, { param_account: '111' })
  const deletes = calls.filter((call) => call.query.startsWith('ALTER'))
  assert.equal(deletes.length, 2)
  assert.match(
    deletes[0].query,
    /^ALTER TABLE community_archive_private\.tweet_scraper_attribution DELETE WHERE tweet_id IN \(SELECT tweet_id FROM community_archive\.tweet_analytics_versions WHERE account_id = \{account:UInt64\}\)\s+SETTINGS mutations_sync = 2$/,
  )
  assert.deepEqual(deletes[0].params, { param_account: '111' })
  assert.match(deletes[1].query, /DELETE WHERE scraper_user_id = \{scraper:String\}/)
  assert.deepEqual(deletes[1].params, { param_scraper: '111' })
})

test('a tweet purge deletes attribution only for tweets the requester authored', async () => {
  const { calls, fetchImpl } = fakeAttributionClickHouse(['1', '0'])
  await scraperAttributionPurgerFromEnv(ATTRIBUTION_ENV, fetchImpl, NO_WAIT)({
    kind: 'tweets',
    requestId: '9',
    accountId: '111',
    tweetIds: ['20', '30'],
  })
  const [marker, , del] = calls
  // One marker per requested tweet the requester authored.
  assert.equal(
    marker.query,
    "INSERT INTO community_archive_private.tweet_scraper_attribution_purges (kind, value, reason) SELECT DISTINCT 'tweet', toString(tweet_id), {reason:String} FROM community_archive.tweet_analytics_versions WHERE account_id = {account:UInt64} AND tweet_id IN {tweets:Array(UInt64)}",
  )
  assert.deepEqual(marker.params, {
    param_account: '111',
    param_tweets: '[20,30]',
    param_reason: 'delete_own_tweets',
  })
  assert.match(
    del.query,
    /DELETE WHERE tweet_id IN \{tweets:Array\(UInt64\)\} AND tweet_id IN \(SELECT tweet_id FROM community_archive\.tweet_analytics_versions WHERE account_id = \{account:UInt64\} AND tweet_id IN \{tweets:Array\(UInt64\)\}\)/,
  )
  assert.deepEqual(del.params, { param_account: '111', param_tweets: '[20,30]' })

  // Nothing matches: markers are still written, but no mutation runs.
  const quiet = fakeAttributionClickHouse(['0'])
  await scraperAttributionPurgerFromEnv(ATTRIBUTION_ENV, quiet.fetchImpl, NO_WAIT)({
    kind: 'tweets',
    requestId: '9',
    accountId: '111',
    tweetIds: ['20'],
  })
  assert.deepEqual(quiet.calls.map((call) => call.query.split(' ')[0]), ['INSERT', 'SELECT'])

  // Rows left after the delete: the request stays pending.
  const stuck = fakeAttributionClickHouse(['1', '1'])
  await assert.rejects(
    scraperAttributionPurgerFromEnv(ATTRIBUTION_ENV, stuck.fetchImpl, NO_WAIT)({
      kind: 'tweets',
      requestId: '9',
      accountId: '111',
      tweetIds: ['20'],
    }),
    { code: 'attribution_purge_incomplete' },
  )
  await assert.rejects(
    scraperAttributionPurgerFromEnv(ATTRIBUTION_ENV, stuck.fetchImpl, NO_WAIT)({
      kind: 'tweets',
      requestId: '9',
      accountId: '111',
      tweetIds: ['20 OR 1=1'],
    }),
    { code: 'invalid_attribution_purge_request' },
  )
})

test('a batch writes every marker, waits once, then purges without waiting again', async () => {
  const { calls, fetchImpl } = fakeAttributionClickHouse([])
  const sleeps: number[] = []
  let clock = 1_000
  const purger = scraperAttributionPurgerFromEnv(ATTRIBUTION_ENV, fetchImpl, {
    sleep: async (ms) => {
      sleeps.push(ms)
      clock += ms
    },
    now: () => clock,
  })
  const targets = attributionTargetsForPurges([
    { id: '1', purge_scope: 'account', account_id: '111', reason: 'policy_tombstone' },
    // An archive deletion leaves attribution alone: no marker.
    { id: '2', purge_scope: 'account', account_id: '222', reason: 'delete_user_archive' },
    { id: '3', purge_scope: 'tweets', account_id: '333', reason: 'operator_backfill', tweet_ids: ['9', '8', '9'] },
  ])
  assert.deepEqual(targets, [
    { kind: 'account', requestId: '1', accountId: '111' },
    { kind: 'tweets', requestId: '3', accountId: '333', tweetIds: ['8', '9'], reason: 'operator_backfill' },
  ])
  await purger.prepare(targets)
  assert.deepEqual(sleeps, [90_000])
  assert.deepEqual(calls.map((call) => call.query.split(' ')[0]), ['INSERT', 'INSERT'])
  assert.equal(calls[1].params.param_reason, 'operator_backfill')

  calls.length = 0
  await purger({ kind: 'account', requestId: '1', accountId: '111' })
  await purger({ kind: 'tweets', requestId: '3', accountId: '333', tweetIds: ['8', '9'] })
  // No second wait and no second marker: counts only (nothing matches).
  assert.deepEqual(sleeps, [90_000])
  assert.deepEqual(calls.map((call) => call.query.split(' ')[0]), ['SELECT', 'SELECT', 'SELECT'])

  // A request the batch did not prepare writes its own markers and waits.
  calls.length = 0
  await purger({ kind: 'account', requestId: '4', accountId: '444' })
  assert.deepEqual(sleeps, [90_000, 90_000])
  assert.equal(calls[0].query.split(' ')[0], 'INSERT')
})

test('a failed marker insert keeps that request pending and deletes nothing', async () => {
  const failing = fakeAttributionClickHouse([], { status: 500, code: '999' })
  const sleeps: number[] = []
  const purger = scraperAttributionPurgerFromEnv(ATTRIBUTION_ENV, failing.fetchImpl, {
    sleep: async (ms) => void sleeps.push(ms),
  })
  await purger.prepare([{ kind: 'account', requestId: '1', accountId: '111' }])
  // Nothing was marked, so there is nothing to wait for.
  assert.deepEqual(sleeps, [])
  failing.calls.length = 0
  await assert.rejects(purger({ kind: 'account', requestId: '1', accountId: '111' }), {
    code: 'attribution_marker_insert_failed',
  })
  assert.equal(failing.calls.length, 0)
})

test('the scraper attribution hook runs after a successful purge and before completion', async () => {
  const events: string[] = []
  const targets: ScraperAttributionPurgeTarget[] = []
  const hook = async (target: ScraperAttributionPurgeTarget) => {
    events.push(`attribution:${target.kind}`)
    targets.push(target)
  }
  await attemptArchiveTweetPurge({
    request: tweetPurge(),
    sink: { tweetsWithoutOtherAuthors: async (_account: string, ids: string[]) => ids, tombstoneTweets: async () => (events.push('tombstone'), { tombstoned: 1 }) },
    purgeScraperAttribution: hook,
    markCompleted: async () => {
      events.push('complete')
    },
    markPending: async () => assert.fail('must not remain pending'),
  })
  assert.deepEqual(events, ['tombstone', 'attribution:tweets', 'complete'])
  assert.deepEqual(targets[0], {
    kind: 'tweets',
    requestId: '7',
    accountId: '111',
    tweetIds: ['20', '30'],
    reason: 'delete_own_tweets',
  })

  // An opt-out removes the account's attribution; an archive deletion does not.
  const graphState = {
    requestPending: true,
    existingUploadIds: [],
    ownerBlocked: true,
    maxUploadId: '12',
    coveredRequestIds: [],
  }
  for (const reason of ['policy_tombstone', 'delete_user_archive'] as const) {
    events.length = 0
    await attemptArchiveGraphPurge({
      request: { id: '42', purge_scope: 'account', account_id: '111', archive_upload_id: null, reason },
      readStateUnderPolicyLock: async () => graphState,
      sink: { purgeGraph: async () => void events.push('purge') },
      purgeScraperAttribution: hook,
      markCompleted: async () => void events.push('complete'),
      markPending: async () => assert.fail('must not remain pending'),
    })
    assert.deepEqual(
      events,
      reason === 'policy_tombstone'
        ? ['purge', 'attribution:account', 'complete']
        : ['purge', 'complete'],
    )
  }

  // A failing hook keeps the request pending.
  let pending = ''
  const failed = await attemptArchiveTweetPurge({
    request: tweetPurge(),
    sink: { tweetsWithoutOtherAuthors: async (_account: string, ids: string[]) => ids, tombstoneTweets: async () => ({ tombstoned: 1 }) },
    purgeScraperAttribution: scraperAttributionPurgerFromEnv({
      ARCHIVE_SCRAPER_ATTRIBUTION_PURGE_ENABLED: 'true',
    }),  // enabled without credentials
    markCompleted: async () => assert.fail('must not complete'),
    markPending: async (code) => {
      pending = code
    },
  })
  assert.equal(failed.status, 'pending')
  assert.equal(pending, 'attribution_purge_unconfigured')
})

test('a tweet purge completes after the sink tombstones, and stays pending on failure', async () => {
  const events: string[] = []
  const ok = await attemptArchiveTweetPurge({
    request: tweetPurge(),
    sink: {
      tweetsWithoutOtherAuthors: async (_account, ids) => ids,
      tombstoneTweets: async (plan) => {
        events.push(`tombstone:${plan.accountId}:${plan.tweetIds.join(',')}`)
        return { tombstoned: 2 }
      },
    },
    markCompleted: async () => {
      events.push('complete')
    },
    markPending: async () => assert.fail('must not remain pending'),
  })
  assert.deepEqual(ok, { status: 'completed', tombstoned: 2, notOwned: 0 })
  assert.deepEqual(events, ['tombstone:111:20,30', 'complete'])

  let pendingCode = ''
  const invalid = await attemptArchiveTweetPurge({
    request: tweetPurge({ tweet_ids: [] }),
    sink: {
      tweetsWithoutOtherAuthors: async () => assert.fail('must not reach ClickHouse'),
      tombstoneTweets: async () => assert.fail('must not reach ClickHouse'),
    },
    markCompleted: async () => assert.fail('must not complete'),
    markPending: async (code) => {
      pendingCode = code
    },
  })
  assert.deepEqual(invalid, { status: 'pending', errorCode: 'invalid_tweet_purge_request' })
  assert.equal(pendingCode, 'invalid_tweet_purge_request')

  const failed = await attemptArchiveTweetPurge({
    request: tweetPurge(),
    sink: {
      tweetsWithoutOtherAuthors: async (_account, ids) => ids,
      tombstoneTweets: async () => {
        throw new Error('ClickHouse said SENTINEL')
      },
    },
    markCompleted: async () => assert.fail('must not complete'),
    markPending: async (code) => {
      pendingCode = code
    },
  })
  // Error text can echo tweet content; only a fixed code is recorded.
  assert.deepEqual(failed, { status: 'pending', errorCode: 'archive_clickhouse_tweet_purge_failed' })
})

// Opt-in: CLICKHOUSE_TEST_URL=http://127.0.0.1:8123 CLICKHOUSE_TEST_USER=...
// CLICKHOUSE_TEST_PASSWORD=... against a scratch server with
// ops/clickhouse-likes-follows/schema.sql applied. Never point it at production.
const integrationUrl = process.env.CLICKHOUSE_TEST_URL
test(
  'ClickHouse purge removes exactly the targeted likes and follows',
  { skip: !integrationUrl && 'CLICKHOUSE_TEST_URL is not set' },
  async () => {
    const sink = new ArchiveClickHouseSink(
      integrationUrl!,
      process.env.CLICKHOUSE_TEST_DATABASE || 'community_archive',
      process.env.CLICKHOUSE_TEST_USER || 'default',
      process.env.CLICKHOUSE_TEST_PASSWORD || '',
    )
    await sink.graphHealthCheck()
    const owner = '98765432100000001'
    const ownerArchive = (upload: string, likes: string[], follows: string[]) => ({
      ...graphArchive,
      account: [{ account: { ...archive.account[0].account, accountId: owner } }],
      like: likes.map((tweetId) => ({ like: { tweetId } })),
      follower: follows.map((accountId) => ({ follower: { accountId } })),
      following: [],
      upload,
    })
    const write = async (upload: string, likes: string[], follows: string[]) => {
      const source = ownerArchive(upload, likes, follows)
      await sink.writeGraphBatch(
        buildArchiveGraphBatch(source, createArchiveClickHouseManifest(source, upload)),
      )
    }
    const execute = async (sql: string) => {
      const response = await fetch(integrationUrl!, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${process.env.CLICKHOUSE_TEST_USER || 'default'}:${process.env.CLICKHOUSE_TEST_PASSWORD || ''}`).toString('base64')}`,
        },
        body: sql,
      })
      assert.equal(response.ok, true, await response.clone().text())
      return (await response.text()).trim()
    }
    const rows = (sql: string) => execute(`${sql} FORMAT TSV`)
    const liveLikes = () => rows(`
      SELECT arrayStringConcat(arraySort(groupUniqArray(toString(liked_tweet_id))), ',')
      FROM community_archive.account_likes FINAL
      WHERE account_id = ${owner} AND is_tombstone = 0`)

    // Start clean even after an interrupted earlier run.
    for (const table of ['account_likes', 'account_follows']) {
      await execute(`ALTER TABLE community_archive.${table} DELETE WHERE account_id = ${owner} SETTINGS mutations_sync = 2`)
    }
    await execute(`ALTER TABLE community_archive.liked_tweet_versions DELETE WHERE tweet_id = 77 SETTINGS mutations_sync = 2`)

    // Upload 9001 and 9002 overlap on tweet 2.
    await write('9001', ['1', '2'], ['11'])
    await write('9002', ['2', '3'], ['12'])
    await execute(`INSERT INTO community_archive.liked_tweet_versions
      (tweet_id, author_account_id, full_text, is_tombstone, source, event_id, observed_at)
      VALUES (77, ${owner}, 'attributed liked text', 0, 'supabase_graph_backfill', 'pg:liked_tweets:77', now64(3) - 60)`)
    assert.equal(await liveLikes(), '1,2,3')

    // Deleting one upload keeps edges another retained upload contributes.
    await sink.purgeGraph({ accountId: owner, archiveUploadId: '9001', keepUploadIds: [], maxUploadId: '9002', purgeLikedTweetAuthor: false, requestId: '1' })
    assert.equal(await liveLikes(), '2,3')

    // "Delete all" keeps an upload created after the deletion, and one
    // delivered while the purge runs (above the upload-ID bound).
    await write('9003', ['4'], [])
    await write('9004', ['5'], [])
    await sink.purgeGraph({ accountId: owner, archiveUploadId: null, keepUploadIds: ['9003'], maxUploadId: '9003', purgeLikedTweetAuthor: false, requestId: '2' })
    assert.equal(await liveLikes(), '4,5')

    // An opt-out removes every row and the liked text the account authored.
    await sink.purgeGraph({ accountId: owner, archiveUploadId: null, keepUploadIds: [], maxUploadId: '9004', purgeLikedTweetAuthor: true, requestId: '3' })
    assert.equal(await rows(`SELECT count() FROM community_archive.account_likes WHERE account_id = ${owner}`), '0')
    assert.equal(await rows(`SELECT count() FROM community_archive.account_follows WHERE account_id = ${owner}`), '0')
    assert.equal(await rows(`
      SELECT concat(toString(argMax(is_tombstone, observed_at)), ':', argMax(full_text, observed_at))
      FROM community_archive.liked_tweet_versions WHERE tweet_id = 77`), '1:')
    assert.equal(await rows(`SELECT count() FROM community_archive.liked_tweet_versions WHERE tweet_id = 77 AND full_text != ''`), '0')

    // Purges are idempotent once nothing remains.
    await sink.purgeGraph({ accountId: owner, archiveUploadId: null, keepUploadIds: [], maxUploadId: '9004', purgeLikedTweetAuthor: true, requestId: '3' })
  },
)

// Opt-in, same scratch server as above with ops/clickhouse-test/analytics-schema.sql
// (tweet tables) applied. Never point it at production.
test(
  'ClickHouse tweet purge tombstones only the requesting account\'s live tweets',
  { skip: !integrationUrl && 'CLICKHOUSE_TEST_URL is not set' },
  async () => {
    const database = process.env.CLICKHOUSE_TEST_DATABASE || 'community_archive'
    const sink = new ArchiveClickHouseSink(
      integrationUrl!,
      database,
      process.env.CLICKHOUSE_TEST_USER || 'default',
      process.env.CLICKHOUSE_TEST_PASSWORD || '',
    )
    await sink.healthCheck()
    const execute = async (sql: string) => {
      const response = await fetch(integrationUrl!, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${process.env.CLICKHOUSE_TEST_USER || 'default'}:${process.env.CLICKHOUSE_TEST_PASSWORD || ''}`).toString('base64')}`,
        },
        body: sql,
      })
      assert.equal(response.ok, true, await response.clone().text())
      return (await response.text()).trim()
    }
    const rows = (sql: string) => execute(`${sql} FORMAT TSV`)
    const owner = '98765432100000002'
    const other = '98765432100000003'
    const [mine, mineOld, theirs, absent] = [
      '1900000000000000001',
      '1900000000000000002',
      '1900000000000000003',
      '1900000000000000004',
    ]
    const ids = [mine, mineOld, theirs, absent]
    for (const table of [
      'tweet_content_versions',
      'tweet_engagement_observations',
      'tweet_analytics_versions',
    ]) {
      await execute(`ALTER TABLE ${database}.${table} DELETE WHERE tweet_id IN (${ids.join(',')}) SETTINGS mutations_sync = 2`)
    }
    // Two live tweets of the owner (one with a future-dated version, as a
    // clock-skewed writer could leave), one of another account.
    const version = (tweetId: string, accountId: string, observed: string) => `
      (${tweetId}, ${accountId}, '2021-03-04 05:06:07.000', 'text ${tweetId}', NULL, NULL, NULL, 5, 1, 0, 'archive_upload', 'archive:1:tweet:${tweetId}', ${observed})`
    await execute(`INSERT INTO ${database}.tweet_analytics_versions
      (tweet_id, account_id, created_at, full_text, reply_to_tweet_id, reply_to_user_id, reply_to_username, favorite_count, retweet_count, is_tombstone, source, event_id, observed_at)
      VALUES ${version(mine, owner, 'now64(3) - 60')}, ${version(mineOld, owner, "now64(3) + toIntervalHour(1)")}, ${version(theirs, other, 'now64(3) - 60')}`)
    await execute(`INSERT INTO ${database}.tweet_content_versions
      (tweet_id, account_id, created_at, full_text, reply_to_tweet_id, reply_to_user_id, reply_to_username, is_tombstone, source, event_id, observed_at)
      VALUES (${mine}, ${owner}, '2021-03-04 05:06:07.000', 'text', NULL, NULL, NULL, 0, 'archive_upload', 'archive:1:tweet:${mine}', now64(3) - 60)`)

    // Other accounts' likes copy the text into liked_tweet_versions (when the
    // likes/follows schema is applied): the owner's tweet, another author's,
    // and one whose newest copy has no author (an archive like row).
    const likedTable = (await rows(`SELECT count() FROM system.tables WHERE database = '${database}' AND name = 'liked_tweet_versions'`)) === '1'
    if (likedTable) {
      await execute(`ALTER TABLE ${database}.liked_tweet_versions DELETE WHERE tweet_id IN (${ids.join(',')}) SETTINGS mutations_sync = 2`)
      await execute(`INSERT INTO ${database}.liked_tweet_versions
        (tweet_id, author_account_id, full_text, is_tombstone, source, event_id, observed_at)
        VALUES (${mine}, ${owner}, 'liked copy', 0, 'refresh', 'r:${mine}', now64(3) + toIntervalHour(1)),
               (${theirs}, ${other}, 'their copy', 0, 'refresh', 'r:${theirs}', now64(3) - 60),
               (${mineOld}, ${owner}, 'old copy', 0, 'refresh', 'r:${mineOld}', now64(3) - 120),
               (${mineOld}, NULL, '', 1, 'archive_upload', 'a:${mineOld}', now64(3) - 60)`)
    }
    const likedLatest = (tweetId: string) => rows(`
      SELECT concat(toString(t.1), ':', ifNull(toString(t.2), 'null'), ':', t.3)
      FROM (SELECT argMax(tuple(is_tombstone, author_account_id, full_text), tuple(observed_at, source, event_id)) AS t
            FROM ${database}.liked_tweet_versions WHERE tweet_id = ${tweetId})`)

    const liveFinal = (accountId: string) => rows(`
      SELECT arrayStringConcat(arraySort(groupArray(toString(tweet_id))), ',')
      FROM ${database}.tweet_analytics_versions FINAL
      WHERE account_id = ${accountId} AND is_tombstone = 0 AND tweet_id IN (${ids.join(',')})`)
    assert.equal(await liveFinal(owner), [mine, mineOld].join(','))

    // The request names another account's tweet and an unknown ID too.
    const result = await sink.tombstoneTweets({ accountId: owner, tweetIds: ids, requestId: '91' })
    assert.deepEqual(result, { tombstoned: 2, likedTombstoned: likedTable ? 1 : 0 })
    assert.equal(await liveFinal(owner), '')
    assert.equal(await liveFinal(other), theirs)
    if (likedTable) {
      // Newer than the future-dated copy: the hold contract's tombstone row
      // (no author, no text).
      assert.equal(await likedLatest(mine), '1:null:')
      assert.equal(await likedLatest(theirs), `0:${other}:their copy`)
      assert.equal(await likedLatest(mineOld), '1:null:')
    }

    // Latest-version readers see a content-free tombstone that keeps the
    // account and created_at, and the content table agrees.
    assert.equal(await rows(`
      SELECT concat(toString(t.1), ':', toString(t.2), ':', toString(t.3), ':', t.4)
      FROM (SELECT argMax(tuple(is_tombstone, account_id, created_at, full_text), tuple(observed_at, source, event_id)) AS t
            FROM ${database}.tweet_analytics_versions WHERE tweet_id = ${mineOld})`),
      `1:${owner}:2021-03-04 05:06:07.000:`)
    assert.equal(await rows(`
      SELECT argMax(is_tombstone, tuple(observed_at, source, event_id))
      FROM ${database}.tweet_content_versions WHERE tweet_id = ${mine}`), '1')
    assert.equal(await rows(`
      SELECT argMax(favorite_count, tuple(observed_at, source, event_id))
      FROM ${database}.tweet_engagement_observations WHERE tweet_id = ${mine}`), '0')

    // Idempotent: nothing left to tombstone, nothing written.
    const before = await rows(`SELECT count() FROM ${database}.tweet_analytics_versions WHERE tweet_id IN (${ids.join(',')})`)
    assert.deepEqual(
      await sink.tombstoneTweets({ accountId: owner, tweetIds: ids, requestId: '91' }),
      { tombstoned: 0, likedTombstoned: 0 },
    )
    if (likedTable) {
      // A retry after the tweet tombstones finds a late liked copy too.
      await execute(`INSERT INTO ${database}.liked_tweet_versions
        (tweet_id, author_account_id, full_text, is_tombstone, source, event_id, observed_at)
        VALUES (${mine}, ${owner}, 'late copy', 0, 'refresh', 'r2:${mine}', now64(3) + toIntervalHour(2))`)
      assert.deepEqual(
        await sink.tombstoneTweets({ accountId: owner, tweetIds: ids, requestId: '91' }),
        { tombstoned: 0, likedTombstoned: 1 },
      )
      assert.equal(await likedLatest(mine), '1:null:')
    }

    // Content live again while the analytics row is already a tombstone (a
    // re-ingest, or a partial earlier run): tombstoned again, not stalled.
    await execute(`INSERT INTO ${database}.tweet_content_versions
      (tweet_id, account_id, created_at, full_text, reply_to_tweet_id, reply_to_user_id, reply_to_username, is_tombstone, source, event_id, observed_at)
      VALUES (${mine}, ${owner}, '2021-03-04 05:06:07.000', 'back again', NULL, NULL, NULL, 0, 'firehose', 'reingest:${mine}', now64(3) + toIntervalHour(3))`)
    assert.equal(
      (await sink.tombstoneTweets({ accountId: owner, tweetIds: ids, requestId: '92' })).tombstoned,
      1,
    )
    for (const table of ['tweet_content_versions', 'tweet_analytics_versions']) {
      assert.equal(await rows(`
        SELECT argMax(is_tombstone, tuple(observed_at, source, event_id))
        FROM ${database}.${table} WHERE tweet_id = ${mine}`), '1', table)
    }
    assert.equal(await rows(`
      SELECT argMax(created_at, tuple(observed_at, source, event_id))
      FROM ${database}.tweet_content_versions WHERE tweet_id = ${mine}`), '2021-03-04 05:06:07.000')
    // And another author's live content is never tombstoned for this account.
    await execute(`INSERT INTO ${database}.tweet_content_versions
      (tweet_id, account_id, created_at, full_text, reply_to_tweet_id, reply_to_user_id, reply_to_username, is_tombstone, source, event_id, observed_at)
      VALUES (${theirs}, ${other}, '2021-03-04 05:06:07.000', 'theirs', NULL, NULL, NULL, 0, 'firehose', 'c:${theirs}', now64(3))`)
    assert.equal(
      (await sink.tombstoneTweets({ accountId: owner, tweetIds: [theirs], requestId: '93' })).tombstoned,
      0,
    )
    // The processor's ownership check: only the other author's tweet is excluded.
    assert.deepEqual(await sink.tweetsWithoutOtherAuthors(owner, ids), [mine, mineOld, absent])
    assert.deepEqual(await sink.tweetsWithoutOtherAuthors(other, ids), [theirs, absent])
    assert.equal(
      await rows(`SELECT count() FROM ${database}.tweet_analytics_versions WHERE tweet_id IN (${ids.join(',')})`),
      before,
    )
  },
)

// Opt-in: the CLICKHOUSE_TEST_* administrator plus ATTRIBUTION_PURGE_TEST_USER
// and _PASSWORD for a ca_attribution_purger created by the control-panel
// ops/clickhouse-tweet-attribution schema.sql, access.sql and views.sql on the
// same scratch server. Never point it at production.
const attributionUser = process.env.ATTRIBUTION_PURGE_TEST_USER
test(
  'attribution purge deletes as ca_attribution_purger with its column-limited grants',
  {
    skip:
      !(integrationUrl && attributionUser) &&
      'CLICKHOUSE_TEST_URL and ATTRIBUTION_PURGE_TEST_USER are not set',
  },
  async () => {
    const admin = async (query: string) => {
      const response = await fetch(integrationUrl!, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${process.env.CLICKHOUSE_TEST_USER || 'default'}:${process.env.CLICKHOUSE_TEST_PASSWORD || ''}`).toString('base64')}`,
        },
        body: query,
      })
      const text = await response.text()
      assert.ok(response.ok, text)
      return text.trim()
    }
    const base = 8_800_000_000_000 + Math.floor(Math.random() * 1_000_000) * 10
    const [owner, other, scraper] = [String(base + 1), String(base + 2), String(base + 3)]
    const [t1, t2, t3, t4] = [base + 11, base + 12, base + 13, base + 14]
    await admin(`INSERT INTO community_archive.tweet_analytics_versions
      (tweet_id, account_id, created_at, full_text, favorite_count, retweet_count, is_tombstone, source, event_id, observed_at)
      VALUES (${t1}, ${owner}, now64(3), 'x', 0, 0, 0, 'test', 'a', now64(3)),
             (${t2}, ${owner}, now64(3), 'x', 0, 0, 1, 'test', 'b', now64(3)),
             (${t3}, ${other}, now64(3), 'x', 0, 0, 0, 'test', 'c', now64(3)),
             (${t4}, ${owner}, now64(3), 'x', 0, 0, 0, 'test', 'd', now64(3))`)
    const table = 'community_archive_private.tweet_scraper_attribution'
    await admin(`INSERT INTO ${table} (tweet_id, scraper_user_id, captured_at, source) VALUES
      (${t1}, '${scraper}', now64(3), 'test'), (${t2}, '${scraper}', now64(3), 'test'),
      (${t2}, 'system', now64(3), 'test'), (${t3}, '${scraper}', now64(3), 'test'),
      (${t3}, '${owner}', now64(3), 'test')`)
    const left = () =>
      admin(`SELECT arrayStringConcat(arraySort(groupArray(concat(toString(tweet_id), ':', scraper_user_id))), ',')
             FROM ${table} WHERE tweet_id IN (${t1}, ${t2}, ${t3})`)
    const purge = scraperAttributionPurgerFromEnv({
      ARCHIVE_SCRAPER_ATTRIBUTION_PURGE_ENABLED: 'true',
      ATTRIBUTION_PURGE_CLICKHOUSE_URL: integrationUrl,
      ATTRIBUTION_PURGE_CLICKHOUSE_USER: attributionUser,
      ATTRIBUTION_PURGE_CLICKHOUSE_PASSWORD: process.env.ATTRIBUTION_PURGE_TEST_PASSWORD,
    }, fetch, { markerWaitMs: 0 })
    const markerTable = 'community_archive_private.tweet_scraper_attribution_purges'
    const markers = () =>
      admin(`SELECT arrayStringConcat(arraySort(groupArray(concat(kind, ':', value, ':', reason))), ',')
             FROM ${markerTable}
             WHERE value IN ('${owner}', '${t1}', '${t2}', '${t3}', '${t4}')`)

    try {
      // Markers are written even when no attribution row matches (rows may
      // sit in the writer's spool): t4 has none.
      await purge({ kind: 'tweets', requestId: '0', accountId: owner, tweetIds: [String(t4)] })
      assert.equal(await markers(), `tweet:${t4}:delete_own_tweets`)

      // (b) The member asks for t1 and someone else's t3: only t1 goes, and
      // only t1 gets a marker.
      await purge({ kind: 'tweets', requestId: '1', accountId: owner, tweetIds: [String(t1), String(t3)] })
      assert.equal(
        await left(),
        [`${t2}:${scraper}`, `${t2}:system`, `${t3}:${owner}`, `${t3}:${scraper}`].sort().join(','),
      )
      assert.equal(
        await markers(),
        [`tweet:${t1}:delete_own_tweets`, `tweet:${t4}:delete_own_tweets`].sort().join(','),
      )
      // A retry finds nothing and issues no mutation.
      await purge({ kind: 'tweets', requestId: '1', accountId: owner, tweetIds: [String(t1), String(t3)] })

      // (a) + (c) The owner opts out: every tweet they authored (t2 is
      // tombstoned in ClickHouse and still counts) and everything they captured.
      await purge({ kind: 'account', requestId: '2', accountId: owner })
      assert.equal(await left(), `${t3}:${scraper}`)
      assert.match(await markers(), new RegExp(`account:${owner}:policy_tombstone`))
      assert.match(await markers(), new RegExp(`scraper:${owner}:policy_tombstone`))
      await purge({ kind: 'account', requestId: '2', accountId: owner })
    } finally {
      await admin(`ALTER TABLE ${table} DELETE WHERE tweet_id IN (${t1}, ${t2}, ${t3}) SETTINGS mutations_sync = 2`)
      await admin(`ALTER TABLE community_archive.tweet_analytics_versions DELETE WHERE tweet_id IN (${t1}, ${t2}, ${t3}, ${t4}) SETTINGS mutations_sync = 2`)
      await admin(`ALTER TABLE ${markerTable} DELETE WHERE value IN ('${owner}', '${t1}', '${t2}', '${t3}', '${t4}') SETTINGS mutations_sync = 2`)
    }
  },
)

// Member tweet deletions (private.member_tweet_deletions): a tweet the owner
// deleted must never be written again by a later delivery of any upload that
// still contains it.
async function deliverWithDeletions(
  resolveDeletedTweetIds: (accountId: string) => Promise<ReadonlySet<string>>,
) {
  const manifest = createArchiveClickHouseManifest(archive, '9')
  const writes: ArchiveClickHouseBatch[] = []
  const lookups: string[] = []
  const pending: string[] = []
  let delivered = false
  const result = await attemptArchiveClickHouseDelivery({
    delivery: {
      archive_upload_id: manifest.archiveUploadId,
      account_id: manifest.accountId,
      tweet_ids: manifest.tweetIds,
      username: 'allowed_owner',
    },
    archive,
    withOwnerPolicyLock: async (_accountId, operation) =>
      operation({
        ownerBlocked: false,
        resolvePolicies: async () => blockedDecisions(),
        resolveDeletedTweetIds: async (accountId) => {
          lookups.push(accountId)
          return resolveDeletedTweetIds(accountId)
        },
        markDelivered: async () => {
          delivered = true
        },
      }),
    sink: { writeBatch: async (batch) => void writes.push(batch) },
    markPending: async (code) => void pending.push(code),
    now: () => new Date('2026-12-04T12:00:00.000Z'),
  })
  return { result, writes, lookups, pending, delivered }
}

const rowsNaming = (batches: ArchiveClickHouseBatch[], tweetId: string) =>
  batches.flatMap((batch) =>
    Object.entries(batch).flatMap(([table, rows]) =>
      (rows as Record<string, unknown>[])
        .filter((row) => String(row.tweet_id) === tweetId)
        .map(() => table),
    ),
  )

test('a tweet the owner deleted is not written again by a re-upload delivery', async () => {
  const { result, writes, lookups, delivered } = await deliverWithDeletions(
    async (accountId) => new Set(accountId === '111' ? ['102'] : []),
  )
  assert.deepEqual(result, { status: 'delivered' })
  assert.equal(delivered, true)
  assert.deepEqual(lookups, ['111'])
  // No content, engagement, analytics, provenance, mention or relationship row.
  assert.deepEqual(rowsNaming(writes, '102'), [])
  assert.equal(JSON.stringify(writes).includes('ordinary allowed tweet'), false)
  // The other tweets are delivered unchanged.
  for (const tweetId of ['100', '101']) {
    assert.ok(
      writes.some((batch) =>
        batch.tweet_content_versions.some(
          (row) => row.tweet_id === tweetId && row.is_tombstone === 0,
        ),
      ),
    )
  }
})

test('a delivery with no deletions writes exactly what it wrote before', async () => {
  const { result, writes } = await deliverWithDeletions(async () => new Set())
  assert.deepEqual(result, { status: 'delivered' })
  const manifest = createArchiveClickHouseManifest(archive, '9')
  assert.deepEqual(
    writes,
    [buildArchiveClickHouseBatch(archive, manifest, blockedDecisions(), '2026-12-04T12:00:00.000Z')],
  )
  assert.equal(withoutMemberDeletedTweets(manifest, new Set()), manifest)
  // Deletions of tweets this upload does not hold change nothing either.
  const unrelated = await deliverWithDeletions(async () => new Set(['999']))
  assert.deepEqual(unrelated.writes, writes)
})

test('a failed deletion lookup keeps the delivery pending and writes nothing', async () => {
  const { result, writes, pending, delivered } = await deliverWithDeletions(
    async () => {
      throw new ArchiveClickHouseError('member_tweet_deletions_unavailable')
    },
  )
  assert.deepEqual(result, {
    status: 'pending',
    errorCode: 'member_tweet_deletions_unavailable',
  })
  assert.deepEqual(pending, ['member_tweet_deletions_unavailable'])
  assert.equal(delivered, false)
  assert.deepEqual(writes, [])
})

test('the canonical policy version changes only when the upload holds a deleted tweet', () => {
  const manifest = createArchiveClickHouseManifest(archive, '9')
  const decisions = blockedDecisions()
  const before = canonicalArchivePolicyVersion(manifest, false, decisions)
  assert.equal(canonicalArchivePolicyVersion(manifest, false, decisions, new Set()), before)
  assert.equal(canonicalArchivePolicyVersion(manifest, false, decisions, new Set(['999'])), before)
  assert.notEqual(canonicalArchivePolicyVersion(manifest, false, decisions, new Set(['102'])), before)
})

test(
  'ClickHouse: a re-upload after a member tweet deletion keeps the tombstone as the latest version',
  { skip: !integrationUrl && 'CLICKHOUSE_TEST_URL is not set' },
  async () => {
    const database = process.env.CLICKHOUSE_TEST_DATABASE || 'community_archive'
    const user = process.env.CLICKHOUSE_TEST_USER || 'default'
    const password = process.env.CLICKHOUSE_TEST_PASSWORD || ''
    const sink = new ArchiveClickHouseSink(integrationUrl!, database, user, password)
    await sink.healthCheck()
    const rows = async (sql: string) => {
      const response = await fetch(integrationUrl!, {
        method: 'POST',
        headers: { Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` },
        body: `${sql} FORMAT TSV`,
      })
      assert.equal(response.ok, true, await response.clone().text())
      return (await response.text()).trim()
    }
    const base = 7_700_000_000_000 + Math.floor(Math.random() * 1_000_000) * 10
    const owner = String(base + 1)
    const [kept, deleted] = [String(base + 11), String(base + 12)]
    const ownerArchive = {
      ...archive,
      account: [{ account: { ...archive.account[0].account, accountId: owner } }],
      tweets: [kept, deleted].map((id) => ({
        tweet: {
          id_str: id,
          created_at: '2024-02-01T00:00:00.000Z',
          full_text: `owner text ${id} SENTINEL`,
          favorite_count: 3,
          retweet_count: 1,
          entities: { urls: [], user_mentions: [], media: [] },
        },
      })),
    }
    const deliver = async (upload: string, deletedIds: string[], at: Date) => {
      const manifest = createArchiveClickHouseManifest(ownerArchive, upload)
      return attemptArchiveClickHouseDelivery({
        delivery: {
          archive_upload_id: upload,
          account_id: owner,
          tweet_ids: manifest.tweetIds,
          username: 'allowed_owner',
        },
        archive: ownerArchive,
        withOwnerPolicyLock: async (_accountId, operation) =>
          operation({
            ownerBlocked: false,
            resolvePolicies: async () => new Map(),
            resolveDeletedTweetIds: async (accountId) =>
              new Set(accountId === owner ? deletedIds : []),
            markDelivered: async () => undefined,
          }),
        sink,
        markPending: async (code) => assert.fail(`pending: ${code}`),
        now: () => at,
      })
    }
    // Latest version as the serving readers pick it.
    const latest = (table: string, tweetId: string) => rows(`
      SELECT argMax(is_tombstone, tuple(observed_at, source, event_id))
      FROM ${database}.${table} WHERE tweet_id = ${tweetId}`)
    const latestFavorites = (tweetId: string) => rows(`
      SELECT argMax(favorite_count, tuple(observed_at, source, event_id))
      FROM ${database}.tweet_engagement_observations WHERE tweet_id = ${tweetId}`)

    // First upload, then the member deletes one tweet.
    assert.deepEqual(await deliver('1', [], new Date(Date.now() - 60_000)), { status: 'delivered' })
    assert.equal(
      (await sink.tombstoneTweets({ accountId: owner, tweetIds: [deleted], requestId: '93' })).tombstoned,
      1,
    )

    // The same archive uploaded again, observed after the tombstone.
    const later = new Date(Date.now() + 3_600_000)
    assert.deepEqual(await deliver('2', [deleted], later), { status: 'delivered' })
    for (const table of ['tweet_content_versions', 'tweet_analytics_versions']) {
      assert.equal(await latest(table, deleted), '1', table)
      assert.equal(await latest(table, kept), '0', table)
    }
    assert.equal(await latestFavorites(deleted), '0')
    assert.equal(await rows(`
      SELECT count() FROM ${database}.tweet_archive_provenance
      WHERE tweet_id = ${deleted} AND archive_upload_id = 2`), '0')
    assert.equal(await rows(`
      SELECT count() FROM ${database}.tweet_archive_provenance
      WHERE tweet_id = ${kept} AND archive_upload_id = 2`), '1')

    // Control: without the guard the same re-upload serves the tweet again.
    assert.deepEqual(await deliver('3', [], new Date(later.getTime() + 60_000)), { status: 'delivered' })
    assert.equal(await latest('tweet_analytics_versions', deleted), '0')
  },
)
