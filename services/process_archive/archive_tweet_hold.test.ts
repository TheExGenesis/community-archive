// The deleted-tweet private hold (control-panel ops/clickhouse-deleted-tweet-hold):
// the mover's statement order, parameter and checks, against a recording
// fetch; the purge pass that batches one move per run; and, opt-in, the whole
// path against a scratch ClickHouse 26.6 with the hold's schema and grants.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import postgres from 'postgres'
import {
  ArchiveClickHouseError,
  ArchiveClickHouseSink,
  type ArchiveTweetPurgeRequest,
  type ScraperAttributionPurgeTarget,
  type ScraperAttributionPurger,
  attemptArchiveTweetPurge,
} from './archive_clickhouse'
import {
  ArchiveTweetHoldMover,
  TWEET_HOLD_MOVE_SQL_PATH,
  type TweetHoldEntry,
  type TweetHoldMover,
  attemptArchiveTweetPurgesWithHold,
  encodeTweetHoldBatch,
  parseTweetHoldMoveSql,
  tweetHoldMoverFromEnv,
} from './archive_tweet_hold'
import { attemptClickHouseTweetPurgesWithHold } from './process_archive_upload'

const noAttribution: ScraperAttributionPurger = Object.assign(async () => {}, { prepare: async () => {} })

const MOVE_SQL = fs.readFileSync(TWEET_HOLD_MOVE_SQL_PATH, 'utf8')
const STEPS = parseTweetHoldMoveSql(MOVE_SQL)
const STEP_NAMES = STEPS.map((step) => step.name)
const MUTATING = new Set(STEPS.filter((step) => step.mutation).map((step) => step.name))

type Call = { step: string; batch: string; maxExecutionTime: string; timeoutSignal: boolean }

/** A fetch that answers each move.sql step; `answer` may override per step. */
function recordingFetch(
  answer: (step: string, batch: string) => { status?: number; body?: string; code?: string } | void = () => {},
) {
  const calls: Call[] = []
  const stepOf = (body: string) => STEPS.find((step) => step.sql === body)?.name ?? '?'
  const fetchImpl = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input))
    const step = stepOf(String(init?.body))
    const batch = url.searchParams.get('param_batch') ?? ''
    calls.push({
      step,
      batch,
      maxExecutionTime: url.searchParams.get('max_execution_time') ?? '',
      timeoutSignal: init?.signal instanceof AbortSignal,
    })
    const custom = answer(step, batch) ?? {}
    // A passing check: one zero row per counted table, as many as the step selects.
    const spec = STEPS.find((candidate) => candidate.name === step)
    const passing = spec?.kind === 'check'
      ? Array.from({ length: spec.expectedRows }, (_, index) => `t${index}\t0\n`).join('')
      : ''
    return new Response(custom.body ?? passing, {
      status: custom.status ?? 200,
      headers: custom.code ? { 'x-clickhouse-exception-code': custom.code } : {},
    })
  }) as typeof fetch
  return { calls, fetchImpl }
}

const entry = (accountId: string, tweetId: string, requestId = '7'): TweetHoldEntry => ({
  accountId,
  tweetId,
  requestId,
  reason: 'delete_own_tweets',
})

const mover = (fetchImpl: typeof fetch, extra: ConstructorParameters<typeof ArchiveTweetHoldMover>[3] = {}) =>
  new ArchiveTweetHoldMover('http://127.0.0.1:1', 'ca_tweet_hold_mover', 'pw', { fetchImpl, ...extra })

