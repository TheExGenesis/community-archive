import { fetchAnalyticsGatewayJson } from '@/lib/clickhouseGateway'
import { createHash } from 'crypto'
import type { User } from '@supabase/supabase-js'
import {
  hydrateBulletinNotices,
  loadBulletinBoardState,
  loadRunDashboard,
  loadBulletinRelationships,
  loadBulletinRelationshipsForAccount,
  loadBulletinViewer,
  loadPublicBulletinBoard,
  loadVerifiedBulletinBoard,
  requireBulletinUser,
  clearBulletinCaches,
} from './data'
import { getLocalAdminPreview } from '@/lib/localAdminPreview'
import { getCurrentUser } from '@/lib/portal/auth'
import { checkMemberEligibility } from '@/lib/memberEligibility'
import { getAdminClient } from '@/app/admin/data'
import { createServerServiceRoleClient } from '@/utils/supabase'
import { readBulletinTitles } from './titles'
jest.mock('./titles', () => ({ readBulletinTitles: jest.fn() }))
jest.mock('@/lib/clickhouseGateway', () => ({
  fetchAnalyticsGatewayJson: jest.fn(),
}))
jest.mock('@/lib/localAdminPreview', () => ({
  getLocalAdminPreview: jest.fn(),
}))
jest.mock('@/lib/portal/auth', () => ({ getCurrentUser: jest.fn() }))
jest.mock('@/lib/memberEligibility', () => ({
  checkMemberEligibility: jest.fn(),
}))
jest.mock('@/app/admin/data', () => ({
  getAdminClient: jest.fn(),
}))
jest.mock('@/utils/supabase', () => ({
  createServerServiceRoleClient: jest.fn(),
}))
jest.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`)
  },
}))
const rpc = jest.fn()
// The board page composes these two steps; exercise them the same way.
const loadNotices = async () =>
  hydrateBulletinNotices(await loadBulletinBoardState())
jest.mock('next/server', () => ({ after: jest.fn() }))
// Stands in for Vercel's Data Cache: the first result is kept until cleared.
const mockDataCache = new Map<unknown, unknown>()
jest.mock('next/cache', () => ({
  unstable_cache:
    <T>(build: () => Promise<T>) =>
    async () => {
      if (!mockDataCache.has(build)) mockDataCache.set(build, await build())
      return mockDataCache.get(build) as T
    },
}))
beforeEach(() => {
  jest.clearAllMocks()
  clearBulletinCaches()
  mockDataCache.clear()
  jest.mocked(readBulletinTitles).mockResolvedValue(new Map())
  jest.mocked(checkMemberEligibility).mockResolvedValue({
    isMember: true,
    hasCompletedUpload: false,
    optedIn: true,
    optedOut: false,
    accountId: '42',
    username: 'member',
  })
  jest.mocked(getLocalAdminPreview).mockResolvedValue(null)
  jest
    .mocked(createServerServiceRoleClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createServerServiceRoleClient
    >)
})
test.each([null, { is_anonymous: true }])(
  'signed-out/anonymous visitors never reach private data',
  async (user) => {
    jest.mocked(getCurrentUser).mockResolvedValue(user as User | null)
    await expect(loadNotices()).rejects.toThrow(
      'redirect:/login?redirect=/bulletin',
    )
    expect(createServerServiceRoleClient).not.toHaveBeenCalled()
    expect(checkMemberEligibility).not.toHaveBeenCalled()
  },
)
test('opted-in users read the policy-aware RPC, with upstream errors kept distinct from empty results', async () => {
  jest
    .mocked(getCurrentUser)
    .mockResolvedValue({ id: 'member', is_anonymous: false } as User)
  rpc
    .mockResolvedValueOnce({ data: [], error: null })
    .mockResolvedValueOnce({ data: null, error: { message: 'unavailable' } })
  await expect(loadNotices()).resolves.toEqual([])
  expect(checkMemberEligibility).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'member' }),
  )
  expect(rpc).toHaveBeenCalledWith('get_bulletin_board_state', {
    max_results: 2000,
  })
  await expect(loadNotices()).rejects.toThrow('could not be loaded')
})

test('protected Preview reads production board metadata for an opted-in staging member', async () => {
  const previous = {
    vercel: process.env.VERCEL_ENV,
    url: process.env.BULLETIN_PRODUCTION_BOARD_URL,
    secret: process.env.BULLETIN_PREVIEW_READ_SECRET,
  }
  const fetchBefore = global.fetch
  process.env.VERCEL_ENV = 'preview'
  process.env.BULLETIN_PRODUCTION_BOARD_URL =
    'https://www.community-archive.org/api/bulletin/preview-board'
  process.env.BULLETIN_PREVIEW_READ_SECRET = 'x'.repeat(40)
  const fetchMock = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => [{ tweet_id: '1', account_id: '10' }],
  })
  global.fetch = fetchMock
  try {
    jest.mocked(getCurrentUser).mockResolvedValue({ id: 'member' } as User)
    await expect(loadBulletinBoardState(false)).resolves.toMatchObject({
      notices: [{ tweet_id: '1' }],
    })
    expect(checkMemberEligibility).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'member' }),
    )
    expect(fetchMock).toHaveBeenCalledWith(
      new URL(process.env.BULLETIN_PRODUCTION_BOARD_URL),
      expect.objectContaining({ method: 'POST', cache: 'no-store' }),
    )
    expect(createServerServiceRoleClient).not.toHaveBeenCalled()

    fetchMock.mockClear()
    jest.mocked(checkMemberEligibility).mockResolvedValueOnce({
      isMember: false,
      hasCompletedUpload: false,
      optedIn: false,
      optedOut: true,
      accountId: '42',
      username: 'member',
    })
    await expect(loadBulletinBoardState(false)).rejects.toThrow(
      'redirect:/opt-in?redirect=/bulletin',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  } finally {
    global.fetch = fetchBefore
    if (previous.vercel === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = previous.vercel
    if (previous.url === undefined)
      delete process.env.BULLETIN_PRODUCTION_BOARD_URL
    else process.env.BULLETIN_PRODUCTION_BOARD_URL = previous.url
    if (previous.secret === undefined)
      delete process.env.BULLETIN_PREVIEW_READ_SECRET
    else process.env.BULLETIN_PREVIEW_READ_SECRET = previous.secret
  }
})
test('run history always requires admin authorization', async () => {
  jest.mocked(getAdminClient).mockRejectedValueOnce(new Error('not authorized'))
  await expect(loadRunDashboard()).rejects.toThrow('not authorized')
  expect(rpc).not.toHaveBeenCalled()
})
test.each(['valid', 'edited', 'missing', 'other-author'])(
  'resolution evidence is verified before default filtering: %s',
  async (state) => {
    jest.mocked(getCurrentUser).mockResolvedValue({ id: 'member' } as User)
    rpc.mockResolvedValue({
      data: [
        {
          tweet_id: '1',
          account_id: '10',
          resolution_state: 'resolved',
          resolution_tweet_id: '2',
          resolution_content_hash: createHash('sha256')
            .update('All claimed.')
            .digest('hex'),
        },
      ],
      error: null,
    })
    jest.mocked(fetchAnalyticsGatewayJson).mockResolvedValue({
      data:
        state === 'missing'
          ? []
          : [
              {
                tweet_id: '2',
                account_id: state === 'other-author' ? '20' : '10',
                full_text:
                  state === 'edited' ? 'Still available.' : 'All claimed.',
              },
            ],
    })
    const result = await loadBulletinBoardState()
    expect(result.notices[0].resolution_state).toBe(
      state === 'valid' ? 'resolved' : 'unknown',
    )
    expect(fetchAnalyticsGatewayJson).toHaveBeenCalledWith(
      ['bulletin-sources'],
      new URLSearchParams({ ids: '2' }),
    )
  },
)

test.each([
  {
    isMember: false,
    hasCompletedUpload: false,
    optedIn: false,
    optedOut: false,
  },
  { isMember: false, hasCompletedUpload: true, optedIn: true, optedOut: true },
])(
  'users without active membership cannot read bulletin data: %j',
  async (status) => {
    jest.mocked(getCurrentUser).mockResolvedValue({
      id: 'signed-in-user',
      user_metadata: { opted_in: true, is_member: true },
    } as unknown as User)
    jest.mocked(checkMemberEligibility).mockResolvedValue({
      ...status,
      accountId: '42',
      username: 'signed_in_user',
    })
    for (const read of [
      loadNotices,
      loadBulletinViewer,
      loadBulletinRelationships,
    ])
      await expect(read()).rejects.toThrow(
        'redirect:/opt-in?redirect=/bulletin',
      )
    expect(checkMemberEligibility).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'signed-in-user' }),
    )
    expect(createServerServiceRoleClient).not.toHaveBeenCalled()
    expect(fetchAnalyticsGatewayJson).not.toHaveBeenCalled()
  },
)

test('consent lookup failures deny access without pretending the user has not opted in', async () => {
  jest.mocked(getCurrentUser).mockResolvedValue({ id: 'member' } as User)
  jest
    .mocked(checkMemberEligibility)
    .mockRejectedValueOnce(
      new Error('Opt-in check failed: Connection unavailable'),
    )
  await expect(loadNotices()).rejects.toThrow(
    'opt-in status could not be checked',
  )
  expect(createServerServiceRoleClient).not.toHaveBeenCalled()
  expect(fetchAnalyticsGatewayJson).not.toHaveBeenCalled()
})

test('consent is checked again after opt-out, even with the same authenticated session', async () => {
  jest.mocked(getCurrentUser).mockResolvedValue({ id: 'member' } as User)
  await expect(requireBulletinUser()).resolves.toMatchObject({ id: 'member' })
  jest.mocked(checkMemberEligibility).mockResolvedValueOnce({
    isMember: false,
    hasCompletedUpload: false,
    optedIn: false,
    optedOut: true,
    accountId: '42',
    username: 'member',
  })
  await expect(requireBulletinUser()).rejects.toThrow(
    'redirect:/opt-in?redirect=/bulletin',
  )
  expect(checkMemberEligibility).toHaveBeenCalledTimes(2)
})
test('run history uses bounded keyset pagination and rejects malformed cursors', async () => {
  ;(getAdminClient as jest.Mock).mockResolvedValue({ rpc })
  rpc.mockResolvedValue({
    data: {
      runs: [],
      queue: { pending: 0, retrying: 0, exhausted: 0 },
      last_success_at: null,
    },
    error: null,
  })
  await loadRunDashboard('25')
  expect(rpc).toHaveBeenCalledWith('get_bulletin_runs', {
    before_id: 25,
    max_results: 26,
  })
  rpc.mockClear()
  for (const value of ['-1', '1 OR 1=1', '9e3', '9007199254740993'])
    await expect(loadRunDashboard(value)).rejects.toThrow('Invalid run cursor')
  expect(rpc).not.toHaveBeenCalled()
})

test('explicit local admin read preview does not fabricate an Auth user', async () => {
  jest.mocked(getLocalAdminPreview).mockResolvedValue('admin')
  rpc.mockResolvedValue({ data: [], error: null })
  await expect(loadNotices()).resolves.toEqual([])
  expect(getCurrentUser).not.toHaveBeenCalled()
  expect(checkMemberEligibility).not.toHaveBeenCalled()
})
test('signed-out local preview still requires login', async () => {
  jest.mocked(getLocalAdminPreview).mockResolvedValue('signed-out')
  jest.mocked(getCurrentUser).mockResolvedValue(null)
  await expect(loadNotices()).rejects.toThrow('redirect:/login')
  expect(createServerServiceRoleClient).not.toHaveBeenCalled()
})

test('ClickHouse source changes suppress a notice and upstream outages fail the board', async () => {
  jest
    .mocked(getCurrentUser)
    .mockResolvedValue({ id: 'member', is_anonymous: false } as User)
  const hash = createHash('sha256').update('original').digest('hex')
  rpc.mockResolvedValue({
    data: [{ tweet_id: '1', account_id: '10', content_hash: hash }],
    error: null,
  })
  jest.mocked(fetchAnalyticsGatewayJson).mockResolvedValue({
    data: [
      {
        tweet_id: '1',
        account_id: '10',
        full_text: 'edited',
        reply_to_tweet_id: null,
        retweet: false,
      },
    ],
  })
  await expect(loadNotices()).resolves.toEqual([])
  jest
    .mocked(fetchAnalyticsGatewayJson)
    .mockRejectedValue(new Error('unavailable'))
  await expect(loadNotices()).rejects.toThrow('unavailable')
})

test('recommendations use only ClickHouse outgoing interactions and trusted identity', async () => {
  jest.mocked(getCurrentUser).mockResolvedValue({
    id: 'member',
    app_metadata: { provider_id: '42' },
    identities: [
      { provider: 'twitter', identity_data: { user_name: 'exgenesis' } },
    ],
    user_metadata: { user_name: 'someone_else', provider_id: '999' },
  } as unknown as User)
  jest.mocked(fetchAnalyticsGatewayJson).mockResolvedValue({
    query: { accountId: '42', year: null, peopleLimit: 25 },
    data: { people: [{ accountId: '7', interactionCount: '12' }] },
  })
  await expect(loadBulletinRelationships()).resolves.toMatchObject({
    account_id: '42',
    username: 'exgenesis',
    outgoing: { '7': 12 },
    available: true,
  })
  expect(rpc).not.toHaveBeenCalled()
  expect(fetchAnalyticsGatewayJson).toHaveBeenCalledWith(
    ['user', '42', 'interactions'],
    new URLSearchParams({ limit: '25' }),
    expect.any(Object),
  )
})
test('digest recommendations use a saved account id without a viewer session', async () => {
  jest.mocked(fetchAnalyticsGatewayJson).mockResolvedValue({
    query: { accountId: '42', year: null, peopleLimit: 25 },
    data: { people: [{ accountId: '7', interactionCount: '12' }] },
  })
  await expect(
    loadBulletinRelationshipsForAccount('42'),
  ).resolves.toMatchObject({
    account_id: '42',
    outgoing: { '7': 12 },
    available: true,
  })
  expect(getCurrentUser).not.toHaveBeenCalled()
  expect(fetchAnalyticsGatewayJson).toHaveBeenCalledWith(
    ['user', '42', 'interactions'],
    new URLSearchParams({ limit: '25' }),
    expect.any(Object),
  )
})
test('unavailable interaction data stays unknown', async () => {
  jest.mocked(getCurrentUser).mockResolvedValue({
    id: 'member',
    app_metadata: { provider_id: '42' },
  } as unknown as User)
  jest
    .mocked(fetchAnalyticsGatewayJson)
    .mockRejectedValue(new Error('Unavailable'))
  rpc.mockResolvedValue({ data: null, error: { message: 'down' } })
  await expect(loadBulletinRelationships()).resolves.toMatchObject({
    outgoing: {},
    available: false,
  })
})

test('mutable user metadata cannot select a recommendation profile', async () => {
  jest.mocked(getCurrentUser).mockResolvedValue({
    id: 'member',
    app_metadata: {},
    user_metadata: { user_name: 'exgenesis', provider_id: '42' },
  } as unknown as User)
  await expect(loadBulletinRelationships()).resolves.toMatchObject({
    account_id: '',
    outgoing: {},
    available: false,
  })
  expect(fetchAnalyticsGatewayJson).not.toHaveBeenCalled()
})

test('interaction responses for a different account are rejected', async () => {
  jest.mocked(getCurrentUser).mockResolvedValue({
    id: 'member',
    app_metadata: { provider_id: '42' },
  } as unknown as User)
  jest.mocked(fetchAnalyticsGatewayJson).mockResolvedValue({
    query: { accountId: '99', year: null, peopleLimit: 25 },
    data: { people: [{ accountId: '7', interactionCount: 12 }] },
  })
  await expect(loadBulletinRelationships()).resolves.toMatchObject({
    account_id: '42',
    outgoing: {},
    available: false,
  })
})

test('immediate preview text comes only from a currently verified ClickHouse source', async () => {
  jest
    .mocked(getCurrentUser)
    .mockResolvedValue({ id: 'member', is_anonymous: false } as User)
  const text = 'Offer: current original'
  const content_hash = createHash('sha256').update(text).digest('hex')
  rpc.mockResolvedValue({
    data: [{ tweet_id: '1', account_id: '10', content_hash }],
    error: null,
  })
  jest.mocked(fetchAnalyticsGatewayJson).mockResolvedValue({
    data: [
      {
        tweet_id: '1',
        account_id: '10',
        full_text: text,
        reply_to_tweet_id: null,
        retweet: false,
        created_at: '2026-09-08 00:00:00',
        username: 'alice',
      },
    ],
  })
  await expect(loadNotices()).resolves.toMatchObject([
    { tweet_id: '1', preview_text: text },
  ])
})

test.each([null, { is_anonymous: true }])(
  'viewer identity requires a signed-in session',
  async (user) => {
    jest.mocked(getCurrentUser).mockResolvedValue(user as User | null)
    await expect(loadBulletinViewer()).rejects.toThrow(
      'redirect:/login?redirect=/bulletin',
    )
    expect(rpc).not.toHaveBeenCalled()
  },
)

describe('shared verified board', () => {
  const hash = (text: string) => createHash('sha256').update(text).digest('hex')
  const stored = [
    { tweet_id: '1', account_id: '10', content_hash: hash('Offer: help') },
    { tweet_id: '2', account_id: '10', content_hash: hash('Offer: old') },
    {
      tweet_id: '3',
      account_id: '10',
      content_hash: hash('Ask: rides'),
      resolution_state: 'resolved',
      resolution_tweet_id: '9',
      resolution_content_hash: hash('Found one'),
    },
  ]
  const source = (tweet_id: string, full_text: string) => ({
    tweet_id,
    account_id: '10',
    full_text,
    reply_to_tweet_id: null,
    retweet: false,
    created_at: '2026-09-01 00:00:00',
  })
  beforeEach(() => {
    jest
      .mocked(getCurrentUser)
      .mockResolvedValue({ id: 'member', is_anonymous: false } as User)
    rpc.mockResolvedValue({ data: stored, error: null })
    jest
      .mocked(fetchAnalyticsGatewayJson)
      .mockImplementation(async (_path, params) =>
        params?.get('enrich')
          ? {
              data: [
                source('1', 'Offer: help'),
                source('2', 'Offer: edited'),
                source('3', 'Ask: rides'),
              ],
            }
          : {
              data: [{ tweet_id: '9', account_id: '10', full_text: 'Deleted' }],
            },
      )
  })

  test('one read serves later page views, with failed sources and stale resolutions removed', async () => {
    jest
      .mocked(readBulletinTitles)
      .mockResolvedValue(new Map([['1', 'Offering help']]))
    const board = await loadVerifiedBulletinBoard()
    expect(Array.from(board.sources.keys())).toEqual(['1', '3'])
    // Cards carry the stored AI title when one exists.
    expect(board.sources.get('1')?.title).toBe('Offering help')
    expect(board.sources.get('3')?.title).toBeNull()
    // The resolution post changed, so the ask is open again.
    expect(board.sources.get('3')).toMatchObject({
      resolution_state: 'unknown',
      resolution_tweet_id: null,
    })
    await loadVerifiedBulletinBoard()
    await loadPublicBulletinBoard()
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  test('a fresh server reads the shared copy instead of rebuilding', async () => {
    await loadVerifiedBulletinBoard()
    clearBulletinCaches() // a new server: empty memory, same Data Cache
    const board = await loadPublicBulletinBoard()
    expect(Array.from(board.sources.keys())).toEqual(['1', '3'])
    expect(board.notices).toHaveLength(3)
    expect(board.notices[0]).toEqual({
      tweet_id: '1',
      account_id: '10',
      content_hash: hash('Offer: help'),
      kind: undefined,
      side: undefined,
    })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  test('a shared copy past the staleness bound is rebuilt, not shown', async () => {
    const start = Date.now()
    await loadVerifiedBulletinBoard()
    clearBulletinCaches()
    const later = jest.spyOn(Date, 'now')
    later.mockReturnValue(start + 8 * 60_000)
    await loadPublicBulletinBoard()
    expect(rpc).toHaveBeenCalledTimes(1)
    clearBulletinCaches()
    later.mockReturnValue(start + 10 * 60_000)
    await loadPublicBulletinBoard()
    expect(rpc).toHaveBeenCalledTimes(2)
    later.mockRestore()
  })

  test('readers still need active consent before the shared board is returned', async () => {
    jest.mocked(getCurrentUser).mockResolvedValue(null)
    await expect(loadVerifiedBulletinBoard()).rejects.toThrow(
      'redirect:/login?redirect=/bulletin',
    )
    expect(rpc).not.toHaveBeenCalled()
  })
})
