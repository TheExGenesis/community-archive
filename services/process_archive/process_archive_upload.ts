import * as dotenv from 'dotenv'
import fs from 'fs'
import path from 'path'
import {
  ArchiveOwnerError,
  type ArchiveUploadOwnerRow,
  trustedArchiveStoragePath,
} from './archive_storage_reference'
import { lookupTrustedArchiveOwner } from './archive_owner'
import {
  claimArchiveUpload,
  commitLeaseConfigFromEnv,
  finishArchiveUpload,
  reclaimExpiredCommitLeases,
  startCommitHeartbeat,
} from './archive_commit_lease'
import { readArchiveStream } from './archive_stream_input'
import winston from 'winston'
import type { Logform } from 'winston'
dotenv.config({ path: '.env' })

import postgres from 'postgres'

type Sql = postgres.Sql

import { createClient } from '@supabase/supabase-js'
import { getArchiveTweetMedia } from './archive_media'
import {
  ArchiveClickHouseError,
  ArchiveClickHouseSink,
  type ArchiveClickHouseBatch,
  type ArchiveClickHouseDelivery,
  type ArchiveGraphPurgeRequest,
  type ArchivePolicyCandidate,
  type ArchiveTweetPurgeRequest,
  type ArchivePolicyDecisions,
  type TweetAuthorLookup,
  attemptArchiveClickHouseDelivery,
  attemptArchiveGraphPurge,
  attemptArchiveTweetPurge,
  scraperAttributionPurgerFromEnv,
  attributionTargetsForPurges,
  buildArchiveClickHouseBatches,
  buildArchiveTombstoneBatch,
  collectArchivePolicyCandidates,
  createArchiveClickHouseManifest,
  withoutMemberDeletedTweets,
} from './archive_clickhouse'
import {
  claimTweetHoldPurgeDay,
  finishTweetHoldPurgeDay,
  markTweetPurgeCompleted,
  markTweetPurgeRepending,
  markTweetHoldHeld,
  markTweetHoldIncomplete,
  markTweetHoldRetry,
  markTweetPurgeUnserved,
  recordTweetHoldPurgeFailure,
  recordTweetPurgeFailure,
  selectDuePurgeRequests,
  selectUnservedTweetPurges,
  tweetHoldState,
} from './archive_purge_queue'
import {
  type TweetHoldMover,
  type TweetHoldPurgeSchedule,
  attemptArchiveTweetUnserve,
  runArchiveTweetHoldPurge,
  tweetHoldFromEnv,
} from './archive_tweet_hold'
import {
  CanonicalArchivePublisherError,
  canonicalArchiveObservedAt,
  canonicalArchivePolicyVersion,
  canonicalArchivePublishingEnabled,
  canonicalArchiveQueueFirstEnabled,
  ensureCanonicalArchivePendingReport,
  pendingCanonicalArchiveReportIds,
  publishCanonicalArchiveBatch,
  safeCanonicalArchiveErrorCode,
} from './canonical_archive'

/**
 * ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED: unset or "true" keeps today's
 * behaviour; "false" stops every write to and read from the PostgreSQL tweet
 * corpus (tweets, mentions, URLs, media, quotes, retweets, likes, liked
 * tweets, followers, following). Account, profile, upload state, the policy
 * lock and ClickHouse delivery are unaffected. Any other value is a
 * configuration error, so a typo can never silently change what is written.
 */
export function parseCorpusWritesFlag(value: string | undefined): boolean {
  const normalized = (value ?? '').trim().toLowerCase()
  if (normalized === '' || normalized === 'true') return true
  if (normalized === 'false') return false
  throw new Error(
    'ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED must be "true" or "false"',
  )
}

/**
 * With PostgreSQL corpus writes off, ClickHouse delivery is the only place an
 * upload's tweets, likes and follows land. Refuse to run without it rather
 * than mark uploads completed whose rows reach no store; the uploads stay
 * ready_for_commit until the configuration is fixed.
 */
export function corpusWritesConfigError(config: {
  corpusWrites: boolean
  clickHouseSink: boolean
  clickHouseGraph: boolean
}): string | null {
  if (config.corpusWrites) return null
  if (!config.clickHouseSink || !config.clickHouseGraph) {
    return 'ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED=false requires ARCHIVE_CLICKHOUSE_SINK_ENABLED=true and ARCHIVE_CLICKHOUSE_GRAPH_ENABLED=true'
  }
  return null
}

// Configuration
// Scraper attribution extension point: a no-op until its flag is enabled.
const purgeScraperAttribution = scraperAttributionPurgerFromEnv()
// Deleted-tweet private hold: null (tweet purges exactly as before) until
// ARCHIVE_TWEET_HOLD_ENABLED=true; then fails closed without its credentials.
const tweetHold = tweetHoldFromEnv()

const CONFIG = {
  ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED: parseCorpusWritesFlag(
    process.env.ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED,
  ),
  LOG_LEVEL: process.env.LOG_LEVEL || 'debug',
  BATCH_SIZE: parseInt(process.env.PG_BATCH_SIZE || '1000', 10), // Conservative for large archives and pooler links
  MEMORY_BATCH_SIZE: parseInt(process.env.MEMORY_BATCH_SIZE || '3000', 10), // Bounds per-chunk memory and write pressure
  DEV_ARCHIVE_PATH: process.env.DEV_ARCHIVE_PATH,
  POSTGRES_CONNECTION_STRING: process.env.POSTGRES_CONNECTION_STRING,
  MAX_MEMORY_MB: parseInt(process.env.MAX_MEMORY_MB || '1000', 10), // Memory limit
  PROCESS_RETWEETS: process.env.PROCESS_RETWEETS !== 'false', // Enable retweet processing by default
  DEBUG_PG_QUERIES: process.env.DEBUG_PG_QUERIES === 'true', // only log if it has been explicitly enabled
  ARCHIVE_CLICKHOUSE_SINK_ENABLED:
    process.env.ARCHIVE_CLICKHOUSE_SINK_ENABLED === 'true',
  ARCHIVE_CLICKHOUSE_RETRY_BATCH: Math.max(
    1,
    Math.min(
      50,
      parseInt(process.env.ARCHIVE_CLICKHOUSE_RETRY_BATCH || '5', 10),
    ),
  ),
  // Likes/follows delivery and deletion purges. Enable only after the
  // ClickHouse likes/follows tables are deployed; see
  // ops/clickhouse-likes-follows in the control-panel repository.
  ARCHIVE_CLICKHOUSE_GRAPH_ENABLED:
    process.env.ARCHIVE_CLICKHOUSE_GRAPH_ENABLED === 'true',
  ARCHIVE_CLICKHOUSE_GRAPH_PURGE_BATCH: Math.max(
    1,
    Math.min(
      100,
      parseInt(process.env.ARCHIVE_CLICKHOUSE_GRAPH_PURGE_BATCH || '20', 10),
    ),
  ),
  // Member tweet deletions, limited separately so they never starve opt-outs.
  ARCHIVE_CLICKHOUSE_TWEET_PURGE_BATCH: Math.max(
    1,
    Math.min(
      100,
      parseInt(process.env.ARCHIVE_CLICKHOUSE_TWEET_PURGE_BATCH || '10', 10),
    ),
  ),
  CLICKHOUSE_URL: process.env.CLICKHOUSE_URL,
  CLICKHOUSE_DATABASE:
    process.env.CLICKHOUSE_DATABASE || 'community_archive',
  CLICKHOUSE_USER: process.env.CLICKHOUSE_USER,
  CLICKHOUSE_PASSWORD: process.env.CLICKHOUSE_PASSWORD,
  CANONICAL_ARCHIVE_RETRY_BATCH: Math.max(
    1,
    Math.min(
      50,
      parseInt(process.env.CANONICAL_ARCHIVE_RETRY_BATCH || '5', 10),
    ),
  ),
} as const

function getSupabaseConfig(includeServiceRole: boolean = false) {
    const isDevelopment = process.env.NODE_ENV === 'development'
    const useRemoteDevDb = process.env.NEXT_PUBLIC_USE_REMOTE_DEV_DB === 'true'
  
    const getUrl = () =>
      isDevelopment && !useRemoteDevDb
        ? process.env.NEXT_PUBLIC_LOCAL_SUPABASE_URL!
        : process.env.NEXT_PUBLIC_SUPABASE_URL!
  
    const getAnonKey = () =>
      isDevelopment && !useRemoteDevDb
        ? process.env.NEXT_PUBLIC_LOCAL_ANON_KEY!
        : process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  
    const getServiceRole = () =>
      isDevelopment && !useRemoteDevDb
        ? process.env.NEXT_PUBLIC_LOCAL_SERVICE_ROLE!
        : process.env.SUPABASE_SERVICE_ROLE!
  
    const config = {
      url: getUrl(),
      anonKey: getAnonKey(),
      ...(includeServiceRole ? { serviceRole: getServiceRole() } : {}),
    }
  
    return config
}

export async function createServerScriptClient() {
  const { url, serviceRole } = getSupabaseConfig(true)
  return createClient(url!, serviceRole!)
}

interface CopyInsertConfig<T> {
  sql: Sql
  tableName: string
  columns: string[]
  conflictTarget: string | string[] | null
  updateColumns?: string[]
  data: T[]
  mapFn: (item: T) => any[]
}

interface TableConfig {
  columns: string[]
  conflict: string | string[]
  updates?: string[]
}

const logsDir = path.resolve(process.cwd(), 'logs')
// Logger setup
function createLogger() {
  
  try { 
    fs.mkdirSync(logsDir, { recursive: true }) 
  } catch {}

  const logger = winston.createLogger({
    level: CONFIG.LOG_LEVEL,
    format: winston.format.combine(
      winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
      winston.format.printf((info: Logform.TransformableInfo) => 
        `${info.timestamp} [${info.level}] ${info.message}`
      )
    ),
    transports: [
      new winston.transports.File({ 
        filename: path.join(logsDir, 'process_archive.log'), 
        maxsize: 10 * 1024 * 1024, 
        maxFiles: 50 
      }),
      new winston.transports.Console()
    ]
  })

  return logger
}

const logger = createLogger()

