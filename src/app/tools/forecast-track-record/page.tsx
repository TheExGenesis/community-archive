import type { Metadata } from 'next'
import { MUTED, SERIF } from '@/components/portal/styles'
import ForecastReport from './ForecastReport'

export const metadata: Metadata = {
  title: 'Forecast track record · Community Archive',
  description:
    'Forecasts members made in their tweets, checked against what happened and scored per author.',
  robots: { index: false, follow: false },
}

// Unlisted: open to anyone with the link, absent from the navigation for
// non-admins and from search engines. The page is static; its data comes from
// ./data.
export default function ForecastTrackRecordPage() {
  return (
    <main className="min-h-screen bg-zinc-100/80 dark:bg-transparent">
      <div className="mx-auto max-w-[1100px] px-4 py-6 sm:px-6">
        <h1 className="mb-1.5 text-[26px] font-semibold" style={SERIF}>
          Forecast track record
        </h1>
        <p className={`mb-[18px] text-[13px] ${MUTED}`}>
          Forecasts members made in their tweets, checked against what happened
          and scored per author.
        </p>
        <ForecastReport />
      </div>
    </main>
  )
}
