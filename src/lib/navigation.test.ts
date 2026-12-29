import {
  flattenNav,
  getMobileNav,
  getAdminTools,
  getMoreTools,
  getPrimaryNav,
  isNavGroup,
  visibleNavItems,
  isNavGroupActive,
  getTweetBackLink,
  isNavItemActive,
  navAnalyticsDestination,
  tweetPermalinkHref,
  userProfileHref,
} from './navigation'

describe('user profile navigation', () => {
  it('prefers readable usernames while retaining account-ID compatibility', () => {
    expect(userProfileHref('exgenesis', '322603863')).toBe('/user/exgenesis')
    expect(userProfileHref('@archive_user', '123')).toBe('/user/archive_user')
    expect(userProfileHref('archive_user')).toBe('/user/archive_user')
    expect(userProfileHref(undefined, '123')).toBe('/user/123')
    expect(userProfileHref('not valid', '123')).toBe('/user/123')
    expect(userProfileHref('123', '456')).toBe('/user/456')
    expect(userProfileHref('a'.repeat(15), '456')).toBe(
      `/user/${'a'.repeat(15)}`,
    )
    expect(userProfileHref('a'.repeat(16), '456')).toBe('/user/456')
  })
})

describe('site navigation', () => {
  it('maps Community navigation to its own analytics destination', () => {
    expect(navAnalyticsDestination('/community')).toBe('community')
  })

  it('leads with Home and the digest, then Explore, Tools, Community, Research', () => {
    const nav = getPrimaryNav()
    expect(nav.map((entry) => entry.label)).toEqual([
      'Home',
      'This Week',
      'Explore archive',
      'Tools',
      'Community',
      'Research',
    ])
    const menus = Object.fromEntries(
      nav
        .filter(isNavGroup)
        .map((group) => [
          group.label,
          group.items.map((item) => [item.label, item.href]),
        ]),
    )
    expect(menus).toEqual({
      'Explore archive': [
        ["Today's Digest", '/digest'],
        ['Bulletin Board', '/bulletin'],
        ['CA Library', '/library'],
      ],
      Tools: [
        ['Ask the archive', '/search/ask'],
        ['Trends', '/trends'],
        ['Nooscope', '/nooscope'],
        ['Unlisted posts', '/admin/unlisted'],
        ['More tools', '/more-tools'],
      ],
    })
    expect(getMoreTools().map((item) => [item.label, item.href])).toEqual([
      ['CA Tube', '/tube'],
      ['Bangers', '/bangers?period=week'],
      ['Strands', '/strands'],
      ['Conversation Map', '/conversation-map'],
      ['Social Graph', '/social-graph'],
    ])
    const tools = nav.filter(isNavGroup).find((g) => g.label === 'Tools')!
    expect(isNavGroupActive('/strands', tools)).toBe(true)
    expect(isNavGroupActive('/more-tools', tools)).toBe(true)
    expect(isNavGroupActive('/tools/warm-paths', tools)).toBe(true)
    expect(getAdminTools().every((item) => item.requiresAdmin)).toBe(true)
    expect(isNavGroupActive('/stream', tools)).toBe(false)
    expect(isNavGroupActive('/tube', tools)).toBe(true)
    const explore = nav
      .filter(isNavGroup)
      .find((g) => g.label === 'Explore archive')!
    expect(isNavGroupActive('/stream', explore)).toBe(true)
    expect(isNavGroupActive('/user-dir', explore)).toBe(true)
    expect(nav.slice(0, 2)).toEqual([
      { href: '/', label: 'Home' },
      { href: '/digest/week', label: 'This Week' },
    ])
    expect(nav[4]).toEqual({
      href: '/community',
      label: 'Community',
      preview: 'community',
    })
    expect(nav[5]).toEqual({ href: '/research', label: 'Research' })
    for (const item of nav.filter(isNavGroup).flatMap((g) => g.items)) {
      expect(item.description).toMatch(/\.$/)
    }
  })

  it('adds Docs and Search to the mobile menu', () => {
    const mobile = flattenNav(getMobileNav())
    expect(isNavItemActive('/digest', '/')).toBe(false)
    expect(mobile.slice(-2)).toEqual([
      { href: '/docs', label: 'Docs' },
      { href: '/search', label: 'Search' },
    ])
  })

  it('highlights a page and the menu that holds it', () => {
    expect(isNavItemActive('/bangers', '/bangers?period=week')).toBe(true)
    expect(isNavItemActive('/stream', '/stream')).toBe(true)
    expect(isNavItemActive('/strands/abc', '/strands')).toBe(true)
    expect(isNavItemActive('/search', '/bangers?period=week')).toBe(false)
    const [explore, tools] = getPrimaryNav().filter(isNavGroup)
    expect(isNavGroupActive('/strands/abc', tools)).toBe(true)
    expect(isNavGroupActive('/strands/abc', explore)).toBe(false)
    // Week pages light up the weekly item only, daily pages the menu.
    expect(isNavItemActive('/digest/week/2026-11-09', '/digest/week')).toBe(
      true,
    )
    expect(isNavGroupActive('/digest/week/2026-11-09', explore)).toBe(false)
    expect(isNavGroupActive('/digest/2026-11-13/slug', explore)).toBe(true)
  })
})

