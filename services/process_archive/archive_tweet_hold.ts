// Private 90-day hold for member-deleted tweets (operator decision
// 2026-12-04). The contract, the SQL and the grants live in the control
// panel, ops/clickhouse-deleted-tweet-hold (README "Processor contract",
// move.sql, access.sql); deleted_tweet_hold_move.sql next to this file is a
// verbatim copy of that move.sql, and a test pins it. Three phases, all run as
// ca_tweet_hold_mover:
//
//   hold, per 'tweets' purge request BEFORE tombstoneTweets writes anything:
//   copies every content-bearing row into the hold (inserts only, seconds).
//   It must come first: tweet_analytics_versions and liked_tweet_versions are
//   ReplacingMergeTree keyed without the version, so a merge after the
//   tombstone discards the row it replaces. After 10 minutes of failed holds
//   the request is tombstoned and unserved anyway and flagged hold_incomplete.
//   unserve, per request right after tombstoneTweets: inserts
//   only, seconds. The request then waits in purge_state 'unserved': nothing
//   is served any more, which is what the member asked for.
//   purge, at most once a day over every waiting request: copies anything new
//   into community_archive_private.deleted_tweet_hold (TTL 90 days), checks
//   everything is held, deletes the originals with ALTER ... DELETE, and only
//   then completes the requests.
import fs from 'node:fs'
import path from 'node:path'
import {
  ArchiveClickHouseError,
  type ArchiveClickHouseSink,
  type ArchiveTweetPurgeRequest,
  type ScraperAttributionPurgeTarget,
  ownedTweetPurgePlan,
  planArchiveTweetPurge,
} from './archive_clickhouse'

export const TWEET_HOLD_FLAG = 'ARCHIVE_TWEET_HOLD_ENABLED'
export const TWEET_HOLD_MOVE_SQL_PATH = path.join(__dirname, 'deleted_tweet_hold_move.sql')

