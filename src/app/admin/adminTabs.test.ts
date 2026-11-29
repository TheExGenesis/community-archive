import { adminTabHref, parseAdminTab } from './adminTabs'

test('falls back to accounts for a missing or unknown tab', () => {
  expect(parseAdminTab(undefined)).toBe('accounts')
  expect(parseAdminTab('nope')).toBe('accounts')
  expect(parseAdminTab('ask')).toBe('ask')
})

test('builds tab links that keep the account search', () => {
  expect(adminTabHref('accounts')).toBe('/admin')
  expect(adminTabHref('accounts', { search: 'xiq' })).toBe('/admin?q=xiq')
  expect(adminTabHref('activity', { search: 'xiq' })).toBe(
    '/admin?tab=activity&q=xiq',
  )
})
