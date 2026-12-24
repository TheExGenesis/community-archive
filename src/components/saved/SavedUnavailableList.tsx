'use client'

import { PiArrowSquareOut, PiBookmarkSimpleFill, PiHeartFill } from 'react-icons/pi'
import type { SavedItem } from '@/lib/saved/contract'
import { formatSavedDate, savedItemLabel } from './state'

export function SavedUnavailableList({ items }: { items: SavedItem[] }) {
  return (
    <div className="space-y-3">
      <p className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
        These tweet IDs are in your saved collection, but no full card is
        currently available. Community Archive does not infer whether an item
        was deleted, protected, opted out, or simply absent, and never
        reconstructs suppressed text.
      </p>
      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          No unavailable saved items.
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {items.map((item) => {
            const label = savedItemLabel(item)
            const dateParts: string[] = []
            if (item.liked && item.likedAt) {
              dateParts.push(`Liked ${formatSavedDate(item.likedAt)}`)
            }
            if (item.bookmarked && item.bookmarkedAt) {
              dateParts.push(`Bookmarked ${formatSavedDate(item.bookmarkedAt)}`)
            }
            return (
              <li
                key={item.tweetId}
                data-testid={`saved-unavailable-${item.tweetId}`}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1 font-semibold text-foreground">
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
                    <span aria-hidden="true">·</span>
                    <span suppressHydrationWarning>
                      {dateParts.length > 0
                        ? dateParts.join(' · ')
                        : 'Save date unknown'}
                    </span>
                  </div>
                  <div className="font-mono text-xs text-muted-foreground">
                    Tweet ID {item.tweetId}
                  </div>
                </div>
                <a
                  href={`https://x.com/i/web/status/${encodeURIComponent(item.tweetId)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <span>Check on X</span>
                  <PiArrowSquareOut className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
