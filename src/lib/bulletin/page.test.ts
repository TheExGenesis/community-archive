import { loadBulletinPage, BulletinCursorExpired } from './page'
import {
  loadBulletinDismissals,
  loadBulletinRelationships,
  loadBulletinViewer,
  loadVerifiedBulletinBoard,
  type StoredNotice,
} from './data'
import {
  BULLETIN_PAGE_SIZE,
  DEFAULT_BULLETIN_FILTERS,
  type Notice,
} from './types'
jest.mock('./data', () => ({
  loadBulletinDismissals: jest.fn(),
  loadBulletinRelationships: jest.fn(),
  loadBulletinViewer: jest.fn(),
  loadVerifiedBulletinBoard: jest.fn(),
}))
const filters = { ...DEFAULT_BULLETIN_FILTERS, kind: 'help' }
const notice = (i: number): StoredNotice => ({
  tweet_id: String(i),
  account_id: '123',
  username: 'alice',
  posted_at: new Date(
    Date.parse('2026-09-07T00:00:00Z') + i * 60000,
  ).toISOString(),
  kind: 'help',
  side: 'offer',
  summary: `Offer ${i}`,
  topics: [],
  standing: false,
  expires_at: null,
  place: null,
  evidence: '',
  respond: 'dm',
  content_hash: 'hash',
  value_score: 1,
  p_opportunity: 0.9,
  p_joke: 0.3,
})
const current = ({ content_hash, ...o }: StoredNotice): Notice => ({
  ...o,
  preview_text: `Current text ${o.tweet_id}`,
})
/** The shared board as the page receives it: stored notices plus checked cards. */
function setBoard(
  notices: StoredNotice[],
  check: (o: StoredNotice) => Notice | null = current,
) {
  const sources = new Map<string, Notice>()
  for (const o of notices) {
    const card = check(o)
    if (card) sources.set(o.tweet_id, card)
  }
  jest.mocked(loadVerifiedBulletinBoard).mockResolvedValue({ notices, sources })
}
const ids = (from: number, to: number) =>
  Array.from({ length: from - to + 1 }, (_, i) => String(from - i))
beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(loadBulletinDismissals).mockResolvedValue([])
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-09T00:00:00Z'))
  setBoard(Array.from({ length: 40 }, (_, i) => notice(i + 1)))
  jest.mocked(loadBulletinRelationships).mockResolvedValue({
    account_id: '',
    username: '',
    outgoing: {},
    available: false,
  })
  jest.mocked(loadBulletinViewer).mockResolvedValue({
    account_id: '42',
    username: 'alice',
    outgoing: {},
    available: false,
  })
})
afterEach(() => jest.restoreAllMocks())
test('uses the checked resolution state, not the stored one', async () => {
  // Resolution evidence that no longer verifies reopens the notice.
  const reopened = {
    ...notice(2),
    resolution_state: 'resolved' as const,
    resolution_tweet_id: '3',
  }
  setBoard([notice(1), reopened], (o) => ({
    ...current(o),
    resolution_state: 'unknown',
    resolution_tweet_id: null,
  }))
  const page = await loadBulletinPage(filters)
  expect(page.notices.map((o) => o.tweet_id)).toEqual(['2', '1'])
  expect(page.notices[0]).toMatchObject({
    resolution_state: 'unknown',
    resolution_tweet_id: null,
  })
  expect(page.counts.help).toBe(2)
})

test('board outages still fail the page', async () => {
  jest
    .mocked(loadVerifiedBulletinBoard)
    .mockRejectedValueOnce(new Error('source unavailable'))
  await expect(loadBulletinPage(filters)).rejects.toThrow('source unavailable')
})

test('Jev controls filter and rank before pagination and counts', async () => {
  setBoard([
    {
      ...notice(1),
      value_score: 2.5,
      p_opportunity: 0.9,
      p_joke: 0.1,
      topics: ['arts'],
    },
    {
      ...notice(2),
      value_score: 3.5,
      p_opportunity: 0.85,
      p_joke: 0.15,
      topics: ['arts'],
    },
    {
      ...notice(3),
      value_score: 4,
      p_opportunity: 0.9,
      p_joke: 0.4,
      topics: ['arts'],
    },
    {
      ...notice(4),
      value_score: 4,
      p_opportunity: 0.9,
      p_joke: 0.1,
      topics: ['ai'],
    },
  ])
  const page = await loadBulletinPage({
    ...filters,
    minValue: 2,
    minOpportunity: 0.8,
    maxJoke: 0.2,
    topics: ['arts'],
    sortBy: 'value',
  })
  expect(page.notices.map((o) => o.tweet_id)).toEqual(['2', '1'])
  expect(page.counts.help).toBe(2)
  expect(page.total).toBe(4)
})

test('default score thresholds filter the first page and counts', async () => {
  setBoard([
    notice(1),
    { ...notice(2), value_score: 0.9 },
    { ...notice(3), p_opportunity: 0.89 },
    { ...notice(4), p_joke: 0.31 },
  ])
  const page = await loadBulletinPage(filters)
  expect(page.notices.map((o) => o.tweet_id)).toEqual(['1'])
  expect(page.counts.help).toBe(1)
  expect(page.total).toBe(4)
})