test('the step list, kinds and check widths come from the vendored move.sql', () => {
  const contract = process.env.TWEET_HOLD_CONTRACT_MOVE_SQL
  if (contract) assert.equal(MOVE_SQL, fs.readFileSync(contract, 'utf8'))
  // The contract as vendored (control-panel ac1721d).
  assert.equal(STEPS[0].kind, 'report')
  assert.equal(STEPS.at(-1)?.kind, 'check')
  assert.ok(MUTATING.size > 0)
  const firstMutation = STEPS.findIndex((step) => step.mutation)
  assert.ok(STEPS.slice(0, firstMutation).some((step) => step.kind === 'check'))
  for (const step of STEPS) assert.match(step.sql, /\{batch:Array\(Tuple\(UInt64, UInt64, String, String\)\)\}/)
  const width = Object.fromEntries(STEPS.filter((step) => step.kind === 'check').map((step) => [step.name, step.expectedRows]))
  assert.deepEqual(width, { c_unheld: 3, e_remaining: 7 })

  // Shapes the mover cannot run safely are refused before anything runs.
  for (const broken of [
    MOVE_SQL.replace('-- step: c_unheld', '-- step: x_unheld'),
    MOVE_SQL.replace('-- step: c_unheld', '-- step: a_unheld'),
    MOVE_SQL.replace(/-- step: e_remaining[\s\S]*$/, ''),
    MOVE_SQL.replace('-- step: c_unheld', '-- step: b_copy_content'),
    MOVE_SQL.replaceAll('{batch:Array(Tuple(UInt64, UInt64, String, String))}', '{other:String}'),
    '',
  ]) {
    assert.throws(() => parseTweetHoldMoveSql(broken), /tweet_hold_contract_mismatch/)
  }
})

test('param_batch keeps IDs above 2^53 exact and refuses anything else', () => {
  assert.equal(
    encodeTweetHoldBatch([
      entry('18446744073709551615', '1900000000000000123', '9007199254740993'),
      { ...entry('5', '6'), reason: 'operator_backfill' },
    ]),
    "[(18446744073709551615,1900000000000000123,'9007199254740993','delete_own_tweets'),(5,6,'7','operator_backfill')]",
  )
  for (const bad of [
    entry('18446744073709551616', '1'),
    entry('1', "1'); DROP"),
    entry('01', '1'),
    { ...entry('1', '2'), reason: 'other' as never },
  ]) {
    assert.throws(() => encodeTweetHoldBatch([bad]), /invalid_tweet_hold_batch/)
  }
})

test('the move runs every step in file order with one parameter and the mutation timeout', async () => {
  const { calls, fetchImpl } = recordingFetch()
  const result = await mover(fetchImpl, { now: () => 0, budgetMs: 3_600_000 })
    .move([entry('111', '1900000000000000001'), entry('111', '1900000000000000002')])
  assert.deepEqual(result.notTombstoned, new Set())
  assert.deepEqual(calls.map((call) => call.step), STEP_NAMES)
  assert.equal(new Set(calls.map((call) => call.batch)).size, 1)
  assert.equal(
    calls[0].batch,
    "[(111,1900000000000000001,'7','delete_own_tweets'),(111,1900000000000000002,'7','delete_own_tweets')]",
  )
  for (const call of calls) {
    assert.equal(call.maxExecutionTime, MUTATING.has(call.step) || call.step.startsWith('d_') ? '1800' : '600')
    assert.equal(call.timeoutSignal, true)
  }
})

test('(a) rows drop only those pairs; the rest run with the reduced batch', async () => {
  const live = '1900000000000000002'
  const { calls, fetchImpl } = recordingFetch((step, batch) =>
    step === 'a_not_tombstoned' && batch.includes(live)
      ? { body: `111\t${live}\ttweet_content_versions\n111\t${live}\ttweet_analytics_versions\n` }
      : undefined,
  )
  const result = await mover(fetchImpl).move([entry('111', '1900000000000000001'), entry('111', live)])
  assert.deepEqual(result.notTombstoned, new Set([`111:${live}`]))
  assert.deepEqual(calls.map((call) => call.step), ['a_not_tombstoned', ...STEP_NAMES])
  const reduced = "[(111,1900000000000000001,'7','delete_own_tweets')]"
  assert.ok(calls.slice(1).every((call) => call.batch === reduced))

  // Every pair live: nothing else runs.
  const all = recordingFetch((step) =>
    step === 'a_not_tombstoned' ? { body: `111\t${live}\ttweet_content_versions\n` } : undefined,
  )
  assert.deepEqual((await mover(all.fetchImpl).move([entry('111', live)])).notTombstoned, new Set([`111:${live}`]))
  assert.deepEqual(all.calls.map((call) => call.step), ['a_not_tombstoned'])
})

