/**
 * Hexagon view of the admin backfill page: the homepage map's cells, coloured
 * by what we hold and when the nightly last checked. Pure and client-safe;
 * placements are loaded on the server by backfillPlacements.ts.
 */
import type { BackfillRow } from './backfillProgress'
import type { HexGrid } from './hexMap/geometry'

/** Account ID -> cell. An account has exactly one cell per map version. */
export type Placements = Record<string, number>

/** Positions and region names only: no accounts, terms or activity. */
export interface BackfillMapGrid extends HexGrid {
  cells: { x: number; y: number; region: number }[]
  regions: { id: number; name: string; short: string; x: number; y: number }[]
}

/** hex-lookup returns at most this many people per unpaged request. */
export const LOOKUP_PEOPLE_LIMIT = 300
// Below the limit, so a member joining between requests cannot truncate a batch.
const BATCH_PEOPLE = 250
const MAX_BATCHES = 40

/** Group cells so every lookup returns all of its members. */
export function packCells(
  counts: Record<string, number>,
  budget = BATCH_PEOPLE,
): number[][] {
  const batches: number[][] = []
  let batch: number[] = []
  let people = 0
  for (const [cell, count] of Object.entries(counts)
    .map(([id, n]) => [Number(id), n] as const)
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => a - b)) {
    if (count > LOOKUP_PEOPLE_LIMIT)
      throw new Error('A map cell has more members than one lookup returns')
    if (batch.length && people + count > budget) {
      batches.push(batch)
      batch = []
      people = 0
    }
    batch.push(cell)
    people += count
  }
  if (batch.length) batches.push(batch)
  if (batches.length > MAX_BATCHES)
    throw new Error('Too many map lookups for one load')
  return batches
}

/**
 * Keep only accounts in the admin snapshot. Consent is applied when that
 * snapshot is built, so an account missing from it never reaches the page even
 * if the map data still has it.
 */
export function placeRows(
  rows: Pick<BackfillRow, 'id'>[],
  placements: Placements,
): Placements {
  const placed: Placements = {}
  for (const { id } of rows)
    if (Object.prototype.hasOwnProperty.call(placements, id))
      placed[id] = placements[id]
  return placed
}

export const median = (values: number[]): number | null => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2
}

const HOUR = 3_600_000

/** Held tweets capped at the profile count, or null when either is unknown. */
export function cappedRatio(row: BackfillRow): number | null {
  return row.completeness === null ? null : Math.min(1, row.completeness)
}

export type Refresh =
  | { state: 'refreshed'; ageHours: number }
  | { state: 'never' }
  /** Collection turned off: the nightly skips them by choice, so never stale. */
  | { state: 'off' }

/** Ages are relative to the snapshot, not to when the page is opened. */
export function refreshOf(row: BackfillRow, asOf: number): Refresh {
  if (row.consentExcluded) return { state: 'off' }
  const at = row.nightly.lastRefreshAt
    ? Date.parse(row.nightly.lastRefreshAt)
    : NaN
  if (row.nightly.waiting || !Number.isFinite(at)) return { state: 'never' }
  return { state: 'refreshed', ageHours: Math.max(0, (asOf - at) / HOUR) }
}

export interface MemberStats {
  members: number
  /** Members whose completeness can be measured. */
  measured: number
  /** Members left out of completeness: no profile count, or held unknown. */
  unmeasured: number
  heldCapped: number
  profileTweets: number
  /** Sum of capped held tweets over the sum of profile counts. */
  completeness: number | null
  medianCompleteness: number | null
  refreshed: number
  /** Never refreshed, including the ones waiting for a full timeline. */
  never: number
  waiting: number
  collectionOff: number
  medianAgeHours: number | null
  /** Oldest refresh among refreshed members; `never` is counted separately. */
  oldestAgeHours: number | null
}

export function summarizeMembers(
  rows: BackfillRow[],
  asOf: number,
): MemberStats {
  const ratios: number[] = []
  const ages: number[] = []
  const out = {
    heldCapped: 0,
    profileTweets: 0,
    never: 0,
    waiting: 0,
    collectionOff: 0,
  }
  for (const row of rows) {
    const ratio = cappedRatio(row)
    if (ratio !== null) {
      ratios.push(ratio)
      // Cap each member, or one over-complete account hides others' gaps.
      out.heldCapped += Math.min(row.held ?? 0, row.profileTweets ?? 0)
      out.profileTweets += row.profileTweets ?? 0
    }
    const refresh = refreshOf(row, asOf)
    if (refresh.state === 'refreshed') ages.push(refresh.ageHours)
    else if (refresh.state === 'off') out.collectionOff += 1
    else {
      out.never += 1
      if (row.nightly.waiting) out.waiting += 1
    }
  }
  return {
    ...out,
    members: rows.length,
    measured: ratios.length,
    unmeasured: rows.length - ratios.length,
    completeness: out.profileTweets ? out.heldCapped / out.profileTweets : null,
    medianCompleteness: median(ratios),
    refreshed: ages.length,
    medianAgeHours: median(ages),
    oldestAgeHours: ages.length ? Math.max(...ages) : null,
  }
}

export interface CellSummary extends MemberStats {
  cell: number
  /** Priority order: ranked first, then unranked by followers. */
  rows: BackfillRow[]
}

