'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CARD, MUTED, SERIF } from '@/components/portal/styles'
import {
  count,
  orderedFunnel,
  rankAuthors,
  reportSummary,
  type ForecastReportData,
} from '@/lib/forecastTrackRecord/report'
import { captureProductAction } from '@/lib/productAnalytics'
import ConfidenceWords from './ConfidenceWords'
import ForecastList from './ForecastList'
import Leaderboard from './Leaderboard'
import ReportMethod from './ReportMethod'

type Load =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; report: ForecastReportData | null }

const LOAD_ERROR = 'The report could not be loaded. Try again in a minute.'

export default function ForecastReport() {
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void fetch('/tools/forecast-track-record/data', {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 401)
          throw new Error(
            'Your session has ended. Sign in again to see this report.',
          )
        if (!response.ok) throw new Error(LOAD_ERROR)
        const report = (await response.json().catch(() => undefined)) as unknown
        if (report === undefined) throw new Error(LOAD_ERROR)
        setLoad({
          state: 'ready',
          report: report as ForecastReportData | null,
        })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setLoad({
          state: 'error',
          message:
            error instanceof Error && !(error instanceof TypeError)
              ? error.message
              : LOAD_ERROR,
        })
      })
    return () => controller.abort()
  }, [attempt])

  if (load.state === 'loading')
    return (
      <p role="status" className={`${CARD} p-6 text-center text-sm ${MUTED}`}>
        Loading the report…
      </p>
    )
  if (load.state === 'error')
    return (
      <div role="alert" className={`${CARD} p-6 text-center text-sm`}>
        <p>{load.message}</p>
        <button
          type="button"
          className="mt-3 h-9 rounded-md bg-brand px-4 font-semibold text-brand-foreground"
          onClick={() => {
            setLoad({ state: 'loading' })
            setAttempt((n) => n + 1)
          }}
        >
          Try again
        </button>
      </div>
    )
  if (!load.report)
    return (
      <p className={`${CARD} p-6 text-sm ${MUTED}`}>
        No run has been uploaded yet. Upload a pipeline run&apos;s{' '}
        <code>report.html</code> with{' '}
        <code>scripts/upload-forecast-track-record.mts</code>.
      </p>
    )
  return <Report report={load.report} />
}

function Report({ report }: { report: ForecastReportData }) {
  const [selected, setSelected] = useState<string | null>(null)
  const [jump, setJump] = useState(0)
  const forecasts = useRef<HTMLElement>(null)
  const authors = useMemo(() => rankAuthors(report), [report])

  const select = useCallback((author: string | null) => {
    setSelected(author)
    captureProductAction('forecast_track_record', 'filter_changed')
    if (author) setJump((n) => n + 1)
  }, [])

  // After the filtered list has rendered: its height changes, which would
  // stop a scroll started in the click handler.
  useEffect(() => {
    if (jump > 0)
      forecasts.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [jump])

  return (
    <>
      <p className={`max-w-[80ch] text-sm ${MUTED}`}>{reportSummary(report)}</p>
      <dl className="my-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {orderedFunnel(report.funnel).map(([label, value]) => (
          <div
            key={label}
            className={`${CARD} flex flex-col-reverse justify-end px-3 py-2.5`}
          >
            <dt className={`text-xs ${MUTED}`}>{label}</dt>
            <dd className="text-xl font-semibold tabular-nums">
              {count(value)}
            </dd>
          </div>
        ))}
      </dl>
      <ReportMethod report={report} />
      <ConfidenceWords words={report.words ?? []} />
      <section aria-labelledby="leaderboard-heading" className="mt-8">
        <h2
          id="leaderboard-heading"
          className="mb-2 text-[19px] font-semibold"
          style={SERIF}
        >
          Leaderboard
        </h2>
        <Leaderboard
          authors={authors}
          rankMin={report.rank_min_n || 1}
          profiles={report.profiles ?? {}}
          selected={selected}
          onSelect={select}
        />
      </section>
      {/* scroll-mt clears the site's sticky header. */}
      <section
        ref={forecasts}
        aria-labelledby="forecasts-heading"
        className="mt-8 scroll-mt-20"
      >
        <ForecastList report={report} selected={selected} onSelect={select} />
      </section>
    </>
  )
}