test('a failure at any step stops the move there, without the response body', async () => {
  for (const failing of STEP_NAMES) {
    const { calls, fetchImpl } = recordingFetch((step) =>
      step === failing ? { status: 500, body: 'Code: 999 row content SENTINEL' } : undefined,
    )
    await assert.rejects(
      mover(fetchImpl).move([entry('111', '1900000000000000001')]),
      (error: any) => error?.code === 'clickhouse_http_500' && !String(error?.message).includes('SENTINEL'),
      failing,
    )
    assert.equal(calls.at(-1)?.step, failing)
    assert.equal(calls.length, STEP_NAMES.indexOf(failing) + 1)
  }
})

test('non-zero or malformed (c) and (e) checks fail closed', async () => {
  const cases: Array<[string, string, string]> = [
    ['c_unheld', 'tweet_content_versions\t0\ntweet_engagement_observations\t1\ntweet_analytics_versions\t0\n', 'tweet_hold_copy_incomplete'],
    ['c_unheld', 'tweet_content_versions\t0\n', 'tweet_hold_copy_incomplete'],
    ['e_remaining', 'a\t0\nb\t0\nc\t0\nd\t0\ne\t2\nf\t0\ng\t0\n', 'tweet_hold_incomplete'],
    ['e_remaining', '', 'tweet_hold_incomplete'],
  ]
  for (const [failing, body, code] of cases) {
    const { calls, fetchImpl } = recordingFetch((step) => (step === failing ? { body } : undefined))
    await assert.rejects(mover(fetchImpl).move([entry('111', '1')]), new RegExp(code))
    assert.equal(calls.at(-1)?.step, failing)
  }
})

test('setup errors keep their own codes; an exhausted time budget stops before the next step', async () => {
  const denied = recordingFetch(() => ({ status: 403, code: '497' }))
  await assert.rejects(mover(denied.fetchImpl).move([entry('1', '2')]), /tweet_hold_access_denied/)
  const missing = recordingFetch(() => ({ status: 404, code: '60' }))
  await assert.rejects(mover(missing.fetchImpl).move([entry('1', '2')]), /tweet_hold_table_missing/)

  let clock = 0
  const { calls, fetchImpl } = recordingFetch((step) => {
    if (step === 'd_delete_content') clock += 60_000
    return undefined
  })
  await assert.rejects(
    mover(fetchImpl, { now: () => clock, budgetMs: 30_000 }).move([entry('1', '2')]),
    /tweet_hold_time_budget_exceeded/,
  )
  assert.equal(calls.at(-1)?.step, 'd_delete_content')
})

test('flag off: no mover; flag on without credentials: every move fails closed', async () => {
  assert.equal(tweetHoldMoverFromEnv({}), null)
  assert.equal(tweetHoldMoverFromEnv({ ARCHIVE_TWEET_HOLD_ENABLED: 'false' }), null)
  assert.equal(tweetHoldMoverFromEnv({ ARCHIVE_TWEET_HOLD_ENABLED: '1' }), null)
  const unconfigured = tweetHoldMoverFromEnv({
    ARCHIVE_TWEET_HOLD_ENABLED: 'true',
    TWEET_HOLD_CLICKHOUSE_URL: 'http://127.0.0.1:1',
    TWEET_HOLD_CLICKHOUSE_USER: 'ca_tweet_hold_mover',
  })
  await assert.rejects(unconfigured!.move([entry('1', '2')]), /tweet_hold_unconfigured/)
  const badBudget = tweetHoldMoverFromEnv({
    ARCHIVE_TWEET_HOLD_ENABLED: 'true',
    TWEET_HOLD_CLICKHOUSE_URL: 'http://127.0.0.1:1',
    TWEET_HOLD_CLICKHOUSE_USER: 'u',
    TWEET_HOLD_CLICKHOUSE_PASSWORD: 'p',
    ARCHIVE_TWEET_HOLD_MAX_SECONDS: 'soon',
  })
  await assert.rejects(badBudget!.move([entry('1', '2')]), /tweet_hold_budget_invalid/)
})

