import Link from 'next/link'
import { CommunitySubmissionQueue } from './CommunitySubmissionQueue'
import { loadPendingCommunityProjects } from '@/lib/communityProjectDatabase'
import {
  ADMIN_TABS,
  ADMIN_TOOLS,
  adminTabHref,
  parseAdminTab,
} from './adminTabs'
import { Badge } from '@/components/ui/badge'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Suspense, cache } from 'react'
import { AdminTable } from './AdminTable'
import { AdminActivityFeed } from './AdminActivityFeed'
import { AskUsageSection } from './AskUsageSection'
import { DigestSubscribersSection } from './DigestSubscribersSection'
import { loadActivityPage } from './activityFeedData'
import {
  ADMIN_USERNAMES,
  getDisplayUsername,
  loadInitialAccounts,
  normalizeUsername,
  requireAdmin,
} from './data'

export const dynamic = 'force-dynamic'

// Kept for compatibility with older inline admin cleanup paths. Current
// export + tombstone work runs asynchronously on the Hetzner worker.
export const maxDuration = 300

// Shared by the tab badge and the queue, so the submissions tab reads once.
const loadPendingProjects = cache(loadPendingCommunityProjects)

async function PendingSubmissionsBadge() {
  try {
    const pending = (await loadPendingProjects()).length
    if (!pending) return null
    return (
      <Badge className="ml-2" aria-label={`${pending} awaiting review`}>
        {pending >= 50 ? '50+' : pending}
      </Badge>
    )
  } catch {
    return null
  }
}

async function ActivitySection() {
  try {
    const initialPage = await loadActivityPage()
    return (
      <AdminActivityFeed
        key={JSON.stringify(initialPage)}
        initialPage={initialPage}
      />
    )
  } catch {
    return (
      <AdminActivityFeed
        initialPage={null}
        initialError="Activity could not be loaded. Please try again."
      />
    )
  }
}

async function SubmissionsSection() {
  try {
    const projects = await loadPendingProjects()
    return <CommunitySubmissionQueue initialProjects={projects} />
  } catch {
    return (
      <Card>
        <CardHeader>
          <CardTitle>App submissions</CardTitle>
        </CardHeader>
        <CardContent>
          <p role="alert">
            Submissions could not be loaded. Refresh to try again.
          </p>
        </CardContent>
      </Card>
    )
  }
}

function SectionSkeleton({ label }: { label: string }) {
  return (
    <Card aria-label={label} aria-busy="true">
      <CardHeader>
        <Skeleton className="h-6 w-52" />
        <Skeleton className="h-4 w-full max-w-2xl" />
      </CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </CardContent>
    </Card>
  )
}

async function AccountsSection({ search }: { search: string }) {
  const data = await loadInitialAccounts(search)

  return (
    <Card>
      <CardHeader>
        <CardTitle>Accounts</CardTitle>
        <CardDescription>
          Opt-in rows load first, followed by accounts with archive data sorted
          by most recently updated. The manual opt-in input below creates an
          opt-in row by Twitter username; if we already have an archive account
          for that username the opt-in row is linked to it, otherwise it&apos;s
          stored without a Twitter id and gets linked the next time that user
          signs in or uploads an archive. Search runs against the full database;
          the table updates in place.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {data.warning ? (
          <div className="mb-4 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-950 dark:border-red-700 dark:bg-red-950/30 dark:text-red-100">
            {data.warning}
          </div>
        ) : null}
        <AdminTable
          key={search}
          initialRows={data.rows}
          initialCursor={data.nextCursor}
          initialSearch={search}
        />
      </CardContent>
    </Card>
  )
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams?: Promise<{ q?: string; subscriberPage?: string; tab?: string }>
}) {
  const resolvedSearchParams = await searchParams
  const { user } = await requireAdmin()
  const search = normalizeUsername(resolvedSearchParams?.q)
  const twitterUsername = getDisplayUsername(user)
  const activeTab = parseAdminTab(resolvedSearchParams?.tab)

  return (
    <main className="min-h-screen bg-card dark:bg-background">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Admin</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Visible only to{' '}
              {ADMIN_USERNAMES.map((name) => `@${name}`).join(' and ')}, with
              staging-only dev access when enabled.
            </p>
          </div>
          <Badge variant="secondary">@{twitterUsername}</Badge>
        </header>

        <nav aria-label="Admin tools">
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {ADMIN_TOOLS.map((tool) => (
              <li key={tool.href}>
                <Link
                  href={tool.href}
                  className="block h-full rounded-lg border bg-background p-4 transition-colors hover:border-brand"
                >
                  <span className="font-semibold">{tool.label} →</span>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {tool.description}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <nav
          aria-label="Admin sections"
          className="-mx-4 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0"
        >
          <ul className="flex gap-1">
            {ADMIN_TABS.map((tab) => {
              const active = tab.id === activeTab
              return (
                <li key={tab.id}>
                  <Link
                    href={adminTabHref(tab.id, { search })}
                    aria-current={active ? 'page' : undefined}
                    className={`-mb-px flex items-center whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                      active
                        ? 'border-brand text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {tab.label}
                    {tab.id === 'submissions' ? (
                      <Suspense fallback={null}>
                        <PendingSubmissionsBadge />
                      </Suspense>
                    ) : null}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>

        {activeTab === 'accounts' ? (
          <Suspense fallback={<SectionSkeleton label="Loading accounts" />}>
            <AccountsSection search={search} />
          </Suspense>
        ) : null}

        {activeTab === 'submissions' ? (
          <Suspense
            fallback={<SectionSkeleton label="Loading app submissions" />}
          >
            <SubmissionsSection />
          </Suspense>
        ) : null}

        {activeTab === 'activity' ? (
          <Suspense
            fallback={<SectionSkeleton label="Loading archive activity" />}
          >
            <ActivitySection />
          </Suspense>
        ) : null}

        {activeTab === 'ask' ? (
          <Suspense fallback={<SectionSkeleton label="Loading Ask usage" />}>
            <AskUsageSection />
          </Suspense>
        ) : null}

        {activeTab === 'subscribers' ? (
          <Suspense
            fallback={<SectionSkeleton label="Loading digest subscribers" />}
          >
            <DigestSubscribersSection
              page={Number(resolvedSearchParams?.subscriberPage ?? 1)}
              search={search}
            />
          </Suspense>
        ) : null}
      </div>
    </main>
  )
}
