/**
 * Browser-safe v1 contract for Saved (private likes and bookmarks).
 * Zero server-only imports so UI components, route handlers, and extension
 * clients share the exact same types, limits, and strict validators.
 */
import { z } from 'zod'

export const SAVED_CONTRACT_VERSION = 1 as const

export const SAVED_SCOPES = [
  'all',
  'likes',
  'bookmarks',
  'both',
  'unavailable',
] as const
export type SavedScope = (typeof SAVED_SCOPES)[number]

export const SAVED_MODES = ['browse', 'keyword', 'semantic'] as const
export type SavedMode = (typeof SAVED_MODES)[number]

export const SAVED_SORTS = ['newest', 'recently_saved', 'relevance'] as const
export type SavedSort = (typeof SAVED_SORTS)[number]

export const SAVED_KINDS = ['like', 'bookmark'] as const
export type SavedKind = (typeof SAVED_KINDS)[number]

export const SAVED_SYNC_OPERATIONS = [
  'add',
  'remove',
  'observe',
  'reconcile',
] as const
export type SavedSyncOperation = (typeof SAVED_SYNC_OPERATIONS)[number]

export const SAVED_CONNECTION_ACTIONS = [
  'connect',
  'pause',
  'disconnect',
] as const
export type SavedConnectionAction = (typeof SAVED_CONNECTION_ACTIONS)[number]

export const SAVED_EVENT_OUTCOMES = [
  'applied',
  'stale_ignored',
  'rejected',
] as const
export type SavedEventOutcome = (typeof SAVED_EVENT_OUTCOMES)[number]

export const SAVED_DELETE_TARGETS = ['like', 'bookmark', 'all'] as const
export type SavedDeleteTarget = (typeof SAVED_DELETE_TARGETS)[number]

export const SAVED_BACKFILL_STATUSES = [
  'idle',
  'in_progress',
  'partial',
  'complete',
  'paused',
] as const
export type SavedBackfillStatus = (typeof SAVED_BACKFILL_STATUSES)[number]

export const SAVED_BACKFILL_UPDATE_STATUSES = [
  'in_progress',
  'partial',
  'complete',
] as const
export type SavedBackfillUpdateStatus =
  (typeof SAVED_BACKFILL_UPDATE_STATUSES)[number]

export const SAVED_PURGE_STATUSES = ['none', 'pending', 'complete'] as const
export type SavedPurgeStatus = (typeof SAVED_PURGE_STATUSES)[number]

export const SAVED_DEFAULT_PAGE_LIMIT = 30
export const SAVED_MAX_PAGE_LIMIT = 100
export const SAVED_MAX_QUERY_LENGTH = 500
export const SAVED_MAX_SYNC_BATCH_EVENTS = 500
export const SAVED_MAX_POSITION = 2_147_483_647
export const SAVED_MAX_SYNC_BODY_BYTES = 256 * 1024
export const SAVED_MAX_QUERY_BODY_BYTES = 16 * 1024
export const SAVED_MAX_CONNECTIONS_BODY_BYTES = 8 * 1024
export const SAVED_MAX_DELETE_BODY_BYTES = 4 * 1024
export const SAVED_INSTALLATION_HEADER = 'x-saved-installation'
export const SAVED_BINDING_HEADER = 'x-saved-binding'

export const SAVED_NUMERIC_ID_PATTERN = /^\d{1,20}$/
export const SAVED_POSITIVE_ID_PATTERN = /^[1-9]\d{0,19}$/
export const SAVED_INSTALLATION_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/
export const SAVED_SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/
export const SAVED_AUTHOR_PATTERN = /^@?[A-Za-z0-9_]{1,15}$/
const MAX_UINT64 = BigInt('18446744073709551615')
const MIN_TIMESTAMP_MS = Date.UTC(2000, 0, 1)
const MAX_TIMESTAMP_MS = Date.UTC(2100, 0, 1)
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const ISO_DATETIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/

export function isValidUInt64String(value: unknown): value is string {
  if (typeof value !== 'string' || !SAVED_NUMERIC_ID_PATTERN.test(value)) {
    return false
  }
  try {
    return BigInt(value) <= MAX_UINT64
  } catch {
    return false
  }
}

export function isValidPositiveUInt64String(value: unknown): value is string {
  if (typeof value !== 'string' || !SAVED_POSITIVE_ID_PATTERN.test(value)) {
    return false
  }
  try {
    return BigInt(value) <= MAX_UINT64
  } catch {
    return false
  }
}

