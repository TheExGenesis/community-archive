import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { BulletinBoard, dealStacks, sinceLabel } from './BulletinBoard'
import type { Notice } from '@/lib/bulletin/types'
jest.mock('./BulletinBoard.module.css', () => ({}))
const offer = {
  tweet_id: '1',
  account_id: 'a',
  username: 'alice',
  posted_at: '2026-09-08T00:00:00Z',
  preview_text: 'Happy to help with Python.',
  side: 'offer',
  kind: 'help',
  summary: 'Help with Python',
  evidence: 'Happy to help',
  topics: ['python'],
  respond: 'dm',
  standing: false,
  expires_at: null,
  place: null,
  model: 'test',
  value_score: 1,
  p_opportunity: 0.9,
  p_joke: 0.3,
} as unknown as Notice
const ask = {
  ...offer,
  tweet_id: '2',
  account_id: 'b',
  username: 'bob',
  side: 'ask',
  kind: 'feedback',
  summary: 'Feedback on a garden',
  topics: ['gardening'],
  replies: 0,
  quotes: 0,
}
jest.mock('@/components/TweetCard', () => ({
  TweetCard: ({ tweet }: { tweet: { text?: string } }) => (
    <div>
      Original card<span>{tweet.text}</span>
    </div>
  ),
}))
jest.mock('@/components/TweetAvatar', () => ({
  TweetAvatar: () => <span />,
}))
let intersections: IntersectionObserverCallback[]
let observed: Map<IntersectionObserverCallback, Element>
const category = () => screen.getByRole('group', { name: 'Category' })
const chip = (name: RegExp) => within(category()).getByRole('button', { name })
beforeEach(() => {
  jest.useFakeTimers()
  window.history.replaceState(null, '', '/bulletin')
  intersections = []
  observed = new Map()
  window.IntersectionObserver = jest.fn((callback) => {
    intersections.push(callback)
    return {
      observe: (element: Element) => observed.set(callback, element),
      disconnect: jest.fn(),
    }
  }) as unknown as typeof IntersectionObserver
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      tweets: [
        { id: '1', likes: 0 },
        { id: '2', likes: 0 },
      ],
    }),
  })
})
afterEach(() => jest.useRealTimers())
test('loads full details only on inline expansion', async () => {
  render(
    <BulletinBoard
      notices={[offer, ask]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  expect(fetch).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Read full tweet by @alice' }),
    )
  })
  await act(async () => {
    jest.advanceTimersByTime(25)
  })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch).toHaveBeenCalledWith(
    '/api/bulletin/tweets?ids=1',
    expect.objectContaining({ cache: 'no-store' }),
  )
  expect(screen.getByText('Original card')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open on X' })).toHaveAttribute(
    'href',
    'https://twitter.com/alice/status/1',
  )
  expect(screen.getByRole('link', { name: 'DM on X' })).toHaveAttribute(
    'href',
    'https://twitter.com/messages/compose?recipient_id=a',
  )
  expect(screen.queryByText('Help with Python')).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: '@alice' })).not.toBeInTheDocument()
  fireEvent.click(
    screen.getByRole('button', { name: 'Collapse tweet by @alice' }),
  )
  expect(screen.queryByText('Original card')).not.toBeInTheDocument()
  expect(screen.getByText('Help with Python')).toBeInTheDocument()
})
test('admin can filter published notices by Jev score and topic', () => {
  const scoredOffer = {
    ...offer,
    value_score: 3,
    p_opportunity: 0.95,
    p_joke: 0.05,
    topics: ['arts'],
  }
  const scoredAsk = {
    ...ask,
    value_score: 1,
    p_opportunity: 0.9,
    p_joke: 0.2,
    topics: ['ai'],
  }
  const { rerender } = render(
    <BulletinBoard
      notices={[scoredOffer, scoredAsk]}
      isAdmin
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  fireEvent.click(screen.getByText('Jev filters · admin only'))
  fireEvent.change(screen.getByRole('slider', { name: /Minimum value/ }), {
    target: { value: '2' },
  })
  expect(screen.getAllByRole('article')).toHaveLength(1)
  expect(screen.getByText('Help with Python')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Jev topic tags'))
  fireEvent.click(screen.getByRole('checkbox', { name: 'AI' }))
  expect(screen.queryByRole('article')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Reset Jev filters' }))
  expect(screen.getByRole('slider', { name: /Minimum value/ })).toHaveValue('1')
  expect(
    screen.getByRole('slider', { name: /Minimum P\(opportunity\)/ }),
  ).toHaveValue('0.9')
  expect(screen.getByRole('slider', { name: /Maximum P\(joke\)/ })).toHaveValue(
    '0.3',
  )
  fireEvent.click(screen.getByRole('button', { name: /Sort by value/i }))
  expect(
    within(screen.getAllByRole('article')[0]).getByText('Help with Python'),
  ).toBeInTheDocument()
  expect(window.location.hash).toContain('metric=value')
  rerender(
    <BulletinBoard
      notices={[scoredOffer, scoredAsk]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  expect(screen.queryByText('Jev filters · admin only')).not.toBeInTheDocument()
})

test('readers see only notices meeting the shared score defaults', () => {
  render(
    <BulletinBoard
      notices={[
        offer,
        { ...ask, p_opportunity: 0.89 },
        { ...ask, tweet_id: '3', value_score: 0.9 },
        { ...ask, tweet_id: '4', p_joke: 0.31 },
      ]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  expect(screen.getAllByRole('article')).toHaveLength(1)
  expect(screen.getByText('Help with Python')).toBeInTheDocument()
  expect(screen.queryByText('Jev filters · admin only')).not.toBeInTheDocument()
})
test('shows one stream with combined labels, and combines side, category and search filters', () => {
  render(
    <BulletinBoard
      notices={[offer, ask]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  expect(screen.queryByRole('region')).not.toBeInTheDocument()
  const cards = screen.getAllByRole('article')
  expect(cards).toHaveLength(2)
  // The kind is an icon whose tooltip names it.
  expect(
    within(cards[0]).getByRole('button', { name: 'Filter by Feedback' }),
  ).toHaveAttribute('data-tip', 'Feedback wanted · click to filter')
  expect(
    within(cards[1]).getByRole('button', { name: 'Filter by Help' }),
  ).toHaveAttribute('data-tip', 'Help · click to filter')
  expect(
    screen.queryByLabelText(/replies from archived members/),
  ).not.toBeInTheDocument()
  for (const card of cards)
    expect(card).not.toHaveTextContent(/until|standing|answered|taken up/)
  fireEvent.click(chip(/^Help/))
  expect(screen.queryByText('Feedback on a garden')).not.toBeInTheDocument()
  expect(window.location.hash).toContain('kind=help')
  fireEvent.click(screen.getByRole('button', { name: /^Asks/ }))
  expect(screen.queryByText('Help with Python')).not.toBeInTheDocument()
  expect(window.location.hash).toContain('side=ask')
  fireEvent.click(chip(/^Help/))
  expect(window.location.hash).not.toContain('kind=')
  expect(screen.getByText('Feedback on a garden')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /^All/ }))
  fireEvent.click(chip(/^Help/))
  fireEvent.click(chip(/^Feedback/))
  expect(window.location.hash).toContain('kind=feedback%2Chelp')
  expect(screen.getAllByRole('article')).toHaveLength(2)
  fireEvent.click(chip(/^Help/))
  expect(window.location.hash).toContain('kind=feedback')
  expect(screen.getAllByRole('article')).toHaveLength(1)
  fireEvent.click(chip(/^Feedback/))
  fireEvent.change(screen.getByLabelText('Filter notices'), {
    target: { value: 'gardening' },
  })
  expect(screen.getByRole('status')).toHaveTextContent('1 notice')
  fireEvent.change(screen.getByLabelText('Filter notices'), {
    target: { value: 'nothing here' },
  })
  expect(screen.getByRole('status')).toHaveTextContent('0 notices')
})
test('past toggle includes expired notices and preserves filters in the URL', () => {
  render(
    <BulletinBoard
      notices={[{ ...offer, expires_at: '2026-09-01' }]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  expect(screen.getByRole('status')).toHaveTextContent('0 notices')
  fireEvent.click(screen.getByLabelText('Show past notices'))
  expect(screen.getByRole('status')).toHaveTextContent('1 notice')
  expect(window.location.hash).toContain('past=1')
  expect(screen.getByText('Help with Python')).toBeInTheDocument()
  expect(screen.getByText('ended Sep 1')).toBeInTheDocument()
})
test('resolved notices have their own toggle and link to the author evidence', () => {
  render(
    <BulletinBoard
      notices={[
        {
          ...offer,
          resolution_state: 'resolved',
          resolution_tweet_id: '987',
          expires_at: '2026-01-01',
        },
      ]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  expect(screen.getByRole('status')).toHaveTextContent('0 notices')
  fireEvent.click(screen.getByLabelText('Show past notices'))
  expect(screen.getByRole('status')).toHaveTextContent('0 notices')
  fireEvent.click(screen.getByLabelText('Show resolved notices'))
  expect(screen.getByRole('status')).toHaveTextContent('1 notice')
  expect(window.location.hash).toContain('resolved=1')
  expect(screen.getByRole('link', { name: 'Resolved' })).toHaveAttribute(
    'href',
    `https://x.com/${offer.username}/status/987`,
  )
  fireEvent.click(screen.getByLabelText('Show resolved notices'))
  expect(screen.getByRole('status')).toHaveTextContent('0 notices')
})
test('hides own notices in recommendations but shows them in newest with the ledger', () => {
  render(
    <BulletinBoard
      notices={[
        offer,
        { ...ask, replies: 2, quotes: 1, reply_account_ids: ['a'] },
      ]}
      me="a"
      username="alice"
      graph={{
        outgoing: { b: 4 },
        available: true,
      }}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  expect(screen.queryByText('Help with Python')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Sort by date' }))
  const ownCard = screen.getByText('Help with Python').closest('article')!
  const otherCard = screen.getByText('Feedback on a garden').closest('article')!
  expect(otherCard).not.toHaveTextContent(/mutual|following|follows you/)
  expect(otherCard).toHaveTextContent('you replied')
  expect(ownCard).not.toHaveTextContent('you replied')
  expect(
    screen.getByLabelText('3 replies from archived members'),
  ).toBeInTheDocument()
  expect(ownCard).not.toHaveTextContent(/mutual|following|follows you/)
  expect(ownCard).not.toHaveTextContent('· you')
  expect(otherCard).not.toHaveTextContent('near you')
})
test('coalesces expanded cards and reuses their details after filtering', async () => {
  render(
    <BulletinBoard
      notices={[offer, ask]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Read full tweet by @alice' }),
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Read full tweet by @bob' }),
    )
  })
  await act(async () => {
    jest.advanceTimersByTime(25)
  })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(String(jest.mocked(fetch).mock.calls[0][0])).toMatch(/ids=(1,2|2,1)$/)
  fireEvent.click(chip(/^Help/))
  fireEvent.click(chip(/^Help/))
  await act(async () => {
    for (const button of screen.queryAllByRole('button', {
      name: /Read full tweet by/,
    }))
      fireEvent.click(button)
  })
  await act(async () => {
    jest.advanceTimersByTime(25)
  })
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('automatically pages once per sentinel and preserves global search and counts', () => {
  const notices = Array.from({ length: 40 }, (_, i) => ({
    ...offer,
    tweet_id: String(i + 1),
    summary: `Offer number ${i + 1}`,
  }))
  render(
    <BulletinBoard
      notices={notices}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  expect(screen.getByRole('status')).toHaveTextContent('18 of 40 notices')
  expect(screen.getAllByRole('article')).toHaveLength(18)
  expect(
    screen.queryByRole('button', { name: 'Show more' }),
  ).not.toBeInTheDocument()
  const sentinel = screen.getByLabelText('Load more notices')
  const nextPage = intersections.find(
    (callback) => observed.get(callback) === sentinel,
  )!
  act(() => {
    nextPage(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    )
    nextPage(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    )
  })
  expect(screen.getAllByRole('article')).toHaveLength(36)
  fireEvent.change(screen.getByLabelText('Filter notices'), {
    target: { value: 'Offer number 40' },
  })
  expect(screen.getByText('Offer number 40')).toBeInTheDocument()
  expect(screen.queryByLabelText('Load more notices')).not.toBeInTheDocument()
})

test('expands to verified text before richer details arrive', async () => {
  jest.mocked(fetch).mockImplementation(() => new Promise(() => {}))
  render(
    <BulletinBoard
      notices={[{ ...offer, preview_text: 'Verified complete original text' }]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  expect(
    screen.queryByText('Verified complete original text'),
  ).not.toBeInTheDocument()
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Read full tweet by @alice' }),
    )
  })
  expect(
    screen.getByText('Verified complete original text'),
  ).toBeInTheDocument()
  expect(screen.getByText('Loading post details…')).toBeInTheDocument()
})

const page = (notices: Notice[], cursor: string | null = null) => ({
  notices,
  counts: { help: 8, offer: 8, ask: 0 },
  cursors: { all: cursor },
  total: 8,
  now: Date.parse('2026-09-09T00:00:00Z'),
  personal: {
    account_id: '',
    username: '',
    outgoing: {},
    available: false,
  },
})
test('switches between All, Asks and Offers from the page in hand, then pages that side', async () => {
  const older = { ...ask, tweet_id: '4', summary: 'An older ask' }
  const initial = {
    ...page([offer, ask]),
    counts: { help: 3, offer: 1, ask: 2 },
    sides: {
      ask: {
        notices: [ask],
        counts: { help: 2, offer: 1, ask: 2 },
        cursors: { all: '2' },
      },
      offer: {
        notices: [offer],
        counts: { help: 1, offer: 1, ask: 2 },
        cursors: { all: null },
      },
    },
  }
  jest.mocked(fetch).mockResolvedValue({
    ok: true,
    json: async () => ({ ...page([older]), counts: initial.sides.ask.counts }),
  } as Response)
  render(
    <BulletinBoard
      notices={initial.notices}
      initialPage={initial}
      now={initial.now}
    />,
  )
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Asks/ }))
  })
  await act(async () => {
    jest.advanceTimersByTime(1000)
  })
  expect(fetch).not.toHaveBeenCalled()
  expect(screen.getByText(ask.summary)).toBeInTheDocument()
  expect(screen.queryByText(offer.summary)).not.toBeInTheDocument()
  expect(chip(/^Help/)).toHaveTextContent('2')
  const sentinel = screen.getByLabelText('Load more notices')
  const callback = intersections.find((cb) => observed.get(cb) === sentinel)!
  await act(async () => {
    callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    )
  })
  expect(fetch).toHaveBeenCalledTimes(1)
  const url = String(jest.mocked(fetch).mock.calls[0][0])
  expect(url).toContain('side=ask')
  expect(url).toContain('after=2')
  expect(screen.getByText('An older ask')).toBeInTheDocument()
  // The other sides keep their own cards.
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /^Offers/ }))
  })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(screen.getByText(offer.summary)).toBeInTheDocument()
  expect(screen.queryByText('An older ask')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Load more notices')).not.toBeInTheDocument()
})
test('requests and appends a server page on scroll without fetching tweet details', async () => {
  const initial = page([offer], '1')
  const more = { ...offer, tweet_id: '3', summary: 'Another offer' }
  jest
    .mocked(fetch)
    .mockResolvedValue({ ok: true, json: async () => page([more]) } as Response)
  render(
    <BulletinBoard notices={[offer]} initialPage={initial} now={initial.now} />,
  )
  expect(fetch).not.toHaveBeenCalled()
  expect(chip(/^Help/)).toHaveTextContent('8')
  expect(screen.getByRole('button', { name: /^Offers/ })).toHaveTextContent('8')
  const sentinel = screen.getByLabelText('Load more notices')
  const callback = intersections.find((cb) => observed.get(cb) === sentinel)!
  await act(async () => {
    callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    )
  })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(String(jest.mocked(fetch).mock.calls[0][0])).toContain('kind=all')
  expect(String(jest.mocked(fetch).mock.calls[0][0])).toContain('after=1')
  expect(screen.getByText('Help with Python')).toBeInTheDocument()
  expect(screen.getByText('Another offer')).toBeInTheDocument()
  expect(screen.queryByLabelText('Load more notices')).not.toBeInTheDocument()
})
test('searches the server for unloaded matches and ignores stale filter responses', async () => {
  const initial = page([offer])
  let resolveOld!: (value: Response) => void
  jest.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve
      }),
  )
  jest.mocked(fetch).mockResolvedValueOnce({
    ok: true,
    json: async () =>
      page([{ ...offer, tweet_id: '99', summary: 'Unloaded match' }]),
  } as Response)
  render(
    <BulletinBoard notices={[offer]} initialPage={initial} now={initial.now} />,
  )
  fireEvent.change(screen.getByLabelText('Filter notices'), {
    target: { value: 'old' },
  })
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  fireEvent.change(screen.getByLabelText('Filter notices'), {
    target: { value: 'Unloaded match' },
  })
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  await act(async () => {
    resolveOld({ ok: true, json: async () => page([offer]) } as Response)
  })
  expect(screen.getByText('Unloaded match')).toBeInTheDocument()
  expect(screen.queryByText('Help with Python')).not.toBeInTheDocument()
})
test('clicking a kind on a card filters to that kind and clicking again clears it', () => {
  render(
    <BulletinBoard
      notices={[offer, ask]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  fireEvent.click(
    screen.getAllByRole('button', { name: 'Filter by Feedback' })[0],
  )
  expect(window.location.hash).toContain('kind=feedback')
  expect(screen.getAllByRole('article')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Filter by Feedback' }))
  expect(window.location.hash).not.toContain('kind=')
  expect(screen.getAllByRole('article')).toHaveLength(2)
})
test('clicking anywhere on a closed card expands it, except links and buttons', async () => {
  render(
    <BulletinBoard
      notices={[offer]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  fireEvent.click(screen.getByRole('link', { name: '@alice' }))
  expect(screen.queryByText('Original card')).not.toBeInTheDocument()
  await act(async () => {
    fireEvent.click(screen.getByRole('article'))
  })
  expect(screen.getByText('Original card')).toBeInTheDocument()
})
test('renders member replies beneath the expanded tweet', async () => {
  jest.mocked(fetch).mockResolvedValue({
    ok: true,
    json: async () => ({
      tweets: [
        {
          id: '1',
          likes: 0,
          text: 'Original text',
          replies: [
            { id: '9', username: 'ray', name: 'Ray', text: 'A helpful reply' },
          ],
        },
      ],
    }),
  } as Response)
  render(
    <BulletinBoard
      notices={[offer]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Read full tweet by @alice' }),
    )
  })
  await act(async () => {
    jest.advanceTimersByTime(25)
  })
  expect(screen.getByText('1 reply from members')).toBeInTheDocument()
  expect(screen.getByText('A helpful reply')).toBeInTheDocument()
})
test('dates read as time since posting, with the exact stamp on hover', () => {
  const now = Date.parse('2026-09-09T12:00:00Z')
  expect(sinceLabel('2026-09-09T11:59:30Z', now)).toBe('just now')
  expect(sinceLabel('2026-09-09T09:00:00Z', now)).toBe('3h ago')
  expect(sinceLabel('2026-09-05T12:00:00Z', now)).toBe('4d ago')
  expect(sinceLabel('2026-08-19T12:00:00Z', now)).toBe('3wk ago')
  expect(sinceLabel('2026-06-10T12:00:00Z', now)).toBe('Jun 10')
  expect(sinceLabel('2025-06-10T12:00:00Z', now)).toBe('Jun 10, 2025')
  render(<BulletinBoard notices={[offer]} now={now} />)
  expect(screen.getByText('2d ago')).toHaveAttribute(
    'title',
    'Sep 8, 2026, 00:00 UTC',
  )
})
test('deals cards round-robin into three stacks and keeps rank order via style order', () => {
  expect(dealStacks([1, 2, 3, 4, 5, 6, 7])).toEqual([
    [1, 4, 7],
    [2, 5],
    [3, 6],
  ])
  const notices = Array.from({ length: 6 }, (_, i) => ({
    ...offer,
    tweet_id: String(i + 1),
    posted_at: new Date(
      Date.parse('2026-09-08T00:00:00Z') - i * 3600000,
    ).toISOString(),
    summary: `Offer number ${i + 1}`,
  }))
  render(
    <BulletinBoard
      notices={notices}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  const stacks = screen.getAllByTestId('stack')
  expect(stacks).toHaveLength(3)
  expect(
    within(stacks[0])
      .getAllByRole('article')
      .map((a) => a.textContent),
  ).toEqual([
    expect.stringContaining('Offer number 1'),
    expect.stringContaining('Offer number 4'),
  ])
  expect(within(stacks[1]).getAllByRole('article')[1]).toHaveTextContent(
    'Offer number 5',
  )
  expect(within(stacks[1]).getAllByRole('article')[1]).toHaveStyle({
    order: 4,
  })
})

test('server recommendations are visible immediately without fetching a replacement page', async () => {
  const initial = { ...page([ask], '2'), recommendationsReady: true }
  render(
    <BulletinBoard notices={[ask]} initialPage={initial} now={initial.now} />,
  )
  expect(screen.getByText('Feedback on a garden')).toBeInTheDocument()
  await act(async () => {
    jest.advanceTimersByTime(1000)
  })
  expect(screen.getByText('Feedback on a garden')).toBeInTheDocument()
  expect(screen.getByLabelText('Load more notices')).toBeInTheDocument()
  expect(fetch).not.toHaveBeenCalled()
})

test('shows cards before interactions finish, then replaces the page and cursor together', async () => {
  const initial = { ...page([offer], '1'), recommendationsReady: false }
  let resolve!: (value: Response) => void
  jest.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r
      }),
  )
  jest.mocked(fetch).mockResolvedValueOnce({
    ok: true,
    json: async () => page([offer]),
  } as Response)
  render(
    <BulletinBoard notices={[offer]} initialPage={initial} now={initial.now} />,
  )
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  expect(screen.getByText('Help with Python')).toBeInTheDocument()
  expect(screen.queryByLabelText('Load more notices')).not.toBeInTheDocument()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(String(jest.mocked(fetch).mock.calls[0][0])).not.toContain('after=')
  await act(async () =>
    resolve({
      ok: true,
      json: async () => ({ ...page([ask], '2'), recommendationsReady: true }),
    } as Response),
  )
  expect(screen.getByText('Feedback on a garden')).toBeInTheDocument()
  expect(screen.queryByText('Help with Python')).not.toBeInTheDocument()
  const sentinel = screen.getByLabelText('Load more notices')
  const callback = intersections.find((cb) => observed.get(cb) === sentinel)!
  await act(async () =>
    callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    ),
  )
  expect(String(jest.mocked(fetch).mock.calls[1][0])).toContain('after=2')
})

test('keeps an open tweet in place when background recommendations arrive', async () => {
  const initial = { ...page([offer], '1'), recommendationsReady: false }
  let recommend!: (response: Response) => void
  let details!: (response: Response) => void
  jest.mocked(fetch).mockImplementation(
    (url) =>
      new Promise((resolve) => {
        if (String(url).includes('/board?')) recommend = resolve
        else details = resolve
      }),
  )
  render(
    <BulletinBoard notices={[offer]} initialPage={initial} now={initial.now} />,
  )
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  fireEvent.click(
    screen.getByRole('button', { name: 'Read full tweet by @alice' }),
  )
  await act(async () => {
    jest.advanceTimersByTime(20)
  })
  await act(async () =>
    recommend({
      ok: true,
      json: async () => ({ ...page([ask]), recommendationsReady: true }),
    } as Response),
  )
  expect(
    screen.getByRole('button', { name: 'Collapse tweet by @alice' }),
  ).toBeInTheDocument()
  expect(screen.queryByText('Feedback on a garden')).not.toBeInTheDocument()
  await act(async () =>
    details({
      ok: true,
      json: async () => ({
        tweets: [
          {
            id: '1',
            text: 'Loaded original',
            replies: [{ id: '10', text: 'Loaded reply' }],
          },
        ],
      }),
    } as Response),
  )
  expect(screen.getByText('Loaded original')).toBeInTheDocument()
  expect(screen.getByText('Loaded reply')).toBeInTheDocument()
  expect(
    jest
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url).includes('/tweets?')),
  ).toHaveLength(1)
  fireEvent.click(
    screen.getByRole('button', { name: 'Collapse tweet by @alice' }),
  )
  expect(screen.getByText('Feedback on a garden')).toBeInTheDocument()
})

