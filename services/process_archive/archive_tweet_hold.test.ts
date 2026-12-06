// The deleted-tweet private hold (control-panel ops/clickhouse-deleted-tweet-hold):
// the three phases' statement order, parameter, checks and mutation handling
// against a recording fetch; the unserve and daily purge orchestration; the
// once-a-day guard against a local PostgreSQL; and, opt-in, the whole path
// against a scratch ClickHouse 26.6 with the hold's schema and grants applied
// as written, running as ca_tweet_hold_mover.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import test from 'node:test'
import postgres from 'postgres'
import {
  ArchiveClickHouseError,
  ArchiveClickHouseSink,
  type ArchiveTweetPurgeRequest,
  type ScraperAttributionPurger,
  attemptArchiveTweetPurge,
} from './archive_clickhouse'
import {
  ArchiveTweetHoldMover,
  TWEET_HOLD_MOVE_SQL_PATH,
  TweetHoldPurgeError,
  type TweetHoldEntry,
  type TweetHoldMover,
  type TweetHoldPhaseResult,
  type TweetHoldStep,
  attemptArchiveTweetUnserve,
  encodeTweetHoldBatch,
  parseTweetHoldMoveSql,
  runArchiveTweetHoldPurge,
  tweetHoldFromEnv,
} from './archive_tweet_hold'
import { attemptClickHouseTweetUnserve, runDailyTweetHoldPurge } from './process_archive_upload'

const noAttribution: ScraperAttributionPurger = Object.assign(async () => {}, { prepare: async () => {} })

const MOVE_SQL = fs.readFileSync(TWEET_HOLD_MOVE_SQL_PATH, 'utf8')
const CONTRACT = parseTweetHoldMoveSql(MOVE_SQL)
const HOLD = CONTRACT.hold.map((step) => step.name)
const UNSERVE = CONTRACT.unserve.map((step) => step.name)
const PURGE = CONTRACT.purge.map((step) => step.name)
const stepNamed = (name: string) => CONTRACT.steps.find((step) => step.name === name)!

/** The purge as the mover sends it: p_ first, and p_ again before every d_. */
const PURGE_SENT = [
  CONTRACT.preflight.name,
  ...CONTRACT.purge.flatMap((step) => (step.kind === 'mutation' ? [CONTRACT.preflight.name, step.name] : [step.name])),
]

type Call = { step: string; batch: string | null; maxExecutionTime: string }
type Answer = { status?: number; body?: string; code?: string; throwName?: string } | void

const pairsOf = (batch: string | null) =>
  [...(batch ?? '').matchAll(/\((\d+),(\d+),'\d+','\w+'\)/g)].map((m) => [m[1], m[2]] as const)

