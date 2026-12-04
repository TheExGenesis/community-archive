'use client'

import Link from 'next/link'
import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { CARD, MUTED, SERIF } from '@/components/portal/styles'
import {
  count,
  filterClaims,
  safeUrl,
  signed,
  type AuthorProfile,
  type ClaimFilter,
  type ForecastClaim,
  type ForecastReportData,
} from '@/lib/forecastTrackRecord/report'
import { userProfileHref } from '@/lib/navigation'
import { captureProductAction } from '@/lib/productAnalytics'
import Avatar from './Avatar'

const PAGE_SIZE = 50
const INPUT =
  'h-9 rounded-md border border-zinc-300 bg-white px-2.5 text-sm dark:border-[#33333a] dark:bg-[#141416]'
const BADGE: Record<string, string> = {
  yes: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  no: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
  ambiguous:
    'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
}
const NEUTRAL = 'bg-zinc-200 text-zinc-700 dark:bg-[#33333a] dark:text-zinc-300'

function External({
  href,
  children,
}: {
  href: string | null | undefined
  children: React.ReactNode
}) {
  const url = safeUrl(href)
  return url ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="text-brand hover:underline"
      onClick={() =>
        captureProductAction('forecast_track_record', 'source_opened')
      }
    >
      {children}
    </a>
  ) : null
}

function Badge({ kind, children }: { kind: string; children: string }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${BADGE[kind] ?? NEUTRAL}`}
    >
      {children}
    </span>
  )
}

function ForecastCard({
  claim,
  profile,
  onSelect,
}: {
  claim: ForecastClaim
  profile?: AuthorProfile
  onSelect: (author: string) => void
}) {
  return (
    <li className={`${CARD} px-3.5 py-3`}>
      <div
        className={`mb-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[13px] ${MUTED}`}
      >
        <Badge kind={claim.out}>
          {claim.out === 'unjudged' ? 'not judged' : claim.out}
        </Badge>
        <button
          type="button"
          className="flex items-center gap-1.5 text-brand hover:underline"
          onClick={() => onSelect(claim.a)}
        >
          <Avatar author={claim.a} profile={profile} />@{claim.a}
        </button>
        <span>
          posted{' '}
          {claim.tid ? (
            <External
              href={`https://x.com/i/status/${encodeURIComponent(claim.tid)}`}
            >
              {claim.posted ?? 'tweet'}
            </External>
          ) : (
            claim.posted
          )}
        </span>
        <span>
          p {claim.p == null ? '–' : claim.p.toFixed(2)} (
          {claim.psrc || 'implied'})
          {claim.pc == null ? '' : ` → ${claim.pc.toFixed(2)} calibrated`}
          {claim.cw ? ` · “${claim.cw}”` : ''}
        </span>
        <span>
          deadline {claim.dl || 'none'}
          {claim.dli ? ' (inferred)' : ''}
          {claim.due ? ' · passed' : ''}
        </span>
        {claim.dom && claim.dom !== 'other' ? <span>{claim.dom}</span> : null}
        {claim.mp == null ? null : (
          <span>
            market at post {claim.mp.toFixed(2)}{' '}
            <External href={claim.murl}>market</External>
          </span>
        )}
        {claim.scored && claim.brier != null ? (
          <span>scored · Brier {claim.brier.toFixed(3)}</span>
        ) : null}
        {claim.known === 'already_known' ? (
          <span title="The outcome was already public when this was posted, so it is not scored">
            <Badge kind="ambiguous">known at posting</Badge>{' '}
            <External href={claim.kev}>source</External>
          </span>
        ) : null}
      </div>
      <p className="text-[15px] [overflow-wrap:anywhere]">{claim.claim}</p>
      {claim.note || safeUrl(claim.ev) ? (
        <p className={`mt-1 text-[13.5px] [overflow-wrap:anywhere] ${MUTED}`}>
          {claim.note} <External href={claim.ev}>evidence</External>
        </p>
      ) : null}
      <details className="mt-1.5 text-[13.5px]">
        <summary className={`cursor-pointer ${MUTED}`}>
          Tweet and resolution criteria
        </summary>
        <blockquote className="my-1.5 whitespace-pre-wrap border-l-2 border-brand/40 py-1 pl-2.5 [overflow-wrap:anywhere]">
          {claim.text}
        </blockquote>
        <p className="[overflow-wrap:anywhere]">{claim.crit}</p>
      </details>
    </li>
  )
}

