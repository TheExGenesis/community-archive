'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import { TweetLikeButton } from '@/components/TweetLikeButton'
import { PiArrowSquareOut, PiHeart, PiQuotes, PiRepeat } from 'react-icons/pi'
import AnimatedGif from '@/components/AnimatedGif'
import ImageLightbox, { type LightboxImage } from '@/components/ImageLightbox'
import {
  MAX_VISIBLE_MEDIA,
  MediaOverflowBadge,
  overflowLabel,
} from '@/components/MediaOverflowBadge'
import { TweetAvatar } from '@/components/TweetAvatar'
import { ProfileHoverCard } from '@/components/agentSearch/ProfilePreview'
import { personOfTweet } from '@/components/agentSearch/profileLinks'
export { TweetAvatar, avatarHue } from '@/components/TweetAvatar'
import {
  tweetPermalinkHref,
  userProfileHref,
  type TweetOrigin,
} from '@/lib/navigation'
import { HighlightedText } from '@/components/HighlightedText'
import { decodeTweetText } from '@/lib/tweetText'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  PortalMedia,
  PortalQuotedTweet,
  PortalTweet,
  PortalUrl,
} from '@/lib/portal/types'
import { animatedGifVideoUrl } from '@/lib/portal/animatedGif'
import { capturePostHogEvent } from '@/lib/posthog'
import { TweetLinkPreviews } from '@/components/TweetLinkPreviews'
import { AddToProfileButton } from './AddToProfileButton'
import { useTweetLinkTarget, useTweetLinksInNewTab } from './tweetLinks'

const FEATURED_CARD_HOVER =
  'transition-[transform,border-color,box-shadow] duration-100 ease-out hover:-translate-y-0.5 hover:border-[#d4d4d7]/75 hover:shadow-[0_3px_9px_rgba(24,24,27,0.08)] motion-reduce:transition-none motion-reduce:hover:translate-y-0 dark:hover:border-[#404046]/80 dark:hover:shadow-[0_3px_9px_rgba(0,0,0,0.22)]'

export const formatCount = (n: number) =>
  n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n)