// The purge pass.
const request = (id: string, accountId: string, tweetIds: string[]): ArchiveTweetPurgeRequest => ({
  id,
  purge_scope: 'tweets',
  account_id: accountId,
  reason: 'delete_own_tweets',
  tweet_ids: tweetIds,
})

function passHarness(options: {
  owned?: (accountId: string, ids: string[]) => string[]
  move?: TweetHoldMover['move']
  tombstoneFails?: string
} = {}) {
  const events: string[] = []
  const moves: TweetHoldEntry[][] = []
  const completed: string[] = []
  const pending: Array<[string, string]> = []
  const sink = {
    tombstoneTweets: async (plan: { requestId: string; tweetIds: string[] }) => {
      events.push(`tombstone:${plan.requestId}`)
      if (plan.requestId === options.tombstoneFails) throw new ArchiveClickHouseError('clickhouse_http_503')
      return { tombstoned: plan.tweetIds.length }
    },
    tweetsAuthoredOnlyBy: async (accountId: string, ids: string[]) => {
      events.push(`owned:${accountId}`)
      return options.owned ? options.owned(accountId, ids) : ids
    },
  }
  const mover: TweetHoldMover = {
    move: async (entries) => {
      events.push('move')
      moves.push(entries)
      return options.move ? options.move(entries) : { notTombstoned: new Set() }
    },
  }
  return {
    events,
    moves,
    completed,
    pending,
    run: (requests: ArchiveTweetPurgeRequest[]) =>
      attemptArchiveTweetPurgesWithHold({
        requests,
        sink: sink as never,
        mover,
        purgeScraperAttribution: async (target: ScraperAttributionPurgeTarget) => {
          events.push(`attribution:${target.requestId}`)
        },
        markCompleted: async (r) => {
          events.push(`completed:${r.id}`)
          completed.push(String(r.id))
        },
        markPending: async (r, code) => {
          events.push(`pending:${r.id}`)
          pending.push([String(r.id), code])
        },
      }),
  }
}

test('one move per pass, after every tombstone and attribution; completion only after it', async () => {
  const h = passHarness()
  await h.run([request('1', '111', ['10', '11']), request('2', '222', ['20']), request('3', '111', ['11'])])
  assert.deepEqual(h.events, [
    'tombstone:1', 'attribution:1', 'owned:111',
    'tombstone:2', 'attribution:2', 'owned:222',
    'tombstone:3', 'attribution:3', 'owned:111',
    'move',
    'completed:1', 'completed:2', 'completed:3',
  ])
  // A pair named twice is moved once.
  assert.deepEqual(h.moves[0].map((e) => `${e.accountId}:${e.tweetId}:${e.requestId}`), ['111:10:1', '111:11:1', '222:20:2'])
})

test('a failed move leaves every request of the batch pending; ID-only requests still complete', async () => {
  const h = passHarness({
    owned: (accountId, ids) => (accountId === '333' ? [] : ids),
    move: async () => {
      throw new ArchiveClickHouseError('tweet_hold_incomplete')
    },
  })
  await h.run([request('1', '111', ['10']), request('2', '333', ['30']), request('3', '222', ['20'])])
  assert.deepEqual(h.completed, ['2'])
  assert.deepEqual(h.pending, [['1', 'tweet_hold_incomplete'], ['3', 'tweet_hold_incomplete']])
})

