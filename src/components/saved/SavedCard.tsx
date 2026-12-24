'use client'

import { PiBookmarkSimpleFill, PiHeartFill } from 'react-icons/pi'
import { TweetCard } from '@/components/TweetCard'
import type { SavedItem } from '@/lib/saved/contract'
import { formatSavedDate, savedItemLabel, toPortalTweet } from './state'

export function SavedCard({
  item,
  highlightQuery,
  onNavigate,
}: {
  item: SavedItem
  highlightQuery?: string
  onNavigate?: () => void
}) {
  if (!item.card) return null
  const label = savedItemLabel(item)
  const dateParts: string[] = []
  if (item.liked && item.likedAt) {
    dateParts.push(`Liked ${formatSavedDate(item.likedAt)}`)
  }
  if (item.bookmarked && item.bookmarkedAt) {
    dateParts.push(`Bookmarked ${formatSavedDate(item.bookmarkedAt)}`)
  }

  return (
    <div
      data-testid={`saved-card-${item.tweetId}`}
      onClickCapture={(event) => {
        const target = event.target as HTMLElement | null
        if (target?.closest('a[href^="/tweets/"]')) {
          onNavigate?.()
        }
      }}
      className="overflow-hidden rounded-lg border border-border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-4 py-2 text-[11.5px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
          {item.liked ? (
            <PiHeartFill
              className="h-3.5 w-3.5 text-brand"
              aria-hidden="true"
            />
          ) : null}
          {item.bookmarked ? (
            <PiBookmarkSimpleFill
              className="h-3.5 w-3.5 text-brand"
              aria-hidden="true"
            />
          ) : null}
          <span>{label}</span>
        </span>
        <span suppressHydrationWarning>
          {dateParts.length > 0 ? dateParts.join(' · ') : 'Save date unknown'}
        </span>
      </div>
      <TweetCard
        tweet={toPortalTweet(item.card)}
        highlightQuery={highlightQuery}
        showDate
        showExternalLink
        showLinkPreviews={false}
        origin="saved"
        returnTo="/me/saved"
      />
    </div>
  )
}
