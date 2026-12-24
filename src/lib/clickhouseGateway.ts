const ALLOWED_ENDPOINTS: Record<string, ReadonlySet<string>> = {
  'bulletin-sources': new Set(['ids', 'enrich']),
  // Website corpus reads that replaced the PostgreSQL tweets tables
  // (`tweet-cards` is listed below with the profile and Ask readers).
  'quote-authors': new Set(['ids']),
  'account-tweet-counts': new Set(['ids']),
  'top-mentioned': new Set(['limit']),
  // Ask the archive's `interactions` and `ties` commands
  // (src/lib/agentSearch/gateway.ts getInteractions, getInteractionTies).
  interactions: new Set(['a', 'b', 'since', 'until', 'limit']),
  'interaction-ties': new Set(['accounts', 'before', 'months', 'peers']),
  'corpus-count': new Set(),
  summary: new Set(),
  'member-directory': new Set([
    'limit',
    'offset',
    'sort_by',
    'sort_order',
    'search',
  ]),
  'social-graph': new Set(),
  // Admin backfill dashboard only (src/lib/backfillProgressData.ts).
  'member-tweet-counts': new Set(),
  library: new Set(),
  'recent-neighbors': new Set(['username']),
  search: new Set([
    'q',
    'mode',
    'from_user',
    'reply_to_user',
    'since',
    'until',
    'sort',
    'limit',
    'offset',
    'preview',
    'exclude_retweets',
  ]),
  'trend-evidence': new Set([
    'q',
    'mode',
    'since',
    'until',
    'sort',
    'limit',
    'offset',
  ]),
  'word-trend': new Set(['q', 'bucket', 'match', 'from', 'to']),
  'weekly-keywords': new Set(),
  'keyword-lab': new Set(['days']),
  'stream-stats': new Set(['start', 'end', 'granularity', 'scope']),
  // Stream monitor contributor count (src/app/api/scraper-count/route.ts).
  'scraper-count': new Set(['start', 'end']),
  // Admin overview: tweets received per day and source (overviewData.ts).
  'ingest-sources': new Set(['days']),
  'recent-bangers': new Set(['limit', 'hours', 'end', 'target_ca_users_only']),
  'daily-interactions': new Set([
    'limit',
    'hours',
    'end',
    'target_ca_users_only',
  ]),
  'portal-stream': new Set([
    'limit',
    'before',
    'before_id',
    'after',
    'after_id',
  ]),
  'missing-accounts': new Set(['limit']),
  'tweet-cards': new Set(['ids']),
  'top-quotes': new Set([
    'limit',
    'offset',
    'sort',
    'year',
    'created_after',
    'created_before',
    'q',
    'target_account_id',
    'min_quote_count',
    'exclude_self',
    'target_ca_users_only',
    'quote_ca_users_only',
    'include_usernames',
    'exclude_usernames',
  ]),
}

export function isClickHouseReadsEnabled(
  enabled = process.env.ENABLE_CLICKHOUSE_READS,
): boolean {
  return enabled === 'true'
}

export function clickHouseSearchGatewayBaseUrl(
  searchUrl = process.env.CLICKHOUSE_SEARCH_API_URL,
  analyticsUrl = process.env.CLICKHOUSE_ANALYTICS_API_URL,
): string | undefined {
  return searchUrl || analyticsUrl
}

export function clickHouseAnalyticsGatewayBaseUrl(
  analyticsUrl = process.env.CLICKHOUSE_ANALYTICS_API_URL,
  searchUrl = process.env.CLICKHOUSE_SEARCH_API_URL,
): string | undefined {
  if (analyticsUrl) return analyticsUrl
  if (!searchUrl) return undefined
  return `${searchUrl.replace(/\/$/, '')}/analytics`
}

