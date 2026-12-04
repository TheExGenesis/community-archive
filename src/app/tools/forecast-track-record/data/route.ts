import { NextResponse } from 'next/server'
import { isAdminUser } from '@/app/admin/data'
import { getCurrentUser } from '@/lib/portal/auth'
import { createServerServiceRoleClient } from '@/utils/supabase'
import {
  assembleReportData,
  type StoredRun,
} from '@/lib/forecastTrackRecord/data'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
}

/**
 * Admin-only: the report's data, or null when no run is stored. The forecast
 * track record grades named members, which nobody has consented to see
 * published. Opted-out members were never stored, or have been deleted by the
 * opt-out trigger.
 *
 * The page fetches this instead of receiving it as props: the run is several
 * megabytes, and props would be sent twice (as HTML and as the RSC payload).
 */
export async function GET() {
  const user = await getCurrentUser()
  if (!user)
    return NextResponse.json(
      { error: 'Sign in to see this report.' },
      { status: 401, headers: PRIVATE_HEADERS },
    )
  if (!isAdminUser(user))
    return NextResponse.json(
      { error: 'Not found.' },
      { status: 404, headers: PRIVATE_HEADERS },
    )

  const { data, error } = await createServerServiceRoleClient().rpc(
    'get_forecast_track_record',
  )
  if (error) {
    console.error('[forecast track record] load failed:', error)
    return NextResponse.json(
      { error: 'The forecast track record could not be loaded.' },
      { status: 503, headers: PRIVATE_HEADERS },
    )
  }
  return NextResponse.json(
    data ? assembleReportData(data as unknown as StoredRun) : null,
    { headers: PRIVATE_HEADERS },
  )
}
