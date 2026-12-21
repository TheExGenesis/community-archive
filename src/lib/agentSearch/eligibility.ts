import 'server-only'
import { cookies } from 'next/headers'
import type { User } from '@supabase/supabase-js'
import { getCurrentUser } from '@/lib/portal/auth'
import {
  createServerClient,
  createServerServiceRoleClient,
} from '@/utils/supabase'

export type AgentSearchViewer = {
  accountId: string
  userId: string | null
  preview: boolean
}

export type AgentSearchViewerResult =
  | { ok: true; viewer: AgentSearchViewer }
  | { ok: false; reason: 'signed_out' | 'not_eligible' }

export type AgentSearchAccess =
  | AgentSearchViewerResult
  | { ok: false; reason: 'unavailable' }

/** The HTTP status for a refused viewer. */
export function agentSearchAccessStatus(
  reason: 'signed_out' | 'not_eligible' | 'unavailable',
): number {
  return reason === 'signed_out' ? 401 : reason === 'unavailable' ? 503 : 403
}

/**
 * getAgentSearchViewer for routes: a failed eligibility query becomes
 * 'unavailable' (503) instead of an unhandled 500, and never a wrong refusal.
 */
export async function getAgentSearchAccess(): Promise<AgentSearchAccess> {
  try {
    return await getAgentSearchViewer()
  } catch (error) {
    console.error('[agent-search] eligibility check failed', error)
    return { ok: false, reason: 'unavailable' }
  }
}

const ACCOUNT_ID_PATTERN = /^\d{1,20}$/

// Trusted identity only: app_metadata comes from the X provider, while
// user_metadata is client-mutable and never used here.
function trustedAccountId(user: User): string | null {
  const accountId = user.app_metadata?.provider_id
  return typeof accountId === 'string' && ACCOUNT_ID_PATTERN.test(accountId)
    ? accountId
    : null
}

function trustedUsername(user: User): string {
  const raw =
    user.app_metadata?.user_name ||
    user.app_metadata?.preferred_username ||
    user.app_metadata?.username ||
    ''
  return String(raw)
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/[^a-z0-9_]/g, '')
}

type ConsentRow = {
  user_id: string | null
  twitter_user_id: string | null
  username: string | null
  opted_in: boolean | null
  explicit_optout: boolean | null
}

/**
 * Who may ask: a signed-in member who has opted in or has a completed archive
 * upload, with no explicit opt-out. In development, the member preview cookie
 * stands in for an eligible viewer with account id 'dev'. Only local
 * development counts: on a deployed preview every cookie holder would share
 * the 'dev' account, its quota and its runs. Query failures
 * throw so the route can answer 503 rather than wrongly refusing a member.
 */
export async function getAgentSearchViewer(): Promise<AgentSearchViewerResult> {
  const cookieStore = await cookies()
  if (
    process.env.NODE_ENV === 'development' &&
    cookieStore.get('dev_as_member')?.value === '1'
  ) {
    return {
      ok: true,
      viewer: { accountId: 'dev', userId: null, preview: true },
    }
  }

  const user = await getCurrentUser()
  if (!user) return { ok: false, reason: 'signed_out' }

  const accountId = trustedAccountId(user)
  if (!accountId) return { ok: false, reason: 'not_eligible' }

  // archive_upload is publicly readable under RLS, so the session client is
  // enough. The opt-in/opt-out lookup uses the service role because an admin
  // opt-in or opt-out can be stored with user_id null, and RLS hides such a
  // row from the user.
  const supabase = createServerClient(cookieStore)
  const username = trustedUsername(user)
  const optInFilters = [
    `user_id.eq.${user.id}`,
    `twitter_user_id.eq.${accountId}`,
    ...(username ? [`username.ilike.${username.replace(/_/g, '\\_')}`] : []),
  ].join(',')

  const [uploads, consent] = await Promise.all([
    supabase
      .from('archive_upload')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('upload_phase', 'completed'),
    createServerServiceRoleClient()
      .from('optin')
      .select('user_id, twitter_user_id, username, opted_in, explicit_optout')
      .or(optInFilters),
  ])

  if (uploads.error) {
    throw new Error(`Archive upload check failed: ${uploads.error.message}`)
  }
  if (consent.error) {
    throw new Error(`Opt-in check failed: ${consent.error.message}`)
  }

  let optedIn = false
  let optedOut = false
  for (const row of (consent.data ?? []) as ConsentRow[]) {
    const rowUsername =
      typeof row.username === 'string' ? row.username.toLowerCase() : ''
    const matchesIdentity =
      row.user_id === user.id ||
      row.twitter_user_id === accountId ||
      (username !== '' && rowUsername === username)
    if (!matchesIdentity) continue

    // Opt-outs apply conservatively even when a record is incomplete.
    if (row.explicit_optout === true) optedOut = true

    // Stable provider/user IDs prevent a recycled handle from inheriting
    // another account's opt-in.
    const ownsRecord = row.twitter_user_id
      ? row.twitter_user_id === accountId
      : row.user_id
        ? row.user_id === user.id
        : username !== '' && rowUsername === username
    if (ownsRecord && row.opted_in === true) optedIn = true
  }

  const hasCompletedUpload = (uploads.count ?? 0) > 0
  if (optedOut || (!hasCompletedUpload && !optedIn)) {
    return { ok: false, reason: 'not_eligible' }
  }

  return {
    ok: true,
    viewer: { accountId, userId: user.id, preview: false },
  }
}
