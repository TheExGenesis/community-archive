import 'server-only'

import {
  fetchTweetCards,
  type ClickHouseTweetCard,
} from '@/lib/clickhouseCorpusReads'
import {
  fetchAnalyticsGatewayJson,
  postAnalyticsGatewayJson,
  AnalyticsGatewayError,
  type AnalyticsGatewayFetcher,
  type AnalyticsGatewayPostFetcher,
} from '@/lib/clickhouseGateway'
import type { ClickHouseTweetDetail } from '@/lib/clickhouseTweetPage'
import {
  SAVED_CONTRACT_VERSION,
  isValidUInt64String,
  type SavedCounts,
  type SavedCoverage,
  type SavedErrorCode,
  type SavedFilters,
  type SavedItem,
  type SavedQueryRequest,
  type SavedQueryResponse,
  type SavedQuotedTweet,
  type SavedRevisionState,
  type SavedScope,
  type SavedSort,
  type SavedSourceRevision,
  type SavedTweetCard,
  type SavedTweetMedia,
} from './contract'
import {
  getSavedSemanticSearchProvider,
  SavedSemanticNotEnabledError,
  type SavedSemanticSearchProvider,
} from './semantic'

export class SavedGatewayError extends Error {
  constructor(
    readonly status: 400 | 409 | 501 | 502 | 503,
    readonly code: SavedErrorCode,
    message: string,
    readonly retryable = false,
  ) {
    super(message)
  }
}

export interface SavedAuthoritativeSourceState {
  generation: number
  writeRevision: number
  removalRevision: number
}

export interface SavedAuthoritativeState {
  like: SavedAuthoritativeSourceState
  bookmark: SavedAuthoritativeSourceState
}

export interface SavedProjectedSourceState {
  appliedGeneration: number
  appliedRevision: number
}

export interface SavedProjectionStatus {
  archiveRevision: string
  like: SavedProjectedSourceState
  bookmark: SavedProjectedSourceState
  counts: SavedCounts
  coverage: SavedCoverage
}

export interface SavedGatewayItemRow {
  tweetId: string
  liked: boolean
  bookmarked: boolean
  likedAt: string | null
  bookmarkedAt: string | null
  savedGroup?: 'dated' | 'undated'
}

export interface SavedGatewayCollectionsResponse {
  revision: SavedRevisionState & {
    like: SavedSourceRevision & { appliedGeneration?: number }
    bookmark: SavedSourceRevision & { appliedGeneration?: number }
  }
  syncPending: boolean
  counts: SavedCounts
  coverage: SavedCoverage
  items: SavedGatewayItemRow[]
  nextCursor: string | null
}

export interface SavedGatewayDeps {
  gatewayFetcher?: AnalyticsGatewayFetcher
  gatewayPostFetcher?: AnalyticsGatewayPostFetcher
  cardsFetcher?: (
    tweetIds: Iterable<string>,
  ) => Promise<Map<string, ClickHouseTweetCard>>
  semanticProvider?: SavedSemanticSearchProvider
  baseUrl?: string
  token?: string
}

function savedGatewayConfig(deps: SavedGatewayDeps): {
  baseUrl: string
  token: string
} {
  // Keep private Saved gateway credentials strictly separate from public v1.
  const baseUrl = deps.baseUrl ?? process.env.CLICKHOUSE_SAVED_API_URL
  const token = deps.token ?? process.env.CLICKHOUSE_SAVED_API_TOKEN
  if (!baseUrl || !token) {
    throw new SavedGatewayError(
      503,
      'gateway_unavailable',
      'Saved collections gateway is not configured.',
      true,
    )
  }
  return { baseUrl, token }
}

const safeCount = (value: unknown): number => {
  const parsed = Number(value ?? 0)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0
}

const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null

function normalizeTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalized = /[zZ]$|[+-]\d\d:\d\d$/.test(value)
    ? value
    : `${value.replace(' ', 'T')}Z`
  const parsed = new Date(normalized)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function mapMedia(value: unknown): SavedTweetMedia[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item): SavedTweetMedia[] => {
    const url = nonEmpty(item?.mediaUrl)
    const type = nonEmpty(item?.mediaType)
    if (!url || !type) return []
    const width = Number(item.width)
    const height = Number(item.height)
    return [
      {
        url,
        type,
        ...(Number.isFinite(width) && width > 0 ? { width } : {}),
        ...(Number.isFinite(height) && height > 0 ? { height } : {}),
      },
    ]
  })
}