export function normalizeSavedAuthor(value: string): string | null {
  const trimmed = value.trim().replace(/^@/, '').toLowerCase()
  return /^[a-z0-9_]{1,15}$/.test(trimmed) ? trimmed : null
}

function isBoundedIsoTimestamp(value: string): boolean {
  if (!ISO_DATETIME_PATTERN.test(value)) return false
  const ms = Date.parse(value)
  return Number.isFinite(ms) && ms >= MIN_TIMESTAMP_MS && ms <= MAX_TIMESTAMP_MS
}

function isValidDateOrIsoBound(value: string): boolean {
  if (DATE_ONLY_PATTERN.test(value)) {
    const ms = Date.parse(`${value}T00:00:00.000Z`)
    if (!Number.isFinite(ms)) return false
    return (
      new Date(ms).toISOString().slice(0, 10) === value &&
      ms >= MIN_TIMESTAMP_MS &&
      ms <= MAX_TIMESTAMP_MS
    )
  }
  return isBoundedIsoTimestamp(value)
}

function boundTimestampMs(value: string, endOfDay: boolean): number {
  if (DATE_ONLY_PATTERN.test(value)) {
    return Date.parse(
      `${value}${endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`,
    )
  }
  return Date.parse(value)
}

export const savedScopeSchema = z.enum(SAVED_SCOPES)
export const savedModeSchema = z.enum(SAVED_MODES)
export const savedSortSchema = z.enum(SAVED_SORTS)
export const savedKindSchema = z.enum(SAVED_KINDS)
export const savedSyncOperationSchema = z.enum(SAVED_SYNC_OPERATIONS)
export const savedConnectionActionSchema = z.enum(SAVED_CONNECTION_ACTIONS)
export const savedEventOutcomeSchema = z.enum(SAVED_EVENT_OUTCOMES)
export const savedDeleteTargetSchema = z.enum(SAVED_DELETE_TARGETS)

export const savedAccountIdSchema = z
  .string()
  .refine(isValidUInt64String, 'Account ID must be a valid UInt64 string')

export const savedTweetIdSchema = z
  .string()
  .refine(
    isValidPositiveUInt64String,
    'Tweet ID must be a canonical positive UInt64 string',
  )

export const savedInstallationIdSchema = z
  .string()
  .regex(
    SAVED_INSTALLATION_PATTERN,
    'Installation ID must be 8-128 URL-safe characters',
  )

export const savedIsoTimestampSchema = z
  .string()
  .refine(isBoundedIsoTimestamp, 'Timestamp must be a valid ISO-8601 datetime')

export const savedDateBoundSchema = z
  .string()
  .refine(
    isValidDateOrIsoBound,
    'Date filter must be YYYY-MM-DD or an ISO-8601 datetime',
  )

export const savedFiltersSchema = z
  .strictObject({
    author: z
      .string()
      .regex(SAVED_AUTHOR_PATTERN, 'Author must be a valid X handle')
      .transform((value) => value.replace(/^@/, '').toLowerCase())
      .nullable()
      .optional(),
    tweetDateFrom: savedDateBoundSchema.nullable().optional(),
    tweetDateTo: savedDateBoundSchema.nullable().optional(),
    savedDateFrom: savedDateBoundSchema.nullable().optional(),
    savedDateTo: savedDateBoundSchema.nullable().optional(),
    hasMedia: z.boolean().optional(),
    isReply: z.boolean().optional(),
  })
  .superRefine((filters, ctx) => {
    if (filters.tweetDateFrom && filters.tweetDateTo) {
      if (
        boundTimestampMs(filters.tweetDateFrom, false) >
        boundTimestampMs(filters.tweetDateTo, true)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['tweetDateTo'],
          message: 'tweetDateTo must be on or after tweetDateFrom',
        })
      }
    }
    if (filters.savedDateFrom && filters.savedDateTo) {
      if (
        boundTimestampMs(filters.savedDateFrom, false) >
        boundTimestampMs(filters.savedDateTo, true)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['savedDateTo'],
          message: 'savedDateTo must be on or after savedDateFrom',
        })
      }
    }
  })
export type SavedFilters = z.infer<typeof savedFiltersSchema>

