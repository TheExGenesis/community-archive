import { NextResponse, type NextRequest } from 'next/server'
import { isMonitoringHealthRoute } from '@/lib/monitoringHealthRoute'
import { createMiddlewareClient } from '@/utils/supabase'
import { loginHref } from '@/lib/authRedirect'

// ─── Constants ───────────────────────────────────────────────────────────────

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
}

// Known bot/scraper UA substrings (lowercase)
const BOT_UA_PATTERNS = [
  'python-requests',
  'python-urllib',
  'python/',
  'curl/',
  'wget/',
  'scrapy',
  'axios/',
  'go-http-client',
  'java/',
  'libwww-perl',
  'headlesschrome',
  'phantomjs',
  'selenium',
  'puppeteer',
  'playwright',
  'httpie',
  'node-fetch',
  'undici',
  'apache-httpclient',
  'okhttp',
  'postman',
  'insomnia',
  'aiohttp',
  'http.rb',
  'rest-client',
  'mechanize',
  'colly',
  'httpclient',
  'http_request',
  'lwp-trivial',
  'twit/',
  'pycurl',
  'libcurl',
]

// Social preview bots that should always pass through (lowercase)
const PREVIEW_BOT_PATTERNS = [
  'twitterbot',
  'facebookexternalhit',
  'facebot',
  'slackbot',
  'slack-imgproxy',
  'discordbot',
  'googlebot',
  'google-inspectiontool',
  'bingbot',
  'linkedinbot',
  'whatsapp',
  'telegrambot',
  'applebot',
  'pinterestbot',
  'redditbot',
  'rogerbot',
  'embedly',
  'quora link preview',
  'outbrain',
  'vkshare',
  'skypeuripreview',
  'iframely',
]

// Search engine crawlers and Search Console's live-test fetcher (lowercase).
// Vercel Bot Protection challenges clients that spoof these names before they
// reach this middleware, so the User-Agent is only trusted for quota sizing.
const SEARCH_CRAWLER_PATTERNS = [
  'googlebot',
  'google-inspectiontool',
  'bingbot',
]

// Sign-in, account, and admin surfaces have no public content worth listing.
const NOINDEX_PATH_PREFIXES = [
  '/profile',
  '/me',
  '/login',
  '/settings',
  '/admin',
  '/auth',
  '/guest',
  // Unlisted: open by link, kept out of search engines.
  '/nooscope',
  '/spread-explorer',
  '/tools/forecast-track-record',
  '/unlisted',
]

// ─── In-memory rate limiting (secondary signal) ──────────────────────────────

const rateLimitMap = new Map<string, number[]>()
const RATE_LIMIT_WINDOW_MS = 60_000
const IN_MEMORY_MAX_DEFAULT = 30
const IN_MEMORY_MAX_SG = 5
// Crawlers fetch from a few shared IPs and cannot carry the rate-limit cookie.
// A 429 on an indexable page tells them to drop it, so they get a larger but
// still bounded page budget.
const IN_MEMORY_MAX_SEARCH_CRAWLER = 120
// API routes get a tighter per-minute quota since they're a more attractive
// DoS target (no HTML rendering cost shifts the attacker's effort lower).
const IN_MEMORY_MAX_API_DEFAULT = 20
const IN_MEMORY_MAX_API_SG = 5
// Critical signed-in flows have their own buckets so unrelated read traffic
// cannot consume the request that completes OAuth or persists consent.
const IN_MEMORY_MAX_OPT_IN_DEFAULT = 10
const IN_MEMORY_MAX_OPT_IN_SG = 5
const IN_MEMORY_MAX_COMMUNITY_SUBMISSIONS_DEFAULT = 5
const IN_MEMORY_MAX_COMMUNITY_SUBMISSIONS_SG = 3
const IN_MEMORY_MAX_AUTH_CALLBACK_DEFAULT = 30
const IN_MEMORY_MAX_AUTH_CALLBACK_SG = 10
// The query gateway resolves public API keys from one server address and
// caches each answer for up to two minutes, so its lookups get their own
// larger bucket. The route itself requires a server-to-server bearer secret.
const IN_MEMORY_MAX_PUBLIC_API_VERIFIER = 600
// Staging can fan out several reads per page from one server IP. The bridge
// authenticates every request itself; keep its budget separate and bounded.
const IN_MEMORY_MAX_PRODUCTION_READ_BRIDGE = 600
// Signal inbox (/api/signals/*): the Vercel log drain batches deliveries from
// a few IPs and bursts during exactly the incidents the inbox exists for.
// The route authenticates and caps each body itself.
const IN_MEMORY_MAX_SIGNAL_INBOX = 120
const CLEANUP_INTERVAL_MS = 5 * 60_000

