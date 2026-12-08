'use client'

import { useState, useEffect, useId } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { Progress } from '@/components/ui/progress'
import { Input } from '@/components/ui/input'
import { ChevronDown, ChevronUp, Info } from 'lucide-react'
import Link from 'next/link'
import { format, parse } from 'date-fns'
import { ArchiveStats, FileUploadDialogProps, UploadOptions } from '@/lib/types'
import { uploadArchive } from '@/lib/upload-archive/uploadArchive'
import { calculateArchiveStats } from '@/lib/upload-archive/calculateArchiveStats'
import { applyOptionsToArchive } from '@/lib/upload-archive/applyOptionsToArchive'
import {
  collectionPreferenceAvailable,
  loadCollectionPreference,
  saveCollectionPreference,
} from '@/lib/collectionPreference'
import { capturePostHogEvent } from '@/lib/posthog'
import { CURRENT_TERMS_VERSION, DATA_POLICY_PATH } from '@/lib/terms'

interface FileUploadDialogState {
  showAdvancedOptions: boolean
  uploadLikes: boolean
  uploadStatus: 'not_started' | 'uploading' | 'completed'
  progress: { phase: string; percent: number | null } | null
  uploadedStats: {
    uploadedTweets: number
    uploadedLikes: number
    uploadTime: string
  } | null
  error: string | null
}

const initialState: FileUploadDialogState = {
  showAdvancedOptions: false,
  uploadLikes: true,
  uploadStatus: 'not_started',
  progress: null,
  uploadedStats: null,
  error: null,
}

