'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DEFAULT_BULLETIN_FILTERS,
  type BulletinFilters,
  type BulletinLane,
  type BulletinPage,
} from '@/lib/bulletin/types'
import { addJevParams } from '@/lib/bulletin/curation'

/** Everything but the side: one response answers All, Asks and Offers. */
function filterKey(filters: BulletinFilters) {
  return JSON.stringify([
    filters.kind,
    filters.search.trim(),
    filters.past,
    filters.resolved,
    filters.recommended,
    filters.ascending,
    filters.minValue,
    filters.minOpportunity,
    filters.maxJoke,
    filters.topics,
    filters.sortBy,
  ])
}
function query(filters: BulletinFilters) {
  return addJevParams(
    new URLSearchParams({
      kind: filters.kind,
      side: filters.side,
      q: filters.search.trim(),
      past: filters.past ? '1' : '0',
      resolved: filters.resolved ? '1' : '0',
      sort: filters.recommended ? 'recommended' : 'newest',
      dir: filters.ascending ? 'asc' : 'desc',
    }),
    filters,
  )
}
async function fetchPage(
  params: URLSearchParams,
  signal: AbortSignal,
): Promise<BulletinPage> {
  const response = await fetch(`/api/bulletin/board?${params}`, {
    cache: 'no-store',
    signal,
  })
  if (!response.ok)
    throw new Error(
      response.status === 409
        ? 'The board changed. Refresh to continue.'
        : 'Could not load notices. Please retry.',
    )
  return response.json()
}

type Loaded = {
  key: string
  page: BulletinPage | undefined
  /** Each side's cards under `key`, as far as this reader has paged it. */
  lanes: Record<string, BulletinLane>
}
function loaded(key: string, side: string, page?: BulletinPage): Loaded {
  if (!page) return { key, page, lanes: {} }
  const { notices, counts, cursors, sides } = page
  return {
    key,
    page,
    lanes: { ...sides, [side]: { notices, counts, cursors } },
  }
}

export function useBoardPages(
  initial: BulletinPage | undefined,
  filters: BulletinFilters,
  ready: boolean,
  reading = false,
) {
  const readingRef = useRef(reading)
  readingRef.current = reading
  const deferred = useRef<Loaded | undefined>(undefined)
  const key = filterKey(filters)
  const side = filters.side
  const [state, setState] = useState(() =>
    loaded(
      filterKey(DEFAULT_BULLETIN_FILTERS),
      DEFAULT_BULLETIN_FILTERS.side,
      initial,
    ),
  )
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [loading, setLoading] = useState<Record<string, boolean>>({})
  const [laneErrors, setLaneErrors] = useState<Record<string, string>>({})
  const requests = useRef(new Map<string, AbortController>())
  const currentKey = useRef(key)
  currentKey.current = key
  const filtersRef = useRef(filters)
  filtersRef.current = filters
  // A side this response did not carry (an older server) is fetched like any
  // other filter change.
  const lane = state.key === key ? state.lanes[side] : undefined
  const pending = !!initial && !lane
  const page = state.page && lane ? { ...state.page, ...lane } : state.page

  const personalizing =
    !pending &&
    filters.recommended &&
    !filters.sortBy &&
    page?.recommendationsReady === false

  // Apply a completed recommendation refresh only after the reader closes
  // their tweet. Replacing the first page can otherwise remove that card.
  useEffect(() => {
    if (!reading && deferred.current?.key === key) {
      setState(deferred.current)
      deferred.current = undefined
    }
  }, [reading, key])

  useEffect(() => {
    deferred.current = undefined
    if (!initial || !ready) return
    const controllers = requests.current
    setLoading({})
    setLaneErrors({})
    setError('')
    const controller = new AbortController()
    // Debounce searches, while preserving the server-rendered default page.
    const timer =
      pending || personalizing
        ? setTimeout(() => {
            fetchPage(query(filtersRef.current), controller.signal)
              .then((page) => {
                if (!controller.signal.aborted && currentKey.current === key) {
                  const next = loaded(key, filtersRef.current.side, page)
                  if (personalizing && readingRef.current)
                    deferred.current = next
                  else setState(next)
                }
              })
              .catch(() => {
                if (!controller.signal.aborted)
                  setError('Could not load notices. Please retry.')
              })
          }, 200)
        : undefined
    return () => {
      clearTimeout(timer)
      controller.abort()
      controllers.forEach((request) => request.abort())
      controllers.clear()
    }
  }, [key, ready, initial, retry, pending, personalizing])

  const loadMore = useCallback(
    async (kind: string) => {
      const cursor = lane?.cursors[kind]
      if (
        !initial ||
        pending ||
        personalizing ||
        !cursor ||
        requests.current.has(kind)
      )
        return
      const controller = new AbortController()
      requests.current.set(kind, controller)
      setLoading((value) => ({ ...value, [kind]: true }))
      setLaneErrors((value) => ({ ...value, [kind]: '' }))
      const params = query({ ...filtersRef.current, kind })
      params.set('after', cursor)
      try {
        const page = await fetchPage(params, controller.signal)
        if (controller.signal.aborted || currentKey.current !== key) return
        setState((value) => {
          const current = value.lanes[side]
          if (value.key !== key || !current) return value
          const merged = new Map(current.notices.map((o) => [o.tweet_id, o]))
          for (const notice of page.notices) merged.set(notice.tweet_id, notice)
          return {
            ...value,
            lanes: {
              ...value.lanes,
              [side]: {
                notices: Array.from(merged.values()),
                counts: { ...current.counts, ...page.counts },
                cursors: { ...current.cursors, ...page.cursors },
              },
            },
          }
        })
      } catch (cause) {
        if (!controller.signal.aborted)
          setLaneErrors((value) => ({
            ...value,
            [kind]:
              cause instanceof Error
                ? cause.message
                : 'Could not load notices.',
          }))
      } finally {
        if (requests.current.get(kind) === controller) {
          requests.current.delete(kind)
          setLoading((value) => ({ ...value, [kind]: false }))
        }
      }
    },
    [initial, pending, personalizing, lane, key, side],
  )
  return {
    page,
    pending,
    personalizing,
    error,
    loading,
    laneErrors,
    loadMore,
    retry: () => setRetry((n) => n + 1),
  }
}