export function analyticsGatewayRequestUrl(
  path: string[],
  incomingSearchParams: URLSearchParams,
  baseUrl = clickHouseAnalyticsGatewayBaseUrl(),
): URL {
  if (!baseUrl)
    throw new Error('CLICKHOUSE_ANALYTICS_API_URL is not configured')

  const cleanPath = path.map((segment) => decodeURIComponent(segment))
  let allowedParams: ReadonlySet<string> | undefined
  if (cleanPath.length === 1) {
    allowedParams = ALLOWED_ENDPOINTS[cleanPath[0]]
  } else if (
    cleanPath.length === 2 &&
    cleanPath[0] === 'user' &&
    /^[A-Za-z0-9_@]{1,80}$/.test(cleanPath[1])
  ) {
    allowedParams = new Set(['limit', 'include_interactions'])
  } else if (
    cleanPath.length === 3 &&
    cleanPath[0] === 'user' &&
    /^\d{1,20}$/.test(cleanPath[1]) &&
    cleanPath[2] === 'sidebar'
  ) {
    allowedParams = new Set(['year', 'media_limit', 'people_limit'])
  } else if (
    cleanPath.length === 3 &&
    cleanPath[0] === 'user' &&
    /^\d{1,20}$/.test(cleanPath[1]) &&
    cleanPath[2] === 'own-tweets'
  ) {
    // q and older_than_years: the settings cleanup list (src/lib/ownTweetsList.ts).
    allowedParams = new Set([
      'q',
      'kind',
      'older_than_years',
      'sort',
      'limit',
      'offset',
    ])
  } else if (
    cleanPath.length === 3 &&
    cleanPath[0] === 'user' &&
    /^\d{1,20}$/.test(cleanPath[1]) &&
    cleanPath[2] === 'media'
  ) {
    allowedParams = new Set(['year', 'limit'])
  } else if (
    cleanPath.length === 3 &&
    cleanPath[0] === 'user' &&
    /^(?:\d{1,20}|[A-Za-z0-9_@]{1,80})$/.test(cleanPath[1]) &&
    cleanPath[2] === 'interactions'
  ) {
    allowedParams = new Set(['year', 'limit'])
  } else if (
    cleanPath.length === 2 &&
    cleanPath[0] === 'tweet' &&
    /^\d{1,20}$/.test(cleanPath[1])
  ) {
    allowedParams = new Set()
  } else if (
    cleanPath.length === 3 &&
    cleanPath[0] === 'tweet' &&
    /^\d{1,20}$/.test(cleanPath[1]) &&
    cleanPath[2] === 'thread'
  ) {
    allowedParams = new Set(['limit'])
  } else if (
    cleanPath.length === 2 &&
    cleanPath[0] === 'quote-posts' &&
    /^\d{1,20}$/.test(cleanPath[1])
  ) {
    allowedParams = new Set([
      'limit',
      'offset',
      'exclude_self',
      'quote_ca_users_only',
      'include_usernames',
      'exclude_usernames',
    ])
  } else if (
    cleanPath.length === 3 &&
    cleanPath[0] === 'library' &&
    cleanPath[1] === 'shard' &&
    /^\d{1,4}$/.test(cleanPath[2])
  ) {
    allowedParams = new Set()
  }

  if (!allowedParams)
    throw new Error('Unsupported ClickHouse analytics endpoint')

  const base = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
  const relativePath = cleanPath.map(encodeURIComponent).join('/')
  const target = new URL(relativePath, base)
  for (const key of Array.from(allowedParams)) {
    const value = incomingSearchParams.get(key)
    if (value !== null) target.searchParams.set(key, value)
  }
  return target
}

type NextFetchInit = RequestInit & {
  next?: {
    revalidate?: number
  }
}

interface AnalyticsGatewayJsonOptions {
  fetchImpl?: typeof fetch
  revalidate?: number
  timeoutMs?: number
  baseUrl?: string
  token?: string
}

export class AnalyticsGatewayError extends Error {
  constructor(
    public readonly status: number,
    detail: string,
  ) {
    super(`ClickHouse analytics request failed (${status}): ${detail}`)
  }
}

export async function fetchAnalyticsGatewayJson<T>(
  path: string[],
  searchParams = new URLSearchParams(),
  options: AnalyticsGatewayJsonOptions = {},
): Promise<T> {
  const token = options.token ?? process.env.CLICKHOUSE_ANALYTICS_API_TOKEN
  if (!token)
    throw new Error('CLICKHOUSE_ANALYTICS_API_TOKEN is not configured')

  const target = analyticsGatewayRequestUrl(
    path,
    searchParams,
    options.baseUrl ?? clickHouseAnalyticsGatewayBaseUrl(),
  )
  const fetchImpl = options.fetchImpl ?? fetch
  const init: NextFetchInit = {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
  }

  if (options.revalidate !== undefined) {
    init.next = { revalidate: options.revalidate }
  } else {
    init.cache = 'no-store'
  }

  const response = await fetchImpl(target, init)
  const body = await response.text()
  if (!response.ok) {
    throw new AnalyticsGatewayError(response.status, body.slice(0, 300))
  }

  try {
    return JSON.parse(body) as T
  } catch {
    throw new Error('ClickHouse analytics returned invalid JSON')
  }
}

export type AnalyticsGatewayFetcher = typeof fetchAnalyticsGatewayJson

// Private Saved gateway endpoints accept JSON POST bodies only so owner IDs,
// search queries, filters, and cursors never appear in URL query strings or
// access logs.
const ALLOWED_POST_ENDPOINTS = new Set(['saved-status', 'saved-collections'])

export async function postAnalyticsGatewayJson<T>(
  path: string[],
  body: Record<string, unknown>,
  options: AnalyticsGatewayJsonOptions = {},
): Promise<T> {
  const token = options.token ?? process.env.CLICKHOUSE_ANALYTICS_API_TOKEN
  if (!token)
    throw new Error('CLICKHOUSE_ANALYTICS_API_TOKEN is not configured')

  const baseUrl = options.baseUrl ?? clickHouseAnalyticsGatewayBaseUrl()
  if (!baseUrl)
    throw new Error('CLICKHOUSE_ANALYTICS_API_URL is not configured')

  const cleanPath = path.map((segment) => decodeURIComponent(segment))
  if (cleanPath.length !== 1 || !ALLOWED_POST_ENDPOINTS.has(cleanPath[0])) {
    throw new Error('Unsupported ClickHouse analytics POST endpoint')
  }

  const base = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
  const target = new URL(encodeURIComponent(cleanPath[0]), base)
  const fetchImpl = options.fetchImpl ?? fetch

  const response = await fetchImpl(target, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
  })
  const text = await response.text()
  if (!response.ok) {
    throw new AnalyticsGatewayError(response.status, text.slice(0, 300))
  }

  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error('ClickHouse analytics returned invalid JSON')
  }
}

export type AnalyticsGatewayPostFetcher = typeof postAnalyticsGatewayJson
