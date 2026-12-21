import 'server-only'
import { cookies } from 'next/headers'
import {
  checkMemberEligibility,
  trustedMemberIdentity,
} from '@/lib/memberEligibility'
import { getCurrentUser } from '@/lib/portal/auth'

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

  const { accountId } = trustedMemberIdentity(user)
  if (!accountId) return { ok: false, reason: 'not_eligible' }

  const eligibility = await checkMemberEligibility(user)
  if (!eligibility.isMember) {
    return { ok: false, reason: 'not_eligible' }
  }

  return {
    ok: true,
    viewer: { accountId, userId: user.id, preview: false },
  }
}