/**
 * What a move.sql step is, from its name's prefix (the contract's
 * convention). Which phase it belongs to also follows from the prefix:
 * hold runs a_ownership and the b_ and c_ steps in file order; unserve runs
 * the a_, u_ and s_ steps in file order; purge runs p_ first,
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
const HOLD_PREFIXES = new Set(['b', 'c'])
const OWNERSHIP_STEP = 'a_ownership'
const BATCH_PARAM = '{batch:Array(Tuple(UInt64, UInt64, String, String))}'

/** README "Processor contract" error codes, by check prefix. */
const CHECK_ERROR: Record<string, string> = {
  s: 'tweet_hold_still_served',
  c: 'tweet_hold_copy_incomplete',
  e: 'tweet_hold_purge_incomplete',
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
  /** a_ownership, b_ copies, c_ check: before any tombstone. */
  hold: TweetHoldStep[]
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
/** Bound on one request's hold or unserve phase (inserts only, normally seconds). */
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
  const hold = steps.filter((step) => step.kind === 'ownership' || HOLD_PREFIXES.has(prefixOf(step)))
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
    hold[0]?.kind !== 'ownership' ||
    hold.filter((step) => step.kind === 'ownership').length !== 1 ||
    !hold.some((step) => step.kind === 'write') ||
    hold.at(-1)?.kind !== 'check' ||
    hold.filter((step) => step.kind === 'check').length !== 1 ||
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
  return { steps, hold, unserve, purge, preflight: preflights[0] }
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

/** The hold phase: ownership, and the tables c_unheld still reports. */
export interface TweetHoldHoldResult {
  phase: TweetHoldPhaseResult
  /** c_unheld's tables with a non-zero count; empty when everything is held. */
  unheldTables: string[]
}

/**
 * Where a daily purge failed: before any d_ step was issued (nothing was
 * deleted; the batch can be narrowed and retried), in a d_ step or its
 * p_ wait (a server problem), or after deletes were issued (each request can
 * be checked on its own without another delete).
 */
export type TweetHoldPurgeStage = 'before_mutations' | 'mutations' | 'after_mutations'

export class TweetHoldPurgeError extends ArchiveClickHouseError {
  constructor(code: string, readonly stage: TweetHoldPurgeStage) {
    super(code)
  }
}

export interface TweetHoldMover {
  /** budgetMs: what is left of the pass's hold budget (TWEET_HOLD_PASS_BUDGET_MS). */
  hold(entries: TweetHoldEntry[], options?: { budgetMs?: number }): Promise<TweetHoldHoldResult>
  unserve(entries: TweetHoldEntry[]): Promise<TweetHoldPhaseResult>
  /** p_preflight alone: is the server fit for today's purge? */
  preflight(): Promise<TweetHoldPreflight>
  /** The purge's steps before its first d_ step (reports, b_ copies, c_ check); no mutation. */
  precheck(entries: TweetHoldEntry[]): Promise<TweetHoldPhaseResult>
  /** The purge's non-mutating steps after its first d_ step (r_ rebuilds, e_ check); no mutation. */
  verify(entries: TweetHoldEntry[]): Promise<TweetHoldPhaseResult>
  /** The whole purge; failures are TweetHoldPurgeError with their stage. */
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

  /**
   * Hold: a_ownership, the b_ copies, then c_unheld, whose non-zero tables
   * are returned rather than thrown: the caller decides whether to retry or,
   * after 10 minutes, to tombstone anyway. Inserts only and idempotent (b_
   * skips held rows), so rerunning it is harmless. a_not_tombstoned is not
   * part of it: the tweet is still live.
   */
  async hold(entries: TweetHoldEntry[], options: { budgetMs?: number } = {}): Promise<TweetHoldHoldResult> {
    if (entries.length === 0) return { phase: emptyResult(), unheldTables: [] }
    const deadline = this.now() + Math.min(
      this.budgetMs,
      UNSERVE_BUDGET_SECONDS * 1_000,
      options.budgetMs ?? Number.POSITIVE_INFINITY,
    )
    const { result, param } = await this.reports(this.contract.hold, entries, deadline)
    if (!param) return { phase: result, unheldTables: [] }
    let unheldTables: string[] = []
    for (const step of this.contract.hold) {
      if (step.kind === 'ownership' || step.kind === 'report') continue
      const output = await this.run(step, param, deadline)
      if (step.kind === 'check') unheldTables = nonZeroTables(output, step.expectedRows)
    }
    return { phase: result, unheldTables }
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
    let mutationsIssued = false
    let inMutation = false
    const staged = (error: unknown): never => {
      if (error instanceof TweetHoldPurgeError) throw error
      const code = error instanceof ArchiveClickHouseError ? error.code : 'tweet_hold_failed'
      throw new TweetHoldPurgeError(
        code,
        inMutation ? 'mutations' : mutationsIssued ? 'after_mutations' : 'before_mutations',
      )
    }
    try {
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
              inMutation = true
              await this.waitForNoMutation(deadline)
              mutationsIssued = true
              await this.runMutation(step, param, deadline)
              inMutation = false
            } else {
              await this.runChecked(step, param, deadline)
            }
          }
          return result
        } catch (error) {
          if (!(error instanceof MutationInterrupted)) throw error
          await this.waitForNoMutation(deadline)
          inMutation = false
        }
      }
      inMutation = true
      throw new ArchiveClickHouseError('tweet_hold_mutation_pending')
    } catch (error) {
      return staged(error)
    }
  }

  /** The purge's steps before its first d_ step, for one request's pairs. */
  async precheck(entries: TweetHoldEntry[]): Promise<TweetHoldPhaseResult> {
    const first = this.contract.purge.findIndex((step) => step.kind === 'mutation')
    return this.runSubset(this.contract.purge.slice(0, first), entries)
  }

  /** The purge's non-mutating steps after its first d_ step, for one request's pairs. */
  async verify(entries: TweetHoldEntry[]): Promise<TweetHoldPhaseResult> {
    const first = this.contract.purge.findIndex((step) => step.kind === 'mutation')
    return this.runSubset(
      [
        ...this.contract.purge.filter((step) => step.kind === 'ownership' || step.kind === 'report'),
        ...this.contract.purge.slice(first).filter((step) => step.kind !== 'mutation'),
      ],
      entries,
    )
  }

  private async runSubset(steps: TweetHoldStep[], entries: TweetHoldEntry[]): Promise<TweetHoldPhaseResult> {
    if (entries.length === 0) return emptyResult()
    if (steps.some((step) => step.kind === 'mutation' || step.kind === 'preflight')) throw mismatch()
    const deadline = this.now() + Math.min(this.budgetMs, UNSERVE_BUDGET_SECONDS * 1_000)
    const { result, param } = await this.reports(steps, entries, deadline)
    if (!param) return result
    for (const step of steps) {
      if (step.kind === 'ownership' || step.kind === 'report') continue
      await this.runChecked(step, param, deadline)
    }
    return result
  }

  async preflight(deadline: number = this.now() + READ_STEP_SECONDS * 1_000): Promise<TweetHoldPreflight> {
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
      requireZeroCounts(output, step.expectedRows, CHECK_ERROR[step.name[0]] ?? 'tweet_hold_purge_incomplete')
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

/**
 * c_unheld's tables with a non-zero count. Each line is "<table>\t<count>";
 * anything else is unexpected output (an error, recorded as "error").
 */
function nonZeroTables(output: string, rows: number): string[] {
  const lines = output.split('\n').filter((line) => line.trim())
  const parsed = lines.map((line) => line.split('\t').map((field) => field.trim()))
  if (
    lines.length !== rows ||
    parsed.some((fields) => fields.length !== 2 || !/^[a-z_]{1,64}$/.test(fields[0]) || !/^[0-9]+$/.test(fields[1]))
  ) {
    throw new ArchiveClickHouseError('tweet_hold_unexpected_output')
  }
  return parsed.filter((fields) => fields[1] !== '0').map((fields) => fields[0])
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
      hold: async () => {
        throw new ArchiveClickHouseError(code)
      },
      precheck: async () => {
        throw new ArchiveClickHouseError(code)
      },
      verify: async () => {
        throw new ArchiveClickHouseError(code)
      },
      preflight: async () => {
        throw new ArchiveClickHouseError(code)
      },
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
  const { plan, notOwned } = await ownedTweetPurgePlan(sink, planArchiveTweetPurge(request))
  return {
    entries: plan.tweetIds.map((tweetId) => ({
      accountId: plan.accountId,
      tweetId,
      requestId: plan.requestId,
      reason: request.reason,
    })),
    foreign: notOwned,
  }
}

export type TweetUnserveResult =
  | { status: 'unserved'; tombstoned: number; owned: number; notOwned: number; holdIncomplete: string | null }
  | { status: 'completed'; tombstoned: number; notOwned: number; absent: number; holdIncomplete: string | null }
  /** The hold is not complete yet and its 10 minutes are not up: nothing tombstoned, retried next pass. */
  | { status: 'holding'; errorCode: string; unheld: string | null }
  | { status: 'pending'; errorCode: string }

/** Where a request's hold phase stands (private.archive_clickhouse_graph_purge). */
export interface TweetHoldState {
  /** When the request was first picked up for its hold (set on first sight). */
  startedAt: Date
  /** The hold already passed, or was given up as hold_incomplete: not run again. */
  done: boolean
  /** The tables c_unheld reported non-zero on an earlier pass, comma-separated. */
  lastUnheld: string | null
}

/** README "Hold failure rule": unserving never waits longer than this on the hold. */
export const TWEET_HOLD_WAIT_MS = 10 * 60_000
/** Hold attempts within one pass (the hold takes seconds), and the pause between them. */
const HOLD_ATTEMPTS_PER_PASS = 3
const HOLD_RETRY_MS = 5_000
/**
 * Total time all holds of one processor pass may take (every request and
 * retry together), so a slow but not failing ClickHouse cannot keep the
 * container's run lock for minutes per request. Requests not held when it
 * runs out are left pending (or, past their 10 minutes, tombstoned anyway).
 */
export const TWEET_HOLD_PASS_BUDGET_MS = 120_000

export interface TweetUnserveOptions<R extends ArchiveTweetPurgeRequest> {
  /** The run's due 'tweets' requests (at most ARCHIVE_CLICKHOUSE_TWEET_PURGE_BATCH). */
  requests: R[]
  sink: Pick<ArchiveClickHouseSink, 'tombstoneTweets' | 'tweetsWithoutOtherAuthors'>
  mover: TweetHoldMover
  purgeScraperAttribution?: (target: ScraperAttributionPurgeTarget) => Promise<void>
  /** Read the request's hold state, recording now as its start on first sight. */
  holdState(request: R, now: Date): Promise<TweetHoldState>
  /** Everything owned is in the hold (or nothing was owned). */
  markHeld(request: R): Promise<void>
  /** 10 minutes passed: tombstone anyway; detail is the unheld tables or "error". */
  markHoldIncomplete(request: R, detail: string): Promise<void>
  /** Hold not complete yet: stays pending, due again next pass, no attempt counted. */
  markHoldRetry(request: R, errorCode: string, unheld: string | null): Promise<void>
  /** Nothing is served any more; the request waits for the daily purge. */
  markUnserved(request: R): Promise<void>
  /** Nothing of the account's to hold (not owned or absent). */
  markCompleted(request: R): Promise<void>
  markPending(request: R, errorCode: string): Promise<void>
  /** Injectable clock and pause, for tests. */
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  holdWaitMs?: number
  holdPassBudgetMs?: number
}

type HoldAttempt = { held: true } | { held: false; errorCode: string; unheld: string | null }

/**
 * Up to HOLD_ATTEMPTS_PER_PASS hold runs within what is left of the pass's
 * budget (remainingMs); the last c_unheld answer is kept.
 */
async function holdOnePass(
  mover: TweetHoldMover,
  entries: TweetHoldEntry[],
  sleep: (ms: number) => Promise<void>,
  remainingMs: () => number,
): Promise<HoldAttempt> {
  let last: HoldAttempt = { held: false, errorCode: 'tweet_hold_pass_budget_exhausted', unheld: null }
  let unheld: string | null = null
  for (let attempt = 0; attempt < HOLD_ATTEMPTS_PER_PASS; attempt += 1) {
    if (attempt > 0) {
      if (remainingMs() < HOLD_RETRY_MS + 1_000) break
      await sleep(HOLD_RETRY_MS)
    }
    if (remainingMs() < 1_000) break
    try {
      const { unheldTables } = await mover.hold(entries, { budgetMs: remainingMs() })
      if (unheldTables.length === 0) return { held: true }
      unheld = unheldTables.join(',')
      last = { held: false, errorCode: 'tweet_hold_copy_incomplete', unheld }
    } catch (error) {
      last = { held: false, errorCode: errorCodeOf(error, 'tweet_hold_failed'), unheld }
    }
  }
  return last
}

/**
 * Per request, in order (README "Processor contract"):
 *
 * 1. hold, before anything is tombstoned: the processor's ownership check,
 *    then move.sql's hold steps. Incomplete (an error, or c_unheld non-zero
 *    after a few tries): the request stays pending without a counted attempt
 *    and the next pass tries again, nothing tombstoned yet. Once 10 minutes
 *    have passed since the request was first picked up, it goes on anyway and
 *    is flagged hold_incomplete with the tables c_unheld last reported, or
 *    "error" if it never answered. The daily purge still holds whatever
 *    survives.
 * 2. tombstone (tombstoneTweets; the liked copies are left to
 *    u_liked_tombstone), then scraper attribution.
 * 3. unserve: move.sql's unserve steps on the pairs that pass the ownership
 *    check. All pairs not owned or absent: completed without action (never a
 *    retry loop); an owned pair: 'unserved' once s_served is clean. Any
 *    failure keeps the request pending under the existing backoff.
 */
export async function attemptArchiveTweetUnserve<R extends ArchiveTweetPurgeRequest>(
  options: TweetUnserveOptions<R>,
): Promise<Map<R, TweetUnserveResult>> {
  const now = options.now ?? (() => new Date())
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const holdWaitMs = options.holdWaitMs ?? TWEET_HOLD_WAIT_MS
  const passDeadline = now().getTime() + (options.holdPassBudgetMs ?? TWEET_HOLD_PASS_BUDGET_MS)
  const remainingMs = () => passDeadline - now().getTime()
  const results = new Map<R, TweetUnserveResult>()
  for (const request of options.requests) {
    let result: TweetUnserveResult
    try {
      const requested = planArchiveTweetPurge(request)
      let holdIncomplete: string | null = null
      // Only tweets no other account is seen as the author of are held,
      // tombstoned, unattributed or unserved (ownedTweetPurgePlan); the rest
      // complete without action.
      const { entries, foreign } = await entriesFor(options.sink, request)
      if (entries.length === 0) {
        await options.markCompleted(request)
        results.set(request, { status: 'completed', tombstoned: 0, notOwned: foreign, absent: 0, holdIncomplete: null })
        continue
      }
      const plan = { ...requested, tweetIds: entries.map((entry) => entry.tweetId) }
      {
        const state = await options.holdState(request, now())
        if (!state.done) {
          const attempt = await holdOnePass(options.mover, entries, sleep, remainingMs)
          if (attempt.held) {
            await options.markHeld(request)
          } else {
            const unheld = attempt.unheld ?? state.lastUnheld
            if (now().getTime() - state.startedAt.getTime() < holdWaitMs) {
              await options.markHoldRetry(request, attempt.errorCode, unheld)
              results.set(request, { status: 'holding', errorCode: attempt.errorCode, unheld })
              continue
            }
            holdIncomplete = unheld ?? 'error'
            await options.markHoldIncomplete(request, holdIncomplete)
          }
        }
      }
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
      const phase = await options.mover.unserve(entries)
      if (phase.notTombstoned.size > 0) {
        result = { status: 'pending', errorCode: 'tweet_hold_not_tombstoned' }
      } else if (phase.owned.size === 0) {
        await options.markCompleted(request)
        result = { status: 'completed', tombstoned, notOwned: foreign + phase.notOwned.size, absent: phase.absent.size, holdIncomplete }
      } else {
        await options.markUnserved(request)
        result = { status: 'unserved', tombstoned, owned: phase.owned.size, notOwned: foreign + phase.notOwned.size, holdIncomplete }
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
  | { status: 'waiting'; errorCode: string; counted: boolean }

export interface TweetHoldPurgeOptions<R extends ArchiveTweetPurgeRequest> {
  /** Requests in purge_state 'unserved', due for today's purge. */
  requests: R[]
  sink: OwnershipSink
  mover: TweetHoldMover
  markCompleted(request: R): Promise<void>
  /** Live again: back to 'pending' so the next run tombstones and unserves it. */
  markRepending(request: R, errorCode: string): Promise<void>
  /**
   * Not completed today; the request stays 'unserved'. counts: the failure is
   * this request's own (one attempt towards the 'failed' cap); otherwise it
   * is about the server or could not be pinned on a request, and only the
   * code is recorded.
   */
  markWaiting(request: R, errorCode: string, counts: boolean): Promise<void>
}

/**
 * Failures that are about the server or the connection rather than a
 * request: the rest of today's purge is skipped and nobody is charged an
 * attempt. Everything else is pinned on the request that produced it.
 */
const SERVER_CODES = new Set([
  ...TWEET_HOLD_SKIP_CODES,
  'tweet_hold_unreachable',
  'tweet_hold_timeout',
  'tweet_hold_time_budget_exceeded',
  'tweet_hold_unconfigured',
  'tweet_hold_setting_invalid',
  'tweet_hold_contract_mismatch',
  ...Object.values(TWEET_HOLD_SETUP_ERRORS),
])
const isServerCode = (code: string) => SERVER_CODES.has(code)

/**
 * The daily purge. Each ALTER ... DELETE rewrites every part it touches, so
 * all due requests share one batch of d_ steps, but one request's problem
 * must not hold back the others:
 *
 * 1. p_preflight once: a busy or short server skips the whole day, uncharged.
 * 2. Per request, the purge's non-mutating prefix (reports, b_ copies,
 *    c_unheld) on its own pairs. A request that fails it is charged one
 *    attempt and left out of today's batch; a live pair sends its request
 *    back to pending.
 * 3. One purge over the remaining requests' pairs. If it fails before any
 *    d_ step was issued (something changed since step 2), step 2 runs again
 *    to find the request at fault, which is charged and left out, and the
 *    purge runs once more on the rest; if no request is at fault, the day
 *    ends uncharged. If it fails in a d_ step (a server problem), the day
 *    ends uncharged. If it fails after the deletes (an r_ step or
 *    e_remaining), each request's non-mutating tail (reports, r_ rebuilds,
 *    e_remaining) runs on its own pairs: those that pass complete, the rest
 *    are charged.
 *
 * At most one batch per day reaches the d_ steps (the second batch runs only
 * when the first issued none), and the mover reruns that batch at most twice,
 * only after a d_ request timed out (README "Mutations"): each d_ step is
 * issued at most three times a day, normally once. Per-request checks never
 * mutate.
 */
export async function runArchiveTweetHoldPurge<R extends ArchiveTweetPurgeRequest>(
  options: TweetHoldPurgeOptions<R>,
): Promise<{ outcome: string; results: Map<R, TweetHoldPurgeResult>; batches: number }> {
  const results = new Map<R, TweetHoldPurgeResult>()
  const settle = async (request: R, result: TweetHoldPurgeResult) => {
    try {
      if (result.status === 'completed') await options.markCompleted(request)
      else if (result.status === 'repending') await options.markRepending(request, result.errorCode)
      else await options.markWaiting(request, result.errorCode, result.counted)
      results.set(request, result)
    } catch (error) {
      results.set(request, { status: 'waiting', errorCode: errorCodeOf(error, 'archive_clickhouse_tweet_purge_failed'), counted: false })
    }
  }
  type Ready = { request: R; entries: TweetHoldEntry[]; foreign: number }
  const keysOf = (item: Ready) => item.entries.map((entry) => tweetHoldPairKey(entry.accountId, entry.tweetId))
  const waitAll = async (items: Ready[], errorCode: string) => {
    for (const { request } of items) await settle(request, { status: 'waiting', errorCode, counted: false })
  }
  let batches = 0
  // 'completed' only when no request was left waiting; else the first code.
  const done = (outcome: string) => {
    const waiting = [...results.values()].find((result) => result.status === 'waiting')
    return {
      outcome: outcome !== 'completed' ? outcome : waiting?.status === 'waiting' ? waiting.errorCode : 'completed',
      results,
      batches,
    }
  }

  const ready: Ready[] = []
  for (const request of options.requests) {
    try {
      const { entries, foreign } = await entriesFor(options.sink, request)
      if (entries.length === 0) await settle(request, { status: 'completed', held: 0, notOwned: foreign })
      else ready.push({ request, entries, foreign })
    } catch (error) {
      await settle(request, { status: 'waiting', errorCode: errorCodeOf(error, 'archive_clickhouse_tweet_purge_failed'), counted: false })
    }
  }
  if (ready.length === 0) return done('completed')

  // 1. The server first.
  try {
    const preflight = await options.mover.preflight()
    const skip = preflight.failingMutations > 0
      ? 'tweet_hold_mutation_failing'
      : preflight.unfinishedMutations > 0
        ? 'tweet_hold_mutation_pending'
        : preflight.ok ? null : 'tweet_hold_low_disk'
    if (skip) {
      await waitAll(ready, skip)
      return done(skip)
    }
  } catch (error) {
    const errorCode = errorCodeOf(error, 'tweet_hold_failed')
    await waitAll(ready, errorCode)
    return done(errorCode)
  }

  // 2. Per request, the non-mutating prefix. Returns the requests that pass,
  //    or a server code that ends the day.
  const prechecked = async (items: Ready[]): Promise<{ passed: Ready[]; serverCode: string | null }> => {
    const passed: Ready[] = []
    for (const [index, item] of items.entries()) {
      try {
        const phase = await options.mover.precheck(item.entries)
        if (keysOf(item).some((key) => phase.notTombstoned.has(key))) {
          await settle(item.request, { status: 'repending', errorCode: 'tweet_hold_not_tombstoned' })
        } else {
          passed.push(item)
        }
      } catch (error) {
        const errorCode = errorCodeOf(error, 'tweet_hold_failed')
        if (isServerCode(errorCode)) {
          await waitAll([...passed, ...items.slice(index)], errorCode)
          return { passed: [], serverCode: errorCode }
        }
        await settle(item.request, { status: 'waiting', errorCode, counted: true })
      }
    }
    return { passed, serverCode: null }
  }

  const first = await prechecked(ready)
  if (first.serverCode) return done(first.serverCode)
  let batch = first.passed
  let outcome = 'completed'
  while (batch.length > 0) {
    // One entry per pair; a pair named by two requests of the account is moved once.
    const byPair = new Map<string, TweetHoldEntry>()
    for (const item of batch) {
      for (const entry of item.entries) {
        const key = tweetHoldPairKey(entry.accountId, entry.tweetId)
        if (!byPair.has(key)) byPair.set(key, entry)
      }
    }
    batches += 1
    let phase: TweetHoldPhaseResult
    try {
      phase = await options.mover.purge([...byPair.values()])
    } catch (error) {
      const errorCode = errorCodeOf(error, 'tweet_hold_failed')
      const stage: TweetHoldPurgeStage = error instanceof TweetHoldPurgeError ? error.stage : 'before_mutations'
      if (isServerCode(errorCode) || stage === 'mutations') {
        await waitAll(batch, errorCode)
        return done(errorCode)
      }
      if (stage === 'before_mutations') {
        // Nothing was deleted. Find the request at fault; retry once without it.
        const again = await prechecked(batch)
        if (again.serverCode) return done(again.serverCode)
        if (again.passed.length === batch.length || batches >= 2) {
          await waitAll(again.passed, errorCode)
          return done(errorCode)
        }
        outcome = errorCode
        batch = again.passed
        continue
      }
      // After the deletes: check each request on its own, without mutating.
      for (const item of batch) {
        try {
          const verified = await options.mover.verify(item.entries)
          const keys = keysOf(item)
          if (keys.some((key) => verified.notTombstoned.has(key))) {
            await settle(item.request, { status: 'repending', errorCode: 'tweet_hold_not_tombstoned' })
          } else {
            await settle(item.request, {
              status: 'completed',
              held: keys.filter((key) => verified.owned.has(key)).length,
              notOwned: item.foreign + keys.filter((key) => verified.notOwned.has(key)).length,
            })
          }
        } catch (verifyError) {
          const code = errorCodeOf(verifyError, 'tweet_hold_failed')
          await settle(item.request, { status: 'waiting', errorCode: code, counted: !isServerCode(code) })
        }
      }
      return done(errorCode)
    }
    for (const item of batch) {
      const keys = keysOf(item)
      if (keys.some((key) => phase.notTombstoned.has(key))) {
        await settle(item.request, { status: 'repending', errorCode: 'tweet_hold_not_tombstoned' })
      } else {
        await settle(item.request, {
          status: 'completed',
          held: keys.filter((key) => phase.owned.has(key)).length,
          notOwned: item.foreign + keys.filter((key) => phase.notOwned.has(key)).length,
        })
      }
    }
    return done(outcome)
  }
  return done(outcome)
}