export function byPriority(a: BackfillRow, b: BackfillRow) {
  return (
    (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
    (b.followers ?? 0) - (a.followers ?? 0) ||
    a.id.localeCompare(b.id)
  )
}

/** Cells with at least one of `rows`, and everyone the map has no cell for. */
export function buildMap(
  rows: BackfillRow[],
  placements: Placements,
  asOf: number,
): { cells: Map<number, CellSummary>; unplaced: BackfillRow[] } {
  const groups = new Map<number, BackfillRow[]>()
  const unplaced: BackfillRow[] = []
  for (const row of [...rows].sort(byPriority)) {
    const cell = placements[row.id]
    if (cell === undefined) unplaced.push(row)
    else if (groups.has(cell)) groups.get(cell)!.push(row)
    else groups.set(cell, [row])
  }
  const cells = new Map<number, CellSummary>()
  groups.forEach((members, cell) =>
    cells.set(cell, {
      cell,
      rows: members,
      ...summarizeMembers(members, asOf),
    }),
  )
  return { cells, unplaced }
}

// ---------------------------------------------------------------- colours

export type ColorMode = 'completeness' | 'freshness'
/** Completeness: pooled or median member. Freshness: stalest or median. */
export type Statistic = 'pooled' | 'stalest' | 'median'

export interface Band {
  id: string
  label: string
  light: string
  dark: string
}

// One-hue ordered ramps, checked with the dataviz palette validator
// (--ordinal) on the light (#fcfcfb) and dark (#1a1a19) map surfaces. The end
// nearest the surface still has 2:1 contrast, so 0% never looks like a cell
// without members. More complete, or staler, is further from the surface.
export const COMPLETENESS_BANDS: Band[] = [
  { id: 'c0', label: 'Under 25%', light: '#86b6ef', dark: '#184f95' },
  { id: 'c25', label: '25–49%', light: '#5598e7', dark: '#256abf' },
  { id: 'c50', label: '50–74%', light: '#2a78d6', dark: '#3987e5' },
  { id: 'c75', label: '75–89%', light: '#1c5cab', dark: '#6da7ec' },
  { id: 'c90', label: '90–100%', light: '#0d366b', dark: '#b7d3f6' },
]
const COMPLETENESS_FLOORS = [0, 0.25, 0.5, 0.75, 0.9]

// 97% of refreshed members were checked by the last nightly, so even steps
// would paint one colour. The first band is 36 hours, not 24: a nightly can
// finish around 09:00 UTC, which would flag most members every morning.
export const FRESHNESS_BANDS: Band[] = [
  { id: 'f0', label: 'Up to 36 hours', light: '#e9a57f', dark: '#8a3d16' },
  { id: 'f36', label: '36 hours–7 days', light: '#d9713c', dark: '#c25a26' },
  { id: 'f7d', label: '7–30 days', light: '#a94a18', dark: '#ea8d5c' },
  { id: 'f30d', label: 'Over 30 days', light: '#5f260a', dark: '#f8cdb2' },
]
const FRESHNESS_LIMITS = [36, 7 * 24, 30 * 24]

/** A category, not the end of the ramp. The map also marks it with a dot. */
export const NEVER_BAND: Band = {
  id: 'never',
  label: 'Never refreshed',
  light: '#6250d6',
  dark: '#9085e9',
}
/** Has members, but this measure is unknown for all of them. */
export const UNKNOWN_BAND: Band = {
  id: 'unknown',
  label: 'Members, but no measure',
  light: '#d4d4d0',
  dark: '#4a4a46',
}

export function completenessBand(ratio: number | null): Band {
  if (ratio === null) return UNKNOWN_BAND
  let index = 0
  COMPLETENESS_FLOORS.forEach((floor, i) => {
    if (ratio >= floor) index = i
  })
  return COMPLETENESS_BANDS[index]
}

export function freshnessBand(ageHours: number | null): Band {
  if (ageHours === null) return UNKNOWN_BAND
  const index = FRESHNESS_LIMITS.findIndex((limit) => ageHours <= limit)
  return FRESHNESS_BANDS[index < 0 ? FRESHNESS_LIMITS.length : index]
}

export function cellBand(
  stats: MemberStats,
  mode: ColorMode,
  statistic: Statistic,
): Band {
  if (mode === 'completeness')
    return completenessBand(
      statistic === 'median' ? stats.medianCompleteness : stats.completeness,
    )
  // One never-refreshed member makes the stalest view "never". The median is
  // over refreshed members, so it is "never" only when nobody was refreshed.
  if (stats.never && (statistic === 'stalest' || !stats.refreshed))
    return NEVER_BAND
  return freshnessBand(
    statistic === 'median' ? stats.medianAgeHours : stats.oldestAgeHours,
  )
}

export function memberBand(
  row: BackfillRow,
  mode: ColorMode,
  asOf: number,
): Band {
  if (mode === 'completeness') return completenessBand(cappedRatio(row))
  const refresh = refreshOf(row, asOf)
  if (refresh.state === 'never') return NEVER_BAND
  return freshnessBand(refresh.state === 'off' ? null : refresh.ageHours)
}

export function formatAge(hours: number | null): string {
  if (hours === null) return '—'
  if (hours < 1) return 'under 1 hour'
  if (hours < 48) return `${Math.round(hours)} hours`
  return `${Math.round(hours / 24)} days`
}

/** Nearest occupied cell in a direction (screen axes), for arrow keys. */
export function nextCell(
  grid: HexGrid,
  occupied: Iterable<number>,
  from: number,
  direction: 'left' | 'right' | 'up' | 'down',
): number {
  const origin = grid.cells[from]
  const [ux, uy] = { left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1] }[
    direction
  ]
  let best = from
  let score = Infinity
  for (const id of Array.from(occupied)) {
    if (id === from) continue
    const dx = grid.cells[id].x - origin.x
    const dy = grid.cells[id].y - origin.y
    const along = dx * ux + dy * uy
    const across = Math.abs(dx * uy - dy * ux)
    // Stay inside a 45-degree cone so each arrow moves where it points.
    if (along <= 0 || across > along + 1e-9) continue
    const value = along + 2 * across
    if (value < score) {
      best = id
      score = value
    }
  }
  return best
}