function mapTweetDetail(row: ClickHouseTweetDetail): SavedQuotedTweet | null {
  const id = nonEmpty(row.tweetId)
  const createdAt = normalizeTimestamp(row.createdAt)
  if (!id || !isValidUInt64String(id) || !createdAt) return null
  if (typeof row.fullText !== 'string') return null
  const username = nonEmpty(row.username) ?? 'unknown_user'
  const accountId = nonEmpty(row.accountId)
  return {
    id,
    ...(accountId && isValidUInt64String(accountId) ? { accountId } : {}),
    username,
    name: nonEmpty(row.accountDisplayName) ?? username,
    avatar: nonEmpty(row.avatarMediaUrl),
    text: row.fullText,
    createdAt,
    likes: safeCount(row.favoriteCount),
    rts: safeCount(row.retweetCount),
    media: mapMedia(row.media),
  }
}

/**
 * Maps a canonical ClickHouse tweet card to SavedTweetCard.
 * Preserves full text, media dimensions, nested quotes, URLs, and reply
 * context. Leaves `observedAt` omitted (never substituting save time or
 * tweet creation time).
 */
export function mapClickHouseCardToSavedCard(
  row: ClickHouseTweetCard,
): SavedTweetCard | null {
  const base = mapTweetDetail(row)
  if (!base) return null
  const quoteTweetId = nonEmpty(row.quoteTweetId)
  const quoted = row.quotedTweet ? mapTweetDetail(row.quotedTweet) : null
  const quotedTweet: SavedQuotedTweet | undefined = quoted
    ? quoted
    : quoteTweetId && isValidUInt64String(quoteTweetId)
      ? {
          id: quoteTweetId,
          username: '',
          name: '',
          avatar: null,
          text: '',
          createdAt: base.createdAt,
          likes: 0,
          rts: 0,
          media: [],
          isDeleted: true,
        }
      : undefined
  const urls = Array.isArray(row.urls)
    ? row.urls
        .filter((u) => typeof u?.url === 'string' && u.url.length > 0)
        .map((u) => ({
          url: u.url,
          expandedUrl: typeof u.expandedUrl === 'string' ? u.expandedUrl : null,
          displayUrl: typeof u.displayUrl === 'string' ? u.displayUrl : null,
        }))
    : []
  const conversationId = nonEmpty(row.conversationId)
  const replyToTweetId = nonEmpty(row.replyToTweetId)
  const replyToUsername = nonEmpty(row.replyToUsername)
  return {
    ...base,
    retweetCountAvailable:
      row.retweetCount !== null && row.retweetCount !== undefined,
    ...(quotedTweet ? { quotedTweet } : {}),
    conversationId:
      conversationId && isValidUInt64String(conversationId)
        ? conversationId
        : null,
    replyToTweetId:
      replyToTweetId && isValidUInt64String(replyToTweetId)
        ? replyToTweetId
        : null,
    replyToUsername,
    urls,
  }
}

/**
 * Enforces projection safety invariants:
 * - Fail closed whenever `appliedGeneration < currentGeneration` or
 *   `appliedRevision < removalRevision` so removed/revoked items are never
 *   served from a stale snapshot.
 * - Allow additive lag (`appliedRevision < writeRevision` while
 *   `appliedRevision >= removalRevision`) with `syncPending: true`.
 */
export function evaluateProjectionReadiness(
  authoritative: SavedAuthoritativeState,
  projected: {
    like: SavedProjectedSourceState
    bookmark: SavedProjectedSourceState
  },
): { syncPending: boolean } {
  for (const kind of ['like', 'bookmark'] as const) {
    const auth = authoritative[kind]
    const proj = projected[kind]
    if (
      !Number.isSafeInteger(proj.appliedGeneration) ||
      !Number.isSafeInteger(proj.appliedRevision)
    ) {
      throw new SavedGatewayError(
        503,
        'projection_unavailable',
        'Saved projection status is invalid.',
        true,
      )
    }
    if (proj.appliedGeneration < auth.generation) {
      throw new SavedGatewayError(
        503,
        'projection_lag',
        'Saved data is updating after a reset. Please retry shortly.',
        true,
      )
    }
    if (proj.appliedRevision < auth.removalRevision) {
      throw new SavedGatewayError(
        503,
        'projection_lag',
        'Saved removals are still being applied. Please retry shortly.',
        true,
      )
    }
  }

  const syncPending =
    projected.like.appliedRevision < authoritative.like.writeRevision ||
    projected.bookmark.appliedRevision < authoritative.bookmark.writeRevision
  return { syncPending }
}

