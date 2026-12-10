import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { getDisplayUsername, requireAdmin } from '@/app/admin/data'
import { getLocalAdminPreview } from '@/lib/localAdminPreview'
import { UNLISTED_POSTS } from '@/lib/unlistedPosts'
import { MUTED, SERIF } from '@/components/portal/styles'
import { UnlistedDirectoryClient } from './UnlistedDirectoryClient'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Unlisted posts · Admin · Community Archive',
  description:
    'Admin-only directory of unlisted, low-human-effort reports shareable by direct link.',
  robots: { index: false, follow: false },
}

export default async function AdminUnlistedDirectoryPage() {
  const isLocalAdminPreview = (await getLocalAdminPreview()) === 'admin'
  const twitterUsername = isLocalAdminPreview
    ? null
    : getDisplayUsername((await requireAdmin('/admin/unlisted')).user)

  return (
    <main className="min-h-screen bg-zinc-100/80 dark:bg-transparent">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Link
              href="/admin"
              className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to admin dashboard
            </Link>
            <h1 className="text-3xl font-semibold tracking-tight" style={SERIF}>
              Unlisted posts
            </h1>
            <p className={`mt-2 max-w-2xl text-sm ${MUTED}`}>
              Directory visible only to admins. Each link below is publicly
              readable if you share it on Twitter, excluded from public
              navigation and search engines (<code>noindex</code>), and carries
              an epistemic-status banner noting it is an unvetted AI-assisted
              exploration.
            </p>
          </div>
          {twitterUsername ? (
            <Badge variant="secondary">@{twitterUsername}</Badge>
          ) : isLocalAdminPreview ? (
            <Badge variant="secondary">Local admin</Badge>
          ) : null}
        </div>

        <UnlistedDirectoryClient posts={UNLISTED_POSTS} />
      </div>
    </main>
  )
}
