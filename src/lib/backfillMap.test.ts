import { buildBackfillView, type SnapshotAccount } from './backfillProgress'
import { account, snapshot } from './backfillProgress.fixtures'
import {
  COMPLETENESS_BANDS,
  FRESHNESS_BANDS,
  NEVER_BAND,
  UNKNOWN_BAND,
  buildMap,
  cellBand,
  completenessBand,
  freshnessBand,
  memberBand,
  nextCell,
  packCells,
  placeRows,
  summarizeMembers,
} from './backfillMap'

const asOf = Date.parse('2026-11-27T15:40:00Z')
const hoursAgo = (hours: number) =>
  new Date(asOf - hours * 3_600_000).toISOString()
const refreshed = (hours: number): Partial<SnapshotAccount> => ({
  nightly: { last_refresh_at: hoursAgo(hours), waiting_full_timeline: false },
})
const rowsFor = (
  accounts: SnapshotAccount[],
  counts: Record<string, number> | null = {},
) =>
  buildBackfillView(
    snapshot(accounts),
    counts && { generatedAt: '2026-11-27T15:30:00Z', counts },
  ).rows

describe('cell totals', () => {
  test('caps each member, so an over-complete one cannot hide a gap', () => {
    const rows = rowsFor(
      [
        account('1', { profile_tweets: 1000 }),
        account('2', { profile_tweets: 1000 }),
      ],
      { '1': 5000, '2': 100 },
    )
    const stats = summarizeMembers(rows, asOf)
    expect(stats.completeness).toBeCloseTo(1100 / 2000)
    expect(stats.medianCompleteness).toBeCloseTo((1 + 0.1) / 2)
  })

  test('the median is not dominated by one huge account', () => {
    const rows = rowsFor(
      [
        account('1', { profile_tweets: 1_000_000 }),
        account('2', { profile_tweets: 10 }),
        account('3', { profile_tweets: 10 }),
      ],
      { '1': 1_000_000, '2': 1, '3': 2 },
    )
    const stats = summarizeMembers(rows, asOf)
    expect(stats.completeness).toBeGreaterThan(0.99)
    expect(stats.medianCompleteness).toBeCloseTo(0.2)
  })

  test('leaves out and counts members without a profile count', () => {
    const rows = rowsFor(
      [
        account('1', { profile_tweets: 100 }),
        account('2', { profile_tweets: null }),
        account('3', { profile_tweets: 0 }),
      ],
      { '1': 25, '2': 900, '3': 900 },
    )
    expect(summarizeMembers(rows, asOf)).toMatchObject({
      members: 3,
      measured: 1,
      unmeasured: 2,
      completeness: 0.25,
    })
  })

  test('unknown held counts are unknown, not 0%', () => {
    const stats = summarizeMembers(rowsFor([account('1')], null), asOf)
    expect(stats).toMatchObject({ completeness: null, unmeasured: 1 })
    expect(cellBand(stats, 'completeness', 'pooled')).toBe(UNKNOWN_BAND)
    const zero = summarizeMembers(rowsFor([account('1')], {}), asOf)
    expect(zero.completeness).toBe(0)
    expect(cellBand(zero, 'completeness', 'pooled')).toBe(COMPLETENESS_BANDS[0])
  })

  test('counts never-refreshed and waiting members apart from ages', () => {
    const rows = rowsFor([
      account('1', refreshed(10)),
      account('2', refreshed(20)),
      account('3', refreshed(24 * 40)),
      account('4', {
        nightly: { last_refresh_at: null, waiting_full_timeline: false },
      }),
      account('5', {
        nightly: { last_refresh_at: null, waiting_full_timeline: true },
      }),
    ])
    const stats = summarizeMembers(rows, asOf)
    expect(stats).toMatchObject({ refreshed: 3, never: 2, waiting: 1 })
    expect(stats.medianAgeHours).toBeCloseTo(20)
    expect(stats.oldestAgeHours).toBeCloseTo(960)
    expect(cellBand(stats, 'freshness', 'stalest')).toBe(NEVER_BAND)
    expect(cellBand(stats, 'freshness', 'median')).toBe(FRESHNESS_BANDS[0])
  })

  test('a stale member shows in the stalest view and not in the median', () => {
    const stats = summarizeMembers(
      rowsFor([
        account('1', refreshed(10)),
        account('2', refreshed(11)),
        account('3', refreshed(24 * 40)),
      ]),
      asOf,
    )
    expect(cellBand(stats, 'freshness', 'stalest')).toBe(FRESHNESS_BANDS[3])
    expect(cellBand(stats, 'freshness', 'median')).toBe(FRESHNESS_BANDS[0])
  })

  test('a member who turned collection off is counted, never stale', () => {
    const [row] = rowsFor([
      account('1', { ...refreshed(24 * 90), collection_disabled: true }),
    ])
    const stats = summarizeMembers([row], asOf)
    expect(stats).toMatchObject({
      refreshed: 0,
      never: 0,
      collectionOff: 1,
      oldestAgeHours: null,
    })
    expect(cellBand(stats, 'freshness', 'stalest')).toBe(UNKNOWN_BAND)
    expect(memberBand(row, 'freshness', asOf)).toBe(UNKNOWN_BAND)
  })
})

