import { getArchiveTweetMedia } from './archive_media'

const UINT64_PATTERN = /^(0|[1-9][0-9]*)$/
const MAX_UINT64 = (1n << 64n) - 1n
const TWITTER_USERNAME_PATTERN = /^[A-Za-z0-9_]{1,15}$/
const EPOCH = '1970-01-01T00:00:00.000Z'

export const ARCHIVE_CLICKHOUSE_SOURCE = 'archive_upload'
export const ARCHIVE_CLICKHOUSE_TOMBSTONE_SOURCE =
  'archive_upload_policy_tombstone'
export const ARCHIVE_CLICKHOUSE_GRAPH_PURGE_SOURCE =
  'archive_graph_policy_purge'
export const ARCHIVE_CLICKHOUSE_TWEET_PURGE_SOURCE = 'member_tweet_deletion'
/** private.archive_clickhouse_graph_purge carries at most this many tweet IDs. */
export const ARCHIVE_TWEET_PURGE_MAX_IDS = 100
export const ARCHIVE_CLICKHOUSE_GRAPH_TABLES = [
  'account_likes',
  'liked_tweet_versions',
  'account_follows',
] as const
const GRAPH_INSERT_CHUNK_ROWS = 25_000
const GRAPH_PURGE_TIMEOUT_MS = 10 * 60_000
/** Tweet IDs per author lookup request (about 20 KB of query parameter). */
export const TWEET_AUTHOR_LOOKUP_CHUNK = 1_000

/** Tweet ID -> author account ID. Throws on any failure. */
export type TweetAuthorLookup = (
  tweetIds: string[],
) => Promise<Map<string, string>>

export interface ArchiveClickHouseManifest {
  archiveUploadId: string
  accountId: string
  tweetIds: string[]
}

export interface ArchiveClickHouseDelivery {
  archive_upload_id: string | number
  account_id: string
  tweet_ids: string[]
  username?: string | null
  storage_path?: string | null
  storage_sha256?: string | null
}

export interface ArchivePolicyCandidate {
  key: string
  accountId: string | null
  username: string | null
  tweetId: string | null
}

export interface ArchivePolicyDecision {
  accountId: string | null
  blocked: boolean
}

export type ArchivePolicyDecisions = Map<string, ArchivePolicyDecision>

export interface ArchiveClickHouseBatch {
  account_observations: Record<string, unknown>[]
  tweet_content_versions: Record<string, unknown>[]
  tweet_engagement_observations: Record<string, unknown>[]
  tweet_analytics_versions: Record<string, unknown>[]
  tweet_archive_provenance: Record<string, unknown>[]
  tweet_mentions: Record<string, unknown>[]
  tweet_relationships: Record<string, unknown>[]
  tweet_media_versions: Record<string, unknown>[]
  tweet_url_versions: Record<string, unknown>[]
}

// Likes and follow edges are written beside, not inside, the tweet batch: the
// canonical queue publisher maps every ArchiveClickHouseBatch table to a
// queue entity and has no likes/follows entity types.
export interface ArchiveClickHouseGraphBatch {
  account_likes: Record<string, unknown>[]
  liked_tweet_versions: Record<string, unknown>[]
  account_follows: Record<string, unknown>[]
}

export interface LockedArchiveDeliveryContext {
  ownerBlocked: boolean
  /**
   * True only when likes/follows delivery is enabled and, under the owner's
   * policy lock, the upload is still a completed upload of this account. A
   * deleted upload must not be re-written by a delayed retry.
   */
  graphEligible?: boolean
  resolvePolicies(
    candidates: ArchivePolicyCandidate[],
  ): Promise<ArchivePolicyDecisions>
  /**
   * Tweet IDs the owner asked to delete (private.member_tweet_deletions),
   * read under the same lock. Must throw when the record cannot be read: the
   * delivery then stays pending instead of re-publishing a deleted tweet.
   */
  resolveDeletedTweetIds(accountId: string): Promise<ReadonlySet<string>>
  markDelivered(): Promise<void>
}

export interface ArchiveDeliveryAttemptOptions {
  delivery: ArchiveClickHouseDelivery
  archive?: any
  loadArchive?: (username: string) => Promise<any>
  withOwnerPolicyLock(
    accountId: string,
    operation: (context: LockedArchiveDeliveryContext) => Promise<void>,
  ): Promise<void>
  sink: Pick<ArchiveClickHouseSink, 'writeBatch'> &
    Partial<Pick<ArchiveClickHouseSink, 'writeGraphBatch'>>
  markPending(errorCode: string): Promise<void>
  now?: () => Date
}

export type ArchiveGraphPurgeReason =
  | 'delete_user_archive'
  | 'delete_single_archive'
  | 'policy_tombstone'

export type ArchiveTweetPurgeReason = 'delete_own_tweets' | 'operator_backfill'

/** A likes/follows row of private.archive_clickhouse_graph_purge. */
export interface ArchiveGraphPurgeRequest {
  id: string | number
  purge_scope: 'account' | 'archive_upload'
  account_id: string
  archive_upload_id: string | number | null
  reason: ArchiveGraphPurgeReason
}

/** A 'tweets' row of private.archive_clickhouse_graph_purge. */
export interface ArchiveTweetPurgeRequest {
  id: string | number
  purge_scope: 'tweets'
  account_id: string
  reason: ArchiveTweetPurgeReason
  /** text[] in PostgreSQL; read as JSON so older schemas still parse. */
  tweet_ids: unknown
}

/**
 * Tombstone these tweets in ClickHouse, but only where the tweet's current
 * owner there is `accountId`: the request is the member's own deletion, and
 * PostgreSQL no longer holds the corpus that could prove ownership.
 */
export interface ArchiveTweetPurgePlan {
  accountId: string
  tweetIds: string[]
  requestId: string
}

export interface ArchiveTweetPurgeResult {
  /** Tweets that were live and owned by the account before this run. */
  tombstoned: number
  /** Liked-tweet copies of the account's tweets blanked by this run. */
  likedTombstoned?: number
}

/**
 * Scraper attribution (tweet ID -> scraper ID) lives in the private ClickHouse
 * database `community_archive_private` (control-panel
 * ops/clickhouse-tweet-attribution). Its rows must go when a member deletes
 * tweets or an account opts out. The purge handlers call this after ClickHouse
 * confirmed the tweet or account purge and before the request is marked
 * completed, so a failure here keeps the request pending and retried.
 */
export type ScraperAttributionPurgeTarget =
  | {
      kind: 'tweets'
      requestId: string
      accountId: string
      tweetIds: string[]
      /** Recorded on the marker; defaults to delete_own_tweets. */
      reason?: ArchiveTweetPurgeReason
    }
  | { kind: 'account'; requestId: string; accountId: string }

/**
 * Call it per request to purge; call prepare() first with every target of a
 * batch to write all purge markers and wait once (see ArchiveAttributionPurger).
 */
export interface ScraperAttributionPurger {
  (target: ScraperAttributionPurgeTarget): Promise<void>
  prepare(targets: ScraperAttributionPurgeTarget[]): Promise<void>
}

function attributionPurger(
  purge: (target: ScraperAttributionPurgeTarget) => Promise<void>,
  prepare: (targets: ScraperAttributionPurgeTarget[]) => Promise<void> = async () => {},
): ScraperAttributionPurger {
  return Object.assign(purge, { prepare })
}

/** The attribution targets of a batch of due purge requests. */
export function attributionTargetsForPurges(
  requests: Array<{
    id: string | number
    purge_scope: string
    account_id: string
    reason: string
    tweet_ids?: unknown
  }>,
): ScraperAttributionPurgeTarget[] {
  const targets: ScraperAttributionPurgeTarget[] = []
  for (const request of requests) {
    if (request.purge_scope === 'account' && request.reason === 'policy_tombstone') {
      const accountId = asUInt64(request.account_id)
      if (accountId) targets.push({ kind: 'account', requestId: String(request.id), accountId })
    } else if (request.purge_scope === 'tweets') {
      try {
        const plan = planArchiveTweetPurge(request as unknown as ArchiveTweetPurgeRequest)
        targets.push({
          kind: 'tweets',
          requestId: plan.requestId,
          accountId: plan.accountId,
          tweetIds: plan.tweetIds,
          reason: request.reason as ArchiveTweetPurgeReason,
        })
      } catch {
        // An invalid request fails in its own attempt.
      }
    }
  }
  return targets
}

export const SCRAPER_ATTRIBUTION_PURGE_FLAG =
  'ARCHIVE_SCRAPER_ATTRIBUTION_PURGE_ENABLED'

const ATTRIBUTION_DATABASE = 'community_archive_private'
const ATTRIBUTION_TABLE = `${ATTRIBUTION_DATABASE}.tweet_scraper_attribution`
const ATTRIBUTION_MARKER_TABLE = `${ATTRIBUTION_DATABASE}.tweet_scraper_attribution_purges`
/**
 * Between writing purge markers and deleting: one 30-second marker refresh in
 * the firehose worker, the writer's 30-second max_execution_time for an
 * insert already in flight, and a margin (control-panel README "Removal").
 */
export const ATTRIBUTION_MARKER_WAIT_MS = 90_000
const ATTRIBUTION_PURGE_TIMEOUT_MS = 300_000

// ClickHouse exception codes that mean the private database is not set up
// (or not granted) rather than a transient failure.
const ATTRIBUTION_SETUP_ERRORS: Record<string, string> = {
  '81': 'attribution_database_missing',
  '60': 'attribution_table_missing',
  '497': 'attribution_access_denied',
  '516': 'attribution_authentication_failed',
}