test('keeps expansion when ranking moves a card between columns', async () => {
  const props = {
    notices: [offer, ask],
    now: Date.parse('2026-09-09T00:00:00Z'),
  }
  const { rerender } = render(
    <BulletinBoard
      {...props}
      graph={{ outgoing: { a: 10 }, available: true }}
    />,
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'Read full tweet by @alice' }),
  )
  await act(async () => {
    jest.advanceTimersByTime(20)
  })
  await act(async () => {
    rerender(
      <BulletinBoard
        {...props}
        graph={{ outgoing: { b: 10 }, available: true }}
      />,
    )
  })
  expect(
    screen.getByRole('button', { name: 'Collapse tweet by @alice' }),
  ).toBeInTheDocument()
  expect(
    jest
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url).includes('/tweets?')),
  ).toHaveLength(1)
})

test('shows staged filter loading hints, resets for new filters, and clears on completion', async () => {
  let complete!: (value: Response) => void
  jest.mocked(fetch).mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve
      }),
  )
  const initial = page([offer])
  render(
    <BulletinBoard notices={[offer]} initialPage={initial} now={initial.now} />,
  )
  fireEvent.change(screen.getByLabelText('Filter notices'), {
    target: { value: 'python' },
  })
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  expect(
    screen.getByText(
      /^(Loading matching notices|Still finding matching notices)/,
    ),
  ).toHaveTextContent('Loading matching notices…')
  await act(async () => {
    jest.advanceTimersByTime(10000)
  })
  expect(
    screen.getByText(
      /^(Loading matching notices|Still finding matching notices)/,
    ),
  ).toHaveTextContent('taking longer than usual')
  fireEvent.change(screen.getByLabelText('Filter notices'), {
    target: { value: 'help' },
  })
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  expect(
    screen.getByText(
      /^(Loading matching notices|Still finding matching notices)/,
    ).textContent,
  ).toBe('Loading matching notices…')
  await act(async () => {
    complete({ ok: true, json: async () => page([offer]) } as Response)
  })
  expect(
    screen.queryByText(/Still finding matching notices/),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByText('Loading matching notices…'),
  ).not.toBeInTheDocument()
  expect(screen.getByText('Help with Python')).toBeInTheDocument()
})