// Table configurations
const TABLE_CONFIGS: Record<string, TableConfig> = {
  all_account: {
    columns: ['account_id', 'created_via', 'username', 'created_at', 'account_display_name', 'num_tweets', 'num_following', 'num_followers', 'num_likes', 'is_tombstone'],
    conflict: 'account_id',
    updates: ['created_via', 'username', 'created_at', 'account_display_name', 'num_tweets', 'num_following', 'num_followers', 'num_likes', 'is_tombstone']
  },
  all_profile: {
    columns: ['account_id', 'avatar_media_url', 'header_media_url', 'bio', 'location', 'website', 'archive_upload_id'],
    conflict: 'account_id',
    updates: ['avatar_media_url', 'header_media_url', 'bio', 'location', 'website', 'archive_upload_id']
  },
  tweets: {
    columns: ['tweet_id', 'account_id', 'created_at', 'full_text', 'favorite_count', 'retweet_count', 'reply_to_tweet_id', 'reply_to_user_id', 'reply_to_username', 'archive_upload_id', 'is_tombstone'],
    conflict: 'tweet_id',
    updates: ['account_id', 'created_at', 'full_text', 'favorite_count', 'retweet_count', 'reply_to_tweet_id', 'reply_to_user_id', 'reply_to_username', 'archive_upload_id', 'is_tombstone']
  },
  mentioned_users: {
    columns: ['user_id', 'name', 'screen_name', 'is_tombstone'],
    conflict: 'user_id',
    updates: ['name', 'screen_name', 'is_tombstone']
  },
  user_mentions: {
    columns: ['tweet_id', 'mentioned_user_id'],
    conflict: ['tweet_id', 'mentioned_user_id']
  },
  tweet_urls: {
    columns: ['tweet_id', 'url', 'expanded_url', 'display_url'],
    conflict: ['tweet_id', 'url'],
    updates: ['expanded_url', 'display_url']
  },
  tweet_media: {
    columns: ['tweet_id', 'media_id', 'media_url', 'media_type', 'width', 'height', 'archive_upload_id'],
    conflict: 'media_id',
    updates: ['media_url', 'width', 'height', 'archive_upload_id']
  },
  quote_tweets: {
    columns: ['tweet_id', 'quoted_tweet_id'],
    conflict: ['tweet_id', 'quoted_tweet_id']
  },
  retweets: {
    columns: ['tweet_id', 'retweeted_tweet_id'],
    conflict: ['tweet_id'],
  },
  likes: {
    columns: ['account_id', 'liked_tweet_id', 'archive_upload_id'],
    conflict: ['account_id', 'liked_tweet_id'],
    updates: ['archive_upload_id']
  },
  liked_tweets: {
    columns: ['tweet_id', 'full_text', 'author_account_id', 'is_tombstone'],
    conflict: 'tweet_id',
    updates: ['full_text', 'author_account_id', 'is_tombstone']
  },
  following: {
    columns: ['account_id', 'following_account_id', 'archive_upload_id'],
    conflict: ['account_id', 'following_account_id'],
    updates: ['archive_upload_id']
  },
  followers: {
    columns: ['account_id', 'follower_account_id', 'archive_upload_id'],
    conflict: ['account_id', 'follower_account_id'],
    updates: ['archive_upload_id']
  }
}

// Utility functions
function removeProblematicCharacters(value: string | null | undefined): string | null {
  if (!value || value === 'NULL') return null
  return value.replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
}

function getMemoryUsageMB(): number {
  const usage = process.memoryUsage()
  return Math.round(usage.heapUsed / 1024 / 1024)
}

function formatMB(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1)
}

function checkMemoryLimit(): void {
  const currentMemory = getMemoryUsageMB()
  if (currentMemory > CONFIG.MAX_MEMORY_MB) {
    logger.warn(`Memory usage ${currentMemory}MB exceeds limit ${CONFIG.MAX_MEMORY_MB}MB`)
    // Force garbage collection if available
    
    if (global.gc) {
      global.gc()
      logger.info(`After GC: ${getMemoryUsageMB()}MB`)
    }
    else {
      logger.warn('Garbage collection not available')
    }
  }
}

// High-performance COPY-based insert function
async function bulkInsertWithCopy<T>({
  sql,
  tableName,
  columns,
  conflictTarget,
  updateColumns,
  data,
  mapFn,
}: CopyInsertConfig<T>): Promise<void> {
  if (!data?.length) return

  const startTime = Date.now()

  logger.debug(`BATCH inserting ${data.length} rows into ${tableName}`)
  // Use optimized batch insert with larger batches
  await optimizedBatchInsert({ sql, tableName, columns, conflictTarget, updateColumns, data, mapFn })
  
  const duration = Date.now() - startTime
  logger.debug(`✅ Optimized batch inserted ${data.length} rows into ${tableName} in ${duration}ms (${Math.round(data.length / (duration / 1000))} rows/sec)`)
}

// Optimized batch insert with larger batches
async function optimizedBatchInsert<T>({
  sql,
  tableName,
  columns,
  conflictTarget,
  updateColumns,
  data,
  mapFn,
}: CopyInsertConfig<T>): Promise<void> {
  const conflictColumns = conflictTarget 
    ? Array.isArray(conflictTarget) ? conflictTarget : [conflictTarget]
    : null

  // Calculate safe batch size based on PostgreSQL parameter limit (65534)
  // Each row uses columns.length parameters, so max rows = 65534 / columns.length
  const maxRowsForParams = Math.floor(65000 / columns.length) // Leave some buffer
  const batchSize = Math.min(CONFIG.BATCH_SIZE, maxRowsForParams, 5000) // Cap at reasonable size
  
  logger.debug(`Using batch size ${batchSize} for ${tableName} (${columns.length} columns)`)
  
  const reusableValues = new Array(batchSize)
  let totalInserted = 0

  for (let i = 0; i < data.length; i += batchSize) {
    const batch = data.slice(i, i + batchSize)
    
    for (let j = 0; j < batch.length; j++) {
      reusableValues[j] = mapFn(batch[j])
    }
    const values = batch.length === batchSize 
      ? reusableValues 
      : reusableValues.slice(0, batch.length)

    if (conflictColumns) {
      if (updateColumns?.length) {
        const updateSet = updateColumns.reduce((acc, col) => {
          acc[col] = sql`EXCLUDED.${sql(col)}`
          return acc
        }, {} as Record<string, any>)

        await sql`
          INSERT INTO ${sql(tableName)} (${sql(columns)})
          VALUES ${sql(values)}
          ON CONFLICT (${sql(conflictColumns)}) DO UPDATE SET ${sql(updateSet)}
        `
      } else {
        await sql`
          INSERT INTO ${sql(tableName)} (${sql(columns)})
          VALUES ${sql(values)}
          ON CONFLICT (${sql(conflictColumns)}) DO NOTHING
        `
      }
    } else {
      await sql`
        INSERT INTO ${sql(tableName)} (${sql(columns)})
        VALUES ${sql(values)}
      `
    }
    
    totalInserted += batch.length
    
    // Check memory after each batch
    if (totalInserted % (batchSize * 5) === 0) {
      checkMemoryLimit()
    }
  }
}

/**
 * all_account counters, taken from the archive file's own sections. They have
 * always been computed this way (no trigger maintains them from the corpus),
 * so they are identical whether or not the corpus rows are written.
 */
export function archiveAccountCounts(archive: any): {
  num_tweets: number
  num_following: number
  num_followers: number
  num_likes: number
} {
  return {
    num_tweets: archive.tweets?.length || 0,
    num_following: archive.following?.length || 0,
    num_followers: archive.follower?.length || 0,
    num_likes: archive.like?.length || 0,
  }
}

// Memory-efficient JSON processor with optimized batch inserts
// We could potentially optimize it more by streaming the data in chunks instead of processing the JSON in one go.
export interface ArchiveUploadProcessorOptions {
  /** Defaults to ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED. */
  corpusWrites?: boolean
}

export class ArchiveUploadProcessor {
  private sql: Sql
  private archiveUploadId: number
  private corpusWrites: boolean
  private processedTweets = 0
  private totalTweets = 0

  constructor(
    sql: Sql,
    archiveUploadId: number,
    options: ArchiveUploadProcessorOptions = {},
  ) {
    this.sql = sql
    this.archiveUploadId = archiveUploadId
    this.corpusWrites =
      options.corpusWrites ?? CONFIG.ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED
  }

  async processArchive(archive: any): Promise<void> {

    archive = patchArchive(archive);
    const clickHouseManifest = createArchiveClickHouseManifest(
      archive,
      this.archiveUploadId,
    )


    logger.info(`Processing large archive with optimized batch inserts (${getMemoryUsageMB()}MB memory used)`)
    
    // Process everything in a single transaction
    await this.sql.begin(async (trx: Sql) => {
      const accountId = archive.account?.[0]?.account?.accountId
      if (!accountId) throw new Error('Archive owner identity is missing')
      await trx`SELECT public.lock_policy_account(${accountId})`
      const ownerBlocked = await this.archiveOwnerIsBlocked(trx, archive)
      if (ownerBlocked) {
        await this.processBlockedArchive(trx, archive)
        await this.enqueueClickHouseDelivery(trx, clickHouseManifest)
        return
      }

      // Process small data first (account, profile, etc.)
      await this.processUserData(trx, archive)

      if (!this.corpusWrites) {
        // The corpus is served from ClickHouse, whose delivery re-reads the
        // archive file. Only app state is written to PostgreSQL here.
        logger.info(
          `PostgreSQL corpus writes disabled; skipping tweets, likes and follows (archive_upload_id=${this.archiveUploadId})`,
        )
        await this.enqueueClickHouseDelivery(trx, clickHouseManifest)
        return
      }

      // A tweet the owner deleted is not inserted again (delete_own_tweets
      // removed the owner's rows). Read under the lock; a failure throws and
      // rolls the whole upload transaction back.
      const deletedTweetIds = await loadArchiveOwnerDeletedTweetIds(
        trx,
        clickHouseManifest.accountId,
      )

      // Process tweets in streaming chunks to avoid memory issues
      const tweets = archive.tweets || []
      this.totalTweets = tweets.length
      logger.debug(`Processing ${this.totalTweets} tweets in chunks of ${CONFIG.MEMORY_BATCH_SIZE}`)

      // Process tweets in memory-efficient batches
      for (let i = 0; i < tweets.length; i += CONFIG.MEMORY_BATCH_SIZE) {
        const chunk = tweets.slice(i, i + CONFIG.MEMORY_BATCH_SIZE)
        await this.processTweetChunk(
          trx,
          chunk,
          archive.account?.[0]?.account,
          deletedTweetIds,
        )
        
        this.processedTweets += chunk.length
        logger.info(`Processed ${this.processedTweets}/${this.totalTweets} tweets (${getMemoryUsageMB()}MB memory)`)
        
        // Force garbage collection periodically
        if (this.processedTweets % (CONFIG.MEMORY_BATCH_SIZE * 2) === 0 && global.gc) {
          global.gc()
        }
        
        checkMemoryLimit()
      }

      // Process remaining data that depends on all tweets being processed
      await this.processRemainingData(trx, archive)
      await this.enqueueClickHouseDelivery(trx, clickHouseManifest)
    })
  }