test('resolved notices are hidden by default and independently included even when expired', async () => {
  setBoard([
    notice(1),
    {
      ...notice(2),
      resolution_state: 'resolved',
      resolution_tweet_id: '3',
      expires_at: '2026-01-01',
    },
  ])
  const normal = await loadBulletinPage(filters)
  expect(normal.notices.map((o) => o.tweet_id)).toEqual(['1'])
  expect(normal.counts.help).toBe(1)
  const pastOnly = await loadBulletinPage({ ...filters, past: true })
  expect(pastOnly.notices.map((o) => o.tweet_id)).toEqual(['1'])
  const resolved = await loadBulletinPage({ ...filters, resolved: true })
  expect(resolved.notices.map((o) => o.tweet_id)).toEqual(['1', '2'])
  expect(resolved.counts.help).toBe(2)
})
test('keeps metadata private and advances a single cursor', async () => {
  expect(BULLETIN_PAGE_SIZE).toBe(18)
  const first = await loadBulletinPage(filters)
  expect(first.notices.map((o) => o.tweet_id)).toEqual(ids(40, 23))
  expect(JSON.stringify(first)).not.toContain('content_hash')
  expect(first.cursors).toEqual({ help: '23' })
  const second = await loadBulletinPage(filters, first.cursors.help!)
  expect(second.notices.map((o) => o.tweet_id)).toEqual(ids(22, 5))
  const third = await loadBulletinPage(filters, second.cursors.help!)
  expect(third.notices.map((o) => o.tweet_id)).toEqual(ids(4, 1))
  expect(third.cursors.help).toBeNull()
})
test('pages the all-categories stream under one cursor with side and category counts', async () => {
  const page = await loadBulletinPage(DEFAULT_BULLETIN_FILTERS)
  expect(page.notices).toHaveLength(18)
  expect(page.cursors).toEqual({ all: '23' })
  expect(page.counts).toMatchObject({
    help: 40,
    feedback: 0,
    offer: 40,
    ask: 0,
  })
})
test('a first page carries the other sides, so switching side needs no request', async () => {
  const board = Array.from({ length: 40 }, (_, i) => notice(i + 1))
  for (const o of board.slice(0, 25)) o.side = 'ask'
  for (const o of board.slice(0, 5)) o.kind = 'feedback'
  setBoard(board)
  const page = await loadBulletinPage({
    ...DEFAULT_BULLETIN_FILTERS,
    recommended: false,
  })
  expect(Object.keys(page.sides!).sort()).toEqual(['ask', 'offer'])
  const { ask, offer } = page.sides!
  expect(ask.notices.map((o) => o.tweet_id)).toEqual(ids(25, 8))
  expect(ask.cursors).toEqual({ all: '8' })
  expect(ask.counts).toMatchObject({
    help: 20,
    feedback: 5,
    ask: 25,
    offer: 15,
  })
  expect(offer.notices.map((o) => o.tweet_id)).toEqual(ids(40, 26))
  expect(offer.cursors).toEqual({ all: null })
  expect(offer.counts).toMatchObject({ help: 15, feedback: 0 })
  // Each side matches what asking for it directly returns.
  const direct = await loadBulletinPage({
    ...DEFAULT_BULLETIN_FILTERS,
    recommended: false,
    side: 'ask',
  })
  expect(ask).toEqual({
    notices: direct.notices,
    counts: direct.counts,
    cursors: direct.cursors,
  })
  expect(Object.keys(direct.sides!).sort()).toEqual(['all', 'offer'])
  // Later pages stay small.
  const next = await loadBulletinPage(
    { ...DEFAULT_BULLETIN_FILTERS, recommended: false, side: 'ask' },
    '8',
  )
  expect(next.notices.map((o) => o.tweet_id)).toEqual(ids(7, 1))
  expect(next.sides).toBeUndefined()
})
test('recommended pages and counts exclude own notices; newest keeps them', async () => {
  setBoard(
    Array.from({ length: 22 }, (_, i) => ({
      ...notice(i + 1),
      account_id: i >= 14 ? '42' : '123',
    })),
  )
  jest.mocked(loadBulletinRelationships).mockResolvedValue({
    account_id: '42',
    username: 'viewer',
    outgoing: {},
    available: true,
  })

  const recommended = await loadBulletinPage(filters)
  expect(recommended.notices.map((o) => o.tweet_id)).toEqual(ids(14, 1))
  expect(recommended.counts).toMatchObject({ help: 14, offer: 14 })
  expect(recommended.cursors.help).toBeNull()

  const firstPaint = await loadBulletinPage(filters, undefined, false)
  expect(firstPaint.notices.map((o) => o.tweet_id)).toEqual(ids(14, 1))
  expect(firstPaint.recommendationsReady).toBe(false)

  const newest = await loadBulletinPage({ ...filters, recommended: false })
  expect(newest.notices.map((o) => o.tweet_id)).toEqual(ids(22, 5))
  expect(newest.counts).toMatchObject({ help: 22, offer: 22 })
})
test('never shows a notice whose source check failed, and rejects missing cursors', async () => {
  setBoard(
    Array.from({ length: 40 }, (_, i) => notice(i + 1)),
    (o) => (o.tweet_id === '40' ? null : current(o)),
  )
  const first = await loadBulletinPage(filters)
  expect(first.notices.map((o) => o.tweet_id)).toEqual(ids(39, 22))
  expect(first.counts.help).toBe(39)
  await expect(loadBulletinPage(filters, '999')).rejects.toBeInstanceOf(
    BulletinCursorExpired,
  )
})
test('preserves self-quote renewal and full-text search beyond the first page', async () => {
  const expired = {
    ...notice(1),
    side: 'ask',
    posted_at: '2026-08-01T00:00:00Z',
  }
  setBoard(
    [expired, ...Array.from({ length: 30 }, (_, i) => notice(i + 2))],
    (o) => ({
      ...current(o),
      preview_text: o.tweet_id === '1' ? 'Hidden needle' : 'other text',
      renewed_at: o.tweet_id === '1' ? '2026-09-08T00:00:00Z' : null,
    }),
  )
  const first = await loadBulletinPage(filters)
  // The expired-by-metadata ask was renewed by a self-quote.
  expect(first.counts.help).toBe(31)
  const result = await loadBulletinPage({ ...filters, search: 'needle' })
  expect(result.notices.map((o) => o.tweet_id)).toEqual(['1'])
})
test('accepts a set of kinds and keys the cursor by that set', async () => {
  const page = await loadBulletinPage({
    ...DEFAULT_BULLETIN_FILTERS,
    kind: 'feedback,help',
  })
  expect(page.notices).toHaveLength(18)
  expect(page.cursors).toEqual({ 'feedback,help': '23' })
  expect(page.counts.help).toBe(40)
})