describe('tweet detail navigation', () => {
  it('encodes and restores a filtered Bangers origin', () => {
    const href = tweetPermalinkHref(
      '123',
      'bangers',
      '/bangers?period=today&sort=recent',
    )
    const url = new URL(href, 'https://community-archive.org')

    expect(url.pathname).toBe('/tweets/123')
    expect(url.searchParams.get('from')).toBe('bangers')
    expect(getTweetBackLink(Object.fromEntries(url.searchParams))).toEqual({
      href: '/bangers?period=today&sort=recent',
      label: 'Back to Bangers',
      hasKnownOrigin: true,
    })
  })

  it('maps homepage, stream, Trends, Search, Digest, and profile origins to honest labels', () => {
    expect(getTweetBackLink({ from: 'home', returnTo: '/' }).label).toBe(
      'Back to homepage',
    )
    expect(
      getTweetBackLink({ from: 'stream', returnTo: '/stream' }).label,
    ).toBe('Back to live stream')
    expect(
      getTweetBackLink({ from: 'trends', returnTo: '/trends' }).label,
    ).toBe('Back to Trends')
    expect(
      getTweetBackLink({ from: 'search', returnTo: '/search?q=archive' }).label,
    ).toBe('Back to search')
    expect(
      getTweetBackLink({
        from: 'digest',
        returnTo: '/digest/2026-08-12/taste',
      }).label,
    ).toBe('Back to What Happened Yesterday')
    expect(
      getTweetBackLink({
        from: 'profile',
        returnTo: '/user/exgenesis?chapter=2025',
      }),
    ).toEqual({
      href: '/user/exgenesis?chapter=2025',
      label: 'Back to profile',
      hasKnownOrigin: true,
    })
  })

  it('maps saved origin to /me/saved and rejects mismatched targets', () => {
    expect(tweetPermalinkHref('508', 'saved', '/me/saved')).toBe(
      '/tweets/508?from=saved&returnTo=%2Fme%2Fsaved',
    )
    expect(getTweetBackLink({ from: 'saved', returnTo: '/me/saved' })).toEqual({
      href: '/me/saved',
      label: 'Back to Saved',
      hasKnownOrigin: true,
    })
    expect(
      getTweetBackLink({ from: 'saved', returnTo: '/search?q=secret' }).href,
    ).toBe('/me/saved')
  })

  it('rejects mismatched and external return targets', () => {
    expect(
      getTweetBackLink({ from: 'bangers', returnTo: '/search?q=wrong' }).href,
    ).toBe('/bangers')
    expect(
      getTweetBackLink({ from: 'search', returnTo: '//example.com' }).href,
    ).toBe('/search')
    expect(
      getTweetBackLink({ from: 'profile', returnTo: '/tweets/123' }).href,
    ).toBe('/user-dir')
    expect(getTweetBackLink()).toEqual({
      href: '/',
      label: 'Back to Community Archive',
      hasKnownOrigin: false,
    })
  })
})

test('bulletin navigation preserves the source return link', () => {
  expect(flattenNav(getMobileNav())).toContainEqual(
    expect.objectContaining({ href: '/bulletin', label: 'Bulletin Board' }),
  )
  expect(navAnalyticsDestination('/bulletin')).toBe('opportunities')
  expect(getTweetBackLink({ from: 'opportunities' }).href).toBe('/bulletin')
})

test('Ask the archive is listed only while visible to the viewer', () => {
  const groups = getPrimaryNav().filter(isNavGroup)
  const hrefs = (askVisible: boolean) =>
    groups.flatMap((group) =>
      visibleNavItems(group, { askVisible }).map((item) => item.href),
    )
  expect(hrefs(false)).not.toContain('/search/ask')
  expect(hrefs(true)).toContain('/search/ask')
})

test('Nooscope and Unlisted posts are listed only for admins and the local admin preview', () => {
  const tools = getPrimaryNav()
    .filter(isNavGroup)
    .find((group) => group.label === 'Tools')!
  const shows = (
    href: string,
    audience: Parameters<typeof visibleNavItems>[1],
  ) => visibleNavItems(tools, audience).some((item) => item.href === href)
  for (const href of ['/nooscope', '/admin/unlisted']) {
    expect(shows(href, { askVisible: true })).toBe(false)
    expect(shows(href, { askVisible: true, localPreview: 'signed-out' })).toBe(
      false,
    )
    expect(shows(href, { askVisible: false, isAdmin: true })).toBe(true)
    expect(shows(href, { askVisible: false, localPreview: 'admin' })).toBe(true)
  }
})