export const relativeTime = (iso: string) => {
  const diff = Date.now() - new Date(iso).getTime()
  if (diff < 90_000) return 'now'
  const mins = Math.round(diff / 60_000)
  if (mins < 60) return `${mins}m`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d`
  return new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'America/Los_Angeles',
  })

function CountMetric({
  count,
  label,
  children,
}: {
  count: number
  label: string
  children: ReactNode
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <span aria-hidden="true" className="inline-flex">
        {children}
      </span>
      <span aria-hidden="true">{formatCount(count)}</span>
      <span className="sr-only">{`${formatCount(count)} ${label}`}</span>
    </span>
  )
}

function imageMedia(media: PortalMedia[] | undefined): PortalMedia[] {
  return (media ?? []).filter(
    (item) =>
      item.type === 'photo' ||
      item.type === 'video' ||
      item.type === 'animated_gif' ||
      item.type.startsWith('image/'),
  )
}

/** Marks a still frame as coming from a GIF or a video. */
function MediaKindBadge({ kind }: { kind: 'GIF' | 'Video' }) {
  return (
    <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-[3px] bg-black/70 px-1 py-0.5 text-[10px] font-bold leading-none tracking-wide text-white">
      {kind}
    </span>
  )
}

function TweetMediaItem({
  item,
  alt,
  sizes,
  className,
  imageClassName,
  gallery,
  index,
  hidden = 0,
}: {
  item: PortalMedia
  alt: string
  sizes: string
  className: string
  imageClassName: string
  gallery?: LightboxImage[]
  index?: number
  /** Media past this tile that the row does not show. */
  hidden?: number
}) {
  const gifVideoUrl = animatedGifVideoUrl(item)
  // A GIF plays inline, unless it is the tile standing for the hidden media.
  if (gifVideoUrl && hidden === 0) {
    return (
      <div
        className={`relative overflow-hidden ${className}`}
        onClick={(event) => event.stopPropagation()}
      >
        <AnimatedGif
          videoUrl={gifVideoUrl}
          poster={item.url}
          alt={alt}
          width={item.width || 1200}
          height={item.height || 800}
          className={imageClassName}
        />
        <MediaKindBadge kind="GIF" />
      </div>
    )
  }

  const kind =
    item.type === 'animated_gif'
      ? 'GIF'
      : item.type === 'video'
        ? 'Video'
        : null
  return (
    <ImageLightbox
      src={item.url}
      alt={alt}
      width={item.width || 1200}
      height={item.height || 800}
      sizes={sizes}
      className={className}
      imageClassName={imageClassName}
      gallery={gallery}
      index={index}
      label={hidden > 0 ? overflowLabel(alt, hidden) : undefined}
      badge={
        hidden > 0 ? (
          <MediaOverflowBadge hidden={hidden} />
        ) : kind ? (
          <MediaKindBadge kind={kind} />
        ) : undefined
      }
    />
  )
}

function TweetImages({
  media,
  compact,
  compactGrid = false,
  constrainMedia = false,
  previewOnly = false,
  label,
}: {
  media: PortalMedia[] | undefined
  compact: boolean
  compactGrid?: boolean
  constrainMedia?: boolean
  previewOnly?: boolean
  label: string
}) {
  const images = imageMedia(media)
  if (images.length === 0) return null
  // Every tile opens the same gallery, so ←/→ walks all of the tweet's media;
  // a GIF appears there as its still frame.
  const gallery: LightboxImage[] = images.map((item, index) => ({
    src: item.url,
    alt: `${label} ${index + 1}`,
    width: item.width || 1200,
    height: item.height || 800,
  }))
  if (previewOnly)
    return (
      <div className="mt-2">
        <TweetMediaItem
          item={images[0]}
          alt={`${label} 1`}
          sizes="(max-width: 640px) 100vw, 400px"
          className="aspect-video w-full overflow-hidden rounded border border-border"
          imageClassName="h-full w-full object-cover"
          gallery={gallery}
          index={0}
        />
      </div>
    )

  const visible = images.slice(0, MAX_VISIBLE_MEDIA)
  const hiddenAfter = (index: number) =>
    index === visible.length - 1 ? images.length - visible.length : 0

  if (compact && !compactGrid && !constrainMedia) {
    return (
      <div className="mt-2 flex gap-1.5 overflow-x-auto pb-0.5">
        {visible.map((item, index) => (
          <TweetMediaItem
            key={`${item.url}-${index}`}
            item={item}
            alt={`${label} ${index + 1}`}
            sizes="6rem"
            className="h-16 w-24 flex-none rounded-[4px] border border-zinc-200 bg-zinc-100 dark:border-[#303036] dark:bg-[#202023]"
            imageClassName="h-full w-full object-cover transition-transform hover:scale-[1.02]"
            gallery={gallery}
            index={index}
            hidden={hiddenAfter(index)}
          />
        ))}
      </div>
    )
  }

  return (
    <div
      role={compactGrid ? 'group' : undefined}
      aria-label={compactGrid ? 'Quoted tweet media' : undefined}
      className={`mt-2 grid gap-1.5 ${images.length > 1 ? 'grid-cols-2' : 'grid-cols-1'} ${constrainMedia ? 'h-[25svh] max-h-[240px] auto-rows-fr' : ''}`}
    >
      {visible.map((item, index) => (
        <TweetMediaItem
          key={`${item.url}-${index}`}
          item={item}
          alt={`${label} ${index + 1}`}
          sizes={
            images.length > 1
              ? '(max-width: 640px) 50vw, 320px'
              : '(max-width: 640px) 100vw, 640px'
          }
          className={`${constrainMedia ? 'h-full min-h-0' : compactGrid ? (images.length > 1 ? 'aspect-square' : 'aspect-video') : 'max-h-72'} rounded-[4px] border border-zinc-200 bg-zinc-100 dark:border-[#303036] dark:bg-[#202023]`}
          imageClassName={`${constrainMedia ? 'h-full max-h-full object-contain' : compactGrid ? 'h-full object-cover' : 'h-full max-h-72 object-cover'} w-full transition-transform hover:scale-[1.01]`}
          gallery={gallery}
          index={index}
          hidden={hiddenAfter(index)}
        />
      ))}
    </div>
  )
}