export const savedQueryRequestSchema = z
  .strictObject({
    scope: savedScopeSchema.default('all'),
    mode: savedModeSchema.default('browse'),
    query: z
      .string()
      .max(SAVED_MAX_QUERY_LENGTH)
      .transform((value) => value.trim())
      .optional(),
    filters: savedFiltersSchema.optional(),
    sort: savedSortSchema.default('newest'),
    cursor: z.string().min(1).max(2048).nullable().optional(),
    limit: z
      .number()
      .int()
      .min(1)
      .max(SAVED_MAX_PAGE_LIMIT)
      .default(SAVED_DEFAULT_PAGE_LIMIT),
  })
  .superRefine((input, ctx) => {
    if ((input.mode === 'keyword' || input.mode === 'semantic') && !input.query) {
      ctx.addIssue({
        code: 'custom',
        path: ['query'],
        message: 'A search query is required for keyword and semantic modes',
      })
    }
    if (input.sort === 'relevance' && input.mode !== 'semantic') {
      ctx.addIssue({
        code: 'custom',
        path: ['sort'],
        message: 'Relevance sort is only available in semantic mode',
      })
    }
  })
export type SavedQueryRequest = z.infer<typeof savedQueryRequestSchema>
export type SavedQueryRequestInput = z.input<typeof savedQueryRequestSchema>

export const savedSyncEventSchema = z.strictObject({
  sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  baseRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  operation: savedSyncOperationSchema,
  tweetId: savedTweetIdSchema,
  observedAt: savedIsoTimestampSchema,
  savedAt: savedIsoTimestampSchema.nullable(),
  position: z.number().int().min(0).max(SAVED_MAX_POSITION).nullable(),
})
export type SavedSyncEvent = z.infer<typeof savedSyncEventSchema>

export const savedSyncRequestSchema = z.strictObject({
  generation: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  installation: savedInstallationIdSchema,
  kind: savedKindSchema,
  backfillStatus: z.enum(SAVED_BACKFILL_UPDATE_STATUSES).optional(),
  events: z
    .array(savedSyncEventSchema)
    .min(1)
    .max(SAVED_MAX_SYNC_BATCH_EVENTS),
})
export type SavedSyncRequest = z.infer<typeof savedSyncRequestSchema>

export const savedConnectionsRequestSchema = z.strictObject({
  kind: savedKindSchema,
  action: savedConnectionActionSchema,
  installation: savedInstallationIdSchema.optional(),
  bindingHash: z.string().regex(SAVED_SHA256_HEX_PATTERN).optional(),
})
export type SavedConnectionsRequest = z.infer<
  typeof savedConnectionsRequestSchema
>

export const savedDeleteRequestSchema = z.strictObject({
  target: savedDeleteTargetSchema,
})
export type SavedDeleteRequest = z.infer<typeof savedDeleteRequestSchema>

export interface SavedSourceRevision {
  generation: number
  writeRevision: number
  removalRevision: number
  appliedRevision: number
}

export interface SavedRevisionState {
  archive: string
  like: SavedSourceRevision
  bookmark: SavedSourceRevision
}

export interface SavedCounts {
  likes: number
  bookmarks: number
  both: number
  distinct: number
}

export interface SavedCoverage {
  cards: number
  /** Null on browse when no indexed-ID projection is available in ClickHouse. */
  indexed: number | null
  unavailable: number
}

export interface SavedTweetMedia {
  url: string
  type: string
  width?: number
  height?: number
}

export interface SavedTweetUrl {
  url: string
  expandedUrl: string | null
  displayUrl: string | null
}

export interface SavedQuotedTweet {
  id: string
  accountId?: string
  username: string
  name: string
  avatar: string | null
  text: string
  createdAt: string
  likes: number
  rts: number
  media: SavedTweetMedia[]
  isDeleted?: boolean
}

/**
 * Browser-safe tweet card payload shaped to match PortalTweet with optional
 * observedAt (never substituting save time) plus expanded URLs and reply context.
 */
export interface SavedTweetCard {
  id: string
  accountId?: string
  username: string
  name: string
  avatar: string | null
  text: string
  observedAt?: string
  createdAt: string
  likes: number
  rts: number
  retweetCountAvailable?: boolean
  media?: SavedTweetMedia[]
  quotedTweet?: SavedQuotedTweet
  conversationId?: string | null
  replyToTweetId?: string | null
  replyToUsername?: string | null
  urls?: SavedTweetUrl[]
}