export interface ArchiveAttributionPurgerOptions {
  analyticsDatabase?: string
  fetchImpl?: typeof fetch
  /** Injectable for tests; production waits ATTRIBUTION_MARKER_WAIT_MS. */
  markerWaitMs?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

type MarkerState = { writtenAt: number } | { errorCode: string }

/**
 * Deletes attribution rows as `ca_attribution_purger`, which may only insert
 * purge markers, ALTER DELETE the attribution table and read its two id
 * columns plus (tweet_id, account_id) of
 * community_archive.tweet_analytics_versions.
 *
 * Order (control-panel README "Removal"): write markers, wait
 * markerWaitMs, then per case count, one synchronous ALTER TABLE ... DELETE
 * (the parts are rewritten, so the bytes are gone when it returns) and a
 * count that must be 0. Markers are written even when nothing matches yet:
 * rows can sit in the firehose worker's KeyDB spool, which a delete cannot
 * reach; the worker drops spooled and live rows a marker covers.
 */
export class ArchiveAttributionPurger {
  private readonly analyticsDatabase: string
  private readonly fetchImpl: typeof fetch
  private readonly markerWaitMs: number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  private readonly markers = new Map<string, MarkerState>()

  constructor(
    private readonly url: string,
    private readonly user: string,
    private readonly password: string,
    options: ArchiveAttributionPurgerOptions = {},
  ) {
    this.analyticsDatabase = options.analyticsDatabase ?? 'community_archive'
    this.fetchImpl = options.fetchImpl ?? fetch
    this.markerWaitMs = Math.max(0, options.markerWaitMs ?? ATTRIBUTION_MARKER_WAIT_MS)
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.now = options.now ?? (() => Date.now())
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(this.analyticsDatabase)) {
      throw new ArchiveClickHouseError('invalid_clickhouse_database')
    }
  }

  private static key(target: ScraperAttributionPurgeTarget): string {
    return target.kind === 'tweets'
      ? `tweets:${target.accountId}:${[...target.tweetIds].sort().join(',')}`
      : `account:${target.accountId}`
  }

  /** The marker insert, exactly as the control-panel README "Removal" gives it. */
  static markerStatement(
    target: ScraperAttributionPurgeTarget,
    analyticsDatabase = 'community_archive',
  ): { query: string; params: Record<string, string> } {
    if (target.kind === 'account') {
      return {
        query: `INSERT INTO ${ATTRIBUTION_MARKER_TABLE} (kind, value, reason) VALUES ('account', toString({account:UInt64}), 'policy_tombstone'), ('scraper', toString({account:UInt64}), 'policy_tombstone')`,
        params: { account: target.accountId },
      }
    }
    // One marker per requested tweet the account authored, so a request
    // cannot mark someone else's tweet.
    return {
      query: `INSERT INTO ${ATTRIBUTION_MARKER_TABLE} (kind, value, reason) SELECT DISTINCT 'tweet', toString(tweet_id), {reason:String} FROM ${analyticsDatabase}.tweet_analytics_versions WHERE account_id = {account:UInt64} AND tweet_id IN {tweets:Array(UInt64)}`,
      params: {
        account: target.accountId,
        tweets: `[${target.tweetIds.join(',')}]`,
        reason: target.reason === 'operator_backfill' ? 'operator_backfill' : 'delete_own_tweets',
      },
    }
  }

  private validate(target: ScraperAttributionPurgeTarget): void {
    if (
      !asUInt64(target.accountId) ||
      (target.kind === 'tweets' && target.tweetIds.some((id) => !asUInt64(id)))
    ) {
      throw new ArchiveClickHouseError('invalid_attribution_purge_request')
    }
  }

  private async writeMarkers(target: ScraperAttributionPurgeTarget): Promise<void> {
    const { query, params } = ArchiveAttributionPurger.markerStatement(target, this.analyticsDatabase)
    try {
      await this.command(query, params)
    } catch (error) {
      const code = error instanceof ArchiveClickHouseError ? error.code : ''
      // A missing database, table, user or grant keeps its own code.
      if (Object.values(ATTRIBUTION_SETUP_ERRORS).includes(code)) throw error
      throw new ArchiveClickHouseError('attribution_marker_insert_failed')
    }
  }

  /**
   * Write markers for every target of a batch, then wait once. Per-target
   * failures are remembered and returned by purge() for that target, which
   * then stays pending; the others proceed. Holds no PostgreSQL transaction
   * or lock: callers run it before any per-request work.
   */
  async prepare(targets: ScraperAttributionPurgeTarget[]): Promise<void> {
    let written = 0
    for (const target of targets) {
      if (target.kind === 'tweets' && target.tweetIds.length === 0) continue
      const key = ArchiveAttributionPurger.key(target)
      if (this.markers.has(key)) continue
      try {
        this.validate(target)
        await this.writeMarkers(target)
        this.markers.set(key, { writtenAt: this.now() })
        written += 1
      } catch (error) {
        this.markers.set(key, {
          errorCode: error instanceof ArchiveClickHouseError
            ? error.code
            : 'attribution_marker_insert_failed',
        })
      }
    }
    if (written > 0) await this.sleep(this.markerWaitMs)
  }

  /** The predicates, exactly as the control-panel README "Removal" lists them. */
  static predicates(
    target: ScraperAttributionPurgeTarget,
    analyticsDatabase = 'community_archive',
  ): Array<{ name: string; predicate: string; params: Record<string, string> }> {
    const authored = (extra: string) =>
      `tweet_id IN (SELECT tweet_id FROM ${analyticsDatabase}.tweet_analytics_versions WHERE account_id = {account:UInt64}${extra})`
    if (target.kind === 'tweets') {
      // (b) only tweets the requesting account authored, so a request cannot
      // remove attribution of someone else's tweets. Independent of the
      // tombstone step's owned set, which is empty on a retry.
      return [{
        name: 'tweets',
        predicate:
          `tweet_id IN {tweets:Array(UInt64)} AND ${authored(' AND tweet_id IN {tweets:Array(UInt64)}')}`,
        params: { account: target.accountId, tweets: `[${target.tweetIds.join(',')}]` },
      }]
    }
    return [
      // (a) every tweet the opted-out account authored.
      { name: 'account', predicate: authored(''), params: { account: target.accountId } },
      // (c) everything the account captured as a scraper (same X account id).
      { name: 'scraper', predicate: 'scraper_user_id = {scraper:String}', params: { scraper: target.accountId } },
    ]
  }

  async purge(target: ScraperAttributionPurgeTarget): Promise<void> {
    this.validate(target)
    if (target.kind === 'tweets' && target.tweetIds.length === 0) return

    // Markers first, unconditionally (rows may be spooled even when the table
    // has none), then wait. A batch prepared them already; otherwise this
    // request writes its own and waits alone.
    const key = ArchiveAttributionPurger.key(target)
    const state = this.markers.get(key)
    this.markers.delete(key)
    if (state && 'errorCode' in state) {
      throw new ArchiveClickHouseError(state.errorCode)
    }
    let writtenAt = state?.writtenAt
    if (writtenAt === undefined) {
      await this.writeMarkers(target)
      writtenAt = this.now()
    }
    const remainingWait = this.markerWaitMs - (this.now() - writtenAt)
    if (remainingWait > 0) await this.sleep(remainingWait)

    for (const step of ArchiveAttributionPurger.predicates(target, this.analyticsDatabase)) {
      const remaining = async () =>
        (await this.command(
          `SELECT count() FROM ${ATTRIBUTION_TABLE} WHERE ${step.predicate}`,
          step.params,
        )).trim()
      if ((await remaining()) === '0') continue
      await this.command(
        `ALTER TABLE ${ATTRIBUTION_TABLE} DELETE WHERE ${step.predicate}
         SETTINGS mutations_sync = 2`,
        step.params,
        ATTRIBUTION_PURGE_TIMEOUT_MS,
      )
      if ((await remaining()) !== '0') {
        throw new ArchiveClickHouseError('attribution_purge_incomplete')
      }
    }
  }

  private async command(
    query: string,
    params: Record<string, string>,
    timeoutMs = 30_000,
  ): Promise<string> {
    const endpoint = new URL(this.url)
    endpoint.searchParams.set('max_execution_time', String(Math.ceil(timeoutMs / 1000)))
    for (const [key, value] of Object.entries(params)) {
      endpoint.searchParams.set(`param_${key}`, value)
    }
    let response: Response
    try {
      response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${this.user}:${this.password}`).toString('base64')}`,
          'Content-Type': 'text/plain; charset=utf-8',
        },
        body: query,
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch {
      throw new ArchiveClickHouseError('attribution_purge_unreachable')
    }
    if (!response.ok) {
      // Never the body: it can echo ids. The exception code says enough.
      const code = response.headers.get('x-clickhouse-exception-code') ?? ''
      throw new ArchiveClickHouseError(
        ATTRIBUTION_SETUP_ERRORS[code] ?? `attribution_purge_http_${response.status}`,
      )
    }
    return response.text()
  }
}

/**
 * The attribution step for the purge handlers. Off (a no-op) unless
 * ARCHIVE_SCRAPER_ATTRIBUTION_PURGE_ENABLED=true. When on it uses its own
 * ClickHouse credentials, ATTRIBUTION_PURGE_CLICKHOUSE_URL, _USER and
 * _PASSWORD (the ca_attribution_purger user; never the processor's sink
 * user). It fails closed: missing credentials, a missing private database or
 * grant, or rows left after the delete keep the request pending.
 */
