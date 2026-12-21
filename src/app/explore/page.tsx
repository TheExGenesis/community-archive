import { redirect } from 'next/navigation'
import MemberSearchLanding from '@/components/MemberSearchLanding'
import { requireAuth } from '@/lib/auth-utils'
import { checkMemberEligibility } from '@/lib/memberEligibility'
import { getStats } from '@/lib/stats'

export const metadata = {
  title: 'Explore the archive | Community Archive',
  description: 'Search millions of public conversations in Community Archive.',
}

export default async function ExplorePage() {
  const { user } = await requireAuth('/explore')
  const { isMember } = await checkMemberEligibility(user)

  if (!isMember) {
    redirect('/opt-in?redirect=/explore')
  }

  const stats = await getStats().catch((error) => {
    console.error('Unable to load archive stats for member search:', error)
    return { tweetCount: null, userCount: null }
  })

  return (
    <MemberSearchLanding
      tweetCount={stats.tweetCount}
      userCount={stats.userCount}
    />
  )
}
