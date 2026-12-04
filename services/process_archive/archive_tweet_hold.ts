// Private 90-day hold for member-deleted tweets (operator decision
// 2026-12-04). The contract, the SQL and the grants live in the control
// panel, ops/clickhouse-deleted-tweet-hold (README "Processor contract",
// move.sql, access.sql); deleted_tweet_hold_move.sql next to this file is a
// verbatim copy of that move.sql, and a test pins it. Two phases, both run as
// ca_tweet_hold_mover:
//
//   unserve, per 'tweets' purge request right after tombstoneTweets: inserts
//   only, seconds. The request then waits in purge_state 'unserved': nothing
//   is served any more, which is what the member asked for.
//   purge, at most once a day over every waiting request: copies every
//   content-bearing row into community_archive_private.deleted_tweet_hold
//   (TTL 90 days), deletes the originals with ALTER ... DELETE, and only then
//   completes the requests.
import fs from 'node:fs'
import path from 'node:path'
import {
  ArchiveClickHouseError,
  type ArchiveClickHouseSink,
  type ArchiveTweetPurgeRequest,
  type ScraperAttributionPurgeTarget,
  planArchiveTweetPurge,
} from './archive_clickhouse'

export const TWEET_HOLD_FLAG = 'ARCHIVE_TWEET_HOLD_ENABLED'
export const TWEET_HOLD_MOVE_SQL_PATH = path.join(__dirname, 'deleted_tweet_hold_move.sql')

/**
 * What a move.sql step is, from its name's prefix (the contract's
 * convention). Which phase it belongs to also follows from the prefix:
 * unserve runs the a_, u_ and s_ steps in file order; purge runs p_ first,
 * then the a_, b_, c_, d_, r_ and e_ steps in file order, with p_ again
 * before every d_. An unknown prefix refuses the whole contract, so a revised
 * move.sql cannot run until this code knows what its new step means.
 */
export type TweetHoldStepKind =
  | 'ownership' // a_ownership: owned / not_owned / absent per pair
  | 'report' // other a_: pairs to leave out (their requests stay pending)
  | 'write' // u_, b_, r_: inserts
  | 'mutation' // d_: ALTER TABLE ... DELETE, behind p_ and never re-sent
  | 'check' // s_, c_, e_: every count must be 0
  | 'preflight' // p_: system.mutations and free disk

const STEP_KINDS: Record<string, TweetHoldStepKind> = {
  a: 'report',
  u: 'write',
  s: 'check',
  p: 'preflight',
  b: 'write',
  c: 'check',
  d: 'mutation',
  r: 'write',
  e: 'check',
}
const UNSERVE_PREFIXES = new Set(['a', 'u', 's'])
const PURGE_PREFIXES = new Set(['a', 'b', 'c', 'd', 'r', 'e'])
const OWNERSHIP_STEP = 'a_ownership'
const BATCH_PARAM = '{batch:Array(Tuple(UInt64, UInt64, String, String))}'

/** README "Processor contract" error codes, by check prefix. */
const CHECK_ERROR: Record<string, string> = {
  s: 'tweet_hold_still_served',
  c: 'tweet_hold_copy_incomplete',
  e: 'tweet_hold_incomplete',
}

/**
 * Purge outcomes that are about the server, not the requests: the purge is
 * skipped for today and the requests wait for tomorrow's without counting an
 * attempt. A failing mutation needs the operator (KILL MUTATION); it shows up
 * as an unserved request growing older than a day.
 */
export const TWEET_HOLD_SKIP_CODES = new Set([
  'tweet_hold_mutation_pending',
  'tweet_hold_low_disk',
  'tweet_hold_mutation_failing',
])

export interface TweetHoldStep {
  name: string
  kind: TweetHoldStepKind
  sql: string
  /** check steps: one row per top-level UNION ALL branch. */
  expectedRows: number
}

export interface TweetHoldContract {
  steps: TweetHoldStep[]
  unserve: TweetHoldStep[]
  /** Without the preflight step, which the mover runs itself. */
  purge: TweetHoldStep[]
  preflight: TweetHoldStep
}