export function scraperAttributionPurgerFromEnv(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
  options: Pick<ArchiveAttributionPurgerOptions, 'markerWaitMs' | 'sleep' | 'now'> = {},
): ScraperAttributionPurger {
  if (env[SCRAPER_ATTRIBUTION_PURGE_FLAG] !== 'true') {
    return attributionPurger(async () => {})
  }
  const url = env.ATTRIBUTION_PURGE_CLICKHOUSE_URL
  const user = env.ATTRIBUTION_PURGE_CLICKHOUSE_USER
  const password = env.ATTRIBUTION_PURGE_CLICKHOUSE_PASSWORD
  if (!url || !user || !password) {
    return attributionPurger(async () => {
      throw new ArchiveClickHouseError('attribution_purge_unconfigured')
    })
  }
  const purger = new ArchiveAttributionPurger(url, user, password, {
    ...options,
    analyticsDatabase: env.CLICKHOUSE_DATABASE || 'community_archive',
    fetchImpl,
  })
  return attributionPurger(
    (target) => purger.purge(target),
    (targets) => purger.prepare(targets),
  )
}

/**
 * Tweet purges back off exponentially (5 minutes doubling, capped at 6 hours)
 * and stop after ARCHIVE_TWEET_PURGE_MAX_ATTEMPTS, about a day of retries,
 * in the 'failed' state. Failed rows stay counted by
 * private.community_archive_monitoring_graph_purge(), so the purge-age alert
 * keeps firing until an operator requeues or resolves them.
 */
export const ARCHIVE_TWEET_PURGE_MAX_ATTEMPTS = 10
const TWEET_PURGE_BASE_DELAY_SECONDS = 300
const TWEET_PURGE_MAX_DELAY_SECONDS = 6 * 60 * 60

export function nextTweetPurgeRetry(
  previousAttempts: number,
): { state: 'pending'; delaySeconds: number } | { state: 'failed' } {
  const attempts = Math.max(0, Math.floor(previousAttempts || 0)) + 1
  if (attempts >= ARCHIVE_TWEET_PURGE_MAX_ATTEMPTS) return { state: 'failed' }
  return {
    state: 'pending',
    delaySeconds: Math.min(
      TWEET_PURGE_MAX_DELAY_SECONDS,
      TWEET_PURGE_BASE_DELAY_SECONDS * 2 ** (attempts - 1),
    ),
  }
}

export interface ArchiveTweetPurgeAttemptOptions {
  request: ArchiveTweetPurgeRequest
  sink: Pick<ArchiveClickHouseSink, 'tombstoneTweets' | 'tweetsWithoutOtherAuthors'>
  /** See ScraperAttributionPurger. Omitted: nothing to remove. */
  purgeScraperAttribution?: (target: ScraperAttributionPurgeTarget) => Promise<void>
  markCompleted(): Promise<void>
  markPending(errorCode: string): Promise<void>
}

export type ArchiveTweetPurgeAttemptResult =
  | { status: 'completed'; tombstoned: number; notOwned: number }
  | { status: 'pending'; errorCode: string }

/** What one purge removes from ClickHouse, resolved from current state. */
export interface ArchiveGraphPurgePlan {
  accountId: string
  /** Remove only this upload's rows (delete_single_archive). */
  archiveUploadId: string | null
  /** Account scope: keep rows from these still-existing uploads. */
  keepUploadIds: string[]
  /**
   * Account scope: never touch uploads created after the state was read.
   * This is the upload ID sequence's high-water mark (never MAX(id), which
   * drops when the purged deletion removed the newest uploads), so a
   * re-upload delivered while the ClickHouse mutation runs stays intact.
   */
  maxUploadId: string
  /** Opt-out: also tombstone liked-tweet text authored by the account. */
  purgeLikedTweetAuthor: boolean
  requestId: string
}

/**
 * PostgreSQL state for one purge, read in a short transaction holding the
 * account policy lock and released before any ClickHouse work: holding the
 * lock across a mutation would make that account's opt-out wait and fail
 * under the API's lock_timeout. Taking the lock still orders the read after
 * any delivery that is writing this account's rows.
 */
export interface ArchiveGraphPurgeState {
  /** False when an earlier duplicate already completed this request. */
  requestPending: boolean
  existingUploadIds: string[]
  ownerBlocked: boolean
  maxUploadId: string
  /**
   * Other pending requests with the same scope, account, upload and reason,
   * read before the upload state, so this run covers every deletion they
   * stand for. Completing them with this one bounds the queue.
   */
  coveredRequestIds: string[]
}

export interface ArchiveGraphPurgeAttemptOptions {
  request: ArchiveGraphPurgeRequest
  readStateUnderPolicyLock(accountId: string): Promise<ArchiveGraphPurgeState>
  sink: Pick<ArchiveClickHouseSink, 'purgeGraph'>
  /** See ScraperAttributionPurger; called for opt-outs only. */
  purgeScraperAttribution?: (target: ScraperAttributionPurgeTarget) => Promise<void>
  markCompleted(requestIds: string[]): Promise<void>
  markPending(errorCode: string): Promise<void>
}

export type ArchiveDeliveryAttemptResult =
  | { status: 'delivered' }
  | { status: 'pending'; errorCode: string }

export type ArchiveGraphPurgeAttemptResult =
  | { status: 'completed' }
  | { status: 'pending'; errorCode: string }

export class ArchiveClickHouseError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'ArchiveClickHouseError'
  }
}

function asUInt64(value: unknown): string | null {
  if (
    typeof value !== 'string' &&
    typeof value !== 'number' &&
    typeof value !== 'bigint'
  ) {
    return null
  }
  const normalized = String(value).trim()
  if (!UINT64_PATTERN.test(normalized)) return null
  try {
    if (BigInt(normalized) > MAX_UINT64) return null
  } catch {
    return null
  }
  return normalized
}

function asUsername(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  return TWITTER_USERNAME_PATTERN.test(normalized) ? normalized : null
}

function cleanText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
}

function nonnegativeInteger(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) return 0
  return Math.trunc(number)
}

