'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  PiArrowsClockwise,
  PiLockKey,
  PiWarningCircle,
} from 'react-icons/pi'
import { resetViewerAccountCache } from '@/components/portal/AddToProfileButton'
import { captureProductAction } from '@/lib/productAnalytics'
import {
  SAVED_DEFAULT_PAGE_LIMIT,
  type SavedConnectionAction,
  type SavedConnectionsResponse,
  type SavedCounts,
  type SavedCoverage,
  type SavedDeleteTarget,
  type SavedErrorResponse,
  type SavedFilters as SavedFiltersValue,
  type SavedItem,
  type SavedKind,
  type SavedMode,
  type SavedQueryResponse,
  type SavedScope,
  type SavedSort,
  type SavedStatusAuthorizedResponse,
} from '@/lib/saved/contract'
import { resetTweetLikesCache } from '@/lib/tweetLikes/client'
import { createBrowserClient } from '@/utils/supabase'
import { SavedCard } from './SavedCard'
import { SavedFilters } from './SavedFilters'
import { SavedSyncControls, type IssuedPairing } from './SavedSyncControls'
import { SavedUnavailableList } from './SavedUnavailableList'
import {
  buildSavedFiltersPayload,
  clearSavedWorkspaceState,
  DEFAULT_SAVED_WORKSPACE_STATE,
  generatePairingInstallationId,
  groupItemsBySavedDate,
  hasAnyDatedSavedItems,
  readSavedWorkspaceState,
  savedWorkspaceStorageKey,
  writeSavedWorkspaceState,
} from './state'

const MAX_RESTORE_ITEMS = 150

const TABS: Array<{ id: SavedScope; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'likes', label: 'Likes' },
  { id: 'bookmarks', label: 'Bookmarks' },
  { id: 'both', label: 'Both' },
  { id: 'unavailable', label: 'Unavailable' },
]

function tabCount(
  tabId: SavedScope,
  counts: SavedCounts | null,
  coverage: SavedCoverage | null,
): number | null {
  if (tabId === 'unavailable') return coverage?.unavailable ?? null
  if (!counts) return null
  if (tabId === 'all') return counts.distinct
  if (tabId === 'likes') return counts.likes
  if (tabId === 'bookmarks') return counts.bookmarks
  return counts.both
}

function errorCopyForCode(error: SavedErrorResponse | null): string {
  if (!error) return 'Could not load saved items. Please try again.'
  switch (error.code) {
    case 'projection_lag':
      return 'A recent removal or reset is still syncing. Saved items are paused briefly so removed entries cannot reappear.'
    case 'projection_unavailable':
    case 'gateway_unavailable':
    case 'store_unavailable':
      return 'Saved storage is temporarily unavailable. Retry in a moment.'
    case 'invalid_cursor':
      return 'Your saved view updated while browsing. Reload to view the latest page.'
    case 'semantic_not_enabled':
      return 'Search by meaning is coming in v2 and is not enabled yet.'
    default:
      return error.error || 'Could not load saved items. Please try again.'
  }
}

