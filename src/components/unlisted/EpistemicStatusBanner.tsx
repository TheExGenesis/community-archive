'use client'

import Link from 'next/link'
import { ArrowLeft, Link2 } from 'lucide-react'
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
    <div className="mb-7 space-y-2.5">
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
        className="rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-4 py-3 text-xs leading-relaxed text-zinc-600 dark:border-[#26262a] dark:bg-[#18181b]/70 dark:text-[#a7a7b4]"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-medium text-zinc-800 dark:text-zinc-200">
            Epistemic status: {label}
          </span>
          <span aria-hidden="true">·</span>
          <span>{dataNote}</span>
          {createdAt ? (
            <>
              <span aria-hidden="true">·</span>
              <span>{createdAt}</span>
            </>
          ) : null}
        </div>
        <p className="mt-1">{note}</p>
      </aside>
    </div>
  )
}
