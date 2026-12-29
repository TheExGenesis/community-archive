import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { SavedWorkspace } from '@/components/saved/SavedWorkspace'
import { loginHref } from '@/lib/authRedirect'
import { getCurrentUser } from '@/lib/portal/auth'
import { isValidUInt64String } from '@/lib/saved/contract'
import { getAccountIdentity } from '@/lib/twitterIdentity'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Saved',
  robots: { index: false, follow: false },
}

export default async function SavedPage() {
  const user = await getCurrentUser()
  if (!user || user.is_anonymous) {
    redirect(loginHref('/me/saved'))
  }

  const { providerId } = getAccountIdentity(user)
  if (!isValidUInt64String(providerId)) {
    return (
      <main className="ph-no-capture ph-mask min-h-screen bg-background">
        <section className="mx-auto w-full max-w-2xl space-y-4 px-4 py-12 sm:px-6">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Saved
          </h1>
          <p className="rounded-lg border border-border bg-card px-4 py-4 text-sm text-muted-foreground">
            Saved requires a verified numeric X account identity. Your current
            account does not have a valid linked X identity yet.
          </p>
          <div className="flex flex-wrap gap-3 text-sm">
            <Link href="/settings" className="font-semibold text-brand hover:underline">
              Open Settings
            </Link>
            <Link href="/" className="text-muted-foreground hover:text-foreground">
              Back to homepage
            </Link>
          </div>
        </section>
      </main>
    )
  }

  return (
    <SavedWorkspace viewerUserId={user.id} viewerAccountId={providerId} />
  )
}
