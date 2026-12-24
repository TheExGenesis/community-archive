/** @jest-environment jsdom */

import React from 'react'
import '@testing-library/jest-dom'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import fixture from '../../../docs/examples/saved-collections.json'
import { SavedWorkspace } from '@/components/saved/SavedWorkspace'
import { savedWorkspaceStorageKey } from '@/components/saved/state'
import { captureProductAction } from '@/lib/productAnalytics'
import { resetViewerAccountCache } from '@/components/portal/AddToProfileButton'
import { resetTweetLikesCache } from '@/lib/tweetLikes/client'
import type {
  SavedQueryResponse,
  SavedStatusAuthorizedResponse,
} from '@/lib/saved/contract'

let authCallback:
  | ((event: string, session: { user: { id: string } } | null) => void)
  | null = null

jest.mock('next/link', () => ({
  __esModule: true,
  default: React.forwardRef<
    HTMLAnchorElement,
    React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }
  >(function MockNextLink({ href, children, ...props }, ref) {
    return (
      <a ref={ref} href={String(href)} {...props}>
        {children}
      </a>
    )
  }),
}))
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
}))
jest.mock('@/components/TweetLikeButton', () => ({
  TweetLikeButton: () => <button type="button">CA Heart</button>,
}))
jest.mock('@/components/TweetLinkPreviews', () => ({
  TweetLinkPreviews: () => {
    throw new Error('TweetLinkPreviews must never render inside /me/saved')
  },
}))
jest.mock('@/components/portal/AddToProfileButton', () => ({
  AddToProfileButton: () => null,
  resetViewerAccountCache: jest.fn(),
}))
jest.mock('@/lib/tweetLikes/client', () => ({
  resetTweetLikesCache: jest.fn(),
}))
jest.mock('@/lib/posthog', () => ({ capturePostHogEvent: jest.fn() }))
jest.mock('@/lib/productAnalytics', () => ({
  captureProductAction: jest.fn(),
}))
jest.mock('@/utils/supabase', () => ({
  createBrowserClient: () => ({
    auth: {
      onAuthStateChange: (
        cb: (event: string, session: { user: { id: string } } | null) => void,
      ) => {
        authCallback = cb
        return { data: { subscription: { unsubscribe: jest.fn() } } }
      },
    },
  }),
}))

const mockCards = fixture.gatewayCards.data.tweets.map((c) => ({
  id: c.tweetId,
  accountId: c.accountId,
  username: c.username,
  name: c.accountDisplayName,
  avatar: c.avatarMediaUrl,
  text: c.fullText,
  createdAt: c.createdAt,
  likes: Number(c.favoriteCount ?? 0),
  rts: Number(c.retweetCount ?? 0),
  media: c.media.map((m) => ({
    url: m.mediaUrl,
    type: m.mediaType,
    width: m.width,
    height: m.height,
  })),
  quotedTweet: c.quotedTweet
    ? {
        id: c.quotedTweet.tweetId,
        accountId: c.quotedTweet.accountId,
        username: c.quotedTweet.username,
        name: c.quotedTweet.accountDisplayName,
        avatar: c.quotedTweet.avatarMediaUrl,
        text: c.quotedTweet.fullText,
        createdAt: c.quotedTweet.createdAt,
        likes: Number(c.quotedTweet.favoriteCount ?? 0),
        rts: Number(c.quotedTweet.retweetCount ?? 0),
        media: [],
      }
    : undefined,
  replyToUsername: c.replyToUsername,
  urls: [],
}))

const cardById = new Map(mockCards.map((c) => [c.id, c]))

const baseStatus: SavedStatusAuthorizedResponse = {
  version: 1,
  authorized: true,
  authType: 'session',
  semanticAvailable: false,
  syncPending: false,
  projectionStatus: 'ready',
  projectionError: false,
  archiveRevision: 'example-snapshot',
  sources: {
    like: {
      kind: 'like',
      enabled: false,
      paused: false,
      generation: 1,
      writeRevision: 2,
      removalRevision: 1,
      appliedGeneration: 1,
      appliedRevision: 2,
      activeDeviceCount: 0,
      lastAcceptedSequence: 0,
      lastSyncAt: null,
      lastObservedAt: null,
      backfillStatus: 'idle',
      purgeStatus: 'none',
    },
    bookmark: {
      kind: 'bookmark',
      enabled: false,
      paused: false,
      generation: 1,
      writeRevision: 2,
      removalRevision: 0,
      appliedGeneration: 1,
      appliedRevision: 2,
      activeDeviceCount: 0,
      lastAcceptedSequence: 0,
      lastSyncAt: null,
      lastObservedAt: null,
      backfillStatus: 'idle',
      purgeStatus: 'none',
    },
  },
  counts: { likes: 4, bookmarks: 2, both: 1, distinct: 5 },
  coverage: { cards: 4, indexed: null, unavailable: 1 },
}

