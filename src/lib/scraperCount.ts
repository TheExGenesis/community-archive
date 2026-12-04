import {
  fetchAnalyticsGatewayJson,
  type AnalyticsGatewayFetcher,
} from '@/lib/clickhouseGateway'
import { roundScraperCountRange } from '@/lib/scraperCountRange'

export { roundScraperCountRange }

type ScraperCountResponse = { data?: { count?: unknown } }

/**
 * Distinct browser-extension users who captured a tweet in [start, end), from
 * the ClickHouse scraper attribution table through the analytics gateway
 * (`/analytics/scraper-count`). The gateway only ever returns this number;
 * scraper ids never leave ClickHouse.
 */
export async function fetchScraperCount(
  range: { start: Date; end: Date },
  fetcher: AnalyticsGatewayFetcher = fetchAnalyticsGatewayJson,
): Promise<number> {
  const rounded = roundScraperCountRange(range)
  const response = await fetcher<ScraperCountResponse>(
    ['scraper-count'],
    new URLSearchParams({
      start: rounded.start.toISOString(),
      end: rounded.end.toISOString(),
    }),
    { timeoutMs: 10_000 },
  )
  const count = Number(response?.data?.count)
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error('ClickHouse analytics returned an invalid scraper count')
  }
  return count
}
