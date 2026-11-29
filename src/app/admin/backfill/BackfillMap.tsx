'use client'

import Link from 'next/link'
import { useTheme } from 'next-themes'
import { useEffect, useMemo, useState } from 'react'
import {
  COMPLETENESS_BANDS,
  FRESHNESS_BANDS,
  NEVER_BAND,
  UNKNOWN_BAND,
  buildMap,
  cellBand,
  formatAge,
  memberBand,
  refreshOf,
  summarizeMembers,
  type BackfillMapGrid,
  type Band,
  type CellSummary,
  type ColorMode,
  type MemberStats,
  type Placements,
  type Statistic,
} from '@/lib/backfillMap'
import type { BackfillRow } from '@/lib/backfillProgress'
import { captureProductAction } from '@/lib/productAnalytics'
import { CompletenessBar, TYPE_LABEL } from './BackfillTable'
import { CellMapCanvas, type CellPaint } from './CellMapCanvas'
import { formatCount, formatPercent, formatUtc } from './format'

const LIST_PAGE = 50

const STATISTICS: Record<ColorMode, { id: Statistic; label: string }[]> = {
  completeness: [
    { id: 'pooled', label: 'All tweets' },
    { id: 'median', label: 'Median member' },
  ],
  freshness: [
    { id: 'stalest', label: 'Stalest member' },
    { id: 'median', label: 'Median member' },
  ],
}

function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { id: T; label: string }[]
  value: T
  onChange: (id: T) => void
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-md border p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={value === option.id}
          onClick={() => {
            if (option.id === value) return
            onChange(option.id)
            captureProductAction('admin_backfill', 'setting_changed')
          }}
          className={`min-h-8 rounded px-3 text-xs ${
            value === option.id
              ? 'bg-foreground text-background'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

function Swatch({ band, dark }: { band: Band; dark: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="relative inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm"
      style={{ background: dark ? band.dark : band.light }}
    >
      {band === NEVER_BAND ? (
        <span className="h-1.5 w-1.5 rounded-full bg-white ring-1 ring-zinc-900" />
      ) : null}
    </span>
  )
}

function Legend({ mode, dark }: { mode: ColorMode; dark: boolean }) {
  const freshness = mode === 'freshness'
  const bands = freshness ? FRESHNESS_BANDS : COMPLETENESS_BANDS
  return (
    <ul
      aria-label={
        freshness
          ? 'Legend: time since last refreshed'
          : 'Legend: % of tweets held'
      }
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
    >
      <li className="font-medium text-foreground">
        {freshness
          ? 'Time since last refreshed'
          : 'Tweets held, % of profile count'}
      </li>
      {bands.map((band) => (
        <li key={band.id} className="inline-flex items-center gap-1">
          <Swatch band={band} dark={dark} /> {band.label}
        </li>
      ))}
      {freshness ? (
        <li className="inline-flex items-center gap-1">
          <Swatch band={NEVER_BAND} dark={dark} /> Never refreshed (dot: cell
          has one or more)
        </li>
      ) : null}
      <li className="inline-flex items-center gap-1">
        <Swatch band={UNKNOWN_BAND} dark={dark} />{' '}
        {freshness ? 'Collection off' : 'No profile count'}
      </li>
      <li className="inline-flex items-center gap-1">
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 rounded-sm border border-dashed border-muted-foreground"
        />{' '}
        No members
      </li>
    </ul>
  )
}

function refreshText(row: BackfillRow, asOf: number) {
  const refresh = refreshOf(row, asOf)
  if (refresh.state === 'off') return 'collection off'
  if (refresh.state === 'never')
    return row.nightly.waiting
      ? 'never refreshed, waiting for full timeline'
      : 'never refreshed'
  return `last refreshed ${formatAge(refresh.ageHours)} before snapshot`
}

function MemberList({
  rows,
  mode,
  asOf,
  dark,
}: {
  rows: BackfillRow[]
  mode: ColorMode
  asOf: number
  dark: boolean
}) {
  const [limit, setLimit] = useState(LIST_PAGE)
  useEffect(() => setLimit(LIST_PAGE), [rows])
  return (
    <>
      <ul className="divide-y">
        {rows.slice(0, limit).map((row) => {
          const band = memberBand(row, mode, asOf)
          return (
            <li key={row.id} className="space-y-1 py-2">
              <div className="flex items-center gap-2 text-sm">
                <Swatch band={band} dark={dark} />
                <span className="sr-only">{band.label}</span>
                <Link
                  href={`/user/${row.id}`}
                  className="min-w-0 truncate font-medium text-brand hover:underline"
                >
                  @{row.username ?? row.id}
                </Link>
                <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground">
                  {row.rank === null ? 'unranked' : `#${row.rank}`} ·{' '}
                  {TYPE_LABEL[row.type]}
                </span>
              </div>
              <CompletenessBar row={row} />
              <p className="text-[11px] text-muted-foreground">
                {refreshText(row, asOf)}
              </p>
            </li>
          )
        })}
      </ul>
      {rows.length > limit ? (
        <button
          type="button"
          onClick={() => {
            setLimit((n) => n + LIST_PAGE)
            captureProductAction('admin_backfill', 'load_more')
          }}
          className="mt-2 h-9 w-full rounded-md border text-sm hover:bg-muted"
        >
          Show {Math.min(LIST_PAGE, rows.length - limit)} more
        </button>
      ) : null}
    </>
  )
}

