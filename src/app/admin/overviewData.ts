import 'server-only'
import { createDigestAdminClient } from '@/lib/digest/database'
import { getAdminClient, requireAdmin } from './data'

/** Latest digest edition and the active mailing-list size, for the overview. */
export async function loadDigestOverview() {
  await requireAdmin()
  const admin = await getAdminClient()
  const [edition, subscribers] = await Promise.all([
    createDigestAdminClient()
      .from('digest_editions')
      .select('digest_date, status, published_at')
      .order('digest_date', { ascending: false })
      .order('version', { ascending: false })
      .limit(1),
    admin
      .from('digest_email_subscriptions')
      .select('id', { count: 'exact', head: true })
      .not('confirmed_at', 'is', null)
      .is('unsubscribed_at', null),
  ])
  if (edition.error) throw edition.error
  if (subscribers.error || subscribers.count === null)
    throw new Error('Digest subscribers unavailable')
  const latest = edition.data?.[0] as
    | { digest_date: string; status: string; published_at: string | null }
    | undefined
  return { latest: latest ?? null, subscribers: subscribers.count }
}
