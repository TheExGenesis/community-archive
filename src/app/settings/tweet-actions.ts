'use server'

import { requireAuth } from '@/lib/auth-utils'
import { type OwnTweetSearch } from '@/lib/ownTweetSearch'
import { loadOwnTweetsPage, type OwnTweetsPage } from '@/lib/ownTweetsList'

export async function searchOwnTweets(
  search: OwnTweetSearch = {},
): Promise<OwnTweetsPage> {
  const { user, supabase } = await requireAuth('/settings')
  // Trusted provider identity only; user_metadata is client-mutable.
  const accountId = user.app_metadata?.provider_id
  if (typeof accountId !== 'string' || !/^\d{1,20}$/.test(accountId)) {
    throw new Error('Your X account could not be verified')
  }
  return loadOwnTweetsPage(accountId, search, async (tweetIds) => {
    // The member's own session: the function only reads their own requests.
    const { data, error } = await supabase.rpc('own_tweet_deletion_ids', {
      p_tweet_ids: tweetIds,
    })
    if (error) throw new Error('deletion lookup failed')
    return data
  })
}
