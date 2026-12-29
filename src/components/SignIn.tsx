'use client'
import { useNavigationAudience } from '@/components/NavigationAudience'
import { isClientDevLoginEnabled } from '@/lib/clientDevLogin'
import { useAuthAndArchive } from '@/hooks/useAuthAndArchive'
import { devLog } from '@/lib/devLog'
import { createBrowserClient } from '@/utils/supabase'
import { usePreviewSession } from '@/components/PreviewSession'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { safeAuthRedirect } from '@/lib/authRedirect'
import { isTwitterIosInAppBrowser } from '@/lib/inAppBrowser'
import OpenInSafariNotice from '@/components/OpenInSafariNotice'

// Seeded mock users available for dev and staging dev-login bypass.
// Keep in sync with supabase/seed.sql.
const STAGING_USERS = [
  {
    username: 'alice_dev',
    providerId: 'mock_alice',
    displayName: 'Alice Developer',
    isAdmin: false,
  },
  {
    username: 'xiq_dev',
    providerId: 'mock_xiq',
    displayName: 'XIQ Dev',
    isAdmin: true,
  },
  {
    username: 'demo_owner',
    providerId: '111',
    displayName: 'Demo Owner',
    isAdmin: false,
  },
] as const

const isAdminRedirectPath = (redirectTo: string | null) =>
  redirectTo !== null &&
  (redirectTo === '/admin' ||
    redirectTo.startsWith('/admin/') ||
    redirectTo === '/unlisted' ||
    redirectTo.startsWith('/tools/warm-paths'))

const isSavedRedirectPath = (redirectTo: string | null) =>
  redirectTo !== null &&
  (redirectTo === '/me/saved' || redirectTo.startsWith('/me/saved/'))

