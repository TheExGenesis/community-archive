import type { PortalTweet } from '@/lib/portal/types'
import {
  SAVED_AUTHOR_PATTERN,
  SAVED_INSTALLATION_PATTERN,
  SAVED_SCOPES,
  SAVED_MODES,
  SAVED_SORTS,
  type SavedFilters,
  type SavedItem,
  type SavedKind,
  type SavedMode,
  type SavedScope,
  type SavedSort,
  type SavedTweetCard,
} from '@/lib/saved/contract'

export interface SavedWorkspaceState {
  scope: SavedScope
  mode: SavedMode
  query: string
  sort: SavedSort
  filters: SavedFilters
  scrollY: number
  loadedCount: number
}

export const DEFAULT_SAVED_WORKSPACE_STATE: SavedWorkspaceState = {
  scope: 'all',
  mode: 'browse',
  query: '',
  sort: 'newest',
  filters: {},
  scrollY: 0,
  loadedCount: 0,
}

export function generatePairingInstallationId(kind: SavedKind): string {
  const bytes = new Uint8Array(8)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  const suffix = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `ca-web-${kind}-${suffix}`
}

export function isValidInstallationId(value: string): boolean {
  return SAVED_INSTALLATION_PATTERN.test(value.trim())
}

export const SAVED_STORAGE_KEY_PREFIX = 'ca:saved:workspace:v1:'

export function savedWorkspaceStorageKey(
  viewerUserId: string,
  viewerAccountId: string,
): string {
  return `${SAVED_STORAGE_KEY_PREFIX}${viewerUserId}:${viewerAccountId}`
}

function isOneOf<T extends string>(
  values: readonly T[],
  value: unknown,
): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
}

function sanitizeFilters(raw: unknown): SavedFilters {
  if (!raw || typeof raw !== 'object') return {}
  const candidate = raw as Record<string, unknown>
  const filters: SavedFilters = {}
  if (typeof candidate.author === 'string') filters.author = candidate.author
  if (typeof candidate.tweetDateFrom === 'string') {
    filters.tweetDateFrom = candidate.tweetDateFrom
  }
  if (typeof candidate.tweetDateTo === 'string') {
    filters.tweetDateTo = candidate.tweetDateTo
  }
  if (typeof candidate.savedDateFrom === 'string') {
    filters.savedDateFrom = candidate.savedDateFrom
  }
  if (typeof candidate.savedDateTo === 'string') {
    filters.savedDateTo = candidate.savedDateTo
  }
  if (typeof candidate.hasMedia === 'boolean') {
    filters.hasMedia = candidate.hasMedia
  }
  if (typeof candidate.isReply === 'boolean') {
    filters.isReply = candidate.isReply
  }
  return filters
}

export function readSavedWorkspaceState(
  storageKey: string,
): SavedWorkspaceState {
  if (typeof window === 'undefined') return DEFAULT_SAVED_WORKSPACE_STATE
  try {
    const raw = window.sessionStorage.getItem(storageKey)
    if (!raw) return DEFAULT_SAVED_WORKSPACE_STATE
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return {
      scope: isOneOf(SAVED_SCOPES, parsed.scope) ? parsed.scope : 'all',
      mode: isOneOf(SAVED_MODES, parsed.mode) ? parsed.mode : 'browse',
      query: typeof parsed.query === 'string' ? parsed.query.slice(0, 500) : '',
      sort: isOneOf(SAVED_SORTS, parsed.sort) ? parsed.sort : 'newest',
      filters: sanitizeFilters(parsed.filters),
      scrollY:
        typeof parsed.scrollY === 'number' &&
        Number.isFinite(parsed.scrollY) &&
        parsed.scrollY >= 0
          ? parsed.scrollY
          : 0,
      loadedCount:
        typeof parsed.loadedCount === 'number' &&
        Number.isInteger(parsed.loadedCount) &&
        parsed.loadedCount >= 0
          ? Math.min(parsed.loadedCount, 300)
          : 0,
    }
  } catch {
    return DEFAULT_SAVED_WORKSPACE_STATE
  }
}

export function writeSavedWorkspaceState(
  storageKey: string,
  state: SavedWorkspaceState,
): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(state))
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function clearSavedWorkspaceState(storageKey: string): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.removeItem(storageKey)
  } catch {
    // Ignore storage errors.
  }
}

export function hasActiveSavedFilters(filters: SavedFilters): boolean {
  return Boolean(
    filters.author ||
      filters.tweetDateFrom ||
      filters.tweetDateTo ||
      filters.savedDateFrom ||
      filters.savedDateTo ||
      filters.hasMedia !== undefined ||
      filters.isReply !== undefined,
  )
}

export function hasSavedDateValue(item: SavedItem): boolean {
  return Boolean(item.likedAt || item.bookmarkedAt)
}

export function hasAnyDatedSavedItems(items: SavedItem[]): boolean {
  return items.some(hasSavedDateValue)
}

export function formatSavedDate(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return iso
  return new Date(ms).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'America/Los_Angeles',
  })
}

export function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Never'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return iso
  return new Date(ms).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Los_Angeles',
  })
}

export function savedItemLabel(item: Pick<SavedItem, 'liked' | 'bookmarked'>): string {
  if (item.liked && item.bookmarked) return 'Liked · Bookmarked'
  if (item.bookmarked) return 'Bookmarked'
  return 'Liked'
}

export function groupItemsBySavedDate(items: SavedItem[]): {
  dated: SavedItem[]
  undated: SavedItem[]
} {
  const dated: SavedItem[] = []
  const undated: SavedItem[] = []
  for (const item of items) {
    const isDated =
      item.savedGroup === 'dated' ||
      (item.savedGroup === undefined && hasSavedDateValue(item))
    if (isDated) dated.push(item)
    else undated.push(item)
  }
  return { dated, undated }
}

/**
 * Maps a SavedTweetCard to PortalTweet without inventing an observedAt value
 * or ever substituting a save timestamp.
 */
export function toPortalTweet(card: SavedTweetCard): PortalTweet {
  return {
    id: card.id,
    accountId: card.accountId,
    username: card.username,
    name: card.name,
    avatar: card.avatar,
    text: card.text,
    ...(card.observedAt ? { observedAt: card.observedAt } : {}),
    createdAt: card.createdAt,
    likes: card.likes,
    rts: card.rts,
    retweetCountAvailable: card.retweetCountAvailable,
    replyToUsername: card.replyToUsername,
    urls: card.urls,
    media: card.media,
    quotedTweet: card.quotedTweet,
  }
}

export function buildSavedFiltersPayload(filters: SavedFilters): SavedFilters {
  const cleaned: SavedFilters = {}
  const author = filters.author?.trim()
  if (author && SAVED_AUTHOR_PATTERN.test(author)) {
    cleaned.author = author
  }
  if (filters.tweetDateFrom) cleaned.tweetDateFrom = filters.tweetDateFrom
  if (filters.tweetDateTo) cleaned.tweetDateTo = filters.tweetDateTo
  if (filters.savedDateFrom) cleaned.savedDateFrom = filters.savedDateFrom
  if (filters.savedDateTo) cleaned.savedDateTo = filters.savedDateTo
  if (filters.hasMedia !== undefined) cleaned.hasMedia = filters.hasMedia
  if (filters.isReply !== undefined) cleaned.isReply = filters.isReply
  return cleaned
}
