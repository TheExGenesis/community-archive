import 'server-only'
import { createDigestAdminClient } from '@/lib/digest/database'
import { fetchAnalyticsGatewayJson } from '@/lib/clickhouseGateway'
import { getAdminClient, requireAdmin } from './data'
import { summarizeIncoming, type IngestSourceRow } from './incomingData'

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

export const INCOMING_DAYS = 7

/** Tweets received per UTC day and source, from the analytics gateway. */
export async function loadIncomingData() {
  await requireAdmin()
  const response = await fetchAnalyticsGatewayJson<{
    data?: IngestSourceRow[]
  }>(['ingest-sources'], new URLSearchParams({ days: String(INCOMING_DAYS) }))
  if (!Array.isArray(response?.data))
    throw new Error('ClickHouse analytics returned invalid ingest sources')
  return summarizeIncoming(response.data, INCOMING_DAYS)
}