/** Seconds for a read or insert step; d_ mutations get the contract's 1800. */
const READ_STEP_SECONDS = 600
const MUTATION_STEP_SECONDS = 1800
/** Client timeout for a d_ step: the server's limit plus 100 s (contract: 1,900 s). */
const MUTATION_CLIENT_SECONDS = 1900
/** Bound on one daily purge (all steps, polls and restarts). */
export const TWEET_HOLD_DEFAULT_BUDGET_SECONDS = 1800
/** Bound on one request's unserve phase (inserts only, normally seconds). */
const UNSERVE_BUDGET_SECONDS = 300
/** README: poll p_preflight every 30 s after a timed-out mutation. */
const PREFLIGHT_POLL_MS = 30_000
/** Whole-purge reruns after a timed-out mutation, within the budget. */
const MAX_PURGE_RESTARTS = 2

const UINT64_PATTERN = /^(0|[1-9][0-9]{0,19})$/
const MAX_UINT64 = 18446744073709551615n

// ClickHouse exception codes that mean the hold is not set up or not granted.
const TWEET_HOLD_SETUP_ERRORS: Record<string, string> = {
  '81': 'tweet_hold_database_missing',
  '60': 'tweet_hold_table_missing',
  '497': 'tweet_hold_access_denied',
  '516': 'tweet_hold_authentication_failed',
  '192': 'tweet_hold_authentication_failed',
}

/** One (account, tweet) pair of a purge request. */
export interface TweetHoldEntry {
  accountId: string
  tweetId: string
  requestId: string
  reason: 'delete_own_tweets' | 'operator_backfill'
}

export const tweetHoldPairKey = (accountId: string, tweetId: string) =>
  `${accountId}:${tweetId}`

const mismatch = () => new ArchiveClickHouseError('tweet_hold_contract_mismatch')

const withoutComments = (sql: string) =>
  sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n')

/**
 * Split move.sql into its "-- step:" statements and derive both phases from
 * the step names, then check the shape the processor relies on. Nothing about
 * individual steps is hard-coded here except a_ownership, which the README
 * names as the ownership report.
 */
export function parseTweetHoldMoveSql(text: string): TweetHoldContract {
  const raw: Array<{ name: string; lines: string[] }> = []
  for (const line of text.split('\n')) {
    const marker = line.match(/^-- step: ([a-z][a-z0-9_]*)\s*$/)
    if (marker) raw.push({ name: marker[1], lines: [] })
    else raw.at(-1)?.lines.push(line)
  }
  const steps: TweetHoldStep[] = raw.map(({ name, lines }) => {
    const prefix = name.split('_')[0]
    let kind = STEP_KINDS[prefix]
    if (name === OWNERSHIP_STEP) kind = 'ownership'
    const sql = lines.join('\n').trim()
    const code = withoutComments(sql)
    const alterDelete = /\bALTER\s+TABLE\b[\s\S]*\bDELETE\b/i.test(code)
    if (
      !kind ||
      !sql ||
      (kind !== 'preflight' && !sql.includes(BATCH_PARAM)) ||
      alterDelete !== (kind === 'mutation')
    ) {
      throw mismatch()
    }
    return {
      name,
      kind,
      sql,
      expectedRows: (code.match(/^UNION ALL\s*$/gm) ?? []).length + 1,
    }
  })
  const prefixOf = (step: TweetHoldStep) => step.name.split('_')[0]
  const unserve = steps.filter((step) => UNSERVE_PREFIXES.has(prefixOf(step)))
  const purge = steps.filter((step) => PURGE_PREFIXES.has(prefixOf(step)))
  const preflights = steps.filter((step) => step.kind === 'preflight')
  const firstMutation = purge.findIndex((step) => step.kind === 'mutation')
  const reportsFirst = (phase: TweetHoldStep[]) => {
    const firstOther = phase.findIndex((step) => step.kind !== 'ownership' && step.kind !== 'report')
    return phase.every(
      (step, index) => (step.kind !== 'ownership' && step.kind !== 'report') || index < firstOther,
    )
  }
  if (
    new Set(steps.map((step) => step.name)).size !== steps.length ||
    preflights.length !== 1 ||
    unserve[0]?.kind !== 'ownership' ||
    purge[0]?.kind !== 'ownership' ||
    !reportsFirst(unserve) ||
    !reportsFirst(purge) ||
    unserve.at(-1)?.kind !== 'check' ||
    unserve.some((step) => step.kind === 'mutation') ||
    purge.at(-1)?.kind !== 'check' ||
    firstMutation === -1 ||
    !purge.slice(0, firstMutation).some((step) => step.kind === 'check')
  ) {
    throw mismatch()
  }
  return { steps, unserve, purge, preflight: preflights[0] }
}

