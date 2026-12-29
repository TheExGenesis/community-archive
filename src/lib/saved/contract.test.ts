/**
 * @jest-environment node
 */
import {
  SAVED_MAX_PAGE_LIMIT,
  SAVED_MAX_SYNC_BATCH_EVENTS,
  isValidUInt64String,
  normalizeSavedAuthor,
  parseSavedConnectionsRequest,
  parseSavedDeleteRequest,
  parseSavedQueryRequest,
  parseSavedSyncRequest,
} from './contract'

describe('saved contract validators', () => {
  it('validates UInt64 string IDs including > Number.MAX_SAFE_INTEGER', () => {
    expect(isValidUInt64String('501')).toBe(true)
    expect(isValidUInt64String('18446744073709551615')).toBe(true)
    expect(isValidUInt64String('18446744073709551616')).toBe(false)
    expect(isValidUInt64String('-1')).toBe(false)
    expect(isValidUInt64String('mock_alice')).toBe(false)
    expect(isValidUInt64String(501)).toBe(false)
  })

  it('normalizes Twitter/X author handles', () => {
    expect(normalizeSavedAuthor('@Demo_User')).toBe('demo_user')
    expect(normalizeSavedAuthor('alice')).toBe('alice')
    expect(normalizeSavedAuthor('too_long_username_123')).toBeNull()
    expect(normalizeSavedAuthor('bad-name')).toBeNull()
  })

  it('accepts valid browse, keyword, and semantic queries', () => {
    const browse = parseSavedQueryRequest({})
    expect(browse.success).toBe(true)
    if (browse.success) {
      expect(browse.data.scope).toBe('all')
      expect(browse.data.mode).toBe('browse')
      expect(browse.data.sort).toBe('newest')
      expect(browse.data.limit).toBe(30)
    }

    const keyword = parseSavedQueryRequest({
      scope: 'likes',
      mode: 'keyword',
      query: '  trees shade ',
      filters: {
        author: '@Demo',
        tweetDateFrom: '2026-01-01',
        tweetDateTo: '2026-12-31',
        hasMedia: true,
        isReply: false,
      },
      sort: 'recently_saved',
      cursor: null,
      limit: SAVED_MAX_PAGE_LIMIT,
    })
    expect(keyword.success).toBe(true)
    if (keyword.success) {
      expect(keyword.data.query).toBe('trees shade')
      expect(keyword.data.filters?.author).toBe('demo')
    }

    const semantic = parseSavedQueryRequest({
      scope: 'all',
      mode: 'semantic',
      query: 'how cities adapt to heat',
      filters: { hasMedia: true },
      sort: 'relevance',
      cursor: null,
      limit: 30,
    })
    expect(semantic.success).toBe(true)
  })

  it('rejects unknown keys (ownerId, token, raw payload) and invalid combos', () => {
    expect(
      parseSavedQueryRequest({ scope: 'all', ownerId: '111' }).success,
    ).toBe(false)
    expect(
      parseSavedQueryRequest({ scope: 'all', mode: 'keyword', query: '   ' })
        .success,
    ).toBe(false)
    expect(
      parseSavedQueryRequest({
        scope: 'all',
        mode: 'browse',
        sort: 'relevance',
      }).success,
    ).toBe(false)
    expect(
      parseSavedQueryRequest({
        scope: 'all',
        filters: {
          tweetDateFrom: '2026-12-10',
          tweetDateTo: '2026-12-01',
        },
      }).success,
    ).toBe(false)
    expect(
      parseSavedQueryRequest({
        scope: 'all',
        limit: SAVED_MAX_PAGE_LIMIT + 1,
      }).success,
    ).toBe(false)
  })

  it('strictly validates sync batches and rejects unknown fields', () => {
    const valid = parseSavedSyncRequest({
      generation: 3,
      installation: 'example-installation',
      kind: 'bookmark',
      events: [
        {
          sequence: 42,
          baseRevision: 27,
          operation: 'observe',
          tweetId: '1234567890123456789',
          observedAt: '2026-12-19T10:00:00Z',
          savedAt: null,
          position: 18,
        },
      ],
    })
    expect(valid.success).toBe(true)

    expect(
      parseSavedSyncRequest({
        generation: 1,
        installation: 'example-installation',
        kind: 'like',
        ownerId: '111',
        events: [],
      }).success,
    ).toBe(false)

    expect(
      parseSavedSyncRequest({
        generation: 1,
        installation: 'example-installation',
        kind: 'like',
        events: [
          {
            sequence: 1,
            baseRevision: 0,
            operation: 'add',
            tweetId: '501',
            observedAt: '2026-12-19T10:00:00Z',
            savedAt: '2026-12-19T10:00:00Z',
            position: null,
            rawPayload: { fullText: 'forbidden' },
          },
        ],
      }).success,
    ).toBe(false)

    expect(
      parseSavedSyncRequest({
        generation: 1,
        installation: 'example-installation',
        kind: 'like',
        events: [
          {
            sequence: 1,
            baseRevision: 0,
            operation: 'reconcile',
            tweetId: '501',
            observedAt: '2026-12-19T10:00:00Z',
            savedAt: null,
            position: null,
            token: 'secret',
          },
        ],
      }).success,
    ).toBe(false)

    // Canonical positive UInt64 tweetId and 32-bit integer position bounds.
    for (const badTweetId of ['0', '000123', '18446744073709551616']) {
      expect(
        parseSavedSyncRequest({
          generation: 1,
          installation: 'example-installation',
          kind: 'like',
          events: [
            {
              sequence: 1,
              baseRevision: 0,
              operation: 'observe',
              tweetId: badTweetId,
              observedAt: '2026-12-19T10:00:00Z',
              savedAt: null,
              position: 0,
            },
          ],
        }).success,
      ).toBe(false)
    }

    expect(
      parseSavedSyncRequest({
        generation: 1,
        installation: 'example-installation',
        kind: 'like',
        events: [
          {
            sequence: 1,
            baseRevision: 0,
            operation: 'observe',
            tweetId: '501',
            observedAt: '2026-12-19T10:00:00Z',
            savedAt: null,
            position: 2_147_483_647,
          },
        ],
      }).success,
    ).toBe(true)

    expect(
      parseSavedSyncRequest({
        generation: 1,
        installation: 'example-installation',
        kind: 'like',
        events: [
          {
            sequence: 1,
            baseRevision: 0,
            operation: 'observe',
            tweetId: '501',
            observedAt: '2026-12-19T10:00:00Z',
            savedAt: null,
            position: 2_147_483_648,
          },
        ],
      }).success,
    ).toBe(false)

    const tooMany = Array.from(
      { length: SAVED_MAX_SYNC_BATCH_EVENTS + 1 },
      (_, i) => ({
        sequence: i + 1,
        baseRevision: 0,
        operation: 'observe' as const,
        tweetId: String(500 + i),
        observedAt: '2026-12-19T10:00:00Z',
        savedAt: null,
        position: i,
      }),
    )
    expect(
      parseSavedSyncRequest({
        generation: 1,
        installation: 'example-installation',
        kind: 'like',
        events: tooMany,
      }).success,
    ).toBe(false)
  })

  it('strictly validates connections and delete requests', () => {
    expect(
      parseSavedConnectionsRequest({
        kind: 'bookmark',
        action: 'connect',
        installation: 'ext-install-1234',
      }).success,
    ).toBe(true)
    expect(
      parseSavedConnectionsRequest({
        kind: 'bookmark',
        action: 'connect',
        ownerId: '111',
      }).success,
    ).toBe(false)
    expect(parseSavedDeleteRequest({ target: 'like' }).success).toBe(true)
    expect(parseSavedDeleteRequest({ target: 'all' }).success).toBe(true)
    expect(
      parseSavedDeleteRequest({ target: 'all', ownerId: '111' }).success,
    ).toBe(false)
  })
})