function buildCollectionsPostBody(
  ownerAccountId: string,
  input: SavedQueryRequest,
  authoritative: SavedAuthoritativeState,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    ownerId: ownerAccountId,
    scope: input.scope,
    mode: input.mode,
    sort: input.sort,
    limit: input.limit,
    likeGeneration: authoritative.like.generation,
    bookmarkGeneration: authoritative.bookmark.generation,
    likeRemovalRevision: authoritative.like.removalRevision,
    bookmarkRemovalRevision: authoritative.bookmark.removalRevision,
  }
  if (input.query) body.query = input.query
  if (input.cursor) body.cursor = input.cursor
  if (input.filters) body.filters = input.filters
  return body
}

function isValidRevisionShape(value: unknown): value is SavedSourceRevision & {
  appliedGeneration?: number
} {
  if (!value || typeof value !== 'object') return false
  const r = value as Record<string, unknown>
  return (
    typeof r.generation === 'number' &&
    typeof r.writeRevision === 'number' &&
    typeof r.removalRevision === 'number' &&
    typeof r.appliedRevision === 'number'
  )
}

function mapGatewayFailure(error: unknown): never {
  if (
    error instanceof SavedGatewayError ||
    error instanceof SavedSemanticNotEnabledError
  ) {
    throw error
  }
  if (error instanceof AnalyticsGatewayError) {
    if (error.status === 400) {
      throw new SavedGatewayError(
        400,
        'invalid_cursor',
        'The requested page cursor or filter is no longer valid.',
      )
    }
    if (error.status === 409) {
      throw new SavedGatewayError(
        409,
        'projection_lag',
        'Saved snapshot changed. Reload to continue.',
        true,
      )
    }
    if (error.status === 503) {
      throw new SavedGatewayError(
        503,
        'projection_lag',
        'Saved projection is temporarily unavailable.',
        true,
      )
    }
  }
  throw new SavedGatewayError(
    502,
    'gateway_unavailable',
    'Saved collections are temporarily unavailable. Please try again.',
    true,
  )
}

export type SavedProjectionStatusResult =
  | { ok: true; status: SavedProjectionStatus }
  | { ok: false; reason: 'unconfigured' | 'error' }

export async function fetchSavedProjectionStatus(
  ownerAccountId: string,
  authoritative: SavedAuthoritativeState,
  deps: SavedGatewayDeps = {},
): Promise<SavedProjectionStatusResult> {
  const baseUrl = deps.baseUrl ?? process.env.CLICKHOUSE_SAVED_API_URL
  const token = deps.token ?? process.env.CLICKHOUSE_SAVED_API_TOKEN
  if (!baseUrl || !token) return { ok: false, reason: 'unconfigured' }

  const postFetcher = deps.gatewayPostFetcher ?? postAnalyticsGatewayJson
  try {
    const res = await postFetcher<SavedProjectionStatus>(
      ['saved-status'],
      {
        ownerId: ownerAccountId,
        likeGeneration: authoritative.like.generation,
        bookmarkGeneration: authoritative.bookmark.generation,
        likeRemovalRevision: authoritative.like.removalRevision,
        bookmarkRemovalRevision: authoritative.bookmark.removalRevision,
      },
      {
        baseUrl,
        token,
        timeoutMs: 8_000,
      },
    )
    if (
      !res ||
      typeof res.archiveRevision !== 'string' ||
      !res.like ||
      !res.bookmark
    ) {
      return { ok: false, reason: 'error' }
    }
    return { ok: true, status: res }
  } catch {
    return { ok: false, reason: 'error' }
  }
}