function validUInt64(value: string): boolean {
  return UINT64_PATTERN.test(value) && BigInt(value) <= MAX_UINT64
}

/**
 * param_batch for ClickHouse's HTTP interface:
 * [(account_id,tweet_id,'request_id','reason'),...]. IDs stay strings end to
 * end (tweet IDs exceed 2^53); every value is validated, so nothing needs
 * quoting beyond the two string literals.
 */
export function encodeTweetHoldBatch(entries: TweetHoldEntry[]): string {
  const tuples = entries.map((entry) => {
    if (
      !validUInt64(entry.accountId) ||
      !validUInt64(entry.tweetId) ||
      !validUInt64(entry.requestId) ||
      (entry.reason !== 'delete_own_tweets' && entry.reason !== 'operator_backfill')
    ) {
      throw new ArchiveClickHouseError('invalid_tweet_hold_batch')
    }
    return `(${entry.accountId},${entry.tweetId},'${entry.requestId}','${entry.reason}')`
  })
  return `[${tuples.join(',')}]`
}

/** What one phase decided per pair (keys from tweetHoldPairKey). */
export interface TweetHoldPhaseResult {
  owned: Set<string>
  /** Another author is seen, or another account in the batch names it. */
  notOwned: Set<string>
  /** Nothing in ClickHouse to hold. */
  absent: Set<string>
  /** Owned, but the latest version is live: the request goes back to tombstoneTweets. */
  notTombstoned: Set<string>
}

export interface TweetHoldPreflight {
  unfinishedMutations: number
  failingMutations: number
  freeBytes: string
  ok: boolean
}

export interface TweetHoldMover {
  unserve(entries: TweetHoldEntry[]): Promise<TweetHoldPhaseResult>
  purge(entries: TweetHoldEntry[]): Promise<TweetHoldPhaseResult>
}

export interface ArchiveTweetHoldMoverOptions {
  fetchImpl?: typeof fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** Bound on one whole purge; steps and polls past it are not started. */
  budgetMs?: number
  pollMs?: number
  moveSql?: string
  /** Test hook: called before each step runs. */
  beforeStep?: (step: TweetHoldStep) => void | Promise<void>
}

const emptyResult = (): TweetHoldPhaseResult => ({
  owned: new Set(),
  notOwned: new Set(),
  absent: new Set(),
  notTombstoned: new Set(),
})

class MutationInterrupted extends Error {}

/**
 * Runs move.sql as ca_tweet_hold_mover, one HTTP request per statement, the
 * same param_batch for every statement of a phase. Every step is safe to
 * repeat after a crash, so a later attempt simply reruns the phase. Holds no
 * PostgreSQL transaction, lock or lease.
 */
export class ArchiveTweetHoldMover implements TweetHoldMover {
  readonly contract: TweetHoldContract
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly budgetMs: number
  private readonly pollMs: number
  private readonly beforeStep?: (step: TweetHoldStep) => void | Promise<void>

  constructor(
    private readonly url: string,
    private readonly user: string,
    private readonly password: string,
    options: ArchiveTweetHoldMoverOptions = {},
  ) {
    this.contract = parseTweetHoldMoveSql(
      options.moveSql ?? fs.readFileSync(TWEET_HOLD_MOVE_SQL_PATH, 'utf8'),
    )
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? (() => Date.now())
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.budgetMs = Math.max(1_000, options.budgetMs ?? TWEET_HOLD_DEFAULT_BUDGET_SECONDS * 1_000)
    this.pollMs = options.pollMs ?? PREFLIGHT_POLL_MS
    this.beforeStep = options.beforeStep
  }

