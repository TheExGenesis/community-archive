// The admin dashboard shows one section at a time, picked by `?tab=`, so a
// visit loads only the data for the section being looked at.
export const ADMIN_TABS = [
  { id: 'accounts', label: 'Accounts' },
  { id: 'submissions', label: 'App submissions' },
  { id: 'activity', label: 'Archive activity' },
  { id: 'ask', label: 'Ask usage' },
  { id: 'subscribers', label: 'Mailing list' },
] as const

export type AdminTabId = (typeof ADMIN_TABS)[number]['id']

export const parseAdminTab = (value: string | undefined | null): AdminTabId =>
  ADMIN_TABS.find((tab) => tab.id === value)?.id ?? 'accounts'

/** Link to a tab, keeping the account search so it survives a round trip. */
export const adminTabHref = (
  tab: AdminTabId,
  {
    search = '',
    subscriberPage,
  }: { search?: string; subscriberPage?: number } = {},
) => {
  const params = new URLSearchParams()
  if (tab !== 'accounts') params.set('tab', tab)
  if (subscriberPage) params.set('subscriberPage', String(subscriberPage))
  if (search) params.set('q', search)
  const query = params.toString()
  return query ? `/admin?${query}` : '/admin'
}

export const ADMIN_TOOLS = [
  {
    href: '/admin/digest',
    label: 'Digest',
    description: 'Generate, edit, review and publish daily editions.',
  },
  {
    href: '/admin/bulletin',
    label: 'Bulletin runs',
    description: 'Daily scans, candidates, notices, costs and failures.',
  },
  {
    href: '/admin/keywords',
    label: 'Keyword lab',
    description: 'Trending terms, author weighting and ranking controls.',
  },
  {
    href: '/admin/backfill',
    label: 'Backfill progress',
    description: 'Per-member completeness and where each crawl stands.',
  },
  {
    href: '/spread-explorer',
    label: 'Spread explorer',
    description: 'How a word spreads across the TPOT hex map by month.',
  },
] as const
