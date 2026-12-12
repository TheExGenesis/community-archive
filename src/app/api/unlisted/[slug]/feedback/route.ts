import { randomUUID } from 'crypto'
import { readFile, writeFile } from 'fs/promises'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { getUnlistedPost } from '@/lib/unlistedPosts'
import {
  addComment,
  applyVote,
  createEmptyStore,
  deleteComment,
  isValidItemKey,
  normalizeStore,
  serializeFeedbackForViewer,
  serializeItemFeedback,
  type UnlistedFeedbackStore,
  type VoteValue,
} from '@/lib/unlistedFeedback'
import { createServerServiceRoleClient } from '@/utils/supabase'

export const runtime = 'nodejs'

// Temporary lightweight JSON store in the existing private `admin-snapshots`
// Supabase Storage bucket (JSON-only, service-role access, zero DB migration).
// Delete `unlisted-feedback/<slug>.json` + this route when retiring the board.
const FEEDBACK_BUCKET = 'admin-snapshots'
const VOTER_COOKIE = 'ca_unlisted_voter'
const VOTER_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/

type RouteContext = { params: Promise<{ slug: string }> }

function objectPathForSlug(slug: string): string {
  return `unlisted-feedback/${slug}.json`
}

function hasServiceRoleConfig(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      (process.env.SUPABASE_SERVICE_ROLE ||
        process.env.NEXT_PUBLIC_LOCAL_SERVICE_ROLE),
  )
}

async function readStore(slug: string): Promise<UnlistedFeedbackStore> {
  if (!hasServiceRoleConfig()) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Feedback storage is not configured')
    }
    try {
      const text = await readFile(
        `/tmp/ca-unlisted-feedback-${slug}.json`,
        'utf8',
      )
      return normalizeStore(JSON.parse(text))
    } catch {
      return createEmptyStore()
    }
  }

  const client = createServerServiceRoleClient()
  const { data, error } = await client.storage
    .from(FEEDBACK_BUCKET)
    .download(objectPathForSlug(slug))

  if (error) {
    const msg = String(error.message ?? '').toLowerCase()
    const status = (error as { statusCode?: string | number }).statusCode
    if (
      status === 404 ||
      status === '404' ||
      msg.includes('not found') ||
      msg.includes('object not found')
    ) {
      return createEmptyStore()
    }
    throw new Error(`Storage read failed: ${error.message}`)
  }
  if (!data) return createEmptyStore()
  const text = await data.text()
  return normalizeStore(JSON.parse(text))
}

async function writeStore(
  slug: string,
  store: UnlistedFeedbackStore,
): Promise<void> {
  const payload = JSON.stringify(store)
  if (!hasServiceRoleConfig()) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Feedback storage is not configured')
    }
    await writeFile(`/tmp/ca-unlisted-feedback-${slug}.json`, payload, 'utf8')
    return
  }

  const client = createServerServiceRoleClient()
  const { error } = await client.storage
    .from(FEEDBACK_BUCKET)
    .upload(objectPathForSlug(slug), Buffer.from(payload, 'utf8'), {
      contentType: 'application/json',
      cacheControl: '0',
      upsert: true,
    })

  if (error) {
    throw new Error(`Storage write failed: ${error.message}`)
  }
}

async function getExistingVoterId(): Promise<string | null> {
  const cookieStore = await cookies()
  const raw = cookieStore.get(VOTER_COOKIE)?.value
  if (raw && VOTER_ID_PATTERN.test(raw)) return raw
  return null
}

function attachVoterCookie(res: NextResponse, voterId: string) {
  res.cookies.set(VOTER_COOKIE, voterId, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  })
}

export async function GET(_request: Request, context: RouteContext) {
  const { slug } = await context.params
  if (!getUnlistedPost(slug)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  try {
    const voterId = await getExistingVoterId()
    const store = await readStore(slug)
    const payload = serializeFeedbackForViewer(slug, store, voterId)
    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    console.error(
      'Unlisted feedback GET failed:',
      error instanceof Error ? error.message : error,
    )
    return NextResponse.json(
      { error: 'Feedback temporarily unavailable' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

export async function POST(request: Request, context: RouteContext) {
  const { slug } = await context.params
  if (!getUnlistedPost(slug)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const action = body.action
  const itemKey = body.itemKey
  if (!isValidItemKey(itemKey)) {
    return NextResponse.json({ error: 'Invalid itemKey' }, { status: 400 })
  }

  const existingVoter = await getExistingVoterId()
  const voterId = existingVoter ?? randomUUID()

  try {
    const store = await readStore(slug)

    if (action === 'vote') {
      const vote = body.vote
      if (vote !== 1 && vote !== -1 && vote !== 0) {
        return NextResponse.json({ error: 'Invalid vote' }, { status: 400 })
      }
      const entry = applyVote(store, itemKey, voterId, vote as VoteValue)
      await writeStore(slug, store)
      const serialized = serializeFeedbackForViewer(slug, store, voterId)
      const res = NextResponse.json(
        {
          itemKey,
          item: serializeItemFeedback(entry, voterId),
          totals: serialized.totals,
          updatedAt: store.updatedAt,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
      if (!existingVoter) attachVoterCookie(res, voterId)
      return res
    }

    if (action === 'comment') {
      const content = typeof body.content === 'string' ? body.content : ''
      const authorName =
        typeof body.authorName === 'string' ? body.authorName : undefined
      const result = addComment(
        store,
        itemKey,
        voterId,
        content,
        authorName,
        randomUUID(),
      )
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: 400 })
      }
      await writeStore(slug, store)
      const serialized = serializeFeedbackForViewer(slug, store, voterId)
      const res = NextResponse.json(
        {
          itemKey,
          item: serializeItemFeedback(result.item, voterId),
          totals: serialized.totals,
          updatedAt: store.updatedAt,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
      if (!existingVoter) attachVoterCookie(res, voterId)
      return res
    }

    if (action === 'delete_comment') {
      const commentId = typeof body.commentId === 'string' ? body.commentId : ''
      if (!commentId) {
        return NextResponse.json(
          { error: 'Missing commentId' },
          { status: 400 },
        )
      }
      const result = deleteComment(store, itemKey, voterId, commentId)
      if (!result.ok) {
        const status = result.error.includes('only delete') ? 403 : 404
        return NextResponse.json({ error: result.error }, { status })
      }
      await writeStore(slug, store)
      const serialized = serializeFeedbackForViewer(slug, store, voterId)
      return NextResponse.json(
        {
          itemKey,
          item: serializeItemFeedback(result.item, voterId),
          totals: serialized.totals,
          updatedAt: store.updatedAt,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (error) {
    console.error(
      'Unlisted feedback POST failed:',
      error instanceof Error ? error.message : error,
    )
    return NextResponse.json(
      { error: 'Could not save feedback' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
