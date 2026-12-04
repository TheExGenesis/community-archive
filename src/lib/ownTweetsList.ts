import 'server-only'

import {
  fetchAnalyticsGatewayJson,
  type AnalyticsGatewayFetcher,
} from '@/lib/clickhouseGateway'
import {
  OWN_TWEETS_PAGE_SIZE,
  normalizeOwnTweetSearch,
  type OwnTweetSearch,
} from '@/lib/ownTweetSearch'

type GatewayOwnTweet = {
  tweetId?: unknown
  createdAt?: unknown
  fullText?: unknown
  favoriteCount?: unknown
  retweetCount?: unknown
}

type GatewayOwnTweetsResponse = {
  data?: { tweets?: GatewayOwnTweet[]; hasMore?: unknown }
  query?: { accountId?: unknown; offset?: unknown }
}

export type OwnTweetsPage = {
  tweets: Array<{
    tweet_id: string
    created_at: string
    full_text: string
    favorite_count: number
    retweet_count: number
  }>
  hasMore: boolean
  /** Offset of the next gateway page (rows read, including hidden ones). */
  nextOffset: number
}

/** Which of these tweet IDs the member has asked to delete. */
export type DeletedIdLookup = (tweetIds: string[]) => Promise<unknown>

const TWEET_ID = /^\d{1,20}$/

// ClickHouse renders DateTime64 as "YYYY-MM-DD hh:mm:ss.sss" in UTC.
function isoTimestamp(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(raw)
    ? `${raw.replace(' ', 'T')}Z`
    : raw
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? raw : date.toISOString()
}

function count(value: unknown): number {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? Math.trunc(number) : 0
}

/**
 * A member's own tweets for the settings cleanup list. The list
 * comes from the ClickHouse gateway (`user/:accountId/own-tweets`), which
 * holds every tweet the archive serves, including ones PostgreSQL never had.
 * Tweets the member has asked to delete are hidden at once from the
 * PostgreSQL deletion record, before the archive processor tombstones them
 * in ClickHouse; a page can therefore be a few rows short.
 */
export async function loadOwnTweetsPage(
  accountId: string,
  search: OwnTweetSearch,
  lookupDeletedIds: DeletedIdLookup,
  fetcher: AnalyticsGatewayFetcher = fetchAnalyticsGatewayJson,
): Promise<OwnTweetsPage> {
  if (!/^\d{1,20}$/.test(accountId)) {
    throw new Error('Your X account could not be verified')
  }
  // Server actions take untrusted input; clamp everything before querying.
  const { query, kind, olderThanYears, sort, offset } =
    normalizeOwnTweetSearch(search)

  const params = new URLSearchParams({
    kind,
    sort,
    limit: String(OWN_TWEETS_PAGE_SIZE),
    offset: String(offset),
  })
  if (query) params.set('q', query)
  if (olderThanYears > 0) params.set('older_than_years', String(olderThanYears))

  let page: GatewayOwnTweetsResponse
  try {
    // Never cached: the list must reflect deletions as soon as they land.
    page = await fetcher<GatewayOwnTweetsResponse>(
      ['user', accountId, 'own-tweets'],
      params,
      { timeoutMs: 15_000 },
    )
  } catch {
    throw new Error('Your tweets could not be loaded. Please retry.')
  }
  const rows = page?.data?.tweets
  if (
    !Array.isArray(rows) ||
    rows.length > OWN_TWEETS_PAGE_SIZE ||
    String(page?.query?.accountId) !== accountId ||
    Number(page?.query?.offset) !== offset
  ) {
    throw new Error('Your tweets could not be loaded. Please retry.')
  }

  const tweets = rows.flatMap((row) => {
    const tweetId = typeof row?.tweetId === 'string' ? row.tweetId : ''
    if (!TWEET_ID.test(tweetId)) return []
    return [
      {
        tweet_id: tweetId,
        created_at: isoTimestamp(row.createdAt),
        full_text: typeof row.fullText === 'string' ? row.fullText : '',
        favorite_count: count(row.favoriteCount),
        retweet_count: count(row.retweetCount),
      },
    ]
  })

  let deleted = new Set<string>()
  if (tweets.length > 0) {
    // Fail closed: showing a tweet the member already deleted is worse than
    // an error they can retry.
    let ids: unknown
    try {
      ids = await lookupDeletedIds(tweets.map(({ tweet_id }) => tweet_id))
    } catch {
      ids = null
    }
    if (!Array.isArray(ids)) {
      throw new Error('Your tweets could not be loaded. Please retry.')
    }
    deleted = new Set(ids.map(String))
  }

  return {
    tweets: tweets.filter(({ tweet_id }) => !deleted.has(tweet_id)),
    hasMore: page.data?.hasMore === true,
    nextOffset: offset + rows.length,
  }
}
