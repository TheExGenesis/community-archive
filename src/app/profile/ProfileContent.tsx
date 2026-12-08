'use client'

import { CollectionPreferenceControl } from '@/components/CollectionPreferenceControl'
import { collectionPreferenceAvailable } from '@/lib/collectionPreference'
import { OwnTweetsPanel } from '@/app/settings/OwnTweetsPanel'
import { useRef, useState } from 'react'
import { User } from '@supabase/supabase-js'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { AlertCircle, Archive, Trash2, UserX, CheckCircle } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { createBrowserClient } from '@/utils/supabase'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar'
import { formatDistanceToNow } from 'date-fns'
import { deleteArchive } from '@/lib/db_insert'
import {
  ArchiveUploadDeleteError,
  deleteArchiveUpload,
} from '@/lib/archiveUploadApi'
import { getAccountIdentity } from '@/lib/twitterIdentity'
import { ArchiveUploadButton } from '@/components/ArchiveUploadButton'
import { capturePostHogEvent } from '@/lib/posthog'
import { updateOptIn } from '@/lib/optInApi'
import { deleteOwnArchiveFiles } from '@/lib/archiveStorageApi'
import { updateDownloadArchiveVisibility } from '@/app/user/[account_id]/actions'
import { OptInConsentDialog } from '@/components/OptInConsentDialog'
import { CURRENT_TERMS_VERSION } from '@/lib/terms'

interface ProfileContentProps {
  user: User
  accountId?: string | null
  initialDownloadArchiveVisible?: boolean
  initialOptInData: any
  archives: any[]
  initialTweets?: Array<{
    tweet_id: string
    created_at: string
    full_text: string
    favorite_count: number | null
    retweet_count: number | null
  }>
}