const makeQueryResponse = (
  overrides: Partial<SavedQueryResponse> = {},
): SavedQueryResponse => ({
  version: 1,
  scope: 'all',
  mode: 'browse',
  sort: 'newest',
  revision: {
    archive: 'example-snapshot',
    like: { generation: 1, writeRevision: 2, removalRevision: 1, appliedRevision: 2 },
    bookmark: { generation: 1, writeRevision: 2, removalRevision: 0, appliedRevision: 2 },
  },
  syncPending: false,
  counts: { likes: 4, bookmarks: 2, both: 1, distinct: 5 },
  coverage: { cards: 4, indexed: null, unavailable: 1 },
  semanticAvailable: false,
  items: [
    {
      tweetId: '508',
      liked: true,
      bookmarked: false,
      likedAt: '2026-12-16T12:00:00.000Z',
      bookmarkedAt: null,
      savedGroup: 'dated',
      card: cardById.get('508')!,
    },
    {
      tweetId: '506',
      liked: false,
      bookmarked: true,
      likedAt: null,
      bookmarkedAt: '2026-12-17T12:00:00.000Z',
      savedGroup: 'dated',
      card: cardById.get('506')!,
    },
    {
      tweetId: '502',
      liked: true,
      bookmarked: true,
      likedAt: null,
      bookmarkedAt: null,
      savedGroup: 'undated',
      card: cardById.get('502')!,
    },
    {
      tweetId: '501',
      liked: true,
      bookmarked: false,
      likedAt: null,
      bookmarkedAt: null,
      savedGroup: 'undated',
      card: cardById.get('501')!,
    },
  ],
  nextCursor: null,
  ...overrides,
})