  private async enqueueClickHouseDelivery(
    trx: Sql,
    manifest: ReturnType<typeof createArchiveClickHouseManifest>,
  ): Promise<void> {
    await trx`
      INSERT INTO private.archive_clickhouse_delivery (
        archive_upload_id,
        account_id,
        tweet_ids,
        delivery_state,
        next_attempt_at,
        updated_at
      ) VALUES (
        ${manifest.archiveUploadId},
        ${manifest.accountId},
        ${manifest.tweetIds}::text[],
        'pending',
        now(),
        now()
      )
      ON CONFLICT (archive_upload_id) DO UPDATE SET
        account_id = EXCLUDED.account_id,
        tweet_ids = EXCLUDED.tweet_ids,
        delivery_state = CASE
          WHEN private.archive_clickhouse_delivery.delivery_state = 'delivered'
            THEN 'delivered'
          ELSE 'pending'
        END,
        next_attempt_at = CASE
          WHEN private.archive_clickhouse_delivery.delivery_state = 'delivered'
            THEN private.archive_clickhouse_delivery.next_attempt_at
          ELSE now()
        END,
        updated_at = now()
    `
  }

  private async archiveOwnerIsBlocked(
    trx: Sql,
    archive: any,
  ): Promise<boolean> {
    const account = archive.account?.[0]?.account
    const accountId = account?.accountId
    const username = account?.username

    if (!accountId || !username) {
      throw new Error('Archive owner identity is missing')
    }

    const [policy] = await trx`
      SELECT public.policy_account_is_blocked(
        ${accountId},
        ${username}
      ) AS blocked
    `

    return policy?.blocked === true
  }

  private async processBlockedArchive(trx: Sql, archive: any): Promise<void> {
    const accountId = archive.account[0].account.accountId
    await trx`
      INSERT INTO public.all_account (
        account_id, created_via, username, created_at, account_display_name,
        num_tweets, num_following, num_followers, num_likes, is_tombstone
      ) VALUES (
        ${accountId}, 'policy_tombstone', '', '1970-01-01 00:00:00+00', '',
        0, 0, 0, 0, true
      )
      ON CONFLICT (account_id) DO UPDATE SET
        created_via = 'policy_tombstone',
        username = '',
        created_at = '1970-01-01 00:00:00+00',
        account_display_name = '',
        num_tweets = 0,
        num_following = 0,
        num_followers = 0,
        num_likes = 0,
        is_tombstone = true
    `

    // Content-free tweet tombstones exist only in the PostgreSQL corpus. The
    // ClickHouse delivery writes its own tombstones for a blocked owner.
    if (!this.corpusWrites) return

    for (const record of archive.tweets ?? []) {
      const tweetId = record.tweet?.id_str ?? record.tweet?.id
      if (!tweetId) continue
      await trx`
        INSERT INTO public.tweets (
          tweet_id, account_id, created_at, full_text, favorite_count,
          retweet_count, archive_upload_id, is_tombstone
        ) VALUES (
          ${tweetId}, ${accountId}, '1970-01-01 00:00:00+00', '', 0, 0,
          NULL, true
        )
        ON CONFLICT (tweet_id) DO UPDATE SET
          account_id = EXCLUDED.account_id,
          created_at = EXCLUDED.created_at,
          full_text = '',
          favorite_count = 0,
          retweet_count = 0,
          reply_to_tweet_id = NULL,
          reply_to_user_id = NULL,
          reply_to_username = NULL,
          archive_upload_id = NULL,
          is_tombstone = true
      `
    }
  }

  private async processUserData(trx: Sql, archive: any): Promise<void> {
    const accountObj = archive.account?.[0]?.account;
    const profileObj = archive.profile?.[0]?.profile

    // Process account
    if (accountObj) {
      const account = [{
        account_id: accountObj.accountId,
        created_via: accountObj.createdVia || 'twitter_archive',
        username: accountObj.username,
        created_at: accountObj.createdAt,
        account_display_name: accountObj.accountDisplayName,
        ...archiveAccountCounts(archive),
        is_tombstone: false
      }]

      await bulkInsertWithCopy({
        sql: trx,
        tableName: 'all_account',
        columns: TABLE_CONFIGS.all_account.columns,
        conflictTarget: TABLE_CONFIGS.all_account.conflict,
        updateColumns: TABLE_CONFIGS.all_account.updates,
        data: account,
        mapFn: (acc: any) => [acc.account_id, acc.created_via, acc.username, acc.created_at, acc.account_display_name, acc.num_tweets, acc.num_following, acc.num_followers, acc.num_likes, acc.is_tombstone]
      })
    }

    // Process profile
    if (profileObj && accountObj) {
      const profile = [{
        account_id: accountObj.accountId,
        avatar_media_url: removeProblematicCharacters(profileObj.avatarMediaUrl),
        header_media_url: removeProblematicCharacters(profileObj.headerMediaUrl),
        bio: profileObj.description?.bio || null,
        location: profileObj.description?.location || null,
        website: profileObj.description?.website || null,
        archive_upload_id: this.archiveUploadId
      }]

      await bulkInsertWithCopy({
        sql: trx,
        tableName: 'all_profile',
        columns: TABLE_CONFIGS.all_profile.columns,
        conflictTarget: TABLE_CONFIGS.all_profile.conflict,
        updateColumns: TABLE_CONFIGS.all_profile.updates,
        data: profile,
        mapFn: (p: any) => [p.account_id, p.avatar_media_url, p.header_media_url, p.bio, p.location, p.website, p.archive_upload_id]
      })
    }
  }

  private async processTweetChunk(
    trx: Sql,
    tweetChunk: any[],
    accountObj: any,
    deletedTweetIds: ReadonlySet<string>,
  ): Promise<void> {
    if (!accountObj) return

    const tweets: any[] = []
    const userMentions: any[] = []
    const mentionedUsersMap = new Map<string, any>()
    const urls: any[] = []
    const media: any[] = []
    const quotes: any[] = []
    const retweets: any[] = []
    const nestedTargets = new Map<string, string | null>()

    // Process each tweet in the chunk
    for (const tweetData of tweetChunk) {
      const tweet = tweetData.tweet
      const tweetId = tweet.id_str || tweet.id
      // Skip the tweet and every row derived from it.
      if (deletedTweetIds.has(String(tweetId).trim())) continue

      // Process tweet
      tweets.push({
        tweet_id: tweetId,
        account_id: accountObj.accountId,
        created_at: tweet.created_at,
        full_text: removeProblematicCharacters(tweet.full_text) || '',
        favorite_count: tweet.favorite_count || 0,
        retweet_count: tweet.retweet_count || 0,
        reply_to_tweet_id: removeProblematicCharacters(tweet.in_reply_to_status_id_str),
        reply_to_user_id: removeProblematicCharacters(tweet.in_reply_to_user_id_str),
        reply_to_username: removeProblematicCharacters(tweet.in_reply_to_screen_name),
        archive_upload_id: this.archiveUploadId,
        is_tombstone: false
      })

      // Process mentions
      for (const mention of tweet.entities?.user_mentions || []) {
        const userId = mention.id_str
        
        if (!mentionedUsersMap.has(userId)) {
          mentionedUsersMap.set(userId, {
            user_id: userId,
            name: removeProblematicCharacters(mention.name) || '',
            screen_name: removeProblematicCharacters(mention.screen_name) || '',
            is_tombstone: false,
          })
        }
        
        userMentions.push({ tweet_id: tweetId, mentioned_user_id: userId })
      }

      // Process URLs and quotes
      for (const url of tweet.entities?.urls || []) {
        urls.push({
          tweet_id: tweetId,
          url: url.url,
          expanded_url: url.expanded_url || '',
          display_url: url.display_url || ''
        })

        const quoteMatch = url.expanded_url?.match(
          /(?:twitter\.com|x\.com)\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/i,
        )
        if (quoteMatch) {
          const [, quotedUsername, quotedTweetId] = quoteMatch
          quotes.push({ tweet_id: tweetId, quoted_tweet_id: quotedTweetId })
          nestedTargets.set(quotedTweetId, quotedUsername)
        }
      }

      // Process media
      for (const mediaItem of getArchiveTweetMedia(tweet)) {
        media.push({
          tweet_id: tweetId,
          media_id: mediaItem.id_str || mediaItem.id,
          media_url: mediaItem.media_url_https || mediaItem.media_url,
          media_type: mediaItem.type,
          width: mediaItem.sizes?.large?.w || 0,
          height: mediaItem.sizes?.large?.h || 0,
          archive_upload_id: this.archiveUploadId
        })
      }

      // Process retweets
      const retweetMatch = tweet.full_text?.match(/^RT @\w+: /)
      if (retweetMatch) {
        const retweetedTweetId =
          tweet.retweeted_status_id_str ??
          tweet.retweeted_status_id ??
          tweet.retweeted_status?.id_str ??
          null
        const retweetedUsername =
          tweet.full_text?.match(/^RT @([A-Za-z0-9_]{1,15}): /)?.[1] ?? null
        retweets.push({ tweet_id: tweetId, retweeted_tweet_id: retweetedTweetId })
        if (retweetedTweetId) {
          nestedTargets.set(String(retweetedTweetId), retweetedUsername)
        }
      }
    }

    await this.ensureNestedTweetTombstones(trx, nestedTargets)

    // Insert tweets first
    await this.insertIfNotEmpty(trx, 'tweets', tweets, (t: any) => 
      [t.tweet_id, t.account_id, t.created_at, t.full_text, t.favorite_count, t.retweet_count, t.reply_to_tweet_id, t.reply_to_user_id, t.reply_to_username, t.archive_upload_id, t.is_tombstone])

    await this.insertIfNotEmpty(trx, 'mentioned_users', Array.from(mentionedUsersMap.values()), (m: any) => [m.user_id, m.name, m.screen_name, m.is_tombstone]);
    

    // Insert chunk data in parallel using COPY
    const promisesToWork=[    
      () => this.insertIfNotEmpty(trx, 'user_mentions', userMentions, (um: any) => 
        [um.tweet_id, um.mentioned_user_id]),
      
      () => this.insertIfNotEmpty(trx, 'tweet_urls', this.dedupeByConflict(urls, TABLE_CONFIGS.tweet_urls.conflict), (u: any) => 
        [u.tweet_id, u.url, u.expanded_url, u.display_url]),
      
      () => this.insertIfNotEmpty(trx, 'tweet_media', this.dedupeByConflict(media, TABLE_CONFIGS.tweet_media.conflict), (m: any) => 
        [m.tweet_id, m.media_id, m.media_url, m.media_type, m.width, m.height, m.archive_upload_id]),
      
      () => this.insertIfNotEmpty(trx, 'quote_tweets', quotes, (qt: any) => 
        [qt.tweet_id, qt.quoted_tweet_id]),
      
      () => this.insertIfNotEmpty(trx, 'retweets', retweets, (rt: any) => 
        [rt.tweet_id, rt.retweeted_tweet_id])
    ];

    for(const promiseCreator of promisesToWork){
      await promiseCreator();
    }

    // Clear references to help GC
    tweets.length = 0
    userMentions.length = 0
    urls.length = 0
    media.length = 0
    quotes.length = 0
    retweets.length = 0
  }