export async function querySavedCollections(
  ownerAccountId: string,
  input: SavedQueryRequest,
  authoritative: SavedAuthoritativeState,
  deps: SavedGatewayDeps = {},
): Promise<SavedQueryResponse> {
  const semanticProvider =
    deps.semanticProvider ?? getSavedSemanticSearchProvider()

  if (input.mode === 'semantic') {
    if (!semanticProvider.isAvailable()) {
      throw new SavedSemanticNotEnabledError()
    }
    if (input.scope === 'unavailable') {
      throw new SavedGatewayError(
        400,
        'invalid_request',
        'Semantic search is not available for unavailable items.',
      )
    }

    const projectionResult = await fetchSavedProjectionStatus(
      ownerAccountId,
      authoritative,
      deps,
    )
    if (!projectionResult.ok) {
      throw new SavedGatewayError(
        503,
        'projection_unavailable',
        'Saved projection is temporarily unavailable.',
        true,
      )
    }
    const proj = projectionResult.status
    const { syncPending } = evaluateProjectionReadiness(authoritative, {
      like: proj.like,
      bookmark: proj.bookmark,
    })

    const revision: SavedRevisionState = {
      archive: proj.archiveRevision,
      like: {
        generation: authoritative.like.generation,
        writeRevision: authoritative.like.writeRevision,
        removalRevision: authoritative.like.removalRevision,
        appliedRevision: proj.like.appliedRevision,
      },
      bookmark: {
        generation: authoritative.bookmark.generation,
        writeRevision: authoritative.bookmark.writeRevision,
        removalRevision: authoritative.bookmark.removalRevision,
        appliedRevision: proj.bookmark.appliedRevision,
      },
    }

    const searchResult = await semanticProvider.search({
      scope: {
        ownerAccountId,
        scope: input.scope,
        filters: input.filters,
        revision,
      },
      query: input.query ?? '',
      limit: input.limit,
      cursor: input.cursor ?? null,
    })

    const fetcher = deps.gatewayFetcher ?? fetchAnalyticsGatewayJson
    const cardsFetcher =
      deps.cardsFetcher ??
      ((ids: Iterable<string>) => fetchTweetCards(ids, { fetcher }))
    const hitIds = searchResult.hits
      .map((hit) => hit.tweetId)
      .filter((id) => isValidUInt64String(id))

    let cardsMap: Map<string, ClickHouseTweetCard>
    try {
      cardsMap = hitIds.length > 0 ? await cardsFetcher(hitIds) : new Map()
    } catch (error) {
      mapGatewayFailure(error)
    }

    const items: SavedItem[] = []
    for (const hit of searchResult.hits) {
      const cardRow = cardsMap.get(hit.tweetId)
      if (!cardRow) continue
      const card = mapClickHouseCardToSavedCard(cardRow)
      if (!card) continue
      items.push({
        tweetId: hit.tweetId,
        liked: input.scope === 'likes' || input.scope === 'both',
        bookmarked: input.scope === 'bookmarks' || input.scope === 'both',
        likedAt: null,
        bookmarkedAt: null,
        card,
      })
    }

    return {
      version: SAVED_CONTRACT_VERSION,
      scope: input.scope,
      mode: input.mode,
      sort: input.sort,
      revision,
      syncPending,
      counts: proj.counts,
      coverage: {
        cards: proj.coverage.cards,
        indexed: searchResult.indexedCount,
        unavailable: proj.coverage.unavailable,
      },
      semanticAvailable: true,
      items,
      nextCursor: searchResult.nextCursor,
    }
  }

  const { baseUrl, token } = savedGatewayConfig(deps)
  const fetcher = deps.gatewayFetcher ?? fetchAnalyticsGatewayJson
  const postFetcher = deps.gatewayPostFetcher ?? postAnalyticsGatewayJson
  const cardsFetcher =
    deps.cardsFetcher ??
    ((ids: Iterable<string>) => fetchTweetCards(ids, { fetcher }))

  let raw: SavedGatewayCollectionsResponse
  try {
    raw = await postFetcher<SavedGatewayCollectionsResponse>(
      ['saved-collections'],
      buildCollectionsPostBody(ownerAccountId, input, authoritative),
      { baseUrl, token, timeoutMs: 15_000 },
    )
  } catch (error) {
    mapGatewayFailure(error)
  }

  if (
    !raw ||
    typeof raw !== 'object' ||
    !raw.revision ||
    typeof raw.revision.archive !== 'string' ||
    !isValidRevisionShape(raw.revision.like) ||
    !isValidRevisionShape(raw.revision.bookmark) ||
    !Array.isArray(raw.items) ||
    !raw.counts ||
    !raw.coverage
  ) {
    throw new SavedGatewayError(
      502,
      'gateway_unavailable',
      'Saved collections gateway returned an invalid response.',
      true,
    )
  }

  const { syncPending: lagPending } = evaluateProjectionReadiness(
    authoritative,
    {
      like: {
        appliedGeneration:
          raw.revision.like.appliedGeneration ?? raw.revision.like.generation,
        appliedRevision: raw.revision.like.appliedRevision,
      },
      bookmark: {
        appliedGeneration:
          raw.revision.bookmark.appliedGeneration ??
          raw.revision.bookmark.generation,
        appliedRevision: raw.revision.bookmark.appliedRevision,
      },
    },
  )

  const items: SavedItem[] = []
  if (input.scope === 'unavailable') {
    for (const row of raw.items) {
      if (!isValidUInt64String(row.tweetId)) continue
      items.push({
        tweetId: row.tweetId,
        liked: Boolean(row.liked),
        bookmarked: Boolean(row.bookmarked),
        likedAt: row.likedAt ?? null,
        bookmarkedAt: row.bookmarkedAt ?? null,
        card: null,
      })
    }
  } else {
    const requestedIds = raw.items
      .map((row) => row.tweetId)
      .filter((id) => isValidUInt64String(id))
    let cardsMap: Map<string, ClickHouseTweetCard>
    try {
      cardsMap =
        requestedIds.length > 0 ? await cardsFetcher(requestedIds) : new Map()
    } catch (error) {
      mapGatewayFailure(error)
    }

    for (const row of raw.items) {
      const cardRow = cardsMap.get(row.tweetId)
      if (!cardRow) continue
      const card = mapClickHouseCardToSavedCard(cardRow)
      if (!card) continue
      items.push({
        tweetId: row.tweetId,
        liked: Boolean(row.liked),
        bookmarked: Boolean(row.bookmarked),
        likedAt: row.likedAt ?? null,
        bookmarkedAt: row.bookmarkedAt ?? null,
        ...(row.savedGroup ? { savedGroup: row.savedGroup } : {}),
        card,
      })
    }
  }

  return {
    version: SAVED_CONTRACT_VERSION,
    scope: input.scope,
    mode: input.mode,
    sort: input.sort,
    revision: {
      archive: raw.revision.archive,
      like: {
        generation: authoritative.like.generation,
        writeRevision: authoritative.like.writeRevision,
        removalRevision: authoritative.like.removalRevision,
        appliedRevision: raw.revision.like.appliedRevision,
      },
      bookmark: {
        generation: authoritative.bookmark.generation,
        writeRevision: authoritative.bookmark.writeRevision,
        removalRevision: authoritative.bookmark.removalRevision,
        appliedRevision: raw.revision.bookmark.appliedRevision,
      },
    },
    syncPending: Boolean(raw.syncPending || lagPending),
    counts: raw.counts,
    coverage: {
      cards: raw.coverage.cards,
      indexed:
        typeof raw.coverage.indexed === 'number' ? raw.coverage.indexed : null,
      unavailable: raw.coverage.unavailable,
    },
    semanticAvailable: semanticProvider.isAvailable(),
    items,
    nextCursor: typeof raw.nextCursor === 'string' ? raw.nextCursor : null,
  }
}

