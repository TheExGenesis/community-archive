import 'server-only'
import { cache } from 'react'
import { getCurrentUser } from '@/lib/portal/auth'
import { checkMemberEligibility } from '@/lib/memberEligibility'

// Live PostgreSQL membership (opted in or completed archive upload, minus
// explicit opt-outs), shared only within the current request. Preview cookies
// and client-editable metadata never authorize conversation reads.
export const canReadTweetConversation = cache(async (): Promise<boolean> => {
  try {
    const user = await getCurrentUser()
    if (!user || user.is_anonymous) return false
    const { isMember } = await checkMemberEligibility(user)
    return isMember
  } catch {
    return false
  }
})
