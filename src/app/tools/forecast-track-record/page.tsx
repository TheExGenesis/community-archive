import type { Metadata } from 'next'
import { requireAdmin } from '@/app/admin/data'
import { MUTED, SERIF } from '@/components/portal/styles'
import ForecastReport from './ForecastReport'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Forecast track record · Community Archive',
  robots: { index: false, follow: false },
}

// Admin-only: the report grades named members. Its data comes from ./data,
// which checks admin access again.
export default async function ForecastTrackRecordPage() {
  await requireAdmin('/tools/forecast-track-record')
  return (
    <main className="min-h-screen bg-zinc-100/80 dark:bg-transparent">
      <div className="mx-auto max-w-[1100px] px-4 py-6 sm:px-6">
        <h1 className="mb-1.5 text-[26px] font-semibold" style={SERIF}>
          Forecast track record
        </h1>
        <p className={`mb-[18px] text-[13px] ${MUTED}`}>
          Forecasts members made in their tweets, checked against what happened
          and scored per author. Admins only.
        </p>
        <ForecastReport />
      </div>
    </main>
  )
}