// Uptake ranks loaded cards in the client; the server cursor must still
// page every notice exactly once.
test('uptake counts never repeat or skip notices across pages', async () => {
  setBoard(
    Array.from({ length: 40 }, (_, i) => ({ ...notice(i + 1), side: 'ask' })),
    (o) => ({ ...current(o), replies: Number(o.tweet_id) % 2, quotes: 0 }),
  )
  const first = await loadBulletinPage(filters)
  const second = await loadBulletinPage(filters, first.cursors.help!)
  const third = await loadBulletinPage(filters, second.cursors.help!)
  const all = [...first.notices, ...second.notices, ...third.notices].map(
    (o) => o.tweet_id,
  )
  expect(new Set(all).size).toBe(40)
  expect(all).toHaveLength(40)
})

test('first paint and newest sorting never wait for interactions', async () => {
  jest
    .mocked(loadBulletinRelationships)
    .mockImplementation(() => new Promise(() => {}))
  const first = await loadBulletinPage(filters, undefined, false)
  expect(first.notices).toHaveLength(18)
  expect(first.recommendationsReady).toBe(false)
  expect(first.personal.account_id).toBe('42')
  const newest = await loadBulletinPage({ ...filters, recommended: false })
  expect(newest.notices).toHaveLength(18)
  expect(loadBulletinRelationships).not.toHaveBeenCalled()
})

test('freshness and personal relevance page every notice exactly once', async () => {
  setBoard(
    Array.from({ length: 40 }, (_, i) => ({
      ...notice(i + 1),
      account_id: i % 2 ? 'contact' : 'other',
      posted_at: new Date(Date.now() - i * 86400000).toISOString(),
    })),
  )
  jest.mocked(loadBulletinRelationships).mockResolvedValue({
    account_id: '',
    username: '',
    outgoing: { contact: 100 },
    available: true,
  })
  const first = await loadBulletinPage(filters)
  expect(first.notices.slice(0, 3).map((o) => o.tweet_id)).toEqual([
    '2',
    '4',
    '1',
  ])
  const second = await loadBulletinPage(filters, first.cursors.help!)
  const third = await loadBulletinPage(filters, second.cursors.help!)
  const all = [...first.notices, ...second.notices, ...third.notices]
  expect(new Set(all.map((o) => o.tweet_id)).size).toBe(40)
  expect(all).toHaveLength(40)
  expect(third.cursors.help).toBeNull()
})
test('leaves out notices the reader dismissed, and survives a failed read', async () => {
  setBoard([notice(1), notice(2), notice(3)])
  jest.mocked(loadBulletinDismissals).mockResolvedValue(['2', '99'])
  const page = await loadBulletinPage(filters)
  expect(page.notices.map((o) => o.tweet_id)).toEqual(['3', '1'])
  expect(page.counts.help).toBe(2)
  expect(page.dismissed).toBe(2)

  jest.mocked(loadBulletinDismissals).mockRejectedValue(new Error('down'))
  const fallback = await loadBulletinPage(filters)
  expect(fallback.notices).toHaveLength(3)
  expect(fallback.dismissed).toBe(0)
})
