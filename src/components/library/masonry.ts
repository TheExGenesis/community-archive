import {
  filtersToQuery,
  type LibraryFilters,
  type LibraryKind,
  type LibraryWork,
} from '@/lib/library'

export type LibraryView = 'masonry' | 'list'
export const DEFAULT_LIBRARY_VIEW: LibraryView = 'masonry'

export function viewFromParams(params: URLSearchParams): LibraryView {
  return params.get('view') === 'list' ? 'list' : DEFAULT_LIBRARY_VIEW
}

export function libraryQueryString(
  filters: LibraryFilters,
  view: LibraryView,
): string {
  const base = filtersToQuery(filters)
  if (view === DEFAULT_LIBRARY_VIEW) return base
  return base ? `${base}&view=${view}` : `?view=${view}`
}

export const PORTRAIT_KINDS = new Set<LibraryKind>(['book', 'film'])
export const SQUARE_KINDS = new Set<LibraryKind>(['music', 'podcast'])

/** Responsive column count for the CA Library masonry wall. */
export function masonryColumnCount(width: number): number {
  if (width >= 1020) return 5
  if (width >= 740) return 4
  if (width >= 480) return 3
  return 2
}

/** Cover height / width ratio for image cards. */
export function cardAspectRatio(kind: LibraryKind): number {
  if (PORTRAIT_KINDS.has(kind)) return 1.5
  if (SQUARE_KINDS.has(kind)) return 1
  if (kind === 'code') return 0.5
  return 9 / 16
}

/**
 * Deterministic height estimate (in px) for shortest-column placement.
 * Keeping this pure from metadata lets "Show more" append strictly below
 * existing cards without reshuffling earlier columns.
 */
export function estimateCardHeight(work: LibraryWork, colWidth = 235): number {
  const charsPerLine = Math.max(14, Math.floor((colWidth - 20) / 7.5))
  const titleLines = Math.min(3, Math.max(1, Math.ceil(work.t.length / charsPerLine)))

  if (work.im) {
    const coverHeight = colWidth * cardAspectRatio(work.k)
    const bodyHeight = 56 + titleLines * 18
    return Math.round(coverHeight + bodyHeight)
  }

  const serifChars = Math.max(12, Math.floor((colWidth - 24) / 8.5))
  const serifLines = Math.min(4, Math.max(1, Math.ceil(work.t.length / serifChars)))
  const descLines = work.d
    ? Math.min(3, Math.max(1, Math.ceil(work.d.length / Math.max(18, Math.floor((colWidth - 24) / 6.5)))))
    : 0
  return Math.round(72 + serifLines * 21 + descLines * 17)
}

/**
 * Assign works into `columnCount` columns greedily by shortest estimated
 * column (breaking ties left-to-right). Top-ranked works sit across the top
 * row in reading order, and extending the list only appends to column bottoms.
 */
export function distributeMasonryColumns<T extends LibraryWork>(
  works: readonly T[],
  columnCount: number,
  colWidth = 235,
  gap = 12,
): T[][] {
  const count = Math.max(1, Math.floor(columnCount))
  const columns: T[][] = Array.from({ length: count }, () => [])
  const heights = new Array<number>(count).fill(0)

  for (const work of works) {
    let best = 0
    for (let i = 1; i < count; i += 1) {
      if (heights[i] < heights[best]) best = i
    }
    columns[best].push(work)
    heights[best] += estimateCardHeight(work, colWidth) + gap
  }

  return columns
}