export function FileUploadDialog({
  supabase,
  isOpen,
  onClose,
  archive,
}: FileUploadDialogProps) {
  const [collectionEnabled, setCollectionEnabled] = useState(false)
  const [collectionLoaded, setCollectionLoaded] = useState(
    !collectionPreferenceAvailable,
  )
  const [collectionError, setCollectionError] = useState<string | null>(null)
  useEffect(() => {
    if (!collectionPreferenceAvailable || !isOpen) return
    let active = true
    setCollectionLoaded(false)
    setCollectionError(null)
    loadCollectionPreference()
      .then((preference) => {
        if (!active) return
        if (preference.accountId !== archive.account[0].account.accountId) {
          throw new Error(
            'The archive must belong to your signed-in X account.',
          )
        }
        setCollectionEnabled(preference.uploadEnabled)
        setCollectionLoaded(true)
      })
      .catch(() => {
        if (active)
          setCollectionError(
            'Could not load collection settings. Close this dialog and try again.',
          )
      })
    return () => {
      active = false
    }
  }, [isOpen, archive])
  const [state, setState] = useState<FileUploadDialogState>(initialState)
  const [agreedToPolicy, setAgreedToPolicy] = useState(false)
  const policyCheckboxId = useId()
  const [archiveStats, setArchiveStats] = useState<ArchiveStats>(() =>
    calculateArchiveStats(archive),
  )
  const [dateRange, setDateRange] = useState({
    start: new Date(archiveStats.earliestTweetDate),
    end: new Date(archiveStats.latestTweetDate),
  })
  const [dateInputs, setDateInputs] = useState({
    start: format(dateRange.start, 'yyyy-MM-dd'),
    end: format(dateRange.end, 'yyyy-MM-dd'),
  })

  useEffect(() => {
    const newStats = calculateArchiveStats(archive)
    setArchiveStats(newStats)
    setDateRange({
      start: new Date(newStats.earliestTweetDate),
      end: new Date(newStats.latestTweetDate),
    })
    setDateInputs({
      start: format(new Date(newStats.earliestTweetDate), 'yyyy-MM-dd'),
      end: format(new Date(newStats.latestTweetDate), 'yyyy-MM-dd'),
    })
  }, [archive])

  const handleDateInputChange =
    (type: 'start' | 'end') => (event: React.ChangeEvent<HTMLInputElement>) => {
      const newValue = event.target.value
      setDateInputs((prev) => ({ ...prev, [type]: newValue }))
      const parsedDate = parse(newValue, 'yyyy-MM-dd', new Date())
      if (!isNaN(parsedDate.getTime())) {
        setDateRange((prev) => ({ ...prev, [type]: parsedDate }))
      }
    }

  const handleUpload = async () => {
    if (!collectionLoaded || !agreedToPolicy) return
    setState((prev) => ({ ...prev, uploadStatus: 'uploading', error: null }))
    const options: UploadOptions = {
      keepPrivate: false,
      uploadLikes: state.uploadLikes,
      startDate: dateRange.start,
      endDate: dateRange.end,
    }

    const archiveWithOptions = applyOptionsToArchive(archive, options)

    capturePostHogEvent('archive_upload_started', {
      includes_likes: options.uploadLikes,
      date_filter_applied:
        dateInputs.start !==
          format(new Date(archiveStats.earliestTweetDate), 'yyyy-MM-dd') ||
        dateInputs.end !==
          format(new Date(archiveStats.latestTweetDate), 'yyyy-MM-dd'),
    })

    try {
      if (collectionPreferenceAvailable) {
        await saveCollectionPreference(
          archive.account[0].account.accountId,
          collectionEnabled,
        )
      }
      const filteredStats = calculateArchiveStats(archiveWithOptions)
      await uploadArchive(
        supabase,
        (progressUpdate) =>
          setState((prev) => ({ ...prev, progress: progressUpdate })),
        archiveWithOptions,
      )
      // Record consent paper trail in user_action_log (best-effort so a log
      // hiccup never obscures an already-completed archive upload).
      try {
        if (supabase?.auth?.getUser && supabase?.from) {
          const {
            data: { user },
          } = await supabase.auth.getUser()
          const accountId =
            archiveWithOptions.account?.[0]?.account?.accountId ?? null
          const { error: logError } = await supabase
            .from('user_action_log')
            .insert({
              account_id: accountId,
              user_id: user?.id ?? null,
              action_type: 'archive_upload_consent',
              metadata: {
                username: archiveStats.username,
                terms_version: CURRENT_TERMS_VERSION,
                terms_accepted: true,
                accepted_at: new Date().toISOString(),
                upload_likes: state.uploadLikes,
                start_date: dateRange.start.toISOString(),
                end_date: dateRange.end.toISOString(),
                tweet_count: filteredStats.tweetCount,
                likes_count: state.uploadLikes ? filteredStats.likesCount : 0,
              } as unknown as never,
            })
          if (logError) {
            console.warn('archive_upload_consent log failed:', logError)
          }
        }
      } catch (logErr) {
        console.warn('archive_upload_consent log threw:', logErr)
      }
      const stats = {
        uploadedTweets: filteredStats.tweetCount,
        uploadedLikes: state.uploadLikes ? filteredStats.likesCount : 0,
        uploadTime: new Date().toLocaleString(),
      }
      setState((prev) => ({
        ...prev,
        uploadedStats: stats,
        uploadStatus: 'completed',
      }))
      capturePostHogEvent('archive_upload_completed', {
        uploaded_tweet_count: stats.uploadedTweets,
        uploaded_like_count: stats.uploadedLikes,
        includes_likes: options.uploadLikes,
      })
      console.log('Upload successful')
    } catch (error) {
      capturePostHogEvent('archive_upload_failed', {
        error_category: 'upload_failed',
      })
      console.error('Upload failed:', error)
      setState((prev) => ({
        ...prev,
        error: error instanceof Error ? error.message : String(error),
        uploadStatus: 'not_started',
      }))
    }
  }

  const resetDialog = () => {
    setState(initialState)
    setAgreedToPolicy(false)
    onClose()
  }

  return (
    <Dialog open={isOpen} onOpenChange={resetDialog}>
      <DialogContent
        className="sm:max-w-[425px]"
        onInteractOutside={(event) => {
          event.preventDefault()
        }}
        onEscapeKeyDown={(event) => {
          event.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {state.uploadStatus === 'uploading'
              ? 'Upload in progress'
              : state.uploadStatus === 'completed'
                ? 'Upload Successful'
                : state.error
                  ? 'Upload Error'
                  : 'Upload Confirmation'}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {state.uploadStatus === 'uploading'
              ? 'Your archive is being transferred. Keep this window open.'
              : state.uploadStatus === 'completed'
                ? 'Your archive upload finished successfully.'
                : state.error
                  ? 'The archive upload could not be completed.'
                  : 'Review your archive details and choose what to upload.'}
          </DialogDescription>
        </DialogHeader>
        {state.error ? (
          <div className="grid gap-4 py-4">
            <p className="mb-2 text-sm text-red-600">
              Sorry, there was an error:
            </p>
            <pre className="whitespace-pre-wrap break-words rounded bg-muted p-2 font-mono text-sm text-foreground dark:bg-muted dark:text-foreground">
              {state.error}
            </pre>
          </div>
        ) : state.uploadStatus === 'not_started' ? (
          <div className="grid gap-4 py-4">
            {/* Display Archive Statistics */}
            <div className="mb-4 grid grid-cols-2 gap-2 text-sm">
              <div className="text-muted-foreground">Username</div>
              <div>{archiveStats.username}</div>
              <div className="text-muted-foreground">Display Name</div>
              <div>{archiveStats.accountDisplayName}</div>
              <div className="text-muted-foreground">Total Tweets</div>
              <div>{archiveStats.tweetCount.toLocaleString()}</div>
              <div className="text-muted-foreground">Total Likes</div>
              <div>{archiveStats.likesCount.toLocaleString()}</div>
              <div className="text-muted-foreground">Followers</div>
              <div>{archiveStats.followerCount.toLocaleString()}</div>
              <div className="text-muted-foreground">Date Range</div>
              <div>
                {new Date(archiveStats.earliestTweetDate).toLocaleDateString()}{' '}
                - {new Date(archiveStats.latestTweetDate).toLocaleDateString()}
              </div>
            </div>

            {/* Circle Tweet Warning */}
            {new Date(archiveStats.earliestTweetDate) <
              new Date('2023-10-31') && (
              <div className="my-2 rounded border border-yellow-400 bg-yellow-100 p-3 text-yellow-700 dark:border-yellow-700 dark:bg-yellow-900 dark:text-yellow-200">
                <p className="font-bold">
                  Important Notice Regarding Twitter Circle Tweets:
                </p>
                <p className="text-sm">
                  Your archive includes tweets from before October 31, 2023. We
                  do not currently detect or filter out Twitter Circle tweets
                  and do not have firm plans to — any Circle tweets in this
                  archive will be published publicly. If you don&apos;t want
                  Circle tweets included, cancel and{' '}
                  <Link href="/opt-in" className="font-medium underline">
                    opt in
                  </Link>{' '}
                  instead (opt-in only collects public tweets).
                </p>
              </div>
            )}

            {collectionPreferenceAvailable && (
              <div className="space-y-2">
                <Label htmlFor="upload-collection">
                  Collection after this upload
                </Label>
                <select
                  id="upload-collection"
                  className="w-full rounded border bg-background p-2"
                  disabled={!collectionLoaded}
                  value={collectionEnabled ? 'ongoing' : 'archive-only'}
                  onChange={(event) =>
                    setCollectionEnabled(event.target.value === 'ongoing')
                  }
                >
                  <option value="archive-only">Archive only</option>
                  <option value="ongoing">Archive + ongoing collection</option>
                </select>
                <p className="text-sm text-muted-foreground">
                  Archive only keeps your upload public without collecting more
                  tweets through our crawler or browser extension. Deleting
                  tweets on X does not delete them here. You can change this in
                  Settings.
                </p>
                {!collectionLoaded && !collectionError && (
                  <p role="status">Loading collection settings…</p>
                )}
                {collectionError && (
                  <p role="alert" className="text-sm text-red-600">
                    {collectionError}
                  </p>
                )}
              </div>
            )}
            {/* Advanced Options */}
            <div className="mt-6">
              <Button
                variant="outline"
                onClick={() =>
                  setState((prev) => ({
                    ...prev,
                    showAdvancedOptions: !prev.showAdvancedOptions,
                  }))
                }
                className="w-full justify-between"
              >
                Advanced Options
                {state.showAdvancedOptions ? (
                  <ChevronUp className="ml-2 h-4 w-4" />
                ) : (
                  <ChevronDown className="ml-2 h-4 w-4" />
                )}
              </Button>
              {state.showAdvancedOptions && (
                <div className="mt-4 space-y-4 border-t pt-4">
                  <TooltipProvider>
                    <div className="flex items-center justify-between">
                      <Label
                        htmlFor="upload-likes"
                        className="flex items-center"
                      >
                        <span>Upload Likes</span>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Info className="ml-1 h-4 w-4 cursor-pointer text-muted-foreground hover:text-primary" />
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>Upload likes and liked tweets.</p>
                          </TooltipContent>
                        </Tooltip>
                      </Label>
                      <Switch
                        id="upload-likes"
                        checked={state.uploadLikes}
                        onCheckedChange={(checked: boolean) =>
                          setState((prev) => ({
                            ...prev,
                            uploadLikes: checked,
                          }))
                        }
                      />
                    </div>
                    <div className="mt-4 flex flex-col space-y-2">
                      <Label className="flex items-center">
                        <span>Filter Tweets by Date</span>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Info className="ml-1 h-4 w-4 cursor-pointer text-muted-foreground hover:text-primary" />
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>
                              Select a date range to filter tweets for upload
                            </p>
                          </TooltipContent>
                        </Tooltip>
                      </Label>
                      <div className="flex items-center space-x-4">
                        <div className="flex flex-col">
                          <Label htmlFor="start-date" className="mb-1 text-sm">
                            Start Date
                          </Label>
                          <Input
                            id="start-date"
                            type="date"
                            value={dateInputs.start}
                            onChange={handleDateInputChange('start')}
                            className="w-[150px]"
                          />
                        </div>
                        <div className="flex flex-col">
                          <Label htmlFor="end-date" className="mb-1 text-sm">
                            End Date
                          </Label>
                          <Input
                            id="end-date"
                            type="date"
                            value={dateInputs.end}
                            onChange={handleDateInputChange('end')}
                            className="w-[150px]"
                          />
                        </div>
                      </div>
                    </div>
                  </TooltipProvider>
                </div>
              )}
            </div>

            {/* Data Policy Consent */}
            <div className="mt-4 space-y-2 rounded-md border p-3 text-sm">
              <p className="text-xs text-muted-foreground">
                Uploading adds your selected archive data to our public
                database, API, and bulk downloads, and you can delete your data
                or opt out at any time.
              </p>
              <div className="flex items-start space-x-2.5 pt-1">
                <Checkbox
                  id={policyCheckboxId}
                  checked={agreedToPolicy}
                  onCheckedChange={(checked) =>
                    setAgreedToPolicy(checked === true)
                  }
                  className="mt-0.5"
                />
                <label
                  htmlFor={policyCheckboxId}
                  className="cursor-pointer select-none text-sm leading-snug"
                >
                  I agree to the{' '}
                  <Link
                    href={DATA_POLICY_PATH}
                    className="text-brand underline hover:no-underline"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Data Policy
                  </Link>
                  .
                </label>
              </div>
            </div>
          </div>
        ) : state.uploadStatus === 'uploading' ? (
          <div className="grid gap-4 py-4">
            {state.progress && (
              <div>
                <p className="mb-1">
                  {state.progress.phase}
                  {state.progress.percent !== null &&
                    `: ${state.progress.percent.toFixed(2)}%`}
                </p>
                {state.progress.percent !== null && (
                  <Progress value={state.progress.percent} className="w-full" />
                )}
              </div>
            )}
          </div>
        ) : state.uploadStatus === 'completed' && state.uploadedStats ? (
          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <p className="text-sm text-green-600">We got your archive!</p>
              <p className="text-sm text-muted-foreground">
                Thank you for helping preserve the community. Your archive is
                being processed; you can check its status in Settings.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 text-sm font-medium text-brand">
              <Link href="/settings" onClick={onClose}>
                Check upload status
              </Link>
              <Link href="/bangers?period=week" onClick={onClose}>
                Explore recent Bangers
              </Link>
              <Link href="/docs#examples" onClick={onClose}>
                What can I do with the archive?
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="text-muted-foreground">Submitted Tweets</div>
              <div>{state.uploadedStats.uploadedTweets.toLocaleString()}</div>
              {state.uploadLikes && (
                <>
                  <div className="text-muted-foreground">Uploaded Likes</div>
                  <div>
                    {state.uploadedStats.uploadedLikes.toLocaleString()}
                  </div>
                </>
              )}
              <div className="text-muted-foreground">Upload Time</div>
              <div>{state.uploadedStats.uploadTime}</div>
            </div>
          </div>
        ) : null}

        <DialogFooter>
          {state.uploadStatus === 'not_started' && (
            <>
              <Button variant="outline" onClick={resetDialog}>
                Cancel
              </Button>
              <Button
                onClick={handleUpload}
                disabled={!collectionLoaded || !agreedToPolicy}
              >
                Upload
              </Button>
            </>
          )}
          {state.uploadStatus === 'uploading' && (
            <Button variant="outline" onClick={resetDialog}>
              Cancel
            </Button>
          )}
          {(state.uploadStatus === 'completed' || state.error) && (
            <Button onClick={resetDialog}>Close</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
