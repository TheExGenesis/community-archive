'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import {
  Download,
  MessageSquare,
  Send,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  User,
} from 'lucide-react'
import type {
  PublicFeedbackPayload,
  PublicItemFeedback,
  VoteValue,
} from '@/lib/unlistedFeedback'

const EMPTY_ITEM: PublicItemFeedback = {
  up: 0,
  down: 0,
  myVote: 0,
  comments: [],
}

const NAME_STORAGE_KEY = 'ca_unlisted_feedback_name'

interface FeedbackContextValue {
  slug: string
  loading: boolean
  error: string | null
  authorName: string
  setAuthorName: (name: string) => void
  totals: { votes: number; comments: number }
  onlyWithFeedback: boolean
  setOnlyWithFeedback: (v: boolean) => void
  openItemKeys: Record<string, boolean>
  toggleCommentsOpen: (itemKey: string) => void
  getItem: (itemKey: string) => PublicItemFeedback
  vote: (itemKey: string, nextVote: VoteValue) => Promise<void>
  submitComment: (itemKey: string, content: string) => Promise<boolean>
  removeComment: (itemKey: string, commentId: string) => Promise<void>
  exportJson: () => void
}

const FeedbackContext = createContext<FeedbackContextValue | null>(null)

export function UnlistedFeedbackProvider({
  slug,
  children,
}: {
  slug: string
  children: React.ReactNode
}) {
  const [items, setItems] = useState<Record<string, PublicItemFeedback>>({})
  const [totals, setTotals] = useState({ votes: 0, comments: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [authorName, setAuthorNameState] = useState('')
  const [onlyWithFeedback, setOnlyWithFeedback] = useState(false)
  const [openItemKeys, setOpenItemKeys] = useState<Record<string, boolean>>({})

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(NAME_STORAGE_KEY)
      if (saved) setAuthorNameState(saved)
    } catch {
      // Ignore storage access errors in private browsing
    }
  }, [])

  const setAuthorName = useCallback((name: string) => {
    const clean = name.slice(0, 60)
    setAuthorNameState(clean)
    try {
      window.localStorage.setItem(NAME_STORAGE_KEY, clean)
    } catch {
      // Ignore storage access errors
    }
  }, [])

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      try {
        const res = await fetch(
          `/api/unlisted/${encodeURIComponent(slug)}/feedback`,
          { cache: 'no-store' },
        )
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as PublicFeedbackPayload
        if (!active) return
        setItems(data.items ?? {})
        setTotals(data.totals ?? { votes: 0, comments: 0 })
        setError(null)
      } catch {
        if (!active) return
        setError('Could not load saved votes/comments right now.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [slug])

  const getItem = useCallback(
    (itemKey: string): PublicItemFeedback => items[itemKey] ?? EMPTY_ITEM,
    [items],
  )

  const toggleCommentsOpen = useCallback((itemKey: string) => {
    setOpenItemKeys((prev) => ({ ...prev, [itemKey]: !prev[itemKey] }))
  }, [])

  const vote = useCallback(
    async (itemKey: string, nextVote: VoteValue) => {
      const prevItem = items[itemKey] ?? EMPTY_ITEM
      const effectiveVote: VoteValue =
        prevItem.myVote === nextVote ? 0 : nextVote

      // Optimistic update
      const optimistic: PublicItemFeedback = {
        ...prevItem,
        up:
          prevItem.up -
          (prevItem.myVote === 1 ? 1 : 0) +
          (effectiveVote === 1 ? 1 : 0),
        down:
          prevItem.down -
          (prevItem.myVote === -1 ? 1 : 0) +
          (effectiveVote === -1 ? 1 : 0),
        myVote: effectiveVote,
      }
      setItems((prev) => ({ ...prev, [itemKey]: optimistic }))

      try {
        const res = await fetch(
          `/api/unlisted/${encodeURIComponent(slug)}/feedback`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'vote',
              itemKey,
              vote: effectiveVote,
            }),
          },
        )
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as {
          item: PublicItemFeedback
          totals: { votes: number; comments: number }
        }
        setItems((prev) => ({ ...prev, [itemKey]: data.item }))
        setTotals(data.totals)
        setError(null)
      } catch {
        setItems((prev) => ({ ...prev, [itemKey]: prevItem }))
        setError('Could not save vote. Please try again.')
      }
    },
    [items, slug],
  )

  const submitComment = useCallback(
    async (itemKey: string, content: string): Promise<boolean> => {
      const trimmed = content.trim()
      if (!trimmed) return false
      try {
        const res = await fetch(
          `/api/unlisted/${encodeURIComponent(slug)}/feedback`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'comment',
              itemKey,
              content: trimmed,
              authorName: authorName.trim() || undefined,
            }),
          },
        )
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as {
            error?: string
          }
          setError(errBody.error || 'Could not save comment.')
          return false
        }
        const data = (await res.json()) as {
          item: PublicItemFeedback
          totals: { votes: number; comments: number }
        }
        setItems((prev) => ({ ...prev, [itemKey]: data.item }))
        setTotals(data.totals)
        setError(null)
        return true
      } catch {
        setError('Could not save comment. Please try again.')
        return false
      }
    },
    [authorName, slug],
  )

  const removeComment = useCallback(
    async (itemKey: string, commentId: string) => {
      try {
        const res = await fetch(
          `/api/unlisted/${encodeURIComponent(slug)}/feedback`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'delete_comment',
              itemKey,
              commentId,
            }),
          },
        )
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as {
          item: PublicItemFeedback
          totals: { votes: number; comments: number }
        }
        setItems((prev) => ({ ...prev, [itemKey]: data.item }))
        setTotals(data.totals)
      } catch {
        setError('Could not delete comment.')
      }
    },
    [slug],
  )

  const exportJson = useCallback(() => {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            slug,
            exportedAt: new Date().toISOString(),
            totals,
            items,
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    )
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${slug}-feedback.json`
    a.click()
    URL.revokeObjectURL(url)
  }, [items, slug, totals])

  const value = useMemo<FeedbackContextValue>(
    () => ({
      slug,
      loading,
      error,
      authorName,
      setAuthorName,
      totals,
      onlyWithFeedback,
      setOnlyWithFeedback,
      openItemKeys,
      toggleCommentsOpen,
      getItem,
      vote,
      submitComment,
      removeComment,
      exportJson,
    }),
    [
      slug,
      loading,
      error,
      authorName,
      setAuthorName,
      totals,
      onlyWithFeedback,
      openItemKeys,
      toggleCommentsOpen,
      getItem,
      vote,
      submitComment,
      removeComment,
      exportJson,
    ],
  )

  return (
    <FeedbackContext.Provider value={value}>
      {children}
    </FeedbackContext.Provider>
  )
}

export function useUnlistedFeedback() {
  const ctx = useContext(FeedbackContext)
  if (!ctx) {
    throw new Error(
      'useUnlistedFeedback must be used within UnlistedFeedbackProvider',
    )
  }
  return ctx
}

export function FeedbackSessionBar() {
  const {
    authorName,
    setAuthorName,
    totals,
    loading,
    error,
    onlyWithFeedback,
    setOnlyWithFeedback,
    exportJson,
  } = useUnlistedFeedback()

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-500/35 bg-teal-50/70 px-4 py-3 text-xs dark:border-teal-400/25 dark:bg-teal-950/25">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="inline-flex items-center gap-1.5 font-semibold text-teal-900 dark:text-teal-200">
          <User className="h-3.5 w-3.5" aria-hidden="true" />
          Temporary Review Board (no login needed):
        </span>
        <label className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
          <span>Your name:</span>
          <input
            type="text"
            value={authorName}
            onChange={(e) => setAuthorName(e.target.value)}
            placeholder="Optional (e.g. Jan, Nathan)"
            maxLength={60}
            className="w-44 rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs text-zinc-900 focus:border-teal-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          />
        </label>
        <span className="font-mono text-[11px] text-zinc-600 dark:text-zinc-400">
          {loading
            ? 'Loading feedback…'
            : `${totals.votes} votes · ${totals.comments} comments`}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOnlyWithFeedback(!onlyWithFeedback)}
          aria-pressed={onlyWithFeedback}
          className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
            onlyWithFeedback
              ? 'border-teal-600 bg-teal-600 text-white'
              : 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'
          }`}
        >
          {onlyWithFeedback
            ? 'Showing Only Voted/Commented'
            : 'Filter: Has Votes/Comments'}
        </button>
        <button
          type="button"
          onClick={exportJson}
          className="inline-flex items-center gap-1 rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
        >
          <Download className="h-3 w-3" aria-hidden="true" />
          Export Feedback JSON
        </button>
      </div>

      {error ? (
        <div className="w-full text-[11.5px] font-medium text-rose-700 dark:text-rose-300">
          {error}
        </div>
      ) : null}
    </div>
  )
}

