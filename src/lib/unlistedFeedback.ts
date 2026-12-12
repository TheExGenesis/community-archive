export type VoteValue = -1 | 0 | 1

export interface StoredComment {
  id: string
  voterId: string
  authorName: string
  content: string
  createdAt: string
}

export interface StoredItemFeedback {
  votes: Record<string, -1 | 1>
  comments: StoredComment[]
}

export interface UnlistedFeedbackStore {
  version: 1
  updatedAt: string
  items: Record<string, StoredItemFeedback>
}

export interface PublicComment {
  id: string
  authorName: string
  content: string
  createdAt: string
  isOwn: boolean
}

export interface PublicItemFeedback {
  up: number
  down: number
  myVote: VoteValue
  comments: PublicComment[]
}

export interface PublicFeedbackPayload {
  slug: string
  updatedAt: string
  totals: {
    votes: number
    comments: number
  }
  items: Record<string, PublicItemFeedback>
}

export const MAX_ITEM_KEY_LENGTH = 120
export const MAX_COMMENT_LENGTH = 1000
export const MAX_AUTHOR_NAME_LENGTH = 60
export const MAX_COMMENTS_PER_ITEM = 200
export const MAX_TOTAL_COMMENTS = 5000

const ITEM_KEY_PATTERN = /^[a-zA-Z0-9:_.\-@/]+$/

export function createEmptyStore(): UnlistedFeedbackStore {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    items: {},
  }
}

export function normalizeStore(raw: unknown): UnlistedFeedbackStore {
  if (!raw || typeof raw !== 'object') return createEmptyStore()
  const obj = raw as Record<string, unknown>
  const itemsRaw =
    obj.items && typeof obj.items === 'object'
      ? (obj.items as Record<string, unknown>)
      : {}
  const items: Record<string, StoredItemFeedback> = {}
  for (const [key, val] of Object.entries(itemsRaw)) {
    if (!isValidItemKey(key) || !val || typeof val !== 'object') continue
    const vObj = val as Record<string, unknown>
    const votes: Record<string, -1 | 1> = {}
    if (vObj.votes && typeof vObj.votes === 'object') {
      for (const [voterId, vote] of Object.entries(
        vObj.votes as Record<string, unknown>,
      )) {
        if (vote === 1 || vote === -1) votes[voterId] = vote
      }
    }
    const comments: StoredComment[] = []
    if (Array.isArray(vObj.comments)) {
      for (const c of vObj.comments) {
        if (!c || typeof c !== 'object') continue
        const cObj = c as Record<string, unknown>
        if (
          typeof cObj.id === 'string' &&
          typeof cObj.voterId === 'string' &&
          typeof cObj.content === 'string' &&
          typeof cObj.createdAt === 'string'
        ) {
          comments.push({
            id: cObj.id,
            voterId: cObj.voterId,
            authorName:
              typeof cObj.authorName === 'string' && cObj.authorName.trim()
                ? cObj.authorName.trim().slice(0, MAX_AUTHOR_NAME_LENGTH)
                : 'Anonymous',
            content: cObj.content.slice(0, MAX_COMMENT_LENGTH),
            createdAt: cObj.createdAt,
          })
        }
      }
    }
    items[key] = { votes, comments }
  }
  return {
    version: 1,
    updatedAt:
      typeof obj.updatedAt === 'string'
        ? obj.updatedAt
        : new Date().toISOString(),
    items,
  }
}

export function isValidItemKey(itemKey: unknown): itemKey is string {
  return (
    typeof itemKey === 'string' &&
    itemKey.length > 0 &&
    itemKey.length <= MAX_ITEM_KEY_LENGTH &&
    ITEM_KEY_PATTERN.test(itemKey)
  )
}

export function applyVote(
  store: UnlistedFeedbackStore,
  itemKey: string,
  voterId: string,
  vote: VoteValue,
): StoredItemFeedback {
  const entry: StoredItemFeedback = store.items[itemKey] ?? {
    votes: {},
    comments: [],
  }
  if (vote === 0) {
    delete entry.votes[voterId]
  } else {
    entry.votes[voterId] = vote
  }
  if (Object.keys(entry.votes).length === 0 && entry.comments.length === 0) {
    delete store.items[itemKey]
  } else {
    store.items[itemKey] = entry
  }
  store.updatedAt = new Date().toISOString()
  return entry
}

