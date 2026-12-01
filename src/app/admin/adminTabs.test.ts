import { adminTabHref, parseAdminTab } from './adminTabs'

test('falls back to the overview for a missing or unknown tab', () => {
  expect(parseAdminTab(undefined)).toBe('overview')
  expect(parseAdminTab('nope')).toBe('overview')
  expect(parseAdminTab('ask')).toBe('ask')
})

test('builds tab links that keep the account search', () => {
  expect(adminTabHref('overview')).toBe('/admin')
  expect(adminTabHref('accounts', { search: 'xiq' })).toBe(
    '/admin?tab=accounts&q=xiq',
  )
  expect(adminTabHref('activity', { search: 'xiq' })).toBe(
    '/admin?tab=activity&q=xiq',
  )
})
