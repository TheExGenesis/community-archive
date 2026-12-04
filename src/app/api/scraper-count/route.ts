import { NextRequest, NextResponse } from 'next/server'
import { createServerServiceRoleClient } from '@/utils/supabase'
import { fetchScraperCount, roundScraperCountRange } from '@/lib/scraperCount'
import {
  MAX_AGGREGATE_RANGE_MS,
  validateDateRange,
} from '@/lib/apiInputValidation'

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const startDateRaw = searchParams.get('startDate')
    const endDateRaw = searchParams.get('endDate')

    if (!startDateRaw || !endDateRaw) {
      return NextResponse.json(
        { error: 'Missing required parameters: startDate, endDate' },
        { status: 400 },
      )
    }

    const range = validateDateRange(
      startDateRaw,
      endDateRaw,
      MAX_AGGREGATE_RANGE_MS,
    )

    if (!range.ok && range.error === 'invalid') {
      return NextResponse.json(
        { error: 'Invalid date format. Use ISO 8601 timestamps.' },
        { status: 400 },
      )
    }

    if (!range.ok && range.error === 'order') {
      return NextResponse.json(
        { error: 'startDate must be before endDate' },
        { status: 400 },
      )
    }

    if (!range.ok) {
      return NextResponse.json(
        { error: 'Date range too large. Maximum 365 days.' },
        { status: 400 },
      )
    }

    // ClickHouse scraper attribution through the analytics gateway. The
    // PostgreSQL RPC below is a temporary fallback for the rollout only
    // (control panel ops/clickhouse-tweet-attribution, steps 8 and 10): it is
    // removed once this route has served from the gateway for 7 days, before
    // private.tweet_user is dropped.
    // Same 5-minute bounds for the gateway and the fallback, so both answer
    // the same question.
    const window = roundScraperCountRange(range)
    let count: number
    try {
      count = await fetchScraperCount(window)
    } catch (gatewayError) {
      console.warn(
        'scraper_count_fallback: gateway scraper count failed, using PostgreSQL',
        gatewayError instanceof Error ? gatewayError.message : gatewayError,
      )
      const fallback = await countFromPostgres(window)
      if (fallback === null) {
        return NextResponse.json(
          { error: 'Failed to fetch scraper count' },
          { status: 500 },
        )
      }
      count = fallback
    }

    const headers = {
      'Content-Type': 'application/json',
      'Cache-Control': 's-maxage=300, stale-while-revalidate=3600',
    }

    return NextResponse.json({ count }, { headers })
  } catch (error) {
    console.error('Error in scraper-count API:', error)
    return NextResponse.json(
      { error: 'Failed to fetch scraper count' },
      { status: 500 },
    )
  }
}

/** Temporary rollout fallback; see the comment in GET. */
async function countFromPostgres(range: {
  start: Date
  end: Date
}): Promise<number | null> {
  // The real service-role client is needed for this SECURITY DEFINER RPC over
  // `private.tweet_user`; `createServerAdminClient` would forward the user JWT.
  const supabase = createServerServiceRoleClient()
  const { data, error } = await supabase.rpc('get_unique_scraper_count', {
    start_date: range.start.toISOString(),
    end_date: range.end.toISOString(),
  })
  if (error) {
    console.error('Error calling get_unique_scraper_count RPC:', error)
    return null
  }
  return data || 0
}
