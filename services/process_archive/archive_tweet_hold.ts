// Private 90-day hold for member-deleted tweets (operator decision
// 2026-12-04). After a 'tweets' purge request has written and verified its
// tombstones, the processor moves the tweets' older, content-bearing versions
// out of the serving tables into community_archive_private.deleted_tweet_hold
// (TTL 90 days) as ca_tweet_hold_mover. The contract, the SQL and the grants
// live in the control panel, ops/clickhouse-deleted-tweet-hold (README
// "Processor contract", move.sql, access.sql). deleted_tweet_hold_move.sql
// next to this file is a verbatim copy of that move.sql; a test pins it.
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

/**
 * What a move.sql step is, from its name's prefix (the contract's
 * convention): a_ reports pairs that must not be moved (their requests stay
 * pending); b_ and d_ write; c_ and e_ are checks whose every count must be 0.
 * An unknown prefix refuses the whole contract, so a revised move.sql cannot
 * run until this code knows what its new step means.
 */
export type TweetHoldStepKind = 'report' | 'write' | 'check'

export interface TweetHoldStep {
  name: string
  kind: TweetHoldStepKind
  sql: string
  /** ALTER TABLE ... DELETE (comments ignored). */
  mutation: boolean
  /** check steps: one row per UNION ALL branch. */
  expectedRows: number
}

const STEP_KINDS: Record<string, TweetHoldStepKind> = {
  a: 'report',
  b: 'write',
  c: 'check',
  d: 'write',
  e: 'check',
}

export const TWEET_HOLD_MOVE_SQL_PATH = path.join(__dirname, 'deleted_tweet_hold_move.sql')

/** Seconds for a read or insert step; d_* mutations get the contract's 1800. */
const READ_STEP_SECONDS = 600
const MUTATION_STEP_SECONDS = 1800
/** Default bound on one move (all steps), so a pass cannot run unbounded. */
export const TWEET_HOLD_DEFAULT_BUDGET_SECONDS = 900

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

/**
 * Split move.sql into its "-- step:" statements, in file order, and check the
 * shape the processor relies on: reports first, at least one check before the
 * first write that deletes, a check last, every statement parameterised by the
 * batch. The step names and order come from the file, not from this code.
 */
export function parseTweetHoldMoveSql(text: string): TweetHoldStep[] {
  const raw: Array<{ name: string; lines: string[] }> = []
  for (const line of text.split('\n')) {
    const marker = line.match(/^-- step: ([a-z][a-z0-9_]*)\s*$/)
    if (marker) raw.push({ name: marker[1], lines: [] })
    else raw.at(-1)?.lines.push(line)
  }
  const mismatch = () => new ArchiveClickHouseError('tweet_hold_contract_mismatch')
  const steps = raw.map(({ name, lines }) => {
    const kind = STEP_KINDS[name.split('_')[0]]
    const sql = lines.join('\n').trim()
    if (!kind || !sql.includes('{batch:Array(Tuple(UInt64, UInt64, String, String))}')) throw mismatch()
    return {
      name,
      kind,
      sql,
      mutation: /\bALTER\s+TABLE\b[\s\S]*\bDELETE\b/i.test(
        sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n'),
      ),
      expectedRows: (sql.match(/^UNION ALL\s*$/gm) ?? []).length + 1,
    }
  })
  const names = new Set(steps.map((step) => step.name))
  const firstWrite = steps.findIndex((step) => step.kind === 'write')
  const firstMutation = steps.findIndex((step) => step.mutation)
  const reportsFirst = steps.every(
    (step, index) => step.kind !== 'report' || firstWrite === -1 || index < firstWrite,
  )
  if (
    steps.length === 0 ||
    names.size !== steps.length ||
    steps[0].kind !== 'report' ||
    !reportsFirst ||
    steps.at(-1)!.kind !== 'check' ||
    firstMutation === -1 ||
    !steps.slice(0, firstMutation).some((step) => step.kind === 'check')
  ) {
    throw mismatch()
  }
  return steps
}