export function ItemFeedbackControls({
  itemKey,
  compact = false,
}: {
  itemKey: string
  compact?: boolean
}) {
  const { getItem, vote, openItemKeys, toggleCommentsOpen } =
    useUnlistedFeedback()
  const item = getItem(itemKey)
  const isOpen = Boolean(openItemKeys[itemKey])
  const pad = compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-1 text-xs'

  return (
    <div className="inline-flex items-center gap-1 whitespace-nowrap">
      <button
        type="button"
        onClick={() => void vote(itemKey, 1)}
        aria-pressed={item.myVote === 1}
        aria-label="Thumbs up"
        title="Thumbs up (click again to undo)"
        className={`inline-flex items-center gap-1 rounded-md border font-mono transition-colors ${pad} ${
          item.myVote === 1
            ? 'border-teal-600 bg-teal-600 text-white'
            : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-teal-400 hover:text-teal-700 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-teal-500'
        }`}
      >
        <ThumbsUp className="h-3 w-3" aria-hidden="true" />
        <span>{item.up}</span>
      </button>

      <button
        type="button"
        onClick={() => void vote(itemKey, -1)}
        aria-pressed={item.myVote === -1}
        aria-label="Thumbs down"
        title="Thumbs down (click again to undo)"
        className={`inline-flex items-center gap-1 rounded-md border font-mono transition-colors ${pad} ${
          item.myVote === -1
            ? 'border-rose-600 bg-rose-600 text-white'
            : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-rose-400 hover:text-rose-700 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-rose-500'
        }`}
      >
        <ThumbsDown className="h-3 w-3" aria-hidden="true" />
        <span>{item.down}</span>
      </button>

      <button
        type="button"
        onClick={() => toggleCommentsOpen(itemKey)}
        aria-expanded={isOpen}
        aria-label="Comments"
        title="View or add comment"
        className={`inline-flex items-center gap-1 rounded-md border font-mono transition-colors ${pad} ${
          isOpen || item.comments.length > 0
            ? 'border-sky-500/70 bg-sky-50 text-sky-800 dark:border-sky-500/50 dark:bg-sky-950/40 dark:text-sky-300'
            : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-sky-400 hover:text-sky-700 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-sky-500'
        }`}
      >
        <MessageSquare className="h-3 w-3" aria-hidden="true" />
        <span>{item.comments.length}</span>
      </button>
    </div>
  )
}

