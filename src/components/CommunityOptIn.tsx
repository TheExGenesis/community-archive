'use client'

import Link from 'next/link'
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useRouter } from 'next/navigation'
import { usePreviewSession } from '@/components/PreviewSession'
import { createBrowserClient } from '@/utils/supabase'
import { getAccountIdentity } from '@/lib/twitterIdentity'
import { updateOptIn } from '@/lib/optInApi'
import { isTwitterIosInAppBrowser } from '@/lib/inAppBrowser'
import OpenInSafariNotice from '@/components/OpenInSafariNotice'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { CURRENT_TERMS_VERSION, DATA_POLICY_PATH } from '@/lib/terms'

const INTENT_KEY = 'community-archive-opt-in'
const MAX_INTENT_AGE = 30 * 60 * 1000
const THANKS = 'Thanks for opting in to the Community Archive!'
export function OptInDisclosure() {
  return (
    <p>
      Opting in lets Community Archive preserve your public tweets and keep them
      up to date daily in our public database and API, and you can opt out or
      delete your data at any time.
    </p>
  )
}
const OptInContext = createContext({
  open: (_findMe = false) => {},
  confirm: async (_findMe = false) => {},
  busy: false,
  completed: false,
  error: null as string | null,
})
export const useCommunityOptIn = () => useContext(OptInContext)