export interface SavedItem {
  tweetId: string
  liked: boolean
  bookmarked: boolean
  likedAt: string | null
  bookmarkedAt: string | null
  savedGroup?: 'dated' | 'undated'
  card?: SavedTweetCard | null
}

export interface SavedQueryResponse {
  version: typeof SAVED_CONTRACT_VERSION
  scope: SavedScope
  mode: SavedMode
  sort: SavedSort
  revision: SavedRevisionState
  syncPending: boolean
  counts: SavedCounts
  coverage: SavedCoverage
  semanticAvailable: boolean
  items: SavedItem[]
  nextCursor: string | null
}

export interface SavedSourceStatus {
  kind: SavedKind
  enabled: boolean
  paused: boolean
  generation: number
  writeRevision: number
  removalRevision: number
  appliedGeneration: number | null
  appliedRevision: number | null
  activeDeviceCount: number
  lastAcceptedSequence: number
  lastSyncAt: string | null
  lastObservedAt: string | null
  backfillStatus: SavedBackfillStatus
  purgeStatus: SavedPurgeStatus
}

export type SavedProjectionHealth = 'ready' | 'unconfigured' | 'unavailable'

export interface SavedStatusAuthorizedResponse {
  version: typeof SAVED_CONTRACT_VERSION
  authorized: true
  authType: 'session' | 'bearer'
  semanticAvailable: boolean
  syncPending: boolean
  projectionStatus: SavedProjectionHealth
  projectionError: boolean
  archiveRevision: string | null
  sources: {
    like: SavedSourceStatus
    bookmark: SavedSourceStatus
  }
  installation?: {
    id: string
    status: 'active'
    generation: number
    kinds: SavedKind[]
    lastAcceptedSequence: number
  }
  counts: SavedCounts | null
  coverage: SavedCoverage | null
}

export interface SavedStatusUnauthorizedResponse {
  version: typeof SAVED_CONTRACT_VERSION
  authorized: false
}

export type SavedStatusResponse =
  | SavedStatusAuthorizedResponse
  | SavedStatusUnauthorizedResponse

export interface SavedSyncEventResult {
  sequence: number
  tweetId: string
  status: SavedEventOutcome
  itemRevision: number
  reason?: string
}

export interface SavedSyncResponse {
  version: typeof SAVED_CONTRACT_VERSION
  kind: SavedKind
  generation: number
  installation: string
  nextExpectedSequence: number
  writeRevision: number
  removalRevision: number
  results: SavedSyncEventResult[]
  replayed: boolean
}

export interface SavedConnectionsResponse {
  version: typeof SAVED_CONTRACT_VERSION
  kind: SavedKind
  action: SavedConnectionAction
  source: SavedSourceStatus
  installation?: {
    id: string
    status: 'active' | 'revoked'
    generation: number
    /** Returned once when the server issues a new installation credential. */
    credential?: string
  }
}

export interface SavedDeleteResponse {
  version: typeof SAVED_CONTRACT_VERSION
  target: SavedDeleteTarget
  generation: {
    like?: number
    bookmark?: number
  }
  installationsRevoked: number
  purgeStatus: SavedPurgeStatus
  publicArchiveUnchanged: true
}

export type SavedErrorCode =
  | 'auth_required'
  | 'identity_required'
  | 'forbidden_origin'
  | 'bearer_not_allowed'
  | 'invalid_request'
  | 'payload_too_large'
  | 'installation_revoked'
  | 'generation_mismatch'
  | 'sequence_gap'
  | 'projection_lag'
  | 'projection_unavailable'
  | 'semantic_not_enabled'
  | 'gateway_unavailable'
  | 'store_unavailable'
  | 'invalid_cursor'
  | 'rate_limited'

export interface SavedErrorResponse {
  error: string
  code: SavedErrorCode
  semanticAvailable?: boolean
  expectedSequence?: number
  generation?: number
  retryable?: boolean
  retryAfterSeconds?: number
}

export function parseSavedQueryRequest(input: unknown) {
  return savedQueryRequestSchema.safeParse(input)
}

export function parseSavedSyncRequest(input: unknown) {
  return savedSyncRequestSchema.safeParse(input)
}

export function parseSavedConnectionsRequest(input: unknown) {
  return savedConnectionsRequestSchema.safeParse(input)
}

export function parseSavedDeleteRequest(input: unknown) {
  return savedDeleteRequestSchema.safeParse(input)
}