test('band edges', () => {
  const c = (n: number) => completenessBand(n).id
  expect([0, 0.2499, 0.25, 0.5, 0.75, 0.8999, 0.9, 1].map(c)).toEqual([
    'c0',
    'c0',
    'c25',
    'c50',
    'c75',
    'c75',
    'c90',
    'c90',
  ])
  const f = (n: number) => freshnessBand(n).id
  expect([0, 36, 36.1, 168, 168.1, 720, 720.1].map(f)).toEqual([
    'f0',
    'f0',
    'f36',
    'f36',
    'f7d',
    'f7d',
    'f30d',
  ])
})

describe('placement', () => {
  test('drops placed accounts that are not in the snapshot', () => {
    const rows = rowsFor([account('1'), account('2')])
    const placed = placeRows(rows, { '1': 7, '99': 7 })
    expect(placed).toEqual({ '1': 7 })
    const { cells } = buildMap(rows, placed, asOf)
    expect(cells.get(7)!.rows.map((r) => r.id)).toEqual(['1'])
  })

  test('every member is in one cell or in the unplaced list', () => {
    const rows = rowsFor([
      account('3'),
      account('1'),
      account('2'),
      account('4', { rank: null, followers: 5 }),
      account('5', { rank: null, followers: 50 }),
    ])
    const { cells, unplaced } = buildMap(rows, { '2': 0, '1': 0 }, asOf)
    expect(cells.get(0)!.rows.map((r) => r.id)).toEqual(['1', '2'])
    // Priority order, then unranked members by followers.
    expect(unplaced.map((r) => r.id)).toEqual(['3', '5', '4'])
    expect(cells.get(0)!.members + unplaced.length).toBe(rows.length)
    expect(cells.has(1)).toBe(false)
  })

  test('groups cells so no lookup reaches the people limit', () => {
    expect(packCells({ '5': 4, '1': 6, '9': 3, '2': 0 }, 10)).toEqual([
      [1, 5],
      [9],
    ])
    expect(packCells({})).toEqual([])
    expect(() => packCells({ '1': 301 })).toThrow('more members')
    const many = Object.fromEntries(
      Array.from({ length: 41 }, (_, i) => [i, 250]),
    )
    expect(() => packCells(many)).toThrow('Too many')
  })
})

test('arrow keys move in the direction they point and stop at the edge', () => {
  const grid = {
    radius: 1,
    cells: [
      { x: 0, y: 0 },
      { x: 2, y: 0.2 },
      { x: 0.2, y: 2 },
      { x: -2, y: 0 },
    ],
  }
  const occupied = [0, 1, 2]
  expect(nextCell(grid, occupied, 0, 'right')).toBe(1)
  expect(nextCell(grid, occupied, 0, 'up')).toBe(2)
  // Cell 3 has no members, so there is nothing to the left.
  expect(nextCell(grid, occupied, 0, 'left')).toBe(0)
})