  /** Unserve: ownership, live-version report, the u_ inserts, then s_. */
  async unserve(entries: TweetHoldEntry[]): Promise<TweetHoldPhaseResult> {
    if (entries.length === 0) return emptyResult()
    const deadline = this.now() + Math.min(this.budgetMs, UNSERVE_BUDGET_SECONDS * 1_000)
    const { result, param } = await this.reports(this.contract.unserve, entries, deadline)
    if (!param) return result
    for (const step of this.contract.unserve) {
      if (step.kind === 'ownership' || step.kind === 'report') continue
      await this.runChecked(step, param, deadline)
    }
    return result
  }

  /**
   * Purge: p_ must pass first (no unfinished mutation, enough disk). p_ again
   * before every d_ step; a d_ step is issued only when nothing is unfinished
   * (polled every 30 s within the budget). A timed-out or dropped d_ step is
   * never re-sent: the mutation keeps running on the server, so poll p_
   * until it is done, then rerun the purge from the start.
   */
  async purge(entries: TweetHoldEntry[]): Promise<TweetHoldPhaseResult> {
    if (entries.length === 0) return emptyResult()
    const deadline = this.now() + this.budgetMs
    for (let attempt = 0; attempt <= MAX_PURGE_RESTARTS; attempt += 1) {
      const preflight = await this.preflight(deadline)
      if (preflight.failingMutations > 0) throw new ArchiveClickHouseError('tweet_hold_mutation_failing')
      if (preflight.unfinishedMutations > 0) throw new ArchiveClickHouseError('tweet_hold_mutation_pending')
      if (!preflight.ok) throw new ArchiveClickHouseError('tweet_hold_low_disk')

      const { result, param } = await this.reports(this.contract.purge, entries, deadline)
      if (!param) return result
      try {
        for (const step of this.contract.purge) {
          if (step.kind === 'ownership' || step.kind === 'report') continue
          if (step.kind === 'mutation') {
            await this.waitForNoMutation(deadline)
            await this.runMutation(step, param, deadline)
          } else {
            await this.runChecked(step, param, deadline)
          }
        }
        return result
      } catch (error) {
        if (!(error instanceof MutationInterrupted)) throw error
        await this.waitForNoMutation(deadline)
      }
    }
    throw new ArchiveClickHouseError('tweet_hold_mutation_pending')
  }

  async preflight(deadline = this.now() + READ_STEP_SECONDS * 1_000): Promise<TweetHoldPreflight> {
    const output = await this.run(this.contract.preflight, null, deadline)
    const lines = output.split('\n').filter((line) => line.trim())
    const fields = lines[0]?.split('\t') ?? []
    if (
      lines.length !== 1 ||
      fields.length !== 4 ||
      fields.some((field) => !/^[0-9]+$/.test(field.trim()))
    ) {
      throw new ArchiveClickHouseError('tweet_hold_unexpected_output')
    }
    return {
      unfinishedMutations: Number(fields[0]),
      failingMutations: Number(fields[1]),
      freeBytes: fields[2].trim(),
      ok: fields[3].trim() === '1',
    }
  }

  private async waitForNoMutation(deadline: number): Promise<void> {
    for (;;) {
      const preflight = await this.preflight(deadline)
      if (preflight.failingMutations > 0) throw new ArchiveClickHouseError('tweet_hold_mutation_failing')
      if (preflight.unfinishedMutations === 0) return
      if (deadline - this.now() < this.pollMs + 1_000) {
        throw new ArchiveClickHouseError('tweet_hold_mutation_pending')
      }
      await this.sleep(this.pollMs)
    }
  }

