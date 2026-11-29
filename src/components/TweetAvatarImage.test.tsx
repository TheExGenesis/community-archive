import { render, waitFor } from '@testing-library/react'
import TweetAvatarImage from './TweetAvatarImage'

jest.mock('@/components/ui/avatar', () => ({
  AvatarImage: ({ src, alt }: { src?: string; alt: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} />
  ),
}))

describe('TweetAvatarImage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = jest.fn(async (url: string) => ({
      ok: true,
      json: async () => ({
        avatar_media_url: `https://img/${url.split('/').pop()}.jpg`,
      }),
    })) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  const renderPair = (username: string, ids: [string, string]) =>
    render(
      <>
        {ids.map((id) => (
          <TweetAvatarImage
            key={id}
            alt={id}
            username={username}
            tweetId={id}
          />
        ))}
      </>,
    )

  test.each([
    ['unknown', '100001', '100002'],
    ['unknown_user', '100003', '100004'],
  ])(
    'recovers a separate photo for each author called "%s"',
    async (username, first, second) => {
      const { getByAltText } = renderPair(username, [first, second])
      await waitFor(() => {
        for (const id of [first, second]) {
          expect(getByAltText(id).getAttribute('src')).toBe(
            `https://img/${id}.jpg`,
          )
        }
      })
    },
  )

  test('still looks a known author up once', async () => {
    const { getByAltText } = renderPair('alice', ['100005', '100006'])
    await waitFor(() =>
      expect(getByAltText('100006').getAttribute('src')).toBe(
        'https://img/100005.jpg',
      ),
    )
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })
})
