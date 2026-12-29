/** @jest-environment jsdom */

import React from 'react'
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TweetRow } from '@/components/portal/TweetRow'
import type { PortalTweet } from '@/lib/portal/types'
import { capturePostHogEvent } from '@/lib/posthog'
;(globalThis as typeof globalThis & { React: typeof React }).React = React

jest.mock('next/image', () => ({
  __esModule: true,
  default: ({
    src,
    alt,
    ...props
  }: React.ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={String(src)} alt={alt} {...props} />
  ),
}))

jest.mock('next/link', () => ({
  __esModule: true,
  default: React.forwardRef<
    HTMLAnchorElement,
    React.AnchorHTMLAttributes<HTMLAnchorElement>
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
jest.mock('@/lib/posthog', () => ({
  capturePostHogEvent: jest.fn(),
}))
const mockCapturePostHogEvent = capturePostHogEvent as jest.Mock

const tweet: PortalTweet = {
  id: '42',
  username: 'archive_member',
  name: 'Archive Member',
  avatar: null,
  text: 'A quote with a picture',
  observedAt: '2026-08-07T20:00:00.000Z',
  createdAt: '2026-08-07T19:00:00.000Z',
  likes: 3,
  rts: 2,
  quoteCount: 12,
  media: [
    {
      url: 'https://pbs.twimg.com/media/main.jpg',
      type: 'photo',
      width: 1200,
      height: 800,
    },
  ],
  quotedTweet: {
    id: '99',
    username: 'quoted_member',
    name: 'Quoted Member',
    avatar: null,
    text: 'The quoted thought',
    createdAt: '2026-08-06T19:00:00.000Z',
    likes: 12,
    rts: 4,
    media: [
      {
        url: 'https://pbs.twimg.com/media/quoted.jpg',
        type: 'photo',
      },
    ],
  },
}

describe('portal TweetRow media', () => {
  beforeEach(() => {
    mockCapturePostHogEvent.mockReset()
  })

  test('explains its archived-quote evidence and records opening it', async () => {
    const user = userEvent.setup()
    render(<TweetRow tweet={tweet} featuredRank={1} />)

    expect(screen.queryByLabelText('Rank 1')).not.toBeInTheDocument()
    const archivedQuotes = screen.getByRole('link', {
      name: '12 archived quotes. Open tweet to see them.',
    })

    await user.hover(archivedQuotes)
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      /Bangers uses this count for its Best ranking/i,
    )

    archivedQuotes.addEventListener('click', (event) => event.preventDefault())
    await user.click(archivedQuotes)
    expect(mockCapturePostHogEvent).toHaveBeenCalledWith('tweet_card_action', {
      action: 'open_archived_quotes',
      origin: 'unknown',
      has_media: true,
      has_quoted_tweet: true,
      is_featured: true,
    })
  })

  test('marks community-authored digest bangers', () => {
    render(<TweetRow tweet={{ ...tweet, communityAuthored: true }} />)

    expect(screen.getByText('Community author')).toBeVisible()
  })

  test('renders quotes and closes an enlarged image when the backdrop is clicked', async () => {
    render(<TweetRow tweet={tweet} />)

    expect(screen.getByText('The quoted thought')).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Enlarge tweet image 1' }),
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Enlarge quoted tweet image 1' }),
    ).toBeVisible()

    fireEvent.click(
      screen.getByRole('button', { name: 'Enlarge tweet image 1' }),
    )
    expect(screen.getByRole('dialog')).toBeVisible()

    const overlay = document.querySelector<HTMLElement>(
      '[data-state="open"].fixed.inset-0',
    )
    expect(overlay).not.toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.pointerDown(overlay!, { button: 0, pointerType: 'mouse' })
    fireEvent.click(overlay!)

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
  })

  test('renders cached X Article previews through the shared tweet card', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          previews: [
            {
              urlHash: 'a'.repeat(64),
              url: 'https://x.com/i/article/123',
              canonicalUrl: 'https://x.com/i/article/123',
              title: 'The archived long-form story',
              description: 'An article preview from X.',
              imageUrl: null,
              siteName: 'X',
              isXArticle: true,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    render(
      <TweetRow
        tweet={{
          ...tweet,
          text: 'Long-form writing https://x.com/i/article/123',
          media: [],
          quotedTweet: undefined,
        }}
      />,
    )

    expect(await screen.findByText('X Article')).toBeVisible()
    const preview = screen.getByRole('link', {
      name: /the archived long-form story/i,
    })
    expect(preview).toHaveAttribute('href', 'https://x.com/i/article/123')
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/tweets/42/link-previews',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
  })
})

test('unclamped Birdseye cards retain full text, bounded quote media, and a full-size lightbox', async () => {
  const text = 'A complete featured post. '.repeat(30)
  render(<TweetRow tweet={{ ...tweet, text }} noClamp constrainMedia />)
  expect(screen.getByText(text.trim())).not.toHaveClass('line-clamp-2')
  expect(screen.queryByText('Read more')).not.toBeInTheDocument()
  expect(screen.getByAltText('Quoted tweet image 1')).toHaveClass(
    'object-contain',
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'Enlarge quoted tweet image 1' }),
  )
  expect(await screen.findByRole('dialog')).toBeInTheDocument()
})

describe('portal TweetRow Saved adaptations', () => {
  test('omits observedAt safely, renders replyToUsername, expands urls, and suppresses link previews when showLinkPreviews=false', () => {
    const fetchMock = jest.spyOn(global, 'fetch')
    fetchMock.mockClear()
    const savedTweet: PortalTweet = {
      id: '502',
      username: 'demo',
      name: 'Demo',
      avatar: null,
      text: 'Read https://t.co/article and https://t.co/quote',
      createdAt: '2026-12-12T12:00:00.000Z',
      likes: 3,
      rts: 0,
      replyToUsername: 'alice',
      urls: [
        {
          url: 'https://t.co/article',
          expandedUrl: 'https://example.com/shade-trees',
          displayUrl: 'example.com/shade-trees',
        },
        {
          url: 'https://t.co/quote',
          expandedUrl: 'https://x.com/demo_author/status/600',
          displayUrl: 'x.com/demo_author/status/600',
        },
      ],
      quotedTweet: {
        id: '600',
        username: 'demo_author',
        name: 'Demo Author',
        avatar: null,
        text: 'A shaded street.',
        createdAt: '2026-12-10T12:00:00.000Z',
        likes: 3,
        rts: 0,
        media: [],
      },
    }

    render(
      <TweetRow
        tweet={savedTweet}
        showLinkPreviews={false}
        origin="saved"
        returnTo="/me/saved"
      />,
    )

    expect(screen.getByText('@alice')).toHaveAttribute('href', '/user/alice')
    expect(
      screen.getByRole('link', { name: 'example.com/shade-trees' }),
    ).toHaveAttribute('href', 'https://example.com/shade-trees')
    expect(screen.queryByText('x.com/demo_author/status/600')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockRestore()
  })
})