  /**
   * a_ownership, then the other report steps; report pairs are dropped and
   * the reports re-run on the reduced batch, so every later statement runs
   * with one and the same parameter. param is null when nothing owned is left.
   */
  private async reports(
    phase: TweetHoldStep[],
    entries: TweetHoldEntry[],
    deadline: number,
  ): Promise<{ result: TweetHoldPhaseResult; param: string | null }> {
    const result = emptyResult()
    let batch = entries
    const first = await this.reportPass(phase, batch, deadline)
    for (const [key, status] of first.statuses) result[status].add(key)
    for (const key of first.reported) {
      result.owned.delete(key)
      result.notTombstoned.add(key)
    }
    // Pass every other pair on (README: ownership is decided in SQL, and the
    // statements skip what is not owned); stop when nothing owned is left.
    if (result.owned.size === 0) return { result, param: null }
    if (first.reported.size > 0) {
      batch = batch.filter((entry) => !first.reported.has(tweetHoldPairKey(entry.accountId, entry.tweetId)))
      const second = await this.reportPass(phase, batch, deadline)
      if (second.reported.size > 0) throw new ArchiveClickHouseError('tweet_hold_not_tombstoned')
      const ownedAgain = [...result.owned].every((key) => second.statuses.get(key) === 'owned')
      if (!ownedAgain) throw new ArchiveClickHouseError('tweet_hold_ownership_changed')
    }
    return { result, param: encodeTweetHoldBatch(batch) }
  }

  private async reportPass(
    phase: TweetHoldStep[],
    batch: TweetHoldEntry[],
    deadline: number,
  ): Promise<{ statuses: Map<string, 'owned' | 'notOwned' | 'absent'>; reported: Set<string> }> {
    const param = encodeTweetHoldBatch(batch)
    const requested = new Set(batch.map((entry) => tweetHoldPairKey(entry.accountId, entry.tweetId)))
    const statuses = new Map<string, 'owned' | 'notOwned' | 'absent'>()
    const reported = new Set<string>()
    for (const step of phase) {
      if (step.kind !== 'ownership' && step.kind !== 'report') continue
      for (const line of (await this.run(step, param, deadline)).split('\n')) {
        if (!line.trim()) continue
        const [accountId = '', tweetId = '', third] = line.split('\t')
        const key = tweetHoldPairKey(accountId, tweetId)
        if (!validUInt64(accountId) || !validUInt64(tweetId) || !requested.has(key)) {
          throw new ArchiveClickHouseError('tweet_hold_unexpected_output')
        }
        if (step.kind === 'ownership') {
          const status = { owned: 'owned', not_owned: 'notOwned', absent: 'absent' }[third?.trim() ?? '']
          if (!status) throw new ArchiveClickHouseError('tweet_hold_unexpected_output')
          statuses.set(key, status as 'owned' | 'notOwned' | 'absent')
        } else {
          reported.add(key)
        }
      }
    }
    // Every pair must have a status; a report may only name owned pairs.
    if (statuses.size !== requested.size || [...reported].some((key) => statuses.get(key) !== 'owned')) {
      throw new ArchiveClickHouseError('tweet_hold_unexpected_output')
    }
    return { statuses, reported }
  }

  private async runChecked(step: TweetHoldStep, param: string, deadline: number): Promise<void> {
    const output = await this.run(step, param, deadline)
    if (step.kind === 'check') {
      requireZeroCounts(output, step.expectedRows, CHECK_ERROR[step.name[0]] ?? 'tweet_hold_incomplete')
    }
  }

  private async runMutation(step: TweetHoldStep, param: string, deadline: number): Promise<void> {
    try {
      await this.run(step, param, deadline)
    } catch (error) {
      const code = error instanceof ArchiveClickHouseError ? error.code : ''
      if (code === 'tweet_hold_timeout' || code === 'tweet_hold_unreachable') {
        throw new MutationInterrupted(code)
      }
      throw error
    }
  }