// ─── Local / Testable Memory Oracle Adapter ──────────────────────────────────

export interface SavedFixtureArchiveLike {
  account_id: string
  liked_tweet_id: string
  archive_upload_id: string
  is_tombstone: number
  source: string
  event_id: string
  observed_at: string
}

export interface SavedFixturePrivateRow {
  owner_id: string
  tweet_id: string
  kind: 'like' | 'bookmark'
  state: 'present' | 'removed'
  source: string
  generation: number
  revision: number
  saved_at: string | null
  observed_at: string | null
  source_position: number | null
}

export interface SavedCollectionsFixture {
  verifiedOwner: string
  workerOutput: {
    account_likes: SavedFixtureArchiveLike[]
  }
  proposedPrivateRows: SavedFixturePrivateRow[]
  gatewayCards: {
    data: {
      tweets: ClickHouseTweetCard[]
    }
  }
  indexedCandidateIds: string[]
}

interface OracleMembershipEntry {
  tweetId: string
  liked: boolean
  bookmarked: boolean
  likedAt: string | null
  bookmarkedAt: string | null
  savedPosition: number | null
}

interface OracleCursorPayload {
  offset: number
  owner: string
  scope: SavedScope
  mode: string
  query: string
  sort: SavedSort
  filters: string
  archive: string
  likeGen: number
  bookmarkGen: number
  likeRev: number
  bookmarkRev: number
}

function latestSavedDate(entry: OracleMembershipEntry): string | null {
  if (entry.likedAt && entry.bookmarkedAt) {
    return Date.parse(entry.likedAt) >= Date.parse(entry.bookmarkedAt)
      ? entry.likedAt
      : entry.bookmarkedAt
  }
  return entry.bookmarkedAt ?? entry.likedAt ?? null
}

function matchesDateRange(
  timestamp: string | null,
  from?: string | null,
  to?: string | null,
): boolean {
  if (!from && !to) return true
  if (!timestamp) return false
  const valueMs = Date.parse(timestamp)
  if (!Number.isFinite(valueMs)) return false
  if (from) {
    const fromMs = /^\d{4}-\d{2}-\d{2}$/.test(from)
      ? Date.parse(`${from}T00:00:00.000Z`)
      : Date.parse(from)
    if (valueMs < fromMs) return false
  }
  if (to) {
    const toMs = /^\d{4}-\d{2}-\d{2}$/.test(to)
      ? Date.parse(`${to}T23:59:59.999Z`)
      : Date.parse(to)
    if (valueMs > toMs) return false
  }
  return true
}