  private async ensureNestedTweetTombstones(
    trx: Sql,
    targets: Map<string, string | null>,
  ): Promise<void> {
    for (const [tweetId, username] of targets) {
      const [existing] = await trx`
        SELECT 1 AS present
        FROM public.tweets
        WHERE tweet_id = ${tweetId}
        LIMIT 1
      `
      if (existing) continue

      const [identity] = username
        ? await trx`
            SELECT public.policy_blocked_account_id(${username}) AS account_id
          `
        : [{ account_id: null }]
      const accountId = identity?.account_id ?? `policy_unknown:${tweetId}`

      await trx`
        INSERT INTO public.all_account (
          account_id, created_via, username, created_at, account_display_name,
          num_tweets, num_following, num_followers, num_likes, is_tombstone
        ) VALUES (
          ${accountId}, 'policy_tombstone', '', '1970-01-01 00:00:00+00', '',
          0, 0, 0, 0, true
        )
        ON CONFLICT (account_id) DO NOTHING
      `
      await trx`
        INSERT INTO public.tweets (
          tweet_id, account_id, created_at, full_text, favorite_count,
          retweet_count, archive_upload_id, is_tombstone
        ) VALUES (
          ${tweetId}, ${accountId}, '1970-01-01 00:00:00+00', '', 0, 0,
          NULL, true
        )
        ON CONFLICT (tweet_id) DO NOTHING
      `
    }
  }

  private async processRemainingData(trx: Sql, archive: any): Promise<void> {
    const accountObj = archive.account?.[0]?.account
    if (!accountObj) return


    // Process likes, following, followers (these are typically smaller)
    const operations = [
      {
        table: 'liked_tweets',
        data: (archive.like || []).map((like: any) => ({
          tweet_id: like.like.tweetId,
          full_text: '',
          author_account_id: null,
          is_tombstone: true,
        })),
        mapFn: (lt: any) => [lt.tweet_id, lt.full_text, lt.author_account_id, lt.is_tombstone]
      },
      {
        table: 'likes',
        data: (archive.like || []).map((like: any) => ({
          account_id: accountObj.accountId,
          liked_tweet_id: like.like.tweetId,
          archive_upload_id: this.archiveUploadId
        })),
        mapFn: (l: any) => [l.account_id, l.liked_tweet_id, l.archive_upload_id]
      },
      {
        table: 'following',
        data: (archive.following || []).map((follow: any) => ({
          account_id: accountObj.accountId,
          following_account_id: follow.following.accountId,
          archive_upload_id: this.archiveUploadId
        })),
        mapFn: (f: any) => [f.account_id, f.following_account_id, f.archive_upload_id]
      },
      {
        table: 'followers',
        data: (archive.follower || []).map((follower: any) => ({
          account_id: accountObj.accountId,
          follower_account_id: follower.follower.accountId,
          archive_upload_id: this.archiveUploadId
        })),
        mapFn: (f: any) => [f.account_id, f.follower_account_id, f.archive_upload_id]
      }
    ]

    for (const operation of operations) {
      await this.insertIfNotEmpty(trx, operation.table, operation.data, operation.mapFn)
    }
  }

  private async insertIfNotEmpty(trx: Sql, tableName: string, data: any[], mapFn: (item: any) => any[]): Promise<void> {
    try{
      if (data.length > 0) {
        const config = TABLE_CONFIGS[tableName]
        await bulkInsertWithCopy({
          sql: trx,
          tableName,
          columns: config.columns,
          conflictTarget: config.conflict,
          updateColumns: config.updates,
          data,
          mapFn
        })
      }
    } catch (error) {
      const errorData = {
        tableName,
        error: error instanceof Error ? error.message : String(error),
        records: data.length
      }
      logger.error(`Error in insertIfNotEmpty ${JSON.stringify(errorData)}`)
      // Rethrow: these inserts run inside a single transaction (sql.begin). A failed
      // statement aborts the whole transaction, so swallowing the error here let the
      // archive be marked 'completed' while every row was rolled back (silent data
      // loss). Propagating it lets main()'s catch mark the upload 'failed' instead.
      throw error
    }
  }

  private dedupeByConflict<T extends Record<string, any>>(
    items: T[], 
    conflict: string | string[] | null
  ): T[] {
    if (!items?.length || !conflict) return items

    const keys = Array.isArray(conflict) ? conflict : [conflict]
    const makeKey = (item: T) => keys.map(k => `${item[k] ?? ''}`).join('||')
    const uniqueItems = new Map<string, T>()

    for (const item of items) {
      const key = makeKey(item)
      if (!uniqueItems.has(key)) {
        uniqueItems.set(key, item)
      }
    }

    return Array.from(uniqueItems.values())
  }
}

// archive_upload.username and storage_path are written by the uploading
// client. The Storage folder is read with the service role, so it must come
// from the account's trusted handle (archive_owner.ts); the row's username is
// only accepted when it names that same handle. trustedArchiveStoragePath also
// validates the handle before any path/URL construction (no `../`), for both
// the dev filesystem branch and the Supabase Storage branch.
async function resolveArchiveObject(
  sql: Sql,
  upload: ArchiveUploadOwnerRow,
  archiveUploadId: string | number | null | undefined,
): Promise<{ owner: string; objectPath: string }> {
  try {
    const accountId = upload.account_id == null ? '' : String(upload.account_id)
    const trustedOwner = accountId
      ? await lookupTrustedArchiveOwner(sql, accountId)
      : null
    const objectPath = trustedArchiveStoragePath(upload, trustedOwner)
    return { owner: objectPath.split('/')[0], objectPath }
  } catch (error) {
    if (error instanceof ArchiveOwnerError) {
      logger.error(
        `Archive owner check failed (archive_upload_id=${archiveUploadId ?? 'unknown'}, code=${error.code}): ${error.message}`,
      )
    }
    throw error
  }
}

