import { searchOwnTweets } from '@/app/settings/tweet-actions'
import { requireAuth } from '@/lib/auth-utils'
import { fetchAnalyticsGatewayJson } from '@/lib/clickhouseGateway'
import { loadOwnTweetsPage } from '@/lib/ownTweetsList'

jest.mock('@/lib/auth-utils', () => ({ requireAuth: jest.fn() }))
jest.mock('@/lib/clickhouseGateway', () => ({
  fetchAnalyticsGatewayJson: jest.fn(),
}))

const gatewayRow = (tweetId: string) => ({
  tweetId,
  createdAt: '2021-03-04 05:06:07.000',
  fullText: `text ${tweetId}`,
  favoriteCount: '5',
  retweetCount: '1',
})

const gatewayPage = (
  tweetIds: string[],
  { offset = 0, hasMore = false, accountId = '42' } = {},
) => ({
  data: { tweets: tweetIds.map(gatewayRow), hasMore },
  query: { accountId, offset },
})

beforeEach(() => {
  jest.resetAllMocks()
})

test('reads the verified account from the gateway, ignoring mutable user metadata', async () => {
  const rpc = jest.fn().mockResolvedValue({ data: [], error: null })
  ;(requireAuth as jest.Mock).mockResolvedValue({
    user: {
      app_metadata: { provider_id: '42' },
      user_metadata: { provider_id: '99' },
    },
    supabase: { rpc, from: jest.fn() },
  })
  ;(fetchAnalyticsGatewayJson as jest.Mock).mockResolvedValue(
    gatewayPage(['3', '2']),
  )

  const page = await searchOwnTweets()

  const [path, params, options] = (fetchAnalyticsGatewayJson as jest.Mock).mock
    .calls[0]
  expect(path).toEqual(['user', '42', 'own-tweets'])
  expect(Object.fromEntries(params)).toEqual({
    kind: 'all',
    sort: 'newest',
    limit: '50',
    offset: '0',
  })
  // Uncached: a deletion must show on the next read.
  expect(options).toEqual({ timeoutMs: 15_000 })
  expect(rpc).toHaveBeenCalledWith('own_tweet_deletion_ids', {
    p_tweet_ids: ['3', '2'],
  })
  expect(page).toEqual({
    tweets: [
      {
        tweet_id: '3',
        created_at: '2021-03-04T05:06:07.000Z',
        full_text: 'text 3',
        favorite_count: 5,
        retweet_count: 1,
      },
      {
        tweet_id: '2',
        created_at: '2021-03-04T05:06:07.000Z',
        full_text: 'text 2',
        favorite_count: 5,
        retweet_count: 1,
      },
    ],
    hasMore: false,
    nextOffset: 2,
  })

  ;(requireAuth as jest.Mock).mockResolvedValue({
    user: { app_metadata: {}, user_metadata: { provider_id: '99' } },
    supabase: { rpc, from: jest.fn() },
  })
  await expect(searchOwnTweets()).rejects.toThrow('could not be verified')
  expect(fetchAnalyticsGatewayJson).toHaveBeenCalledTimes(1)
})

test('forwards search and filters, clamping untrusted input', async () => {
  const fetcher = jest
    .fn()
    .mockResolvedValue(gatewayPage(['9'], { offset: 50, hasMore: true }))
  const page = await loadOwnTweetsPage(
    '42',
    {
      query: '  damn or "hot take"  ',
      kind: 'replies',
      olderThanYears: 5,
      sort: 'least_liked',
      offset: 50,
    },
    async () => [],
    fetcher as never,
  )
  expect(Object.fromEntries(fetcher.mock.calls[0][1])).toEqual({
    q: 'damn or "hot take"',
    kind: 'replies',
    older_than_years: '5',
    sort: 'least_liked',
    limit: '50',
    offset: '50',
  })
  expect(page.hasMore).toBe(true)
  expect(page.nextOffset).toBe(51)

  fetcher.mockResolvedValue(gatewayPage([]))
  await loadOwnTweetsPage(
    '42',
    {
      kind: 'bogus' as never,
      sort: 'drop table' as never,
      olderThanYears: 7,
      offset: -3,
    },
    async () => assert.fail('no rows, no lookup'),
    fetcher as never,
  )
  expect(Object.fromEntries(fetcher.mock.calls[1][1])).toEqual({
    kind: 'all',
    sort: 'newest',
    limit: '50',
    offset: '0',
  })
})

test('hides tweets the member asked to delete before ClickHouse catches up', async () => {
  const fetcher = jest
    .fn()
    .mockResolvedValue(gatewayPage(['5', '4', '3'], { hasMore: true }))
  const lookup = jest.fn().mockResolvedValue(['4'])
  const page = await loadOwnTweetsPage('42', {}, lookup, fetcher as never)
  expect(lookup).toHaveBeenCalledWith(['5', '4', '3'])
  expect(page.tweets.map(({ tweet_id }) => tweet_id)).toEqual(['5', '3'])
  // The next page starts after every row read, hidden ones included.
  expect(page.nextOffset).toBe(3)
})

test('fails closed when the gateway or the deletion lookup fails', async () => {
  const ok = jest.fn().mockResolvedValue(gatewayPage(['5']))
  await expect(
    loadOwnTweetsPage(
      '42',
      {},
      async () => {
        throw new Error('rpc down')
      },
      ok as never,
    ),
  ).rejects.toThrow('could not be loaded')
  await expect(
    loadOwnTweetsPage('42', {}, async () => null, ok as never),
  ).rejects.toThrow('could not be loaded')

  const down = jest.fn().mockRejectedValue(new Error('502 SENTINEL'))
  await expect(
    loadOwnTweetsPage('42', {}, async () => [], down as never),
  ).rejects.toThrow('could not be loaded')

  // A page for another account or offset is never shown.
  const wrongAccount = jest
    .fn()
    .mockResolvedValue(gatewayPage(['5'], { accountId: '43' }))
  await expect(
    loadOwnTweetsPage('42', {}, async () => [], wrongAccount as never),
  ).rejects.toThrow('could not be loaded')
  const wrongOffset = jest
    .fn()
    .mockResolvedValue(gatewayPage(['5'], { offset: 50 }))
  await expect(
    loadOwnTweetsPage('42', {}, async () => [], wrongOffset as never),
  ).rejects.toThrow('could not be loaded')
})

const assert = {
  fail(message: string): never {
    throw new Error(message)
  },
}