const dismissAlice = () =>
  fireEvent.click(
    screen.getByRole('button', { name: 'Not relevant: hide notice by @alice' }),
  )
const settle = () => act(async () => {})
test('dismisses a notice as not relevant, with undo', async () => {
  render(
    <BulletinBoard
      notices={[offer, ask]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  dismissAlice()
  await settle()
  expect(fetch).toHaveBeenLastCalledWith(
    '/api/bulletin/dismissals',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ tweet_id: '1' }),
    }),
  )
  expect(screen.queryByText('Help with Python')).toBeNull()
  expect(screen.getByText('Feedback on a garden')).toBeTruthy()
  expect(screen.getAllByRole('status')[0].textContent).toContain('1 notice')
  expect(chip(/Help/).textContent).toContain('0')
  expect(
    screen.getByRole('button', { name: '1 hidden · Restore' }),
  ).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
  await settle()
  expect(fetch).toHaveBeenLastCalledWith(
    '/api/bulletin/dismissals?tweet_id=1',
    { method: 'DELETE' },
  )
  expect(screen.getByText('Help with Python')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  expect(screen.queryByRole('button', { name: /hidden · Restore/ })).toBeNull()

  // The undo offer expires; the notice stays hidden.
  dismissAlice()
  await settle()
  act(() => {
    jest.advanceTimersByTime(8000)
  })
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  expect(screen.queryByText('Help with Python')).toBeNull()
})
test('puts a notice back when the dismissal cannot be saved', async () => {
  jest.mocked(fetch).mockResolvedValue({ ok: false } as Response)
  render(
    <BulletinBoard
      notices={[offer, ask]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  dismissAlice()
  await settle()
  expect(screen.getByText('Help with Python')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toContain('Could not save')
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
})
test('offers the dismiss X on an expanded notice too', async () => {
  render(
    <BulletinBoard
      notices={[offer, ask]}
      now={Date.parse('2026-09-09T00:00:00Z')}
    />,
  )
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Read full tweet by @alice' }),
    )
  })
  expect(
    screen.getByRole('button', { name: 'Collapse tweet by @alice' }),
  ).toBeTruthy()
  dismissAlice()
  await settle()
  expect(
    screen.queryByRole('button', { name: 'Collapse tweet by @alice' }),
  ).toBeNull()
  expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy()
})