export default function SignIn({ fullPage = false }: { fullPage?: boolean }) {
  const preview = usePreviewSession()
  const router = useRouter()
  const { localPreview } = useNavigationAudience()
  const searchParams = useSearchParams()
  const redirectTo = safeAuthRedirect(searchParams.get('redirect'))
  const { userMetadata } = useAuthAndArchive()
  const isDevLoginEnabled = isClientDevLoginEnabled()
  const showDevUserPicker = isDevLoginEnabled

  // ?as=<username> lets you deep-link to a specific mock user; admin redirects
  // default to the seeded admin mock user so dev/preview admin pages open in one click.
  const asParam = searchParams.get('as')
  const defaultUser = isAdminRedirectPath(redirectTo)
    ? (STAGING_USERS.find((u) => u.isAdmin) ?? STAGING_USERS[0])
    : isSavedRedirectPath(redirectTo)
      ? (STAGING_USERS.find((u) => u.username === 'demo_owner') ??
        STAGING_USERS[0])
      : STAGING_USERS[0]
  const initialUser =
    STAGING_USERS.find((u) => u.username === asParam) ?? defaultUser
  const [selectedUser, setSelectedUser] =
    useState<(typeof STAGING_USERS)[number]>(initialUser)
  const [inTwitterIos, setInTwitterIos] = useState(false)

  useEffect(() => {
    setInTwitterIos(isTwitterIosInAppBrowser())
  }, [])

  const signIn = async () => {
    // Only use client-only simulation for header controls when real dev/staging
    // login is unavailable. Full-page /login and dev-login environments must
    // establish a real server session so protected/admin pages work.
    if (preview.enabled && !isDevLoginEnabled && !fullPage) {
      preview.setView('signed-in')
      router.push(redirectTo || '/')
      return
    }
    const supabase = createBrowserClient()
    devLog('sign in', {
      userMetadata,
      useremote: process.env.NEXT_PUBLIC_USE_REMOTE_DEV_DB,
      isDev: process.env.NODE_ENV === 'development',
      isDevLoginEnabled,
    })

    if (isDevLoginEnabled) {
      try {
        const response = await fetch('/api/auth/dev-login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            username: selectedUser.username,
            providerId: selectedUser.providerId,
            displayName: selectedUser.displayName,
          }),
        })

        const result = await response.json()

        if (!response.ok) {
          console.error('Dev login failed:', result.error)
          // Fallback to showing an error message
          alert(`Dev login failed: ${result.error || 'Unknown error'}`)
          return
        }

        devLog('Dev login successful:', result)
        preview.setView('actual')

        // Redirect to intended page after dev login
        if (redirectTo) {
          window.location.href = redirectTo
        } else {
          window.location.href = '/'
        }
      } catch (error) {
        console.error('Error during dev sign in:', error)
        alert('Failed to sign in. Check the console for details.')
      }
    } else {
      // Production: Use Twitter OAuth sign-in
      devLog('sign in with twitter', {
        userMetadata,
        origin: window.location.origin,
      })
      preview.setView('actual')
      const callbackUrl = redirectTo
        ? `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(redirectTo)}`
        : `${window.location.origin}/api/auth/callback?next=${encodeURIComponent('/')}`

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'twitter',
        options: {
          redirectTo: callbackUrl,
        },
      })
      devLog({ data, error })

      if (error) {
        console.error('Error signing in with Twitter:', error)
      }
    }
  }

  const showOpenInSafari =
    fullPage && inTwitterIos && !isDevLoginEnabled && !preview.enabled
  const isSimulatedSignedIn = preview.enabled && preview.view === 'signed-in'
  const hideSignIn = fullPage
    ? Boolean(userMetadata) && !isSimulatedSignedIn && !isDevLoginEnabled
    : Boolean(userMetadata) || localPreview === 'admin'

  return hideSignIn ? null : (
    <div
      className={
        showOpenInSafari || fullPage
          ? 'flex w-full flex-col items-stretch gap-3'
          : `${showDevUserPicker ? 'hidden lg:inline-flex' : 'hidden sm:inline-flex'} items-center gap-2`
      }
    >
      {showOpenInSafari && <OpenInSafariNotice className="w-full" />}
      {fullPage && isSimulatedSignedIn && (
        <p className="rounded-md border border-border bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          Preview view is set to simulated sign-in, which does not create a
          server session for protected or admin pages. Sign in below to use a
          real {isDevLoginEnabled ? 'dev/staging' : 'authenticated'} session.
        </p>
      )}
      {showDevUserPicker && (
        <select
          value={selectedUser.username}
          onChange={(e) => {
            const next = STAGING_USERS.find(
              (u) => u.username === e.target.value,
            )
            if (next) setSelectedUser(next)
          }}
          className={`rounded-md border border-yellow-700 bg-card px-2 py-1.5 text-sm font-medium text-yellow-900 focus:outline-none focus:ring-2 focus:ring-yellow-500 dark:border-yellow-500 dark:bg-card dark:text-yellow-200 ${fullPage ? 'w-full' : ''}`}
          aria-label="Pick dev or staging user"
        >
          {STAGING_USERS.map((u) => (
            <option key={u.username} value={u.username}>
              {u.displayName} (@{u.username}){u.isAdmin ? ' · Admin' : ''}
            </option>
          ))}
        </select>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void signIn()
        }}
        className={showOpenInSafari || fullPage ? 'w-full' : 'inline-block'}
      >
        <button
          type="submit"
          className={`rounded-[8px] border px-4 py-2 text-sm font-medium transition-colors duration-300 focus:outline-none focus:ring-2 focus:ring-offset-2 dark:focus:ring-offset-background ${
            fullPage ? 'w-full ' : ''
          }${
            showOpenInSafari
              ? 'border-input bg-background text-foreground hover:bg-accent focus:ring-ring'
              : isDevLoginEnabled
                ? 'border-transparent bg-yellow-600 text-white hover:bg-yellow-700 focus:ring-yellow-500 dark:bg-yellow-500 dark:hover:bg-yellow-600'
                : 'border-transparent bg-brand text-brand-foreground hover:bg-brand/90 focus:ring-brand'
          }`}
        >
          {showOpenInSafari ? (
            'Try signing in here anyway'
          ) : showDevUserPicker ? (
            `Sign in as ${selectedUser.displayName}`
          ) : (
            <>
              Sign in
              <span className="hidden sm:inline lg:hidden xl:inline">
                {' '}
                with Twitter
              </span>
            </>
          )}
        </button>
      </form>
    </div>
  )
}
