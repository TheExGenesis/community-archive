import 'server-only'
import type { User } from '@supabase/supabase-js'
import { getAccountIdentity } from '@/lib/twitterIdentity'
import { createServerServiceRoleClient } from '@/utils/supabase'

const ACCOUNT_ID_PATTERN = /^\d{1,20}$/

type ConsentRow = {
  user_id: string | null
  twitter_user_id: string | null
  username: string | null
  opted_in: boolean | null
  explicit_optout: boolean | null
}

export type MemberEligibility = {
  /** Active Community Archive member: opted in or completed archive upload, and not explicitly opted out. */
  isMember: boolean
  hasCompletedUpload: boolean
  optedIn: boolean
  optedOut: boolean
  accountId: string | null
  username: string
}

/**
 * Trusted X identity only: reads Supabase Auth's Twitter/X OAuth identity
 * first, then server-written app_metadata (used by dev/staging mock logins),
 * and never client-mutable user_metadata.
 */
export function trustedMemberIdentity(
  user: Pick<User, 'identities' | 'app_metadata'>,
): { accountId: string | null; username: string } {
  const identity = getAccountIdentity(user)
  const accountId =
    identity.providerId && ACCOUNT_ID_PATTERN.test(identity.providerId)
      ? identity.providerId
      : null
  const fallbackUsername =
    user.app_metadata?.user_name ||
    user.app_metadata?.preferred_username ||
    user.app_metadata?.username ||
    ''
  const username =
    identity.username ??
    String(fallbackUsername)
      .toLowerCase()
      .replace(/^@/, '')
      .replace(/[^a-z0-9_]/g, '')
  return { accountId, username }
}

/**
 * Canonical live PostgreSQL membership check shared by member-gated tools:
 * a Community Archive member is an account that has opted in or has a
 * completed archive upload, with explicit opt-out taking precedence.
 *
 * Uses the service-role client so admin-managed opt-in/opt-out rows with a
 * null user_id are visible, and throws on database errors so callers never
 * misclassify a backend outage as a refusal.
 */
export async function checkMemberEligibility(
  user: Pick<User, 'id' | 'is_anonymous' | 'identities' | 'app_metadata'>,
): Promise<MemberEligibility> {
  if (user.is_anonymous) {
    return {
      isMember: false,
      hasCompletedUpload: false,
      optedIn: false,
      optedOut: false,
      accountId: null,
      username: '',
    }
  }

  const { accountId, username } = trustedMemberIdentity(user)
  const admin = createServerServiceRoleClient({ readSource: 'app' })

  const optInFilters = [
    `user_id.eq.${user.id}`,
    ...(accountId ? [`twitter_user_id.eq.${accountId}`] : []),
    ...(username ? [`username.ilike.${username.replace(/_/g, '\\_')}`] : []),
  ].join(',')

  const uploadsPromise = accountId
    ? admin
        .from('archive_upload')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('upload_phase', 'completed')
    : Promise.resolve({ count: 0, error: null })

  const readConsent = async () => {
    let optedIn = false
    let optedOut = false
    for (let offset = 0; ; offset += 1000) {
      const page = await admin
        .from('optin')
        .select('user_id, twitter_user_id, username, opted_in, explicit_optout')
        .or(optInFilters)
        .order('id')
        .range(offset, offset + 999)
      if (page.error) {
        throw new Error(`Opt-in check failed: ${page.error.message}`)
      }
      const rows = (page.data ?? []) as ConsentRow[]
      for (const row of rows) {
        const rowUsername =
          typeof row.username === 'string' ? row.username.toLowerCase() : ''
        const matchesIdentity =
          row.user_id === user.id ||
          (accountId !== null && row.twitter_user_id === accountId) ||
          (username !== '' && rowUsername === username)
        if (!matchesIdentity) continue

        // Opt-outs apply conservatively even when a record is incomplete.
        if (row.explicit_optout === true) optedOut = true

        // Stable provider/user IDs prevent a recycled handle from inheriting
        // another account's opt-in.
        const ownsRecord = row.twitter_user_id
          ? accountId !== null && row.twitter_user_id === accountId
          : row.user_id
            ? row.user_id === user.id
            : username !== '' && rowUsername === username
        if (ownsRecord && row.opted_in === true) optedIn = true
      }
      if (rows.length < 1000) break
    }
    return { optedIn, optedOut }
  }

  const [uploads, { optedIn, optedOut }] = await Promise.all([
    uploadsPromise,
    readConsent(),
  ])

  if (uploads.error) {
    throw new Error(`Archive upload check failed: ${uploads.error.message}`)
  }

  const hasCompletedUpload = (uploads.count ?? 0) > 0
  return {
    isMember: !optedOut && (hasCompletedUpload || optedIn),
    hasCompletedUpload,
    optedIn,
    optedOut,
    accountId,
    username,
  }
}