let lastCleanup = Date.now()

function cleanupStaleEntries() {
  const now = Date.now()
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return
  lastCleanup = now
  const cutoff = now - RATE_LIMIT_WINDOW_MS
  rateLimitMap.forEach((timestamps, key) => {
    const filtered = timestamps.filter((t) => t > cutoff)
    if (filtered.length === 0) {
      rateLimitMap.delete(key)
    } else {
      rateLimitMap.set(key, filtered)
    }
  })
}

function checkInMemoryRateLimit(ip: string, maxRequests: number): boolean {
  const now = Date.now()
  const cutoff = now - RATE_LIMIT_WINDOW_MS
  const timestamps = rateLimitMap.get(ip) || []
  const recent = timestamps.filter((t) => t > cutoff)
  if (recent.length >= maxRequests) {
    rateLimitMap.set(ip, recent)
    return true
  }
  recent.push(now)
  rateLimitMap.set(ip, recent)
  return false
}

function getApiRateLimitPolicy(
  pathname: string,
  method: string,
  isSG: boolean,
) {
  if (pathname === '/api/public-data') {
    return {
      bucket:
        method === 'POST' ? 'api:production-read-bridge' : 'api:public-data',
      maxRequests:
        method === 'POST'
          ? IN_MEMORY_MAX_PRODUCTION_READ_BRIDGE
          : isSG
            ? IN_MEMORY_MAX_API_SG
            : IN_MEMORY_MAX_API_DEFAULT,
    }
  }
  if (method === 'POST' && pathname.startsWith('/api/signals/')) {
    return {
      bucket: 'api:signal-inbox',
      maxRequests: IN_MEMORY_MAX_SIGNAL_INBOX,
    }
  }
  if (method === 'GET' && pathname.startsWith('/api/companion/v1/')) {
    return {
      bucket: 'api:companion',
      maxRequests: isSG ? IN_MEMORY_MAX_API_SG : IN_MEMORY_MAX_API_DEFAULT,
    }
  }
  // Avatars, stream polling, and link previews must not consume the next
  // search or pagination request. Keep each browsing quota bounded per IP.
  if (
    method === 'GET' &&
    [
      '/api/hex-map/lookup',
      '/api/hex-map/me',
      '/api/tweet-search',
      '/api/user-directory',
      '/api/strands',
      '/api/search/related',
      '/api/tweets/likes',
    ].includes(pathname)
  ) {
    return {
      bucket: `api:${pathname.slice('/api/'.length)}`,
      maxRequests: isSG ? IN_MEMORY_MAX_API_SG : IN_MEMORY_MAX_API_DEFAULT,
    }
  }

  // Liking is a burst of small writes; keep it out of the shared API quota.
  if (/^\/api\/tweets\/\d+\/like$/.test(pathname) && method !== 'GET') {
    return {
      bucket: 'api:tweet-like',
      maxRequests: isSG ? IN_MEMORY_MAX_API_SG : IN_MEMORY_MAX_API_DEFAULT,
    }
  }

  if (pathname === '/api/opt-in' && method === 'POST') {
    return {
      bucket: 'api:opt-in',
      maxRequests: isSG
        ? IN_MEMORY_MAX_OPT_IN_SG
        : IN_MEMORY_MAX_OPT_IN_DEFAULT,
    }
  }

  if (pathname === '/api/community/submissions' && method === 'POST') {
    return {
      bucket: 'api:community-submissions',
      maxRequests: isSG
        ? IN_MEMORY_MAX_COMMUNITY_SUBMISSIONS_SG
        : IN_MEMORY_MAX_COMMUNITY_SUBMISSIONS_DEFAULT,
    }
  }

  if (
    pathname === '/api/internal/public-api/keys/verify' &&
    method === 'POST'
  ) {
    return {
      bucket: 'api:public-api-verifier',
      maxRequests: IN_MEMORY_MAX_PUBLIC_API_VERIFIER,
    }
  }

  if (pathname === '/api/auth/callback' && method === 'GET') {
    return {
      bucket: 'api:auth-callback',
      maxRequests: isSG
        ? IN_MEMORY_MAX_AUTH_CALLBACK_SG
        : IN_MEMORY_MAX_AUTH_CALLBACK_DEFAULT,
    }
  }

  return {
    bucket: 'api',
    maxRequests: isSG ? IN_MEMORY_MAX_API_SG : IN_MEMORY_MAX_API_DEFAULT,
  }
}