export function countTotalComments(store: UnlistedFeedbackStore): number {
  let total = 0
  for (const item of Object.values(store.items)) {
    total += item.comments.length
  }
  return total
}

export function addComment(
  store: UnlistedFeedbackStore,
  itemKey: string,
  voterId: string,
  content: string,
  authorName: string | null | undefined,
  commentId: string,
): { ok: true; item: StoredItemFeedback } | { ok: false; error: string } {
  const trimmed = content.trim()
  if (!trimmed) {
    return { ok: false, error: 'Comment cannot be empty' }
  }
  if (trimmed.length > MAX_COMMENT_LENGTH) {
    return {
      ok: false,
      error: `Comment must be ${MAX_COMMENT_LENGTH} characters or fewer`,
    }
  }
  if (countTotalComments(store) >= MAX_TOTAL_COMMENTS) {
    return { ok: false, error: 'Comment cap reached for this temporary board' }
  }
  const entry: StoredItemFeedback = store.items[itemKey] ?? {
    votes: {},
    comments: [],
  }
  if (entry.comments.length >= MAX_COMMENTS_PER_ITEM) {
    return { ok: false, error: 'Too many comments on this item' }
  }
  const cleanName =
    typeof authorName === 'string' && authorName.trim()
      ? authorName.trim().slice(0, MAX_AUTHOR_NAME_LENGTH)
      : 'Anonymous'

  entry.comments.push({
    id: commentId,
    voterId,
    authorName: cleanName,
    content: trimmed,
    createdAt: new Date().toISOString(),
  })
  store.items[itemKey] = entry
  store.updatedAt = new Date().toISOString()
  return { ok: true, item: entry }
}

export function deleteComment(
  store: UnlistedFeedbackStore,
  itemKey: string,
  voterId: string,
  commentId: string,
): { ok: true; item: StoredItemFeedback } | { ok: false; error: string } {
  const entry = store.items[itemKey]
  if (!entry) return { ok: false, error: 'Comment not found' }
  const idx = entry.comments.findIndex((c) => c.id === commentId)
  if (idx === -1) return { ok: false, error: 'Comment not found' }
  if (entry.comments[idx].voterId !== voterId) {
    return { ok: false, error: 'You can only delete your own comments' }
  }
  entry.comments.splice(idx, 1)
  if (Object.keys(entry.votes).length === 0 && entry.comments.length === 0) {
    delete store.items[itemKey]
  } else {
    store.items[itemKey] = entry
  }
  store.updatedAt = new Date().toISOString()
  return { ok: true, item: entry }
}

export function serializeItemFeedback(
  entry: StoredItemFeedback | undefined,
  viewerVoterId: string | null,
): PublicItemFeedback {
  if (!entry) {
    return { up: 0, down: 0, myVote: 0, comments: [] }
  }
  let up = 0
  let down = 0
  for (const v of Object.values(entry.votes)) {
    if (v === 1) up += 1
    else if (v === -1) down += 1
  }
  const myVote: VoteValue =
    viewerVoterId && entry.votes[viewerVoterId] ? entry.votes[viewerVoterId] : 0
  return {
    up,
    down,
    myVote,
    comments: entry.comments.map((c) => ({
      id: c.id,
      authorName: c.authorName,
      content: c.content,
      createdAt: c.createdAt,
      isOwn: Boolean(viewerVoterId) && c.voterId === viewerVoterId,
    })),
  }
}

export function serializeFeedbackForViewer(
  slug: string,
  store: UnlistedFeedbackStore,
  viewerVoterId: string | null,
): PublicFeedbackPayload {
  const items: Record<string, PublicItemFeedback> = {}
  let totalVotes = 0
  let totalComments = 0
  for (const [key, entry] of Object.entries(store.items)) {
    const pub = serializeItemFeedback(entry, viewerVoterId)
    if (pub.up > 0 || pub.down > 0 || pub.comments.length > 0) {
      items[key] = pub
      totalVotes += pub.up + pub.down
      totalComments += pub.comments.length
    }
  }
  return {
    slug,
    updatedAt: store.updatedAt,
    totals: {
      votes: totalVotes,
      comments: totalComments,
    },
    items,
  }
}