  private async run(step: TweetHoldStep, param: string | null, deadline: number): Promise<string> {
    const remaining = deadline - this.now()
    if (remaining < 1_000) {
      throw new ArchiveClickHouseError('tweet_hold_time_budget_exceeded')
    }
    await this.beforeStep?.(step)
    const mutation = step.kind === 'mutation'
    const serverSeconds = mutation ? MUTATION_STEP_SECONDS : Math.min(READ_STEP_SECONDS, Math.ceil(remaining / 1_000))
    const timeoutMs = Math.min((mutation ? MUTATION_CLIENT_SECONDS : serverSeconds) * 1_000, remaining)
    const endpoint = new URL(this.url)
    endpoint.searchParams.set('max_execution_time', String(serverSeconds))
    if (param !== null) endpoint.searchParams.set('param_batch', param)
    let response: Response
    try {
      response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${this.user}:${this.password}`).toString('base64')}`,
          'Content-Type': 'text/plain; charset=utf-8',
        },
        body: step.sql,
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      throw new ArchiveClickHouseError(
        (error as Error)?.name === 'TimeoutError' ? 'tweet_hold_timeout' : 'tweet_hold_unreachable',
      )
    }
    let text: string
    try {
      text = await response.text()
    } catch (error) {
      throw new ArchiveClickHouseError(
        (error as Error)?.name === 'TimeoutError' ? 'tweet_hold_timeout' : 'tweet_hold_unreachable',
      )
    }
    if (!response.ok) {
      // Never the body: ClickHouse errors can echo row content.
      const code = response.headers.get('x-clickhouse-exception-code') ?? ''
      throw new ArchiveClickHouseError(
        TWEET_HOLD_SETUP_ERRORS[code] ?? `clickhouse_http_${response.status}`,
      )
    }
    return text
  }
}

function requireZeroCounts(output: string, rows: number, errorCode: string): void {
  const lines = output.split('\n').filter((line) => line.trim())
  if (
    lines.length !== rows ||
    lines.some((line) => line.split('\t').at(-1)?.trim() !== '0')
  ) {
    throw new ArchiveClickHouseError(errorCode)
  }
}

/** When the daily purge may run and how much it takes. */
export interface TweetHoldPurgeSchedule {
  /** Earliest UTC hour of the day (README: 03:00, clear of backup and export). */
  hourUtc: number
  /** Requests per purge; the rest wait for the next day. */
  batchRequests: number
  /** Requests unserved more recently than this wait (README: 15 minutes). */
  minUnservedMinutes: number
}

export const DEFAULT_TWEET_HOLD_PURGE_SCHEDULE: TweetHoldPurgeSchedule = {
  hourUtc: 3,
  batchRequests: 50,
  minUnservedMinutes: 15,
}

const integerSetting = (value: string | undefined, fallback: number, min: number, max: number) => {
  if (value === undefined || value.trim() === '') return fallback
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : null
}

/**
 * The hold, or null (tweet purges exactly as before) unless
 * ARCHIVE_TWEET_HOLD_ENABLED=true. When on it uses its own credentials,
 * TWEET_HOLD_CLICKHOUSE_URL, _USER (ca_tweet_hold_mover) and _PASSWORD,
 * never the sink's, and fails closed: missing credentials or an invalid
 * setting make every phase throw, so requests stay pending.
 */
export function tweetHoldFromEnv(
  env: Record<string, string | undefined> = process.env,
  options: ArchiveTweetHoldMoverOptions = {},
): { mover: TweetHoldMover; schedule: TweetHoldPurgeSchedule } | null {
  if (env[TWEET_HOLD_FLAG] !== 'true') return null
  const failing = (code: string) => ({
    mover: {
      unserve: async () => {
        throw new ArchiveClickHouseError(code)
      },
      purge: async () => {
        throw new ArchiveClickHouseError(code)
      },
    },
    schedule: DEFAULT_TWEET_HOLD_PURGE_SCHEDULE,
  })
  const url = env.TWEET_HOLD_CLICKHOUSE_URL
  const user = env.TWEET_HOLD_CLICKHOUSE_USER
  const password = env.TWEET_HOLD_CLICKHOUSE_PASSWORD
  if (!url || !user || !password) return failing('tweet_hold_unconfigured')
  const budgetSeconds = integerSetting(env.ARCHIVE_TWEET_HOLD_MAX_SECONDS, TWEET_HOLD_DEFAULT_BUDGET_SECONDS, 60, 86_400)
  const hourUtc = integerSetting(env.ARCHIVE_TWEET_HOLD_PURGE_HOUR_UTC, DEFAULT_TWEET_HOLD_PURGE_SCHEDULE.hourUtc, 0, 23)
  const batchRequests = integerSetting(env.ARCHIVE_TWEET_HOLD_PURGE_BATCH, DEFAULT_TWEET_HOLD_PURGE_SCHEDULE.batchRequests, 1, 100)
  if (budgetSeconds === null || hourUtc === null || batchRequests === null) {
    return failing('tweet_hold_setting_invalid')
  }
  try {
    return {
      mover: new ArchiveTweetHoldMover(url, user, password, { budgetMs: budgetSeconds * 1_000, ...options }),
      schedule: { ...DEFAULT_TWEET_HOLD_PURGE_SCHEDULE, hourUtc, batchRequests },
    }
  } catch (error) {
    return failing(error instanceof ArchiveClickHouseError ? error.code : 'tweet_hold_contract_mismatch')
  }
}

