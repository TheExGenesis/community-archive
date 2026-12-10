import { NextResponse } from 'next/server'
import { createServerServiceRoleClient } from '@/utils/supabase'
import {
  assembleReportData,
  type StoredRun,
} from '@/lib/forecastTrackRecord/data'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

// Unlisted: open to anyone with the link, kept out of search engines.
// Cache a populated run briefly at the edge so shared-link traffic does not
// hit Postgres on every view, while opt-out removals and new uploads still
// propagate within minutes.
const CACHED_HEADERS = {
  'Cache-Control':
    'public, max-age=60, s-maxage=300, stale-while-revalidate=300',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
}

const UNCACHED_HEADERS = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
}

/**
 * Unlisted report data, or null when no run is stored. Opted-out members were
 * never stored, or have been deleted by the opt-out trigger.
 *
 * The page fetches this instead of receiving it as props: the run is several
 * megabytes, and props would be sent twice (as HTML and as the RSC payload).
 */
export async function GET() {
  const { data, error } = await createServerServiceRoleClient().rpc(
    'get_forecast_track_record',
  )
  if (error) {
    console.error('[forecast track record] load failed:', error)
    return NextResponse.json(
      { error: 'The forecast track record could not be loaded.' },
      { status: 503, headers: UNCACHED_HEADERS },
    )
  }
  if (!data) {
    return NextResponse.json(null, { headers: UNCACHED_HEADERS })
  }
  return NextResponse.json(assembleReportData(data as unknown as StoredRun), {
    headers: CACHED_HEADERS,
  })
}