function AuthorCard({
  author,
  report,
  onClear,
}: {
  author: string
  report: ForecastReportData
  onClear: () => void
}) {
  const profile = report.profiles?.[author.toLowerCase()]
  const score = report.authors.find((row) => row.author === author)
  const total = report.claims.filter((claim) => claim.a === author).length
  return (
    <div className={`${CARD} mb-3 flex items-start gap-3.5 p-3.5`}>
      <Avatar author={author} profile={profile} large />
      <div className="min-w-0 flex-1">
        <h3 className="text-[17px] font-semibold">{profile?.name || author}</h3>
        <Link
          href={userProfileHref(author)}
          className="text-sm text-brand hover:underline"
        >
          @{author}
        </Link>
        {profile?.bio ? (
          <p className="my-1.5 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
            {profile.bio}
          </p>
        ) : null}
        {profile ? (
          <p className={`flex flex-wrap gap-x-3.5 text-[13px] ${MUTED}`}>
            <span>{count(profile.followers)} followers</span>
            <span>{count(profile.following)} following</span>
            <span>{count(profile.tweets)} tweets</span>
            {profile.loc ? <span>{profile.loc}</span> : null}
            <External href={profile.web}>website</External>
            {profile.joined ? <span>joined {profile.joined}</span> : null}
          </p>
        ) : null}
        <p className={`mt-1.5 flex flex-wrap gap-x-3.5 text-[13px] ${MUTED}`}>
          {score ? (
            <>
              <span>{signed(score.points, 2)} points</span>
              <span>
                {score.hits}/{score.n} scored calls right
              </span>
              <span>skill {signed(score.skill, 2)}</span>
            </>
          ) : (
            <span>No scored calls yet</span>
          )}
          <span>{count(total)} forecasts</span>
          {score?.already_known ? (
            <span>
              {score.already_known} already known at posting (not scored)
            </span>
          ) : null}
        </p>
      </div>
      <button
        type="button"
        aria-label="Clear author filter"
        className={`rounded-md border border-zinc-300 px-2 py-0.5 dark:border-[#33333a] ${MUTED}`}
        onClick={onClear}
      >
        ✕
      </button>
    </div>
  )
}

type Filters = Omit<ClaimFilter, 'author'>

export default function ForecastList({
  report,
  selected,
  onSelect,
}: {
  report: ForecastReportData
  selected: string | null
  onSelect: (author: string | null) => void
}) {
  const [filters, setFilters] = useState<Filters>({
    query: '',
    domain: '',
    outcome: '',
    due: '',
  })
  const query = useDeferredValue(filters.query)
  const { domain, outcome, due } = filters
  const rows = useMemo(
    () =>
      filterClaims(report.claims, {
        author: selected,
        query,
        domain,
        outcome,
        due,
      }),
    [report.claims, selected, query, domain, outcome, due],
  )
  const domains = useMemo(
    () =>
      Array.from(
        new Set(report.claims.map((claim) => claim.dom ?? 'other')),
      ).sort(),
    [report.claims],
  )
  // A new set of results starts again from its first page.
  const [paging, setPaging] = useState({ rows, limit: PAGE_SIZE })
  const limit = paging.rows === rows ? paging.limit : PAGE_SIZE
  const searched = useRef(false)

  const change = (next: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...next }))
    captureProductAction('forecast_track_record', 'filter_changed')
  }

  return (
    <>
      <h2
        id="forecasts-heading"
        aria-live="polite"
        className="mb-2 text-[19px] font-semibold"
        style={SERIF}
      >
        Forecasts ({count(rows.length)})
      </h2>
      <div className="mb-3 flex flex-wrap gap-2">
        <input
          type="search"
          aria-label="Search forecasts"
          placeholder="Search claims, tweets, authors"
          className={`${INPUT} min-w-0 flex-[1_1_220px]`}
          value={filters.query}
          onChange={(event) => {
            const value = event.target.value
            setFilters((current) => ({ ...current, query: value }))
            // Once per visit, and never the text itself.
            if (!searched.current) {
              searched.current = true
              captureProductAction('forecast_track_record', 'searched')
            }
          }}
        />
        {domains.length > 1 ? (
          <select
            aria-label="Domain"
            className={INPUT}
            value={domain}
            onChange={(event) => change({ domain: event.target.value })}
          >
            <option value="">All domains</option>
            {domains.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        ) : null}
        <select
          aria-label="Outcome"
          className={INPUT}
          value={outcome}
          onChange={(event) => change({ outcome: event.target.value })}
        >
          <option value="">All outcomes</option>
          <option>yes</option>
          <option>no</option>
          <option>unresolved</option>
          <option>ambiguous</option>
          <option value="unjudged">not judged</option>
        </select>
        <select
          aria-label="Deadline"
          className={INPUT}
          value={due}
          onChange={(event) =>
            change({ due: event.target.value as Filters['due'] })
          }
        >
          <option value="">Any deadline</option>
          <option value="1">Deadline passed</option>
          <option value="0">Deadline not passed</option>
        </select>
      </div>
      {selected ? (
        <AuthorCard
          author={selected}
          report={report}
          onClear={() => onSelect(null)}
        />
      ) : null}
      {rows.length === 0 ? (
        <p className={`p-4 text-center text-sm ${MUTED}`}>
          No forecasts match.
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.slice(0, limit).map((claim) => (
            <ForecastCard
              key={claim.id}
              claim={claim}
              profile={report.profiles?.[claim.a.toLowerCase()]}
              onSelect={onSelect}
            />
          ))}
        </ul>
      )}
      {rows.length > limit ? (
        <button
          type="button"
          className={`${CARD} mt-3 h-10 w-full text-sm font-semibold hover:border-brand/40`}
          onClick={() => {
            setPaging({ rows, limit: limit + PAGE_SIZE })
            captureProductAction('forecast_track_record', 'load_more')
          }}
        >
          Show more ({count(rows.length - limit)} left)
        </button>
      ) : null}
    </>
  )
}