function matchesFilters(
  entry: OracleMembershipEntry,
  card: ClickHouseTweetCard | null,
  filters: SavedFilters | undefined,
): boolean {
  if (!filters) return true
  if (filters.author) {
    if (!card || (card.username ?? '').toLowerCase() !== filters.author) {
      return false
    }
  }
  if (filters.tweetDateFrom || filters.tweetDateTo) {
    if (
      !card ||
      !matchesDateRange(
        card.createdAt,
        filters.tweetDateFrom,
        filters.tweetDateTo,
      )
    ) {
      return false
    }
  }
  if (filters.savedDateFrom || filters.savedDateTo) {
    const saved = latestSavedDate(entry)
    if (!matchesDateRange(saved, filters.savedDateFrom, filters.savedDateTo)) {
      return false
    }
  }
  if (typeof filters.hasMedia === 'boolean') {
    const hasMedia = Boolean(card && card.media.length > 0)
    if (hasMedia !== filters.hasMedia) return false
  }
  if (typeof filters.isReply === 'boolean') {
    const isReply = Boolean(card && card.replyToTweetId)
    if (isReply !== filters.isReply) return false
  }
  return true
}

function matchesKeyword(card: ClickHouseTweetCard, query: string): boolean {
  const haystack = card.fullText.toLowerCase()
  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term.length > 0)
  return terms.every((term) => haystack.includes(term))
}

function compareNumericTweetIdsDesc(a: string, b: string): number {
  const diff = BigInt(b) - BigInt(a)
  return diff > BigInt(0) ? 1 : diff < BigInt(0) ? -1 : 0
}

/**
 * In-memory oracle matching `docs/examples/saved-collections.json` for unit
 * tests and local fixture verification without any production connection.
 */
