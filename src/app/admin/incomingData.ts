// Tweets received per UTC day and ingest source, for the admin overview.
// Pure: the gateway read lives in overviewData.ts.

export type IngestSourceRow = {
  day: string
  source: string
  tweets: number
  latest_observed_at: string | null
}

export const INCOMING_COLUMNS = [
  { id: 'autorefresh', label: 'Auto refresh' },
  { id: 'extension', label: 'Extension' },
  { id: 'archive', label: 'Archive uploads' },
  { id: 'removed', label: 'Removed' },
] as const

export type IncomingColumn = (typeof INCOMING_COLUMNS)[number]['id']

const SOURCE_COLUMN: Record<string, IncomingColumn> = {
  autorefresh: 'autorefresh',
  firehose_browser_extension: 'extension',
  archive_upload: 'archive',
}

/** Tombstone and deletion sources are removals, whichever pipeline wrote them. */
const columnFor = (source: string): IncomingColumn | null =>
  source.endsWith('_policy_tombstone') || source === 'member_tweet_deletion'
    ? 'removed'
    : (SOURCE_COLUMN[source] ?? null)

export type IncomingDay = { day: string } & Record<IncomingColumn, number>

/**
 * One row per UTC day, newest first, with zero for a source that sent nothing
 * that day, plus when each source last delivered. Unknown sources are ignored.
 */
export function summarizeIncoming(
  rows: IngestSourceRow[],
  days: number,
  now = new Date(),
) {
  const byDay = new Map<string, IncomingDay>()
  for (let back = 0; back < days; back += 1) {
    const day = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() - back,
      ),
    )
      .toISOString()
      .slice(0, 10)
    byDay.set(day, {
      day,
      autorefresh: 0,
      extension: 0,
      archive: 0,
      removed: 0,
    })
  }
  const latest: Record<IncomingColumn, string | null> = {
    autorefresh: null,
    extension: null,
    archive: null,
    removed: null,
  }
  for (const row of rows) {
    const column = columnFor(row.source)
    if (!column || !Number.isSafeInteger(row.tweets) || row.tweets < 0) continue
    const day = byDay.get(row.day)
    if (day) day[column] += row.tweets
    const seen = row.latest_observed_at
    if (seen && (!latest[column] || seen > latest[column]!))
      latest[column] = seen
  }
  return { days: Array.from(byDay.values()), latest }
}
