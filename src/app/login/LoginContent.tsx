'use client'

import SignIn from '@/components/SignIn'

interface LoginContentProps {
  redirectUrl?: string
}

export default function LoginContent({ redirectUrl }: LoginContentProps) {
  const fromBulletin =
    redirectUrl === '/bulletin' || redirectUrl === '/opt-in?redirect=/bulletin'
  // Ask the archive: say what signing in is for, and show the question
  // waiting on the other side instead of the raw return address.
  const askReturn = redirectUrl?.startsWith('/search/ask')
    ? new URL(redirectUrl, 'https://x.invalid')
    : null
  const pendingQuestion = askReturn?.searchParams.get('q')?.trim() || null
  const isDev = process.env.NODE_ENV === 'development'

  return (
    <main className="min-h-screen bg-card dark:bg-background">
      <div className="mx-auto max-w-md px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-lg bg-card p-6 shadow-lg md:p-8">
          <div className="mb-8 text-center">
            <h1 className="mb-2 text-3xl font-bold text-foreground">Sign In</h1>
            <p className="text-muted-foreground">
              {fromBulletin
                ? 'The bulletin shows asks and offers from the community. To maintain this high trust environment, we gate the page to users who have opted into Community Archive.'
                : askReturn
                  ? 'Ask the archive reads members’ tweets and writes a short answer that cites them. It’s for signed-in members.'
                  : 'Sign in to continue exploring Community Archive.'}
            </p>
            {pendingQuestion && (
              <p className="mt-3 rounded-md bg-muted px-3 py-2 text-left text-sm text-foreground">
                <span className="block text-xs text-muted-foreground">
                  Your question will be waiting
                </span>
                {pendingQuestion}
              </p>
            )}
            {redirectUrl && !askReturn && (
              <p className="mt-2 text-sm text-brand">
                You&apos;ll be redirected to: {redirectUrl}
              </p>
            )}
          </div>

          <div className="space-y-6">
            <SignIn fullPage />

            <p className="text-center text-xs text-muted-foreground">
              Learn how we handle your data in our{' '}
              <a href="/data-policy" className="text-brand hover:underline">
                Data Policy
              </a>
              .
            </p>

            {isDev && (
              <div className="mt-4 rounded-lg border border-yellow-200 bg-yellow-50 p-3 dark:border-yellow-800 dark:bg-yellow-900/20">
                <p className="text-xs text-yellow-800 dark:text-yellow-200">
                  <strong>Dev Mode:</strong> Clicking the button above will sign
                  you in with a test account instead of Twitter OAuth.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
