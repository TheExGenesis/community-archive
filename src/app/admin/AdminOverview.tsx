import Link from 'next/link'
import { Suspense, type ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { loadPendingCommunityProjects } from '@/lib/communityProjectDatabase'
import { loadBackfillProgress } from '@/lib/backfillProgressData'
import { loadRunDashboard } from '@/lib/bulletin/data'
import { getStats } from '@/lib/stats'
import { loadActivityPage } from './activityFeedData'
import { ACTIVITY_LABELS } from './activityTypes'
import { adminTabHref } from './adminTabs'
import { loadAskUsage } from './askUsageData'
import { formatCount, formatPercent, formatUtc } from './backfill/format'
import { INCOMING_COLUMNS } from './incomingData'
import { loadDigestOverview, loadIncomingData } from './overviewData'

type Tone = 'ok' | 'warn' | 'neutral'

const DOT: Record<Tone, string> = {
  ok: 'bg-emerald-500',
  warn: 'bg-amber-500',
  neutral: 'bg-muted-foreground/40',
}

const usd = (value: number) => `$${value.toFixed(2)}`

const hoursSince = (value: string | null | undefined) =>
  value ? (Date.now() - Date.parse(value)) / 3_600_000 : null

function Tile({
  title,
  href,
  tone = 'neutral',
  value,
  children,
}: {
  title: string
  href: string
  tone?: Tone
  value: ReactNode
  children?: ReactNode
}) {
  return (
    <Link
      href={href}
      className="flex h-full min-h-[7.5rem] flex-col rounded-lg border bg-background p-4 transition-colors hover:border-brand"
    >
      <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <span
          aria-hidden="true"
          className={`h-2 w-2 rounded-full ${DOT[tone]}`}
        />
        {title}
        {tone === 'warn' ? (
          <span className="sr-only">(needs a look)</span>
        ) : null}
      </span>
      <span className="mt-2 text-2xl font-semibold tabular-nums">{value}</span>
      {children ? (
        <span className="mt-1 text-sm text-muted-foreground">{children}</span>
      ) : null}
    </Link>
  )
}

/** One tile's data failing must not blank the others. */
async function guarded(
  title: string,
  href: string,
  render: () => Promise<ReactNode>,
) {
  try {
    return await render()
  } catch (error) {
    console.error(`[admin overview] ${title} unavailable:`, error)
    return (
      <Tile title={title} href={href} tone="warn" value="—">
        Could not be loaded.
      </Tile>
    )
  }
}

const SubmissionsTile = () =>
  guarded('App submissions', adminTabHref('submissions'), async () => {
    const pending = (await loadPendingCommunityProjects()).length
    return (
      <Tile
        title="App submissions"
        href={adminTabHref('submissions')}
        tone={pending ? 'warn' : 'ok'}
        value={pending >= 50 ? '50+' : pending}
      >
        {pending ? 'awaiting review' : 'Nothing to review'}
      </Tile>
    )
  })

const DigestTile = () =>
  guarded('Digest', '/admin/digest', async () => {
    const { latest, subscribers } = await loadDigestOverview()
    const published = latest?.status === 'published'
    return (
      <Tile
        title="Digest"
        href="/admin/digest"
        tone={!latest ? 'neutral' : published ? 'ok' : 'warn'}
        value={
          latest
            ? `${latest.digest_date} · ${latest.status.replace('_', ' ')}`
            : 'No editions'
        }
      >
        {formatCount(subscribers)} email subscribers
      </Tile>
    )
  })

const BulletinTile = () =>
  guarded('Bulletin', '/admin/bulletin', async () => {
    const { last_success_at, queue } = await loadRunDashboard()
    const age = hoursSince(last_success_at)
    // Same 36 h staleness rule as the run dashboard.
    const stale = age === null || age > 36
    return (
      <Tile
        title="Bulletin"
        href="/admin/bulletin"
        tone={stale || queue.exhausted ? 'warn' : 'ok'}
        value={age === null ? 'No clean run' : `${Math.round(age)} h ago`}
      >
        {age === null ? '' : 'since last clean run · '}
        {formatCount(queue.pending + queue.retrying)} queued
        {queue.exhausted
          ? ` · ${formatCount(queue.exhausted)} out of retries`
          : ''}
      </Tile>
    )
  })

const AskTile = () =>
  guarded('Ask the archive', adminTabHref('ask'), async () => {
    const { today, month, enabled, launched, globalDailyUsd } =
      await loadAskUsage()
    const nearCap = today.costUsd >= globalDailyUsd * 0.8
    return (
      <Tile
        title="Ask the archive"
        href={adminTabHref('ask')}
        tone={nearCap || (launched && !enabled) ? 'warn' : 'ok'}
        value={`${usd(today.costUsd)} of ${usd(globalDailyUsd)}`}
      >
        today · {formatCount(today.questions)} questions
        {today.failed ? `, ${formatCount(today.failed)} failed` : ''} ·{' '}
        {usd(month.costUsd)} this month
        {!launched ? ' · admins only' : enabled ? '' : ' · paused'}
      </Tile>
    )
  })

const BackfillTile = () =>
  guarded('Backfill', '/admin/backfill', async () => {
    const { summary } = await loadBackfillProgress()
    const age = hoursSince(summary.generatedAt)
    return (
      <Tile
        title="Backfill"
        href="/admin/backfill"
        tone={age !== null && age > 36 ? 'warn' : 'ok'}
        value={formatPercent(summary.completeness)}
      >
        of profile tweets held · {formatCount(summary.under50)} members under
        50% · snapshot {formatUtc(summary.generatedAt) ?? 'unknown'} UTC
      </Tile>
    )
  })

const ArchiveTile = () =>
  guarded('Archive', adminTabHref('accounts'), async () => {
    const { userCount, tweetCount } = await getStats()
    return (
      <Tile
        title="Archive"
        href={adminTabHref('accounts')}
        value={`${formatCount(userCount)} members`}
      >
        {formatCount(tweetCount)} tweets
      </Tile>
    )
  })

async function RecentActivity() {
  let events
  try {
    events = (await loadActivityPage()).events.slice(0, 8)
  } catch {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        Activity could not be loaded.
      </p>
    )
  }
  if (!events.length)
    return <p className="text-sm text-muted-foreground">No activity yet.</p>
  return (
    <ul className="divide-y text-sm">
      {events.map((event) => (
        <li
          key={event.id}
          className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2"
        >
          <span className="w-28 shrink-0 tabular-nums text-muted-foreground">
            {formatUtc(event.occurred_at) ?? '—'}
          </span>
          <span className="w-32 shrink-0 font-medium">
            {ACTIVITY_LABELS[event.kind]}
          </span>
          <span className="min-w-0 flex-1 truncate">
            {event.username ? `@${event.username}` : (event.account_id ?? '—')}
          </span>
          <span
            className={
              event.error ? 'text-destructive' : 'text-muted-foreground'
            }
          >
            {event.status}
          </span>
        </li>
      ))}
    </ul>
  )
}

