import 'server-only'
import { readFile } from 'fs/promises'
import { unstable_cache } from 'next/cache'
import {
  LOOKUP_PEOPLE_LIMIT,
  packCells,
  type BackfillMapGrid,
  type Placements,
} from './backfillMap'
import { mapGateway, type MapLookup } from './hexMap/gateway'
import snapshot from './hexMap/snapshot.json'
import { MAP_VERSION } from './hexMap/version'

const CONCURRENCY = 4

function checkLookup(result: MapLookup) {
  if (
    result.version !== MAP_VERSION ||
    !Array.isArray(result.people) ||
    typeof result.counts !== 'object' ||
    result.counts === null ||
    !Object.entries(result.counts).every(
      ([cell, n]) =>
        /^\d+$/.test(cell) &&
        Number(cell) < snapshot.cells.length &&
        Number.isSafeInteger(n) &&
        n >= 0,
    )
  )
    throw new Error('Map placements response is invalid')
}

export function addPlacement(
  placements: Placements,
  accountId: unknown,
  cell: unknown,
) {
  if (
    typeof accountId !== 'string' ||
    !/^\d{1,20}$/.test(accountId) ||
    !Number.isInteger(cell) ||
    (cell as number) < 0 ||
    (cell as number) >= snapshot.cells.length
  )
    throw new Error('Map placement is invalid')
  if (accountId in placements && placements[accountId] !== cell)
    throw new Error('An account has more than one map cell')
  placements[accountId] = cell as number
}

/**
 * Every current member's cell from the existing hex-lookup route. Each response
 * carries all cell counts, so one request sizes the rest: cells are grouped
 * under the 300-person cap and no request is per member or per cell (7 or so
 * in all). It joins on account ID; names would miss renamed accounts.
 */
export async function fetchPlacements(
  lookup: (cells: string) => Promise<MapLookup> = (cells) =>
    mapGateway<MapLookup>('hex-lookup', { cells }),
): Promise<Placements> {
  const first = await lookup('0')
  checkLookup(first)
  const batches = packCells(first.counts)
  const placements: Placements = {}
  for (let i = 0; i < batches.length; i += CONCURRENCY) {
    const group = batches.slice(i, i + CONCURRENCY)
    const results = await Promise.all(
      group.map((cells) => lookup(cells.join(','))),
    )
    results.forEach((result, j) => {
      checkLookup(result)
      // The route truncates silently at the cap; a partial map must not pass.
      const expected = group[j].reduce((n, c) => n + (result.counts[c] ?? 0), 0)
      if (result.people.length !== expected || expected > LOOKUP_PEOPLE_LIMIT)
        throw new Error('Map placements are incomplete')
      for (const person of result.people)
        addPlacement(placements, person.account_id, person.cell)
    })
  }
  return placements
}

// Account IDs and cells only, kept on the server. The page joins them with the
// consent-filtered snapshot on every request, so the window is about new
// members appearing on the map, not about opt-outs.
const cachedPlacements = unstable_cache(
  () => fetchPlacements(),
  [
    'admin-backfill-placements-v1',
    MAP_VERSION,
    process.env.VERCEL_ENV ?? 'local',
  ],
  { revalidate: 15 * 60 },
)

/** Call only after the admin check. Null keeps the table when the map fails. */
export async function loadPlacements(
  localPreview: boolean,
): Promise<Placements | null> {
  const localFile = process.env.BACKFILL_PROGRESS_LOCAL_PLACEMENTS_FILE
  try {
    if (!localPreview || !localFile) return await cachedPlacements()
    const file = JSON.parse(await readFile(localFile, 'utf8')) as {
      placements: [string, number][]
    }
    const placements: Placements = {}
    for (const [id, cell] of file.placements) addPlacement(placements, id, cell)
    return placements
  } catch (error) {
    console.error('[admin backfill] map placements unavailable:', error)
    return null
  }
}

/** The homepage map's layout, without its per-cell words and counts. */
export function backfillMapGrid(): BackfillMapGrid {
  return {
    radius: snapshot.radius,
    cells: snapshot.cells.map(({ x, y, region }) => ({ x, y, region })),
    regions: snapshot.regions.map(({ id, name, short, x, y }) => ({
      id,
      name,
      short,
      x,
      y,
    })),
  }
}
