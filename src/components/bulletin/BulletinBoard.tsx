'use client'

import { LoadingStatus } from '@/components/LoadingStatus'

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  PiArrowSquareOut,
  PiCaretUp,
  PiChatCircle,
  PiCheck,
  PiQuestion,
  PiSortAscending,
  PiSortDescending,
  PiX,
} from 'react-icons/pi'
import { useTweetBatch } from './useTweetBatch'
import { useBoardPages } from './useBoardPages'
import { useDismissed } from './useDismissed'
import { KindIcon, KindTag } from './KindTag'
import { TweetAvatar } from '@/components/TweetAvatar'
import type { PortalTweet } from '@/lib/portal/types'
import type { BulletinTweet } from '@/lib/bulletin/tweets'
import { decodeTweetText } from '@/lib/tweetText'
import { tweetPermalinkHref, userProfileHref } from '@/lib/navigation'
import {
  BULLETIN_PAGE_SIZE,
  KIND_ICONS,
  KIND_LABELS,
  cardLabel,
  kindKey,
  parseKinds,
  type BulletinPage,
  type Notice,
} from '@/lib/bulletin/types'
import {
  expiry,
  isPast,
  isResolved,
  visibleStatus,
  relationship,
  sortNotices,
  uptake,
  type BulletinRelationships,
} from '@/lib/bulletin/board'
import {
  addJevParams,
  DEFAULT_JEV_FILTERS,
  JEV_TOPIC_LABELS,
  matchesJevFilters,
  parseJevFilters,
  type JevSort,
} from '@/lib/bulletin/curation'
import styles from './BulletinBoard.module.css'

const loadTweetCard = () => import('@/components/TweetCard')
const ExpandedTweetCard = lazy(() =>
  loadTweetCard().then((module) => ({ default: module.TweetCard })),
)

const EMPTY_GRAPH: BulletinRelationships = { outgoing: {}, available: false }
const STACKS = 3
/** How long the undo offer stays up after a notice is hidden. */
const UNDO_MS = 8000
/** Deal cards round-robin into column stacks so an open card only pushes its own column. */
export function dealStacks<T>(items: T[], stacks = STACKS): T[][] {
  const out: T[][] = Array.from({ length: stacks }, () => [])
  items.forEach((item, i) => out[i % stacks].push(item))
  return out
}
const KINDS = Object.keys(KIND_LABELS)

function ScrollMore({ count, onMore }: { count: number; onMore: () => void }) {
  const sentinel = useRef<HTMLDivElement>(null)
  const callback = useRef(onMore)
  callback.current = onMore
  const [manual, setManual] = useState(false)
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      setManual(true)
      return
    }
    let fired = false
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !fired) {
          fired = true
          observer.disconnect()
          callback.current()
        }
      },
      { rootMargin: '200px' },
    )
    if (sentinel.current) observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [count])
  return (
    <div ref={sentinel} aria-label="Load more notices" className={styles.more}>
      {manual ? (
        <button onClick={onMore}>Show more</button>
      ) : (
        <span className="sr-only">More notices load as you scroll</span>
      )}
    </div>
  )
}

/** "3h ago", "4d ago", "3wk ago"; a short date once it is older than ~2 months. */
export function sinceLabel(value: string, now: number) {
  const diff = now - Date.parse(value)
  if (diff < 60_000) return 'just now'
  const minutes = Math.round(diff / 60_000)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d ago`
  const weeks = Math.round(days / 7)
  if (weeks < 9) return `${weeks}wk ago`
  const date = new Date(value)
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year:
      date.getUTCFullYear() === new Date(now).getUTCFullYear()
        ? undefined
        : 'numeric',
    timeZone: 'UTC',
  })
}
function exactStamp(value: string) {
  return (
    new Date(value).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: 'UTC',
    }) + ' UTC'
  )
}
function shortDate(value: string) {
  return new Date(value).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}
/** Only a date the author gave. Default lifetimes are not shown as if stated. */
function lifetime(notice: Notice, now: number) {
  if (!notice.expires_at) return ''
  const until = expiry(notice)!
  const date = shortDate(new Date(until - 1).toISOString())
  return until <= now ? `ended ${date}` : `until ${date}`
}
/** A secondary action only when the tweet asks for a DM. Opening the tweet always works. */
function secondaryAction(notice: Notice) {
  if (notice.respond !== 'dm') return null
  return {
    label: 'DM on X',
    href: `https://twitter.com/messages/compose?recipient_id=${encodeURIComponent(notice.account_id)}`,
  }
}