function mockJson(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const VIEWER_USER_ID = 'user-111'
const VIEWER_ACCOUNT_ID = '111'
const STORAGE_KEY = savedWorkspaceStorageKey(VIEWER_USER_ID, VIEWER_ACCOUNT_ID)

describe('SavedWorkspace', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    window.sessionStorage.clear()
    window.history.replaceState({}, '', '/me/saved')
    authCallback = null
  })

  it('wraps private content in .ph-no-capture.ph-mask, renders oracle counts & cards without link-preview fetches, and shows badges outside TweetCard', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/api/me/saved/v1/status') return mockJson(baseStatus)
      if (url === '/api/me/saved/v1/query') return mockJson(makeQueryResponse())
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { container } = render(
      <SavedWorkspace
        viewerUserId={VIEWER_USER_ID}
        viewerAccountId={VIEWER_ACCOUNT_ID}
      />,
    )

    expect(container.querySelector('main')).toHaveClass('ph-no-capture', 'ph-mask')
    expect(await screen.findByText('More space for bicycles.')).toBeVisible()
    expect(screen.getByText('How trees cool a city.')).toBeVisible()
    expect(screen.getByText('Which trees provide shade?')).toBeVisible()
    expect(screen.getByText('A shaded street.')).toBeVisible()

    // Coverage counts from worked example
    const coverage = screen.getByLabelText('Collection coverage')
    expect(coverage).toHaveTextContent('5')
    expect(coverage).toHaveTextContent('4')
    expect(coverage).toHaveTextContent('1')
    expect(coverage).toHaveTextContent('v2')

    // Saved badges outside TweetCard + honest unknown date label
    expect(screen.getByTestId('saved-card-502')).toHaveTextContent(
      'Liked · Bookmarked',
    )
    expect(screen.getByTestId('saved-card-502')).toHaveTextContent(
      'Save date unknown',
    )
    expect(screen.getByTestId('saved-card-506')).toHaveTextContent('Bookmarked')
    expect(screen.getByTestId('saved-card-506')).toHaveTextContent(
      'Bookmarked 17 Dec 2026',
    )

    // Permalink uses origin=saved and returnTo=/me/saved (never ?q=)
    const tweetLink = screen
      .getByText('More space for bicycles.')
      .closest('a')
    expect(tweetLink).toHaveAttribute(
      'href',
      '/tweets/508?from=saved&returnTo=%2Fme%2Fsaved',
    )

    // Zero link-preview fetches
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('link-previews')),
    ).toBe(false)
    fetchMock.mockRestore()
  })

  it('groups dated items ahead of unknown-date items under Recently saved sort', async () => {
    const user = userEvent.setup()
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url === '/api/me/saved/v1/status') return mockJson(baseStatus)
      if (url === '/api/me/saved/v1/query') {
        const body = JSON.parse(String(init?.body ?? '{}'))
        if (body.sort === 'recently_saved') {
          return mockJson(
            makeQueryResponse({
              sort: 'recently_saved',
              items: [
                {
                  tweetId: '506',
                  liked: false,
                  bookmarked: true,
                  likedAt: null,
                  bookmarkedAt: '2026-12-17T12:00:00.000Z',
                  savedGroup: 'dated',
                  card: cardById.get('506')!,
                },
                {
                  tweetId: '508',
                  liked: true,
                  bookmarked: false,
                  likedAt: '2026-12-16T12:00:00.000Z',
                  bookmarkedAt: null,
                  savedGroup: 'dated',
                  card: cardById.get('508')!,
                },
                {
                  tweetId: '502',
                  liked: true,
                  bookmarked: true,
                  likedAt: null,
                  bookmarkedAt: null,
                  savedGroup: 'undated',
                  card: cardById.get('502')!,
                },
                {
                  tweetId: '501',
                  liked: true,
                  bookmarked: false,
                  likedAt: null,
                  bookmarkedAt: null,
                  savedGroup: 'undated',
                  card: cardById.get('501')!,
                },
              ],
            }),
          )
        }
        return mockJson(makeQueryResponse())
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    render(
      <SavedWorkspace
        viewerUserId={VIEWER_USER_ID}
        viewerAccountId={VIEWER_ACCOUNT_ID}
      />,
    )
    await screen.findByText('More space for bicycles.')
    await user.selectOptions(screen.getByLabelText('Sort'), 'recently_saved')

    const datedSection = await screen.findByRole('region', {
      name: 'Recently saved (dated)',
    })
    const undatedSection = screen.getByRole('region', {
      name: 'Save date unknown',
    })
    expect(datedSection).toHaveTextContent('How trees cool a city.')
    expect(datedSection).toHaveTextContent('More space for bicycles.')
    expect(undatedSection).toHaveTextContent('Which trees provide shade?')
    expect(undatedSection).toHaveTextContent('A city designed for walking.')

    expect(captureProductAction).toHaveBeenCalledWith('saved', 'sort_changed')
    fetchMock.mockRestore()
  })

  it('shows honest v2 message for Meaning mode without falling back to keyword search, and keeps query out of URL', async () => {
    const user = userEvent.setup()
    const queryBodies: Array<Record<string, unknown>> = []
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url === '/api/me/saved/v1/status') return mockJson(baseStatus)
      if (url === '/api/me/saved/v1/query') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        queryBodies.push(body)
        return mockJson(makeQueryResponse())
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    render(
      <SavedWorkspace
        viewerUserId={VIEWER_USER_ID}
        viewerAccountId={VIEWER_ACCOUNT_ID}
      />,
    )
    await screen.findByText('More space for bicycles.')

    await user.click(screen.getByRole('button', { name: 'Keyword' }))
    await user.type(
      screen.getByLabelText('Search saved tweets by keyword'),
      'trees',
    )
    await user.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() =>
      expect(queryBodies.some((b) => b.mode === 'keyword' && b.query === 'trees')).toBe(
        true,
      ),
    )
    // Private query must NEVER appear in the URL
    expect(window.location.search).toBe('')
    expect(window.location.href).not.toContain('trees')

    // Switch to Meaning when semanticAvailable is false
    const countBeforeMeaning = queryBodies.length
    await user.click(screen.getByRole('button', { name: /Meaning/i }))
    expect(await screen.findByTestId('saved-semantic-unavailable')).toHaveTextContent(
      /coming in v2/i,
    )
    // Must not issue a keyword fallback query
    expect(queryBodies.length).toBe(countBeforeMeaning)
    // Query text stays preserved across mode switch
    expect(screen.getByLabelText('Search saved tweets by meaning')).toHaveValue(
      'trees',
    )
    // Analytics never include query text
    for (const call of jest.mocked(captureProductAction).mock.calls) {
      expect(call).toHaveLength(2)
      expect(JSON.stringify(call)).not.toContain('trees')
    }
    fetchMock.mockRestore()
  })

  it('lights up Meaning mode when semanticAvailable is true and handles 501 honestly', async () => {
    const user = userEvent.setup()
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url === '/api/me/saved/v1/status') {
        return mockJson({ ...baseStatus, semanticAvailable: true })
      }
      if (url === '/api/me/saved/v1/query') {
        const body = JSON.parse(String(init?.body ?? '{}'))
        if (body.mode === 'semantic') {
          return mockJson(
            {
              error: 'Semantic search disabled',
              code: 'semantic_not_enabled',
              semanticAvailable: false,
            },
            501,
          )
        }
        return mockJson(makeQueryResponse({ semanticAvailable: true }))
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    render(
      <SavedWorkspace
        viewerUserId={VIEWER_USER_ID}
        viewerAccountId={VIEWER_ACCOUNT_ID}
      />,
    )
    await screen.findByText('More space for bicycles.')
    await user.click(screen.getByRole('button', { name: 'Meaning' }))
    expect(
      screen.getByRole('option', { name: 'Relevance' }),
    ).toBeInTheDocument()
    await user.type(
      screen.getByLabelText('Search saved tweets by meaning'),
      'shade trees',
    )
    await user.click(screen.getByRole('button', { name: 'Search' }))

    expect(
      await screen.findByTestId('saved-semantic-unavailable'),
    ).toBeVisible()
    fetchMock.mockRestore()
  })

  it('renders syncPending banner during additive lag and explicit error/retry on removal-lag failure', async () => {
    const user = userEvent.setup()
    let fail = false
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/api/me/saved/v1/status') return mockJson(baseStatus)
      if (url === '/api/me/saved/v1/query') {
        if (fail) {
          return mockJson(
            { error: 'Lagging removal', code: 'projection_lag', retryable: true },
            503,
          )
        }
        return mockJson(makeQueryResponse({ syncPending: true }))
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    render(
      <SavedWorkspace
        viewerUserId={VIEWER_USER_ID}
        viewerAccountId={VIEWER_ACCOUNT_ID}
      />,
    )
    expect(await screen.findByTestId('saved-sync-pending-banner')).toBeVisible()

    fail = true
    await user.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByTestId('saved-query-error')).toHaveTextContent(
      /recent removal or reset is still syncing/i,
    )
    expect(screen.queryByText('No saved tweets match this view.')).toBeNull()
    expect(captureProductAction).toHaveBeenCalledWith(
      'saved',
      'saved_sync_retried',
    )
    fetchMock.mockRestore()
  })

  it('supports keyboard tab navigation and renders Unavailable ID-only items honestly', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url === '/api/me/saved/v1/status') return mockJson(baseStatus)
      if (url === '/api/me/saved/v1/query') {
        const body = JSON.parse(String(init?.body ?? '{}'))
        if (body.scope === 'unavailable') {
          return mockJson(
            makeQueryResponse({
              scope: 'unavailable',
              items: [
                {
                  tweetId: '504',
                  liked: true,
                  bookmarked: false,
                  likedAt: null,
                  bookmarkedAt: null,
                  savedGroup: 'undated',
                  card: null,
                },
              ],
            }),
          )
        }
        return mockJson(makeQueryResponse())
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    render(
      <SavedWorkspace
        viewerUserId={VIEWER_USER_ID}
        viewerAccountId={VIEWER_ACCOUNT_ID}
      />,
    )
    await screen.findByText('More space for bicycles.')

    const allTab = screen.getByRole('tab', { name: /^All/ })
    fireEvent.keyDown(allTab, { key: 'End' })
    expect(screen.getByRole('tab', { name: /^Unavailable/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(await screen.findByTestId('saved-unavailable-504')).toHaveTextContent(
      'Tweet ID 504',
    )
    expect(
      screen.getByText(/does not infer whether an item was deleted/i),
    ).toBeVisible()
    expect(captureProductAction).toHaveBeenCalledWith(
      'saved',
      'saved_tab_changed',
    )
    fetchMock.mockRestore()
  })

  it('supports independent sync connect with pairing installation ID/credential, awaiting vs active badges, and confirmed deletion with disclosures', async () => {
    const user = userEvent.setup()
    let bookmarkEnabled = false
    let bookmarkActiveDevices = 0
    const connectBodies: Array<Record<string, unknown>> = []
    const writeText = jest.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url === '/api/me/saved/v1/status') {
        return mockJson({
          ...baseStatus,
          sources: {
            ...baseStatus.sources,
            bookmark: {
              ...baseStatus.sources.bookmark,
              enabled: bookmarkEnabled,
              activeDeviceCount: bookmarkActiveDevices,
            },
          },
        })
      }
      if (url === '/api/me/saved/v1/query') return mockJson(makeQueryResponse())
      if (url === '/api/me/saved/v1/connections') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        if (body.kind === 'bookmark' && body.action === 'connect') {
          connectBodies.push(body)
          bookmarkEnabled = true
          return mockJson({
            version: 1,
            kind: 'bookmark',
            action: 'connect',
            source: {
              ...baseStatus.sources.bookmark,
              enabled: true,
              activeDeviceCount: 0,
            },
            installation: {
              id: String(body.installation),
              status: 'active',
              generation: 1,
              credential: 'one-time-secret-token',
            },
          })
        }
        return mockJson({
          version: 1,
          kind: body.kind,
          action: body.action,
          source: { ...baseStatus.sources.bookmark, enabled: false, activeDeviceCount: 0 },
        })
      }
      if (url === '/api/me/saved/v1/data') {
        return mockJson({
          version: 1,
          target: 'all',
          generation: { like: 2, bookmark: 2 },
          installationsRevoked: 1,
          purgeStatus: 'pending',
          publicArchiveUnchanged: true,
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    render(
      <SavedWorkspace
        viewerUserId={VIEWER_USER_ID}
        viewerAccountId={VIEWER_ACCOUNT_ID}
      />,
    )
    await screen.findByText('More space for bicycles.')
    await user.click(
      screen.getByRole('button', { name: 'Sync & data controls' }),
    )

    expect(
      screen.getByText(/do not change your X account/i),
    ).toBeVisible()
    await user.click(
      screen.getByRole('button', { name: 'Sync my bookmarks' }),
    )
    expect(connectBodies[0]?.installation).toMatch(/^ca-web-bookmark-[0-9a-f]{16}$/)
    const pairingPanel = await screen.findByTestId('saved-pairing-credential')
    expect(pairingPanel).toHaveTextContent(String(connectBodies[0]?.installation))
    expect(pairingPanel).toHaveTextContent('one-time-secret-token')
    expect(screen.getByTestId('saved-source-bookmark')).toHaveTextContent(
      'Awaiting extension sync',
    )
    await user.click(
      screen.getByRole('button', { name: 'Copy one-time credential' }),
    )
    expect(writeText).toHaveBeenCalledWith('one-time-secret-token')
    expect(captureProductAction).toHaveBeenCalledWith(
      'saved',
      'saved_sync_connected',
    )

    await user.click(
      screen.getByRole('button', { name: 'Delete all private data' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'Confirm delete all private data' }),
    )
    await waitFor(() =>
      expect(captureProductAction).toHaveBeenCalledWith(
        'saved',
        'saved_data_deleted',
      ),
    )
    expect(screen.queryByTestId('saved-pairing-credential')).toBeNull()
    fetchMock.mockRestore()
  })

  it('restores multi-page depth before scrolling via requestAnimationFrame and clears state on logout', async () => {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        scope: 'likes',
        mode: 'keyword',
        query: 'private search',
        sort: 'newest',
        filters: {},
        scrollY: 250,
        loadedCount: 4,
      }),
    )
    const scrollToMock = jest.fn()
    const rafMock = jest
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb) => {
        cb(0)
        return 1
      })
    Object.defineProperty(window, 'scrollTo', {
      value: scrollToMock,
      writable: true,
    })

    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url === '/api/me/saved/v1/status') return mockJson(baseStatus)
      if (url === '/api/me/saved/v1/query') {
        const body = JSON.parse(String(init?.body ?? '{}'))
        if (!body.cursor) {
          return mockJson(
            makeQueryResponse({
              items: [
                {
                  tweetId: '508',
                  liked: true,
                  bookmarked: false,
                  likedAt: '2026-12-16T12:00:00.000Z',
                  bookmarkedAt: null,
                  savedGroup: 'dated',
                  card: cardById.get('508')!,
                },
              ],
              nextCursor: 'page-2',
            }),
          )
        }
        return mockJson(
          makeQueryResponse({
            items: [
              {
                tweetId: '506',
                liked: false,
                bookmarked: true,
                likedAt: null,
                bookmarkedAt: '2026-12-17T12:00:00.000Z',
                savedGroup: 'dated',
                card: cardById.get('506')!,
              },
            ],
            nextCursor: null,
          }),
        )
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    render(
      <SavedWorkspace
        viewerUserId={VIEWER_USER_ID}
        viewerAccountId={VIEWER_ACCOUNT_ID}
      />,
    )
    await screen.findByText('More space for bicycles.')
    await screen.findByText('How trees cool a city.')
    await waitFor(() => expect(scrollToMock).toHaveBeenCalledWith(0, 250))

    act(() => {
      authCallback?.('SIGNED_OUT', null)
    })

    expect(resetViewerAccountCache).toHaveBeenCalled()
    expect(resetTweetLikesCache).toHaveBeenCalled()
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull()
    expect(screen.queryByText('More space for bicycles.')).toBeNull()
    rafMock.mockRestore()
    fetchMock.mockRestore()
  })
})