export function SavedWorkspace({
  viewerUserId,
  viewerAccountId,
}: {
  viewerUserId: string
  viewerAccountId: string
}) {
  const storageKey = savedWorkspaceStorageKey(viewerUserId, viewerAccountId)
  const [hydrated, setHydrated] = useState(false)
  const [scope, setScope] = useState<SavedScope>(
    DEFAULT_SAVED_WORKSPACE_STATE.scope,
  )
  const [mode, setMode] = useState<SavedMode>(
    DEFAULT_SAVED_WORKSPACE_STATE.mode,
  )
  const [query, setQuery] = useState(DEFAULT_SAVED_WORKSPACE_STATE.query)
  const [submittedQuery, setSubmittedQuery] = useState(
    DEFAULT_SAVED_WORKSPACE_STATE.query,
  )
  const [sort, setSort] = useState<SavedSort>(
    DEFAULT_SAVED_WORKSPACE_STATE.sort,
  )
  const [filters, setFilters] = useState<SavedFiltersValue>(
    DEFAULT_SAVED_WORKSPACE_STATE.filters,
  )

  const [items, setItems] = useState<SavedItem[]>([])
  const [counts, setCounts] = useState<SavedCounts | null>(null)
  const [coverage, setCoverage] = useState<SavedCoverage | null>(null)
  const [syncPending, setSyncPending] = useState(false)
  const [semanticAvailable, setSemanticAvailable] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)

  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [queryError, setQueryError] = useState<string | null>(null)

  const [status, setStatus] = useState<SavedStatusAuthorizedResponse | null>(
    null,
  )
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [issuedPairing, setIssuedPairing] = useState<IssuedPairing | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [controlsOpen, setControlsOpen] = useState(false)
  const [refreshNonce, setRefreshNonce] = useState(0)

  const pendingScrollY = useRef<number>(0)
  const pendingTargetCount = useRef<number>(0)
  const loadedCountRef = useRef<number>(0)
  const restoredScrollRef = useRef(false)
  const clearedRef = useRef(false)
  const queryRequestId = useRef(0)

  const clearClientData = useCallback(() => {
    clearedRef.current = true
    queryRequestId.current += 1
    resetViewerAccountCache()
    resetTweetLikesCache()
    clearSavedWorkspaceState(storageKey)
    setItems([])
    loadedCountRef.current = 0
    pendingTargetCount.current = 0
    pendingScrollY.current = 0
    setCounts(null)
    setCoverage(null)
    setNextCursor(null)
    setStatus(null)
    setQuery('')
    setSubmittedQuery('')
    setIssuedPairing(null)
    setSyncPending(false)
    setQueryError(null)
    setLoading(false)
    setLoadingMore(false)
  }, [storageKey])

  // Clear in-memory and sessionStorage state on logout or account switch.
  useEffect(() => {
    const supabase = createBrowserClient()
    if (typeof supabase.auth?.onAuthStateChange !== 'function') {
      return undefined
    }
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      const nextUserId = session?.user?.id ?? null
      if (event === 'SIGNED_OUT' || (nextUserId && nextUserId !== viewerUserId)) {
        clearClientData()
      }
    })
    return () => subscription.unsubscribe()
  }, [clearClientData, viewerUserId])

  // Restore saved filters, query text, and scroll position from sessionStorage
  // (never from the URL).
  useEffect(() => {
    const saved = readSavedWorkspaceState(storageKey)
    setScope(saved.scope)
    setMode(saved.mode)
    setQuery(saved.query)
    setSubmittedQuery(saved.query)
    setSort(saved.sort)
    setFilters(saved.filters)
    pendingScrollY.current = saved.scrollY
    pendingTargetCount.current = Math.min(saved.loadedCount, MAX_RESTORE_ITEMS)
    setHydrated(true)
  }, [storageKey])

  // Persist active state whenever it changes after hydration.
  useEffect(() => {
    if (!hydrated || clearedRef.current) return
    writeSavedWorkspaceState(storageKey, {
      scope,
      mode,
      query: submittedQuery,
      sort,
      filters,
      scrollY: pendingScrollY.current,
      loadedCount: loadedCountRef.current,
    })
  }, [filters, hydrated, mode, scope, sort, storageKey, submittedQuery])

  const persistCurrentScroll = useCallback(() => {
    if (typeof window === 'undefined' || clearedRef.current) return
    pendingScrollY.current = window.scrollY
    writeSavedWorkspaceState(storageKey, {
      scope,
      mode,
      query: submittedQuery,
      sort,
      filters,
      scrollY: window.scrollY,
      loadedCount: loadedCountRef.current,
    })
  }, [filters, mode, scope, sort, storageKey, submittedQuery])

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch('/api/me/saved/v1/status', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as
          | SavedErrorResponse
          | null
        if (clearedRef.current) return
        setSyncError(body?.error || 'Could not load sync status.')
        return
      }
      const data = (await response.json()) as
        | SavedStatusAuthorizedResponse
        | { authorized: false }
      if (clearedRef.current) return
      if (!data.authorized) {
        setStatus(null)
        setSyncError('Your session is not authorized for Saved sync.')
        return
      }
      setStatus(data)
      setSemanticAvailable(data.semanticAvailable)
      setSyncPending(data.syncPending)
      setCounts((current) => data.counts ?? current)
      setCoverage((current) => data.coverage ?? current)
      setSyncError(null)
    } catch {
      if (clearedRef.current) return
      setSyncError('Could not load sync status. Please try again.')
    }
  }, [])

  useEffect(() => {
    if (!hydrated) return
    void loadStatus()
  }, [hydrated, loadStatus])

  const fetchQuery = useCallback(
    async (cursor: string | null, append: boolean) => {
      if (clearedRef.current) return
      // Never silently fall back to keyword search when semantic mode is off.
      if (mode === 'semantic' && !semanticAvailable) {
        setLoading(false)
        setLoadingMore(false)
        setQueryError(null)
        if (!append) {
          setItems([])
          setNextCursor(null)
        }
        return
      }
      // Keyword/semantic search waits until a query is submitted.
      if ((mode === 'keyword' || mode === 'semantic') && !submittedQuery.trim()) {
        setLoading(false)
        setLoadingMore(false)
        setQueryError(null)
        if (!append) {
          setItems([])
          setNextCursor(null)
        }
        return
      }

      const requestId = ++queryRequestId.current
      if (append) setLoadingMore(true)
      else setLoading(true)
      setQueryError(null)

      const cleanedFilters = buildSavedFiltersPayload(filters)
      const body: Record<string, unknown> = {
        scope,
        mode,
        sort: mode === 'semantic' ? sort : sort === 'relevance' ? 'newest' : sort,
        cursor,
        limit: SAVED_DEFAULT_PAGE_LIMIT,
      }
      if (mode !== 'browse') {
        body.query = submittedQuery.trim()
      }
      if (Object.keys(cleanedFilters).length > 0) {
        body.filters = cleanedFilters
      }

      try {
        const response = await fetch('/api/me/saved/v1/query', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (requestId !== queryRequestId.current) return

        if (!response.ok) {
          const errorBody = (await response.json().catch(() => null)) as
            | SavedErrorResponse
            | null
          if (errorBody?.code === 'semantic_not_enabled') {
            setSemanticAvailable(false)
          }
          setQueryError(errorCopyForCode(errorBody))
          setAnnouncement('Could not load saved items.')
          if (!append) {
            setItems([])
            setNextCursor(null)
          }
          return
        }

        const data = (await response.json()) as SavedQueryResponse
        setItems((current) => {
          const next = append ? [...current, ...data.items] : data.items
          loadedCountRef.current = next.length
          return next
        })
        setCounts(data.counts)
        setCoverage(data.coverage)
        setSyncPending(data.syncPending)
        setSemanticAvailable(data.semanticAvailable)
        setNextCursor(data.nextCursor)
        setAnnouncement(
          append
            ? `Loaded ${data.items.length} more saved items.`
            : `Showing ${data.items.length} saved ${data.items.length === 1 ? 'item' : 'items'}.`,
        )
      } catch {
        if (requestId !== queryRequestId.current) return
        setQueryError('Could not load saved items. Please check your connection and retry.')
        setAnnouncement('Could not load saved items.')
        if (!append) {
          setItems([])
          setNextCursor(null)
        }
      } finally {
        if (requestId === queryRequestId.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [filters, mode, scope, semanticAvailable, sort, submittedQuery],
  )

  useEffect(() => {
    if (!hydrated) return
    void fetchQuery(null, false)
  }, [fetchQuery, hydrated, refreshNonce])

  // Restore multi-page depth before restoring scroll position.
  useEffect(() => {
    if (
      !hydrated ||
      loading ||
      loadingMore ||
      restoredScrollRef.current ||
      queryError
    ) {
      return
    }
    if (
      pendingTargetCount.current > items.length &&
      nextCursor &&
      items.length < MAX_RESTORE_ITEMS
    ) {
      void fetchQuery(nextCursor, true)
      return
    }
    if (items.length === 0 && pendingScrollY.current > 0) return
    restoredScrollRef.current = true
    if (pendingScrollY.current <= 0 || typeof window.scrollTo !== 'function') {
      return
    }
    const targetY = pendingScrollY.current
    const raf =
      typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame
        : (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0)
    const cancel =
      typeof window.cancelAnimationFrame === 'function'
        ? window.cancelAnimationFrame
        : (id: number) => window.clearTimeout(id)
    const frameId = raf(() => {
      if (!clearedRef.current) window.scrollTo(0, targetY)
    })
    return () => cancel(frameId)
  }, [fetchQuery, hydrated, items.length, loading, loadingMore, nextCursor, queryError])

  const handleTabChange = (nextScope: SavedScope) => {
    if (nextScope === scope) return
    setScope(nextScope)
    pendingScrollY.current = 0
    captureProductAction('saved', 'saved_tab_changed')
    setAnnouncement(`Switched to ${nextScope} tab.`)
  }

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex = -1
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length
    else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + TABS.length) % TABS.length
    } else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = TABS.length - 1
    if (nextIndex === -1) return
    event.preventDefault()
    const nextTab = TABS[nextIndex]
    handleTabChange(nextTab.id)
    document.getElementById(`saved-tab-${nextTab.id}`)?.focus()
  }

  const handleModeChange = (nextMode: SavedMode) => {
    setMode(nextMode)
    if (nextMode !== 'semantic' && sort === 'relevance') {
      setSort('newest')
    }
    captureProductAction('saved', 'filter_changed')
  }

  const handleSubmitSearch = () => {
    if (mode === 'semantic' && !semanticAvailable) return
    setSubmittedQuery(query.trim())
    setRefreshNonce((n) => n + 1)
    captureProductAction('saved', 'searched')
  }

  const handleSortChange = (nextSort: SavedSort) => {
    setSort(nextSort)
    captureProductAction('saved', 'sort_changed')
  }

  const handleFiltersChange = (nextFilters: SavedFiltersValue) => {
    setFilters(nextFilters)
    captureProductAction('saved', 'filter_changed')
  }

  const handleClearAll = () => {
    setMode('browse')
    setQuery('')
    setSubmittedQuery('')
    setFilters({})
    if (sort === 'relevance') setSort('newest')
    captureProductAction('saved', 'filter_changed')
  }

  const handleConnectionAction = async (
    kind: SavedKind,
    action: SavedConnectionAction,
    customInstallationId?: string,
  ) => {
    setSyncBusy(true)
    setSyncError(null)
    const payload: Record<string, unknown> = { kind, action }
    if (action === 'connect') {
      payload.installation =
        customInstallationId?.trim() || generatePairingInstallationId(kind)
    }
    try {
      const response = await fetch('/api/me/saved/v1/connections', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        const errorBody = (await response.json().catch(() => null)) as
          | SavedErrorResponse
          | null
        setSyncError(errorBody?.error || 'Could not update sync connection.')
        return
      }
      const data = (await response.json()) as SavedConnectionsResponse
      if (data.installation?.credential) {
        setIssuedPairing({
          kind,
          installationId: data.installation.id,
          credential: data.installation.credential,
        })
      } else if (action === 'disconnect') {
        setIssuedPairing((current) => (current?.kind === kind ? null : current))
      }
      if (action === 'connect') {
        captureProductAction('saved', 'saved_sync_connected')
      } else if (action === 'pause') {
        captureProductAction('saved', 'saved_sync_paused')
      } else {
        captureProductAction('saved', 'saved_sync_disconnected')
      }
      setAnnouncement(`Updated ${kind} sync settings.`)
      await loadStatus()
      setRefreshNonce((n) => n + 1)
    } catch {
      setSyncError('Could not update sync connection. Please try again.')
    } finally {
      setSyncBusy(false)
    }
  }

  const handleDeleteData = async (target: SavedDeleteTarget) => {
    setSyncBusy(true)
    setSyncError(null)
    try {
      const response = await fetch('/api/me/saved/v1/data', {
        method: 'DELETE',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      })
      if (!response.ok) {
        const errorBody = (await response.json().catch(() => null)) as
          | SavedErrorResponse
          | null
        setSyncError(errorBody?.error || 'Could not delete private data.')
        return
      }
      captureProductAction('saved', 'saved_data_deleted')
      setIssuedPairing((current) =>
        target === 'all' || current?.kind === target ? null : current,
      )
      setAnnouncement(
        target === 'all'
          ? 'Deleted all private saved data.'
          : `Deleted synced ${target} data.`,
      )
      await loadStatus()
      setRefreshNonce((n) => n + 1)
    } catch {
      setSyncError('Could not delete private data. Please try again.')
    } finally {
      setSyncBusy(false)
    }
  }

  const handleRetrySync = () => {
    captureProductAction('saved', 'saved_sync_retried')
    void loadStatus()
    setRefreshNonce((n) => n + 1)
  }

  const hasDatedItems = hasAnyDatedSavedItems(items)
  const grouped =
    sort === 'recently_saved' && scope !== 'unavailable'
      ? groupItemsBySavedDate(items)
      : null
  const highlightQuery =
    mode === 'keyword' && submittedQuery.trim() ? submittedQuery.trim() : undefined
  const semanticUnavailableSelected = mode === 'semantic' && !semanticAvailable

  return (
    <main className="ph-no-capture ph-mask min-h-screen bg-background">
      <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
        <div role="status" aria-live="polite" className="sr-only">
          {announcement}
        </div>

        <header className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-brand">
              <PiLockKey className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Private collection</span>
            </div>
            <button
              type="button"
              aria-expanded={controlsOpen}
              onClick={() => setControlsOpen((open) => !open)}
              className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              {controlsOpen ? 'Hide sync controls' : 'Sync & data controls'}
            </button>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Saved
          </h1>
          <p className="text-sm text-muted-foreground">
            Your liked and bookmarked tweets in one private view. Public archive
            uploads remain managed in{' '}
            <Link href="/settings" className="font-medium text-brand hover:underline">
              Settings
            </Link>
            .
          </p>
        </header>

        {counts || coverage ? (
          <section
            aria-label="Collection coverage"
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          >
            <div className="rounded-lg border border-border bg-card px-3 py-2.5">
              <div className="text-[11px] font-medium text-muted-foreground">
                Saved items
              </div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-foreground">
                {counts ? counts.distinct.toLocaleString('en-US') : '—'}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-card px-3 py-2.5">
              <div className="text-[11px] font-medium text-muted-foreground">
                Available cards
              </div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-foreground">
                {coverage ? coverage.cards.toLocaleString('en-US') : '—'}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-card px-3 py-2.5">
              <div className="text-[11px] font-medium text-muted-foreground">
                Unavailable
              </div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-foreground">
                {coverage ? coverage.unavailable.toLocaleString('en-US') : '—'}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-card px-3 py-2.5">
              <div className="text-[11px] font-medium text-muted-foreground">
                Indexed by meaning
              </div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-foreground">
                {coverage && coverage.indexed !== null
                  ? coverage.indexed.toLocaleString('en-US')
                  : semanticAvailable
                    ? 'Pending'
                    : 'v2'}
              </div>
            </div>
          </section>
        ) : null}

        {syncPending ? (
          <div
            role="status"
            data-testid="saved-sync-pending-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand/30 bg-brand/5 px-4 py-3 text-xs text-foreground"
          >
            <span>
              Sync in progress — showing your available saved items while newer
              additions finish updating.
            </span>
            <button
              type="button"
              onClick={handleRetrySync}
              className="inline-flex items-center gap-1 font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <PiArrowsClockwise className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Check again</span>
            </button>
          </div>
        ) : null}

        {controlsOpen ? (
          <SavedSyncControls
            status={status}
            busy={syncBusy}
            errorMessage={syncError}
            issuedPairing={issuedPairing}
            onAction={(kind, action, installationId) =>
              void handleConnectionAction(kind, action, installationId)
            }
            onDelete={(target) => void handleDeleteData(target)}
            onRetryStatus={handleRetrySync}
            onDismissPairing={() => setIssuedPairing(null)}
          />
        ) : null}

        <div
          role="tablist"
          aria-label="Saved collections"
          className="flex gap-1 overflow-x-auto border-b border-border pb-px"
        >
          {TABS.map((tab, index) => {
            const active = scope === tab.id
            const count = tabCount(tab.id, counts, coverage)
            return (
              <button
                key={tab.id}
                id={`saved-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="saved-tabpanel"
                tabIndex={active ? 0 : -1}
                onClick={() => handleTabChange(tab.id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
                className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                  active
                    ? 'border-brand text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                <span>{tab.label}</span>
                {count !== null ? (
                  <span className="text-xs font-normal tabular-nums text-muted-foreground">
                    {count.toLocaleString('en-US')}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>

        <SavedFilters
          mode={mode}
          query={query}
          sort={sort}
          filters={filters}
          semanticAvailable={semanticAvailable}
          hasDatedItems={hasDatedItems}
          disabled={loading}
          onModeChange={handleModeChange}
          onQueryChange={setQuery}
          onSubmitSearch={handleSubmitSearch}
          onSortChange={handleSortChange}
          onFiltersChange={handleFiltersChange}
          onClearAll={handleClearAll}
        />

        <div
          id="saved-tabpanel"
          role="tabpanel"
          aria-labelledby={`saved-tab-${scope}`}
          className="space-y-4"
        >
          {semanticUnavailableSelected ? (
            <div
              role="status"
              data-testid="saved-semantic-unavailable"
              className="space-y-3 rounded-lg border border-dashed border-border bg-card px-5 py-8 text-center"
            >
              <h2 className="text-base font-semibold text-foreground">
                Search by meaning is coming in v2
              </h2>
              <p className="mx-auto max-w-md text-sm text-muted-foreground">
                Semantic search is not enabled on this deployment yet. We kept
                your filters intact and did not silently fall back to keyword
                search.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => handleModeChange('keyword')}
                  className="rounded-md bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  Use keyword search
                </button>
                <button
                  type="button"
                  onClick={() => handleModeChange('browse')}
                  className="rounded-md border border-border px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  Browse saved tweets
                </button>
              </div>
            </div>
          ) : queryError ? (
            <div
              role="alert"
              data-testid="saved-query-error"
              className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-5 text-sm text-foreground"
            >
              <div className="flex items-start gap-2">
                <PiWarningCircle
                  className="mt-0.5 h-5 w-5 shrink-0 text-destructive"
                  aria-hidden="true"
                />
                <p>{queryError}</p>
              </div>
              <button
                type="button"
                onClick={handleRetrySync}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <PiArrowsClockwise className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          ) : loading ? (
            <div className="space-y-3" aria-busy="true">
              {[0, 1, 2].map((index) => (
                <div
                  key={index}
                  className="h-28 animate-pulse rounded-lg border border-border bg-muted/40"
                />
              ))}
            </div>
          ) : mode === 'keyword' && !submittedQuery.trim() ? (
            <p className="rounded-lg border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
              Enter a word or phrase above to search your saved tweets.
            </p>
          ) : scope === 'unavailable' ? (
            <SavedUnavailableList items={items} />
          ) : items.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
              No saved tweets match this view.
            </p>
          ) : grouped ? (
            <div className="space-y-6">
              {grouped.dated.length > 0 ? (
                <section aria-labelledby="saved-dated-heading" className="space-y-3">
                  <h2
                    id="saved-dated-heading"
                    className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                  >
                    Recently saved (dated)
                  </h2>
                  {grouped.dated.map((item) => (
                    <SavedCard
                      key={item.tweetId}
                      item={item}
                      highlightQuery={highlightQuery}
                      onNavigate={() => {
                        persistCurrentScroll()
                        captureProductAction('saved', 'source_opened')
                      }}
                    />
                  ))}
                </section>
              ) : null}
              {grouped.undated.length > 0 ? (
                <section aria-labelledby="saved-undated-heading" className="space-y-3">
                  <h2
                    id="saved-undated-heading"
                    className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                  >
                    Save date unknown
                  </h2>
                  {grouped.undated.map((item) => (
                    <SavedCard
                      key={item.tweetId}
                      item={item}
                      highlightQuery={highlightQuery}
                      onNavigate={() => {
                        persistCurrentScroll()
                        captureProductAction('saved', 'source_opened')
                      }}
                    />
                  ))}
                </section>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              {items.map((item) => (
                <SavedCard
                  key={item.tweetId}
                  item={item}
                  highlightQuery={highlightQuery}
                  onNavigate={() => {
                    persistCurrentScroll()
                    captureProductAction('saved', 'source_opened')
                  }}
                />
              ))}
            </div>
          )}

          {!loading && !queryError && !semanticUnavailableSelected && nextCursor ? (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => {
                  captureProductAction('saved', 'load_more')
                  void fetchQuery(nextCursor, true)
                }}
                className="rounded-md border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {loadingMore ? 'Loading…' : 'Load more'}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </main>
  )
}