// ─── Cookie-based rate limiting ──────────────────────────────────────────────

interface RateLimitData {
  c: number // count
  s: number // window start timestamp
}

function parseCookieRateLimit(
  cookieValue: string | undefined,
): RateLimitData | null {
  if (!cookieValue) return null
  try {
    const json = Buffer.from(cookieValue, 'base64').toString('utf-8')
    const data = JSON.parse(json) as RateLimitData
    if (typeof data.c === 'number' && typeof data.s === 'number') {
      return data
    }
  } catch {
    // Malformed cookie — treat as no data
  }
  return null
}

function encodeCookieRateLimit(data: RateLimitData): string {
  return Buffer.from(JSON.stringify(data)).toString('base64')
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function isPreviewBot(ua: string): boolean {
  const lower = ua.toLowerCase()
  return PREVIEW_BOT_PATTERNS.some((p) => lower.includes(p))
}

function isSearchCrawler(ua: string): boolean {
  const lower = ua.toLowerCase()
  return SEARCH_CRAWLER_PATTERNS.some((p) => lower.includes(p))
}

function isNoindexPath(pathname: string): boolean {
  return NOINDEX_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}

function isBotUA(ua: string): boolean {
  const lower = ua.toLowerCase()
  return BOT_UA_PATTERNS.some((p) => lower.includes(p))
}

function getIp(request: NextRequest): string {
  // Next 15 removed request.ip. Vercel sets this header at its trusted edge.
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  )
}

/**
 * Serves a cached guest route under the public URL. Only the path changes:
 * a plain URL drops any trailing slash, the query string is kept, and cookies
 * and cache headers the session refresh already set are carried onto the rewrite.
 */
function rewriteToGuestView(
  request: NextRequest,
  guestPath: string,
  current: NextResponse,
): NextResponse {
  const guestUrl = new URL(request.url)
  guestUrl.pathname = guestPath.replace(/\/$/, '')
  const rewritten = NextResponse.rewrite(guestUrl, {
    request: { headers: request.headers },
  })
  for (const cookie of current.cookies.getAll()) rewritten.cookies.set(cookie)
  for (const name of ['cache-control', 'expires', 'pragma']) {
    const value = current.headers.get(name)
    if (value) rewritten.headers.set(name, value)
  }
  return rewritten
}

function addSecurityHeaders(response: NextResponse): NextResponse {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(key, value)
  }
  return response
}

function blocked(
  status: number,
  body: string,
  extraHeaders?: Record<string, string>,
): NextResponse {
  const resp = new NextResponse(body, { status, headers: extraHeaders })
  return addSecurityHeaders(resp)
}

