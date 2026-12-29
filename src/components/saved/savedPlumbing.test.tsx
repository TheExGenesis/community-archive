/** @jest-environment jsdom */

import { renderHook, act } from '@testing-library/react'
import { analyticsRoute } from '@/lib/analyticsRoutes'
import { sanitizePostHogEvent } from '@/lib/posthog'
import {
  resetTweetLikesCache,
  resetTweetLikesForTests,
  toggleTweetLike,
  useTweetLike,
} from '@/lib/tweetLikes/client'
import { buildSavedFiltersPayload } from './state'

describe('saved analytics and cache-reset plumbing', () => {
  afterEach(() => {
    resetTweetLikesForTests()
    jest.restoreAllMocks()
  })

  test('registers /me/saved in analyticsRoutes and allows saved tweet origin & actions in PostHog', () => {
    expect(analyticsRoute('/me/saved')).toEqual({
      page: 'saved',
      group: 'product',
      path: '/me/saved',
    })

    const cardEvent = sanitizePostHogEvent({
      event: 'tweet_card_action',
      properties: {
        distinct_id: 'user-1',
        $current_url: 'https://community-archive.org/me/saved',
        action: 'open',
        origin: 'saved',
        has_media: false,
        has_quoted_tweet: false,
        is_featured: false,
      },
      uuid: '1',
      timestamp: new Date(),
    })
    expect(cardEvent).not.toBeNull()
    expect(cardEvent?.properties.origin).toBe('saved')

    for (const action of [
      'saved_tab_changed',
      'saved_sync_connected',
      'saved_sync_paused',
      'saved_sync_disconnected',
      'saved_sync_retried',
      'saved_data_deleted',
      'searched',
      'filter_changed',
      'sort_changed',
    ]) {
      const event = sanitizePostHogEvent({
        event: 'product_action',
        properties: {
          distinct_id: 'user-1',
          $current_url: 'https://community-archive.org/me/saved',
          feature: 'saved',
          action,
        },
        uuid: '2',
        timestamp: new Date(),
      })
      expect(event).not.toBeNull()
      expect(event?.properties.feature).toBe('saved')
      expect(event?.properties.action).toBe(action)
    }
  })

  test('buildSavedFiltersPayload omits partial "@" author handles and keeps valid handles', () => {
    expect(buildSavedFiltersPayload({ author: '@' })).toEqual({})
    expect(buildSavedFiltersPayload({ author: '   ' })).toEqual({})
    expect(buildSavedFiltersPayload({ author: '@demo' })).toEqual({
      author: '@demo',
    })
  })

  test('resetTweetLikesCache clears loaded like state and notifies active subscribers', async () => {
    jest.useFakeTimers()
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ likes: { '508': { count: 7, liked: true } } }),
    } as Response)

    try {
      const { result } = renderHook(() => useTweetLike('508'))
      await act(async () => {
        await jest.advanceTimersByTimeAsync(50)
      })
      expect(result.current.liked).toBe(true)
      expect(result.current.count).toBe(7)
      expect(result.current.ready).toBe(true)

      act(() => {
        resetTweetLikesCache()
      })
      expect(result.current).toEqual({
        count: 0,
        liked: false,
        ready: false,
        revision: 0,
      })
    } finally {
      jest.useRealTimers()
    }
  })

  test('drops in-flight like lookup and toggle responses that resolve after resetTweetLikesCache', async () => {
    jest.useFakeTimers()
    let resolveLookup!: (value: Response) => void
    let resolveToggle!: (value: Response) => void

    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveLookup = resolve
          }),
      )

    try {
      const { result } = renderHook(() => useTweetLike('509'))
      await act(async () => {
        await jest.advanceTimersByTimeAsync(40)
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)

      // Logout clears the cache BEFORE the lookup resolves.
      act(() => {
        resetTweetLikesCache()
      })

      await act(async () => {
        resolveLookup({
          ok: true,
          status: 200,
          json: async () => ({ likes: { '509': { count: 99, liked: true } } }),
        } as Response)
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(result.current).toEqual({
        count: 0,
        liked: false,
        ready: false,
        revision: 0,
      })

      // Also verify an in-flight toggle response resolved after reset is dropped.
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ likes: { '510': { count: 3, liked: false } } }),
        } as Response)
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              resolveToggle = resolve
            }),
        )

      const { result: toggleHook } = renderHook(() => useTweetLike('510'))
      await act(async () => {
        await jest.advanceTimersByTimeAsync(40)
      })
      expect(toggleHook.current.ready).toBe(true)

      let togglePromise!: Promise<string>
      act(() => {
        togglePromise = toggleTweetLike('510')
      })
      act(() => {
        resetTweetLikesCache()
      })
      await act(async () => {
        resolveToggle({
          ok: true,
          status: 200,
          json: async () => ({ liked: true, count: 4 }),
        } as Response)
        await togglePromise
      })
      expect(toggleHook.current).toEqual({
        count: 0,
        liked: false,
        ready: false,
        revision: 0,
      })
    } finally {
      jest.useRealTimers()
    }
  })
})