function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.toString()
      : null
  } catch {
    return null
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isQuotedStatusUrl(
  expandedUrl: string | null | undefined,
  quotedTweetId: string | undefined,
): boolean {
  if (!expandedUrl || !quotedTweetId) return false
  const match = expandedUrl.match(
    /^https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[^/]+\/status\/(\d+)(?:[/?#]|$)/i,
  )
  return match?.[1] === quotedTweetId
}

function renderFormattedTweetText(
  text: string,
  urls: PortalUrl[] | undefined,
  quotedTweetId: string | undefined,
  highlightQuery: string | undefined,
): ReactNode {
  const decoded = decodeTweetText(text)
  if (!urls || urls.length === 0) {
    return <HighlightedText text={decoded} query={highlightQuery} />
  }

  const byShortUrl = new Map<string, PortalUrl>()
  for (const entry of urls) {
    if (entry.url) byShortUrl.set(entry.url, entry)
  }
  const keys = Array.from(byShortUrl.keys()).sort((a, b) => b.length - a.length)
  if (keys.length === 0) {
    return <HighlightedText text={decoded} query={highlightQuery} />
  }

  const pattern = new RegExp(`(${keys.map(escapeRegExp).join('|')})`, 'g')
  const parts = decoded.split(pattern)
  return parts.map((part, index) => {
    const entry = byShortUrl.get(part)
    if (!entry) {
      return (
        <HighlightedText key={index} text={part} query={highlightQuery} />
      )
    }
    if (isQuotedStatusUrl(entry.expandedUrl, quotedTweetId)) {
      return null
    }
    const label = entry.displayUrl || entry.expandedUrl || entry.url
    return (
      <span
        key={index}
        title={safeHttpUrl(entry.expandedUrl) ?? undefined}
        className="break-all text-brand"
      >
        <HighlightedText text={label} query={highlightQuery} />
      </span>
    )
  })
}

function externalExpandedUrls(
  urls: PortalUrl[] | undefined,
  quotedTweetId: string | undefined,
): Array<{ href: string; label: string }> {
  if (!urls || urls.length === 0) return []
  const seen = new Set<string>()
  const result: Array<{ href: string; label: string }> = []
  for (const entry of urls) {
    if (isQuotedStatusUrl(entry.expandedUrl, quotedTweetId)) continue
    const href = safeHttpUrl(entry.expandedUrl ?? entry.url)
    if (!href || seen.has(href)) continue
    seen.add(href)
    result.push({
      href,
      label: entry.displayUrl || entry.expandedUrl || entry.url,
    })
  }
  return result
}

function QuotedTweet({
  tweet,
  compact,
  summary,
  noClamp,
  constrainMedia,
  showDate,
  showLinkPreviews,
  origin,
  returnTo,
  onOpen,
  highlightQuery,
}: {
  tweet: PortalQuotedTweet
  compact: boolean
  summary: boolean
  noClamp: boolean
  constrainMedia: boolean
  showDate: boolean
  showLinkPreviews: boolean
  origin?: TweetOrigin
  returnTo?: string
  onOpen: () => void
  highlightQuery?: string
}) {
  const linkTarget = useTweetLinkTarget()
  if (tweet.isDeleted) {
    return (
      <div className="mt-2 rounded-[4px] border border-dashed border-zinc-300 bg-white px-3 py-2 text-[12px] italic text-zinc-500 dark:border-[#3a3a40] dark:bg-[#18181b] dark:text-[#a7a7b4]">
        Quoted tweet unavailable
      </div>
    )
  }

  const condensed = compact || summary
  const profileHref = userProfileHref(tweet.username, tweet.accountId)

  return (
    <div className="mt-2 rounded-[4px] border border-zinc-200 bg-white p-2.5 dark:border-[#303036] dark:bg-[#18181b]">
      <div className="flex items-center gap-2">
        <ProfileHoverCard
          person={personOfTweet(tweet)}
          href={profileHref}
          newTab={Boolean(linkTarget.target)}
        >
          <Link
            {...linkTarget}
            href={profileHref}
            aria-label={`View @${tweet.username}'s profile`}
            className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <TweetAvatar tweet={tweet} size={condensed ? 24 : 28} />
          </Link>
        </ProfileHoverCard>
        <div className="min-w-0 text-[12px] leading-tight">
          <ProfileHoverCard
            person={personOfTweet(tweet)}
            href={profileHref}
            newTab={Boolean(linkTarget.target)}
          >
            <Link
              {...linkTarget}
              href={profileHref}
              className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <span className="font-bold">{tweet.name}</span>{' '}
              <span className="text-zinc-500 dark:text-[#a7a7b4]">
                @{tweet.username}
              </span>
            </Link>
          </ProfileHoverCard>{' '}
          <span
            suppressHydrationWarning
            className="text-zinc-500 dark:text-[#a7a7b4]"
          >
            ·{' '}
            {showDate
              ? shortDate(tweet.createdAt)
              : relativeTime(tweet.createdAt)}
          </span>
        </div>
      </div>
      <Link
        {...linkTarget}
        href={tweetPermalinkHref(tweet.id, origin, returnTo)}
        onClick={onOpen}
        className="block rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <div
          className={`${condensed && !noClamp ? 'line-clamp-3' : ''} mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-zinc-700 dark:text-[#d9d9de]`}
        >
          <HighlightedText
            text={decodeTweetText(tweet.text)}
            query={highlightQuery}
          />
        </div>
      </Link>
      {!summary && (
        <>
          <TweetImages
            media={tweet.media}
            compact={compact}
            compactGrid
            constrainMedia={constrainMedia}
            label="Quoted tweet image"
          />
          {showLinkPreviews && /https?:\/\//.test(tweet.text) && (
            <TweetLinkPreviews tweetId={tweet.id} compact={compact} />
          )}
        </>
      )}
      {!condensed && (
        <div className="mt-1.5 flex gap-4 text-[11.5px] tabular-nums text-zinc-500 dark:text-[#a7a7b4]">
          <CountMetric
            count={tweet.likes}
            label={tweet.likes === 1 ? 'like' : 'likes'}
          >
            <PiHeart />
          </CountMetric>
          <CountMetric
            count={tweet.rts}
            label={tweet.rts === 1 ? 'repost' : 'reposts'}
          >
            <PiRepeat />
          </CountMetric>
        </div>
      )}
    </div>
  )
}

export interface TweetCardProps {
  tweet: PortalTweet
  highlightQuery?: string
  variant?: 'default' | 'editorial' | 'map'
  animate?: boolean
  compact?: boolean
  collapsible?: boolean
  noClamp?: boolean
  /** Fixed-height preview with full text/media available through Read more. */
  previewHeight?: number
  /** Keep media within a quarter viewport; lightbox still shows full size. */
  constrainMedia?: boolean
  featuredRank?: number
  showDate?: boolean
  showArchivedBadge?: boolean
  clickable?: boolean
  showExternalLink?: boolean
  /** Hide unknown engagement counts while a partial tweet is being hydrated. */
  showEngagement?: boolean
  /** Disable per-card link-preview fetches on dense private lists like /me/saved. */
  showLinkPreviews?: boolean
  quotedTweetDisplay?: 'full' | 'summary'
  /** Avatar and byline on one row, text full width beneath. */
  stacked?: boolean
  origin?: TweetOrigin
  returnTo?: string
}

function ArchivedQuotesMetric({
  count,
  href,
  onOpen,
}: {
  count: number
  href: string
  onOpen: () => void
}) {
  const linkTarget = useTweetLinkTarget()
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Link
            {...linkTarget}
            href={href}
            onClick={onOpen}
            aria-label={`${count} archived quotes. Open tweet to see them.`}
            className="inline-flex items-center gap-1 rounded-sm text-zinc-500 transition-colors hover:text-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 dark:text-[#a7a7b4] dark:hover:text-zinc-200"
          >
            <PiQuotes aria-hidden="true" />
            <span>{formatCount(count)} archived quotes</span>
          </Link>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs text-xs">
          Archived quotes are distinct quote tweets from archive uploaders and
          opted-in members. Bangers uses this count for its Best ranking. Open
          the tweet to see who quoted it.
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export function TweetRow({
  tweet,
  highlightQuery,
  variant = 'default',
  animate = false,
  compact = false,
  collapsible = false,
  noClamp = false,
  previewHeight,
  constrainMedia = false,
  featuredRank,
  showDate = false,
  stacked = false,
  showArchivedBadge = false,
  clickable,
  showExternalLink = false,
  showEngagement = true,
  showLinkPreviews = true,
  quotedTweetDisplay = 'full',
  origin,
  returnTo,
}: TweetCardProps) {
  const opensInNewTab = useTweetLinksInNewTab()
  const linkTarget = useTweetLinkTarget()
  const router = useRouter()
  const [isExpanded, setIsExpanded] = useState(false)
  const isPreview = previewHeight !== undefined
  const previewCollapsed = isPreview && !isExpanded
  const previewContent = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (previewCollapsed && previewContent.current)
      previewContent.current.scrollTop = 0
  }, [previewCollapsed, tweet.id])
  const href = tweetPermalinkHref(tweet.id, origin, returnTo)
  const profileHref = userProfileHref(tweet.username, tweet.accountId)
  const isFeatured = featuredRank !== undefined
  const isEditorial = variant === 'editorial'
  const isMap = variant === 'map'
  const mapText = useRef<HTMLDivElement>(null)
  const [mapTextOverflows, setMapTextOverflows] = useState(false)
  useEffect(() => {
    const element = mapText.current
    if (!isMap || noClamp || isExpanded || !element) return
    const measure = () =>
      setMapTextOverflows(element.scrollHeight > element.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [isMap, noClamp, isExpanded, tweet.text])
  // A compact card clamps at two lines, so its text needs Read more sooner.
  const canExpand =
    isPreview ||
    (isMap && !noClamp && mapTextOverflows) ||
    (collapsible && !noClamp && tweet.text.length > (compact ? 140 : 280))
  // A compact card's Read more ends its second line, after the cut text,
  // instead of taking a line of its own.
  const inlineMore =
    compact && !isMap && canExpand && !isExpanded && !noClamp && !isPreview
  const isClickable = clickable ?? isFeatured
  const captureAction = (
    action:
      | 'collapse'
      | 'expand'
      | 'like'
      | 'open'
      | 'open_archived_quotes'
      | 'open_external'
      | 'open_quoted_tweet'
      | 'unlike',
  ) => {
    capturePostHogEvent('tweet_card_action', {
      action,
      origin: origin ?? 'unknown',
      has_media: imageMedia(tweet.media).length > 0,
      has_quoted_tweet: Boolean(tweet.quotedTweet),
      is_featured: isFeatured,
    })
  }
  const rowClassName = isMap
    ? 'flex min-w-0 gap-1.5 px-2 py-2.5 transition-colors hover:bg-zinc-50 dark:hover:bg-[#1f1f23]'
    : isEditorial
      ? isFeatured
        ? `relative flex min-w-0 gap-[18px] ${animate ? 'portal-slide-in' : ''}`
        : `flex gap-[18px] border-t border-zinc-200 py-6 dark:border-[#26262a] ${
            animate ? 'portal-slide-in' : ''
          }`
      : isFeatured
        ? `relative flex min-w-0 gap-3 rounded-lg border border-zinc-200/75 bg-white p-4 shadow-sm dark:border-[#303036]/80 dark:bg-[#1b1b1e] sm:gap-3.5 sm:p-5 ${FEATURED_CARD_HOVER} ${
            animate ? 'portal-slide-in' : ''
          }`
        : `flex gap-3 border-b border-zinc-100 px-4 py-3 transition-colors last:border-b-0 hover:bg-zinc-50 dark:border-[#202023] dark:hover:bg-[#1f1f23] ${
            animate ? 'portal-slide-in' : ''
          }`

  const activateCard = () => {
    captureAction('open')
    if (opensInNewTab) window.open(href, '_blank', 'noopener,noreferrer')
    else router.push(href)
  }
  const handleCardClick = (event: MouseEvent<HTMLElement>) => {
    if (!isClickable) return
    const target = event.target as HTMLElement
    if (target.closest('a, button, [role="button"]')) return
    activateCard()
  }
  const handleCardKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!isClickable || event.target !== event.currentTarget) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    activateCard()
  }

  const tweetContent = (
    <div
      ref={mapText}
      className={`${
        isEditorial ? 'mt-2.5' : 'mt-0.5'
      } whitespace-pre-wrap break-words text-zinc-700 dark:text-[#d9d9de] ${
        isEditorial
          ? isFeatured
            ? 'text-[20px] leading-[1.55] [font-family:var(--font-petrona)] sm:text-[22px]'
            : 'text-[15.5px] leading-[1.7]'
          : compact
            ? 'text-[13.5px] leading-relaxed'
            : isFeatured
              ? 'text-[14.5px] leading-relaxed'
              : 'text-[14px] leading-relaxed'
      } ${
        noClamp || isPreview || (isMap && isExpanded)
          ? ''
          : isMap
            ? 'line-clamp-3'
            : inlineMore
              ? // Two lines, and room kept at the end of the second for Read
                // more: a spacer floats down to the last line and the
                // placeholder below it takes the button's width.
                "max-h-[2lh] w-full overflow-hidden before:float-right before:h-[calc(100%-1lh)] before:content-['']"
              : compact
                ? canExpand && isExpanded
                  ? ''
                  : 'line-clamp-2'
                : canExpand && !isExpanded
                  ? 'line-clamp-5'
                  : ''
      }`}
    >
      {inlineMore && (
        <span
          aria-hidden="true"
          className="invisible float-right clear-both ml-1 text-[12px] font-semibold"
        >
          … Read more
        </span>
      )}
      {renderFormattedTweetText(
        tweet.text,
        tweet.urls,
        tweet.quotedTweet?.id,
        highlightQuery,
      )}
    </div>
  )

  const expandButton = canExpand ? (
    <button
      type="button"
      aria-expanded={isExpanded}
      onClick={() => {
        captureAction(isExpanded ? 'collapse' : 'expand')
        setIsExpanded((expanded) => !expanded)
      }}
      className={
        inlineMore
          ? // Over the placeholder at the end of the second line, on the
            // text's own line box so the baselines meet.
            'absolute bottom-0 right-0 text-[13.5px] font-semibold leading-relaxed text-brand'
          : 'mt-1 shrink-0 self-start text-[12px] font-semibold text-brand'
      }
    >
      {inlineMore ? (
        <span className="text-[12px]">
          <span aria-hidden="true">… </span>Read more
        </span>
      ) : isExpanded ? (
        'Show less'
      ) : (
        'Read more'
      )}
    </button>
  ) : null

  const byline = isMap ? (
    <div className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap text-[11px] text-muted-foreground">
      <ProfileHoverCard
        person={personOfTweet(tweet)}
        href={profileHref}
        newTab={Boolean(linkTarget.target)}
      >
        <Link
          href={profileHref}
          className="min-w-0 flex-1 truncate font-semibold text-foreground"
        >
          @{tweet.username}
        </Link>
      </ProfileHoverCard>
      <span className="shrink-0" suppressHydrationWarning>
        {shortDate(tweet.createdAt)}
      </span>
      {showEngagement && (
        <span className="shrink-0">
          <TweetLikeButton
            tweetId={tweet.id}
            xLikeCount={tweet.likes}
            onToggle={captureAction}
            format={formatCount}
          />
        </span>
      )}
    </div>
  ) : stacked ? (
    <div className="min-w-0 leading-tight">
      <ProfileHoverCard
        person={personOfTweet(tweet)}
        href={profileHref}
        newTab={Boolean(linkTarget.target)}
      >
        <Link
          {...linkTarget}
          href={profileHref}
          className="block max-w-full truncate rounded-sm text-[13.5px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {tweet.name}
        </Link>
      </ProfileHoverCard>
      <div className="truncate text-[12px] text-zinc-500 dark:text-[#a7a7b4]">
        @{tweet.username}
        <span suppressHydrationWarning>
          {' · '}
          {showDate
            ? shortDate(tweet.createdAt)
            : relativeTime(tweet.createdAt)}
        </span>
      </div>
    </div>
  ) : (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <ProfileHoverCard
        person={personOfTweet(tweet)}
        href={profileHref}
        newTab={Boolean(linkTarget.target)}
      >
        <Link
          {...linkTarget}
          href={profileHref}
          className="flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <span
            className={`block max-w-full truncate font-bold ${
              isEditorial
                ? 'text-[14px]'
                : compact
                  ? 'text-[13px]'
                  : 'text-[13.5px]'
            }`}
          >
            {tweet.name}
          </span>{' '}
          <span className="block max-w-full truncate text-[12px] text-zinc-500 dark:text-[#a7a7b4]">
            @{tweet.username}
          </span>
        </Link>
      </ProfileHoverCard>
      <span
        suppressHydrationWarning
        className="flex-shrink-0 text-[12px] text-zinc-500 dark:text-[#a7a7b4]"
      >
        ·{' '}
        {showDate ? shortDate(tweet.createdAt) : relativeTime(tweet.createdAt)}
      </span>
    </div>
  )
  const details = (
    <div className={`min-w-0 flex-1 ${isPreview ? 'flex flex-col' : ''}`}>
      {stacked ? null : byline}
      {tweet.communityAuthored ? (
        <div className="mt-1">
          <span className="inline-flex rounded-full bg-brand/10 px-2 py-0.5 text-[11px] font-semibold text-brand">
            Community author
          </span>
        </div>
      ) : null}
      {tweet.replyToUsername ? (
        <div className="mt-0.5 text-[12px] text-zinc-500 dark:text-[#a7a7b4]">
          Replying to{' '}
          <Link
            {...linkTarget}
            href={userProfileHref(tweet.replyToUsername)}
            onClick={(event) => event.stopPropagation()}
            className="rounded-sm font-medium text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            @{tweet.replyToUsername}
          </Link>
        </div>
      ) : null}
      <div
        ref={previewContent}
        className={
          previewCollapsed ? 'min-h-0 flex-1 overflow-hidden' : undefined
        }
      >
        <div className={inlineMore ? 'relative' : undefined}>
          <Link
            {...linkTarget}
            href={href}
            onClick={() => captureAction('open')}
            className={`${inlineMore ? 'flex' : 'block'} rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand`}
          >
            {tweetContent}
          </Link>
          {inlineMore && expandButton}
        </div>
        {!isPreview && !inlineMore && expandButton}
        {!showLinkPreviews &&
          !previewCollapsed &&
          externalExpandedUrls(tweet.urls, tweet.quotedTweet?.id).length >
            0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {externalExpandedUrls(tweet.urls, tweet.quotedTweet?.id).map(
                (entry) => (
                  <a
                    key={entry.href}
                    href={entry.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(event) => {
                      event.stopPropagation()
                      captureAction('open_external')
                    }}
                    className="inline-flex max-w-full items-center gap-1 rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11.5px] text-brand transition-colors hover:border-zinc-300 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand dark:border-[#303036] dark:bg-[#202023] dark:hover:border-[#45454d]"
                  >
                    <span className="truncate">{entry.label}</span>
                    <PiArrowSquareOut
                      className="h-3 w-3 shrink-0 opacity-70"
                      aria-hidden="true"
                    />
                  </a>
                ),
              )}
            </div>
          )}
        <TweetImages
          media={tweet.media}
          compact={compact}
          previewOnly={isMap}
          constrainMedia={constrainMedia}
          label="Tweet image"
        />
        {showLinkPreviews && !previewCollapsed && /https?:\/\//.test(tweet.text) && (
          <TweetLinkPreviews tweetId={tweet.id} compact={compact} />
        )}
        {tweet.quotedTweet && (
          <QuotedTweet
            tweet={tweet.quotedTweet}
            highlightQuery={highlightQuery}
            compact={compact}
            summary={quotedTweetDisplay === 'summary'}
            noClamp={noClamp || (isPreview && isExpanded)}
            constrainMedia={constrainMedia}
            showDate={showDate}
            showLinkPreviews={showLinkPreviews}
            origin={origin}
            returnTo={returnTo}
            onOpen={() => captureAction('open_quoted_tweet')}
          />
        )}
      </div>
      {isPreview && expandButton}
      {!compact && (
        <div className="mt-1.5 flex shrink-0 flex-wrap gap-x-4 gap-y-1 text-[12px] tabular-nums text-zinc-500 dark:text-[#a7a7b4]">
          {showEngagement && tweet.quoteCount !== undefined && (
            <ArchivedQuotesMetric
              count={tweet.quoteCount}
              href={href}
              onOpen={() => captureAction('open_archived_quotes')}
            />
          )}
          {showEngagement && (
            <TweetLikeButton
              tweetId={tweet.id}
              xLikeCount={tweet.likes}
              onToggle={captureAction}
              format={formatCount}
            />
          )}
          {showEngagement && tweet.retweetCountAvailable !== false ? (
            <CountMetric
              count={tweet.rts}
              label={tweet.rts === 1 ? 'repost' : 'reposts'}
            >
              <PiRepeat />
            </CountMetric>
          ) : null}
          {showArchivedBadge && <span className="text-brand">archived</span>}
          {origin !== 'profile' && (
            <AddToProfileButton
              tweetId={tweet.id}
              accountId={tweet.accountId}
            />
          )}
          {showExternalLink && (
            <a
              href={`https://x.com/${encodeURIComponent(tweet.username)}/status/${encodeURIComponent(tweet.id)}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => captureAction('open_external')}
              aria-label="View tweet on X (opens in a new tab)"
              className="ml-auto inline-flex items-center gap-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              {!isPreview && <span>View on X</span>}
              <PiArrowSquareOut aria-hidden="true" />
            </a>
          )}
        </div>
      )}
    </div>
  )

  return (
    <article
      style={previewCollapsed ? { height: previewHeight } : undefined}
      className={`${rowClassName} ${stacked ? 'flex-col' : ''} ${
        isClickable
          ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2'
          : ''
      }`}
      onClick={handleCardClick}
      onKeyDown={handleCardKeyDown}
      role={isClickable ? 'link' : undefined}
      tabIndex={isClickable ? 0 : undefined}
      aria-label={isClickable ? `View tweet by @${tweet.username}` : undefined}
    >
      {stacked ? (
        <div className="flex items-center gap-2">
          <ProfileHoverCard
            person={personOfTweet(tweet)}
            href={profileHref}
            newTab={Boolean(linkTarget.target)}
          >
            <Link
              {...linkTarget}
              href={profileHref}
              aria-label={`View @${tweet.username}'s profile`}
            >
              <TweetAvatar tweet={tweet} size={28} />
            </Link>
          </ProfileHoverCard>
          {byline}
        </div>
      ) : (
        <ProfileHoverCard
          person={personOfTweet(tweet)}
          href={profileHref}
          newTab={Boolean(linkTarget.target)}
        >
          <Link
            {...linkTarget}
            href={profileHref}
            aria-label={`View @${tweet.username}'s profile`}
          >
            <TweetAvatar
              tweet={tweet}
              size={isEditorial ? 44 : isFeatured ? 38 : 34}
            />
          </Link>
        </ProfileHoverCard>
      )}
      {details}
      {compact && showEngagement && !isMap && (
        <div className="whitespace-nowrap text-[11.5px] tabular-nums text-zinc-500 dark:text-[#a7a7b4]">
          <TweetLikeButton
            tweetId={tweet.id}
            xLikeCount={tweet.likes}
            onToggle={captureAction}
            format={formatCount}
          />
        </div>
      )}
    </article>
  )
}
