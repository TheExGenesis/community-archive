#!/usr/bin/env node
/**
 * Local Saved collections gateway stand-in (Option 2 full local stack).
 *
 * Strictly loopback-only (`127.0.0.1`). Reads live `private.saved_sources` and
 * `private.saved_items` from local Postgres (`127.0.0.1:54322`), overlays them
 * onto the synthetic archive likes baseline in
 * `docs/examples/saved-collections.json`, serves `/saved-status`,
 * `/saved-collections`, and `/tweet-cards` (plus `/analytics/tweet-cards`), and
 * optionally proxies unknown tweet-card IDs to the local ClickHouse gateway
 * (`~/ca-local/gateway/gateway.py` on `http://127.0.0.1:8795`).
 *
 * Never modifies ClickHouse or connects to any non-localhost database.
 */
import { timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..')
const FIXTURE_PATH = path.join(
  REPO_ROOT,
  'docs',
  'examples',
  'saved-collections.json',
)

const HOST = '127.0.0.1'
const PORT = Number(process.env.SAVED_LOCAL_GATEWAY_PORT ?? 8797)
const TOKEN =
  process.env.CLICKHOUSE_SAVED_API_TOKEN ||
  process.env.CLICKHOUSE_ANALYTICS_API_TOKEN ||
  'local-dev-token'
const DATABASE_URL =
  process.env.SAVED_LOCAL_DATABASE_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const UPSTREAM_CARDS_URL =
  process.env.LOCAL_CLICKHOUSE_GATEWAY_URL || 'http://127.0.0.1:8795'
const UPSTREAM_CARDS_TOKEN =
  process.env.LOCAL_CLICKHOUSE_GATEWAY_TOKEN || 'local-dev-token'
const AUTO_SEED_OWNER_111 = process.env.SAVED_SEED_OWNER_111 !== 'false'

const parsedDbUrl = new URL(DATABASE_URL)
if (
  parsedDbUrl.hostname !== '127.0.0.1' &&
  parsedDbUrl.hostname !== 'localhost'
) {
  console.error(
    `[saved-local-gateway] Refusing non-localhost database host: ${parsedDbUrl.hostname}`,
  )
  process.exit(1)
}

const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'))
const fixtureCardsById = new Map(
  fixture.gatewayCards.data.tweets.map((card) => [String(card.tweetId), card]),
)
const archiveLikesByOwner = new Map()
for (const row of fixture.workerOutput.account_likes) {
  if (row.is_tombstone !== 0) continue
  const owner = String(row.account_id)
  let set = archiveLikesByOwner.get(owner)
  if (!set) {
    set = new Set()
    archiveLikesByOwner.set(owner, set)
  }
  set.add(String(row.liked_tweet_id))
}

const sql = postgres(DATABASE_URL, {
  max: 4,
  idle_timeout: 20,
  connect_timeout: 5,
})

function isAuthorized(req) {
  const auth = req.headers.authorization || ''
  if (!auth.startsWith('Bearer ')) return false
  const supplied = Buffer.from(auth.slice('Bearer '.length))
  const wanted = Buffer.from(TOKEN)
  return supplied.length === wanted.length && timingSafeEqual(supplied, wanted)
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(payload)
}

function compareNumericTweetIdsDesc(a, b) {
  const diff = BigInt(b) - BigInt(a)
  return diff > 0n ? 1 : diff < 0n ? -1 : 0
}

function latestSavedDate(entry) {
  if (entry.likedAt && entry.bookmarkedAt) {
    return Date.parse(entry.likedAt) >= Date.parse(entry.bookmarkedAt)
      ? entry.likedAt
      : entry.bookmarkedAt
  }
  return entry.bookmarkedAt ?? entry.likedAt ?? null
}

function matchesDateRange(timestamp, from, to) {
  if (!from && !to) return true
  if (!timestamp) return false
  const valueMs = Date.parse(timestamp)
  if (!Number.isFinite(valueMs)) return false
  if (from) {
    const fromMs = /^\d{4}-\d{2}-\d{2}$/.test(from)
      ? Date.parse(`${from}T00:00:00.000Z`)
      : Date.parse(from)
    if (valueMs < fromMs) return false
  }
  if (to) {
    const toMs = /^\d{4}-\d{2}-\d{2}$/.test(to)
      ? Date.parse(`${to}T23:59:59.999Z`)
      : Date.parse(to)
    if (valueMs > toMs) return false
  }
  return true
}

function matchesFilters(entry, card, filters) {
  if (filters.author) {
    if (!card || String(card.username ?? '').toLowerCase() !== filters.author) {
      return false
    }
  }
  if (filters.tweetDateFrom || filters.tweetDateTo) {
    if (
      !card ||
      !matchesDateRange(
        card.createdAt,
        filters.tweetDateFrom,
        filters.tweetDateTo,
      )
    ) {
      return false
    }
  }
  if (filters.savedDateFrom || filters.savedDateTo) {
    const saved = latestSavedDate(entry)
    if (!matchesDateRange(saved, filters.savedDateFrom, filters.savedDateTo)) {
      return false
    }
  }
  if (filters.hasMedia !== null) {
    const hasMedia = Boolean(card && Array.isArray(card.media) && card.media.length > 0)
    if (hasMedia !== filters.hasMedia) return false
  }
  if (filters.isReply !== null) {
    const isReply = Boolean(card && card.replyToTweetId)
    if (isReply !== filters.isReply) return false
  }
  return true
}

function matchesKeyword(card, query) {
  const haystack = String(card.fullText ?? '').toLowerCase()
  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
  return terms.every((term) => haystack.includes(term))
}

async function fetchUpstreamCards(ids) {
  if (ids.length === 0 || !UPSTREAM_CARDS_URL) return new Map()
  try {
    const url = new URL('/analytics/tweet-cards', UPSTREAM_CARDS_URL)
    url.searchParams.set('ids', ids.join(','))
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${UPSTREAM_CARDS_TOKEN}` },
      signal: AbortSignal.timeout(4000),
    })
    if (!resp.ok) return new Map()
    const body = await resp.json()
    const out = new Map()
    for (const card of body?.data?.tweets ?? []) {
      if (card?.tweetId) out.set(String(card.tweetId), card)
    }
    return out
  } catch {
    return new Map()
  }
}

async function resolveCardsForIds(ids) {
  const result = new Map()
  const missing = []
  for (const id of ids) {
    const localCard = fixtureCardsById.get(id)
    if (localCard) {
      result.set(id, localCard)
    } else {
      missing.push(id)
    }
  }
  if (missing.length > 0) {
    const upstream = await fetchUpstreamCards(missing)
    for (const [id, card] of upstream.entries()) {
      result.set(id, card)
    }
  }
  return result
}

/**
 * Idempotently seeds owner `111`'s initial rows from saved-collections.json
 * ONLY when `private.saved_sources` has zero rows for owner `111` (so a user
 * Delete/Disconnect is never undone by a restart or subsequent request).
 */
async function maybeSeedOwner111() {
  if (!AUTO_SEED_OWNER_111) return false
  const ownerAccountId = String(fixture.verifiedOwner)

  const existingSources = await sql`
    SELECT kind FROM private.saved_sources WHERE owner_account_id = ${ownerAccountId}
  `
  if (existingSources.length > 0) return false

  const users = await sql`
    SELECT id FROM auth.users
    WHERE raw_app_meta_data->>'provider_id' = ${ownerAccountId}
    ORDER BY created_at ASC
    LIMIT 1
  `
  if (users.length === 0) return false
  const ownerUserId = users[0].id

  const ownerRows = fixture.proposedPrivateRows.filter(
    (row) => String(row.owner_id) === ownerAccountId,
  )

  await sql.begin(async (tx) => {
    const check = await tx`
      SELECT kind FROM private.saved_sources WHERE owner_account_id = ${ownerAccountId}
    `
    if (check.length > 0) return

    for (const kind of ['like', 'bookmark']) {
      const kindRows = ownerRows.filter((row) => row.kind === kind)
      const writeRev = kindRows.reduce(
        (acc, row) => Math.max(acc, Number(row.revision)),
        0,
      )
      const removalRev = kindRows
        .filter((row) => row.state === 'removed')
        .reduce((acc, row) => Math.max(acc, Number(row.revision)), 0)
      const lastObserved = kindRows
        .map((row) => row.observed_at)
        .filter(Boolean)
        .sort()
        .at(-1) ?? null

      await tx`
        INSERT INTO private.saved_sources (
          owner_account_id,
          kind,
          owner_user_id,
          enabled,
          paused,
          generation,
          write_revision,
          removal_revision,
          last_synced_at,
          last_observed_at,
          backfill_status
        ) VALUES (
          ${ownerAccountId},
          ${kind},
          ${ownerUserId},
          true,
          false,
          1,
          ${writeRev},
          ${removalRev},
          ${lastObserved},
          ${lastObserved},
          'partial'
        )
        ON CONFLICT (owner_account_id, kind) DO NOTHING
      `
    }

    for (const row of ownerRows) {
      await tx`
        INSERT INTO private.saved_items (
          owner_account_id,
          kind,
          tweet_id,
          state,
          provenance,
          saved_at,
          observed_at,
          removed_at,
          source_position,
          generation,
          revision
        ) VALUES (
          ${ownerAccountId},
          ${row.kind},
          ${String(row.tweet_id)},
          ${row.state},
          ${row.source},
          ${row.saved_at},
          ${row.observed_at},
          ${row.state === 'removed' ? row.observed_at : null},
          ${row.source_position},
          ${Number(row.generation)},
          ${Number(row.revision)}
        )
        ON CONFLICT (owner_account_id, kind, tweet_id) DO NOTHING
      `
    }
  })

  console.log(
    `[saved-local-gateway] Seeded initial owner ${ownerAccountId} rows into local Postgres`,
  )
  return true
}

async function loadOwnerProjection(ownerAccountId) {
  if (ownerAccountId === String(fixture.verifiedOwner)) {
    await maybeSeedOwner111()
  }

  const sources = await sql`
    SELECT kind, generation, write_revision, removal_revision, updated_at
    FROM private.saved_sources
    WHERE owner_account_id = ${ownerAccountId}
  `
  const byKind = {
    like: { generation: 1, writeRevision: 0, removalRevision: 0, updatedAt: '' },
    bookmark: { generation: 1, writeRevision: 0, removalRevision: 0, updatedAt: '' },
  }
  for (const row of sources) {
    if (row.kind === 'like' || row.kind === 'bookmark') {
      byKind[row.kind] = {
        generation: Number(row.generation),
        writeRevision: Number(row.write_revision),
        removalRevision: Number(row.removal_revision),
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : '',
      }
    }
  }

  const items = await sql`
    SELECT kind, tweet_id, state, saved_at, observed_at, source_position, generation, revision
    FROM private.saved_items
    WHERE owner_account_id = ${ownerAccountId}
      AND (
        (kind = 'like' AND generation = ${byKind.like.generation})
        OR (kind = 'bookmark' AND generation = ${byKind.bookmark.generation})
      )
  `

  const entries = new Map()
  const ensure = (tweetId) => {
    let existing = entries.get(tweetId)
    if (!existing) {
      existing = {
        tweetId,
        liked: false,
        bookmarked: false,
        likedAt: null,
        bookmarkedAt: null,
        savedPosition: null,
      }
      entries.set(tweetId, existing)
    }
    return existing
  }

  // 1. Archive likes baseline (synthetic fixture for owner 111 / 222).
  for (const tweetId of archiveLikesByOwner.get(ownerAccountId) ?? []) {
    ensure(tweetId).liked = true
  }

  // 2. Live private overrides from local Postgres at each kind's current generation.
  for (const row of items) {
    const entry = ensure(String(row.tweet_id))
    const savedIso = row.saved_at ? new Date(row.saved_at).toISOString() : null
    if (row.kind === 'like') {
      if (row.state === 'removed') {
        entry.liked = false
        entry.likedAt = null
      } else {
        entry.liked = true
        entry.likedAt = savedIso
      }
    } else if (row.kind === 'bookmark') {
      if (row.state === 'removed') {
        entry.bookmarked = false
        entry.bookmarkedAt = null
      } else {
        entry.bookmarked = true
        entry.bookmarkedAt = savedIso
        entry.savedPosition =
          row.source_position !== null ? Number(row.source_position) : null
      }
    }
  }

  const members = Array.from(entries.values()).filter(
    (entry) => entry.liked || entry.bookmarked,
  )
  const cardsMap = await resolveCardsForIds(members.map((m) => m.tweetId))
  const counts = {
    likes: members.filter((m) => m.liked).length,
    bookmarks: members.filter((m) => m.bookmarked).length,
    both: members.filter((m) => m.liked && m.bookmarked).length,
    distinct: members.length,
  }
  const cardCount = members.filter((m) => cardsMap.has(m.tweetId)).length
  const coverage = {
    cards: cardCount,
    indexed: null,
    unavailable: members.length - cardCount,
  }
  const archiveRevision = `local-l${byKind.like.generation}-${byKind.like.writeRevision}-b${byKind.bookmark.generation}-${byKind.bookmark.writeRevision}`

  return { byKind, members, cardsMap, counts, coverage, archiveRevision }
}

function encodeCursor(payload) {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

function decodeCursor(raw) {
  return JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    req.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > 256 * 1024) {
        reject(new Error('payload_too_large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) return resolve({})
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(new Error('invalid_json'))
      }
    })
    req.on('error', reject)
  })
}

async function handleSavedStatus(res, body) {
  const ownerId = String(body?.ownerId ?? body?.owner_id ?? '')
  if (!/^\d{1,20}$/.test(ownerId)) {
    return sendJson(res, 400, { error: 'Invalid ownerId' })
  }
  const { byKind, counts, coverage, archiveRevision } =
    await loadOwnerProjection(ownerId)
  return sendJson(res, 200, {
    archiveRevision,
    like: {
      appliedGeneration: byKind.like.generation,
      appliedRevision: byKind.like.writeRevision,
    },
    bookmark: {
      appliedGeneration: byKind.bookmark.generation,
      appliedRevision: byKind.bookmark.writeRevision,
    },
    counts,
    coverage,
  })
}

async function handleSavedCollections(res, body) {
  const ownerId = String(body?.ownerId ?? body?.owner_id ?? '')
  if (!/^\d{1,20}$/.test(ownerId)) {
    return sendJson(res, 400, { error: 'Invalid ownerId' })
  }
  const scope = body?.scope || 'all'
  const mode = body?.mode || 'browse'
  const query = body?.query ?? body?.q ?? ''
  const sort = body?.sort || 'newest'
  const limit = Math.min(100, Math.max(1, Number(body?.limit || 30) || 30))
  const cursorRaw = body?.cursor || null
  const rawFilters = body?.filters || {}
  const filters = {
    author:
      (rawFilters.author || body?.author || '').toLowerCase().replace(/^@/, '') ||
      null,
    tweetDateFrom: rawFilters.tweetDateFrom || body?.tweet_date_from || null,
    tweetDateTo: rawFilters.tweetDateTo || body?.tweet_date_to || null,
    savedDateFrom: rawFilters.savedDateFrom || body?.saved_date_from || null,
    savedDateTo: rawFilters.savedDateTo || body?.saved_date_to || null,
    hasMedia:
      typeof rawFilters.hasMedia === 'boolean'
        ? rawFilters.hasMedia
        : body?.has_media === '1'
          ? true
          : body?.has_media === '0'
            ? false
            : null,
    isReply:
      typeof rawFilters.isReply === 'boolean'
        ? rawFilters.isReply
        : body?.is_reply === '1'
          ? true
          : body?.is_reply === '0'
            ? false
            : null,
  }

  const { byKind, members, cardsMap, counts, coverage, archiveRevision } =
    await loadOwnerProjection(ownerId)

  const filtersKey = JSON.stringify(filters)
  let offset = 0
  if (cursorRaw) {
    try {
      const decoded = decodeCursor(cursorRaw)
      if (
        decoded.ownerId !== ownerId ||
        decoded.scope !== scope ||
        decoded.mode !== mode ||
        decoded.query !== query ||
        decoded.sort !== sort ||
        decoded.filtersKey !== filtersKey ||
        decoded.archiveRevision !== archiveRevision ||
        !Number.isSafeInteger(decoded.offset) ||
        decoded.offset < 0
      ) {
        return sendJson(res, 400, { error: 'Invalid or stale cursor' })
      }
      offset = decoded.offset
    } catch {
      return sendJson(res, 400, { error: 'Malformed cursor' })
    }
  }

  let filtered = members.filter((entry) => {
    if (scope === 'likes') return entry.liked
    if (scope === 'bookmarks') return entry.bookmarked
    if (scope === 'both') return entry.liked && entry.bookmarked
    if (scope === 'unavailable') return !cardsMap.has(entry.tweetId)
    return true
  })

  if (scope !== 'unavailable') {
    filtered = filtered.filter((entry) => cardsMap.has(entry.tweetId))
  }

  filtered = filtered.filter((entry) =>
    matchesFilters(entry, cardsMap.get(entry.tweetId) ?? null, filters),
  )

  if (mode === 'keyword' && query.trim()) {
    filtered = filtered.filter((entry) => {
      const card = cardsMap.get(entry.tweetId)
      return card ? matchesKeyword(card, query) : false
    })
  }

  filtered.sort((a, b) => {
    if (sort === 'recently_saved') {
      const aSaved = latestSavedDate(a)
      const bSaved = latestSavedDate(b)
      const aDated = aSaved !== null
      const bDated = bSaved !== null
      if (aDated !== bDated) return aDated ? -1 : 1
      if (aSaved && bSaved) {
        const diff = Date.parse(bSaved) - Date.parse(aSaved)
        if (diff !== 0) return diff
      }
      return compareNumericTweetIdsDesc(a.tweetId, b.tweetId)
    }
    const aCard = cardsMap.get(a.tweetId)
    const bCard = cardsMap.get(b.tweetId)
    if (aCard && bCard) {
      const diff = Date.parse(bCard.createdAt) - Date.parse(aCard.createdAt)
      if (diff !== 0) return diff
    }
    return compareNumericTweetIdsDesc(a.tweetId, b.tweetId)
  })

  const page = filtered.slice(offset, offset + limit)
  const nextCursor =
    offset + limit < filtered.length
      ? encodeCursor({
          offset: offset + limit,
          ownerId,
          scope,
          mode,
          query,
          sort,
          filtersKey,
          archiveRevision,
        })
      : null

  const items = page.map((entry) => ({
    tweetId: entry.tweetId,
    liked: entry.liked,
    bookmarked: entry.bookmarked,
    likedAt: entry.likedAt,
    bookmarkedAt: entry.bookmarkedAt,
    savedGroup: latestSavedDate(entry) !== null ? 'dated' : 'undated',
  }))

  return sendJson(res, 200, {
    revision: {
      archive: archiveRevision,
      like: {
        generation: byKind.like.generation,
        writeRevision: byKind.like.writeRevision,
        removalRevision: byKind.like.removalRevision,
        appliedGeneration: byKind.like.generation,
        appliedRevision: byKind.like.writeRevision,
      },
      bookmark: {
        generation: byKind.bookmark.generation,
        writeRevision: byKind.bookmark.writeRevision,
        removalRevision: byKind.bookmark.removalRevision,
        appliedGeneration: byKind.bookmark.generation,
        appliedRevision: byKind.bookmark.writeRevision,
      },
    },
    syncPending: false,
    counts,
    coverage,
    items,
    nextCursor,
  })
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${HOST}:${PORT}`)

    if (req.method === 'GET' && url.pathname === '/health') {
      return sendJson(res, 200, { ok: true, service: 'saved-local-gateway' })
    }

    if (!isAuthorized(req)) {
      return sendJson(res, 401, { error: 'Unauthorized' })
    }

    if (
      req.method === 'GET' &&
      (url.pathname === '/tweet-cards' ||
        url.pathname === '/analytics/tweet-cards')
    ) {
      const ids = Array.from(
        new Set(
          (url.searchParams.get('ids') || '')
            .split(',')
            .map((s) => s.trim())
            .filter((s) => /^\d{1,20}$/.test(s)),
        ),
      ).slice(0, 100)
      const cardsMap = await resolveCardsForIds(ids)
      const tweets = ids.flatMap((id) =>
        cardsMap.has(id) ? [cardsMap.get(id)] : [],
      )
      return sendJson(res, 200, { data: { tweets } })
    }

    if (req.method === 'POST' && url.pathname === '/saved-status') {
      const body = await readJsonBody(req)
      return handleSavedStatus(res, body)
    }

    if (req.method === 'POST' && url.pathname === '/saved-collections') {
      const body = await readJsonBody(req)
      return handleSavedCollections(res, body)
    }

    return sendJson(res, 404, { error: 'Not found' })
  } catch (error) {
    if (error instanceof Error && error.message === 'payload_too_large') {
      return sendJson(res, 413, { error: 'Payload too large' })
    }
    if (error instanceof Error && error.message === 'invalid_json') {
      return sendJson(res, 400, { error: 'Invalid JSON body' })
    }
    console.error('[saved-local-gateway] error:', error)
    return sendJson(res, 500, { error: 'Local gateway error' })
  }
})

async function main() {
  if (process.argv.includes('--seed-only')) {
    const seeded = await maybeSeedOwner111()
    console.log(
      seeded
        ? '[saved-local-gateway] Seed complete.'
        : '[saved-local-gateway] Nothing seeded (already seeded or owner 111 not in auth.users yet).',
    )
    await sql.end()
    return
  }

  await maybeSeedOwner111().catch((err) => {
    console.warn('[saved-local-gateway] Initial seed skipped:', err.message)
  })

  server.listen(PORT, HOST, () => {
    console.log(
      `[saved-local-gateway] Listening on http://${HOST}:${PORT} (upstream cards: ${UPSTREAM_CARDS_URL})`,
    )
  })

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, async () => {
      server.close()
      await sql.end({ timeout: 2 })
      process.exit(0)
    })
  }
}

main()