export function createSavedMemoryOracle(fixture: SavedCollectionsFixture) {
  let archiveLikes = fixture.workerOutput.account_likes.map((row) => ({
    ...row,
  }))
  let privateRows = fixture.proposedPrivateRows.map((row) => ({ ...row }))
  const cardsById = new Map<string, ClickHouseTweetCard>(
    fixture.gatewayCards.data.tweets.map((card) => [card.tweetId, card]),
  )
  let archiveRevision = 'example-snapshot'
  const indexedSet = new Set(fixture.indexedCandidateIds)

  const stateByOwner = new Map<
    string,
    {
      authoritative: SavedAuthoritativeState
      projected: {
        like: SavedProjectedSourceState
        bookmark: SavedProjectedSourceState
      }
    }
  >()

  function getOrInitState(ownerAccountId: string) {
    let state = stateByOwner.get(ownerAccountId)
    if (!state) {
      const ownerRows = privateRows.filter((r) => r.owner_id === ownerAccountId)
      const maxRev = (kind: 'like' | 'bookmark') =>
        ownerRows
          .filter((r) => r.kind === kind)
          .reduce((acc, r) => Math.max(acc, r.revision), 0)
      const maxRem = (kind: 'like' | 'bookmark') =>
        ownerRows
          .filter((r) => r.kind === kind && r.state === 'removed')
          .reduce((acc, r) => Math.max(acc, r.revision), 0)
      const maxGen = (kind: 'like' | 'bookmark') =>
        Math.max(
          1,
          ...ownerRows.filter((r) => r.kind === kind).map((r) => r.generation),
        )
      state = {
        authoritative: {
          like: {
            generation: maxGen('like'),
            writeRevision: maxRev('like'),
            removalRevision: maxRem('like'),
          },
          bookmark: {
            generation: maxGen('bookmark'),
            writeRevision: maxRev('bookmark'),
            removalRevision: maxRem('bookmark'),
          },
        },
        projected: {
          like: {
            appliedGeneration: maxGen('like'),
            appliedRevision: maxRev('like'),
          },
          bookmark: {
            appliedGeneration: maxGen('bookmark'),
            appliedRevision: maxRev('bookmark'),
          },
        },
      }
      stateByOwner.set(ownerAccountId, state)
    }
    return state
  }

  function computeMembership(
    ownerAccountId: string,
    projected: {
      like: SavedProjectedSourceState
      bookmark: SavedProjectedSourceState
    },
  ): OracleMembershipEntry[] {
    const entries = new Map<string, OracleMembershipEntry>()
    const ensure = (tweetId: string) => {
      let existing = entries.get(tweetId)
      if (!existing) {
        existing = {
          tweetId,
          liked: false,
          bookmarked: false,
          likedAt: null,
          bookmarkedAt: null,
          savedPosition: null,
        }
        entries.set(tweetId, existing)
      }
      return existing
    }

    // 1. Archive likes baseline (deduped across live uploads).
    const liveArchiveLikes = new Set<string>()
    for (const row of archiveLikes) {
      if (row.account_id !== ownerAccountId || row.is_tombstone !== 0) continue
      liveArchiveLikes.add(row.liked_tweet_id)
    }
    for (const tweetId of Array.from(liveArchiveLikes)) {
      ensure(tweetId).liked = true
    }

    // 2. Latest private row per (owner, kind, tweet_id) up to applied revision/generation.
    const latestPrivate = new Map<string, SavedFixturePrivateRow>()
    for (const row of privateRows) {
      if (row.owner_id !== ownerAccountId) continue
      const proj = projected[row.kind]
      if (row.generation !== proj.appliedGeneration) continue
      if (row.revision > proj.appliedRevision) continue
      const key = `${row.kind}:${row.tweet_id}`
      const prev = latestPrivate.get(key)
      if (!prev || row.revision >= prev.revision) {
        latestPrivate.set(key, row)
      }
    }

    for (const row of Array.from(latestPrivate.values())) {
      const entry = ensure(row.tweet_id)
      if (row.kind === 'like') {
        if (row.state === 'removed') {
          entry.liked = false
          entry.likedAt = null
        } else {
          entry.liked = true
          if (row.saved_at) entry.likedAt = row.saved_at
        }
      } else {
        if (row.state === 'removed') {
          entry.bookmarked = false
          entry.bookmarkedAt = null
        } else {
          entry.bookmarked = true
          if (row.saved_at) entry.bookmarkedAt = row.saved_at
          if (row.source_position !== null) {
            entry.savedPosition = row.source_position
          }
        }
      }
    }

    return Array.from(entries.values()).filter((e) => e.liked || e.bookmarked)
  }

  return {
    getState(ownerAccountId: string) {
      return getOrInitState(ownerAccountId)
    },
    setLag(
      ownerAccountId: string,
      kind: 'like' | 'bookmark',
      patch: Partial<SavedProjectedSourceState & SavedAuthoritativeSourceState>,
    ) {
      const state = getOrInitState(ownerAccountId)
      if (patch.generation !== undefined)
        state.authoritative[kind].generation = patch.generation
      if (patch.writeRevision !== undefined)
        state.authoritative[kind].writeRevision = patch.writeRevision
      if (patch.removalRevision !== undefined)
        state.authoritative[kind].removalRevision = patch.removalRevision
      if (patch.appliedGeneration !== undefined)
        state.projected[kind].appliedGeneration = patch.appliedGeneration
      if (patch.appliedRevision !== undefined)
        state.projected[kind].appliedRevision = patch.appliedRevision
    },
    removeBookmark(ownerAccountId: string, tweetId: string) {
      const state = getOrInitState(ownerAccountId)
      const nextRev = state.authoritative.bookmark.writeRevision + 1
      privateRows.push({
        owner_id: ownerAccountId,
        tweet_id: tweetId,
        kind: 'bookmark',
        state: 'removed',
        source: 'stream',
        generation: state.authoritative.bookmark.generation,
        revision: nextRev,
        saved_at: null,
        observed_at: new Date().toISOString(),
        source_position: null,
      })
      state.authoritative.bookmark.writeRevision = nextRev
      state.authoritative.bookmark.removalRevision = nextRev
      state.projected.bookmark.appliedRevision = nextRev
    },
    purgeArchiveUpload(uploadId: string) {
      archiveLikes = archiveLikes.filter(
        (row) => row.archive_upload_id !== uploadId,
      )
      archiveRevision = `${archiveRevision}:purged-${uploadId}`
    },
    getSemanticCandidateIds(ownerAccountId: string): string[] {
      const state = getOrInitState(ownerAccountId)
      const members = computeMembership(ownerAccountId, state.projected)
      return members
        .filter((m) => cardsById.has(m.tweetId) && indexedSet.has(m.tweetId))
        .map((m) => m.tweetId)
        .sort(compareNumericTweetIdsDesc)
    },
    query(
      ownerAccountId: string,
      input: SavedQueryRequest,
    ): SavedQueryResponse {
      if (input.mode === 'semantic') {
        throw new SavedSemanticNotEnabledError()
      }
      const state = getOrInitState(ownerAccountId)
      const { syncPending } = evaluateProjectionReadiness(
        state.authoritative,
        state.projected,
      )

      const allMembers = computeMembership(ownerAccountId, state.projected)
      const counts: SavedCounts = {
        likes: allMembers.filter((m) => m.liked).length,
        bookmarks: allMembers.filter((m) => m.bookmarked).length,
        both: allMembers.filter((m) => m.liked && m.bookmarked).length,
        distinct: allMembers.length,
      }
      const cardCount = allMembers.filter((m) =>
        cardsById.has(m.tweetId),
      ).length
      const coverage: SavedCoverage = {
        cards: cardCount,
        indexed: null,
        unavailable: allMembers.length - cardCount,
      }

      const filtersKey = JSON.stringify(input.filters ?? {})
      let offset = 0
      if (input.cursor) {
        try {
          const decoded = JSON.parse(
            Buffer.from(input.cursor, 'base64url').toString('utf8'),
          ) as OracleCursorPayload
          if (
            decoded.owner !== ownerAccountId ||
            decoded.scope !== input.scope ||
            decoded.mode !== input.mode ||
            decoded.query !== (input.query ?? '') ||
            decoded.sort !== input.sort ||
            decoded.filters !== filtersKey ||
            decoded.archive !== archiveRevision ||
            decoded.likeGen !== state.authoritative.like.generation ||
            decoded.bookmarkGen !== state.authoritative.bookmark.generation ||
            decoded.likeRev !== state.projected.like.appliedRevision ||
            decoded.bookmarkRev !== state.projected.bookmark.appliedRevision ||
            !Number.isSafeInteger(decoded.offset) ||
            decoded.offset < 0
          ) {
            throw new Error('cursor_mismatch')
          }
          offset = decoded.offset
        } catch {
          throw new SavedGatewayError(
            400,
            'invalid_cursor',
            'The page cursor is expired or does not match the current query.',
          )
        }
      }

      let filtered = allMembers.filter((m) => {
        if (input.scope === 'likes') return m.liked
        if (input.scope === 'bookmarks') return m.bookmarked
        if (input.scope === 'both') return m.liked && m.bookmarked
        if (input.scope === 'unavailable') return !cardsById.has(m.tweetId)
        return true
      })

      if (input.scope !== 'unavailable') {
        filtered = filtered.filter((m) => cardsById.has(m.tweetId))
      }

      filtered = filtered.filter((m) =>
        matchesFilters(m, cardsById.get(m.tweetId) ?? null, input.filters),
      )

      if (input.mode === 'keyword' && input.query) {
        filtered = filtered.filter((m) => {
          const card = cardsById.get(m.tweetId)
          return card ? matchesKeyword(card, input.query!) : false
        })
      }

      filtered.sort((a, b) => {
        if (input.sort === 'recently_saved') {
          const aSaved = latestSavedDate(a)
          const bSaved = latestSavedDate(b)
          const aDated = aSaved !== null
          const bDated = bSaved !== null
          if (aDated !== bDated) return aDated ? -1 : 1
          if (aSaved && bSaved) {
            const diff = Date.parse(bSaved) - Date.parse(aSaved)
            if (diff !== 0) return diff
          }
          return compareNumericTweetIdsDesc(a.tweetId, b.tweetId)
        }
        const aCard = cardsById.get(a.tweetId)
        const bCard = cardsById.get(b.tweetId)
        if (aCard && bCard) {
          const diff = Date.parse(bCard.createdAt) - Date.parse(aCard.createdAt)
          if (diff !== 0) return diff
        }
        return compareNumericTweetIdsDesc(a.tweetId, b.tweetId)
      })

      const pageRows = filtered.slice(offset, offset + input.limit)
      const hasMore = offset + input.limit < filtered.length
      const nextCursor = hasMore
        ? Buffer.from(
            JSON.stringify({
              offset: offset + input.limit,
              owner: ownerAccountId,
              scope: input.scope,
              mode: input.mode,
              query: input.query ?? '',
              sort: input.sort,
              filters: filtersKey,
              archive: archiveRevision,
              likeGen: state.authoritative.like.generation,
              bookmarkGen: state.authoritative.bookmark.generation,
              likeRev: state.projected.like.appliedRevision,
              bookmarkRev: state.projected.bookmark.appliedRevision,
            } satisfies OracleCursorPayload),
          ).toString('base64url')
        : null

      const items: SavedItem[] = pageRows.map((row) => {
        const cardRow = cardsById.get(row.tweetId)
        const card =
          input.scope === 'unavailable' || !cardRow
            ? null
            : mapClickHouseCardToSavedCard(cardRow)
        const dated = latestSavedDate(row) !== null
        return {
          tweetId: row.tweetId,
          liked: row.liked,
          bookmarked: row.bookmarked,
          likedAt: row.likedAt,
          bookmarkedAt: row.bookmarkedAt,
          savedGroup: dated ? 'dated' : 'undated',
          card,
        }
      })

      return {
        version: SAVED_CONTRACT_VERSION,
        scope: input.scope,
        mode: input.mode,
        sort: input.sort,
        revision: {
          archive: archiveRevision,
          like: {
            ...state.authoritative.like,
            appliedRevision: state.projected.like.appliedRevision,
          },
          bookmark: {
            ...state.authoritative.bookmark,
            appliedRevision: state.projected.bookmark.appliedRevision,
          },
        },
        syncPending,
        counts,
        coverage,
        semanticAvailable: false,
        items,
        nextCursor,
      }
    },
  }
}