// ─── JS Challenge HTML ──────────────────────────────────────────────────────

function buildChallengeHtml(url: string): string {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Verifying</title></head>
<body>
<noscript><p>Please enable JavaScript to view this page.</p></noscript>
<script>
(function(){
  var t=Math.floor(Date.now()/3600000).toString(36);
  document.cookie="__cc="+t+";path=/;max-age=3600;SameSite=Lax";
  window.location.replace(${JSON.stringify(url)});
})();
</script>
</body></html>`
}

function isValidChallengeCookie(value: string | undefined): boolean {
  if (!value) return false
  const expected = Math.floor(Date.now() / 3600000).toString(36)
  // Accept current hour and previous hour to avoid edge-case failures
  const prevHour = Math.floor(Date.now() / 3600000 - 1).toString(36)
  return value === expected || value === prevHour
}

// ─── Route classification ───────────────────────────────────────────────────

/** Routes that are page navigations (not API/data endpoints) */
function isPageRoute(pathname: string): boolean {
  return (
    !pathname.startsWith('/api/') &&
    !pathname.startsWith('/_next/') &&
    !pathname.endsWith('.json') &&
    !pathname.endsWith('.xml') &&
    !pathname.endsWith('.txt')
  )
}

/**
 * The homepage and public documentation must be readable without JavaScript,
 * browser headers, or cookies. This exemption is only for GET/HEAD reads. The rest
 * of the site keeps its scraper protections, while agents and API tools can
 * fetch these entry points without pretending to be a browser.
 */
function isPublicInformationRoute(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/llms.txt' ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    pathname === '/openapi.json' ||
    pathname === '/api/reference' ||
    pathname === '/docs' ||
    pathname.startsWith('/docs/')
  )
}

function memberPreviewEnabled(): boolean {
  return (
    process.env.NODE_ENV === 'development' ||
    process.env.NEXT_PUBLIC_ENABLE_MEMBER_PREVIEW === 'true'
  )
}

/**
 * A link to an Ask the archive conversation. It may be shared, which makes
 * it readable signed out, and only the page can tell (it reads the share);
 * an unshared one gets the page's own sign-in prompt, which returns here.
 */
function sharedAskLink(url: URL): boolean {
  return (
    /^\/search\/ask\/?$/.test(url.pathname) &&
    /^[A-Za-z0-9_-]{8,100}$/.test(url.searchParams.get('c') ?? '')
  )
}

/** Temporary login requirement for archive search and account browsing. */
function requiresLogin(pathname: string): boolean {
  return [
    '/search',
    '/user',
    '/user-dir',
    '/profile',
    // Saved page redirects signed-out visitors at middleware without invoking
    // the force-dynamic page. Keep /api/me/saved/v1/status and /sync OUT so
    // bearer-authenticated extension calls reach their route handlers.
    '/me/saved',
    '/api/tweet-search',
    '/api/search',
    '/api/user-directory',
    '/api/profile',
    // Search alerts and the notifications bell: signed-out requests stop here
    // without rendering a page or querying the database.
    '/notifications',
    '/api/notifications',
    '/api/search-alerts',
  ].some(
    (prefix) =>
      (pathname === prefix || pathname.startsWith(`${prefix}/`)) &&
      // Email unsubscribe links carry their own token and work signed out.
      pathname !== '/api/search-alerts/email/unsubscribe',
  )
}

// ─── Main Middleware ─────────────────────────────────────────────────────────

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  const ua = request.headers.get('user-agent') || ''
  const pageRoute = isPageRoute(pathname)
  const previewBot = isPreviewBot(ua)
  const publicInformationRead =
    (request.method === 'GET' || request.method === 'HEAD') &&
    isPublicInformationRoute(pathname)
  const monitoringHealthRoute = isMonitoringHealthRoute(pathname)
  const isRoutePrefetch =
    request.headers.get('next-router-prefetch') === '1' ||
    request.headers.get('purpose') === 'prefetch'
  // Vercel's routing layer can consume Next's internal RSC headers and `_rsc`
  // query marker before user middleware runs. Fetch Metadata survives that
  // normalization and still distinguishes a same-origin client transition
  // from a document navigation.
  const isSameOriginClientFetch =
    request.method === 'GET' &&
    request.headers.get('sec-fetch-dest') === 'empty' &&
    request.headers.get('sec-fetch-mode') === 'cors' &&
    request.headers.get('sec-fetch-site') === 'same-origin'
  const isRscRequest =
    request.headers.get('rsc') === '1' ||
    request.nextUrl.searchParams.has('_rsc') ||
    isRoutePrefetch ||
    request.headers.has('next-router-state-tree') ||
    isSameOriginClientFetch
  // Server Action POSTs go to the page route URL (e.g. POST /admin) but with
  // `next-action` header and Accept: text/x-component — not text/html. The
  // browser-fingerprint check would otherwise 403 them and the client sees
  // the action resolve to undefined.
  const isServerAction =
    request.method === 'POST' && request.headers.has('next-action')

  // Machine-to-machine routes that carry their own credentials: cron routes
  // require the CRON_SECRET bearer token (Vercel's cron caller sends a short
  // non-browser UA), and one-click unsubscribe POSTs come from mailbox
  // provider servers holding a per-subscription token. The Bulletin preview
  // source, the Bulletin title hook and the public API key verifier require
  // their own bearer secrets and are called from other servers. The signal inbox receives webhooks
  // from PostHog, Grafana, the Vercel log drain and the fleet host, each
  // with a short non-browser UA; it verifies a bearer secret or Vercel's
  // HMAC signature itself (src/lib/signals/auth.ts).
  const machineAuthRoute =
    pathname.startsWith('/api/cron/') ||
    pathname === '/api/digest/email/unsubscribe' ||
    pathname === '/api/search-alerts/email/unsubscribe' ||
    pathname === '/api/bulletin/preview-board' ||
    (pathname === '/api/bulletin/titles' && request.method === 'POST') ||
    pathname === '/api/internal/public-api/keys/verify' ||
    (pathname === '/api/public-data' && request.method === 'POST') ||
    (pathname.startsWith('/api/signals/') && request.method === 'POST')

  // ── Stage 1: Bot User-Agent Detection (all routes) ──────────────────────
  if (
    !previewBot &&
    !publicInformationRead &&
    !monitoringHealthRoute &&
    !machineAuthRoute
  ) {
    // Block empty or missing UA
    if (!ua || ua.trim().length === 0) {
      return blocked(403, 'Forbidden')
    }

    // Block suspiciously short UAs (real browsers have 100+ char UAs)
    if (ua.length < 30) {
      return blocked(403, 'Forbidden')
    }

    // Block known bot/scraper UA strings
    if (isBotUA(ua)) {
      return blocked(403, 'Forbidden')
    }
  }

  // ── Stage 2: Browser Header Fingerprinting (page navigations only) ──────
  if (
    pageRoute &&
    !previewBot &&
    !publicInformationRead &&
    !isServerAction &&
    !isRscRequest
  ) {
    const accept = request.headers.get('accept') || ''
    const acceptLang = request.headers.get('accept-language')
    const acceptEnc = request.headers.get('accept-encoding') || ''

    // Real browsers request text/html for page navigations
    const hasHtmlAccept = accept.includes('text/html')
    // Real browsers always send Accept-Language
    const hasLang = !!acceptLang
    // Real browsers support gzip or br
    const hasCompression =
      acceptEnc.includes('gzip') || acceptEnc.includes('br')

    if (!hasHtmlAccept || !hasLang || !hasCompression) {
      return blocked(403, 'Forbidden')
    }
  }

  // ── Stage 3: Geo-Aware Rate Limiting (all page routes) ──────────────────
  // Skipped in development — local reloads and devtools hot-refreshes easily
  // burn through the 30 req/min budget and lock you out for a minute.
  if (
    pageRoute &&
    !isRoutePrefetch &&
    !isSameOriginClientFetch &&
    process.env.NODE_ENV !== 'development'
  ) {
    const ip = getIp(request)
    const country = request.headers.get('x-vercel-ip-country') || ''
    const isSG = country === 'SG'
    const searchCrawler = isSearchCrawler(ua)
    const maxRequests = searchCrawler
      ? IN_MEMORY_MAX_SEARCH_CRAWLER
      : isSG
        ? IN_MEMORY_MAX_SG
        : IN_MEMORY_MAX_DEFAULT

    cleanupStaleEntries()

    // Cookie-based rate limit (works across serverless instances)
    const cookieMaxRequests = searchCrawler
      ? IN_MEMORY_MAX_SEARCH_CRAWLER
      : isSG
        ? 5
        : 30
    const rlCookie = request.cookies.get('__rl')?.value
    const rlData = parseCookieRateLimit(rlCookie)
    const now = Date.now()

    let cookieLimited = false
    let newRlData: RateLimitData

    if (rlData && now - rlData.s < RATE_LIMIT_WINDOW_MS) {
      // Within current window
      if (rlData.c >= cookieMaxRequests) {
        cookieLimited = true
      }
      newRlData = { c: rlData.c + 1, s: rlData.s }
    } else {
      // New window
      newRlData = { c: 1, s: now }
    }

    // In-memory rate limit (secondary)
    const memoryLimited = checkInMemoryRateLimit(`page:${ip}`, maxRequests)

    if (cookieLimited || memoryLimited) {
      const resp = blocked(429, 'Too Many Requests', { 'Retry-After': '60' })
      resp.cookies.set('__rl', encodeCookieRateLimit(newRlData), {
        path: '/',
        maxAge: 60,
        sameSite: 'lax',
        httpOnly: true,
      })
      return resp
    }

    // Update the cookie for non-limited requests (carried forward in Stage 5 response)
    // We'll set it on the final response below
    ;(request as any).__newRlData = newRlData
  }

  // ── Stage 3b: In-Memory Rate Limit for /api/* routes ───────────────────
  // The page-route rate-limit above intentionally skips /api/ so JSON
  // endpoints don't fight with the cookie/challenge flow. But unprotected
  // /api routes are a cheap DoS target, so apply the in-memory IP bucket
  // (no cookie, no challenge) here. Tighter quota than page routes.
  //
  // `/api/me/saved/v1/sync` is exempted from the small default 20/5 req/min
  // shared IP bucket so large like/bookmark backfills do not stall; per AGENTS.md
  // we do not add a new per-IP in-memory middleware limiter here and instead
  // enforce per-owner / per-installation throttling server-side.
  if (
    pathname.startsWith('/api/') &&
    !monitoringHealthRoute &&
    pathname !== '/api/me/saved/v1/sync' &&
    process.env.NODE_ENV !== 'development'
  ) {
    const ip = getIp(request)
    const country = request.headers.get('x-vercel-ip-country') || ''
    const isSG = country === 'SG'
    const { bucket, maxRequests } = getApiRateLimitPolicy(
      pathname,
      request.method,
      isSG,
    )

    cleanupStaleEntries()

    if (checkInMemoryRateLimit(`${bucket}:${ip}`, maxRequests)) {
      const resp = new NextResponse(
        JSON.stringify({ error: 'Too Many Requests' }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': '60',
          },
        },
      )
      return addSecurityHeaders(resp)
    }
  }

  // ── Stage 4: JS Challenge Gate (all page routes, first visit) ───────────
  if (pageRoute && !previewBot && !publicInformationRead) {
    const challengeCookie = request.cookies.get('__cc')?.value
    if (!isValidChallengeCookie(challengeCookie)) {
      const challengeHtml = buildChallengeHtml(request.url)
      const resp = new NextResponse(challengeHtml, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      })
      // Still set rate limit cookie on challenge response
      const newRlData = (request as any).__newRlData as
        | RateLimitData
        | undefined
      if (newRlData) {
        resp.cookies.set('__rl', encodeCookieRateLimit(newRlData), {
          path: '/',
          maxAge: 60,
          sameSite: 'lax',
          httpOnly: true,
        })
      }
      return addSecurityHeaders(resp)
    }
  }

  // ── Stage 5: Conditional Supabase Session Refresh ───────────────────────
  let response: NextResponse

  const loginRequired = requiresLogin(pathname)
  const guestPreview =
    pathname === '/search' ||
    /^\/user-dir\/?$/.test(pathname) ||
    /^\/user\/[^/]+\/?$/.test(pathname) ||
    sharedAskLink(request.nextUrl)
  // In local development the member preview (see the end of this function)
  // stands in for a signed-in viewer, so it passes the login wall too.
  let authenticated =
    process.env.NODE_ENV === 'development' &&
    (request.nextUrl.searchParams.get('as') === 'member' ||
      (request.cookies.get('dev_as_member')?.value === '1' &&
        request.nextUrl.searchParams.get('as') !== 'guest'))

  // Chunked Supabase sessions use -auth-token.0, -auth-token.1, etc.
  const hasAuthCookies = request.cookies
    .getAll()
    .some((c) => /^sb-.+-auth-token(?:\.\d+)?$/.test(c.name))

  if (hasAuthCookies) {
    try {
      const client = createMiddlewareClient(request)
      if (loginRequired) {
        const { data, error } = await client.supabase.auth.getUser()
        authenticated ||= !error && Boolean(data.user)
      } else {
        await client.supabase.auth.getSession()
      }
      response = client.response
    } catch {
      response = NextResponse.next({ request: { headers: request.headers } })
    }
  } else {
    response = NextResponse.next({ request: { headers: request.headers } })
  }

  // Signed-out profile and directory views are the same for everyone, so
  // they are served by the cached /guest routes instead of the per-viewer
  // pages. The URL stays public, and only this response may skip the private
  // cache header.
  const guestProfileRewrite =
    loginRequired &&
    !authenticated &&
    guestPreview &&
    request.method === 'GET' &&
    pathname.startsWith('/user')

  if (loginRequired) {
    if (!authenticated && !guestPreview) {
      const returnUrl = request.nextUrl.clone()
      returnUrl.searchParams.delete('_rsc')
      const denied = pathname.startsWith('/api/')
        ? NextResponse.json(
            { error: 'Authentication required' },
            { status: 401 },
          )
        : NextResponse.redirect(
            new URL(
              loginHref(returnUrl.pathname + returnUrl.search),
              request.url,
            ),
          )
      for (const cookie of response.cookies.getAll()) denied.cookies.set(cookie)
      for (const name of ['cache-control', 'expires', 'pragma']) {
        const value = response.headers.get(name)
        if (value) denied.headers.set(name, value)
      }
      response = denied
    } else if (guestProfileRewrite) {
      response = rewriteToGuestView(request, `/guest${pathname}`, response)
    }
    if (!guestProfileRewrite) {
      response.headers.set('Cache-Control', 'private, no-store')
    }
    response.headers.set('X-Robots-Tag', 'noindex')
  }

  // Tweet permalinks show conversation only to visitors with live opt-in
  // consent, which needs a session. Without a session cookie every visitor
  // sees the same main-tweet preview, so it comes from the cached guest route
  // and the consent-checked page is rendered only for signed-in visitors.
  if (
    request.method === 'GET' &&
    !hasAuthCookies &&
    /^\/tweets\/\d{1,20}\/?$/.test(pathname)
  ) {
    response = rewriteToGuestView(request, `/guest${pathname}`, response)
  }

  // Trends explorer series reads are member-only. Visitors without a session
  // cookie get the cached preview of this week's terms instead of a redirect.
  if (
    request.method === 'GET' &&
    !hasAuthCookies &&
    !request.cookies.has('dev_as_member') &&
    !request.nextUrl.searchParams.has('as') &&
    /^\/trends\/?$/.test(pathname)
  ) {
    response = rewriteToGuestView(request, '/guest/trends', response)
  }

  // The signed-out homepage is the same for everyone and is the most
  // requested page, so visitors without a session cookie share the cached
  // guest render. A session cookie, even a stale one, gets the per-viewer
  // page, which decides the hero actions from the live session.
  if (
    (request.method === 'GET' || request.method === 'HEAD') &&
    !hasAuthCookies &&
    !request.cookies.has('dev_as_member') &&
    !request.nextUrl.searchParams.has('as') &&
    pathname === '/'
  ) {
    response = rewriteToGuestView(request, '/guest/home', response)
  }

  // ── Stage 6: Security Headers (all responses) ──────────────────────────
  addSecurityHeaders(response)
  if (
    pathname === '/bulletin' ||
    pathname === '/admin/bulletin' ||
    pathname === '/birdseye' ||
    pathname.startsWith('/birdseye/') ||
    // Admin research tools: per-viewer, never cached or indexed.
    pathname === '/tools/warm-paths' ||
    pathname.startsWith('/api/birdseye/') ||
    pathname === '/me/saved' ||
    pathname.startsWith('/me/saved/') ||
    pathname.startsWith('/api/me/saved/')
  ) {
    response.headers.set('Cache-Control', 'private, no-store')
    response.headers.set('Referrer-Policy', 'no-referrer')
    response.headers.set('X-Robots-Tag', 'noindex, nofollow')
  } else if (isNoindexPath(pathname)) {
    response.headers.set('X-Robots-Tag', 'noindex')
  }

  // Set rate limit cookie on final response
  const newRlData = (request as any).__newRlData as RateLimitData | undefined
  if (newRlData) {
    response.cookies.set('__rl', encodeCookieRateLimit(newRlData), {
      path: '/',
      maxAge: 60,
      sameSite: 'lax',
      httpOnly: true,
    })
  }

  // Member preview: visiting any page with ?as=member sets a cookie so the
  // whole app (nav included) renders the signed-in experience without an
  // account; ?as=guest clears it. Enabled in development, and on deployments
  // that opt in via NEXT_PUBLIC_ENABLE_MEMBER_PREVIEW (e.g. staging previews
  // where X sign-in isn't wired up). Keep the flag unset in production.
  if (memberPreviewEnabled()) {
    const as = request.nextUrl.searchParams.get('as')
    if (as === 'member') {
      response.cookies.set('dev_as_member', '1', { path: '/', sameSite: 'lax' })
    } else if (as === 'guest') {
      response.cookies.delete('dev_as_member')
    }
  }

  return response
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - images/ (static assets in /public/images, e.g. featured-app thumbnails)
     * - audio/ (static assets in /public/audio, e.g. the digest jingle)
     * - icon.png / apple-icon.png (Next.js app-icon convention)
     * - favicon.ico (favicon file)
     * - robots.txt (crawler rules)
     * - sitemap.xml (sitemap)
     * - .well-known/workflow/ (authenticated Workflow queue delivery)
     * - api/library/cover/ (CA Library covers: the image optimizer fetches
     *   them with no browser headers; the route serves only covers the
     *   library worker recorded, CDN-cached for 30 days)
     */
    '/((?!_next/static|_next/image|api/library/cover/|images/|audio/|icon\\.png|apple-icon\\.png|favicon\\.ico|robots\\.txt|sitemap\\.xml|\\.well-known/workflow/).*)',
  ],
}