function Facts({ stats }: { stats: MemberStats }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs tabular-nums">
      <dt className="text-muted-foreground">Members</dt>
      <dd>{formatCount(stats.members)}</dd>
      <dt className="text-muted-foreground">Tweets held</dt>
      <dd>
        {formatPercent(stats.completeness)} overall ·{' '}
        {formatPercent(stats.medianCompleteness)} median
        {stats.unmeasured ? ` · ${stats.unmeasured} without a figure` : ''}
      </dd>
      <dt className="text-muted-foreground">Last refreshed</dt>
      <dd>
        oldest {formatAge(stats.oldestAgeHours)} · median{' '}
        {formatAge(stats.medianAgeHours)}
        {stats.never
          ? ` · ${stats.never} never${stats.waiting ? ` (${stats.waiting} waiting for full timeline)` : ''}`
          : ''}
        {stats.collectionOff ? ` · ${stats.collectionOff} collection off` : ''}
      </dd>
    </dl>
  )
}

export default function BackfillMap({
  rows,
  grid,
  placements,
  snapshotAt,
  countsAt,
  onShowInTable,
}: {
  /** Already filtered by the controls shared with the table. */
  rows: BackfillRow[]
  grid: BackfillMapGrid
  placements: Placements
  snapshotAt: string
  countsAt: string | null
  onShowInTable: (cell: number) => void
}) {
  const dark = useTheme().resolvedTheme === 'dark'
  const [mode, setMode] = useState<ColorMode>('completeness')
  const [statistics, setStatistics] = useState<Record<ColorMode, Statistic>>({
    completeness: 'pooled',
    freshness: 'stalest',
  })
  const [selected, setSelected] = useState<number | null>(null)
  const [active, setActive] = useState<number | null>(null)
  const statistic = statistics[mode]
  const asOf = Date.parse(snapshotAt)

  const { cells, unplaced } = useMemo(
    () => buildMap(rows, placements, asOf),
    [rows, placements, asOf],
  )
  const all = useMemo(() => summarizeMembers(rows, asOf), [rows, asOf])
  const placedStats = useMemo(
    () =>
      summarizeMembers(
        rows.filter((row) => placements[row.id] !== undefined),
        asOf,
      ),
    [rows, placements, asOf],
  )
  const missing = useMemo(
    () => summarizeMembers(unplaced, asOf),
    [unplaced, asOf],
  )
  const paint = useMemo(() => {
    const out = new Map<number, CellPaint>()
    cells.forEach((cell, id) => {
      const band = cellBand(cell, mode, statistic)
      const dot = mode === 'freshness' && cell.never > 0
      out.set(id, {
        band,
        dot,
        flagged:
          dot ||
          (mode === 'freshness' &&
            band !== FRESHNESS_BANDS[0] &&
            band !== UNKNOWN_BAND),
      })
    })
    return out
  }, [cells, mode, statistic])

  // A filter can empty the open cell; show the cell only while it has members.
  const open = selected === null ? undefined : cells.get(selected)
  const peek = active === null ? undefined : cells.get(active)
  const regionName = (cell: CellSummary) =>
    grid.regions.find((r) => r.id === grid.cells[cell.cell].region)?.name ??
    'Unnamed area'
  const select = (cell: number | null) => {
    if (cell !== null && cell !== selected)
      captureProductAction('admin_backfill', 'node_selected')
    setSelected(cell)
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Choice
          label="Colour by"
          value={mode}
          onChange={setMode}
          options={[
            { id: 'completeness', label: 'Completeness' },
            { id: 'freshness', label: 'Last refreshed' },
          ]}
        />
        <Choice
          label="Cell colour shows"
          value={statistic}
          onChange={(id) =>
            setStatistics((current) => ({ ...current, [mode]: id }))
          }
          options={STATISTICS[mode]}
        />
        <p className="text-sm font-medium tabular-nums">
          {formatCount(placedStats.members)} of {formatCount(rows.length)}{' '}
          members placed
        </p>
      </div>
      <Legend mode={mode} dark={dark} />
      <p className="max-w-4xl text-xs text-muted-foreground">
        {mode === 'completeness' ? (
          <>
            {statistic === 'pooled'
              ? 'Held tweets, capped at each member’s profile count, over the cell’s total profile count.'
              : 'The median member’s held share, capped at 100%.'}{' '}
            {formatCount(all.unmeasured)} members have no figure and are left
            out of it ({formatCount(placedStats.unmeasured)} of them on the
            map). Held counts {formatUtc(countsAt) ?? 'unavailable'} UTC,
            profile counts {formatUtc(snapshotAt)} UTC.
          </>
        ) : (
          <>
            {statistic === 'stalest'
              ? 'The cell’s longest-unrefreshed member; one never-refreshed member makes the cell “never”.'
              : 'The median over refreshed members; the dot still marks cells with a never-refreshed one.'}{' '}
            A refresh means the nightly checked the account, not that we hold
            its newest tweets. {formatCount(all.never)} never refreshed (
            {formatCount(all.waiting)} waiting for a full timeline).{' '}
            {formatCount(all.collectionOff)} turned collection off and are left
            out. Ages are at the {formatUtc(snapshotAt)} UTC snapshot.
          </>
        )}{' '}
        Each account has one cell, its position on the homepage map.
      </p>

      <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="relative min-w-0">
          <CellMapCanvas
            grid={grid}
            paint={paint}
            selected={open ? selected : null}
            active={peek ? active : null}
            onActive={setActive}
            onSelect={select}
          />
          <div
            role="status"
            className="pointer-events-none absolute left-2 top-2 max-w-[min(360px,calc(100%-1rem))]"
          >
            {peek ? (
              <div className="space-y-1 rounded-md border bg-background/95 p-2 shadow-sm">
                <p className="text-xs font-semibold">
                  {regionName(peek)} · cell {peek.cell}
                </p>
                <Facts stats={peek} />
                <p className="text-xs text-muted-foreground">
                  Top by priority:{' '}
                  {peek.rows
                    .slice(0, 3)
                    .map((row) => `@${row.username ?? row.id}`)
                    .join(', ')}
                </p>
              </div>
            ) : null}
          </div>
        </div>

        <div className="min-w-0 space-y-3 lg:max-h-[72svh] lg:overflow-y-auto">
          {open ? (
            <section
              aria-label="Selected cell"
              className="rounded-lg border p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  {regionName(open)} · cell {open.cell}
                </h2>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="min-h-8 shrink-0 px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  Close
                </button>
              </div>
              <Facts stats={open} />
              <button
                type="button"
                onClick={() => onShowInTable(open.cell)}
                className="mt-2 h-9 rounded-md border px-3 text-sm hover:bg-muted"
              >
                Show in table
              </button>
              <MemberList
                rows={open.rows}
                mode={mode}
                asOf={asOf}
                dark={dark}
              />
            </section>
          ) : null}
          <section
            aria-label="Not on the map"
            className="rounded-lg border p-3"
          >
            <h2 className="text-sm font-semibold">
              Not on the map: {formatCount(unplaced.length)} members
            </h2>
            <p className="mb-1 text-xs text-muted-foreground">
              The map has no position for them. In priority order.
            </p>
            <Facts stats={missing} />
            <p className="mt-1 text-xs tabular-nums text-muted-foreground">
              On the map: {formatPercent(placedStats.completeness)} overall ·{' '}
              {formatPercent(placedStats.medianCompleteness)} median held
            </p>
            <MemberList rows={unplaced} mode={mode} asOf={asOf} dark={dark} />
          </section>
        </div>
      </div>
    </div>
  )
}