/** README "Processor contract" error codes, by check prefix. */
const CHECK_ERROR: Record<string, string> = {
  c: 'tweet_hold_copy_incomplete',
  e: 'tweet_hold_incomplete',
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

export interface TweetHoldMoveResult {
  /** Pairs (a) reported live; their requests stay pending. */
  notTombstoned: Set<string>
}

export interface TweetHoldMover {
  move(entries: TweetHoldEntry[]): Promise<TweetHoldMoveResult>
}

export interface ArchiveTweetHoldMoverOptions {
  fetchImpl?: typeof fetch
  now?: () => number
  /** Bound on one whole move; steps past it are not started. */
  budgetMs?: number
  moveSql?: string
  /** Test hook: called before each step runs. */
  beforeStep?: (step: TweetHoldStep) => void | Promise<void>
}

/**
 * Runs move.sql as ca_tweet_hold_mover, one HTTP request per statement, in
 * file order, the same param_batch for every statement. Every step is safe to
 * repeat after a crash, so the caller simply reruns the whole move on its
 * next attempt. Holds no PostgreSQL transaction, lock or lease.
 */
export class ArchiveTweetHoldMover implements TweetHoldMover {
  readonly steps: TweetHoldStep[]
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly budgetMs: number
  private readonly beforeStep?: (step: TweetHoldStep) => void | Promise<void>

  constructor(
    private readonly url: string,
    private readonly user: string,
    private readonly password: string,
    options: ArchiveTweetHoldMoverOptions = {},
  ) {
    this.steps = parseTweetHoldMoveSql(
      options.moveSql ?? fs.readFileSync(TWEET_HOLD_MOVE_SQL_PATH, 'utf8'),
    )
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? (() => Date.now())
    this.budgetMs = Math.max(1_000, options.budgetMs ?? TWEET_HOLD_DEFAULT_BUDGET_SECONDS * 1_000)
    this.beforeStep = options.beforeStep
  }

  async move(entries: TweetHoldEntry[]): Promise<TweetHoldMoveResult> {
    const notTombstoned = new Set<string>()
    if (entries.length === 0) return { notTombstoned }
    const deadline = this.now() + this.budgetMs

    // Report steps (a_*) name pairs that must not be moved; drop them, then
    // re-run the reports on the reduced batch so every later statement runs
    // with one and the same parameter.
    const reports = this.steps.filter((step) => step.kind === 'report')
    let batch = entries
    const reported = await this.reportedPairs(reports, batch, deadline)
    if (reported.size > 0) {
      for (const key of reported) notTombstoned.add(key)
      batch = batch.filter((entry) => !reported.has(tweetHoldPairKey(entry.accountId, entry.tweetId)))
      if (batch.length === 0) return { notTombstoned }
      if ((await this.reportedPairs(reports, batch, deadline)).size > 0) {
        throw new ArchiveClickHouseError('tweet_hold_not_tombstoned')
      }
    }
    const param = encodeTweetHoldBatch(batch)

    for (const step of this.steps) {
      if (step.kind === 'report') continue
      const output = await this.run(step, param, deadline)
      if (step.kind === 'check') {
        requireZeroCounts(output, step.expectedRows, CHECK_ERROR[step.name[0]] ?? 'tweet_hold_incomplete')
      }
    }
    return { notTombstoned }
  }

  private async reportedPairs(
    reports: TweetHoldStep[],
    batch: TweetHoldEntry[],
    deadline: number,
  ): Promise<Set<string>> {
    const param = encodeTweetHoldBatch(batch)
    const reported = new Set<string>()
    for (const step of reports) {
      for (const line of (await this.run(step, param, deadline)).split('\n')) {
        if (!line.trim()) continue
        const [accountId, tweetId] = line.split('\t')
        if (!validUInt64(accountId ?? '') || !validUInt64(tweetId ?? '')) {
          throw new ArchiveClickHouseError('tweet_hold_unexpected_output')
        }
        reported.add(tweetHoldPairKey(accountId, tweetId))
      }
    }
    return reported
  }

  private async run(step: TweetHoldStep, param: string, deadline: number): Promise<string> {
    const remaining = deadline - this.now()
    if (remaining < 1_000) {
      throw new ArchiveClickHouseError('tweet_hold_time_budget_exceeded')
    }
    await this.beforeStep?.(step)
    const stepMs = (step.mutation || step.name.startsWith('d_') ? MUTATION_STEP_SECONDS : READ_STEP_SECONDS) * 1_000
    const timeoutMs = Math.min(stepMs, remaining)
    const endpoint = new URL(this.url)
    endpoint.searchParams.set('max_execution_time', String(Math.ceil(timeoutMs / 1_000)))
    endpoint.searchParams.set('param_batch', param)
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
    if (!response.ok) {
      // Never the body: ClickHouse errors can echo row content.
      const code = response.headers.get('x-clickhouse-exception-code') ?? ''
      throw new ArchiveClickHouseError(
        TWEET_HOLD_SETUP_ERRORS[code] ?? `clickhouse_http_${response.status}`,
      )
    }
    return response.text()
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
 * The hold step for the tweet purge handler. Null (the handler behaves
 * exactly as before) unless ARCHIVE_TWEET_HOLD_ENABLED=true. When on it uses
 * its own credentials, TWEET_HOLD_CLICKHOUSE_URL, _USER (ca_tweet_hold_mover)
 * and _PASSWORD, never the sink's, and fails closed: missing credentials make
 * every move throw tweet_hold_unconfigured, so requests stay pending.
 */
export function tweetHoldMoverFromEnv(
  env: Record<string, string | undefined> = process.env,
  options: ArchiveTweetHoldMoverOptions = {},
): TweetHoldMover | null {
  if (env[TWEET_HOLD_FLAG] !== 'true') return null
  const url = env.TWEET_HOLD_CLICKHOUSE_URL
  const user = env.TWEET_HOLD_CLICKHOUSE_USER
  const password = env.TWEET_HOLD_CLICKHOUSE_PASSWORD
  const unconfigured = (code: string): TweetHoldMover => ({
    move: async () => {
      throw new ArchiveClickHouseError(code)
    },
  })
  if (!url || !user || !password) return unconfigured('tweet_hold_unconfigured')
  const budgetSeconds = Number(env.ARCHIVE_TWEET_HOLD_MAX_SECONDS ?? TWEET_HOLD_DEFAULT_BUDGET_SECONDS)
  if (!Number.isFinite(budgetSeconds) || budgetSeconds <= 0) {
    return unconfigured('tweet_hold_budget_invalid')
  }
  try {
    return new ArchiveTweetHoldMover(url, user, password, {
      budgetMs: budgetSeconds * 1_000,
      ...options,
    })
  } catch (error) {
    return unconfigured(
      error instanceof ArchiveClickHouseError ? error.code : 'tweet_hold_contract_mismatch',
    )
  }
}

export type TweetPurgeWithHoldResult =
  | { status: 'completed'; tombstoned: number; held: number }
  | { status: 'pending'; errorCode: string }

export interface TweetPurgesWithHoldOptions<R extends ArchiveTweetPurgeRequest> {
  /** The pass's due 'tweets' requests (at most ARCHIVE_CLICKHOUSE_TWEET_PURGE_BATCH). */
  requests: R[]
  sink: Pick<ArchiveClickHouseSink, 'tombstoneTweets' | 'tweetsAuthoredOnlyBy'>
  mover: TweetHoldMover
  purgeScraperAttribution?: (target: ScraperAttributionPurgeTarget) => Promise<void>
  markCompleted(request: R): Promise<void>
  markPending(request: R, errorCode: string): Promise<void>
}

const errorCodeOf = (error: unknown, fallback: string) =>
  error instanceof ArchiveClickHouseError ? error.code : fallback

/**
 * The tweet purge pass with the hold on. Per request, in order: tombstone
 * (tombstoneTweets), scraper attribution, then the request's pairs the
 * account alone authored. Then ONE move for every pair of the pass (each
 * ALTER ... DELETE rewrites the parts it touches, so one move per pass
 * rather than per request). A request is completed only after the move's
 * final check passed for all its pairs; any failure keeps it pending, and
 * the next attempt reruns every step (all idempotent). Requests whose IDs
 * have no ClickHouse rows of the account need no move and complete at once.
 */
export async function attemptArchiveTweetPurgesWithHold<R extends ArchiveTweetPurgeRequest>(
  options: TweetPurgesWithHoldOptions<R>,
): Promise<Map<R, TweetPurgeWithHoldResult>> {
  const results = new Map<R, TweetPurgeWithHoldResult>()
  const pending = async (request: R, errorCode: string) => {
    await options.markPending(request, errorCode)
    results.set(request, { status: 'pending', errorCode })
  }
  const complete = async (request: R, tombstoned: number, held: number) => {
    try {
      await options.markCompleted(request)
      results.set(request, { status: 'completed', tombstoned, held })
    } catch (error) {
      await pending(request, errorCodeOf(error, 'archive_clickhouse_tweet_purge_failed'))
    }
  }

  const ready: Array<{ request: R; tombstoned: number; entries: TweetHoldEntry[] }> = []
  for (const request of options.requests) {
    try {
      const plan = planArchiveTweetPurge(request)
      const { tombstoned } = await options.sink.tombstoneTweets(plan)
      if (options.purgeScraperAttribution) {
        await options.purgeScraperAttribution({
          kind: 'tweets',
          requestId: plan.requestId,
          accountId: plan.accountId,
          tweetIds: plan.tweetIds,
          reason: request.reason,
        })
      }
      const owned = await options.sink.tweetsAuthoredOnlyBy(plan.accountId, plan.tweetIds)
      const entries = owned.map((tweetId) => ({
        accountId: plan.accountId,
        tweetId,
        requestId: plan.requestId,
        reason: request.reason,
      }))
      if (entries.length === 0) await complete(request, tombstoned, 0)
      else ready.push({ request, tombstoned, entries })
    } catch (error) {
      await pending(request, errorCodeOf(error, 'archive_clickhouse_tweet_purge_failed'))
    }
  }
  if (ready.length === 0) return results

  // One entry per pair; a pair named by two requests is moved once.
  const byPair = new Map<string, TweetHoldEntry>()
  for (const { entries } of ready) {
    for (const entry of entries) {
      const key = tweetHoldPairKey(entry.accountId, entry.tweetId)
      if (!byPair.has(key)) byPair.set(key, entry)
    }
  }
  let notTombstoned: Set<string>
  try {
    ;({ notTombstoned } = await options.mover.move([...byPair.values()]))
  } catch (error) {
    const errorCode = errorCodeOf(error, 'tweet_hold_failed')
    for (const { request } of ready) await pending(request, errorCode)
    return results
  }
  for (const { request, tombstoned, entries } of ready) {
    if (entries.some((entry) => notTombstoned.has(tweetHoldPairKey(entry.accountId, entry.tweetId)))) {
      await pending(request, 'tweet_hold_not_tombstoned')
    } else {
      await complete(request, tombstoned, entries.length)
    }
  }
  return results
}
