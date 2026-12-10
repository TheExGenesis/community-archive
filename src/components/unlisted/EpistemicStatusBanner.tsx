'use client'

import Link from 'next/link'
import { AlertTriangle, ArrowLeft, Link2 } from 'lucide-react'
import { useNavigationAudience } from '@/components/NavigationAudience'

interface EpistemicStatusBannerProps {
  label?: string
  note?: string
  createdAt?: string
  dataNote?: string
}

export function EpistemicStatusBanner({
  label = 'Unvetted AI-assisted draft',
  note = "This is a report I asked Neon to make without checking it very carefully, based on Community Archive data. It's shared by direct link as a quick exploration—please take the numbers and framing with a grain of salt.",
  createdAt,
  dataNote = 'Based on Community Archive data',
}: EpistemicStatusBannerProps) {
  const { isAdmin, localPreview } = useNavigationAudience()
  const canViewAdmin = isAdmin || localPreview === 'admin'

  return (
    <div className="mb-7 space-y-3">
      {canViewAdmin ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-[#a7a7b4]">
          <Link
            href="/admin/unlisted"
            className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            All unlisted posts (admin only)
          </Link>
          <span className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-0.5 text-[11px] dark:border-[#26262a] dark:bg-[#1b1b1e]">
            <Link2 className="h-3 w-3" aria-hidden="true" />
            Unlisted · shareable by link · noindex
          </span>
        </div>
      ) : null}

      <aside
        aria-label="Epistemic status"
        className="rounded-lg border border-amber-300/80 bg-amber-50/90 px-4 py-3.5 text-sm text-amber-950 dark:border-amber-500/35 dark:bg-amber-950/30 dark:text-amber-100"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle
            className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600 dark:text-amber-400"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold tracking-tight">
                Epistemic status: {label}
              </span>
              <span className="rounded-full bg-amber-200/70 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                {dataNote}
              </span>
              {createdAt ? (
                <span className="text-xs text-amber-800/80 dark:text-amber-200/70">
                  {createdAt}
                </span>
              ) : null}
            </div>
            <p className="mt-1 leading-relaxed text-amber-900/90 dark:text-amber-100/85">
              {note}
            </p>
          </div>
        </div>
      </aside>
    </div>
  )
}