/** A fetch that answers each move.sql step as a healthy server would; `answer` overrides. */
function recordingFetch(answer: (step: string, batch: string | null, calls: Call[]) => Answer = () => {}) {
  const calls: Call[] = []
  const fetchImpl = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input))
    const spec = CONTRACT.steps.find((step) => step.sql === String(init?.body))
    const step = spec?.name ?? '?'
    const batch = url.searchParams.get('param_batch')
    calls.push({ step, batch, maxExecutionTime: url.searchParams.get('max_execution_time') ?? '' })
    const custom = answer(step, batch, calls) ?? {}
    if (custom.throwName) {
      const error = new Error('aborted')
      error.name = custom.throwName
      throw error
    }
    let body = ''
    if (spec?.name === 'c_unheld') body = ['tweet_content_versions', 'tweet_engagement_observations', 'tweet_analytics_versions', 'liked_tweet_versions', 'enriched_tweets'].map((t) => `${t}\t0\n`).join('')
    else if (spec?.kind === 'ownership') body = pairsOf(batch).map(([a, t]) => `${a}\t${t}\towned\n`).join('')
    else if (spec?.kind === 'check') body = Array.from({ length: spec.expectedRows }, (_, i) => `t${i}\t0\n`).join('')
    else if (spec?.kind === 'preflight') body = '0\t0\t99000000000\t1\n'
    return new Response(custom.body ?? body, {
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
  new ArchiveTweetHoldMover('http://127.0.0.1:1', 'ca_tweet_hold_mover', 'pw', {
    fetchImpl,
    sleep: async () => {},
    ...extra,
  })

test('the vendored move.sql is byte-identical to the control panel file at the recorded contract commit', () => {
  // deleted_tweet_hold_move.sql.sha256 records the sha256 of
  // ops/clickhouse-deleted-tweet-hold/move.sql at the contract commit the
  // copy was taken from. Taking a new contract means copying the file and
  // recording its new hash and commit together.
  const [recorded, source] = fs.readFileSync(`${TWEET_HOLD_MOVE_SQL_PATH}.sha256`, 'utf8').trim().split(/\s+/)
  assert.match(source, /^ops\/clickhouse-deleted-tweet-hold\/move\.sql@[0-9a-f]{7,40}$/)
  const sha256 = (path: string) => crypto.createHash('sha256').update(new Uint8Array(fs.readFileSync(path))).digest('hex')
  assert.equal(sha256(TWEET_HOLD_MOVE_SQL_PATH), recorded)
  const contract = process.env.TWEET_HOLD_CONTRACT_MOVE_SQL
  if (contract) assert.equal(sha256(contract), recorded)
})

test('phases, kinds and check widths come from the vendored move.sql', () => {

  // The file's own header lists the three sequences; the prefixes give the same.
  const header = MOVE_SQL.slice(0, MOVE_SQL.indexOf('-- step:'))
  const listed = (from: string, to: string) =>
    header.slice(header.indexOf(from), header.indexOf(to)).match(/\b[a-z]_[a-z_]+\b/g)
  assert.deepEqual(listed('--     a_ownership, b_copy', 'It must come first'), HOLD)
  assert.deepEqual(listed('--     a_ownership, a_not', '  purge ('), UNSERVE)
  assert.deepEqual(listed('--     p_preflight', 'Run p_preflight'), [CONTRACT.preflight.name, ...PURGE])
  assert.deepEqual(HOLD, ['a_ownership', 'b_copy_content', 'b_copy_engagement', 'b_copy_analytics', 'b_copy_liked', 'b_copy_enriched', 'c_unheld'])

  assert.ok(!CONTRACT.hold.some((step) => step.kind === 'mutation' || step.name === 'a_not_tombstoned'))
  assert.equal(UNSERVE[0], 'a_ownership')
  assert.equal(PURGE[0], 'a_ownership')
  assert.ok(!CONTRACT.unserve.some((step) => step.kind === 'mutation'))
  const widths = Object.fromEntries(
    CONTRACT.steps.filter((step) => step.kind === 'check').map((step) => [step.name, step.expectedRows]),
  )
  assert.deepEqual(widths, { s_served: 4, c_unheld: 5, e_remaining: 9 })
  assert.ok(CONTRACT.steps.filter((step) => step.kind === 'mutation').every((step) => step.name.startsWith('d_')))
  assert.ok(!CONTRACT.preflight.sql.includes('{batch:'))

  // Shapes the mover cannot run safely are refused before anything runs.
  const firstStep = (name: string) => `-- step: ${name}`
  for (const broken of [
    MOVE_SQL.replace(firstStep('c_unheld'), firstStep('x_unheld')),
    MOVE_SQL.replace(firstStep('c_unheld'), firstStep('a_unheld')),
    MOVE_SQL.replace(firstStep('r_current_content'), firstStep('d_current_content')),
    MOVE_SQL.replace(firstStep('d_bangers_delete'), firstStep('r_bangers_delete')),
    MOVE_SQL.replace(firstStep('p_preflight'), firstStep('b_preflight')),
    MOVE_SQL.replace(firstStep('c_unheld'), firstStep('p_unheld')),
    MOVE_SQL.replace(firstStep('c_unheld'), firstStep('b_copy_content')),
    MOVE_SQL.replace(/-- step: e_remaining[\s\S]*$/, ''),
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

test('hold runs a_ownership, the b_ copies and c_unheld, with one parameter; c_unheld tables are returned', async () => {
  const { calls, fetchImpl } = recordingFetch()
  const held = await mover(fetchImpl).hold([entry('111', '1900000000000000001'), entry('111', '1900000000000000002')])
  assert.deepEqual(calls.map((call) => call.step), HOLD)
  assert.equal(new Set(calls.map((call) => call.batch)).size, 1)
  assert.deepEqual(held.unheldTables, [])
  assert.deepEqual([...held.phase.owned], ['111:1900000000000000001', '111:1900000000000000002'])

  const partial = recordingFetch((step) =>
    step === 'c_unheld'
      ? { body: 'tweet_content_versions\t0\ntweet_engagement_observations\t0\ntweet_analytics_versions\t2\nliked_tweet_versions\t1\nenriched_tweets\t0\n' }
      : undefined,
  )
  assert.deepEqual((await mover(partial.fetchImpl).hold([entry('1', '2')])).unheldTables, ['tweet_analytics_versions', 'liked_tweet_versions'])
  for (const body of ['', 'tweet_content_versions\t0\n', 'a\tb\tc\nx\t0\ny\t0\nz\t0\nw\t0\n']) {
    const bad = recordingFetch((step) => (step === 'c_unheld' ? { body } : undefined))
    await assert.rejects(mover(bad.fetchImpl).hold([entry('1', '2')]), /tweet_hold_unexpected_output/)
  }
  // Nothing owned: only a_ownership runs.
  const none = recordingFetch((step) => (step === 'a_ownership' ? { body: '1\t2\tabsent\n' } : undefined))
  assert.deepEqual((await mover(none.fetchImpl).hold([entry('1', '2')])).unheldTables, [])
  assert.deepEqual(none.calls.map((call) => call.step), ['a_ownership'])
})

test('unserve runs only its own steps, in file order, with one parameter', async () => {
  const { calls, fetchImpl } = recordingFetch()
  const result = await mover(fetchImpl).unserve([entry('111', '1900000000000000001'), entry('111', '1900000000000000002')])
  assert.deepEqual(calls.map((call) => call.step), UNSERVE)
  assert.equal(new Set(calls.map((call) => call.batch)).size, 1)
  assert.equal(calls[0].batch, "[(111,1900000000000000001,'7','delete_own_tweets'),(111,1900000000000000002,'7','delete_own_tweets')]")
  assert.ok(calls.every((call) => call.maxExecutionTime !== '1800'))
  assert.deepEqual(result.owned, new Set(['111:1900000000000000001', '111:1900000000000000002']))
})

test('unserve: not_owned and absent pairs are left out; nothing owned means no insert at all', async () => {
  const { calls, fetchImpl } = recordingFetch((step) =>
    step === 'a_ownership' ? { body: '111\t10\towned\n111\t20\tnot_owned\n111\t30\tabsent\n' } : undefined,
  )
  const result = await mover(fetchImpl).unserve([entry('111', '10'), entry('111', '20'), entry('111', '30')])
  assert.deepEqual(
    [result.owned, result.notOwned, result.absent].map((set) => [...set]),
    [['111:10'], ['111:20'], ['111:30']],
  )
  // Every statement still gets the full batch: ownership is decided in SQL.
  assert.equal(new Set(calls.map((call) => call.batch)).size, 1)

  const none = recordingFetch((step) => (step === 'a_ownership' ? { body: '111\t20\tnot_owned\n' } : undefined))
  const nothing = await mover(none.fetchImpl).unserve([entry('111', '20')])
  assert.deepEqual([...nothing.notOwned], ['111:20'])
  assert.deepEqual(none.calls.map((call) => call.step), UNSERVE.filter((name) => stepNamed(name).kind === 'ownership' || stepNamed(name).kind === 'report'))
})

test('unserve: a live pair is dropped, the reports re-run on the reduced batch, the rest unserved', async () => {
  const live = '1900000000000000002'
  const { calls, fetchImpl } = recordingFetch((step, batch) =>
    step === 'a_not_tombstoned' && batch?.includes(live)
      ? { body: `111\t${live}\ttweet_content_versions\n` }
      : undefined,
  )
  const result = await mover(fetchImpl).unserve([entry('111', '1900000000000000001'), entry('111', live)])
  assert.deepEqual([...result.notTombstoned], [`111:${live}`])
  assert.deepEqual([...result.owned], ['111:1900000000000000001'])
  const reports = UNSERVE.filter((name) => ['ownership', 'report'].includes(stepNamed(name).kind))
  assert.deepEqual(calls.map((call) => call.step), [...reports, ...UNSERVE])
  const reduced = "[(111,1900000000000000001,'7','delete_own_tweets')]"
  assert.ok(calls.slice(reports.length).every((call) => call.batch === reduced))
})

test('unserve: anything still served fails closed (tweet_hold_still_served)', async () => {
  const { fetchImpl } = recordingFetch((step) =>
    step === 's_served' ? { body: 'a\t0\nb\t0\nc\t1\nd\t0\n' } : undefined,
  )
  await assert.rejects(mover(fetchImpl).unserve([entry('1', '2')]), /tweet_hold_still_served/)
})

test('purge: p_ first and before every d_; mutations get 1800 s; one parameter', async () => {
  const { calls, fetchImpl } = recordingFetch()
  await mover(fetchImpl, { now: () => 0, budgetMs: 3_600_000 }).purge([entry('111', '10'), entry('222', '20')])
  assert.deepEqual(calls.map((call) => call.step), PURGE_SENT)
  assert.equal(calls[0].batch, null)
  assert.equal(new Set(calls.filter((call) => call.batch !== null).map((call) => call.batch)).size, 1)
  for (const call of calls) {
    assert.equal(call.maxExecutionTime, stepNamed(call.step).kind === 'mutation' ? '1800' : '600', call.step)
  }
})

test('purge: p_preflight refuses on an unfinished or failing mutation, or low disk, before anything else', async () => {
  for (const [body, code] of [
    ['1\t0\t99000000000\t0\n', 'tweet_hold_mutation_pending'],
    ['1\t1\t99000000000\t0\n', 'tweet_hold_mutation_failing'],
    ['0\t0\t1000\t0\n', 'tweet_hold_low_disk'],
    ['0\t0\n', 'tweet_hold_unexpected_output'],
  ]) {
    const { calls, fetchImpl } = recordingFetch((step) => (step === 'p_preflight' ? { body } : undefined))
    await assert.rejects(mover(fetchImpl).purge([entry('1', '2')]), new RegExp(code))
    assert.deepEqual(calls.map((call) => call.step), ['p_preflight'])
  }
})

test('purge: a d_ step waits (polling p_) until no mutation is unfinished', async () => {
  let preflights = 0
  const slept: number[] = []
  const { calls, fetchImpl } = recordingFetch((step) => {
    if (step !== 'p_preflight') return undefined
    preflights += 1
    return preflights === 2 || preflights === 3 ? { body: '1\t0\t99000000000\t0\n' } : undefined
  })
  await mover(fetchImpl, { sleep: async (ms) => { slept.push(ms) } }).purge([entry('1', '2')])
  assert.deepEqual(slept, [30_000, 30_000])
  const firstMutation = CONTRACT.purge.find((s) => s.kind === 'mutation')!.name
  const at = calls.findIndex((call) => call.step === firstMutation)
  assert.deepEqual(calls.slice(at - 3, at + 1).map((call) => call.step), ['p_preflight', 'p_preflight', 'p_preflight', firstMutation])
  assert.equal(calls.filter((call) => call.step === firstMutation).length, 1)
})

test('purge: a timed-out d_ step is never re-sent while it runs; poll, then rerun from the start', async () => {
  const target = 'd_delete_analytics'
  let timedOut = false
  let running = 0
  const { calls, fetchImpl } = recordingFetch((step) => {
    if (step === target && !timedOut) {
      timedOut = true
      running = 2 // the server keeps running it for two more polls
      return { throwName: 'TimeoutError' }
    }
    if (step === 'p_preflight' && running > 0) {
      running -= 1
      return { body: '1\t0\t99000000000\t0\n' }
    }
    if (step === target) assert.equal(running, 0, 'a d_ step was re-sent while the mutation still ran')
    return undefined
  })
  const slept: number[] = []
  await mover(fetchImpl, { sleep: async (ms) => { slept.push(ms) } }).purge([entry('1', '2')])
  const sent = calls.map((call) => call.step)
  const first = sent.indexOf(target)
  const again = sent.indexOf(target, first + 1)
  // After the timeout: p_ polled until done, then the whole purge from p_.
  assert.deepEqual(sent.slice(first + 1, first + 4), ['p_preflight', 'p_preflight', 'p_preflight'])
  assert.deepEqual(sent.slice(first + 4, first + 4 + PURGE_SENT.length), PURGE_SENT)
  assert.ok(again > first)
  assert.equal(sent.filter((name) => name === target).length, 2)
  assert.deepEqual(slept, [30_000, 30_000])
})

test('purge: a mutation still running when the budget ends is tweet_hold_mutation_pending', async () => {
  let clock = 0
  let timedOut = false
  const { calls, fetchImpl } = recordingFetch((step) => {
    if (step === 'd_delete_content') {
      timedOut = true
      return { throwName: 'TimeoutError' }
    }
    if (step === 'p_preflight' && timedOut) return { body: '1\t0\t99000000000\t0\n' }
    return undefined
  })
  await assert.rejects(
    mover(fetchImpl, { now: () => clock, budgetMs: 120_000, sleep: async (ms) => { clock += ms } }).purge([entry('1', '2')]),
    /tweet_hold_mutation_pending/,
  )
  assert.equal(calls.filter((call) => call.step === 'd_delete_content').length, 1)
})

test('precheck and verify run only the purge\'s non-mutating steps, before and after its first d_', async () => {
  const pre = recordingFetch()
  await mover(pre.fetchImpl).precheck([entry('111', '10')])
  const firstMutation = PURGE.findIndex((name) => stepNamed(name).kind === 'mutation')
  assert.deepEqual(pre.calls.map((call) => call.step), PURGE.slice(0, firstMutation))
  const post = recordingFetch()
  await mover(post.fetchImpl).verify([entry('111', '10')])
  const reports = PURGE.filter((name) => ['ownership', 'report'].includes(stepNamed(name).kind))
  assert.deepEqual(post.calls.map((call) => call.step), [
    ...reports,
    ...PURGE.slice(firstMutation).filter((name) => stepNamed(name).kind !== 'mutation'),
  ])
  assert.ok(![...pre.calls, ...post.calls].some((call) => stepNamed(call.step).kind === 'mutation' || call.step === 'p_preflight'))
})

test('a purge failure says whether any d_ step had been issued', async () => {
  const firstMutation = PURGE.find((name) => stepNamed(name).kind === 'mutation')!
  for (const [failing, stage] of [
    ['c_unheld', 'before_mutations'],
    ['a_ownership', 'before_mutations'],
    [firstMutation, 'mutations'],
    ['r_current_content', 'after_mutations'],
    ['e_remaining', 'after_mutations'],
  ] as const) {
    const { fetchImpl } = recordingFetch((step) => (step === failing ? { status: 500 } : undefined))
    await assert.rejects(
      mover(fetchImpl).purge([entry('111', '10')]),
      (error: unknown) => error instanceof TweetHoldPurgeError && error.stage === stage && error.code === 'clickhouse_http_500',
      failing,
    )
  }
})

test('a failure at any step stops that phase there, without the response body', async () => {
  for (const [phase, names] of [['hold', HOLD], ['unserve', UNSERVE], ['purge', PURGE]] as const) {
    for (const failing of names) {
      const { calls, fetchImpl } = recordingFetch((step) =>
        step === failing ? { status: 500, body: 'Code: 999 row content SENTINEL' } : undefined,
      )
      await assert.rejects(
        mover(fetchImpl)[phase]([entry('111', '1900000000000000001')]),
        (error: any) => error?.code === 'clickhouse_http_500' && !String(error?.message).includes('SENTINEL'),
        `${phase} ${failing}`,
      )
      assert.equal(calls.at(-1)?.step, failing)
    }
  }
})

test('non-zero or malformed c_ and e_ checks fail closed with their own codes', async () => {
  for (const [failing, code] of [['c_unheld', 'tweet_hold_copy_incomplete'], ['e_remaining', 'tweet_hold_purge_incomplete']]) {
    for (const body of ['a\t1\n', '']) {
      const { calls, fetchImpl } = recordingFetch((step) => {
        if (step !== failing) return undefined
        if (!body) return { body: '' }
        return { body: Array.from({ length: stepNamed(failing).expectedRows }, (_, i) => `t${i}\t${i === 0 ? 1 : 0}\n`).join('') }
      })
      await assert.rejects(mover(fetchImpl).purge([entry('111', '1')]), new RegExp(code))
      assert.equal(calls.at(-1)?.step, failing)
    }
  }
})

test('setup errors keep their own codes; an exhausted time budget stops before the next step', async () => {
  const denied = recordingFetch(() => ({ status: 403, code: '497' }))
  await assert.rejects(mover(denied.fetchImpl).unserve([entry('1', '2')]), /tweet_hold_access_denied/)
  const missing = recordingFetch(() => ({ status: 404, code: '60' }))
  await assert.rejects(mover(missing.fetchImpl).purge([entry('1', '2')]), /tweet_hold_table_missing/)

  let clock = 0
  const { calls, fetchImpl } = recordingFetch((step) => {
    if (step === 'b_copy_content') clock += 60_000
    return undefined
  })
  await assert.rejects(
    mover(fetchImpl, { now: () => clock, budgetMs: 30_000 }).purge([entry('1', '2')]),
    /tweet_hold_time_budget_exceeded/,
  )
  assert.equal(calls.at(-1)?.step, 'b_copy_content')
})

test('flag off: no hold; flag on without credentials or with bad settings: every phase fails closed', async () => {
  assert.equal(tweetHoldFromEnv({}), null)
  assert.equal(tweetHoldFromEnv({ ARCHIVE_TWEET_HOLD_ENABLED: 'false' }), null)
  assert.equal(tweetHoldFromEnv({ ARCHIVE_TWEET_HOLD_ENABLED: '1' }), null)
  const configured = {
    ARCHIVE_TWEET_HOLD_ENABLED: 'true',
    TWEET_HOLD_CLICKHOUSE_URL: 'http://127.0.0.1:1',
    TWEET_HOLD_CLICKHOUSE_USER: 'ca_tweet_hold_mover',
    TWEET_HOLD_CLICKHOUSE_PASSWORD: 'p',
  }
  const unconfigured = tweetHoldFromEnv({ ...configured, TWEET_HOLD_CLICKHOUSE_PASSWORD: '' })!
  await assert.rejects(unconfigured.mover.hold([entry('1', '2')]), /tweet_hold_unconfigured/)
  await assert.rejects(unconfigured.mover.unserve([entry('1', '2')]), /tweet_hold_unconfigured/)
  await assert.rejects(unconfigured.mover.purge([entry('1', '2')]), /tweet_hold_unconfigured/)
  for (const bad of [
    { ARCHIVE_TWEET_HOLD_MAX_SECONDS: 'soon' },
    { ARCHIVE_TWEET_HOLD_PURGE_HOUR_UTC: '24' },
    { ARCHIVE_TWEET_HOLD_PURGE_BATCH: '0' },
  ]) {
    await assert.rejects(tweetHoldFromEnv({ ...configured, ...bad })!.mover.purge([entry('1', '2')]), /tweet_hold_setting_invalid/)
  }
  assert.deepEqual(tweetHoldFromEnv(configured)!.schedule, { hourUtc: 3, batchRequests: 50, minUnservedMinutes: 15 })
  assert.equal(tweetHoldFromEnv({ ...configured, ARCHIVE_TWEET_HOLD_PURGE_HOUR_UTC: '5' })!.schedule.hourUtc, 5)
})

// The orchestration, with recording stand-ins.
const request = (id: string, accountId: string, tweetIds: string[]): ArchiveTweetPurgeRequest => ({
  id,
  purge_scope: 'tweets',
  account_id: accountId,
  reason: 'delete_own_tweets',
  tweet_ids: tweetIds,
})

const phase = (owned: string[], extra: Partial<Record<keyof TweetHoldPhaseResult, string[]>> = {}): TweetHoldPhaseResult => ({
  owned: new Set(owned),
  notOwned: new Set(extra.notOwned ?? []),
  absent: new Set(extra.absent ?? []),
  notTombstoned: new Set(extra.notTombstoned ?? []),
})

function harness(options: {
  foreign?: string[]
  hold?: TweetHoldMover['hold']
  unserve?: TweetHoldMover['unserve']
  purge?: TweetHoldMover['purge']
  precheck?: TweetHoldMover['precheck']
  verify?: TweetHoldMover['verify']
  preflight?: TweetHoldMover['preflight']
  tombstoneFails?: string
  holdPassBudgetMs?: number
} = {}) {
  const events: string[] = []
  const batches: TweetHoldEntry[][] = []
  const sink = {
    tombstoneTweets: async (plan: { requestId: string; tweetIds: string[] }, opts?: { likedCopies?: boolean }) => {
      events.push(`tombstone:${plan.requestId}:liked=${opts?.likedCopies !== false}`)
      if (plan.requestId === options.tombstoneFails) throw new ArchiveClickHouseError('clickhouse_http_503')
      return { tombstoned: plan.tweetIds.length }
    },
    tweetsWithoutOtherAuthors: async (accountId: string, ids: string[]) => {
      events.push(`ownership:${accountId}`)
      return ids.filter((id) => !(options.foreign ?? []).includes(id))
    },
  }
  const keys = (entries: TweetHoldEntry[]) => entries.map((e) => `${e.accountId}:${e.tweetId}`)
  const mover: TweetHoldMover = {
    hold: async (entries, opts) => {
      events.push(`hold:${keys(entries).join(',')}`)
      return options.hold ? options.hold(entries, opts) : { phase: phase(keys(entries)), unheldTables: [] }
    },
    unserve: async (entries) => {
      events.push(`unserve:${keys(entries).join(',')}`)
      return options.unserve ? options.unserve(entries) : phase(keys(entries))
    },
    purge: async (entries) => {
      events.push('purge')
      batches.push(entries)
      return options.purge ? options.purge(entries) : phase(keys(entries))
    },
    precheck: async (entries) => {
      events.push(`precheck:${keys(entries).join(',')}`)
      return options.precheck ? options.precheck(entries) : phase(keys(entries))
    },
    verify: async (entries) => {
      events.push(`verify:${keys(entries).join(',')}`)
      return options.verify ? options.verify(entries) : phase(keys(entries))
    },
    preflight: async () => {
      events.push('preflight')
      return options.preflight ? options.preflight() : { unfinishedMutations: 0, failingMutations: 0, freeBytes: '1', ok: true }
    },
  }
  const marks: string[] = []
  const mark = (kind: string) => async (r: ArchiveTweetPurgeRequest, code?: string | null) => {
    events.push(`${kind}:${r.id}`)
    marks.push(code ? `${kind}:${r.id}:${code}` : `${kind}:${r.id}`)
  }
  // Hold state per request, as private.archive_clickhouse_graph_purge keeps it.
  const holds = new Map<string, { startedAt: Date; done: boolean; lastUnheld: string | null }>()
  let clock = new Date('2091-01-01T00:00:00Z')
  return {
    events,
    batches,
    marks,
    holds,
    advance: (ms: number) => {
      clock = new Date(clock.getTime() + ms)
    },
    unserve: (requests: ArchiveTweetPurgeRequest[]) =>
      attemptArchiveTweetUnserve({
        requests,
        sink: sink as never,
        mover,
        now: () => clock,
        sleep: async (ms) => {
          clock = new Date(clock.getTime() + ms)
        },
        holdPassBudgetMs: options.holdPassBudgetMs,
        purgeScraperAttribution: async (target) => {
          events.push(`attribution:${target.requestId}`)
        },
        holdState: async (r, now) => {
          const id = String(r.id)
          if (!holds.has(id)) holds.set(id, { startedAt: now, done: false, lastUnheld: null })
          return { ...holds.get(id)! }
        },
        markHeld: async (r) => {
          holds.get(String(r.id))!.done = true
          await mark('held')(r)
        },
        markHoldIncomplete: async (r, detail) => {
          Object.assign(holds.get(String(r.id))!, { done: true, lastUnheld: detail })
          await mark('hold_incomplete')(r, detail)
        },
        markHoldRetry: async (r, code, unheld) => {
          if (unheld) holds.get(String(r.id))!.lastUnheld = unheld
          await mark('holding')(r, code)
        },
        markUnserved: mark('unserved'),
        markCompleted: mark('completed'),
        markPending: mark('pending'),
      }),
    purge: (requests: ArchiveTweetPurgeRequest[]) =>
      runArchiveTweetHoldPurge({
        requests,
        sink: sink as never,
        mover,
        markCompleted: mark('completed'),
        markRepending: mark('repending'),
        markWaiting: async (r, code, counts) => mark(counts ? 'charged' : 'waiting')(r, code),
      }),
  }
}

test('per request: hold before any tombstone, then tombstone (liked copies left to the contract), attribution, unserve', async () => {
  const h = harness({ foreign: ['99'] })
  await h.unserve([request('1', '111', ['10', '99']), request('2', '222', ['20'])])
  assert.deepEqual(h.events, [
    'ownership:111', 'hold:111:10', 'held:1',
    'tombstone:1:liked=false', 'attribution:1', 'unserve:111:10', 'unserved:1',
    'ownership:222', 'hold:222:20', 'held:2',
    'tombstone:2:liked=false', 'attribution:2', 'unserve:222:20', 'unserved:2',
  ])
  // A retried request whose hold already passed is not held again.
  h.events.length = 0
  await h.unserve([request('1', '111', ['10'])])
  assert.ok(!h.events.some((event) => event.startsWith('hold:')))
})

test('hold incomplete: nothing tombstoned and retried each pass; after 10 minutes tombstoned anyway as hold_incomplete', async () => {
  let answer: 'tables' | 'error' = 'tables'
  const h = harness({
    hold: async (entries) => {
      if (answer === 'error') throw new ArchiveClickHouseError('tweet_hold_unreachable')
      return { phase: phase(entries.map((e) => `${e.accountId}:${e.tweetId}`)), unheldTables: ['liked_tweet_versions'] }
    },
  })
  const first = await h.unserve([request('1', '111', ['10'])])
  // Three tries in the pass (5 s apart), then pending without a counted attempt; no tombstone.
  assert.equal(h.events.filter((event) => event.startsWith('hold:')).length, 3)
  assert.ok(!h.events.some((event) => event.startsWith('tombstone')))
  assert.deepEqual([...first.values()][0], { status: 'holding', errorCode: 'tweet_hold_copy_incomplete', unheld: 'liked_tweet_versions' })
  assert.deepEqual(h.marks, ['holding:1:tweet_hold_copy_incomplete'])

  // The next pass, still within 10 minutes; ClickHouse now errors: still holding,
  // and the tables c_unheld last reported are kept.
  answer = 'error'
  h.advance(5 * 60_000)
  await h.unserve([request('1', '111', ['10'])])
  assert.ok(!h.events.some((event) => event.startsWith('tombstone')))
  assert.equal(h.marks.at(-1), 'holding:1:tweet_hold_unreachable')

  // 10 minutes after first pick-up: tombstone and unserve anyway, flagged with
  // the last reported tables.
  h.advance(5 * 60_000)
  const late = await h.unserve([request('1', '111', ['10'])])
  assert.deepEqual(h.marks.slice(-2), ['hold_incomplete:1:liked_tweet_versions', 'unserved:1'])
  assert.ok(h.events.indexOf('hold_incomplete:1') < h.events.indexOf('tombstone:1:liked=false'))
  assert.equal(([...late.values()][0] as { holdIncomplete: string }).holdIncomplete, 'liked_tweet_versions')

  // c_unheld never answered: recorded as "error".
  const silent = harness({ hold: async () => { throw new ArchiveClickHouseError('tweet_hold_unreachable') } })
  await silent.unserve([request('2', '111', ['20'])])
  silent.advance(10 * 60_000)
  await silent.unserve([request('2', '111', ['20'])])
  assert.deepEqual(silent.marks.slice(-2), ['hold_incomplete:2:error', 'unserved:2'])
})

test('unserve: not owned or absent completes without action, never a retry; live or failing stays pending', async () => {
  const h = harness({
    foreign: ['99'],
    tombstoneFails: '4',
    unserve: async (entries) => {
      const id = entries[0]?.tweetId
      if (id === '30') return phase([], { absent: ['111:30'] })
      if (id === '40') return phase([], { notOwned: ['111:40'] })
      if (id === '50') return phase([], { notTombstoned: ['111:50'] })
      return phase(entries.map((e) => `${e.accountId}:${e.tweetId}`))
    },
  })
  const results = await h.unserve([
    request('1', '111', ['99']), // filtered by the processor: nothing reaches the mover
    request('2', '111', ['30']),
    request('3', '111', ['40']),
    request('4', '111', ['10']),
    request('5', '111', ['50']),
  ])
  assert.deepEqual(h.marks.filter((m) => !m.startsWith('held:')), [
    'completed:1', 'completed:2', 'completed:3',
    'pending:4:clickhouse_http_503', 'pending:5:tweet_hold_not_tombstoned',
  ])
  assert.ok(!h.events.includes('unserve:111:99'))
  assert.ok(!h.events.includes('hold:111:99'))
  // Request 1 names only another author's tweet: nothing is held,
  // tombstoned, unattributed or unserved for it.
  assert.ok(!h.events.some((event) => /^(hold|tombstone|attribution|unserve):1\b|:1:liked/.test(event)))
  assert.deepEqual([...results.values()][0], { status: 'completed', tombstoned: 0, notOwned: 1, absent: 0, holdIncomplete: null })
})

test('foreign ids in a request are never tombstoned or unattributed; the owned ones are', async () => {
  const tombstoned: string[] = []
  const attributed: string[] = []
  const sinkPlans = await attemptArchiveTweetUnserve({
    requests: [request('1', '111', ['10', '99'])],
    sink: {
      tombstoneTweets: async (plan: { tweetIds: string[] }) => {
        tombstoned.push(...plan.tweetIds)
        return { tombstoned: plan.tweetIds.length }
      },
      tweetsWithoutOtherAuthors: async (_a: string, ids: string[]) => ids.filter((id) => id !== '99'),
    } as never,
    mover: {
      hold: async (entries: TweetHoldEntry[]) => ({ phase: phase(entries.map((e) => `${e.accountId}:${e.tweetId}`)), unheldTables: [] }),
      unserve: async (entries: TweetHoldEntry[]) => phase(entries.map((e) => `${e.accountId}:${e.tweetId}`)),
    } as never,
    purgeScraperAttribution: async (target) => {
      if (target.kind === 'tweets') attributed.push(...target.tweetIds)
    },
    holdState: async (_r, now) => ({ startedAt: now, done: false, lastUnheld: null }),
    markHeld: async () => {},
    markHoldIncomplete: async () => {},
    markHoldRetry: async () => {},
    markUnserved: async () => {},
    markCompleted: async () => {},
    markPending: async (_r, code) => assert.fail(code),
  })
  assert.equal([...sinkPlans.values()][0].status, 'unserved')
  assert.deepEqual(tombstoned, ['10'])
  assert.deepEqual(attributed, ['10'])

  // Flag off (the handler inherited from PR 1309): the same rule.
  const offTombstoned: string[] = []
  const offAttributed: string[] = []
  const result = await attemptArchiveTweetPurge({
    request: request('2', '111', ['10', '99']),
    sink: {
      tombstoneTweets: async (plan) => {
        offTombstoned.push(...plan.tweetIds)
        return { tombstoned: plan.tweetIds.length }
      },
      tweetsWithoutOtherAuthors: async (_a, ids) => ids.filter((id) => id !== '99'),
    },
    purgeScraperAttribution: async (target) => {
      if (target.kind === 'tweets') offAttributed.push(...target.tweetIds)
    },
    markCompleted: async () => {},
    markPending: async (code) => assert.fail(code),
  })
  assert.deepEqual(result, { status: 'completed', tombstoned: 1, notOwned: 1 })
  assert.deepEqual(offTombstoned, ['10'])
  assert.deepEqual(offAttributed, ['10'])
  // Only foreign ids: completes without touching ClickHouse.
  const none = await attemptArchiveTweetPurge({
    request: request('3', '111', ['99']),
    sink: {
      tombstoneTweets: async () => assert.fail('must not tombstone'),
      tweetsWithoutOtherAuthors: async () => [],
    },
    purgeScraperAttribution: async () => assert.fail('must not unattribute'),
    markCompleted: async () => {},
    markPending: async (code) => assert.fail(code),
  })
  assert.deepEqual(none, { status: 'completed', tombstoned: 0, notOwned: 1 })
})

test('one pass of holds is bounded in total, not per request', async () => {
  // Each hold attempt takes 50 s and leaves a table unheld; the pass budget
  // is 120 s, and the mover (like ArchiveTweetHoldMover) stops at the budget
  // it is given.
  let spentMs = 0
  const h = harness({
    holdPassBudgetMs: 120_000,
    hold: async (entries, opts) => {
      const spend = Math.min(50_000, opts?.budgetMs ?? Number.POSITIVE_INFINITY)
      h.advance(spend)
      spentMs += spend
      if (spend < 50_000) throw new ArchiveClickHouseError('tweet_hold_time_budget_exceeded')
      return { phase: phase(entries.map((e) => `${e.accountId}:${e.tweetId}`)), unheldTables: ['tweet_content_versions'] }
    },
  })
  await h.unserve([request('1', '111', ['10']), request('2', '111', ['20']), request('3', '111', ['30'])])
  // 50 + 5 + 50 + 5 + 10 s for the first request uses up the pass; the other
  // requests are not held this pass and stay pending (holding), untombstoned.
  assert.equal(spentMs, 110_000)
  assert.deepEqual(h.marks, [
    'holding:1:tweet_hold_time_budget_exceeded',
    'holding:2:tweet_hold_pass_budget_exhausted',
    'holding:3:tweet_hold_pass_budget_exhausted',
  ])
  assert.ok(!h.events.some((event) => event.startsWith('tombstone')))
})

test('purge: preflight, a precheck per request, one batch for every waiting request; completion only after it', async () => {
  const h = harness()
  const run = await h.purge([request('1', '111', ['10', '11']), request('2', '222', ['20']), request('3', '111', ['11'])])
  assert.equal(run.batches, 1)
  assert.deepEqual(h.events.filter((e) => !e.startsWith('ownership') && !e.startsWith('completed')), [
    'preflight', 'precheck:111:10,111:11', 'precheck:222:20', 'precheck:111:11', 'purge',
  ])
  assert.deepEqual(h.batches[0].map((e) => `${e.accountId}:${e.tweetId}:${e.requestId}`), ['111:10:1', '111:11:1', '222:20:2'])
  assert.deepEqual(h.marks, ['completed:1', 'completed:2', 'completed:3'])
  assert.ok(h.events.indexOf('purge') < h.events.indexOf('completed:1'))
})

test('purge: a busy server skips the day for everyone, uncharged', async () => {
  const busy = harness({ preflight: async () => ({ unfinishedMutations: 1, failingMutations: 0, freeBytes: '1', ok: false }) })
  const run = await busy.purge([request('1', '111', ['10']), request('2', '222', ['20'])])
  assert.equal(run.outcome, 'tweet_hold_mutation_pending')
  assert.deepEqual(busy.marks, ['waiting:1:tweet_hold_mutation_pending', 'waiting:2:tweet_hold_mutation_pending'])
  assert.ok(!busy.events.includes('purge'))
})

test('purge: a request failing its own precheck is charged and left out; the rest purge the same day', async () => {
  const h = harness({
    precheck: async (entries) => {
      if (entries[0].tweetId === '20') throw new ArchiveClickHouseError('tweet_hold_ownership_changed')
      if (entries[0].tweetId === '30') return phase([], { notTombstoned: ['333:30'] })
      return phase(entries.map((e) => `${e.accountId}:${e.tweetId}`))
    },
  })
  const run = await h.purge([request('1', '111', ['10']), request('2', '222', ['20']), request('3', '333', ['30']), request('4', '444', ['40'])])
  assert.equal(run.batches, 1)
  assert.deepEqual(h.batches[0].map((e) => e.tweetId), ['10', '40'])
  assert.deepEqual(h.marks, [
    'charged:2:tweet_hold_ownership_changed', 'repending:3:tweet_hold_not_tombstoned',
    'completed:1', 'completed:4',
  ])
  assert.equal(run.outcome, 'tweet_hold_ownership_changed')

  // A connection failure in a precheck is the server's: the day ends, nobody charged.
  const down = harness({ precheck: async () => { throw new ArchiveClickHouseError('tweet_hold_unreachable') } })
  await down.purge([request('1', '111', ['10']), request('2', '222', ['20'])])
  assert.deepEqual(down.marks, ['waiting:1:tweet_hold_unreachable', 'waiting:2:tweet_hold_unreachable'])
})

test('purge: a batch failing before any delete is narrowed to the request at fault and retried once', async () => {
  let changed = false
  const h = harness({
    precheck: async (entries) => {
      if (changed && entries[0].tweetId === '20') throw new ArchiveClickHouseError('tweet_hold_copy_incomplete')
      return phase(entries.map((e) => `${e.accountId}:${e.tweetId}`))
    },
    purge: async (entries) => {
      if (!changed) {
        changed = true // a late row for tweet 20 arrives between precheck and batch
        throw new TweetHoldPurgeError('tweet_hold_copy_incomplete', 'before_mutations')
      }
      return phase(entries.map((e) => `${e.accountId}:${e.tweetId}`))
    },
  })
  const run = await h.purge([request('1', '111', ['10']), request('2', '222', ['20']), request('3', '333', ['30'])])
  assert.equal(run.batches, 2)
  assert.deepEqual(h.batches.map((b) => b.map((e) => e.tweetId)), [['10', '20', '30'], ['10', '30']])
  assert.deepEqual(h.marks, ['charged:2:tweet_hold_copy_incomplete', 'completed:1', 'completed:3'])

  // No request at fault: the day ends uncharged, no second batch.
  const unexplained = harness({ purge: async () => { throw new TweetHoldPurgeError('tweet_hold_copy_incomplete', 'before_mutations') } })
  const again = await unexplained.purge([request('1', '111', ['10']), request('2', '222', ['20'])])
  assert.equal(again.batches, 1)
  assert.deepEqual(unexplained.marks, ['waiting:1:tweet_hold_copy_incomplete', 'waiting:2:tweet_hold_copy_incomplete'])

  // Never more than two batches, so at most one reaches the deletes.
  let calls = 0
  const stubborn = harness({
    precheck: async (entries) => {
      if (calls > 0 && entries[0].tweetId === String(10 * calls)) throw new ArchiveClickHouseError('tweet_hold_copy_incomplete')
      return phase(entries.map((e) => `${e.accountId}:${e.tweetId}`))
    },
    purge: async () => {
      calls += 1
      throw new TweetHoldPurgeError('tweet_hold_copy_incomplete', 'before_mutations')
    },
  })
  const capped = await stubborn.purge([request('1', '111', ['10']), request('2', '222', ['20']), request('3', '333', ['30'])])
  assert.equal(capped.batches, 2)
})

test('purge: a failure in a delete is the server\'s; after the deletes each request is verified on its own', async () => {
  const inDelete = harness({ purge: async () => { throw new TweetHoldPurgeError('clickhouse_http_500', 'mutations') } })
  await inDelete.purge([request('1', '111', ['10']), request('2', '222', ['20'])])
  assert.deepEqual(inDelete.marks, ['waiting:1:clickhouse_http_500', 'waiting:2:clickhouse_http_500'])
  assert.ok(!inDelete.events.some((event) => event.startsWith('verify')))

  const after = harness({
    purge: async () => { throw new TweetHoldPurgeError('tweet_hold_purge_incomplete', 'after_mutations') },
    verify: async (entries) => {
      if (entries[0].tweetId === '20') throw new ArchiveClickHouseError('tweet_hold_purge_incomplete')
      if (entries[0].tweetId === '30') return phase([], { notTombstoned: ['333:30'] })
      return phase(entries.map((e) => `${e.accountId}:${e.tweetId}`))
    },
  })
  const run = await after.purge([request('1', '111', ['10']), request('2', '222', ['20']), request('3', '333', ['30'])])
  assert.equal(run.batches, 1)
  assert.deepEqual(after.marks, ['completed:1', 'charged:2:tweet_hold_purge_incomplete', 'repending:3:tweet_hold_not_tombstoned'])
  assert.equal(after.events.filter((e) => e === 'purge').length, 1)
})

// The daily guard and the request states, against a local PostgreSQL only.
const localDatabaseUrl = process.env.ARCHIVE_LEASE_TEST_DATABASE_URL
test(
  'PostgreSQL: unserved is a separate state; the purge runs from its hour, once per UTC day',
  { skip: localDatabaseUrl ? false : 'ARCHIVE_LEASE_TEST_DATABASE_URL is not set' },
  async () => {
    const sql = postgres(localDatabaseUrl!, { max: 1, prepare: false, onnotice: () => undefined })
    const account = String(7_700_000_000 + Math.floor(Math.random() * 1_000_000))
    const day = new Date(Date.UTC(2090, 0, 1 + Math.floor(Math.random() * 3000), 2, 30))
    const days = [0, 1].map((n) => new Date(day.getTime() + n * 86_400_000).toISOString().slice(0, 10))
    const purges: string[] = []
    let holdAnswer: 'ok' | 'tables' | 'error' = 'ok'
    const fakeMover: TweetHoldMover = {
      preflight: async () => ({ unfinishedMutations: 0, failingMutations: 0, freeBytes: '1', ok: true }),
      precheck: async (entries) => phase(entries.map((e) => `${e.accountId}:${e.tweetId}`)),
      verify: async (entries) => phase(entries.map((e) => `${e.accountId}:${e.tweetId}`)),
      hold: async (entries) => {
        if (holdAnswer === 'error') throw new ArchiveClickHouseError('tweet_hold_unreachable')
        return { phase: phase(entries.map((e) => `${e.accountId}:${e.tweetId}`)), unheldTables: holdAnswer === 'tables' ? ['tweet_analytics_versions', 'liked_tweet_versions'] : [] }
      },
      unserve: async (entries) => phase(entries.map((e) => `${e.accountId}:${e.tweetId}`)),
      purge: async (entries) => {
        purges.push(entries.map((e) => e.tweetId).join(','))
        if (purges.length === 1) throw new ArchiveClickHouseError('tweet_hold_mutation_pending')
        return phase(entries.map((e) => `${e.accountId}:${e.tweetId}`))
      },
    }
    const sink = {
      tombstoneTweets: async () => ({ tombstoned: 1 }),
      tweetsWithoutOtherAuthors: async (_a: string, ids: string[]) => ids,
    }
    const schedule = { hourUtc: 3, batchRequests: 50, minUnservedMinutes: 15 }
    const state = async (id: string) =>
      ({ ...(await sql`SELECT purge_state, attempt_count, last_error_code, unserved_at IS NOT NULL AS unserved FROM private.archive_clickhouse_graph_purge WHERE id = ${id}::bigint`)[0] })
    try {
      const [row] = await sql`
        INSERT INTO private.archive_clickhouse_graph_purge (purge_scope, account_id, reason, tweet_ids, attempt_count)
        VALUES ('tweets', ${account}, 'delete_own_tweets', ARRAY['10','11']::text[], 3)
        RETURNING id::text AS id, purge_scope, account_id, reason, tweet_ids, attempt_count`
      const id = row.id as string
      await attemptClickHouseTweetUnserve(sql as never, sink as never, fakeMover, [row as never], noAttribution)
      // Waiting is not a failed attempt; the graph-purge backlog no longer counts it.
      assert.deepEqual(await state(id), { purge_state: 'unserved', attempt_count: 0, last_error_code: null, unserved: true })
      assert.equal(
        (await sql`SELECT count(*)::int AS n FROM private.archive_clickhouse_graph_purge WHERE id = ${id}::bigint AND purge_state IN ('pending', 'failed')`)[0].n,
        0,
      )

      // Before the hour: nothing.
      assert.equal(await runDailyTweetHoldPurge(sql as never, sink as never, fakeMover, schedule, day), 'not_due')
      // From the hour: the purge runs; a skip code keeps it waiting without an attempt.
      const at = (d: number, h: number) => new Date(day.getTime() + d * 86_400_000 + (h - 2.5) * 3_600_000)
      assert.equal(await runDailyTweetHoldPurge(sql as never, sink as never, fakeMover, schedule, at(0, 3)), 'tweet_hold_mutation_pending')
      assert.deepEqual(await state(id), { purge_state: 'unserved', attempt_count: 0, last_error_code: 'tweet_hold_mutation_pending', unserved: true })
      // Ten minutes later (the next cron) and in the evening: not again today.
      assert.equal(await runDailyTweetHoldPurge(sql as never, sink as never, fakeMover, schedule, at(0, 3.2)), 'already_ran_today')
      assert.equal(await runDailyTweetHoldPurge(sql as never, sink as never, fakeMover, schedule, at(0, 23)), 'already_ran_today')
      assert.equal(purges.length, 1)
      // The next day: it runs and completes the request.
      assert.equal(await runDailyTweetHoldPurge(sql as never, sink as never, fakeMover, schedule, at(1, 3)), 'completed')
      assert.equal((await state(id)).purge_state, 'completed')
      assert.equal(purges.length, 2)
      const runs = await sql`SELECT run_date::text AS d, requests, outcome FROM private.archive_tweet_hold_purge_run WHERE run_date = ANY(${days}::date[]) ORDER BY run_date`
      assert.deepEqual(runs.map((r) => [r.d, r.requests, r.outcome]), [
        [days[0], 1, 'tweet_hold_mutation_pending'],
        [days[1], 1, 'completed'],
      ])
      // The state constraint: 'unserved' only for tweets requests, with unserved_at.
      await assert.rejects(sql`UPDATE private.archive_clickhouse_graph_purge SET purge_state = 'unserved', unserved_at = NULL WHERE id = ${id}::bigint`)
      assert.equal((await sql`SELECT hold_state FROM private.archive_clickhouse_graph_purge WHERE id = ${id}::bigint`)[0].hold_state, 'held')

      // The hold failure rule with an injected clock: an incomplete hold keeps
      // the request pending (nothing tombstoned, no attempt counted, due again
      // at once); 10 minutes after first pick-up it is tombstoned and unserved
      // anyway, flagged hold_incomplete with the tables c_unheld last reported.
      const tombstones: string[] = []
      const countingSink = { ...sink, tombstoneTweets: async (plan: { requestId: string }) => { tombstones.push(plan.requestId); return { tombstoned: 1 } } }
      const [late] = await sql`
        INSERT INTO private.archive_clickhouse_graph_purge (purge_scope, account_id, reason, tweet_ids)
        VALUES ('tweets', ${account}, 'delete_own_tweets', ARRAY['12']::text[])
        RETURNING id::text AS id, purge_scope, account_id, reason, tweet_ids, attempt_count`
      const lateId = late.id as string
      const holdRow = async () => ({ ...(await sql`
        SELECT purge_state, attempt_count, last_error_code, hold_state, hold_unheld,
               hold_started_at = ${day.toISOString()}::timestamptz AS started_then,
               next_attempt_at <= now() AS due
        FROM private.archive_clickhouse_graph_purge WHERE id = ${lateId}::bigint`)[0] })
      const clockAt = (ms: number) => ({ now: () => new Date(day.getTime() + ms), sleep: async () => {} })
      holdAnswer = 'tables'
      await attemptClickHouseTweetUnserve(sql as never, countingSink as never, fakeMover, [late as never], noAttribution, clockAt(0))
      assert.deepEqual(await holdRow(), {
        purge_state: 'pending', attempt_count: 0, last_error_code: 'tweet_hold_copy_incomplete',
        hold_state: null, hold_unheld: 'tweet_analytics_versions,liked_tweet_versions', started_then: true, due: true,
      })
      holdAnswer = 'error'
      await attemptClickHouseTweetUnserve(sql as never, countingSink as never, fakeMover, [late as never], noAttribution, clockAt(9 * 60_000))
      assert.deepEqual(tombstones, [])
      assert.equal((await holdRow()).last_error_code, 'tweet_hold_unreachable')
      await attemptClickHouseTweetUnserve(sql as never, countingSink as never, fakeMover, [late as never], noAttribution, clockAt(10 * 60_000))
      assert.deepEqual(tombstones, [lateId])
      const flagged = await holdRow()
      assert.deepEqual([flagged.purge_state, flagged.hold_state, flagged.hold_unheld, flagged.attempt_count], ['unserved', 'incomplete', 'tweet_analytics_versions,liked_tweet_versions', 0])
      // Hold state belongs to tweets requests; an incomplete hold names its tables.
      await assert.rejects(sql`UPDATE private.archive_clickhouse_graph_purge SET hold_unheld = NULL WHERE id = ${lateId}::bigint`)
      await assert.rejects(sql`UPDATE private.archive_clickhouse_graph_purge SET hold_unheld = 'tweet content' WHERE id = ${lateId}::bigint`)
    } finally {
      await sql`DELETE FROM private.archive_clickhouse_graph_purge WHERE account_id = ${account}`
      await sql`DELETE FROM private.archive_tweet_hold_purge_run WHERE run_date = ANY(${days}::date[])`
      await sql.end()
    }
  },
)

// Opt-in: a scratch ClickHouse 26.6 with the control panel's
// ops/clickhouse-deleted-tweet-hold scratch-schema.sql, the
// ops/clickhouse-tweet-current capture views, then schema.sql, access.sql
// and views.sql exactly as written (DEPLOY.md "Deleted-tweet private hold").
//   TWEET_HOLD_TEST_URL=http://127.0.0.1:<port>
//   TWEET_HOLD_TEST_ADMIN_USER / _ADMIN_PASSWORD   (fixtures and checks)
//   TWEET_HOLD_TEST_MOVER_PASSWORD                 (ca_tweet_hold_mover)
//   ARCHIVE_LEASE_TEST_DATABASE_URL                (local Supabase with the
//                                                   unserved-state migration)
// Never point it at production.
const holdUrl = process.env.TWEET_HOLD_TEST_URL
test(
  'ClickHouse: hold, tombstone, unserve, then the daily purge as ca_tweet_hold_mover; nothing lost to merges',
  {
    skip: holdUrl && localDatabaseUrl ? false : 'TWEET_HOLD_TEST_URL and ARCHIVE_LEASE_TEST_DATABASE_URL are not set',
  },
  async () => {
    const adminUser = process.env.TWEET_HOLD_TEST_ADMIN_USER || 'default'
    const adminPassword = process.env.TWEET_HOLD_TEST_ADMIN_PASSWORD || ''
    const moverPassword = process.env.TWEET_HOLD_TEST_MOVER_PASSWORD!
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
    const q = (query: string) => admin(`${query} FORMAT TSV`)
    const sink = new ArchiveClickHouseSink(holdUrl!, 'community_archive', adminUser, adminPassword)
    const holdMover = (options: ConstructorParameters<typeof ArchiveTweetHoldMover>[3] = {}) =>
      new ArchiveTweetHoldMover(holdUrl!, 'ca_tweet_hold_mover', moverPassword, { pollMs: 200, ...options })
    const sql = postgres(localDatabaseUrl!, { max: 1, prepare: false, onnotice: () => undefined })
    const schedule = { hourUtc: 0, batchRequests: 50, minUnservedMinutes: 15 }
    // Fake future days (the guard is per UTC day), cleaned up at the end.
    const day0 = Date.UTC(2091, 0, 1 + Math.floor(Math.random() * 3000), 3, 0)
    const on = (n: number) => new Date(day0 + n * 86_400_000)
    const runDays = [0, 1, 2, 3, 4].map((n) => on(n).toISOString().slice(0, 10))

    const base = 6_600_000_000_000_000n + BigInt(Math.floor(Math.random() * 1_000_000)) * 100n
    const owner = String(base + 1n)
    const other = String(base + 2n)
    const [t1, t2, keep, foreign, likedOnly, absent, uploadedForeign] = [11n, 12n, 13n, 14n, 15n, 16n, 17n].map((n) => String(base + n))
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
    }
    const derived = async (tweetId: string, accountId: string, text: string) => {
      await admin(`INSERT INTO community_archive_serving.tweet_latest
        (tweet_id, account_id, is_tombstone, created_at, full_text, favorite_count, retweet_count, reply_to_tweet_id, reply_to_user_id, reply_to_username, quoted_tweet_id, retweeted_tweet_id, conversation_id, media, urls, mentioned_account_ids, source_observed_at)
        VALUES (${tweetId}, ${accountId}, 0, '2026-03-01 00:00:00', '${text}', 9, 2, NULL, NULL, NULL, NULL, NULL, NULL, [], [], [], '2026-04-02 00:00:00')`)
      await admin(`INSERT INTO community_archive.banger_rankings
        (tweet_id, quote_count, quoting_accounts, self_quotes_removed, account_id, created_at, full_text, favorite_count, retweet_count, username, display_name, avatar_media_url, active, refreshed_at)
        VALUES (${tweetId}, 5, 5, 0, ${accountId}, '2026-03-01 00:00:00', '${text}', 9, 2, 'u', 'U', '', 1, now64(3))`)
      await admin(`INSERT INTO community_archive.liked_tweet_versions
        (tweet_id, author_account_id, full_text, is_tombstone, source, event_id, observed_at)
        VALUES (${tweetId}, NULL, '', 1, 'archive', 'archive:like:${tweetId}', '2026-05-01 00:00:00'),
               (${tweetId}, ${accountId}, 'LIKED-${text}', 0, 'supabase_graph_backfill', 'backfill:${tweetId}', '2026-08-01 00:00:00')`)
      await admin(`INSERT INTO community_archive.enriched_tweets
        (tweet_id, account_id, username, account_display_name, created_at, full_text, retweet_count, favorite_count)
        VALUES ('${tweetId}', '${accountId}', 'u', 'd', '2026-03-01 00:00:00', 'ENRICHED-${text}', 1, 2)`)
    }
    for (const id of [t1, t2, keep]) {
      await seed(id, owner, `SECRET-${id}-v1`, '2026-03-02 00:00:00')
      await seed(id, owner, `SECRET-${id}-v2`, '2026-04-02 00:00:00')
      await derived(id, owner, `SECRET-${id}-v2`)
    }
    await seed(foreign, other, `OTHER-${foreign}`, '2026-03-02 00:00:00')
    await derived(foreign, other, `OTHER-${foreign}`)
    // A tweet known only through a liked copy attributed to the owner.
    await admin(`INSERT INTO community_archive.liked_tweet_versions
      (tweet_id, author_account_id, full_text, is_tombstone, source, event_id, observed_at)
      VALUES (${likedOnly}, ${owner}, 'LIKED-ONLY-${likedOnly}', 0, 'supabase_graph_backfill', 'backfill:${likedOnly}', '2026-08-01 00:00:00')`)
    // Settle the fixtures as production merges would have: one analytics row
    // per (account, tweet) and one liked row per tweet, so hold counts are exact.
    const mergeAll = async () => {
      for (const table of ['tweet_content_versions', 'tweet_engagement_observations', 'tweet_analytics_versions', 'liked_tweet_versions']) {
        await admin(`OPTIMIZE TABLE community_archive.${table} FINAL`)
      }
    }
    await mergeAll()
    const holdCounts = (where: string) => q(`SELECT source_table, uniqExact(tweet_id), count() FROM community_archive_private.deleted_tweet_hold
      WHERE ${where} GROUP BY source_table ORDER BY source_table`)

    // Checksum of every table the hold touches for these ids (as merged).
    const fingerprint = (ids: string[]) => q(`SELECT
      (SELECT sum(cityHash64(*)) FROM community_archive.tweet_content_versions FINAL WHERE tweet_id IN (${ids})),
      (SELECT sum(cityHash64(*)) FROM community_archive.tweet_engagement_observations FINAL WHERE tweet_id IN (${ids})),
      (SELECT sum(cityHash64(*)) FROM community_archive.tweet_analytics_versions FINAL WHERE tweet_id IN (${ids})),
      (SELECT sum(cityHash64(*)) FROM community_archive.liked_tweet_versions FINAL WHERE tweet_id IN (${ids})),
      (SELECT sum(cityHash64(*)) FROM community_archive.enriched_tweets WHERE toUInt64(tweet_id) IN (${ids})),
      (SELECT sum(cityHash64(*)) FROM community_archive_serving.tweet_latest FINAL WHERE tweet_id IN (${ids})),
      (SELECT sum(cityHash64(*)) FROM community_archive.banger_rankings FINAL WHERE tweet_id IN (${ids})),
      (SELECT count() FROM community_archive_private.deleted_tweet_hold WHERE tweet_id IN (${ids}))`)
    const untouched = { foreign: await fingerprint([foreign]), keep: await fingerprint([keep]) }

    const insertRequest = async (tweetIds: string[], account = owner) => {
      const [row] = await sql`
        INSERT INTO private.archive_clickhouse_graph_purge (purge_scope, account_id, archive_upload_id, reason, tweet_ids)
        VALUES ('tweets', ${account}, NULL, 'delete_own_tweets', ${tweetIds}::text[])
        RETURNING id::text AS id, purge_scope, account_id, reason, tweet_ids, attempt_count`
      return row as unknown as ArchiveTweetPurgeRequest & { attempt_count: number }
    }
    const state = async (id: string | number) =>
      ({ ...(await sql`SELECT purge_state, attempt_count, last_error_code FROM private.archive_clickhouse_graph_purge WHERE id = ${String(id)}::bigint`)[0] })
    const holdStateOf = async (id: string | number) =>
      (await sql`SELECT hold_state FROM private.archive_clickhouse_graph_purge WHERE id = ${String(id)}::bigint`)[0].hold_state
    const ids = `(${[t1, t2].join(',')})`
    // The tweet_latest refresher's effect (production: within 10 minutes).
    const refresher = () => admin(`INSERT INTO community_archive_serving.tweet_latest
      (tweet_id, account_id, is_tombstone, created_at, full_text, favorite_count, retweet_count, reply_to_tweet_id, reply_to_user_id, reply_to_username, quoted_tweet_id, retweeted_tweet_id, conversation_id, media, urls, mentioned_account_ids, source_observed_at)
      SELECT tweet_id, any(account_id), 1, any(created_at), '', 0, 0, NULL, NULL, NULL, NULL, NULL, NULL, [], [], [], max(observed_at)
      FROM community_archive.tweet_content_versions WHERE tweet_id IN ${ids} GROUP BY tweet_id`)
    const servedNow = () => q(`SELECT
      (SELECT countIf(t = 0) FROM (SELECT argMax(is_tombstone, tuple(observed_at, source, event_id)) AS t FROM community_archive.tweet_content_versions WHERE tweet_id IN ${ids} GROUP BY tweet_id)),
      (SELECT countIf(t.1 = 0 OR t.2 != '') FROM (SELECT argMax(tuple(is_tombstone, full_text), tuple(observed_at, source, event_id)) AS t FROM community_archive.liked_tweet_versions WHERE tweet_id IN ${ids} GROUP BY tweet_id)),
      (SELECT count() FROM community_archive.banger_rankings FINAL WHERE tweet_id IN ${ids} AND active = 1),
      (SELECT countIf(tupleElement(b, 'full_text') != '') FROM (SELECT max(body) AS b FROM community_archive_serving.tweet_current WHERE tweet_id IN ${ids} GROUP BY tweet_id))`)

    try {
      // 1. Hold, tombstone, unserve: the member names t1, t2 and another
      //    author's tweet. The hold runs while the tweets are still live.
      const purge = await insertRequest([t1, t2, foreign])
      const liveAtHold: string[] = []
      const watching = holdMover({
        beforeStep: async (step: TweetHoldStep) => {
          if (step.name !== 'c_unheld') return
          liveAtHold.push(await q(`SELECT
            (SELECT countIf(t = 0) FROM (SELECT argMax(is_tombstone, tuple(observed_at, source, event_id)) AS t FROM community_archive.tweet_analytics_versions WHERE tweet_id IN ${ids} GROUP BY tweet_id)),
            (SELECT countIf(t = 0) FROM (SELECT argMax(is_tombstone, tuple(observed_at, source, event_id)) AS t FROM community_archive.liked_tweet_versions WHERE tweet_id IN ${ids} GROUP BY tweet_id))`))
        },
      })
      await attemptClickHouseTweetUnserve(sql as never, sink, watching, [purge], noAttribution)
      assert.deepEqual(liveAtHold, ['2\t2'], 'the hold ran before any tombstone')
      assert.deepEqual(await state(purge.id), { purge_state: 'unserved', attempt_count: 0, last_error_code: null })
      assert.equal(await holdStateOf(purge.id), 'held')
      assert.equal(await servedNow(), '0\t0\t0\t0')
      // Every content-bearing row is held already; nothing is deleted yet.
      const heldAtUnserve = 'enriched_tweets\t2\t2\nliked_tweet_versions\t2\t2\ntweet_analytics_versions\t2\t2\ntweet_content_versions\t2\t4\ntweet_engagement_observations\t2\t4'
      assert.equal(await holdCounts(`tweet_id IN ${ids}`), heldAtUnserve)
      assert.equal(await q(`SELECT count() FROM community_archive.tweet_content_versions WHERE tweet_id IN ${ids} AND is_tombstone = 0`), '4')
      // Rerunning the hold phase (twice) holds nothing twice.
      for (let i = 0; i < 2; i += 1) {
        assert.deepEqual((await holdMover().hold([entry(owner, t1, String(purge.id)), entry(owner, t2, String(purge.id))])).unheldTables, [])
      }
      assert.equal(await holdCounts(`tweet_id IN ${ids}`), heldAtUnserve)
      // Merges replace the live analytics and liked rows with their
      // tombstones; the hold keeps them.
      await mergeAll()
      assert.equal(await q(`SELECT count() FROM community_archive.tweet_analytics_versions WHERE tweet_id IN ${ids} AND is_tombstone = 0`), '0')
      assert.equal(await q(`SELECT count() FROM community_archive.liked_tweet_versions WHERE tweet_id IN ${ids} AND full_text != ''`), '0')
      await refresher()

      // 2. Too early (unserved under 15 minutes ago): nothing waiting.
      assert.equal(await runDailyTweetHoldPurge(sql as never, sink, holdMover(), schedule, new Date()), 'nothing_waiting')

      // 3. Preflight refuses while a mutation is unfinished: today's purge is
      //    skipped, the request keeps waiting, no attempt is counted.
      await admin('SYSTEM STOP MERGES community_archive.enriched_tweets')
      await admin("ALTER TABLE community_archive.enriched_tweets DELETE WHERE tweet_id = 'none' SETTINGS mutations_sync = 0")
      try {
        assert.equal(await runDailyTweetHoldPurge(sql as never, sink, holdMover(), schedule, on(0)), 'tweet_hold_mutation_pending')
      } finally {
        await admin("KILL MUTATION WHERE database = 'community_archive' AND table = 'enriched_tweets' AND NOT is_done SYNC")
        await admin('SYSTEM START MERGES community_archive.enriched_tweets')
      }
      assert.deepEqual(await state(purge.id), { purge_state: 'unserved', attempt_count: 0, last_error_code: 'tweet_hold_mutation_pending' })
      // The same day again: nothing runs.
      assert.equal(await runDailyTweetHoldPurge(sql as never, sink, holdMover(), schedule, on(0)), 'already_ran_today')
      for (let i = 0; i < 150 && (await holdMover().preflight()).unfinishedMutations > 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
      assert.equal((await holdMover().preflight()).unfinishedMutations, 0)

      // 4. A real failed check: an engagement observation arrives between the
      //    copy and c_unheld. The request keeps waiting, one attempt counted,
      //    nothing deleted.
      let arrived = false
      const racing = holdMover({
        beforeStep: async (step: TweetHoldStep) => {
          if (step.name !== 'c_unheld' || arrived) return
          arrived = true
          await admin(`INSERT INTO community_archive.tweet_engagement_observations
            (tweet_id, favorite_count, retweet_count, source, event_id, observed_at)
            VALUES (${t2}, 11, 3, 'autorefresh', 'late-engagement', '2026-05-01 00:00:00')`)
        },
      })
      assert.equal(await runDailyTweetHoldPurge(sql as never, sink, racing, schedule, on(1)), 'tweet_hold_copy_incomplete')
      assert.deepEqual(await state(purge.id), { purge_state: 'unserved', attempt_count: 1, last_error_code: 'tweet_hold_copy_incomplete' })
      assert.equal(await q(`SELECT count() FROM community_archive.tweet_content_versions WHERE tweet_id IN ${ids} AND is_tombstone = 0`), '4')

      // 5. The next day's purge, with a delete that times out on the client
      //    while the server keeps running it: the mover polls p_preflight and
      //    re-sends nothing until the mutation is done, then reruns the purge.
      const sent: string[] = []
      let dropped = false
      const timeoutFetch = (async (input: URL | string, init?: RequestInit) => {
        const step = CONTRACT.steps.find((s) => s.sql === String(init?.body))?.name ?? '?'
        sent.push(step)
        if (step === 'd_delete_content' && !dropped) {
          dropped = true
          await admin('SYSTEM STOP MERGES community_archive.tweet_content_versions')
          void fetch(input, { ...init, signal: undefined }).then((r) => r.text()).catch(() => undefined)
          // Wait until the server has registered the mutation, then drop it.
          for (let i = 0; i < 50; i += 1) {
            if ((await q("SELECT count() FROM system.mutations WHERE table = 'tweet_content_versions' AND NOT is_done")) !== '0') break
            await new Promise((resolve) => setTimeout(resolve, 100))
          }
          const error = new Error('timeout')
          error.name = 'TimeoutError'
          throw error
        }
        return fetch(input, init)
      }) as typeof fetch
      let polls = 0
      const resuming = holdMover({
        fetchImpl: timeoutFetch,
        sleep: async (ms) => {
          polls += 1
          if (polls === 2) await admin('SYSTEM START MERGES community_archive.tweet_content_versions')
          await new Promise((resolve) => setTimeout(resolve, Math.min(ms, 200)))
        },
      })
      try {
        assert.equal(await runDailyTweetHoldPurge(sql as never, sink, resuming, schedule, on(2)), 'completed')
      } finally {
        await admin('SYSTEM START MERGES community_archive.tweet_content_versions')
      }
      assert.ok(polls >= 2)
      const firstDelete = sent.indexOf('d_delete_content')
      const secondDelete = sent.indexOf('d_delete_content', firstDelete + 1)
      assert.ok(secondDelete > firstDelete)
      assert.deepEqual(sent.slice(firstDelete + 1, firstDelete + 1 + polls).every((s) => s === 'p_preflight'), true)
      assert.equal(sent[firstDelete + 1 + polls + 1], 'p_preflight', 'the rerun starts with p_preflight')
      assert.deepEqual(await state(purge.id), { purge_state: 'completed', attempt_count: 2, last_error_code: null })

      // Everything is in the hold, exactly once, despite the forced merge
      // before the purge: every table as held at unserve, plus the late
      // engagement observation.
      assert.equal(await holdCounts(`tweet_id IN ${ids}`),
        'enriched_tweets\t2\t2\nliked_tweet_versions\t2\t2\ntweet_analytics_versions\t2\t2\ntweet_content_versions\t2\t4\ntweet_engagement_observations\t2\t5')
      // No non-tombstone version is left in serving, and the tombstone is latest.
      for (const table of ['tweet_content_versions', 'tweet_analytics_versions']) {
        assert.equal(await q(`SELECT count() FROM community_archive.${table} WHERE tweet_id IN ${ids} AND is_tombstone = 0`), '0', table)
        assert.equal(await q(`SELECT arrayStringConcat(groupArray(toString(t)), ',') FROM (
          SELECT argMax(is_tombstone, tuple(observed_at, source, event_id)) AS t FROM community_archive.${table}
          WHERE tweet_id IN ${ids} GROUP BY tweet_id)`), '1,1', table)
      }
      assert.equal(await q(`SELECT count() FROM community_archive.tweet_engagement_observations WHERE tweet_id IN ${ids} AND source != 'member_tweet_deletion'`), '0')
      assert.equal(await q(`SELECT count() FROM community_archive.liked_tweet_versions WHERE tweet_id IN ${ids} AND (is_tombstone = 0 OR full_text != '')`), '0')
      assert.equal(await q(`SELECT count() FROM community_archive.enriched_tweets WHERE toUInt64(tweet_id) IN ${ids}`), '0')
      assert.equal(await q(`SELECT count() FROM community_archive.banger_rankings WHERE tweet_id IN ${ids} AND (active = 1 OR full_text != '')`), '0')
      assert.equal(await q(`SELECT count() FROM community_archive_serving.tweet_latest FINAL WHERE tweet_id IN ${ids} AND is_tombstone = 0`), '0')
      assert.equal(await q(`SELECT countIf(tupleElement(h, 'is_tombstone') = 1 AND tupleElement(b, 'full_text') = '') FROM (
        SELECT max(head) AS h, max(body) AS b FROM community_archive_serving.tweet_current WHERE tweet_id IN ${ids} GROUP BY tweet_id)`), '2')
      // The owner's other tweet and the other author's tweet are untouched.
      assert.equal(await fingerprint([foreign]), untouched.foreign)
      assert.equal(await fingerprint([keep]), untouched.keep)

      // 6. A rerun is a no-op: a new request for the same tweets unserves
      //    (nothing left to blank), the next purge holds nothing new.
      const holdBefore = await q(`SELECT count() FROM community_archive_private.deleted_tweet_hold WHERE tweet_id IN ${ids}`)
      const rowsBefore = await q(`SELECT (SELECT count() FROM community_archive.tweet_content_versions WHERE tweet_id IN ${ids}), (SELECT count() FROM community_archive.liked_tweet_versions WHERE tweet_id IN ${ids}), (SELECT count() FROM community_archive.banger_rankings WHERE tweet_id IN ${ids})`)
      const again = await insertRequest([t1, t2])
      await attemptClickHouseTweetUnserve(sql as never, sink, holdMover(), [again], noAttribution)
      assert.equal((await state(again.id)).purge_state, 'unserved')
      await sql`UPDATE private.archive_clickhouse_graph_purge SET unserved_at = now() - interval '1 hour' WHERE id = ${again.id}::bigint`
      assert.equal(await runDailyTweetHoldPurge(sql as never, sink, holdMover(), schedule, on(3)), 'completed')
      assert.equal((await state(again.id)).purge_state, 'completed')
      assert.equal(await q(`SELECT count() FROM community_archive_private.deleted_tweet_hold WHERE tweet_id IN ${ids}`), holdBefore)
      assert.equal(await q(`SELECT (SELECT count() FROM community_archive.tweet_content_versions WHERE tweet_id IN ${ids}), (SELECT count() FROM community_archive.liked_tweet_versions WHERE tweet_id IN ${ids}), (SELECT count() FROM community_archive.banger_rankings WHERE tweet_id IN ${ids})`), rowsBefore)

      // 7. Not owned: a request naming only another author's tweet completes
      //    at once, without action; the mover, given that pair directly
      //    (skipping the processor's own check), reports not_owned and
      //    changes nothing either.
      const notOwned = await insertRequest([foreign])
      await attemptClickHouseTweetUnserve(sql as never, sink, holdMover(), [notOwned], noAttribution)
      assert.deepEqual(await state(notOwned.id), { purge_state: 'completed', attempt_count: 1, last_error_code: null })
      const direct = await holdMover().unserve([entry(owner, foreign, String(notOwned.id))])
      assert.deepEqual([...direct.notOwned], [`${owner}:${foreign}`])
      assert.equal(await fingerprint([foreign]), untouched.foreign)

      // 8. Absent: an ID ClickHouse has never seen completes without action.
      const absentRequest = await insertRequest([absent])
      await attemptClickHouseTweetUnserve(sql as never, sink, holdMover(), [absentRequest], noAttribution)
      assert.deepEqual(await state(absentRequest.id), { purge_state: 'completed', attempt_count: 1, last_error_code: null })
      assert.deepEqual([...(await holdMover().unserve([entry(owner, absent, String(absentRequest.id))])).absent], [`${owner}:${absent}`])

      // 9. Liked-only: the owner's tweet is known only through a liked copy
      //    naming the owner as its only author. Owned: held, unserved, and
      //    still owned (through the held row) after a merge replaced the
      //    liked row with its tombstone; then deleted by the purge.
      const likedStatus = await holdMover().unserve([entry(owner, likedOnly, '0')])
      assert.deepEqual([...likedStatus.owned], [`${owner}:${likedOnly}`])
      const liked = await insertRequest([likedOnly])
      await attemptClickHouseTweetUnserve(sql as never, sink, holdMover(), [liked], noAttribution)
      assert.equal((await state(liked.id)).purge_state, 'unserved')
      assert.equal(await holdStateOf(liked.id), 'held')
      assert.equal(await q(`SELECT tupleElement(argMax(tuple(is_tombstone, full_text), tuple(observed_at, source, event_id)), 1) FROM community_archive.liked_tweet_versions WHERE tweet_id = ${likedOnly}`), '1')
      await mergeAll()
      assert.equal(await q(`SELECT count() FROM community_archive.liked_tweet_versions WHERE tweet_id = ${likedOnly} AND full_text != ''`), '0')
      assert.deepEqual([...(await holdMover().unserve([entry(owner, likedOnly, '0')])).owned], [`${owner}:${likedOnly}`])
      await sql`UPDATE private.archive_clickhouse_graph_purge SET unserved_at = now() - interval '1 hour' WHERE id = ${liked.id}::bigint`
      assert.equal(await runDailyTweetHoldPurge(sql as never, sink, holdMover(), schedule, on(4)), 'completed')
      assert.equal((await state(liked.id)).purge_state, 'completed')
      assert.equal(await q(`SELECT count() FROM community_archive.liked_tweet_versions WHERE tweet_id = ${likedOnly} AND (is_tombstone = 0 OR full_text != '')`), '0')
      assert.equal(await holdCounts(`tweet_id = ${likedOnly}`), 'liked_tweet_versions\t1\t1')

      // 10. Another member's tweet in the requester's upload: the other
      //     account's version came first, the requester's upload wrote the
      //     newest one. A deletion request for it by the requester completes
      //     without tombstoning, unattributing or holding anything, with the
      //     hold on and off, so the other member's tweet keeps being served.
      await seed(uploadedForeign, other, `THEIRS-${uploadedForeign}`, '2026-03-02 00:00:00')
      await seed(uploadedForeign, owner, `THEIRS-${uploadedForeign}`, '2026-05-02 00:00:00')
      const foreignState = () => q(`SELECT
        (SELECT countIf(is_tombstone = 1) FROM community_archive.tweet_content_versions WHERE tweet_id = ${uploadedForeign}),
        (SELECT countIf(is_tombstone = 1) FROM community_archive.tweet_analytics_versions WHERE tweet_id = ${uploadedForeign}),
        (SELECT count() FROM community_archive_private.deleted_tweet_hold WHERE tweet_id = ${uploadedForeign}),
        (SELECT argMax(is_tombstone, tuple(observed_at, source, event_id)) FROM community_archive.tweet_content_versions WHERE tweet_id = ${uploadedForeign})`)
      assert.equal(await foreignState(), '0\t0\t0\t0')
      const uploaded = await insertRequest([uploadedForeign])
      await attemptClickHouseTweetUnserve(sql as never, sink, holdMover(), [uploaded], noAttribution)
      assert.deepEqual(await state(uploaded.id), { purge_state: 'completed', attempt_count: 1, last_error_code: null })
      assert.equal(await foreignState(), '0\t0\t0\t0')
      const uploadedOff = await attemptArchiveTweetPurge({
        request: { id: '98', purge_scope: 'tweets', account_id: owner, reason: 'delete_own_tweets', tweet_ids: [uploadedForeign] },
        sink,
        purgeScraperAttribution: async () => assert.fail('must not unattribute another member\'s tweet'),
        markCompleted: async () => {},
        markPending: async (code) => assert.fail(code),
      })
      assert.deepEqual(uploadedOff, { status: 'completed', tombstoned: 0, notOwned: 1 })
      assert.equal(await foreignState(), '0\t0\t0\t0')

      // 11. Flag off: the unchanged handler tombstones and completes, and the
      //     content stays in the version tables as before this feature.
      let completed = false
      const result = await attemptArchiveTweetPurge({
        request: { id: '99', purge_scope: 'tweets', account_id: owner, reason: 'delete_own_tweets', tweet_ids: [keep] },
        sink,
        markCompleted: async () => { completed = true },
        markPending: async (code) => assert.fail(code),
      })
      assert.deepEqual({ status: result.status, tombstoned: (result as { tombstoned: number }).tombstoned }, { status: 'completed', tombstoned: 1 })
      assert.equal(completed, true)
      assert.equal(await q(`SELECT count() FROM community_archive.tweet_content_versions WHERE tweet_id = ${keep} AND is_tombstone = 0`), '2')
      assert.equal(await q(`SELECT count() FROM community_archive_private.deleted_tweet_hold WHERE tweet_id = ${keep}`), '0')
    } finally {
      await sql`DELETE FROM private.archive_clickhouse_graph_purge WHERE account_id = ${owner}`
      await sql`DELETE FROM private.archive_tweet_hold_purge_run WHERE run_date = ANY(${runDays}::date[])`
      await sql.end()
    }
  },
)