async function loadArchiveData(
  sql: Sql,
  upload: ArchiveUploadOwnerRow,
  archiveUploadId: string | number | null | undefined,
): Promise<any> {
  const reference = upload as Partial<ArchiveClickHouseDelivery>
  const { owner: username, objectPath } = await resolveArchiveObject(
    sql,
    upload,
    archiveUploadId,
  )
  if (CONFIG.DEV_ARCHIVE_PATH) {
    const archivePath = path.join(CONFIG.DEV_ARCHIVE_PATH, objectPath)
    logger.debug(`Reading archive from filesystem: ${archivePath}`)
    const { archive, bytes } = await readArchiveStream(
      fs.createReadStream(archivePath),
      reference,
    )
    logger.info(`Read archive of ${username} with size: ${formatMB(bytes)}MB`)
    return archive
  }

  // Stream the object instead of supabase-js download(), which buffers the
  // whole archive as a Blob before it can be read.
  logger.debug(`Downloading pinned archive for ${username} from Supabase`)
  // supabase-js trims these; the production env file carries whitespace.
  const config = getSupabaseConfig(true)
  const url = (config.url ?? '').trim().replace(/\/+$/, '')
  const serviceRole = (config.serviceRole ?? '').trim()
  if (!/^https?:\/\//.test(url) || !serviceRole) {
    throw new Error('Supabase storage configuration is missing')
  }
  const objectUrl = `${url}/storage/v1/object/archives/${objectPath
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`
  const response = await fetch(objectUrl, {
    headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}` },
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error(
      `Failed to download archive for ${username}: HTTP ${response.status}`,
    )
  }
  const { archive, bytes } = await readArchiveStream(
    response.body as unknown as AsyncIterable<Uint8Array>,
    reference,
  )
  logger.info(
    `Downloaded archive of ${username} with size: ${formatMB(bytes)}MB (memory: ${getMemoryUsageMB()}MB)`,
  )
  return archive
}


export function patchArchive(archive: any): any {
  try{
    // `tweets` and `like` are optional files in third-party / scripted uploads;
    // default to [] so a missing section doesn't throw and fail the whole archive.
    const tweets = archive.tweets ?? []
    const hasNoteTweets = archive['note-tweet']?.length > 0 || false;
    for(const tweetRecord of tweets) {
      const tweet = tweetRecord.tweet

      tweet.full_text = removeProblematicCharacters(tweet.full_text ?? '')
      if(!hasNoteTweets){
        continue
      }
      let noteTweets = archive['note-tweet'];
      const matchingNoteTweet = noteTweets.find((noteTweetObj:any) => {
        const noteTweet = noteTweetObj.noteTweet
        return (
          (tweet.full_text ?? '').includes(noteTweet.core.text.substring(0, 200)) &&
          Math.abs(
            new Date(tweet.created_at).getTime() -
              new Date(noteTweet.createdAt).getTime(),
          ) < 1000
        )
      })

      if (matchingNoteTweet) {
        tweet.full_text = removeProblematicCharacters(matchingNoteTweet.noteTweet.core.text)
      }
    }
    for (const likeRecord of archive.like ?? []) {
      const like = likeRecord.like;
      like.fullText = removeProblematicCharacters(like.fullText||'')
    }
    return archive

  } catch (error) {
    logger.error(`Error patching archive: ${error}`)
  throw error
  }
}

// Main processing function
async function processSingleArchive(sql: Sql, archive: any, archiveUploadId: number): Promise<any> {
  logger.debug(`Preparing archive for optimized processing (current memory: ${getMemoryUsageMB()}MB)`)
  
  // Determine processing strategy based on size
  const tweetsCount = archive.tweets?.length || 0
  const estimatedSizeMB = getMemoryUsageMB()
  
  logger.info(`Archive contains ${tweetsCount} tweets (memory usage: ${estimatedSizeMB}MB)`)
  logger.debug(`Using optimized batch inserts with batch size: ${CONFIG.BATCH_SIZE}`)
  
  const processor = new ArchiveUploadProcessor(sql, archiveUploadId)
  await processor.processArchive(archive)
  
  logger.info(`Optimized processing completed (memory usage: ${getMemoryUsageMB()}MB)`)
  return archive
}

function createArchiveClickHouseSink(): ArchiveClickHouseSink {
  if (
    !CONFIG.CLICKHOUSE_URL ||
    !CONFIG.CLICKHOUSE_USER ||
    !CONFIG.CLICKHOUSE_PASSWORD
  ) {
    throw new ArchiveClickHouseError('clickhouse_configuration_missing')
  }
  return new ArchiveClickHouseSink(
    CONFIG.CLICKHOUSE_URL,
    CONFIG.CLICKHOUSE_DATABASE,
    CONFIG.CLICKHOUSE_USER,
    CONFIG.CLICKHOUSE_PASSWORD,
  )
}

let clickHouseAuthorLookupSink: ArchiveClickHouseSink | null = null

/**
 * The author lookup used when PostgreSQL corpus reads are off. It needs the
 * same ClickHouse settings as the sink (required with the flag off), and
 * throws when they are missing, so policy resolution fails closed.
 */
const lookupTweetAuthorsInClickHouse: TweetAuthorLookup = (tweetIds) => {
  clickHouseAuthorLookupSink ??= createArchiveClickHouseSink()
  return clickHouseAuthorLookupSink.lookupTweetAuthors(tweetIds)
}

const ACCOUNT_ID_PATTERN = /^(0|[1-9][0-9]{0,19})$/

/**
 * Every tweet ID the archive owner asked to delete
 * (public.policy_deleted_tweet_ids_for_account over
 * private.member_tweet_deletions), read in the caller's policy-lock
 * transaction. An archive holds only its owner's tweets, so the owner's own
 * records are the whole per-tweet policy for it; another account's record for
 * the same ID never applies. One keyed read per upload, never a per-tweet or
 * per-row lookup. Any failure or malformed answer throws
 * ArchiveClickHouseError('member_tweet_deletions_unavailable'), so every
 * writer that calls this fails closed.
 */
export async function loadArchiveOwnerDeletedTweetIds(
  trx: Sql,
  accountId: string,
): Promise<Set<string>> {
  const unavailable = () =>
    new ArchiveClickHouseError('member_tweet_deletions_unavailable')
  if (!ACCOUNT_ID_PATTERN.test(String(accountId))) throw unavailable()
  let ids: unknown
  try {
    const [row] = await trx`
      SELECT public.policy_deleted_tweet_ids_for_account(${String(accountId)}) AS ids
    `
    ids = row?.ids
  } catch {
    throw unavailable()
  }
  if (!Array.isArray(ids)) throw unavailable()
  return new Set(ids.map(String))
}

export async function resolveArchivePolicyDecisions(
  trx: Sql,
  candidates: ArchivePolicyCandidate[],
  corpusReads: boolean = CONFIG.ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED,
  lookupTweetAuthors: TweetAuthorLookup = lookupTweetAuthorsInClickHouse,
): Promise<ArchivePolicyDecisions> {
  if (candidates.length === 0) return new Map()
  // A quote/retweet target names only a tweet ID and the handle the archive
  // saw, which may be stale: the author's stable account ID comes from the
  // target tweet. With corpus reads on it is read from public.tweets; with
  // them off, from ClickHouse before the query. Either way the result feeds
  // the same COALESCE and block check. A failed lookup throws, as a failed
  // query does, so the delivery stays pending.
  let targetAuthors = new Map<string, string>()
  if (!corpusReads) {
    const unresolved = candidates
      .filter((candidate) => !candidate.accountId && candidate.tweetId)
      .map((candidate) => candidate.tweetId!)
    if (unresolved.length > 0) {
      targetAuthors = await lookupTweetAuthors(unresolved)
    }
  }
  const items = candidates.map((candidate) => ({
    ...candidate,
    targetAccountId:
      (candidate.tweetId && targetAuthors.get(candidate.tweetId)) || null,
  }))
  const targetAccount = corpusReads
    ? trx`
        CASE
          WHEN target.account_id ~ '^(0|[1-9][0-9]*)$'
            THEN target.account_id
          ELSE NULL
        END`
    : trx`
        CASE
          WHEN candidate.target_account_id ~ '^(0|[1-9][0-9]*)$'
            THEN candidate.target_account_id
          ELSE NULL
        END`
  const targetJoin = corpusReads
    ? trx`
      LEFT JOIN public.tweets AS target
        ON target.tweet_id = candidate.tweet_id`
    : trx``
  const rows = await trx`
    WITH candidate AS (
      SELECT
        item->>'key' AS key,
        NULLIF(item->>'accountId', '') AS account_id,
        NULLIF(item->>'username', '') AS username,
        NULLIF(item->>'tweetId', '') AS tweet_id,
        NULLIF(item->>'targetAccountId', '') AS target_account_id
      FROM jsonb_array_elements(${trx.json(items as never)}::jsonb) AS item
    ), resolved AS (
      SELECT
        candidate.key,
        candidate.username,
        COALESCE(
          candidate.account_id,
          ${targetAccount},
          public.policy_blocked_account_id(candidate.username)
        ) AS account_id
      FROM candidate
      ${targetJoin}
    )
    SELECT
      key,
      CASE
        WHEN account_id ~ '^(0|[1-9][0-9]*)$' THEN account_id
        ELSE NULL
      END AS account_id,
      public.policy_account_is_blocked(account_id, username) AS blocked
    FROM resolved
  `
  return new Map(
    rows.map((row) => [
      row.key,
      {
        accountId: row.account_id ?? null,
        blocked: row.blocked === true,
      },
    ]),
  )
}

export async function buildPolicySafeCanonicalArchiveBatch(
  sql: Sql,
  delivery: ArchiveClickHouseDelivery,
  archive?: any,
  sourceObservedAt?: unknown,
) {
  const manifest = {
    archiveUploadId: String(delivery.archive_upload_id),
    accountId: String(delivery.account_id),
    tweetIds: (delivery.tweet_ids ?? []).map(String),
  }
  return sql.begin(async (transaction) => {
    const trx = transaction as unknown as Sql
    await trx`SELECT public.lock_policy_account(${manifest.accountId})`
    let observedAt: string
    if (sourceObservedAt !== undefined) {
      observedAt = canonicalArchiveObservedAt(sourceObservedAt)
    } else {
      const [source] = await trx`
        SELECT created_at
        FROM private.archive_clickhouse_delivery
        WHERE archive_upload_id = ${manifest.archiveUploadId}
          AND account_id = ${manifest.accountId}
      `
      observedAt = canonicalArchiveObservedAt(source?.created_at)
    }
    const [policy] = await trx`
      SELECT public.policy_account_is_blocked(
        ${manifest.accountId},
        ${delivery.username ?? null}
      ) AS blocked
    `
    const ownerBlocked = policy?.blocked === true
    let decisions: ArchivePolicyDecisions = new Map()
    let deletedTweetIds: ReadonlySet<string> = new Set()
    let batches: Iterable<ArchiveClickHouseBatch>
    if (ownerBlocked) {
      batches = [buildArchiveTombstoneBatch(manifest, observedAt)]
    } else {
      const source =
        archive ??
        (delivery.username
          ? patchArchive(
              await loadArchiveData(trx, delivery, delivery.archive_upload_id),
            )
          : null)
      if (!source) {
        throw new ArchiveClickHouseError('archive_source_unavailable')
      }
      const sourceManifest = createArchiveClickHouseManifest(
        source,
        manifest.archiveUploadId,
      )
      if (
        sourceManifest.accountId !== manifest.accountId ||
        sourceManifest.tweetIds.join(',') !== manifest.tweetIds.join(',')
      ) {
        throw new ArchiveClickHouseError('archive_manifest_mismatch')
      }
      // A tweet the owner deleted is never queued again. A failed read
      // throws, so the shadow stays pending and queue-first retries the
      // upload.
      deletedTweetIds = await loadArchiveOwnerDeletedTweetIds(
        trx,
        manifest.accountId,
      )
      decisions = await resolveArchivePolicyDecisions(
        trx,
        collectArchivePolicyCandidates(source),
      )
      // Built lazily by the publisher, one bounded batch at a time; the
      // policy decisions above were resolved under the owner lock.
      batches = buildArchiveClickHouseBatches(
        source,
        withoutMemberDeletedTweets(manifest, deletedTweetIds),
        decisions,
        observedAt,
      )
    }
    return {
      batches,
      manifest,
      policyVersion: canonicalArchivePolicyVersion(
        manifest,
        ownerBlocked,
        decisions,
        deletedTweetIds,
      ),
    }
  })
}

async function publishCanonicalArchiveQueueFirst(
  sql: Sql,
  delivery: ArchiveClickHouseDelivery,
  archive: any,
  sourceObservedAt: unknown,
): Promise<void> {
  ensureCanonicalArchivePendingReport(
    String(delivery.archive_upload_id),
    logsDir,
  )
  const prepared = await buildPolicySafeCanonicalArchiveBatch(
    sql,
    delivery,
    archive,
    sourceObservedAt,
  )
  const report = await publishCanonicalArchiveBatch({
    ...prepared,
    reportDir: logsDir,
  })
  if (report.status !== 'complete') {
    throw new CanonicalArchivePublisherError('canonical_queue_first_incomplete')
  }
  logger.info(
    `Canonical archive queue-first complete (archive_upload_id=${delivery.archive_upload_id})`,
  )
}

async function attemptCanonicalArchiveShadow(
  sql: Sql,
  delivery: ArchiveClickHouseDelivery,
  archive?: any,
): Promise<void> {
  if (!canonicalArchivePublishingEnabled()) return
  try {
    ensureCanonicalArchivePendingReport(
      String(delivery.archive_upload_id),
      logsDir,
    )
    const prepared = await buildPolicySafeCanonicalArchiveBatch(
      sql,
      delivery,
      archive,
    )
    const report = await publishCanonicalArchiveBatch({
      ...prepared,
      reportDir: logsDir,
    })
    logger.info(
      `Canonical archive shadow ${report.status} (archive_upload_id=${delivery.archive_upload_id})`,
    )
  } catch (error) {
    logger.warn(
      `Canonical archive shadow remains pending (archive_upload_id=${delivery.archive_upload_id}, code=${safeCanonicalArchiveErrorCode(error)})`,
    )
  }
}

async function retryPendingCanonicalArchiveShadows(sql: Sql): Promise<void> {
  if (!canonicalArchivePublishingEnabled()) return
  const archiveUploadIds = pendingCanonicalArchiveReportIds(logsDir).slice(
    0,
    CONFIG.CANONICAL_ARCHIVE_RETRY_BATCH,
  )
  for (const archiveUploadId of archiveUploadIds) {
    try {
      const rows = await sql`
        SELECT
          upload.id AS archive_upload_id,
          upload.account_id,
          upload.username,
          upload.storage_path,
          upload.storage_sha256,
          delivery.tweet_ids
        FROM public.archive_upload AS upload
        JOIN private.archive_clickhouse_delivery AS delivery
          ON delivery.archive_upload_id = upload.id
        WHERE upload.id = ${archiveUploadId}
          AND upload.upload_phase = 'completed'
        LIMIT 1
      `
      if (rows.length !== 1) {
        logger.warn(
          `Canonical archive retry skipped missing completed upload (archive_upload_id=${archiveUploadId})`,
        )
        continue
      }
      await attemptCanonicalArchiveShadow(
        sql,
        rows[0] as ArchiveClickHouseDelivery,
      )
    } catch {
      logger.warn(
        `Canonical archive retry failed without affecting archive processing (archive_upload_id=${archiveUploadId})`,
      )
    }
  }
}

async function attemptClickHouseDelivery(
  sql: Sql,
  sink: ArchiveClickHouseSink,
  delivery: ArchiveClickHouseDelivery,
  archive?: any,
): Promise<void> {
  const result = await attemptArchiveClickHouseDelivery({
    delivery,
    archive,
    // The callback's username argument is the row's client-written value;
    // the object is resolved from the account's trusted handle instead.
    loadArchive: async () => {
      try {
        return patchArchive(
          await loadArchiveData(sql, delivery, delivery.archive_upload_id),
        )
      } catch (error) {
        if (error instanceof ArchiveOwnerError) {
          throw new ArchiveClickHouseError(error.code)
        }
        throw error
      }
    },
    sink,
    withOwnerPolicyLock: async (accountId, operation) => {
      await sql.begin(async (trx: Sql) => {
        await trx`SELECT public.lock_policy_account(${accountId})`
        const [policy] = await trx`
          SELECT public.policy_account_is_blocked(
            ${accountId},
            ${delivery.username ?? null}
          ) AS blocked
        `
        // Read under the same lock the deletion purge takes, so a deleted
        // upload's likes/follows are never re-written after its purge.
        const [upload] = CONFIG.ARCHIVE_CLICKHOUSE_GRAPH_ENABLED
          ? await trx`
              SELECT 1 AS present
              FROM public.archive_upload
              WHERE id = ${delivery.archive_upload_id}
                AND account_id = ${delivery.account_id}
                AND upload_phase = 'completed'
            `
          : []
        await operation({
          ownerBlocked: policy?.blocked === true,
          graphEligible: Boolean(upload),
          resolvePolicies: (candidates) =>
            resolveArchivePolicyDecisions(trx, candidates),
          resolveDeletedTweetIds: (ownerAccountId) =>
            loadArchiveOwnerDeletedTweetIds(trx, ownerAccountId),
          markDelivered: async () => {
            const updated = await trx`
              UPDATE private.archive_clickhouse_delivery
              SET
                delivery_state = 'delivered',
                attempt_count = attempt_count + 1,
                last_error_code = NULL,
                delivered_at = now(),
                updated_at = now()
              WHERE archive_upload_id = ${delivery.archive_upload_id}
                AND account_id = ${delivery.account_id}
              RETURNING archive_upload_id
            `
            if (updated.length !== 1) {
              throw new ArchiveClickHouseError('delivery_state_missing')
            }
          },
        })
      })
    },
    markPending: async (errorCode) => {
      await sql`
        UPDATE private.archive_clickhouse_delivery
        SET
          delivery_state = 'pending',
          attempt_count = attempt_count + 1,
          last_error_code = ${errorCode},
          next_attempt_at = now() + interval '5 minutes',
          updated_at = now()
        WHERE archive_upload_id = ${delivery.archive_upload_id}
          AND account_id = ${delivery.account_id}
      `
    },
  })

  if (result.status === 'delivered') {
    logger.info(
      `ClickHouse delivery completed (archive_upload_id=${delivery.archive_upload_id})`,
    )
  } else {
    logger.warn(
      `ClickHouse delivery remains pending (archive_upload_id=${delivery.archive_upload_id}, code=${result.errorCode})`,
    )
  }
}

async function attemptClickHouseGraphPurge(
  sql: Sql,
  sink: ArchiveClickHouseSink,
  request: ArchiveGraphPurgeRequest,
): Promise<void> {
  const result = await attemptArchiveGraphPurge({
    request,
    sink,
    purgeScraperAttribution,
    readStateUnderPolicyLock: async (accountId) =>
      sql.begin(async (transaction) => {
        const trx = transaction as unknown as Sql
        // Waits for any delivery writing this account's rows, so the state
        // below already includes them. Released before ClickHouse work.
        await trx`SELECT public.lock_policy_account(${accountId})`
        const [self] = await trx`
          SELECT purge_state
          FROM private.archive_clickhouse_graph_purge
          WHERE id = ${request.id}
        `
        // Duplicates first: each committed before the upload read below, so
        // that read reflects every deletion this run is about to cover.
        const covered = await trx`
          SELECT id::text AS id
          FROM private.archive_clickhouse_graph_purge
          WHERE purge_state = 'pending'
            AND id <> ${request.id}
            AND purge_scope = ${request.purge_scope}
            AND account_id = ${request.account_id}
            AND archive_upload_id IS NOT DISTINCT FROM ${request.archive_upload_id}
            AND reason = ${request.reason}
        `
        const uploads = await trx`
          SELECT id::text AS id
          FROM public.archive_upload
          WHERE account_id = ${accountId}
        `
        // The identity sequence's high-water mark, not just MAX(id): the
        // deletion being purged may have removed the highest uploads, and
        // uploads created later always exceed it.
        const [bounds] = await trx`
          SELECT
            GREATEST(
              COALESCE(
                pg_catalog.pg_sequence_last_value(
                  pg_catalog.pg_get_serial_sequence('public.archive_upload', 'id')::regclass
                ),
                0
              ),
              (SELECT COALESCE(MAX(id), 0) FROM public.archive_upload)
            )::text AS max_upload_id,
            public.policy_account_is_blocked(${accountId}, NULL) AS blocked
        `
        return {
          requestPending: self?.purge_state === 'pending',
          existingUploadIds: uploads.map((row) => String(row.id)),
          ownerBlocked: bounds?.blocked === true,
          maxUploadId: String(bounds?.max_upload_id ?? '0'),
          coveredRequestIds: covered.map((row) => String(row.id)),
        }
      }),
    markCompleted: async (requestIds) => {
      await sql`
        UPDATE private.archive_clickhouse_graph_purge
        SET
          purge_state = 'completed',
          attempt_count = attempt_count + CASE WHEN id = ${request.id} THEN 1 ELSE 0 END,
          last_error_code = NULL,
          completed_at = now()
        WHERE id = ANY(${requestIds}::bigint[])
          AND purge_state = 'pending'
      `
    },
    markPending: async (errorCode) => {
      await sql`
        UPDATE private.archive_clickhouse_graph_purge
        SET
          attempt_count = attempt_count + 1,
          last_error_code = ${errorCode},
          next_attempt_at = now() + interval '5 minutes'
        WHERE id = ${request.id}
          AND purge_state = 'pending'
      `
    },
  })

  if (result.status === 'completed') {
    logger.info(
      `ClickHouse likes/follows purge completed (purge_id=${request.id}, reason=${request.reason})`,
    )
  } else {
    logger.warn(
      `ClickHouse likes/follows purge remains pending (purge_id=${request.id}, code=${result.errorCode})`,
    )
  }
}

async function attemptClickHouseTweetPurge(
  sql: Sql,
  sink: ArchiveClickHouseSink,
  request: ArchiveTweetPurgeRequest & { attempt_count?: number },
): Promise<void> {
  // No policy lock: the purge only appends tombstones newer than every
  // existing version, and this single-instance processor never delivers an
  // archive while a purge runs.
  let finalState = 'pending' as 'pending' | 'failed'
  const result = await attemptArchiveTweetPurge({
    request,
    sink,
    purgeScraperAttribution,
    markCompleted: async () => {
      await sql`
        UPDATE private.archive_clickhouse_graph_purge
        SET
          purge_state = 'completed',
          attempt_count = attempt_count + 1,
          last_error_code = NULL,
          completed_at = now()
        WHERE id = ${request.id}
          AND purge_state = 'pending'
      `
    },
    markPending: async (errorCode) => {
      finalState = await recordTweetPurgeFailure(sql, request, errorCode)
    },
  })

  if (result.status === 'pending' && finalState === 'failed') {
    logger.error(
      `ClickHouse tweet purge failed after its retry limit; operator action needed (purge_id=${request.id}, code=${result.errorCode})`,
    )
  } else if (result.status === 'completed') {
    logger.info(
      `ClickHouse tweet purge completed (purge_id=${request.id}, reason=${request.reason}, tombstoned=${result.tombstoned}, not_owned=${result.notOwned})`,
    )
  } else {
    logger.warn(
      `ClickHouse tweet purge remains pending (purge_id=${request.id}, code=${result.errorCode})`,
    )
  }
}

/**
 * Drain private.archive_clickhouse_graph_purge. Likes/follows requests need
 * the graph schema; member tweet deletions ('tweets') need only the tweet
 * tables, so they drain whenever the sink is up. The two lists have separate
 * per-run limits and graph requests (opt-outs) run first.
 */
async function retryPendingClickHousePurges(
  sql: Sql,
  sink: ArchiveClickHouseSink,
  graphEnabled: boolean,
): Promise<void> {
  const due = await selectDuePurgeRequests(sql, {
    graphEnabled,
    graphLimit: CONFIG.ARCHIVE_CLICKHOUSE_GRAPH_PURGE_BATCH,
    tweetLimit: CONFIG.ARCHIVE_CLICKHOUSE_TWEET_PURGE_BATCH,
  })
  // Scraper attribution (no-op unless enabled): write the purge markers for
  // the whole batch and wait once (90 seconds) before any attribution delete.
  // Nothing is held during the wait: the due rows were read in autocommit,
  // each request takes its policy lock in its own short transaction later,
  // and no upload has been claimed yet, so no commit lease is open.
  await purgeScraperAttribution.prepare(
    attributionTargetsForPurges([...due.graph, ...due.tweets]),
  )
  for (const request of due.graph) {
    await attemptClickHouseGraphPurge(
      sql,
      sink,
      request as unknown as ArchiveGraphPurgeRequest,
    )
  }
  const tweetRequests = due.tweets as unknown as Array<
    ArchiveTweetPurgeRequest & { attempt_count: number }
  >
  if (!tweetHold) {
    for (const request of tweetRequests) {
      await attemptClickHouseTweetPurge(sql, sink, request)
    }
    return
  }
  // Hold on, after the graph purges above (opt-outs never wait for it):
  // unserve each due request (seconds), then, at most once a day, the purge
  // (minutes). No PostgreSQL transaction, lock or lease is open meanwhile, and
  // no upload has been claimed yet.
  await attemptClickHouseTweetUnserve(sql, sink, tweetHold.mover, tweetRequests)
  await runDailyTweetHoldPurge(sql, sink, tweetHold.mover, tweetHold.schedule)
}

/**
 * Per request with the deleted-tweet hold on (attemptArchiveTweetUnserve):
 * hold, tombstone, unserve. A hold not complete yet keeps the request pending
 * (no attempt counted) for up to 10 minutes, then it goes on anyway flagged
 * hold_incomplete. A request whose tweets are all not the requester's (or not
 * in ClickHouse) completes; one with owned tweets becomes 'unserved' and waits
 * for the daily purge; other failures use the same backoff and 'failed' limit
 * as before.
 */
export async function attemptClickHouseTweetUnserve(
  sql: Sql,
  sink: Pick<ArchiveClickHouseSink, 'tombstoneTweets' | 'tweetsWithoutOtherAuthors'>,
  mover: TweetHoldMover,
  requests: Array<ArchiveTweetPurgeRequest & { attempt_count?: number }>,
  attribution: typeof purgeScraperAttribution = purgeScraperAttribution,
  clock: { now?: () => Date; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  if (requests.length === 0) return
  const finalStates = new Map<string, 'pending' | 'failed'>()
  const results = await attemptArchiveTweetUnserve({
    requests,
    sink,
    mover,
    purgeScraperAttribution: attribution,
    ...clock,
    holdState: (request, now) => tweetHoldState(sql, request.id, now),
    markHeld: (request) => markTweetHoldHeld(sql, request.id),
    markHoldIncomplete: (request, detail) => markTweetHoldIncomplete(sql, request.id, detail),
    markHoldRetry: (request, errorCode, unheld) => markTweetHoldRetry(sql, request.id, errorCode, unheld),
    markUnserved: (request) => markTweetPurgeUnserved(sql, request.id),
    markCompleted: (request) => markTweetPurgeCompleted(sql, request.id, 'pending'),
    markPending: async (request, errorCode) => {
      finalStates.set(String(request.id), await recordTweetPurgeFailure(sql, request, errorCode))
    },
  })
  for (const [request, result] of results) {
    if ((result.status === 'unserved' || result.status === 'completed') && result.holdIncomplete) {
      logger.error(
        `Deleted-tweet hold incomplete after 10 minutes; tombstoned anyway, a restore may be partial (purge_id=${request.id}, unheld=${result.holdIncomplete})`,
      )
    }
    if (result.status === 'unserved') {
      logger.info(
        `ClickHouse tweet purge unserved; waiting for the daily hold purge (purge_id=${request.id}, tombstoned=${result.tombstoned}, owned_pairs=${result.owned}, not_owned_pairs=${result.notOwned})`,
      )
    } else if (result.status === 'completed') {
      logger.info(
        `ClickHouse tweet purge completed without a hold move (purge_id=${request.id}, tombstoned=${result.tombstoned}, not_owned_pairs=${result.notOwned}, absent_pairs=${result.absent})`,
      )
    } else if (result.status === 'holding') {
      logger.warn(
        `Deleted-tweet hold not complete yet; not tombstoned, retried next pass (purge_id=${request.id}, code=${result.errorCode}, unheld=${result.unheld ?? 'none'})`,
      )
    } else if (finalStates.get(String(request.id)) === 'failed') {
      logger.error(
        `ClickHouse tweet purge failed after its retry limit; operator action needed (purge_id=${request.id}, code=${result.errorCode})`,
      )
    } else {
      logger.warn(
        `ClickHouse tweet purge remains pending (purge_id=${request.id}, code=${result.errorCode})`,
      )
    }
  }
}

/**
 * The daily deleted-tweet hold purge. Runs only from schedule.hourUtc on,
 * only when a request has waited at least schedule.minUnservedMinutes, and
 * at most once per UTC day: the day is claimed in its own autocommit INSERT
 * before the purge starts. Returns what happened, for logs and tests.
 */
export async function runDailyTweetHoldPurge(
  sql: Sql,
  sink: Pick<ArchiveClickHouseSink, 'tweetsWithoutOtherAuthors'>,
  mover: TweetHoldMover,
  schedule: TweetHoldPurgeSchedule,
  now: Date = new Date(),
): Promise<string> {
  if (now.getUTCHours() < schedule.hourUtc) return 'not_due'
  const requests = await selectUnservedTweetPurges(
    sql,
    now,
    schedule.minUnservedMinutes,
    schedule.batchRequests,
  )
  if (requests.length === 0) return 'nothing_waiting'
  const day = await claimTweetHoldPurgeDay(sql, now)
  if (!day) return 'already_ran_today'

  logger.info(`Deleted-tweet hold purge starting (day=${day}, requests=${requests.length})`)
  const finalStates = new Map<string, 'unserved' | 'failed'>()
  const typed = requests as unknown as Array<ArchiveTweetPurgeRequest & { attempt_count: number }>
  const { outcome, results, batches } = await runArchiveTweetHoldPurge({
    requests: typed,
    sink,
    mover,
    markCompleted: (request) => markTweetPurgeCompleted(sql, request.id, 'unserved'),
    markRepending: (request, errorCode) => markTweetPurgeRepending(sql, request.id, errorCode),
    markWaiting: async (request, errorCode, counts) => {
      finalStates.set(
        String(request.id),
        await recordTweetHoldPurgeFailure(sql, request, errorCode, counts),
      )
    },
  })
  for (const [request, result] of results) {
    if (result.status === 'completed') {
      logger.info(
        `ClickHouse tweet purge completed (purge_id=${request.id}, held_pairs=${result.held}, not_owned_pairs=${result.notOwned})`,
      )
    } else if (result.status === 'repending') {
      logger.warn(
        `ClickHouse tweet purge back to pending; a tweet is live again (purge_id=${request.id}, code=${result.errorCode})`,
      )
    } else if (finalStates.get(String(request.id)) === 'failed') {
      logger.error(
        `Deleted-tweet hold purge failed after its retry limit; operator action needed (purge_id=${request.id}, code=${result.errorCode})`,
      )
    } else {
      logger.warn(
        `ClickHouse tweet purge waits for the next daily hold purge (purge_id=${request.id}, code=${result.errorCode})`,
      )
    }
  }
  logger.info(`Deleted-tweet hold purge finished (day=${day}, outcome=${outcome}, delete_batches=${batches})`)
  if (outcome === 'tweet_hold_mutation_failing') {
    logger.error('Deleted-tweet hold purge stopped: a ClickHouse mutation is failing; operator action needed (KILL MUTATION is an operator decision)')
  }
  await finishTweetHoldPurgeDay(sql, day, requests.length, outcome)
  return outcome
}

async function retryPendingClickHouseDeliveries(
  sql: Sql,
  sink: ArchiveClickHouseSink,
): Promise<void> {
  const pending = await sql`
    SELECT
      delivery.archive_upload_id,
      delivery.account_id,
      delivery.tweet_ids,
      upload.username,
      upload.storage_path,
      upload.storage_sha256
    FROM private.archive_clickhouse_delivery AS delivery
    LEFT JOIN public.archive_upload AS upload
      ON upload.id = delivery.archive_upload_id
    WHERE delivery.delivery_state = 'pending'
      AND delivery.next_attempt_at <= now()
    ORDER BY delivery.next_attempt_at, delivery.archive_upload_id
    LIMIT ${CONFIG.ARCHIVE_CLICKHOUSE_RETRY_BATCH}
  `
  for (const delivery of pending) {
    await attemptClickHouseDelivery(
      sql,
      sink,
      delivery as ArchiveClickHouseDelivery,
    )
  }
}

// Main function
async function main() {
  if (!CONFIG.POSTGRES_CONNECTION_STRING) {
    logger.error('POSTGRES_CONNECTION_STRING is required')
    process.exit(1)
  }
  const corpusConfigError = corpusWritesConfigError({
    corpusWrites: CONFIG.ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED,
    clickHouseSink: CONFIG.ARCHIVE_CLICKHOUSE_SINK_ENABLED,
    clickHouseGraph: CONFIG.ARCHIVE_CLICKHOUSE_GRAPH_ENABLED,
  })
  if (corpusConfigError) {
    logger.error(corpusConfigError)
    process.exit(1)
  }


  // Enable garbage collection if available
  if (typeof global.gc === 'function') {
    logger.info('Garbage collection available')
  } else {
    logger.warn('Garbage collection not available. Run with --expose-gc for better memory management')
  }

 
  const sql = postgres(CONFIG.POSTGRES_CONNECTION_STRING, { 
    max: 5, 
    idle_timeout: 20, 
    prepare: false, 
    transform: { undefined: null },
    debug: (connection, query, parameters) => {
      if(CONFIG.DEBUG_PG_QUERIES) {
        console.log('SQL Query:', query)
        console.log('Parameters:', parameters)
      }
    }
  })

  try {
    logger.debug(`Starting optimized batch processing with ${getMemoryUsageMB()}MB memory usage`)
    logger.info(
      `PostgreSQL corpus writes ${CONFIG.ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED ? 'enabled' : 'disabled'} (ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED)`,
    )

    let clickHouseSink: ArchiveClickHouseSink | null = null
    if (CONFIG.ARCHIVE_CLICKHOUSE_SINK_ENABLED) {
      try {
        clickHouseSink = createArchiveClickHouseSink()
        await clickHouseSink.healthCheck()
        if (CONFIG.ARCHIVE_CLICKHOUSE_GRAPH_ENABLED) {
          // Fail closed: a delivery marked complete without its likes and
          // follows would never receive them later.
          await clickHouseSink.graphHealthCheck()
        }
        if (!CONFIG.ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED) {
          // Quote/retweet policy checks read target authors from ClickHouse.
          await clickHouseSink.tweetAuthorLookupHealthCheck()
        }
        await retryPendingClickHouseDeliveries(sql, clickHouseSink)
        await retryPendingClickHousePurges(
          sql,
          clickHouseSink,
          CONFIG.ARCHIVE_CLICKHOUSE_GRAPH_ENABLED,
        )
      } catch (error) {
        const code =
          error instanceof ArchiveClickHouseError
            ? error.code
            : 'clickhouse_readiness_failed'
        logger.warn(
          `ClickHouse unavailable; PostgreSQL ingestion will continue and deliveries will remain pending (code=${code})`,
        )
        clickHouseSink = null
      }
    }

    await retryPendingCanonicalArchiveShadows(sql)

    // A run that crashed or was killed mid-commit leaves an expired lease.
    const commitLease = commitLeaseConfigFromEnv()
    for (const reclaimed of await reclaimExpiredCommitLeases(sql, commitLease)) {
      logger.warn(
        `Reclaimed expired commit lease (archive_upload_id=${reclaimed.id}, attempts=${reclaimed.commit_attempts}, phase=${reclaimed.upload_phase})`,
      )
    }

    logger.info('Fetching archive_upload records ready for processing...')

    const ready = await sql`
      SELECT au.id, au.account_id, au.username, au.archive_at, au.storage_path, au.storage_sha256
      FROM public.archive_upload au
      WHERE upload_phase IN ('ready_for_commit')
      ORDER BY archive_at ASC
    `

    if (!ready.length) {
      logger.info('No records to process.')
      return
    }

    const startTime = new Date()
    logger.info(`Found ${ready.length} record(s) to process.`)
    logger.debug(`Start time: ${startTime.toISOString()}`)
    let archives_processed = 0

    for (const row of ready) {
      const { id: archiveUploadId, account_id, username, archive_at } = row
      logger.info(`Processing account ${account_id} with optimized batches (archive_upload_id=${archiveUploadId})`)

      let queueFirstPending = false
      const claimId = await claimArchiveUpload(sql, archiveUploadId)
      if (!claimId) {
        logger.warn(`Upload is no longer ready_for_commit; skipping (archive_upload_id=${archiveUploadId})`)
        continue
      }
      const heartbeat = startCommitHeartbeat(
        sql,
        archiveUploadId,
        claimId,
        commitLease,
        (error) =>
          logger.warn(`Commit heartbeat failed (archive_upload_id=${archiveUploadId}): ${error}`),
      )
      try {
        const archive = await loadArchiveData(sql, row, archiveUploadId)
        // The archive file is client-written too: it may only write the
        // account that owns the upload row (RLS binds account_id to the JWT).
        if (
          String(archive?.account?.[0]?.account?.accountId ?? '') !==
          String(account_id)
        ) {
          logger.error(
            `Archive owner check failed (archive_upload_id=${archiveUploadId}, code=archive_account_mismatch): the archive's account id does not match the upload row`,
          )
          throw new Error('Archive account id does not match the upload row')
        }
        const archiveManifest = createArchiveClickHouseManifest(
          archive,
          archiveUploadId,
        )
        const delivery = {
          archive_upload_id: archiveUploadId,
          account_id,
          tweet_ids: archiveManifest.tweetIds,
          username,
          storage_path: row.storage_path,
          storage_sha256: row.storage_sha256,
        }

        if (canonicalArchiveQueueFirstEnabled()) {
          queueFirstPending = true
          await publishCanonicalArchiveQueueFirst(
            sql,
            delivery,
            archive,
            archive_at,
          )
          queueFirstPending = false
        }

        // Process archive with optimized compatibility inserts.
        await processSingleArchive(sql, archive, archiveUploadId)

        // Mark as completed, only while this run still holds the claim.
        if (heartbeat.lost) {
          throw new Error('Commit lease was reclaimed by another run')
        }
        const completed = await finishArchiveUpload(
          sql,
          archiveUploadId,
          claimId,
          'completed',
        )
        archives_processed++

        if (!completed) {
          throw new Error('Commit lease was lost before the upload was marked completed')
        }
        heartbeat.stop()

        logger.info(`✅ Successfully completed account ${account_id} with optimized batches (archive_upload_id=${archiveUploadId})`)

        if (clickHouseSink) {
          await attemptClickHouseDelivery(
            sql,
            clickHouseSink,
            delivery,
            archive,
          )
        }

        if (!canonicalArchiveQueueFirstEnabled()) {
          await attemptCanonicalArchiveShadow(sql, delivery, archive)
        }

        // Force GC between accounts
        if (global.gc) {
          global.gc()
          logger.info(`Memory after GC: ${getMemoryUsageMB()}MB`)
        }

      } catch (error: any) {
        logger.error(`❌ Failed processing account ${account_id} (archive_upload_id=${archiveUploadId}): ${error.message}`)
        
        try {
          const nextPhase = queueFirstPending ? 'ready_for_commit' : 'failed'
          const recorded = await finishArchiveUpload(
            sql,
            archiveUploadId,
            claimId,
            nextPhase,
          )
          if (!recorded) {
            logger.warn(
              `Commit lease no longer held; leaving the upload to its current owner (archive_upload_id=${archiveUploadId})`,
            )
          }
        } catch (statusError) {
          logger.error(`Failed to update status to failed for id=${archiveUploadId}: ${statusError}`)
        }
      } finally {
        heartbeat.stop()
      }
    }

    const endTime = new Date()
    const duration = (endTime.getTime() - startTime.getTime()) / 1000
    logger.debug(`Completed optimized batch processing at: ${endTime.toISOString()}`)
    logger.info(`Total processing time: ${duration}s`)
    logger.info(`Final memory usage: ${getMemoryUsageMB()}MB`)


    // Fills public.retweets targets from public.tweets text: corpus only.
    if (
      CONFIG.ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED &&
      CONFIG.PROCESS_RETWEETS &&
      archives_processed > 0
    ) {

      let startTimeRetweet = new Date()
      logger.debug(`Starting retweet processing at: ${startTimeRetweet.toISOString()}`)
      const retweets = await sql`
        WITH rt_matches AS (
          SELECT 
              r.tweet_id,
              t_original.tweet_id as original_tweet_id,
              ROW_NUMBER() OVER (PARTITION BY r.tweet_id ORDER BY t_original.created_at) as rn
          FROM public.retweets r
          JOIN public.tweets t_rt ON r.tweet_id = t_rt.tweet_id
          JOIN public.tweets t_original ON 
              TRIM(REGEXP_REPLACE(t_rt.full_text, '^RT @[^:]+:\s*', '', 'i')) = t_original.full_text
          WHERE r.retweeted_tweet_id IS NULL
          AND t_rt.full_text ~* '^RT @'
      )
      UPDATE public.retweets 
      SET retweeted_tweet_id = rt_matches.original_tweet_id
      FROM rt_matches
      WHERE retweets.tweet_id = rt_matches.tweet_id
      AND rt_matches.rn = 1;
      `
      let endTimeRetweet = new Date()
      let durationRetweet = (endTimeRetweet.getTime() - startTimeRetweet.getTime()) / 1000
      logger.debug(`Retweet processing completed at: ${endTimeRetweet.toISOString()}`)
      logger.info(`Total retweet processing time: ${durationRetweet}s`)
    }

  } finally {
    await sql.end()
  }
}

// Run if called directly
if (require.main === module) {
  main().catch((error) => {
    logger.error(`Fatal error: ${error}`)
    process.exit(1)
  })
}
