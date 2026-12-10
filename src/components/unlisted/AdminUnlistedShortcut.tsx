'use client'

import Link from 'next/link'
import { Lock } from 'lucide-react'
import { useNavigationAudience } from '@/components/NavigationAudience'
import { UNLISTED_POSTS } from '@/lib/unlistedPosts'

/**
 * Rendered on /research only for signed-in admins. Non-admins see nothing,
 * keeping /research completely static and hiding unlisted posts from public nav.
 */
export function AdminUnlistedShortcut() {
  const { isAdmin, localPreview } = useNavigationAudience()
  if (!isAdmin && localPreview !== 'admin') return null

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md border border-dashed border-zinc-300 bg-white/70 px-4 py-2.5 text-sm dark:border-[#323238] dark:bg-[#1b1b1e]/70">
      <div className="flex items-center gap-2 text-zinc-700 dark:text-[#d9d9de]">
        <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        <span>
          <strong>Admin only:</strong> {UNLISTED_POSTS.length} unlisted
          AI-drafted {UNLISTED_POSTS.length === 1 ? 'post' : 'posts'} shareable
          by direct link.
        </span>
      </div>
      <Link
        href="/admin/unlisted"
        className="font-semibold text-brand hover:underline"
      >
        Open unlisted directory →
      </Link>
    </div>
  )
}