export function CommunityOptInProvider({ children }: { children: ReactNode }) {
  const preview = usePreviewSession()
  const router = useRouter()
  const [dialog, setDialog] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [inTwitterIos, setInTwitterIos] = useState(false)
  const [confirmAfterReturn, setConfirmAfterReturn] = useState(false)
  const [agreed, setAgreed] = useState(false)
  const checkboxId = useId()
  const inFlight = useRef(false)
  const resumed = useRef(false)

  useEffect(() => {
    if (dialog === null) {
      setAgreed(false)
    }
  }, [dialog])

  useEffect(() => {
    setInTwitterIos(isTwitterIosInAppBrowser())
  }, [])

  useEffect(() => {
    setCompleted(false)
    setError(null)
  }, [preview.view])

  const saveConsent = async () => {
    const {
      data: { session },
      error: sessionError,
    } = await createBrowserClient().auth.getSession()
    if (sessionError) throw sessionError
    if (!session?.user) return false
    const { username } = getAccountIdentity(session.user)
    if (!username)
      throw new Error(
        'Your Twitter username is unavailable. Please sign in again.',
      )
    await updateOptIn({
      username,
      optedIn: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
      consentSource: 'hero_opt_in',
    })
    return true
  }

  const confirm = async (findMe = false) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      if (preview.enabled) {
        preview.completeOptIn()
        setDialog(null)
        // The shared session update also updates the account menu and hero.
        return
      }
      if (await saveConsent()) {
        setCompleted(true)
        setDialog(null)
        router.refresh()
        return
      }
      // A return URL alone is not consent. Retain the explicit button action
      // in this browser tab, with an expiry, before leaving for OAuth.
      sessionStorage.setItem(INTENT_KEY, JSON.stringify({ at: Date.now() }))
      const next = findMe ? '/?action=optin&findme=1' : '/?action=optin'
      const { error: oauthError } =
        await createBrowserClient().auth.signInWithOAuth({
          provider: 'twitter',
          options: {
            redirectTo: `${window.location.origin}/api/auth/callback?next=${encodeURIComponent(next)}`,
          },
        })
      if (oauthError) throw oauthError
    } catch (cause) {
      sessionStorage.removeItem(INTENT_KEY)
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not opt in. Please try again.',
      )
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    if (
      preview.enabled ||
      resumed.current ||
      new URLSearchParams(window.location.search).get('action') !== 'optin'
    )
      return
    resumed.current = true
    let intent: { at?: number } | null = null
    try {
      intent = JSON.parse(sessionStorage.getItem(INTENT_KEY) || 'null')
    } catch {
      /* Invalid or missing intent never grants consent. */
    }
    if (
      !intent?.at ||
      Date.now() - intent.at > MAX_INTENT_AGE ||
      intent.at > Date.now()
    ) {
      // Never auto-save consent without tab-scoped intent, but if the user
      // returned signed in (for example after a mobile browser dropped
      // sessionStorage across tabs or WebViews), reopen the confirmation
      // dialog so they can finish with one tap.
      const findMe =
        new URLSearchParams(window.location.search).get('findme') === '1'
      void createBrowserClient()
        .auth.getSession()
        .then(({ data: { session } }) => {
          if (!session?.user) return
          setConfirmAfterReturn(true)
          setDialog(findMe)
          const next = new URL(window.location.href)
          next.searchParams.delete('action')
          router.replace(`${next.pathname}${next.search}`)
        })
        .catch(() => {
          /* Best-effort prompt only; never save consent automatically. */
        })
      return
    }
    inFlight.current = true
    setBusy(true)
    void saveConsent()
      .then((saved) => {
        if (!saved) throw new Error('Please sign in again to finish opting in.')
        sessionStorage.removeItem(INTENT_KEY)
        setCompleted(true)
        const next = new URL(window.location.href)
        next.searchParams.delete('action')
        router.replace(`${next.pathname}${next.search}`)
        router.refresh()
      })
      .catch((cause: unknown) => {
        setError(
          cause instanceof Error
            ? cause.message
            : 'Could not finish opting in. Please try again.',
        )
        setDialog(
          new URLSearchParams(window.location.search).get('findme') === '1',
        )
      })
      .finally(() => {
        inFlight.current = false
        setBusy(false)
      })
    // Resume once per OAuth return, never on a rerender or a query URL alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview.enabled, router])

  const thanked = completed || (preview.enabled && preview.optedIn)
  const showOpenInSafari =
    inTwitterIos && !preview.enabled && !confirmAfterReturn
  return (
    <OptInContext.Provider
      value={{
        open: (findMe = false) => {
          setError(null)
          setConfirmAfterReturn(false)
          setDialog(findMe)
        },
        confirm,
        busy,
        completed: thanked,
        error,
      }}
    >
      {thanked && (
        <div
          role="status"
          className="border-b bg-brand/10 px-4 py-3 text-center"
        >
          {THANKS}
        </div>
      )}
      {children}
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setDialog(null)
            setConfirmAfterReturn(false)
          }
        }}
      >
        <DialogContent>
          <DialogTitle>Opt in to Community Archive</DialogTitle>
          <DialogDescription asChild>
            <div>
              <OptInDisclosure />
            </div>
          </DialogDescription>
          <div className="flex items-start space-x-3 rounded-md border p-3">
            <Checkbox
              id={checkboxId}
              checked={agreed}
              onCheckedChange={(checked) => setAgreed(checked === true)}
              disabled={busy}
              className="mt-0.5"
            />
            <label
              htmlFor={checkboxId}
              className="cursor-pointer select-none text-sm leading-snug"
            >
              I agree to the{' '}
              <Link
                href={DATA_POLICY_PATH}
                target="_blank"
                rel="noopener noreferrer"
                className="text-brand underline hover:no-underline"
              >
                Data Policy
              </Link>
              .
            </label>
          </div>
          {confirmAfterReturn && (
            <p className="text-sm font-medium text-foreground">
              You&apos;re signed in — check the box and tap Opt In below to
              finish.
            </p>
          )}
          {showOpenInSafari && <OpenInSafariNotice />}
          {preview.enabled && (
            <p className="text-xs text-muted-foreground">
              Development simulation · no login or consent is saved
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <Button
            variant={showOpenInSafari ? 'outline' : 'default'}
            className={
              showOpenInSafari
                ? undefined
                : 'bg-brand text-brand-foreground hover:bg-brand/90'
            }
            disabled={busy || !agreed}
            onClick={() => void confirm(dialog === true)}
          >
            {busy
              ? 'Processing…'
              : showOpenInSafari
                ? 'Try signing in here anyway'
                : 'Opt In'}
          </Button>
        </DialogContent>
      </Dialog>
    </OptInContext.Provider>
  )
}