function nullableDate(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function eventPrefix(manifest: ArchiveClickHouseManifest): string {
  return `archive:${manifest.archiveUploadId}`
}

function candidateKey(
  accountId: string | null,
  username: string | null,
  tweetId: string | null,
): string {
  return `${accountId ?? ''}|${username?.toLowerCase() ?? ''}|${tweetId ?? ''}`
}

function quoteTarget(
  url: unknown,
): { tweetId: string; username: string | null } | null {
  if (typeof url !== 'string') return null
  const match = url.match(
    /(?:twitter\.com|x\.com)\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/i,
  )
  const tweetId = asUInt64(match?.[2])
  if (!tweetId) return null
  return { tweetId, username: asUsername(match?.[1]) }
}

function retweetTarget(
  tweet: any,
): { tweetId: string; username: string | null } | null {
  const tweetId = asUInt64(
    tweet?.retweeted_status_id_str ??
      tweet?.retweeted_status_id ??
      tweet?.retweeted_status?.id_str,
  )
  if (!tweetId) return null
  const username = asUsername(
    typeof tweet?.full_text === 'string'
      ? tweet.full_text.match(/^RT @([A-Za-z0-9_]{1,15}):/)?.[1]
      : null,
  )
  return { tweetId, username }
}

export function createArchiveClickHouseManifest(
  archive: any,
  archiveUploadId: string | number,
): ArchiveClickHouseManifest {
  const accountId = asUInt64(archive?.account?.[0]?.account?.accountId)
  const normalizedUploadId = asUInt64(archiveUploadId)
  if (!accountId || !normalizedUploadId) {
    throw new ArchiveClickHouseError('invalid_archive_identity')
  }

  const tweetIds = new Set<string>()
  for (const record of archive?.tweets ?? []) {
    const tweetId = asUInt64(record?.tweet?.id_str ?? record?.tweet?.id)
    if (tweetId) tweetIds.add(tweetId)
  }

  return {
    archiveUploadId: normalizedUploadId,
    accountId,
    tweetIds: [...tweetIds].sort((left, right) =>
      BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0,
    ),
  }
}

/**
 * The manifest without the tweets its owner asked to delete. The batch
 * builders write only manifest tweets, so a deleted tweet in a re-uploaded
 * archive produces no row at all (content, engagement, analytics, provenance,
 * mentions, URLs, media, relationships). Every archive tweet is authored by
 * the manifest's account, so the owner's own deletion records are the
 * complete per-tweet policy here.
 */
export function withoutMemberDeletedTweets(
  manifest: ArchiveClickHouseManifest,
  deletedTweetIds: ReadonlySet<string>,
): ArchiveClickHouseManifest {
  if (deletedTweetIds.size === 0) return manifest
  return {
    ...manifest,
    tweetIds: manifest.tweetIds.filter((tweetId) => !deletedTweetIds.has(tweetId)),
  }
}

export function collectArchivePolicyCandidates(
  archive: any,
): ArchivePolicyCandidate[] {
  const candidates = new Map<string, ArchivePolicyCandidate>()
  const add = (
    accountIdValue: unknown,
    usernameValue: unknown,
    tweetIdValue: unknown,
  ) => {
    const accountId = asUInt64(accountIdValue)
    const username = asUsername(usernameValue)
    const tweetId = asUInt64(tweetIdValue)
    if (!accountId && !username && !tweetId) return
    const key = candidateKey(accountId, username, tweetId)
    candidates.set(key, { key, accountId, username, tweetId })
  }

  for (const record of archive?.tweets ?? []) {
    const tweet = record?.tweet
    if (!tweet) continue

    for (const mention of tweet.entities?.user_mentions ?? []) {
      add(mention?.id_str ?? mention?.id, mention?.screen_name, null)
    }

    add(
      tweet.in_reply_to_user_id_str ?? tweet.in_reply_to_user_id,
      tweet.in_reply_to_screen_name,
      tweet.in_reply_to_status_id_str ?? tweet.in_reply_to_status_id,
    )

    for (const url of tweet.entities?.urls ?? []) {
      const target = quoteTarget(url?.expanded_url)
      if (target) add(null, target.username, target.tweetId)
    }

    const target = retweetTarget(tweet)
    if (target) add(null, target.username, target.tweetId)
  }

  return [...candidates.values()]
}

function emptyBatch(): ArchiveClickHouseBatch {
  return {
    account_observations: [],
    tweet_content_versions: [],
    tweet_engagement_observations: [],
    tweet_analytics_versions: [],
    tweet_archive_provenance: [],
    tweet_mentions: [],
    tweet_relationships: [],
    tweet_media_versions: [],
    tweet_url_versions: [],
  }
}

function addAccountTombstone(
  batch: ArchiveClickHouseBatch,
  manifest: ArchiveClickHouseManifest,
  accountId: string,
  observedAt: string,
  suffix: string,
): void {
  batch.account_observations.push({
    account_id: accountId,
    is_tombstone: 1,
    username: '',
    account_display_name: '',
    account_created_at: null,
    num_tweets: null,
    num_following: null,
    num_followers: null,
    num_likes: null,
    bio: null,
    website: null,
    location: null,
    avatar_media_url: null,
    header_media_url: null,
    source: ARCHIVE_CLICKHOUSE_TOMBSTONE_SOURCE,
    event_id: `${eventPrefix(manifest)}:tombstone:account:${suffix}:${accountId}`,
    observed_at: observedAt,
  })
}

function addTweetTombstone(
  batch: ArchiveClickHouseBatch,
  manifest: ArchiveClickHouseManifest,
  tweetId: string,
  accountId: string | null,
  observedAt: string,
  suffix: string,
): void {
  const content = {
    tweet_id: tweetId,
    account_id: accountId ?? '0',
    is_tombstone: 1,
    created_at: EPOCH,
    full_text: '',
    reply_to_tweet_id: null,
    reply_to_user_id: null,
    reply_to_username: null,
    source: ARCHIVE_CLICKHOUSE_TOMBSTONE_SOURCE,
    event_id: `${eventPrefix(manifest)}:tombstone:tweet:${suffix}:${tweetId}`,
    observed_at: observedAt,
  }
  batch.tweet_content_versions.push(content)
  batch.tweet_analytics_versions.push({
    ...content,
    favorite_count: 0,
    retweet_count: 0,
  })
}

export function buildArchiveTombstoneBatch(
  manifest: ArchiveClickHouseManifest,
  observedAt = new Date().toISOString(),
): ArchiveClickHouseBatch {
  const batch = emptyBatch()
  addAccountTombstone(batch, manifest, manifest.accountId, observedAt, 'owner')
  for (const tweetId of manifest.tweetIds) {
    addTweetTombstone(
      batch,
      manifest,
      tweetId,
      manifest.accountId,
      observedAt,
      'owner',
    )
    batch.tweet_archive_provenance.push({
      tweet_id: tweetId,
      archive_upload_id: manifest.archiveUploadId,
      source: ARCHIVE_CLICKHOUSE_TOMBSTONE_SOURCE,
      event_id: `${eventPrefix(manifest)}:provenance:${tweetId}`,
      observed_at: observedAt,
    })
  }
  return deduplicateBatch(batch)
}

function decisionFor(
  decisions: ArchivePolicyDecisions,
  accountIdValue: unknown,
  usernameValue: unknown,
  tweetIdValue: unknown,
): ArchivePolicyDecision {
  const accountId = asUInt64(accountIdValue)
  const username = asUsername(usernameValue)
  const tweetId = asUInt64(tweetIdValue)
  return (
    decisions.get(candidateKey(accountId, username, tweetId)) ?? {
      accountId,
      blocked: false,
    }
  )
}

function addBlockedTarget(
  batch: ArchiveClickHouseBatch,
  manifest: ArchiveClickHouseManifest,
  decision: ArchivePolicyDecision,
  tweetId: string | null,
  observedAt: string,
): void {
  if (!decision.blocked) return
  if (decision.accountId) {
    addAccountTombstone(
      batch,
      manifest,
      decision.accountId,
      observedAt,
      'target',
    )
  }
  if (tweetId) {
    addTweetTombstone(
      batch,
      manifest,
      tweetId,
      decision.accountId,
      observedAt,
      'target',
    )
  }
}

export function buildArchiveClickHouseBatch(
  archive: any,
  manifest: ArchiveClickHouseManifest,
  decisions: ArchivePolicyDecisions,
  observedAt = new Date().toISOString(),
): ArchiveClickHouseBatch {
  return buildArchiveClickHouseBatchSlice(
    archive,
    manifest,
    decisions,
    observedAt,
    archive?.tweets ?? [],
    true,
    new Set(manifest.tweetIds),
  )
}

/** Tweets per ClickHouse/canonical batch; bounds memory for large archives. */
export const ARCHIVE_BATCH_TWEETS = 5_000

/**
 * The same rows as buildArchiveClickHouseBatch, split into batches of at most
 * `tweetsPerBatch` tweets so a large archive never materializes every row at
 * once. The account observation is in the first batch. Rows that several
 * tweets share (a blocked target's tombstone, say) can appear in more than one
 * batch with the same event_id; ClickHouse and the canonical ingest already
 * tolerate that, as every delivery retry rewrites the whole upload.
 */
export function* buildArchiveClickHouseBatches(
  archive: any,
  manifest: ArchiveClickHouseManifest,
  decisions: ArchivePolicyDecisions,
  observedAt = new Date().toISOString(),
  tweetsPerBatch = ARCHIVE_BATCH_TWEETS,
): Generator<ArchiveClickHouseBatch> {
  const tweets: any[] = archive?.tweets ?? []
  const manifestTweetIds = new Set(manifest.tweetIds)
  let start = 0
  do {
    yield buildArchiveClickHouseBatchSlice(
      archive,
      manifest,
      decisions,
      observedAt,
      tweets.slice(start, start + tweetsPerBatch),
      start === 0,
      manifestTweetIds,
    )
    start += tweetsPerBatch
  } while (start < tweets.length)
}

function buildArchiveClickHouseBatchSlice(
  archive: any,
  manifest: ArchiveClickHouseManifest,
  decisions: ArchivePolicyDecisions,
  observedAt: string,
  tweets: any[],
  includeAccount: boolean,
  manifestTweetIds: Set<string>,
): ArchiveClickHouseBatch {
  const account = archive?.account?.[0]?.account
  if (asUInt64(account?.accountId) !== manifest.accountId) {
    throw new ArchiveClickHouseError('archive_owner_mismatch')
  }

  const batch = emptyBatch()
  const profile = archive?.profile?.[0]?.profile
  if (includeAccount) batch.account_observations.push({
    account_id: manifest.accountId,
    is_tombstone: 0,
    username: asUsername(account?.username) ?? '',
    account_display_name: cleanText(account?.accountDisplayName),
    account_created_at: nullableDate(account?.createdAt),
    num_tweets: (archive?.tweets ?? []).length,
    num_following: (archive?.following ?? []).length,
    num_followers: (archive?.follower ?? []).length,
    num_likes: (archive?.like ?? []).length,
    bio: cleanText(profile?.description?.bio) || null,
    website: cleanText(profile?.description?.website) || null,
    location: cleanText(profile?.description?.location) || null,
    avatar_media_url: cleanText(profile?.avatarMediaUrl) || null,
    header_media_url: cleanText(profile?.headerMediaUrl) || null,
    source: ARCHIVE_CLICKHOUSE_SOURCE,
    event_id: `${eventPrefix(manifest)}:account:${manifest.accountId}`,
    observed_at: observedAt,
  })

  for (const record of tweets) {
    const tweet = record?.tweet
    const tweetId = asUInt64(tweet?.id_str ?? tweet?.id)
    if (!tweetId || !manifestTweetIds.has(tweetId)) continue

    const replyTweetId = asUInt64(
      tweet?.in_reply_to_status_id_str ?? tweet?.in_reply_to_status_id,
    )
    const replyAccountId = asUInt64(
      tweet?.in_reply_to_user_id_str ?? tweet?.in_reply_to_user_id,
    )
    const replyUsername = asUsername(tweet?.in_reply_to_screen_name)
    const replyDecision = decisionFor(
      decisions,
      replyAccountId,
      replyUsername,
      replyTweetId,
    )
    addBlockedTarget(batch, manifest, replyDecision, replyTweetId, observedAt)

    const retweet = retweetTarget(tweet)
    const retweetDecision = retweet
      ? decisionFor(decisions, null, retweet.username, retweet.tweetId)
      : { accountId: null, blocked: false }
    if (retweet) {
      addBlockedTarget(
        batch,
        manifest,
        retweetDecision,
        retweet.tweetId,
        observedAt,
      )
    }

    // A Twitter archive's RT text is a copy of the target author's content.
    // Keep the allowed retweet record and edge, but never duplicate a blocked
    // target's text into the allowed author's row.
    const fullText = retweetDecision.blocked ? '' : cleanText(tweet?.full_text)
    const createdAt = nullableDate(tweet?.created_at) ?? EPOCH
    const tweetEventId = `${eventPrefix(manifest)}:tweet:${tweetId}`
    const content = {
      tweet_id: tweetId,
      account_id: manifest.accountId,
      is_tombstone: 0,
      created_at: createdAt,
      full_text: fullText,
      reply_to_tweet_id: replyTweetId,
      reply_to_user_id: replyAccountId,
      // The stable target IDs preserve the reply; usernames are deliberately
      // not duplicated into ClickHouse.
      reply_to_username: null,
      source: ARCHIVE_CLICKHOUSE_SOURCE,
      event_id: tweetEventId,
      observed_at: observedAt,
    }
    batch.tweet_content_versions.push(content)
    batch.tweet_engagement_observations.push({
      tweet_id: tweetId,
      favorite_count: nonnegativeInteger(tweet?.favorite_count),
      retweet_count: nonnegativeInteger(tweet?.retweet_count),
      source: ARCHIVE_CLICKHOUSE_SOURCE,
      event_id: tweetEventId,
      observed_at: observedAt,
    })
    batch.tweet_analytics_versions.push({
      ...content,
      favorite_count: nonnegativeInteger(tweet?.favorite_count),
      retweet_count: nonnegativeInteger(tweet?.retweet_count),
    })
    batch.tweet_archive_provenance.push({
      tweet_id: tweetId,
      archive_upload_id: manifest.archiveUploadId,
      source: ARCHIVE_CLICKHOUSE_SOURCE,
      event_id: `${eventPrefix(manifest)}:provenance:${tweetId}`,
      observed_at: observedAt,
    })

    if (replyTweetId) {
      batch.tweet_relationships.push({
        tweet_id: tweetId,
        relationship_type: 'reply',
        related_tweet_id: replyTweetId,
        source: ARCHIVE_CLICKHOUSE_SOURCE,
        event_id: `${eventPrefix(manifest)}:reply:${tweetId}:${replyTweetId}`,
        observed_at: observedAt,
      })
    }

    for (const mention of tweet?.entities?.user_mentions ?? []) {
      const mentionedAccountId = asUInt64(mention?.id_str ?? mention?.id)
      if (!mentionedAccountId) continue
      const mentionDecision = decisionFor(
        decisions,
        mentionedAccountId,
        mention?.screen_name,
        null,
      )
      addBlockedTarget(batch, manifest, mentionDecision, null, observedAt)
      batch.tweet_mentions.push({
        tweet_id: tweetId,
        mentioned_account_id: mentionedAccountId,
        source: ARCHIVE_CLICKHOUSE_SOURCE,
        event_id: `${eventPrefix(manifest)}:mention:${tweetId}:${mentionedAccountId}`,
        observed_at: observedAt,
      })
    }

    for (const url of tweet?.entities?.urls ?? []) {
      const quoted = quoteTarget(url?.expanded_url)
      if (quoted) {
        const quoteDecision = decisionFor(
          decisions,
          null,
          quoted.username,
          quoted.tweetId,
        )
        addBlockedTarget(
          batch,
          manifest,
          quoteDecision,
          quoted.tweetId,
          observedAt,
        )
        batch.tweet_relationships.push({
          tweet_id: tweetId,
          relationship_type: 'quote',
          related_tweet_id: quoted.tweetId,
          source: ARCHIVE_CLICKHOUSE_SOURCE,
          event_id: `${eventPrefix(manifest)}:quote:${tweetId}:${quoted.tweetId}`,
          observed_at: observedAt,
        })
        // The stable relationship replaces the content-bearing URL metadata
        // when its target author is blocked.
        if (quoteDecision.blocked) continue
      }

      const urlValue = cleanText(url?.url)
      if (!urlValue) continue
      batch.tweet_url_versions.push({
        tweet_id: tweetId,
        url: urlValue,
        expanded_url: cleanText(url?.expanded_url) || null,
        display_url: cleanText(url?.display_url),
        source: ARCHIVE_CLICKHOUSE_SOURCE,
        event_id: `${eventPrefix(manifest)}:url:${tweetId}:${urlValue}`,
        observed_at: observedAt,
      })
    }

    for (const media of getArchiveTweetMedia(tweet ?? {})) {
      const mediaId = asUInt64(media?.id_str ?? media?.id)
      const mediaUrl = cleanText(media?.media_url_https ?? media?.media_url)
      if (!mediaId || !mediaUrl) continue
      batch.tweet_media_versions.push({
        media_id: mediaId,
        tweet_id: tweetId,
        media_type: cleanText(media?.type),
        media_url: mediaUrl,
        width: nonnegativeInteger(media?.sizes?.large?.w) || null,
        height: nonnegativeInteger(media?.sizes?.large?.h) || null,
        source: ARCHIVE_CLICKHOUSE_SOURCE,
        event_id: `${eventPrefix(manifest)}:media:${mediaId}`,
        observed_at: observedAt,
      })
    }

    if (retweet) {
      batch.tweet_relationships.push({
        tweet_id: tweetId,
        relationship_type: 'retweet',
        related_tweet_id: retweet.tweetId,
        source: ARCHIVE_CLICKHOUSE_SOURCE,
        event_id: `${eventPrefix(manifest)}:retweet:${tweetId}:${retweet.tweetId}`,
        observed_at: observedAt,
      })
    }
  }

  return deduplicateBatch(batch)
}

function deduplicateBatch<T extends object>(batch: T): T {
  return Object.fromEntries(
    Object.entries(batch).map(([table, rows]) => {
      const byEvent = new Map<string, Record<string, unknown>>()
      for (const row of rows as Record<string, unknown>[]) {
        byEvent.set(String(row.event_id), row)
      }
      return [table, [...byEvent.values()]]
    }),
  ) as unknown as T
}

/**
 * Likes and follow edges from the archive owner's like.js, follower.js and
 * following.js, mirroring the PostgreSQL processor. Liked tweets are written
 * as content-free tombstones exactly as the processor upserts
 * public.liked_tweets, so a new upload never re-publishes third-party text.
 * Targets keep their stable IDs; the owner policy check happens before this.
 */
/** Likes per graph batch; follows go in one final batch. */
export const ARCHIVE_GRAPH_BATCH_LIKES = 50_000

/**
 * buildArchiveGraphBatch in bounded pieces: likes in slices, then the follow
 * edges. Duplicate likes split across slices repeat the same event_id, which
 * the graph tables already tolerate on delivery retries.
 */
export function* buildArchiveGraphBatches(
  archive: any,
  manifest: ArchiveClickHouseManifest,
  observedAt = new Date().toISOString(),
  likesPerBatch = ARCHIVE_GRAPH_BATCH_LIKES,
): Generator<ArchiveClickHouseGraphBatch> {
  const likes: any[] = archive?.like ?? []
  const view = { account: archive?.account, like: [], follower: [], following: [] }
  for (let start = 0; start < likes.length; start += likesPerBatch) {
    yield buildArchiveGraphBatch(
      { ...view, like: likes.slice(start, start + likesPerBatch) },
      manifest,
      observedAt,
    )
  }
  yield buildArchiveGraphBatch(
    { ...view, follower: archive?.follower ?? [], following: archive?.following ?? [] },
    manifest,
    observedAt,
  )
}

export function buildArchiveGraphBatch(
  archive: any,
  manifest: ArchiveClickHouseManifest,
  observedAt = new Date().toISOString(),
): ArchiveClickHouseGraphBatch {
  if (asUInt64(archive?.account?.[0]?.account?.accountId) !== manifest.accountId) {
    throw new ArchiveClickHouseError('archive_owner_mismatch')
  }
  const prefix = eventPrefix(manifest)
  const batch: ArchiveClickHouseGraphBatch = {
    account_likes: [],
    liked_tweet_versions: [],
    account_follows: [],
  }

  for (const record of archive?.like ?? []) {
    const likedTweetId = asUInt64(record?.like?.tweetId)
    if (!likedTweetId) continue
    batch.account_likes.push({
      account_id: manifest.accountId,
      liked_tweet_id: likedTweetId,
      archive_upload_id: manifest.archiveUploadId,
      is_tombstone: 0,
      source: ARCHIVE_CLICKHOUSE_SOURCE,
      event_id: `${prefix}:like:${likedTweetId}`,
      observed_at: observedAt,
    })
    batch.liked_tweet_versions.push({
      tweet_id: likedTweetId,
      author_account_id: null,
      full_text: '',
      is_tombstone: 1,
      source: ARCHIVE_CLICKHOUSE_SOURCE,
      event_id: `${prefix}:liked_tweet:${likedTweetId}`,
      observed_at: observedAt,
    })
  }

  const follows: [direction: 'follower' | 'following', records: any[], key: string][] = [
    ['follower', archive?.follower ?? [], 'follower'],
    ['following', archive?.following ?? [], 'following'],
  ]
  for (const [direction, records, key] of follows) {
    for (const record of records) {
      const relatedAccountId = asUInt64(record?.[key]?.accountId)
      if (!relatedAccountId) continue
      batch.account_follows.push({
        account_id: manifest.accountId,
        direction,
        related_account_id: relatedAccountId,
        archive_upload_id: manifest.archiveUploadId,
        is_tombstone: 0,
        source: ARCHIVE_CLICKHOUSE_SOURCE,
        event_id: `${prefix}:${direction}:${relatedAccountId}`,
        observed_at: observedAt,
      })
    }
  }

  return deduplicateBatch(batch)
}

/**
 * Resolve a queued purge into ClickHouse predicates under the policy lock.
 * Plans depend only on current PostgreSQL state, so replaying an old request
 * (for example after a backfill) never removes rows that are still valid.
 */
export function planArchiveGraphPurge(
  request: ArchiveGraphPurgeRequest,
  state: Pick<ArchiveGraphPurgeState, 'existingUploadIds' | 'ownerBlocked' | 'maxUploadId'>,
): ArchiveGraphPurgePlan {
  const accountId = asUInt64(request.account_id)
  const requestId = asUInt64(request.id)
  const maxUploadId = asUInt64(state.maxUploadId)
  if (!accountId || !requestId || !maxUploadId) {
    throw new ArchiveClickHouseError('invalid_graph_purge_request')
  }
  const ownerBlocked = state.ownerBlocked
  const existing = state.existingUploadIds
    .map(asUInt64)
    .filter((value): value is string => Boolean(value))
  if (request.purge_scope === 'archive_upload') {
    const archiveUploadId = asUInt64(request.archive_upload_id)
    if (!archiveUploadId || request.reason !== 'delete_single_archive') {
      throw new ArchiveClickHouseError('invalid_graph_purge_request')
    }
    return {
      accountId,
      archiveUploadId,
      keepUploadIds: [],
      maxUploadId,
      purgeLikedTweetAuthor: false,
      requestId,
    }
  }
  if (request.purge_scope !== 'account') {
    throw new ArchiveClickHouseError('invalid_graph_purge_request')
  }
  if (request.reason === 'policy_tombstone') {
    // A blocked account keeps nothing. tombstone_policy_account deleted every
    // upload it had, so after a later opt-in only newer uploads remain.
    return {
      accountId,
      archiveUploadId: null,
      keepUploadIds: ownerBlocked ? [] : existing,
      maxUploadId,
      purgeLikedTweetAuthor: true,
      requestId,
    }
  }
  if (request.reason !== 'delete_user_archive') {
    throw new ArchiveClickHouseError('invalid_graph_purge_request')
  }
  // Uploads created after the deletion belong to a new upload and stay.
  return {
    accountId,
    archiveUploadId: null,
    keepUploadIds: existing,
    maxUploadId,
    purgeLikedTweetAuthor: false,
    requestId,
  }
}

export async function attemptArchiveGraphPurge(
  options: ArchiveGraphPurgeAttemptOptions,
): Promise<ArchiveGraphPurgeAttemptResult> {
  const accountId = asUInt64(options.request.account_id)
  if (!accountId) {
    const errorCode = 'invalid_graph_purge_request'
    await options.markPending(errorCode)
    return { status: 'pending', errorCode }
  }
  try {
    const state = await options.readStateUnderPolicyLock(accountId)
    if (!state.requestPending) return { status: 'completed' }
    const plan = planArchiveGraphPurge(options.request, state)
    await options.sink.purgeGraph(plan)
    if (plan.purgeLikedTweetAuthor && options.purgeScraperAttribution) {
      // An opt-out: the account's attribution rows go too.
      await options.purgeScraperAttribution({
        kind: 'account',
        requestId: plan.requestId,
        accountId: plan.accountId,
      })
    }
    await options.markCompleted([plan.requestId, ...state.coveredRequestIds])
    return { status: 'completed' }
  } catch (error) {
    const errorCode = error instanceof ArchiveClickHouseError
      ? error.code
      : 'archive_clickhouse_graph_purge_failed'
    await options.markPending(errorCode)
    return { status: 'pending', errorCode }
  }
}

/** Validate a queued tweet purge; never trust the row's shape. */
export function planArchiveTweetPurge(
  request: ArchiveTweetPurgeRequest,
): ArchiveTweetPurgePlan {
  const accountId = asUInt64(request.account_id)
  const requestId = asUInt64(request.id)
  const rawIds = Array.isArray(request.tweet_ids) ? request.tweet_ids : []
  const tweetIds = rawIds.map(asUInt64)
  if (
    !accountId ||
    !requestId ||
    request.purge_scope !== 'tweets' ||
    (request.reason !== 'delete_own_tweets' &&
      request.reason !== 'operator_backfill') ||
    tweetIds.length === 0 ||
    tweetIds.length > ARCHIVE_TWEET_PURGE_MAX_IDS ||
    tweetIds.some((value) => value === null)
  ) {
    throw new ArchiveClickHouseError('invalid_tweet_purge_request')
  }
  return {
    accountId,
    tweetIds: Array.from(new Set(tweetIds as string[])).sort(),
    requestId,
  }
}

/**
 * The plan narrowed to the tweets no other account is seen as the author of
 * (ArchiveClickHouseSink.tweetsWithoutOtherAuthors). delete_own_tweets accepts
 * IDs PostgreSQL cannot check, and an archive can contain another member's
 * tweet with the uploader's account on its newest version, so the newest
 * version alone does not prove authorship: without this, member A could
 * tombstone (and, through tweet_current, unserve) member B's tweet. Nothing
 * is tombstoned, blanked or unattributed for the other IDs; the request
 * completes without action for them.
 */
export async function ownedTweetPurgePlan(
  sink: Pick<ArchiveClickHouseSink, 'tweetsWithoutOtherAuthors'>,
  plan: ArchiveTweetPurgePlan,
): Promise<{ plan: ArchiveTweetPurgePlan; notOwned: number }> {
  const owned = new Set(await sink.tweetsWithoutOtherAuthors(plan.accountId, plan.tweetIds))
  const tweetIds = plan.tweetIds.filter((id) => owned.has(id))
  return { plan: { ...plan, tweetIds }, notOwned: plan.tweetIds.length - tweetIds.length }
}

export async function attemptArchiveTweetPurge(
  options: ArchiveTweetPurgeAttemptOptions,
): Promise<ArchiveTweetPurgeAttemptResult> {
  try {
    const { plan, notOwned } = await ownedTweetPurgePlan(
      options.sink,
      planArchiveTweetPurge(options.request),
    )
    if (plan.tweetIds.length === 0) {
      await options.markCompleted()
      return { status: 'completed', tombstoned: 0, notOwned }
    }
    const result = await options.sink.tombstoneTweets(plan)
    if (options.purgeScraperAttribution) {
      await options.purgeScraperAttribution({
        kind: 'tweets',
        requestId: plan.requestId,
        accountId: plan.accountId,
        tweetIds: plan.tweetIds,
        reason: options.request.reason,
      })
    }
    await options.markCompleted()
    return { status: 'completed', tombstoned: result.tombstoned, notOwned }
  } catch (error) {
    const errorCode = error instanceof ArchiveClickHouseError
      ? error.code
      : 'archive_clickhouse_tweet_purge_failed'
    await options.markPending(errorCode)
    return { status: 'pending', errorCode }
  }
}

export function safeArchiveClickHouseErrorCode(error: unknown): string {
  if (error instanceof ArchiveClickHouseError) return error.code
  return 'archive_clickhouse_delivery_failed'
}

export async function attemptArchiveClickHouseDelivery(
  options: ArchiveDeliveryAttemptOptions,
): Promise<ArchiveDeliveryAttemptResult> {
  const manifest: ArchiveClickHouseManifest = {
    archiveUploadId: asUInt64(options.delivery.archive_upload_id) ?? '',
    accountId: asUInt64(options.delivery.account_id) ?? '',
    tweetIds: (options.delivery.tweet_ids ?? [])
      .map(asUInt64)
      .filter((value): value is string => Boolean(value)),
  }
  if (!manifest.archiveUploadId || !manifest.accountId) {
    const errorCode = 'invalid_delivery_manifest'
    await options.markPending(errorCode)
    return { status: 'pending', errorCode }
  }

  try {
    await options.withOwnerPolicyLock(manifest.accountId, async (context) => {
      const observedAt = (options.now ?? (() => new Date()))().toISOString()
      let batches: Iterable<ArchiveClickHouseBatch>
      let graphBatches: Iterable<ArchiveClickHouseGraphBatch> | null = null
      if (context.ownerBlocked) {
        // An opted-out owner contributes no likes or follow edges; the
        // policy purge removes anything delivered before the opt-out.
        batches = [buildArchiveTombstoneBatch(manifest, observedAt)]
      } else {
        const archive =
          options.archive ??
          (options.delivery.username && options.loadArchive
            ? await options.loadArchive(options.delivery.username)
            : null)
        if (!archive) {
          throw new ArchiveClickHouseError('archive_source_unavailable')
        }
        const archiveManifest = createArchiveClickHouseManifest(
          archive,
          manifest.archiveUploadId,
        )
        if (
          archiveManifest.accountId !== manifest.accountId ||
          archiveManifest.tweetIds.join(',') !== manifest.tweetIds.join(',')
        ) {
          throw new ArchiveClickHouseError('archive_manifest_mismatch')
        }
        // A tweet the owner deleted is never written again, whichever upload
        // carries it. A failed read throws, so the delivery stays pending.
        const deletedTweetIds = await context.resolveDeletedTweetIds(
          manifest.accountId,
        )
        const candidates = collectArchivePolicyCandidates(archive)
        const decisions = await context.resolvePolicies(candidates)
        batches = buildArchiveClickHouseBatches(
          archive,
          withoutMemberDeletedTweets(manifest, deletedTweetIds),
          decisions,
          observedAt,
        )
        if (context.graphEligible) {
          graphBatches = buildArchiveGraphBatches(archive, manifest, observedAt)
        }
      }

      if (graphBatches && !options.sink.writeGraphBatch) {
        throw new ArchiveClickHouseError('clickhouse_graph_sink_missing')
      }
      // Batches are built lazily, one at a time, so a large archive never
      // holds every row in memory.
      for (const batch of batches) await options.sink.writeBatch(batch)
      if (graphBatches) {
        for (const graphBatch of graphBatches) {
          await options.sink.writeGraphBatch!(graphBatch)
        }
      }
      await context.markDelivered()
    })
    return { status: 'delivered' }
  } catch (error) {
    const errorCode = safeArchiveClickHouseErrorCode(error)
    await options.markPending(errorCode)
    return { status: 'pending', errorCode }
  }
}

export class ArchiveClickHouseSink {
  constructor(
    private readonly url: string,
    private readonly database: string,
    private readonly user: string,
    private readonly password: string,
  ) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(database)) {
      throw new ArchiveClickHouseError('invalid_clickhouse_database')
    }
  }

  async healthCheck(): Promise<void> {
    const health = await this.request('SELECT 1')
    if (health.trim() !== '1') {
      throw new ArchiveClickHouseError('clickhouse_health_failed')
    }
    const tableReadiness = await this.request(`
      SELECT count()
      FROM system.tables
      WHERE database = '${this.database}'
        AND name IN (
          'account_observations',
          'tweet_content_versions',
          'tweet_engagement_observations',
          'tweet_analytics_versions',
          'tweet_archive_provenance',
          'tweet_mentions',
          'tweet_relationships',
          'tweet_media_versions',
          'tweet_url_versions'
        )
    `)
    if (tableReadiness.trim() !== '9') {
      throw new ArchiveClickHouseError('clickhouse_archive_schema_missing')
    }
    const tombstoneReadiness = await this.request(`
      SELECT count()
      FROM system.columns
      WHERE database = '${this.database}'
        AND (table, name) IN (
          ('account_observations', 'is_tombstone'),
          ('tweet_content_versions', 'is_tombstone'),
          ('tweet_analytics_versions', 'is_tombstone')
        )
    `)
    if (tombstoneReadiness.trim() !== '3') {
      throw new ArchiveClickHouseError('clickhouse_tombstone_schema_missing')
    }
  }

  /** Required before likes/follows delivery or purges are enabled. */
  async graphHealthCheck(): Promise<void> {
    const readiness = await this.request(`
      SELECT count()
      FROM system.columns
      WHERE database = '${this.database}'
        AND (table, name) IN (
          ('account_likes', 'archive_upload_id'),
          ('account_likes', 'is_tombstone'),
          ('liked_tweet_versions', 'author_account_id'),
          ('liked_tweet_versions', 'is_tombstone'),
          ('account_follows', 'direction'),
          ('account_follows', 'archive_upload_id'),
          ('account_follows', 'is_tombstone')
        )
    `)
    if (readiness.trim() !== '7') {
      throw new ArchiveClickHouseError('clickhouse_graph_schema_missing')
    }
  }

  /**
   * Required before PostgreSQL corpus writes are turned off: proves this user
   * may read tweet authors, so a missing grant shows up at startup rather
   * than as pending deliveries.
   */
  async tweetAuthorLookupHealthCheck(): Promise<void> {
    try {
      await this.lookupTweetAuthors(['0'])
    } catch {
      throw new ArchiveClickHouseError('clickhouse_tweet_author_lookup_failed')
    }
  }

  /**
   * Tweet ID -> author account ID from tweet_content_versions, the table the
   * archive, firehose and refresh paths all write. Point lookups on the
   * primary key prefix, in bounded chunks. Tweets ClickHouse has never seen
   * are absent from the result; any error throws, so callers fail closed.
   * Tombstone rows keep the author, as public.tweets tombstones do.
   */
  async lookupTweetAuthors(tweetIds: string[]): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        tweetIds.map(asUInt64).filter((id): id is string => Boolean(id)),
      ),
    ]
    const authors = new Map<string, string>()
    for (let start = 0; start < ids.length; start += TWEET_AUTHOR_LOOKUP_CHUNK) {
      const chunk = ids.slice(start, start + TWEET_AUTHOR_LOOKUP_CHUNK)
      const requested = new Set(chunk)
      const text = await this.command(
        `SELECT toString(tweet_id), toString(argMax(account_id, observed_at))
         FROM ${this.database}.tweet_content_versions
         WHERE tweet_id IN {tweet_ids:Array(UInt64)}
           AND account_id != 0
         GROUP BY tweet_id
         FORMAT TabSeparated`,
        { tweet_ids: `[${chunk.join(',')}]` },
      )
      for (const line of text.split('\n')) {
        if (line === '') continue
        const [tweetId, accountId, extra] = line.split('\t')
        if (
          extra !== undefined ||
          !requested.has(tweetId) ||
          asUInt64(accountId) !== accountId
        ) {
          throw new ArchiveClickHouseError('clickhouse_tweet_author_invalid')
        }
        authors.set(tweetId, accountId)
      }
    }
    return authors
  }

  async writeBatch(batch: ArchiveClickHouseBatch): Promise<void> {
    for (const [table, rows] of Object.entries(batch)) {
      if (rows.length === 0) continue
      const body = rows.map((row) => JSON.stringify(row)).join('\n')
      await this.request(
        `INSERT INTO ${this.database}.${table} FORMAT JSONEachRow`,
        body,
      )
    }
  }

  /** Archives can hold hundreds of thousands of likes; bound each request. */
  async writeGraphBatch(batch: ArchiveClickHouseGraphBatch): Promise<void> {
    for (const table of ARCHIVE_CLICKHOUSE_GRAPH_TABLES) {
      const rows = batch[table]
      for (let start = 0; start < rows.length; start += GRAPH_INSERT_CHUNK_ROWS) {
        const body = rows
          .slice(start, start + GRAPH_INSERT_CHUNK_ROWS)
          .map((row) => JSON.stringify(row))
          .join('\n')
        await this.request(
          `INSERT INTO ${this.database}.${table} FORMAT JSONEachRow`,
          body,
        )
      }
    }
  }

  /**
   * Physically remove the purged likes and follow edges, then verify none
   * remain. A tombstone row would still name (account, target), so edge
   * purges never leave one. Opt-outs also tombstone liked-tweet text written
   * by the account, matching tombstone_policy_account in PostgreSQL. Every
   * step is idempotent; a timed-out mutation is re-verified on retry.
   */
  async purgeGraph(plan: ArchiveGraphPurgePlan): Promise<void> {
    const params: Record<string, string> = {
      account_id: plan.accountId,
      upload_id: plan.archiveUploadId ?? '0',
      keep_upload_ids: `[${plan.keepUploadIds.join(',')}]`,
      max_upload_id: plan.maxUploadId,
      source: ARCHIVE_CLICKHOUSE_GRAPH_PURGE_SOURCE,
      event_prefix: `graph_purge:${plan.requestId}:liked_tweet:`,
    }
    const edgePredicate = plan.archiveUploadId
      ? 'account_id = {account_id:UInt64} AND archive_upload_id = {upload_id:UInt64}'
      : 'account_id = {account_id:UInt64} AND archive_upload_id <= {max_upload_id:UInt64} AND NOT has({keep_upload_ids:Array(UInt64)}, archive_upload_id)'

    for (const table of ['account_likes', 'account_follows']) {
      await this.deleteUntilAbsent(table, edgePredicate, params)
    }

    if (plan.purgeLikedTweetAuthor) {
      await this.command(
        `INSERT INTO ${this.database}.liked_tweet_versions
          (tweet_id, author_account_id, full_text, is_tombstone, source, event_id, observed_at)
         SELECT tweet_id, author_account_id, '', 1, {source:String},
                concat({event_prefix:String}, toString(tweet_id)), now64(3)
         FROM ${this.database}.liked_tweet_versions
         WHERE author_account_id = {account_id:UInt64}
           AND is_tombstone = 0
         GROUP BY tweet_id, author_account_id`,
        params,
      )
      await this.deleteUntilAbsent(
        'liked_tweet_versions',
        'author_account_id = {account_id:UInt64} AND is_tombstone = 0',
        params,
      )
    }
  }

  /**
   * Make each requested tweet unservable: write a content-free tombstone as
   * its newest version, the same row shape the canonical writer and the
   * corpus carry-over use, so every latest-version reader (tweet_latest,
   * tweet_analytics_versions FINAL, argMax readers) drops it. Only tweets
   * whose current owner is the requesting account are touched: the latest
   * analytics version (read through the account's (account_id, tweet_id)
   * sort-key prefix) or the latest content version is live and names the
   * account. Either one being live is enough, so a tweet whose analytics row
   * was already tombstoned but whose content is live again (a re-ingest, or
   * a partial earlier run) is tombstoned again instead of stalling until the
   * request fails. Every live tweet gets a tombstone in all three tables;
   * the account and created_at are preserved so FINAL on
   * tweet_analytics_versions (ORDER BY account_id, tweet_id) replaces the
   * live row, and each table's observed_at beats every existing version
   * there. Superseded versions stay physically present until the deleted
   * tweet hold moves them.
   *
   * Other accounts' likes carry a copy of the tweet's text in
   * liked_tweet_versions. Unless options.likedCopies is false (the hold's
   * unserve step does it instead, with ownership decided in SQL), copies
   * whose latest version is live or has text and names this account as
   * author get the hold contract's content-free tombstone, on every run.
   */
  async tombstoneTweets(
    plan: ArchiveTweetPurgePlan,
    options: { likedCopies?: boolean } = {},
  ): Promise<ArchiveTweetPurgeResult> {
    if (plan.tweetIds.length === 0) return { tombstoned: 0 }
    const likedTombstoned = options.likedCopies === false
      ? 0
      : await this.tombstoneLikedTweetCopies(plan)
    const db = this.database
    const params: Record<string, string> = {
      account_id: plan.accountId,
      tweet_ids: `[${plan.tweetIds.join(',')}]`,
      source: ARCHIVE_CLICKHOUSE_TWEET_PURGE_SOURCE,
      event_prefix: `tweet_purge:${plan.requestId}:tweet:`,
    }
    // Tweets whose latest analytics or latest content version is live and
    // owned by the account, with the created_at to keep.
    const live = `
      SELECT tweet_id, any(tupleElement(latest, 1)) AS created_at
      FROM (
        SELECT tweet_id,
               argMax(tuple(created_at, account_id, is_tombstone),
                      tuple(observed_at, source, event_id)) AS latest
        FROM ${db}.tweet_analytics_versions
        WHERE account_id = {account_id:UInt64}
          AND tweet_id IN {tweet_ids:Array(UInt64)}
        GROUP BY tweet_id
        UNION ALL
        SELECT tweet_id,
               argMax(tuple(created_at, account_id, is_tombstone),
                      tuple(observed_at, source, event_id))
        FROM ${db}.tweet_content_versions
        WHERE tweet_id IN {tweet_ids:Array(UInt64)}
        GROUP BY tweet_id
      )
      WHERE tupleElement(latest, 2) = {account_id:UInt64}
        AND tupleElement(latest, 3) = 0
      GROUP BY tweet_id`
    const countLive = async () =>
      Number((await this.command(`SELECT count() FROM (${live})`, params)).trim())
    // observed_at above every existing version of the tweet in that table.
    const newest = (table: string, accountScoped: boolean) => `
      LEFT JOIN (
        SELECT tweet_id, max(observed_at) AS max_observed
        FROM ${db}.${table}
        WHERE ${accountScoped ? 'account_id = {account_id:UInt64} AND ' : ''}tweet_id IN {tweet_ids:Array(UInt64)}
        GROUP BY tweet_id
      ) AS m ON m.tweet_id = o.tweet_id`
    const observedAt =
      "greatest(now64(3, 'UTC'), m.max_observed + toIntervalMillisecond(1))"

    const before = await countLive()
    if (before === 0) return { tombstoned: 0, likedTombstoned }

    await this.command(
      `INSERT INTO ${db}.tweet_content_versions
         (tweet_id, account_id, created_at, full_text, reply_to_tweet_id,
          reply_to_user_id, reply_to_username, is_tombstone, source, event_id,
          observed_at)
       SELECT o.tweet_id, {account_id:UInt64}, o.created_at, '', NULL, NULL,
              NULL, 1, {source:String},
              concat({event_prefix:String}, toString(o.tweet_id)), ${observedAt}
       FROM (${live}) AS o ${newest('tweet_content_versions', false)}`,
      params,
    )
    await this.command(
      `INSERT INTO ${db}.tweet_engagement_observations
         (tweet_id, favorite_count, retweet_count, source, event_id, observed_at)
       SELECT o.tweet_id, 0, 0, {source:String},
              concat({event_prefix:String}, toString(o.tweet_id)), ${observedAt}
       FROM (${live}) AS o ${newest('tweet_engagement_observations', false)}`,
      params,
    )
    await this.command(
      `INSERT INTO ${db}.tweet_analytics_versions
         (tweet_id, account_id, created_at, full_text, reply_to_tweet_id,
          reply_to_user_id, reply_to_username, favorite_count, retweet_count,
          is_tombstone, source, event_id, observed_at)
       SELECT o.tweet_id, {account_id:UInt64}, o.created_at, '', NULL, NULL, NULL,
              0, 0, 1, {source:String},
              concat({event_prefix:String}, toString(o.tweet_id)), ${observedAt}
       FROM (${live}) AS o ${newest('tweet_analytics_versions', true)}`,
      params,
    )

    if ((await countLive()) !== 0) {
      throw new ArchiveClickHouseError('clickhouse_tweet_purge_incomplete')
    }
    return { tombstoned: before, likedTombstoned }
  }

  /**
   * Blank the liked-tweet text of the account's deleted tweets with the hold
   * contract's row (move.sql u_liked_tombstone): author NULL, text empty,
   * source member_tweet_deletion, event id
   * tweet_purge:<request_id>:liked_tweet:<tweet_id>, newer than every existing
   * version. For each tweet whose latest version is live or has text and
   * names the account as author, the same latest-version rule the gateway
   * serves by. Then verify none is left. Skipped when the likes/follows
   * schema is absent. Copies with no author recorded cannot be matched to the
   * account here; the hold's unserve step decides ownership in SQL.
   */
  private async tombstoneLikedTweetCopies(plan: ArchiveTweetPurgePlan): Promise<number> {
    const db = this.database
    const exists = await this.command(
      `SELECT count() FROM system.tables
       WHERE database = {database:String} AND name = 'liked_tweet_versions'`,
      { database: db },
    )
    if (exists.trim() === '0') return 0
    const params: Record<string, string> = {
      account_id: plan.accountId,
      tweet_ids: `[${plan.tweetIds.join(',')}]`,
      source: ARCHIVE_CLICKHOUSE_TWEET_PURGE_SOURCE,
      event_prefix: `tweet_purge:${plan.requestId}:liked_tweet:`,
    }
    const live = `
      SELECT tweet_id, max_observed
      FROM (
        SELECT
          tweet_id,
          argMax(tuple(is_tombstone, full_text, author_account_id),
                 tuple(observed_at, source, event_id)) AS latest,
          max(observed_at) AS max_observed
        FROM ${db}.liked_tweet_versions
        WHERE tweet_id IN {tweet_ids:Array(UInt64)}
        GROUP BY tweet_id
      )
      WHERE (tupleElement(latest, 1) = 0 OR tupleElement(latest, 2) != '')
        AND tupleElement(latest, 3) = {account_id:UInt64}`
    const countLive = async () =>
      Number((await this.command(`SELECT count() FROM (${live})`, params)).trim())

    const before = await countLive()
    if (before === 0) return 0
    await this.command(
      `INSERT INTO ${db}.liked_tweet_versions
         (tweet_id, author_account_id, full_text, is_tombstone, source, event_id, observed_at)
       SELECT tweet_id, NULL, '', 1, {source:String},
              concat({event_prefix:String}, toString(tweet_id)),
              greatest(now64(3, 'UTC'), max_observed + toIntervalMillisecond(1))
       FROM (${live})`,
      params,
    )
    if ((await countLive()) !== 0) {
      throw new ArchiveClickHouseError('clickhouse_liked_tweet_purge_incomplete')
    }
    return before
  }

  /**
   * Of these tweet IDs, those no other account is seen as the author of:
   * no tweet_content_versions or tweet_analytics_versions row of another
   * account (live or tombstone), and no liked_tweet_versions copy naming
   * another author. The deleted-tweet hold decides ownership itself in SQL
   * (move.sql a_ownership), but the processor passes it only pairs that pass
   * this check too, because delete_own_tweets accepts IDs PostgreSQL cannot
   * check. A tweet with no rows at all passes (the hold reports it absent).
   * Never changed by the hold: rows of other authors are not moved.
   */
  async tweetsWithoutOtherAuthors(accountId: string, tweetIds: string[]): Promise<string[]> {
    if (tweetIds.length === 0) return []
    const ids = [...new Set(tweetIds.map(asUInt64).filter((id): id is string => Boolean(id)))]
    if (ids.length === 0) return []
    const db = this.database
    const params = { account_id: accountId, tweet_ids: `[${ids.join(',')}]` }
    const likedExists = (await this.command(
      `SELECT count() FROM system.tables
       WHERE database = {database:String} AND name = 'liked_tweet_versions'`,
      { database: db },
    )).trim() !== '0'
    const output = await this.command(
      `SELECT DISTINCT toString(tweet_id)
       FROM (
         SELECT tweet_id FROM ${db}.tweet_content_versions
         WHERE tweet_id IN {tweet_ids:Array(UInt64)} AND account_id != {account_id:UInt64}
         UNION ALL
         SELECT tweet_id FROM ${db}.tweet_analytics_versions
         WHERE tweet_id IN {tweet_ids:Array(UInt64)} AND account_id != {account_id:UInt64}
         ${likedExists ? `UNION ALL
         SELECT tweet_id FROM ${db}.liked_tweet_versions
         WHERE tweet_id IN {tweet_ids:Array(UInt64)}
           AND author_account_id IS NOT NULL
           AND author_account_id != {account_id:UInt64}` : ''}
       )
       FORMAT TSV`,
      params,
    )
    const foreign = new Set(output.split('\n').map((line) => line.trim()).filter(Boolean))
    if ([...foreign].some((id) => !asUInt64(id))) {
      throw new ArchiveClickHouseError('tweet_hold_ownership_unexpected_output')
    }
    return ids.filter((id) => !foreign.has(id))
  }

  private async deleteUntilAbsent(
    table: string,
    predicate: string,
    params: Record<string, string>,
  ): Promise<void> {
    const remaining = () =>
      this.command(
        `SELECT count() FROM ${this.database}.${table} WHERE ${predicate}`,
        params,
      ).then((value) => value.trim())
    if ((await remaining()) === '0') return
    await this.command(
      `ALTER TABLE ${this.database}.${table} DELETE WHERE ${predicate}
       SETTINGS mutations_sync = 2`,
      params,
      GRAPH_PURGE_TIMEOUT_MS,
    )
    if ((await remaining()) !== '0') {
      throw new ArchiveClickHouseError('clickhouse_graph_purge_incomplete')
    }
  }

  /** POST a statement with typed query parameters instead of interpolation. */
  private async command(
    query: string,
    params: Record<string, string>,
    timeoutMs = 30_000,
  ): Promise<string> {
    const endpoint = new URL(this.url)
    endpoint.searchParams.set('database', this.database)
    // The writer's profile defaults to a 15-second limit; a synchronous
    // mutation legitimately waits longer.
    endpoint.searchParams.set('max_execution_time', String(Math.ceil(timeoutMs / 1000)))
    for (const [key, value] of Object.entries(params)) {
      endpoint.searchParams.set(`param_${key}`, value)
    }
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.user}:${this.password}`).toString('base64')}`,
        'Content-Type': 'text/plain; charset=utf-8',
      },
      body: query,
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) {
      throw new ArchiveClickHouseError(`clickhouse_http_${response.status}`)
    }
    return response.text()
  }

  private async request(query: string, body?: string): Promise<string> {
    const endpoint = new URL(this.url)
    endpoint.searchParams.set('query', query)
    endpoint.searchParams.set('date_time_input_format', 'best_effort')
    const response = await fetch(endpoint, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.user}:${this.password}`).toString('base64')}`,
        ...(body === undefined
          ? {}
          : { 'Content-Type': 'application/x-ndjson' }),
      },
      body,
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) {
      // Never include the response body: ClickHouse parse errors can echo
      // archive content from the rejected row.
      throw new ArchiveClickHouseError(`clickhouse_http_${response.status}`)
    }
    return response.text()
  }
}
