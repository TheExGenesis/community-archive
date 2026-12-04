import {
  addPlacement,
  backfillMapGrid,
  fetchPlacements,
} from './backfillPlacements'
import type { MapLookup } from './hexMap/gateway'
import snapshot from './hexMap/snapshot.json'
import { MAP_VERSION } from './hexMap/version'

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('next/cache', () => ({ unstable_cache: (load: unknown) => load }))
jest.mock('./hexMap/gateway', () => ({ mapGateway: jest.fn() }))

/** A gateway with `sizes[cell]` members per cell and the real 300 cap. */
function gateway(sizes: Record<number, number>) {
  return jest.fn(async (cells: string): Promise<MapLookup> => {
    const wanted = cells.split(',').map(Number)
    return {
      version: MAP_VERSION,
      counts: sizes,
      people: wanted
        .flatMap((cell) =>
          Array.from({ length: sizes[cell] ?? 0 }, (_, i) => ({
            account_id: `${cell + 1}${String(i).padStart(4, '0')}`,
            username: 'renamed',
            cell,
          })),
        )
        .slice(0, 300),
    }
  })
}

test('places everyone in a few bounded lookups, by account ID', async () => {
  const sizes = Object.fromEntries(
    Array.from({ length: 60 }, (_, cell) => [cell, 25]),
  )
  const lookup = gateway(sizes)
  const placements = await fetchPlacements(lookup)
  expect(Object.keys(placements)).toHaveLength(1500)
  expect(placements['10000']).toBe(0)
  // One for the counts and 1500 / 250 batches: never one per cell or member.
  expect(lookup).toHaveBeenCalledTimes(7)
})

test('rejects a truncated batch instead of showing a partial map', async () => {
  const full = gateway({ 0: 10, 1: 10 })
  await expect(
    fetchPlacements(async (cells) => {
      const result = await full(cells)
      return { ...result, people: result.people.slice(0, 5) }
    }),
  ).rejects.toThrow('incomplete')
})

test('rejects another map version and malformed counts', async () => {
  const full = gateway({ 0: 1 })
  await expect(
    fetchPlacements(async (c) => ({ ...(await full(c)), version: 'other' })),
  ).rejects.toThrow('invalid')
  await expect(
    fetchPlacements(async (c) => ({ ...(await full(c)), counts: { 1730: 1 } })),
  ).rejects.toThrow('invalid')
})

test('an account has one cell, and IDs and cells are checked', () => {
  const placements = { '1': 4 }
  expect(() => addPlacement(placements, '1', 4)).not.toThrow()
  expect(() => addPlacement(placements, '1', 5)).toThrow('more than one')
  expect(() => addPlacement(placements, 'x', 1)).toThrow('invalid')
  expect(() => addPlacement(placements, '2', 1730)).toThrow('invalid')
  expect(() => addPlacement(placements, '2', -1)).toThrow('invalid')
})

test('the grid keeps the homepage layout and nothing else', () => {
  const grid = backfillMapGrid()
  expect(grid.radius).toBe(snapshot.radius)
  expect(grid.cells).toHaveLength(1730)
  grid.cells.forEach((cell, i) => {
    const { x, y, region } = snapshot.cells[i]
    expect(cell).toEqual({ x, y, region })
  })
})