function NoticeCard({
  notice,
  loadTweet,
  badge,
  replied,
  now,
  order,
  onKind,
  onDismiss,
  open,
  setOpen,
}: {
  notice: Notice
  open: boolean
  setOpen: (open: boolean) => void
  loadTweet: (id: string) => Promise<BulletinTweet>
  badge: string
  replied: boolean
  now: number
  /** Rank position; restores reading order when stacks collapse into a grid. */
  order: number
  onKind: (kind: string) => void
  onDismiss: () => void
}) {
  const [tweet, setTweet] = useState<BulletinTweet | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!open) return
    let active = true
    setError(false)
    loadTweet(notice.tweet_id)
      .then((value) => {
        if (active) setTweet(value)
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [notice.tweet_id, open, attempt, loadTweet])
  const fallback: PortalTweet = {
    id: notice.tweet_id,
    accountId: notice.account_id,
    username: notice.username,
    name: notice.display_name || notice.username,
    avatar: notice.avatar_url || null,
    text: notice.preview_text || '',
    createdAt: notice.posted_at,
    observedAt: notice.posted_at,
    likes: 0,
    rts: 0,
  }
  const past = isPast(notice, now)
  const resolved = isResolved(notice)
  const postAge = now - Date.parse(notice.posted_at)
  const isNew = postAge >= 0 && postAge < 24 * 60 * 60 * 1000
  const tweetUrl = `https://twitter.com/${encodeURIComponent(notice.username)}/status/${notice.tweet_id}`
  const secondary = secondaryAction(notice)
  const text = decodeTweetText(tweet?.text || notice.preview_text || '')
  const when = lifetime(notice, now)
  // Zero is hidden: the count only covers archived members, not all of X.
  const replies = uptake(notice) || null
  const meta = open && when && (
    <p className={styles.meta}>
      <span>{when}</span>
    </p>
  )
  const flags = (resolved || badge) && (
    <>
      {resolved && (
        <a
          className={styles.resolvedPill}
          href={`https://x.com/${encodeURIComponent(notice.username)}/status/${notice.resolution_tweet_id || notice.tweet_id}`}
          target="_blank"
          rel="noopener noreferrer"
          title="Resolved based on an author update. Open the evidence on X."
        >
          Resolved
        </a>
      )}
      {badge && <span className={styles.rel}>{badge}</span>}
    </>
  )
  const label = (
    <>
      <span className={styles.kind}>
        <button
          type="button"
          className={styles.kindButton}
          aria-label={`Filter by ${KIND_LABELS[notice.kind] || notice.kind}`}
          onClick={() => onKind(notice.kind)}
        >
          <KindIcon kind={notice.kind} size={16} />
          {cardLabel(notice)}
        </button>
      </span>
      {flags}
    </>
  )
  return (
    <article
      className={`${styles.notice} ${past || resolved ? styles.past : ''} ${open ? styles.open : ''}`}
      style={{ order }}
      onClick={(event) => {
        if (open) return
        const target = event.target as HTMLElement
        if (target.closest('a, button')) return
        setOpen(true)
      }}
    >
      {isNew && !resolved && (
        <span
          className={styles.newPill}
          title="Posted within the last 24 hours"
        >
          New
        </span>
      )}
      <button
        type="button"
        className={styles.dismiss}
        aria-label={`Not relevant: hide notice by @${notice.username}`}
        title="Not relevant. Hide and don't show again"
        onClick={onDismiss}
      >
        <PiX size={13} aria-hidden />
      </button>
      {open ? (
        <>
          <div
            className={`${styles.stickerRow} ${isNew && !resolved ? styles.hasNew : ''}`}
          >
            {label}
            <button
              type="button"
              className={styles.collapse}
              aria-label={`Collapse tweet by @${notice.username}`}
              aria-expanded
              aria-controls={`original-${notice.tweet_id}`}
              onClick={() => setOpen(false)}
            >
              <PiCaretUp size={12} aria-hidden /> collapse
            </button>
          </div>
          <div id={`original-${notice.tweet_id}`} className={styles.expanded}>
            <Suspense
              fallback={
                <div className={styles.fallbackCard}>
                  <div className={styles.fallbackByline}>
                    <TweetAvatar tweet={tweet || fallback} size={28} />
                    <div>
                      <div className={styles.fallbackName}>{fallback.name}</div>
                      <div className={styles.fallbackHandle}>
                        @{notice.username}
                      </div>
                    </div>
                  </div>
                  <p className={styles.fullText}>{text}</p>
                </div>
              }
            >
              <ExpandedTweetCard
                tweet={tweet || fallback}
                showEngagement={!!tweet}
                clickable={false}
                showDate
                stacked
                origin="opportunities"
                returnTo="/bulletin"
              />
            </Suspense>
            {!tweet && !error && (
              <p className={styles.hint}>Loading post details…</p>
            )}
            {error && (
              <button
                type="button"
                className={styles.hintButton}
                onClick={() => setAttempt((n) => n + 1)}
              >
                Retry post details
              </button>
            )}
          </div>
          <div className={styles.foot}>
            {meta}
            <p className={styles.acts}>
              <a
                className={styles.primary}
                href={tweetUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open on X <PiArrowSquareOut size={12} aria-hidden />
              </a>
              {secondary && (
                <a
                  className={styles.secondary}
                  href={secondary.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {secondary.label} <PiArrowSquareOut size={12} aria-hidden />
                </a>
              )}
              <Link
                href={tweetPermalinkHref(
                  notice.tweet_id,
                  'opportunities',
                  '/bulletin',
                )}
              >
                See on CA
              </Link>
            </p>
          </div>
          {tweet?.replies?.length ? (
            <div className={styles.replyList}>
              <p className={styles.replyHead}>
                {tweet.replies.length === 1
                  ? '1 reply'
                  : `${tweet.replies.length} replies`}{' '}
                from members
              </p>
              {tweet.replies.map((reply) => (
                <ExpandedTweetCard
                  key={reply.id}
                  tweet={reply}
                  compact
                  noClamp
                  stacked
                  clickable={false}
                  showEngagement={false}
                  showDate
                  origin="opportunities"
                  returnTo="/bulletin"
                />
              ))}
            </div>
          ) : null}
        </>
      ) : (
        <>
          {flags ? (
            <div
              className={`${styles.stickerRow} ${isNew && !resolved ? styles.hasNew : ''}`}
            >
              {flags}
            </div>
          ) : null}
          <button
            type="button"
            className={`${styles.summaryButton} ${flags ? '' : isNew ? styles.clearNew : styles.clearDismiss}`}
            aria-label={`Read full tweet by @${notice.username}`}
            title={notice.title ? notice.summary : undefined}
            aria-expanded={false}
            aria-controls={`original-${notice.tweet_id}`}
            onClick={() => setOpen(true)}
          >
            <span className={styles.summary}>
              {notice.title || notice.summary}
            </span>
          </button>
          <div className={styles.who}>
            <Link
              href={userProfileHref(notice.username, notice.account_id)}
              className={styles.author}
            >
              <TweetAvatar tweet={tweet || fallback} size={18} />
              <span>{notice.display_name || `@${notice.username}`}</span>
            </Link>
            <span className={styles.facts}>
              {when && <span>{when}</span>}
              {replied && (
                <span className={styles.youReplied}>
                  <PiCheck size={12} aria-hidden /> you replied
                </span>
              )}
              {replies !== null && (
                <span
                  className={styles.replies}
                  aria-label={`${replies} ${replies === 1 ? 'reply' : 'replies'} from archived members`}
                >
                  <PiChatCircle size={13} aria-hidden />
                  {replies}
                </span>
              )}
              {notice.place && (
                <span className={styles.place}>{notice.place}</span>
              )}
              <KindTag
                kind={notice.kind}
                label={cardLabel(notice)}
                tip={`${cardLabel(notice)} · click to filter`}
                actionLabel={`Filter by ${KIND_LABELS[notice.kind] || notice.kind}`}
                onClick={() => onKind(notice.kind)}
              />
              <time
                dateTime={notice.posted_at}
                title={exactStamp(notice.posted_at)}
                className={styles.age}
              >
                {sinceLabel(notice.posted_at, now)}
              </time>
            </span>
          </div>
        </>
      )}
    </article>
  )
}

export function BulletinBoard({
  notices,
  initialPage,
  me = '',
  username = '',
  graph: initialGraph = EMPTY_GRAPH,
  now = Date.now(),
  isAdmin = false,
  adminControls,
}: {
  notices: Notice[]
  initialPage?: BulletinPage
  me?: string
  username?: string
  graph?: BulletinRelationships
  now?: number
  isAdmin?: boolean
  adminControls?: React.ReactNode
}) {
  const loadTweet = useTweetBatch()
  const {
    dismissed,
    count: hiddenCount,
    error: dismissError,
    clearError,
    dismiss,
    restore,
    restoreAll,
  } = useDismissed(initialPage?.dismissed ?? 0)
  const [undo, setUndo] = useState<Notice | null>(null)
  useEffect(() => {
    if (!undo && !dismissError) return
    const timer = setTimeout(() => {
      setUndo(null)
      clearError()
    }, UNDO_MS)
    return () => clearTimeout(timer)
  }, [undo, dismissError, clearError])
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [limit, setLimit] = useState(BULLETIN_PAGE_SIZE)
  const [side, setSide] = useState('all')
  const [kinds, setKinds] = useState<string[]>([])
  const kind = kindKey(kinds)
  const [search, setSearch] = useState('')
  const [past, setPast] = useState(false)
  const [resolved, setResolved] = useState(false)
  const [recommended, setRecommended] = useState(true)
  const [ascending, setAscending] = useState(false)
  const [minValue, setMinValue] = useState(DEFAULT_JEV_FILTERS.minValue)
  const [minOpportunity, setMinOpportunity] = useState(
    DEFAULT_JEV_FILTERS.minOpportunity,
  )
  const [maxJoke, setMaxJoke] = useState(DEFAULT_JEV_FILTERS.maxJoke)
  const [topics, setTopics] = useState<string[]>([])
  const [sortBy, setSortBy] = useState<JevSort | null>(null)
  const [hydrated, setHydrated] = useState(false)
  const jevFilters = isAdmin
    ? { minValue, minOpportunity, maxJoke, topics, sortBy }
    : DEFAULT_JEV_FILTERS
  const pages = useBoardPages(
    initialPage,
    {
      kind,
      side,
      search,
      past,
      resolved,
      recommended,
      ascending,
      ...jevFilters,
    },
    hydrated,
    Object.values(expanded).some(Boolean),
  )
  const graph = pages.page?.personal || initialGraph
  const viewerId = pages.page?.personal.account_id || me
  const loaded = pages.page?.notices || notices
  useEffect(() => {
    // Warm the expanded-card chunk so the first click does not flash.
    const warm = () => void loadTweetCard().catch(() => {})
    if ('requestIdleCallback' in window) {
      const id = window.requestIdleCallback(warm)
      return () => window.cancelIdleCallback(id)
    }
    const id = setTimeout(warm, 800)
    return () => clearTimeout(id)
  }, [])
  useEffect(() => {
    const p = new URLSearchParams(window.location.hash.slice(1))
    setKinds(parseKinds(p.get('kind') || 'all') ?? [])
    setSide(
      ['ask', 'offer'].includes(p.get('side') || '') ? p.get('side')! : 'all',
    )
    setPast(p.get('past') === '1')
    setResolved(p.get('resolved') === '1')
    setRecommended(p.get('sort') !== 'newest')
    setAscending(p.get('dir') === 'asc')
    const jev = isAdmin ? parseJevFilters(p) : null
    if (jev) {
      setMinValue(jev.minValue)
      setMinOpportunity(jev.minOpportunity)
      setMaxJoke(jev.maxJoke)
      setTopics(jev.topics)
      setSortBy(jev.sortBy)
    }
    setHydrated(true)
  }, [isAdmin])
  useEffect(() => {
    if (!hydrated) return
    const p = new URLSearchParams()
    if (kind !== 'all') p.set('kind', kind)
    if (side !== 'all') p.set('side', side)
    if (past) p.set('past', '1')
    if (resolved) p.set('resolved', '1')
    if (!recommended) p.set('sort', 'newest')
    if (ascending) p.set('dir', 'asc')
    if (isAdmin) addJevParams(p, jevFilters)
    window.history.replaceState(
      null,
      '',
      window.location.pathname +
        window.location.search +
        (p.toString() ? '#' + p.toString() : ''),
    )
  }, [
    kind,
    side,
    past,
    resolved,
    recommended,
    ascending,
    minValue,
    minOpportunity,
    maxJoke,
    topics,
    sortBy,
    isAdmin,
    hydrated,
  ])
  const needle = search.trim().toLowerCase()
  const matches = (o: Notice) => !dismissed.has(o.tweet_id) && matchesFilters(o)
  const matchesFilters = (o: Notice) =>
    visibleStatus(o, now, past, resolved) &&
    matchesJevFilters(o, jevFilters) &&
    [o.title, o.summary, o.preview_text, o.username, o.place, ...o.topics]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(needle)
  const visible = useMemo(
    () =>
      sortNotices(
        loaded.filter(
          (o) =>
            matches(o) &&
            (!kinds.length || kinds.includes(o.kind)) &&
            (side === 'all' || o.side === side),
        ),
        recommended,
        viewerId,
        graph,
        now,
        ascending,
        true,
        jevFilters.sortBy,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      loaded,
      kind,
      side,
      past,
      resolved,
      needle,
      recommended,
      ascending,
      minValue,
      minOpportunity,
      maxJoke,
      topics,
      sortBy,
      isAdmin,
      viewerId,
      graph,
      now,
      dismissed,
    ],
  )
  useEffect(() => {
    setLimit(BULLETIN_PAGE_SIZE)
    setExpanded({})
  }, [
    kind,
    side,
    needle,
    past,
    resolved,
    recommended,
    ascending,
    minValue,
    minOpportunity,
    maxJoke,
    topics,
    sortBy,
  ])
  // Counts under the other dimension's filter: server-provided when paging
  // server-side, otherwise derived from the notices in hand.
  const inLane = (o: Notice, key: string) =>
    KINDS.includes(key)
      ? o.kind === key && (side === 'all' || o.side === side)
      : o.side === key && (!kinds.length || kinds.includes(o.kind))
  const count = (key: string) => {
    if (!initialPage)
      return loaded.filter((o) => matches(o) && inLane(o, key)).length
    // Server counts cannot know what this browser hid; take those back out.
    const hidden = loaded.filter(
      (o) => dismissed.has(o.tweet_id) && matchesFilters(o) && inLane(o, key),
    ).length
    return Math.max(0, (pages.page?.counts[key] || 0) - hidden)
  }
  const matching = initialPage
    ? KINDS.filter((id) => !kinds.length || kinds.includes(id)).reduce(
        (n, id) => n + count(id),
        0,
      )
    : visible.length
  const shown = initialPage ? visible.length : Math.min(limit, visible.length)
  const cursor = initialPage ? pages.page?.cursors[kind] : null
  return (
    <>
      <header className={styles.head}>
        <div className={styles.titleRow}>
          <h1 className={styles.title}>Bulletin</h1>
          <details className={styles.about}>
            <summary aria-label="About this board">
              <PiQuestion size={20} aria-hidden />
            </summary>
            <div className={styles.aboutPanel}>
              <p>
                <b>What this is</b>
                Asks and offers that members posted on Twitter, found by a daily
                scan of the archive. Every card is a real tweet. Nothing is
                posted for you.
              </p>
              <p>
                <b>Put something up</b>
                Tweet it. Starting with &quot;offer:&quot; or &quot;ask:&quot;
                is the surest way in. It appears after the next daily scan.
              </p>
              <p>
                <b>What the numbers mean</b>
                Reply counts come from the archive, so they only see members.
                Read the tweet before acting on it.
              </p>
              <Link href="/bulletin/about" className={styles.aboutLink}>
                How the scan, lifetimes and ordering work →
              </Link>
            </div>
          </details>
          {isAdmin && (
            <Link href="/admin/bulletin" className={styles.adminLink}>
              Bulletin admin →
            </Link>
          )}
        </div>
        <p className={styles.lede}>
          Asks and offers that members posted on Twitter, gathered from the
          archive each day. Click a card to read the full post.
        </p>
        {isAdmin && adminControls ? (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm text-brand">
              Refresh notices
            </summary>
            <div className="mt-3">{adminControls}</div>
          </details>
        ) : null}
        {isAdmin && (
          <details className={styles.adminFilters}>
            <summary>Jev filters · admin only</summary>
            <p>
              Explore published notices. These settings change only your view.
              Publication already requires P(opportunity) ≥ 75% and P(joke) &lt;
              50%; an ask must also be a real request a stranger could act on (P
              ≥ 55%).
            </p>
            <div className={styles.adminSliders}>
              <label>
                <span>
                  Minimum value <strong>{minValue.toFixed(1)} / 4</strong>
                </span>
                <input
                  type="range"
                  min="0"
                  max="4"
                  step="0.1"
                  value={minValue}
                  onChange={(event) => setMinValue(Number(event.target.value))}
                />
              </label>
              <label>
                <span>
                  Minimum P(opportunity){' '}
                  <strong>{Math.round((minOpportunity || 0.75) * 100)}%</strong>
                </span>
                <input
                  type="range"
                  min="0.75"
                  max="1"
                  step="0.05"
                  value={minOpportunity || 0.75}
                  onChange={(event) =>
                    setMinOpportunity(
                      Number(event.target.value) <= 0.75
                        ? 0
                        : Number(event.target.value),
                    )
                  }
                />
              </label>
              <label>
                <span>
                  Maximum P(joke){' '}
                  <strong>
                    {Math.round((maxJoke === 1 ? 0.5 : maxJoke) * 100)}%
                  </strong>
                </span>
                <input
                  type="range"
                  min="0"
                  max="0.5"
                  step="0.05"
                  value={maxJoke === 1 ? 0.5 : maxJoke}
                  onChange={(event) =>
                    setMaxJoke(
                      Number(event.target.value) >= 0.5
                        ? 1
                        : Number(event.target.value),
                    )
                  }
                />
              </label>
            </div>
            <details className={styles.topicFilters}>
              <summary>
                Jev topic tags
                {topics.length ? ` · ${topics.length} selected` : ''}
              </summary>
              <div
                className={styles.topicOptions}
                role="group"
                aria-label="Jev topic tags"
              >
                {Object.entries(JEV_TOPIC_LABELS).map(([id, label]) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={topics.includes(id)}
                      onChange={(event) =>
                        setTopics((current) =>
                          event.target.checked
                            ? [...current, id].sort()
                            : current.filter((topic) => topic !== id),
                        )
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
              <p>Selected tags match any selected tag.</p>
            </details>
            <button
              type="button"
              className={styles.adminReset}
              onClick={() => {
                setMinValue(DEFAULT_JEV_FILTERS.minValue)
                setMinOpportunity(DEFAULT_JEV_FILTERS.minOpportunity)
                setMaxJoke(DEFAULT_JEV_FILTERS.maxJoke)
                setTopics([])
                setSortBy(null)
                setRecommended(true)
                setAscending(false)
              }}
            >
              Reset Jev filters
            </button>
          </details>
        )}
      </header>
      <div className={styles.sticky}>
        <div className={styles.controlRow}>
          <div className={styles.chips} role="group" aria-label="Category">
            {KINDS.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={kinds.includes(id)}
                onClick={() =>
                  setKinds((value) =>
                    value.includes(id)
                      ? value.filter((k) => k !== id)
                      : [...value, id],
                  )
                }
              >
                <KindIcon kind={id} />
                {KIND_LABELS[id]}
                <span className={styles.count}>{count(id)}</span>
              </button>
            ))}
          </div>
          <div className={styles.searchBox} role="search">
            <input
              className={styles.field}
              type="search"
              aria-label="Filter notices"
              placeholder="Filter notices"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div
              className={styles.segmented}
              role="group"
              aria-label="Notice type"
            >
              {(['all', 'offer', 'ask'] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={side === id}
                  onClick={() => setSide(id)}
                >
                  {id === 'all' ? 'All' : id === 'offer' ? 'Offers' : 'Asks'}
                  {id !== 'all' && (
                    <span className={styles.count}>{count(id)}</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className={styles.bar}>
          <span role="status" className={styles.barCount}>
            {shown < matching ? `${shown} of ${matching}` : matching}{' '}
            {matching === 1 ? 'notice' : 'notices'}
          </span>
          <label className={styles.pastToggle}>
            <input
              type="checkbox"
              aria-label="Show past notices"
              checked={past}
              onChange={(e) => setPast(e.target.checked)}
            />
            Show past
          </label>
          <label className={styles.pastToggle}>
            <input
              type="checkbox"
              aria-label="Show resolved notices"
              checked={resolved}
              onChange={(e) => setResolved(e.target.checked)}
            />
            Show resolved
          </label>
          {hiddenCount > 0 && (
            <button
              type="button"
              className={styles.hintButton}
              title="Show every notice you hid as not relevant"
              onClick={async () => {
                setUndo(null)
                // Earlier dismissals were never sent to this page; reload them.
                if (await restoreAll()) window.location.reload()
              }}
            >
              {hiddenCount} hidden · Restore
            </button>
          )}
          <div className={styles.sortLinks} role="group" aria-label="Sort">
            <button
              type="button"
              className={styles.sortDirection}
              aria-label={`Order ${ascending ? 'ascending' : 'descending'}. Reverse`}
              title="Reverse order"
              onClick={() => setAscending((value) => !value)}
            >
              {ascending ? (
                <PiSortAscending size={15} aria-hidden />
              ) : (
                <PiSortDescending size={15} aria-hidden />
              )}
            </button>
            {(
              [
                ['relevance', 'Relevance', true],
                ['date', 'Date', false],
                ...(isAdmin
                  ? ([
                      ['value', 'Value', true],
                      ['opportunity', 'P(opportunity)', true],
                      ['joke', 'P(joke), lowest first', true],
                    ] as const)
                  : []),
              ] as const
            ).map(([id, text, rec], i) => {
              const active =
                id === 'relevance' || id === 'date'
                  ? !sortBy && recommended === rec
                  : sortBy === id
              return (
                <span key={id} className={styles.sortOption}>
                  {i > 0 && <span aria-hidden>·</span>}
                  <button
                    type="button"
                    aria-pressed={active}
                    aria-label={`Sort by ${text.toLowerCase()}${active ? `, ${ascending ? 'ascending' : 'descending'}` : ''}`}
                    title={active ? 'Reverse order' : undefined}
                    onClick={() => {
                      if (active) setAscending((value) => !value)
                      else {
                        setSortBy(
                          id === 'relevance' || id === 'date' ? null : id,
                        )
                        setRecommended(rec)
                        setAscending(false)
                      }
                    }}
                  >
                    {text}
                  </button>
                </span>
              )
            })}
          </div>
        </div>
      </div>
      {pages.pending && (
        <p role={pages.error ? 'alert' : undefined} className={styles.pending}>
          {pages.error || (
            <LoadingStatus
              key={`${kind}:${side}:${needle}:${past}:${resolved}:${recommended}`}
              label="Loading matching notices…"
              slowLabel="Still finding matching notices…"
            />
          )}
          {pages.error && (
            <button className={styles.hintButton} onClick={pages.retry}>
              Retry
            </button>
          )}
        </p>
      )}
      <div className={styles.board} aria-busy={pages.pending}>
        {!pages.pending &&
          dealStacks(
            visible
              .slice(0, initialPage ? undefined : limit)
              .map((o, index) => ({ o, index })),
          ).map((stack, s) => (
            <div key={s} className={styles.stack} data-testid="stack">
              {stack.map(({ o, index }) => (
                <NoticeCard
                  key={o.tweet_id}
                  notice={o}
                  open={!!expanded[o.tweet_id]}
                  setOpen={(open) =>
                    setExpanded((value) => ({ ...value, [o.tweet_id]: open }))
                  }
                  order={index}
                  loadTweet={loadTweet}
                  badge={relationship(o, viewerId, graph).label}
                  replied={
                    !!me &&
                    o.account_id !== me &&
                    !!o.reply_account_ids?.includes(me)
                  }
                  now={now}
                  onKind={(id) =>
                    setKinds((value) =>
                      value.length === 1 && value[0] === id ? [] : [id],
                    )
                  }
                  onDismiss={() => {
                    dismiss(o.tweet_id)
                    setExpanded((value) => ({ ...value, [o.tweet_id]: false }))
                    setUndo(o)
                  }}
                />
              ))}
            </div>
          ))}
      </div>
      {!pages.pending && !visible.length && (
        <p className={styles.empty}>No matching notices.</p>
      )}
      {!pages.pending &&
        !pages.personalizing &&
        (initialPage
          ? cursor && !pages.loading[kind] && !pages.laneErrors[kind]
          : visible.length > limit) && (
          <ScrollMore
            key={`${kind}:${side}:${needle}:${past}:${resolved}:${recommended}`}
            count={shown}
            onMore={() =>
              initialPage
                ? void pages.loadMore(kind)
                : setLimit((n) => n + BULLETIN_PAGE_SIZE)
            }
          />
        )}
      {pages.loading[kind] && (
        <p className={styles.empty}>
          <LoadingStatus
            key={kind}
            label="Loading more notices…"
            slowLabel="Still loading more notices…"
          />
        </p>
      )}
      {pages.laneErrors[kind] && (
        <p className={styles.empty}>
          {pages.laneErrors[kind]}{' '}
          <button onClick={() => void pages.loadMore(kind)}>Retry</button>
        </p>
      )}
      {dismissError ? (
        <div role="alert" className={styles.undoToast}>
          <span>{dismissError}</span>
        </div>
      ) : (
        undo && (
          <div role="status" className={styles.undoToast}>
            <span>Hidden. You won&apos;t see this notice again.</span>
            <button
              type="button"
              onClick={() => {
                restore(undo.tweet_id)
                setUndo(null)
              }}
            >
              Undo
            </button>
          </div>
        )
      )}
      <footer className={styles.footer}>
        <p>
          Thanks to <Link href="/user/maskys_">@maskys_</Link> for the first
          prototype.
        </p>
      </footer>
    </>
  )
}
