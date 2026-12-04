// No imports: the stream monitor (a client component) uses this too.

/** Window bounds are widened to this step; matches the gateway's rounding. */
export const SCRAPER_COUNT_ROUND_MS = 5 * 60 * 1000

/**
 * Widens a window to 5-minute boundaries (start down, end up). Callers ask for
 * "the last N days" from the current millisecond; rounding gives every request
 * in the same 5 minutes one URL (so the CDN's `s-maxage` can hit) and one
 * gateway cache key (`/analytics/scraper-count` rounds the same way).
 */
export function roundScraperCountRange(range: { start: Date; end: Date }): {
  start: Date
  end: Date
} {
  const step = SCRAPER_COUNT_ROUND_MS
  return {
    start: new Date(Math.floor(range.start.getTime() / step) * step),
    end: new Date(Math.ceil(range.end.getTime() / step) * step),
  }
}
