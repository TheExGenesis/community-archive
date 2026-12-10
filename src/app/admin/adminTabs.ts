// The admin dashboard opens on an overview of what needs a look, with the
// detailed sections one `?tab=` away, so a visit loads only what is shown.
export const ADMIN_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'submissions', label: 'App submissions' },
  { id: 'activity', label: 'Archive activity' },
  { id: 'ask', label: 'Ask usage' },
  { id: 'subscribers', label: 'Mailing list' },
] as const

export type AdminTabId = (typeof ADMIN_TABS)[number]['id']

export const parseAdminTab = (value: string | undefined | null): AdminTabId =>
  ADMIN_TABS.find((tab) => tab.id === value)?.id ?? 'overview'

/** Link to a tab, keeping the account search so it survives a round trip. */
export const adminTabHref = (
  tab: AdminTabId,
  {
    search = '',
    subscriberPage,
  }: { search?: string; subscriberPage?: number } = {},
) => {
  const params = new URLSearchParams()
  if (tab !== 'overview') params.set('tab', tab)
  if (subscriberPage) params.set('subscriberPage', String(subscriberPage))
  if (search) params.set('q', search)
  const query = params.toString()
  return query ? `/admin?${query}` : '/admin'
}

/** Tools with no status tile on the overview; the rest are reached from it. */
export const ADMIN_TOOLS = [
  { href: '/admin/keywords', label: 'Keyword lab' },
  { href: '/admin/unlisted', label: 'Unlisted posts' },
  { href: '/spread-explorer', label: 'Spread explorer' },
] as const