export default function ProfileContent({
  user,
  accountId = null,
  initialDownloadArchiveVisible = true,
  initialOptInData,
  archives,
  initialTweets,
}: ProfileContentProps) {
  const router = useRouter()
  const preferenceMutationInFlight = useRef(false)
  const [isPreferenceSaving, setIsPreferenceSaving] = useState(false)
  const [optInStatus, setOptInStatus] = useState(
    initialOptInData?.opted_in || false,
  )
  const [explicitOptOut, setExplicitOptOut] = useState(
    initialOptInData?.explicit_optout || false,
  )
  const [downloadArchiveVisible, setDownloadArchiveVisible] = useState(
    initialDownloadArchiveVisible,
  )
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [deletingArchive, setDeletingArchive] = useState<string | null>(null)
  const [deletingMode, setDeletingMode] = useState<
    'delete_only' | 'delete_and_opt_out' | null
  >(null)
  const [showDeleteAllDialog, setShowDeleteAllDialog] = useState(false)
  const [showOptOutDialog, setShowOptOutDialog] = useState(false)
  const [showOptInDialog, setShowOptInDialog] = useState(false)
  const [optInDialogError, setOptInDialogError] = useState<string | null>(null)
  const [optOutReason, setOptOutReason] = useState('')
  const [tweetsTabOpened, setTweetsTabOpened] = useState(false)
  const supabase = createBrowserClient()

  // From the server-verified user's Twitter/X identity or app_metadata, never
  // the client-writable user_metadata. Lowercase, like the storage folders.
  const { providerId: ownAccountId, username: twitterUsername } =
    getAccountIdentity(user)

  const beginPreferenceMutation = () => {
    if (preferenceMutationInFlight.current) return false

    preferenceMutationInFlight.current = true
    setIsPreferenceSaving(true)
    return true
  }

  const endPreferenceMutation = () => {
    preferenceMutationInFlight.current = false
    setIsPreferenceSaving(false)
  }

  const handleOptInToggle = async (checked: boolean) => {
    setError(null)
    setSuccess(null)

    if (checked) {
      setOptInDialogError(null)
      setShowOptInDialog(true)
      return
    }

    if (!beginPreferenceMutation()) return

    try {
      if (!twitterUsername) {
        throw new Error(
          'Twitter username not found. Please sign in with Twitter to manage opt-in settings.',
        )
      }

      await updateOptIn({
        username: twitterUsername,
        optedIn: false,
        termsVersion: CURRENT_TERMS_VERSION,
        consentSource: 'profile_settings',
      })

      setOptInStatus(false)
      setExplicitOptOut(false)
      setSuccess('Successfully opted out from tweet streaming')
      capturePostHogEvent('tweet_streaming_preference_updated', {
        opted_in: false,
      })

      await logUserAction('opt_out_streaming')

      // Skip router.refresh() — the only thing that changed is the optin row, and we
      // already updated the local state above. Refreshing here re-mounts the whole
      // server-rendered page, which the user perceives as a full reload.
    } catch (err: any) {
      setError(err.message || 'Failed to update opt-in status')
      setOptInStatus(true) // Revert on error
    } finally {
      endPreferenceMutation()
    }
  }

  const confirmOptIn = async () => {
    if (!beginPreferenceMutation()) return

    setOptInDialogError(null)
    setError(null)
    setSuccess(null)

    try {
      if (!twitterUsername) {
        throw new Error(
          'Twitter username not found. Please sign in with Twitter to manage opt-in settings.',
        )
      }

      await updateOptIn({
        username: twitterUsername,
        optedIn: true,
        termsAccepted: true,
        termsVersion: CURRENT_TERMS_VERSION,
        consentSource: 'profile_settings',
      })

      setOptInStatus(true)
      setExplicitOptOut(false)
      setShowOptInDialog(false)
      setSuccess('Successfully opted in to tweet streaming')
      capturePostHogEvent('tweet_streaming_preference_updated', {
        opted_in: true,
      })
      // Authoritative 'opt_in' consent row is recorded server-side by /api/opt-in.
    } catch (err: any) {
      const message = err.message || 'Failed to update opt-in status'
      setOptInDialogError(message)
      setError(message)
    } finally {
      endPreferenceMutation()
    }
  }

  const handleDownloadVisibility = async (checked: boolean) => {
    if (!accountId || !beginPreferenceMutation()) return
    setError(null)
    setSuccess(null)
    try {
      await updateDownloadArchiveVisibility(accountId, checked)
      setDownloadArchiveVisible(checked)
      setSuccess(
        checked
          ? 'Download Archive is visible on your public profile'
          : 'Download Archive is hidden from your public profile',
      )
    } catch (err: any) {
      setError(err.message || 'Failed to update profile visibility')
    } finally {
      endPreferenceMutation()
    }
  }

  // Best-effort append to the user action log. Never throws — logging failures
  // shouldn't break the user-facing action.
  const logUserAction = async (
    action_type: string,
    metadata?: Record<string, unknown>,
  ) => {
    try {
      const { error: logError } = await supabase
        .from('user_action_log')
        .insert({
          account_id: ownAccountId,
          user_id: user.id,
          action_type,
          // Cast through unknown — Record<string, unknown> is structurally compatible
          // with the recursive Json type Supabase generates but TS can't prove it.
          metadata: (metadata ?? null) as unknown as never,
        })
      if (logError) console.warn('user_action_log insert failed:', logError)
    } catch (err) {
      console.warn('user_action_log insert threw:', err)
    }
  }

  // Persists the explicit_optout flag on the optin table. Used by both the immediate
  // toggle-OFF path and the modal-confirmed toggle-ON-with-delete path.
  const persistOptOut = async (checked: boolean) => {
    if (!twitterUsername) {
      throw new Error(
        'Twitter username not found. Please sign in with Twitter to manage opt-in settings.',
      )
    }

    await updateOptIn({
      username: twitterUsername,
      optedIn: false,
      termsVersion: CURRENT_TERMS_VERSION,
      consentSource: 'profile_settings',
      explicitOptOut: checked,
      optOutReason: checked
        ? optOutReason.trim() ||
          'User explicitly opted out via profile settings'
        : null,
    })
  }

  // Toggle-ON opens a confirmation dialog (opt-out also deletes all data, mirroring
  // the standalone "Delete All Your Data" flow). Toggle-OFF removes the user from the
  // opt-out list without touching data.
  const handleExplicitOptOut = async (checked: boolean) => {
    setError(null)
    setSuccess(null)

    if (checked) {
      setOptOutReason('')
      setShowOptOutDialog(true)
      return
    }

    if (!beginPreferenceMutation()) return

    try {
      await persistOptOut(false)
      setExplicitOptOut(false)
      setSuccess('Removed from explicit opt-out list')
      await logUserAction('opt_out_removed')
      // No router.refresh — toggle state already updated locally.
    } catch (err: any) {
      setError(err.message || 'Failed to update opt-out status')
    } finally {
      endPreferenceMutation()
    }
  }

  // Confirmed from the opt-out modal: only add to the opt-out list, no delete.
  const confirmOptOutOnly = async () => {
    if (!beginPreferenceMutation()) return

    setError(null)
    setSuccess(null)

    try {
      await persistOptOut(true)
      setExplicitOptOut(true)
      setOptInStatus(false)
      setShowOptOutDialog(false)
      setSuccess('Added to explicit opt-out list')
      capturePostHogEvent('explicit_opt_out_confirmed', {
        delete_archives: false,
      })
      await logUserAction('opt_out_only')
      // No router.refresh — toggle state already updated locally.
    } catch (err: any) {
      setError(err.message || 'Failed to opt out')
    } finally {
      endPreferenceMutation()
    }
  }

  // Confirmed from the opt-out modal: persist the hard opt-out before deletion
  // so a partial deletion failure can never leave scraping enabled.
  const confirmOptOutAndDelete = async () => {
    if (!ownAccountId) {
      setError('Unable to identify user account')
      return
    }

    setDeletingArchive('all')
    setError(null)
    setSuccess(null)

    let optOutSaved = false
    try {
      await persistOptOut(true)
      optOutSaved = true
      setExplicitOptOut(true)
      setOptInStatus(false)

      // persistOptOut() is serviced by the privileged API; the database policy
      // trigger has already synchronously replaced authored rows with tombstones.
      await deleteOwnArchiveFiles()

      setShowOptOutDialog(false)
      setSuccess('Data deleted and added to explicit opt-out list')
      capturePostHogEvent('explicit_opt_out_confirmed', {
        delete_archives: true,
      })
      await logUserAction('opt_out_and_delete')
      router.refresh()
    } catch (err: any) {
      setError(
        optOutSaved
          ? `Opt-out saved and scraping blocked, but data deletion failed: ${err.message || 'unknown error'}`
          : err.message || 'Failed to opt out and delete data',
      )
    } finally {
      setDeletingArchive(null)
    }
  }

  const handleDeleteArchive = async (archiveId: number) => {
    if (
      !confirm(
        'Are you sure you want to delete this archive? This action cannot be undone.',
      )
    ) {
      return
    }

    if (!ownAccountId) {
      setError('Unable to identify user account')
      return
    }

    setDeletingArchive(String(archiveId))
    setError(null)
    setSuccess(null)

    try {
      // The server derives the owner from the session and also removes the
      // upload's raw archive file.
      await deleteArchiveUpload(archiveId)

      setSuccess('Archive deleted successfully')
      capturePostHogEvent('archive_deleted')
      await logUserAction('delete_archive', { archive_upload_id: archiveId })
      router.refresh()
    } catch (err: any) {
      setError(err.message || 'Failed to delete archive')
      if (err instanceof ArchiveUploadDeleteError && err.archiveDeleted) {
        router.refresh()
      }
    } finally {
      setDeletingArchive(null)
    }
  }

  const handleDeleteAllArchives = async (alsoOptOut = false) => {
    if (!ownAccountId) {
      setError('Unable to identify user account')
      return
    }

    setDeletingArchive('all')
    setDeletingMode(alsoOptOut ? 'delete_and_opt_out' : 'delete_only')
    setError(null)
    setSuccess(null)

    let optOutSaved = false
    try {
      if (alsoOptOut) {
        // Persist explicit opt-out first so scraping is blocked immediately even
        // if storage cleanup fails; the DB policy trigger also tombstones rows.
        await persistOptOut(true)
        optOutSaved = true
        setExplicitOptOut(true)
        setOptInStatus(false)
        await deleteOwnArchiveFiles()

        setShowDeleteAllDialog(false)
        setSuccess('Data deleted and added to explicit opt-out list')
        capturePostHogEvent('explicit_opt_out_confirmed', {
          delete_archives: true,
        })
        await logUserAction('opt_out_and_delete')
        router.refresh()
        return
      }

      await deleteArchive(supabase, ownAccountId)
      await deleteOwnArchiveFiles()

      setShowDeleteAllDialog(false)
      setSuccess('All data deleted successfully')
      capturePostHogEvent('all_archives_deleted')
      await logUserAction('delete_all_archives')
      router.refresh()
    } catch (err: any) {
      setError(
        optOutSaved
          ? `Opt-out saved and scraping blocked, but data deletion failed: ${err.message || 'unknown error'}`
          : err.message || 'Failed to delete data',
      )
    } finally {
      setDeletingArchive(null)
      setDeletingMode(null)
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">Settings</CardTitle>
          <CardDescription>
            Manage your account settings, privacy preferences, and archived data
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <div className="flex items-center space-x-2">
              <Label htmlFor="email">Email:</Label>
              <span className="text-muted-foreground">
                {user.email || 'Not provided by X'}
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      <Tabs
        defaultValue="privacy"
        className="w-full"
        onValueChange={(tab) => {
          capturePostHogEvent('settings_tab_selected', { tab })
          if (tab === 'tweets') setTweetsTabOpened(true)
        }}
      >
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="privacy">Privacy Settings</TabsTrigger>
          <TabsTrigger value="archives">My Archives</TabsTrigger>
          <TabsTrigger value="tweets">My Tweets</TabsTrigger>
        </TabsList>

        <TabsContent value="privacy" className="space-y-4">
          <Card>
            <CardHeader className="space-y-1.5">
              <CardTitle>Profile controls</CardTitle>
              <CardDescription>
                Choose which controls you see on your profile
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <Label htmlFor="download-archive-visible">
                    Show Download Archive
                  </Label>
                  <div className="text-sm text-muted-foreground">
                    Only you can see and use this button. Turn it off to hide it
                    when viewing your own profile.
                  </div>
                </div>
                <Switch
                  id="download-archive-visible"
                  checked={downloadArchiveVisible}
                  onCheckedChange={handleDownloadVisibility}
                  disabled={isPreferenceSaving || !accountId}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="space-y-1.5">
              <CardTitle>Tweet Streaming Settings</CardTitle>
              <CardDescription>
                Control how your tweets are collected and stored
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {collectionPreferenceAvailable && (
                <CollectionPreferenceControl
                  disabled={isPreferenceSaving || explicitOptOut}
                />
              )}
              {(!collectionPreferenceAvailable || archives.length === 0) && (
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor="opt-in">
                      {collectionPreferenceAvailable
                        ? 'Join without uploading an archive'
                        : 'Opt-in to Tweet Streaming'}
                    </Label>
                    <div className="text-sm text-muted-foreground">
                      {collectionPreferenceAvailable
                        ? 'Join the archive community. Automatic collection follows the setting above.'
                        : 'Allow your public tweets to be automatically archived'}
                    </div>
                  </div>
                  <Switch
                    id="opt-in"
                    checked={optInStatus && !explicitOptOut}
                    onCheckedChange={handleOptInToggle}
                    disabled={isPreferenceSaving || explicitOptOut}
                  />
                </div>
              )}

              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label htmlFor="opt-out" className="flex items-center gap-2">
                    Explicit Opt-Out
                    <UserX className="h-4 w-4 text-destructive" />
                  </Label>
                  <div className="text-sm text-muted-foreground">
                    Permanently exclude your tweets from any collection
                  </div>
                </div>
                <Switch
                  id="opt-out"
                  checked={explicitOptOut}
                  onCheckedChange={handleExplicitOptOut}
                  disabled={isPreferenceSaving}
                  className="data-[state=checked]:bg-destructive"
                />
              </div>

              {explicitOptOut && (
                <Alert>
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>
                    You are on the explicit opt-out list. Your tweets will not
                    be collected through any automated means.
                  </AlertDescription>
                </Alert>
              )}

              {!collectionPreferenceAvailable &&
                optInStatus &&
                !explicitOptOut && (
                  <Alert>
                    <CheckCircle className="h-4 w-4 text-green-600" />
                    <AlertDescription>
                      You have opted in to tweet streaming. Your public tweets
                      may be archived for historical and research purposes.
                    </AlertDescription>
                  </Alert>
                )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="archives" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between space-y-0">
              <div className="space-y-1.5">
                <CardTitle>Your Archives</CardTitle>
                <CardDescription>
                  Manage your uploaded Twitter archives
                </CardDescription>
              </div>
              {archives?.length > 0 && (
                <ArchiveUploadButton
                  variant="outline"
                  size="sm"
                  className="gap-2"
                >
                  New Upload
                </ArchiveUploadButton>
              )}
            </CardHeader>
            <CardContent>
              {archives.length === 0 ? (
                <div className="py-8 text-center text-muted-foreground">
                  <Archive className="mx-auto mb-3 h-12 w-12 opacity-50" />
                  <p>You haven&apos;t uploaded any archives yet</p>
                  <ArchiveUploadButton variant="outline" className="mt-4 gap-2">
                    Upload Archive
                  </ArchiveUploadButton>
                </div>
              ) : (
                <div className="space-y-4">
                  {archives.map((archive) => {
                    const account = archive.accounts
                    const avatarUrl =
                      account?.profile?.[0]?.avatar_media_url ||
                      account?.profile?.avatar_media_url
                    return (
                      <div
                        key={archive.id}
                        className="flex items-center justify-between rounded-lg border p-4"
                      >
                        <div className="flex items-center space-x-4">
                          <Avatar>
                            <AvatarImage
                              src={avatarUrl}
                              alt={account?.account_display_name}
                            />
                            <AvatarFallback>
                              {account?.account_display_name?.[0] || 'A'}
                            </AvatarFallback>
                          </Avatar>
                          <div>
                            <p className="font-medium">
                              @{account?.username || 'unknown'}
                            </p>
                            <p className="text-sm text-muted-foreground">
                              {account?.num_tweets || 0} tweets • Uploaded{' '}
                              {formatDistanceToNow(
                                new Date(archive.created_at),
                                {
                                  addSuffix: true,
                                },
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              🌐 Public
                            </p>
                          </div>
                        </div>
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => handleDeleteArchive(archive.id)}
                          disabled={deletingArchive !== null}
                        >
                          <Trash2 className="mr-2 h-4 w-4" />
                          {deletingArchive === String(archive.id)
                            ? 'Deleting...'
                            : 'Delete'}
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )}

              <div className="border-t pt-4">
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => setShowDeleteAllDialog(true)}
                  disabled={deletingArchive !== null}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Delete All Your Data
                </Button>
                <p className="mt-1 text-xs text-muted-foreground">
                  Remove all archives, tweets, likes, followers, and profile
                  data — including data from the scraper/extension.
                </p>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Stays mounted after first open so searches survive tab switches. */}
        <TabsContent
          value="tweets"
          forceMount
          className="space-y-4 data-[state=inactive]:hidden"
        >
          {tweetsTabOpened && (
            <OwnTweetsPanel
              initialTweets={initialTweets}
              logUserAction={logUserAction}
            />
          )}
        </TabsContent>
      </Tabs>

      {/* Dialogs live outside <Tabs> so the Opt-Out switch on the Privacy tab and the
          Delete All button on the Archives tab can both open them regardless of which
          TabsContent is currently mounted (Radix tabs lazy-mount their children). */}
      <Dialog open={showDeleteAllDialog} onOpenChange={setShowDeleteAllDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete All Your Data</DialogTitle>
            <DialogDescription>
              This will permanently delete <strong>all</strong> of your data
              from the Community Archive:
            </DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-1 pl-6 text-sm text-muted-foreground">
            <li>All uploaded archives (including raw archive files in storage)</li>
            <li>All tweets, likes, followers, and following data</li>
            <li>Profile information</li>
            <li>Data added by the scraper or browser extension</li>
          </ul>
          <p className="text-sm font-medium text-destructive">
            This action is irreversible.
          </p>
          {explicitOptOut ? (
            <p className="text-sm text-muted-foreground">
              You are already on the explicit opt-out list, so future public
              tweets will not be collected.
            </p>
          ) : (
            <div className="space-y-3 rounded-md border p-3 text-sm text-muted-foreground">
              <p className="font-medium text-foreground">
                Do you also want to opt out of future collection?
              </p>
              <p>
                Deleting existing data alone does not opt you out. If you stay
                opted in, future public tweets may still be collected
                automatically.
              </p>
              <div>
                <p className="font-medium text-foreground">
                  Delete &amp; opt out
                </p>
                <p>
                  Permanently delete all existing data and add you to the
                  explicit opt-out list so future public tweets are not
                  collected.
                </p>
              </div>
              <div>
                <p className="font-medium text-foreground">Delete data only</p>
                <p>
                  Permanently delete all existing data, but keep your current
                  privacy preferences.
                </p>
              </div>
            </div>
          )}
          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="outline"
              onClick={() => setShowDeleteAllDialog(false)}
              disabled={deletingArchive === 'all'}
            >
              Cancel
            </Button>
            {explicitOptOut ? (
              <Button
                variant="destructive"
                onClick={() => handleDeleteAllArchives(false)}
                disabled={deletingArchive === 'all'}
              >
                {deletingArchive === 'all'
                  ? 'Deleting...'
                  : 'Delete Everything'}
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  onClick={() => handleDeleteAllArchives(false)}
                  disabled={deletingArchive === 'all'}
                >
                  {deletingMode === 'delete_only'
                    ? 'Deleting...'
                    : 'Delete data only'}
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => handleDeleteAllArchives(true)}
                  disabled={deletingArchive === 'all'}
                >
                  {deletingMode === 'delete_and_opt_out'
                    ? 'Deleting...'
                    : 'Delete & opt out'}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showOptOutDialog} onOpenChange={setShowOptOutDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Explicit Opt-Out</DialogTitle>
            <DialogDescription>
              Opting out adds you to the explicit opt-out list so future
              collection (including scraper/extension data) is prevented. You
              can choose whether to also delete the data already on file.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm text-muted-foreground">
            <div>
              <p className="font-medium text-foreground">Opt out only</p>
              <p>
                Add you to the opt-out list. Existing archives, tweets, and
                profile data stay where they are.
              </p>
            </div>
            <div>
              <p className="font-medium text-foreground">
                Opt out and delete everything
              </p>
              <p>
                Also permanently delete all your archives, tweets, likes,
                followers/following, profile, and any scraper/extension data.
                This part is irreversible.
              </p>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="opt-out-reason">
              Why are you opting out? (optional)
            </Label>
            <Textarea
              id="opt-out-reason"
              value={optOutReason}
              onChange={(event) => setOptOutReason(event.target.value)}
              maxLength={1000}
              rows={3}
              disabled={isPreferenceSaving || deletingArchive === 'all'}
              placeholder="Anything you’d like us to know"
            />
            <p className="text-xs text-muted-foreground">
              You can leave this blank and still opt out.
            </p>
          </div>
          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="outline"
              onClick={() => setShowOptOutDialog(false)}
            >
              Cancel
            </Button>
            <Button
              variant="secondary"
              onClick={confirmOptOutOnly}
              disabled={isPreferenceSaving || deletingArchive === 'all'}
            >
              {isPreferenceSaving ? 'Opting out...' : 'Opt out only'}
            </Button>
            <Button
              variant="destructive"
              onClick={confirmOptOutAndDelete}
              disabled={deletingArchive === 'all'}
            >
              {deletingArchive === 'all'
                ? 'Deleting...'
                : 'Opt out and delete everything'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <OptInConsentDialog
        isOpen={showOptInDialog}
        onOpenChange={(open) => {
          setShowOptInDialog(open)
          if (!open) setOptInDialogError(null)
        }}
        onConfirm={confirmOptIn}
        isLoading={isPreferenceSaving}
        error={optInDialogError}
      />

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {success && (
        <Alert>
          <CheckCircle className="h-4 w-4 text-green-600" />
          <AlertDescription>{success}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}