test('a live pair keeps only its own request pending; a tombstone failure skips the move for it', async () => {
  const h = passHarness({
    tombstoneFails: '3',
    move: async () => ({ notTombstoned: new Set(['222:20']) }),
  })
  await h.run([request('1', '111', ['10']), request('2', '222', ['20', '21']), request('3', '444', ['40'])])
  assert.deepEqual(h.completed, ['1'])
  assert.deepEqual(h.pending, [['3', 'clickhouse_http_503'], ['2', 'tweet_hold_not_tombstoned']])
  assert.ok(h.moves[0].every((e) => e.accountId !== '444'))
})

test("another author's tweet ID never enters the move", async () => {
  const h = passHarness({ owned: (_account, ids) => ids.filter((id) => id !== '99') })
  await h.run([request('1', '111', ['10', '99'])])
  assert.deepEqual(h.moves[0].map((e) => e.tweetId), ['10'])
  assert.deepEqual(h.completed, ['1'])
})

// Opt-in: a scratch ClickHouse 26.6 with the control panel's
// ops/clickhouse-deleted-tweet-hold scratch-schema.sql, the
// ops/clickhouse-tweet-current capture views, then schema.sql and access.sql
// exactly as written (see DEPLOY.md "Deleted-tweet hold" for the commands).
//   TWEET_HOLD_TEST_URL=http://127.0.0.1:<port>
//   TWEET_HOLD_TEST_ADMIN_USER / _ADMIN_PASSWORD   (fixtures and checks)
//   TWEET_HOLD_TEST_MOVER_PASSWORD                 (ca_tweet_hold_mover)
//   ARCHIVE_LEASE_TEST_DATABASE_URL                (local Supabase, for the
//                                                   pending/completed rows)
// Never point it at production.
const holdUrl = process.env.TWEET_HOLD_TEST_URL
const localDatabaseUrl = process.env.ARCHIVE_LEASE_TEST_DATABASE_URL
test(
  'ClickHouse: the hold moves deleted content as ca_tweet_hold_mover, and the request completes only then',
  {
    skip:
      holdUrl && localDatabaseUrl
        ? false
        : 'TWEET_HOLD_TEST_URL and ARCHIVE_LEASE_TEST_DATABASE_URL are not set',
  },
  async () => {
    const adminUser = process.env.TWEET_HOLD_TEST_ADMIN_USER || 'default'
    const adminPassword = process.env.TWEET_HOLD_TEST_ADMIN_PASSWORD || ''
    const admin = async (query: string) => {
      const response = await fetch(holdUrl!, {
        method: 'POST',
        headers: { Authorization: `Basic ${Buffer.from(`${adminUser}:${adminPassword}`).toString('base64')}` },
        body: query,
      })
      const text = await response.text()
      assert.ok(response.ok, text.slice(0, 300))
      return text.trim()
    }
    const sink = new ArchiveClickHouseSink(holdUrl!, 'community_archive', adminUser, adminPassword)
    const holdMover = new ArchiveTweetHoldMover(
      holdUrl!,
      'ca_tweet_hold_mover',
      process.env.TWEET_HOLD_TEST_MOVER_PASSWORD!,
    )
    const sql = postgres(localDatabaseUrl!, { max: 1, prepare: false, onnotice: () => undefined })

    const base = 6_600_000_000_000_000n + BigInt(Math.floor(Math.random() * 1_000_000)) * 100n
    const owner = String(base + 1n)
    const other = String(base + 2n)
    const [t1, t2, keep, foreign] = [11n, 12n, 13n, 14n].map((n) => String(base + n))
    const seed = async (tweetId: string, accountId: string, text: string, observed: string) => {
      await admin(`INSERT INTO community_archive.tweet_content_versions
        (tweet_id, account_id, created_at, full_text, reply_to_tweet_id, reply_to_user_id, reply_to_username, is_tombstone, source, event_id, observed_at)
        VALUES (${tweetId}, ${accountId}, '2026-03-01 00:00:00', '${text}', 42, 43, 'someone', 0, 'firehose', 'fx:${tweetId}:${observed}', '${observed}')`)
      await admin(`INSERT INTO community_archive.tweet_analytics_versions
        (tweet_id, account_id, created_at, full_text, reply_to_tweet_id, reply_to_user_id, reply_to_username, favorite_count, retweet_count, is_tombstone, source, event_id, observed_at)
        VALUES (${tweetId}, ${accountId}, '2026-03-01 00:00:00', '${text}', 42, 43, 'someone', 9, 2, 0, 'firehose', 'fx:${tweetId}:${observed}', '${observed}')`)
      await admin(`INSERT INTO community_archive.tweet_engagement_observations
        (tweet_id, favorite_count, retweet_count, source, event_id, observed_at)
        VALUES (${tweetId}, 9, 2, 'firehose', 'fx:${tweetId}:${observed}', '${observed}')`)
      await admin(`INSERT INTO community_archive_serving.tweet_latest
        (tweet_id, account_id, is_tombstone, created_at, full_text, favorite_count, retweet_count, source_observed_at)
        VALUES (${tweetId}, ${accountId}, 0, '2026-03-01 00:00:00', '${text}', 9, 2, '${observed}')`)
      await admin(`INSERT INTO community_archive.banger_rankings
        (tweet_id, quote_count, quoting_accounts, self_quotes_removed, account_id, created_at, full_text, favorite_count, retweet_count, username, display_name, avatar_media_url, active, refreshed_at)
        VALUES (${tweetId}, 5, 5, 0, ${accountId}, '2026-03-01 00:00:00', '${text}', 9, 2, 'u', 'U', '', 1, now64(3))`)
    }
    for (const id of [t1, t2, keep]) {
      await seed(id, owner, `SECRET-${id}-v1`, '2026-03-02 00:00:00')
      await seed(id, owner, `SECRET-${id}-v2`, '2026-04-02 00:00:00')
    }
    await seed(foreign, other, `OTHER-${foreign}`, '2026-03-02 00:00:00')

    const insertRequest = async (tweetIds: string[]) => {
      const [row] = await sql`
        INSERT INTO private.archive_clickhouse_graph_purge (purge_scope, account_id, archive_upload_id, reason, tweet_ids)
        VALUES ('tweets', ${owner}, NULL, 'delete_own_tweets', ${tweetIds}::text[])
        RETURNING id::text AS id, purge_scope, account_id, reason, tweet_ids, attempt_count
      `
      return row as unknown as ArchiveTweetPurgeRequest & { attempt_count: number }
    }
    const state = async (id: string | number) =>
      (await sql`SELECT purge_state, last_error_code FROM private.archive_clickhouse_graph_purge WHERE id = ${String(id)}::bigint`)[0]
    const ids = `(${[t1, t2].join(',')})`
    const count = (query: string) => admin(`${query} FORMAT TSV`)

    try {
      // The member also names another author's tweet ID.
      const purge = await insertRequest([t1, t2, foreign])

      // A real failed check: an engagement observation arrives between the
      // copy (b) and the check (c). The request stays pending and nothing is
      // deleted yet.
      let arrived = false
      const racing = new ArchiveTweetHoldMover(
        holdUrl!,
        'ca_tweet_hold_mover',
        process.env.TWEET_HOLD_TEST_MOVER_PASSWORD!,
        {
          beforeStep: async (step) => {
            if (step.name !== 'c_unheld' || arrived) return
            arrived = true
            await admin(`INSERT INTO community_archive.tweet_engagement_observations
              (tweet_id, favorite_count, retweet_count, source, event_id, observed_at)
              VALUES (${t2}, 11, 3, 'autorefresh', 'late-engagement', '2026-05-01 00:00:00')`)
          },
        },
      )
      await attemptClickHouseTweetPurgesWithHold(sql as never, sink, racing, [purge], noAttribution)
      assert.deepEqual({ ...(await state(purge.id)) }, { purge_state: 'pending', last_error_code: 'tweet_hold_copy_incomplete' })
      assert.equal(await count(`SELECT count() FROM community_archive.tweet_content_versions WHERE tweet_id IN ${ids} AND is_tombstone = 0`), '4')

      // The real pass: everything moves, the request completes.
      const retry = { ...purge, attempt_count: 1 }
      await sql`UPDATE private.archive_clickhouse_graph_purge SET next_attempt_at = now() WHERE id = ${purge.id}::bigint`
      await attemptClickHouseTweetPurgesWithHold(sql as never, sink, holdMover, [retry], noAttribution)
      assert.equal((await state(purge.id)).purge_state, 'completed')

      // Content is in the hold: both content versions and both engagement
      // observations (plus the late one) per tweet, and whatever analytics
      // versions were still unmerged: tweet_analytics_versions is a
      // ReplacingMergeTree on (account_id, tweet_id), so a background merge
      // may already have replaced them with the tombstone (0 to 4 rows).
      assert.equal(await count(`SELECT source_table, uniqExact(tweet_id), count() FROM community_archive_private.deleted_tweet_hold
        WHERE tweet_id IN ${ids} AND source_table != 'tweet_analytics_versions' GROUP BY source_table ORDER BY source_table`),
        'tweet_content_versions\t2\t4\ntweet_engagement_observations\t2\t5')
      assert.ok(Number(await count(`SELECT count() FROM community_archive_private.deleted_tweet_hold
        WHERE tweet_id IN ${ids} AND source_table = 'tweet_analytics_versions'`)) <= 4)
      assert.equal(await count(`SELECT countIf(position(row_json, 'SECRET-') > 0) FROM community_archive_private.deleted_tweet_hold
        WHERE tweet_id IN ${ids} AND source_table = 'tweet_content_versions'`), '4')
      // Nothing content-bearing left in the serving tables; the tombstone is latest.
      for (const table of ['tweet_content_versions', 'tweet_analytics_versions']) {
        assert.equal(await count(`SELECT count() FROM community_archive.${table} WHERE tweet_id IN ${ids} AND is_tombstone = 0`), '0', table)
        assert.equal(await count(`SELECT arrayStringConcat(groupArray(toString(t)), ',') FROM (
          SELECT argMax(is_tombstone, tuple(observed_at, source, event_id)) AS t FROM community_archive.${table}
          WHERE tweet_id IN ${ids} GROUP BY tweet_id)`), '1,1', table)
      }
      assert.equal(await count(`SELECT count() FROM community_archive.tweet_engagement_observations WHERE tweet_id IN ${ids} AND source != 'member_tweet_deletion'`), '0')
      assert.equal(await count(`SELECT count() FROM community_archive_serving.tweet_latest WHERE tweet_id IN ${ids} AND is_tombstone = 0`), '0')
      assert.equal(await count(`SELECT count() FROM community_archive.banger_rankings WHERE tweet_id IN ${ids}`), '0')
      assert.equal(await count(`SELECT countIf(tupleElement(h, 'is_tombstone') = 1 AND tupleElement(b, 'full_text') = '') FROM (
        SELECT max(head) AS h, max(body) AS b FROM community_archive_serving.tweet_current WHERE tweet_id IN ${ids} GROUP BY tweet_id)`), '2')
      // The owner's other tweet and the other author's tweet are untouched,
      // including its engagement and derived copies.
      assert.equal(await count(`SELECT count() FROM community_archive.tweet_content_versions WHERE tweet_id = ${keep} AND is_tombstone = 0`), '2')
      assert.equal(await count(`SELECT count() FROM community_archive.tweet_content_versions WHERE tweet_id = ${foreign} AND is_tombstone = 0`), '1')
      assert.equal(await count(`SELECT count() FROM community_archive.tweet_engagement_observations WHERE tweet_id = ${foreign}`), '1')
      assert.equal(await count(`SELECT count() FROM community_archive_serving.tweet_latest WHERE tweet_id = ${foreign} AND is_tombstone = 0`), '1')
      assert.equal(await count(`SELECT count() FROM community_archive.banger_rankings WHERE tweet_id = ${foreign}`), '1')
      assert.equal(await count(`SELECT count() FROM community_archive_private.deleted_tweet_hold WHERE tweet_id IN (${keep}, ${foreign})`), '0')

      // A rerun is a no-op: same hold, same serving rows, request completes again.
      const holdBefore = await count(`SELECT count() FROM community_archive_private.deleted_tweet_hold WHERE tweet_id IN ${ids}`)
      const versionsBefore = await count(`SELECT count() FROM community_archive.tweet_content_versions WHERE tweet_id IN ${ids}`)
      const again = await insertRequest([t1, t2])
      await attemptClickHouseTweetPurgesWithHold(sql as never, sink, holdMover, [again], noAttribution)
      assert.equal((await state(again.id)).purge_state, 'completed')
      assert.equal(await count(`SELECT count() FROM community_archive_private.deleted_tweet_hold WHERE tweet_id IN ${ids}`), holdBefore)
      assert.equal(await count(`SELECT count() FROM community_archive.tweet_content_versions WHERE tweet_id IN ${ids}`), versionsBefore)

      // A version re-ingested after the tombstone: (a) reports it, the request
      // stays pending, nothing of it is held.
      await admin(`INSERT INTO community_archive.tweet_content_versions
        (tweet_id, account_id, created_at, full_text, reply_to_tweet_id, reply_to_user_id, reply_to_username, is_tombstone, source, event_id, observed_at)
        VALUES (${t1}, ${owner}, '2026-03-01 00:00:00', 'LATE', NULL, NULL, NULL, 0, 'firehose', 'late:${t1}', now64(3) + toIntervalHour(1))`)
      const late = await insertRequest([t1])
      const liveOnly: TweetHoldMover = { move: (entries) => holdMover.move(entries) }
      const noTombstone = { tombstoneTweets: async () => ({ tombstoned: 0 }), tweetsAuthoredOnlyBy: sink.tweetsAuthoredOnlyBy.bind(sink) }
      await attemptClickHouseTweetPurgesWithHold(sql as never, noTombstone, liveOnly, [late], noAttribution)
      assert.deepEqual({ ...(await state(late.id)) }, { purge_state: 'pending', last_error_code: 'tweet_hold_not_tombstoned' })
      assert.equal(await count(`SELECT count() FROM community_archive_private.deleted_tweet_hold WHERE row_event_id = 'late:${t1}'`), '0')

      // Flag off: the unchanged handler tombstones and completes, and the
      // content stays in the version tables as before this feature.
      const offTweet = keep
      let completed = false
      const result = await attemptArchiveTweetPurge({
        request: { id: '99', purge_scope: 'tweets', account_id: owner, reason: 'delete_own_tweets', tweet_ids: [offTweet] },
        sink,
        markCompleted: async () => { completed = true },
        markPending: async (code) => assert.fail(code),
      })
      assert.deepEqual(result, { status: 'completed', tombstoned: 1 })
      assert.equal(completed, true)
      assert.equal(await count(`SELECT count() FROM community_archive.tweet_content_versions WHERE tweet_id = ${offTweet} AND is_tombstone = 0`), '2')
      assert.equal(await count(`SELECT count() FROM community_archive_private.deleted_tweet_hold WHERE tweet_id = ${offTweet}`), '0')
    } finally {
      await sql`DELETE FROM private.archive_clickhouse_graph_purge WHERE account_id = ${owner}`
      await sql.end()
    }
  },
)
