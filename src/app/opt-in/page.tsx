import { requireAuth, getOptInStatus } from '@/lib/auth-utils'
import { askReturnPath } from '@/lib/askFromSearch'
import { checkMemberEligibility } from '@/lib/memberEligibility'
import OptInForm from '@/components/OptInForm'
import { isStagingOptInPreviewEnabled } from '@/lib/stagingOptInPreview'
import Link from 'next/link'

interface OptInPageProps {
  searchParams?: Promise<{
    mockOptIn?: string | string[]
    redirect?: string | string[]
  }>
}

function safeAskReturn(redirect: string | string[] | undefined): string | null {
  if (typeof redirect !== 'string') return null
  if (redirect === '/search/ask') return '/search/ask'
  if (!redirect.startsWith('/search/ask?')) return null
  try {
    const url = new URL(redirect, 'https://community-archive.local')
    if (url.pathname !== '/search/ask') return null
    const params: Record<string, string> = {}
    url.searchParams.forEach((value, key) => {
      params[key] = value
    })
    return askReturnPath(params)
  } catch {
    return null
  }
}

export default async function OptInPage({ searchParams }: OptInPageProps) {
  const resolvedSearchParams = await searchParams
  const tweetReturn =
    typeof resolvedSearchParams?.redirect === 'string' &&
    /^\/tweets\/\d{1,20}$/.test(resolvedSearchParams.redirect)
      ? resolvedSearchParams.redirect
      : null
  const fromBulletin = resolvedSearchParams?.redirect === '/bulletin'
  const fromExplore = resolvedSearchParams?.redirect === '/explore'
  const askReturn = safeAskReturn(resolvedSearchParams?.redirect)
  const { user } = await requireAuth(
    fromBulletin
      ? '/opt-in?redirect=/bulletin'
      : fromExplore
        ? '/opt-in?redirect=/explore'
        : askReturn
          ? `/opt-in?redirect=${encodeURIComponent(askReturn)}`
          : tweetReturn
            ? `/opt-in?redirect=${encodeURIComponent(tweetReturn)}`
            : '/opt-in',
  )
  const mockOptIn = isStagingOptInPreviewEnabled(
    resolvedSearchParams?.mockOptIn === '1',
  )
  const [optInData, isMember] = mockOptIn
    ? [null, false]
    : await Promise.all([
        getOptInStatus(user.id).then((res) => res.data),
        checkMemberEligibility(user)
          .then((res) => res.isMember)
          .catch(() => false),
      ])

  return (
    <main className="min-h-screen bg-card dark:bg-background">
      <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8">
        {tweetReturn && isMember && (
          <div className="mb-8 rounded-lg border p-4">
            <Link
              href={tweetReturn}
              className="font-medium text-brand underline"
            >
              Continue to the conversation
            </Link>
          </div>
        )}
        {fromExplore && isMember && (
          <div className="mb-8 rounded-lg border p-4">
            <Link href="/explore" className="font-medium text-brand underline">
              Continue to Explore
            </Link>
          </div>
        )}
        {askReturn && (
          <div className="mb-8 rounded-lg border p-4">
            {isMember ? (
              <Link
                href={askReturn}
                className="font-medium text-brand underline"
              >
                Continue to Ask the archive
              </Link>
            ) : (
              <p>
                Ask the archive is open to Community Archive members. Review the
                data policy below and opt in to start asking questions.
              </p>
            )}
          </div>
        )}
        {fromBulletin && (
          <div className="mb-8 rounded-lg border p-4">
            {isMember ? (
              <Link href="/bulletin" className="font-medium underline">
                Continue to the bulletin
              </Link>
            ) : (
              <p>
                The bulletin shows asks and offers from the community. To
                maintain this high trust environment, we gate the page to
                Community Archive members (opted in or with an uploaded
                archive). Review the data policy below and choose whether to opt
                in.
              </p>
            )}
          </div>
        )}
        <OptInForm
          userId={user.id}
          initialOptInStatus={optInData}
          mockOptIn={mockOptIn}
        />
      </div>
    </main>
  )
}