export function ItemCommentDrawerRow({
  itemKey,
  itemLabel,
  colSpan,
}: {
  itemKey: string
  itemLabel: string
  colSpan: number
}) {
  const { getItem, openItemKeys, submitComment, removeComment, authorName } =
    useUnlistedFeedback()
  const [draft, setDraft] = useState('')
  const [submitting, setSubmitting] = useState(false)

  if (!openItemKeys[itemKey]) return null
  const item = getItem(itemKey)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!draft.trim() || submitting) return
    setSubmitting(true)
    const ok = await submitComment(itemKey, draft)
    if (ok) setDraft('')
    setSubmitting(false)
  }

  return (
    <tr className="bg-zinc-50/90 dark:bg-zinc-900/70">
      <td colSpan={colSpan} className="px-4 py-3">
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-zinc-800 dark:text-zinc-200">
              Notes &amp; comments on {itemLabel} ({item.comments.length})
            </span>
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Posting as <strong>{authorName.trim() || 'Anonymous'}</strong>{' '}
              (edit name at top)
            </span>
          </div>

          {item.comments.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {item.comments.map((c) => (
                <div
                  key={c.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs dark:border-[#2a2a30] dark:bg-[#1b1b1e]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <strong className="text-zinc-800 dark:text-zinc-200">
                        {c.authorName}
                      </strong>
                      <span>
                        {new Date(c.createdAt).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-zinc-700 dark:text-zinc-200">
                      {c.content}
                    </p>
                  </div>
                  {c.isOwn ? (
                    <button
                      type="button"
                      onClick={() => void removeComment(itemKey, c.id)}
                      title="Delete your comment"
                      className="rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              No comments yet — leave a quick note (e.g. &ldquo;include&rdquo;,
              &ldquo;too high credit&rdquo;, &ldquo;I can intro you&rdquo;).
            </p>
          )}

          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={`Add a note on ${itemLabel}…`}
              maxLength={1000}
              className="min-w-[220px] flex-1 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs text-zinc-900 focus:border-teal-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
            <button
              type="submit"
              disabled={!draft.trim() || submitting}
              className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
            >
              <Send className="h-3 w-3" aria-hidden="true" />
              {submitting ? 'Saving…' : 'Post'}
            </button>
          </form>
        </div>
      </td>
    </tr>
  )
}