const errorCodeOf = (error: unknown, fallback: string) =>
  error instanceof ArchiveClickHouseError ? error.code : fallback

type OwnershipSink = Pick<ArchiveClickHouseSink, 'tweetsWithoutOtherAuthors'>

/** The request's pairs that pass the processor's own ownership check. */
async function entriesFor(
  sink: OwnershipSink,
  request: ArchiveTweetPurgeRequest,
): Promise<{ entries: TweetHoldEntry[]; foreign: number }> {
  const plan = planArchiveTweetPurge(request)
  const ids = await sink.tweetsWithoutOtherAuthors(plan.accountId, plan.tweetIds)
  return {
    entries: ids.map((tweetId) => ({
      accountId: plan.accountId,
      tweetId,
      requestId: plan.requestId,
      reason: request.reason,
    })),
    foreign: plan.tweetIds.length - ids.length,
  }
}

export type TweetUnserveResult =
  | { status: 'unserved'; tombstoned: number; owned: number; notOwned: number }
  | { status: 'completed'; tombstoned: number; notOwned: number; absent: number }
  | { status: 'pending'; errorCode: string }

export interface TweetUnserveOptions<R extends ArchiveTweetPurgeRequest> {
  /** The run's due 'tweets' requests (at most ARCHIVE_CLICKHOUSE_TWEET_PURGE_BATCH). */
  requests: R[]
  sink: Pick<ArchiveClickHouseSink, 'tombstoneTweets' | 'tweetsWithoutOtherAuthors'>
  mover: TweetHoldMover
  purgeScraperAttribution?: (target: ScraperAttributionPurgeTarget) => Promise<void>
  /** Nothing is served any more; the request waits for the daily purge. */
  markUnserved(request: R): Promise<void>
  /** Nothing of the account's to hold (not owned or absent). */
  markCompleted(request: R): Promise<void>
  markPending(request: R, errorCode: string): Promise<void>
}

/**
 * The unserve phase, per request in order: tombstone (tombstoneTweets, the
 * liked copies left to u_liked_tombstone), scraper attribution, the
 * processor's ownership check, then move.sql's unserve steps on the pairs
 * that passed. A request whose pairs are all not owned or absent completes
 * without action (never a retry loop); one with an owned pair becomes
 * 'unserved' once s_served is clean. Any failure keeps it pending.
 */
export async function attemptArchiveTweetUnserve<R extends ArchiveTweetPurgeRequest>(
  options: TweetUnserveOptions<R>,
): Promise<Map<R, TweetUnserveResult>> {
  const results = new Map<R, TweetUnserveResult>()
  for (const request of options.requests) {
    let result: TweetUnserveResult
    try {
      const plan = planArchiveTweetPurge(request)
      const { tombstoned } = await options.sink.tombstoneTweets(plan, { likedCopies: false })
      if (options.purgeScraperAttribution) {
        await options.purgeScraperAttribution({
          kind: 'tweets',
          requestId: plan.requestId,
          accountId: plan.accountId,
          tweetIds: plan.tweetIds,
          reason: request.reason,
        })
      }
      const { entries, foreign } = await entriesFor(options.sink, request)
      const phase = await options.mover.unserve(entries)
      if (phase.notTombstoned.size > 0) {
        result = { status: 'pending', errorCode: 'tweet_hold_not_tombstoned' }
      } else if (phase.owned.size === 0) {
        await options.markCompleted(request)
        result = { status: 'completed', tombstoned, notOwned: foreign + phase.notOwned.size, absent: phase.absent.size }
      } else {
        await options.markUnserved(request)
        result = { status: 'unserved', tombstoned, owned: phase.owned.size, notOwned: foreign + phase.notOwned.size }
      }
    } catch (error) {
      result = { status: 'pending', errorCode: errorCodeOf(error, 'archive_clickhouse_tweet_purge_failed') }
    }
    if (result.status === 'pending') {
      try {
        await options.markPending(request, result.errorCode)
      } catch {
        // The row stays as it was; the next run retries it.
      }
    }
    results.set(request, result)
  }
  return results
}