async function IncomingData() {
  let incoming
  try {
    incoming = await loadIncomingData()
  } catch (error) {
    console.error('[admin overview] Incoming data unavailable:', error)
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        Incoming data could not be loaded.
      </p>
    )
  }
  const { days, latest } = incoming
  const refreshAge = hoursSince(latest.autorefresh)
  // The nightly run starts at 03:00 UTC, so a day and a half of silence
  // means a run was missed.
  const refreshStale = refreshAge === null || refreshAge > 36
  return (
    <>
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span
          aria-hidden="true"
          className={`h-2 w-2 rounded-full ${DOT[refreshStale ? 'warn' : 'ok']}`}
        />
        {refreshAge === null
          ? 'No auto refresh data in this window.'
          : `Auto refresh last delivered ${formatUtc(latest.autorefresh)} UTC (${Math.round(refreshAge)} h ago).`}
        <span className="text-muted-foreground">
          Extension: {formatUtc(latest.extension) ?? 'none'} · Archive uploads:{' '}
          {formatUtc(latest.archive) ?? 'none'}
        </span>
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm tabular-nums">
          <caption className="sr-only">
            Tweets received per UTC day, by source
          </caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-2 py-1.5">
                Day (UTC)
              </th>
              {INCOMING_COLUMNS.map((column) => (
                <th
                  key={column.id}
                  scope="col"
                  className="px-2 py-1.5 text-right"
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day, index) => (
              <tr key={day.day} className="border-t">
                <th scope="row" className="px-2 py-1.5 font-normal">
                  {day.day}
                  {index === 0 ? (
                    <span className="text-muted-foreground"> · so far</span>
                  ) : null}
                </th>
                {INCOMING_COLUMNS.map((column) => (
                  <td
                    key={column.id}
                    className={`px-2 py-1.5 text-right ${day[column.id] ? '' : 'text-muted-foreground'}`}
                  >
                    {formatCount(day[column.id])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Distinct tweets each source delivered that day, so a tweet seen again
        counts again. Removed covers opt-out tombstones and member deletions.
      </p>
    </>
  )
}

const TILES = [
  SubmissionsTile,
  DigestTile,
  BulletinTile,
  AskTile,
  BackfillTile,
  ArchiveTile,
]

export function AdminOverview() {
  return (
    <div className="flex flex-col gap-6">
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {TILES.map((TileComponent) => (
          <li key={TileComponent.name}>
            <Suspense fallback={<Skeleton className="h-[7.5rem] w-full" />}>
              <TileComponent />
            </Suspense>
          </li>
        ))}
      </ul>
      <section className="rounded-lg border bg-background p-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Incoming data
        </h2>
        <div className="mt-2">
          <Suspense fallback={<Skeleton className="h-64 w-full" />}>
            <IncomingData />
          </Suspense>
        </div>
      </section>
      <section className="rounded-lg border bg-background p-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Recent activity (UTC)
          </h2>
          <Link
            href={adminTabHref('activity')}
            className="text-sm text-brand hover:underline"
          >
            All activity →
          </Link>
        </div>
        <div className="mt-2">
          <Suspense fallback={<Skeleton className="h-40 w-full" />}>
            <RecentActivity />
          </Suspense>
        </div>
      </section>
    </div>
  )
}
