'use client'

import dynamic from 'next/dynamic'
import { useMemo, useRef, useState } from 'react'
import type { BackfillMapGrid, Placements } from '@/lib/backfillMap'
import {
  STATUS_FILTERS,
  filterRows,
  type BackfillRow,
  type StatusFilter,
} from '@/lib/backfillProgress'
import { captureProductAction } from '@/lib/productAnalytics'
import { BackfillTable } from './BackfillTable'
import { formatCount } from './format'

// Loaded when the map is first opened, and measured in the browser only.
const BackfillMap = dynamic(() => import('./BackfillMap'), {
  ssr: false,
  loading: () => (
    <p className="p-6 text-sm text-muted-foreground">Loading map…</p>
  ),
})

type View = 'table' | 'map'

const chip = (active: boolean) =>
  `min-h-8 rounded-full border px-3 text-xs ${
    active
      ? 'border-foreground bg-foreground text-background'
      : 'bg-background text-muted-foreground hover:text-foreground'
  }`

/** Filters shared by the table and the map, and the switch between them. */
export function BackfillExplorer({
  rows,
  map,
  snapshotAt,
  countsAt,
}: {
  rows: BackfillRow[]
  map: { grid: BackfillMapGrid; placements: Placements } | null
  snapshotAt: string
  countsAt: string | null
}) {
  const [view, setView] = useState<View>('table')
  const [query, setQuery] = useState('')
  const [type, setType] = useState<BackfillRow['type'] | 'all'>('all')
  const [statuses, setStatuses] = useState<Set<StatusFilter>>(new Set())
  /** Set by "Show in table"; the map itself always shows every cell. */
  const [cell, setCell] = useState<number | null>(null)
  const searched = useRef(false)

  const filtered = useMemo(
    () => filterRows(rows, query, statuses, type),
    [rows, query, statuses, type],
  )
  const tableRows = useMemo(
    () =>
      cell === null || !map
        ? filtered
        : filtered.filter((row) => map.placements[row.id] === cell),
    [filtered, cell, map],
  )
  const shown = view === 'table' ? tableRows.length : filtered.length

  const changed = () => captureProductAction('admin_backfill', 'filter_changed')
  const switchView = (next: View) => {
    if (next === view) return
    setView(next)
    captureProductAction('admin_backfill', 'view_changed')
  }
  const toggleStatus = (id: StatusFilter) => {
    setStatuses((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    changed()
  }
  const region =
    cell !== null && map
      ? map.grid.regions.find((r) => r.id === map.grid.cells[cell].region)
      : undefined

  return (
    <section aria-label="Members" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="View"
          className="inline-flex rounded-md border p-0.5"
        >
          {(['table', 'map'] as const).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => switchView(id)}
              className={`h-8 rounded px-3 text-sm ${
                view === id
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {id === 'table' ? 'Table' : 'Map'}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            if (!searched.current && event.target.value) {
              searched.current = true
              captureProductAction('admin_backfill', 'searched')
            }
          }}
          placeholder="Filter by username or account ID"
          aria-label="Filter by username or account ID"
          className="h-9 w-64 max-w-full rounded-md border bg-background px-3 text-sm"
        />
        <select
          value={type}
          aria-label="Member type"
          onChange={(event) => {
            setType(event.target.value as BackfillRow['type'] | 'all')
            changed()
          }}
          className="h-9 rounded-md border bg-background px-2 text-sm"
        >
          <option value="all">All member types</option>
          <option value="archive">Archive uploaders</option>
          <option value="opted_in">Opted in</option>
          <option value="tracked">Tracked by hand</option>
        </select>
        {STATUS_FILTERS.map((filter) => (
          <button
            key={filter.id}
            type="button"
            aria-pressed={statuses.has(filter.id)}
            onClick={() => toggleStatus(filter.id)}
            className={chip(statuses.has(filter.id))}
          >
            {filter.label}
          </button>
        ))}
        {view === 'table' && cell !== null ? (
          <button
            type="button"
            onClick={() => {
              setCell(null)
              changed()
            }}
            className={chip(true)}
          >
            Map cell {cell}
            {region ? ` · ${region.short}` : ''}{' '}
            <span aria-hidden="true">×</span>
            <span className="sr-only">(remove filter)</span>
          </button>
        ) : null}
        <span
          className="ml-auto text-xs tabular-nums text-muted-foreground"
          aria-live="polite"
        >
          {formatCount(shown)} of {formatCount(rows.length)} members
        </span>
      </div>
      {view === 'table' ? (
        <BackfillTable rows={tableRows} />
      ) : map ? (
        <BackfillMap
          rows={filtered}
          grid={map.grid}
          placements={map.placements}
          snapshotAt={snapshotAt}
          countsAt={countsAt}
          onShowInTable={(next) => {
            setCell(next)
            setView('table')
            changed()
          }}
        />
      ) : (
        <p role="alert" className="rounded-lg border p-5 text-sm">
          Map positions could not be loaded from the query gateway. The table
          still works; reload to try the map again.
        </p>
      )}
    </section>
  )
}
