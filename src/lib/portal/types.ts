export interface PortalMedia {
  url: string
  type: string
  width?: number
  height?: number
}

export interface PortalQuotedTweet {
  id: string
  accountId?: string
  username: string
  name: string
  avatar: string | null
  text: string
  createdAt: string
  likes: number
  rts: number
  media: PortalMedia[]
  isDeleted?: boolean
}

export interface PortalUrl {
  url: string
  expandedUrl?: string | null
  displayUrl?: string | null
}

export interface PortalTweet {
  id: string
  accountId?: string
  username: string
  name: string
  avatar: string | null
  text: string
  /** When the archive observed or last refreshed this tweet. */
  observedAt?: string
  /** When the tweet was authored on Twitter/X. */
  createdAt: string
  likes: number
  rts: number
  /** False when a snapshot source did not provide a retweet total. */
  retweetCountAvailable?: boolean
  /** Latest ClickHouse follower observation, used only for homepage ranking. */
  followers?: number
  /** Username of the parent tweet author when this post is a reply. */
  replyToUsername?: string | null
  /** Shortened-to-expanded URL mappings from tweet entities. */
  urls?: PortalUrl[]
  media?: PortalMedia[]
  quotedTweet?: PortalQuotedTweet
  /** Distinct non-self quote tweets from archive uploaders and opt-ins. */
  quoteCount?: number
  /** Distinct non-self replies from archive uploaders and opt-ins. */
  replyCount?: number
  /** Distinct non-self replies plus quote posts from archive members. */
  interactionCount?: number
  /** Frozen digest-time membership marker shown on community-authored bangers. */
  communityAuthored?: boolean
}

export type PortalBangersScope = 'all' | 'members'
export type PortalBangersSort = 'quotes' | 'recent'
export type PortalBangersPeriod = 'today' | 'week' | 'three-months'

export interface PortalBangersPagination {
  limit: number
  offset: number
  nextOffset: number | null
  totalAvailable: number
  snapshotSize: number
  yearCounts: Array<{ year: number; count: number }>
  candidateRankingTruncated: boolean
}

export interface PortalBangersPage {
  tweets: PortalTweet[]
  pagination: PortalBangersPagination
}

export interface PortalStats {
  totalTweets: number
  accountCount: number
  /** Growth of the cached corpus total over 24h; null without a baseline. */
  addedLast24Hours: number | null
  joinedThisWeek: number
  firstYear: number
  currentYear: number
  generatedAt: string
}

export interface TermWeek {
  /** Present for automatically discovered, share-normalized homepage terms. */
  lane?: 'emerging' | 'rising' | 'falling'
  /** A spare term that only refills rows merged into a trend story. */
  reserve?: true
  currentAuthors?: number
  currentPer100k?: number
  previousPer100k?: number
  previousAuthors?: number
  sinceDate?: string
  untilDate?: string
  term: string
  last7: number
  prev7: number
  deltaPct: number | null
  status: 'comparable' | 'new' | 'inactive'
}

export interface TermSeries {
  term: string
  color: string
  /** raw matching tweet counts, one entry per year */
  tweetsPerYear: number[]
  /** occurrences per 100k tweets, one entry per year */
  perYear: number[]
}

export type TrendGranularity = 'year' | 'month' | 'week' | 'day'

export interface TrendBucketSeries {
  term: string
  color: string
  /** raw matching tweet counts, one entry per bucket */
  tweetsPerBucket: number[]
  /** occurrences per 100k tweets, one entry per bucket */
  perBucket: number[]
}

export interface PortalTrendSeries {
  granularity: TrendGranularity
  /** YYYY for yearly data and YYYY-MM for monthly data */
  buckets: string[]
  series: TrendBucketSeries[]
  computedAt: string
}

export interface PortalTrends {
  years: number[]
  series: TermSeries[]
  weekly: TermWeek[]
  computedAt: string
}

/** Source of the research feed shown on the portal Home and /research. */
export const RESEARCH_SOURCE = {
  name: 'epistemic garden',
  url: 'https://xiqo.substack.com',
}

export interface ResearchPost {
  title: string
  url: string
  date: string
  excerpt: string
  image: string | null
  // Optional light-background version, shown in light mode.
  imageLight?: string | null
  author: string | null
}

export interface PortalData {
  stats: PortalStats
  trends: PortalTrends
  initialStream: PortalTweet[]
  research: ResearchPost[]
  /** Fresh ClickHouse-ranked posts from current members, refreshed every 30m. */
  recentBangers: PortalTweet[]
  /** Calendar-matched canonical bangers, refreshed daily. */
  historicalBangers: PortalTweet[]
  /** Request failures are carried to the client so only their panels degrade. */
  failures: {
    liveAnalytics: boolean
    memberCount: boolean
    joinedThisWeek: boolean
    corpusRange: boolean
    trends: boolean
    initialStream: boolean
    research: boolean
    recentBangers: boolean
    historicalBangers: boolean
  }
}