export type TweetHoldPurgeResult =
  | { status: 'completed'; held: number; notOwned: number }
  | { status: 'repending'; errorCode: string }
  | { status: 'waiting'; errorCode: string }

export interface TweetHoldPurgeOptions<R extends ArchiveTweetPurgeRequest> {
  /** Requests in purge_state 'unserved', due for today's purge. */
  requests: R[]
  sink: OwnershipSink
  mover: TweetHoldMover
  markCompleted(request: R): Promise<void>
  /** Live again: back to 'pending' so the next run tombstones and unserves it. */
  markRepending(request: R, errorCode: string): Promise<void>
  /** Purge failed or was skipped; the request stays 'unserved'. */
  markWaiting(request: R, errorCode: string): Promise<void>
}

/**
 * The daily purge: one move.sql purge over every waiting request's pairs
 * (each ALTER ... DELETE rewrites every part it touches, so one batch per
 * day). A request completes only after the final e_ check passed.
 */
export async function runArchiveTweetHoldPurge<R extends ArchiveTweetPurgeRequest>(
  options: TweetHoldPurgeOptions<R>,
): Promise<{ outcome: string; results: Map<R, TweetHoldPurgeResult> }> {
  const results = new Map<R, TweetHoldPurgeResult>()
  const settle = async (request: R, result: TweetHoldPurgeResult) => {
    try {
      if (result.status === 'completed') await options.markCompleted(request)
      else if (result.status === 'repending') await options.markRepending(request, result.errorCode)
      else await options.markWaiting(request, result.errorCode)
      results.set(request, result)
    } catch (error) {
      results.set(request, { status: 'waiting', errorCode: errorCodeOf(error, 'archive_clickhouse_tweet_purge_failed') })
    }
  }

  const ready: Array<{ request: R; entries: TweetHoldEntry[]; foreign: number }> = []
  for (const request of options.requests) {
    try {
      const { entries, foreign } = await entriesFor(options.sink, request)
      if (entries.length === 0) await settle(request, { status: 'completed', held: 0, notOwned: foreign })
      else ready.push({ request, entries, foreign })
    } catch (error) {
      await settle(request, { status: 'waiting', errorCode: errorCodeOf(error, 'archive_clickhouse_tweet_purge_failed') })
    }
  }
  if (ready.length === 0) return { outcome: 'completed', results }

  // One entry per pair; a pair named by two requests of the account is moved once.
  const byPair = new Map<string, TweetHoldEntry>()
  for (const { entries } of ready) {
    for (const entry of entries) {
      const key = tweetHoldPairKey(entry.accountId, entry.tweetId)
      if (!byPair.has(key)) byPair.set(key, entry)
    }
  }
  let phase: TweetHoldPhaseResult
  try {
    phase = await options.mover.purge([...byPair.values()])
  } catch (error) {
    const errorCode = errorCodeOf(error, 'tweet_hold_failed')
    for (const { request } of ready) await settle(request, { status: 'waiting', errorCode })
    return { outcome: errorCode, results }
  }
  for (const { request, entries, foreign } of ready) {
    const keys = entries.map((entry) => tweetHoldPairKey(entry.accountId, entry.tweetId))
    if (keys.some((key) => phase.notTombstoned.has(key))) {
      await settle(request, { status: 'repending', errorCode: 'tweet_hold_not_tombstoned' })
    } else {
      await settle(request, {
        status: 'completed',
        held: keys.filter((key) => phase.owned.has(key)).length,
        notOwned: foreign + keys.filter((key) => phase.notOwned.has(key)).length,
      })
    }
  }
  return { outcome: 'completed', results }
}
