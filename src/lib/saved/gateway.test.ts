/**
 * @jest-environment node
 */
import fixture from '../../../docs/examples/saved-collections.json'
import {
  createSavedMemoryOracle,
  evaluateProjectionReadiness,
  fetchSavedProjectionStatus,
  mapClickHouseCardToSavedCard,
  querySavedCollections,
  type SavedCollectionsFixture,
} from './gateway'
import { SavedSemanticNotEnabledError } from './semantic'

const typedFixture = fixture as unknown as SavedCollectionsFixture

describe('saved gateway and memory oracle', () => {
  it('matches the synthetic worked example for owner 111 and isolates owner 222', () => {
    const oracle = createSavedMemoryOracle(typedFixture)

    const all = oracle.query('111', {
      scope: 'all',
      mode: 'browse',
      sort: 'newest',
      limit: 30,
    })
    expect(all.counts).toEqual({ likes: 4, bookmarks: 2, both: 1, distinct: 5 })
    expect(all.coverage).toEqual({ cards: 4, indexed: null, unavailable: 1 })
    expect(all.semanticAvailable).toBe(false)
    expect(all.items.map((i) => i.tweetId)).toEqual(
      fixture.expected.newestCards,
    )
    // Owner 222's 507 is never visible to owner 111.
    expect(all.items.map((i) => i.tweetId)).not.toContain('507')

    const recentlySaved = oracle.query('111', {
      scope: 'all',
      mode: 'browse',
      sort: 'recently_saved',
      limit: 30,
    })
    expect(
      recentlySaved.items
        .filter((i) => i.savedGroup === 'dated')
        .map((i) => i.tweetId),
    ).toEqual(fixture.expected.recentlySavedCards.dated)
    expect(
      recentlySaved.items
        .filter((i) => i.savedGroup === 'undated')
        .map((i) => i.tweetId),
    ).toEqual(fixture.expected.recentlySavedCards.undated)

    const keyword = oracle.query('111', {
      scope: 'all',
      mode: 'keyword',
      query: 'trees',
      sort: 'newest',
      limit: 30,
    })
    expect(keyword.items.map((i) => i.tweetId)).toEqual(
      fixture.expected.keywordTrees,
    )

    const unavailable = oracle.query('111', {
      scope: 'unavailable',
      mode: 'browse',
      sort: 'newest',
      limit: 30,
    })
    expect(unavailable.items.map((i) => i.tweetId)).toEqual(
      fixture.expected.unavailable,
    )
    expect(unavailable.items[0].card).toBeNull()

    expect(oracle.getSemanticCandidateIds('111')).toEqual(
      fixture.expected.semanticCandidates.slice().reverse(),
    )

    // Semantic mode throws 501 instead of falling back.
    expect(() =>
      oracle.query('111', {
        scope: 'all',
        mode: 'semantic',
        query: 'shade',
        sort: 'relevance',
        limit: 30,
      }),
    ).toThrow(SavedSemanticNotEnabledError)
  })

  it('paginates with snapshot-scoped cursors and handles separate mutations', () => {
    const oracle = createSavedMemoryOracle(typedFixture)
    const p1 = oracle.query('111', {
      scope: 'all',
      mode: 'browse',
      sort: 'newest',
      limit: 2,
    })
    expect(p1.items.map((i) => i.tweetId)).toEqual(['508', '506'])
    expect(p1.nextCursor).toBeTruthy()

    const p2 = oracle.query('111', {
      scope: 'all',
      mode: 'browse',
      sort: 'newest',
      limit: 2,
      cursor: p1.nextCursor,
    })
    expect(p2.items.map((i) => i.tweetId)).toEqual(['502', '501'])
    expect(p2.nextCursor).toBeNull()

    // Reusing cursor under a different scope fails closed.
    expect(() =>
      oracle.query('111', {
        scope: 'likes',
        mode: 'browse',
        sort: 'newest',
        limit: 2,
        cursor: p1.nextCursor,
      }),
    ).toThrow()

    // Mutation 1: remove bookmark 502 keeps its like and clears Both.
    const oracleRemove = createSavedMemoryOracle(typedFixture)
    oracleRemove.removeBookmark('111', '502')
    const afterRemove = oracleRemove.query('111', {
      scope: 'both',
      mode: 'browse',
      sort: 'newest',
      limit: 30,
    })
    expect(afterRemove.counts).toEqual({
      likes: 4,
      bookmarks: 1,
      both: 0,
      distinct: 5,
    })
    expect(afterRemove.items).toEqual([])

    // Mutation 2: purging upload 9 alone preserves like 502 from upload 10.
    const oraclePurge = createSavedMemoryOracle(typedFixture)
    oraclePurge.purgeArchiveUpload('9')
    const afterPurge = oraclePurge.query('111', {
      scope: 'likes',
      mode: 'browse',
      sort: 'newest',
      limit: 30,
    })
    expect(afterPurge.items.map((i) => i.tweetId)).toEqual(['508', '502'])
  })

  it('fails closed on generation/removal lag and allows additive lag with syncPending', () => {
    const auth = {
      like: { generation: 2, writeRevision: 5, removalRevision: 3 },
      bookmark: { generation: 1, writeRevision: 2, removalRevision: 0 },
    }
    expect(
      evaluateProjectionReadiness(auth, {
        like: { appliedGeneration: 2, appliedRevision: 3 },
        bookmark: { appliedGeneration: 1, appliedRevision: 2 },
      }),
    ).toEqual({ syncPending: true })

    expect(() =>
      evaluateProjectionReadiness(auth, {
        like: { appliedGeneration: 1, appliedRevision: 5 },
        bookmark: { appliedGeneration: 1, appliedRevision: 2 },
      }),
    ).toThrow(/reset/i)

    expect(() =>
      evaluateProjectionReadiness(auth, {
        like: { appliedGeneration: 2, appliedRevision: 2 },
        bookmark: { appliedGeneration: 1, appliedRevision: 2 },
      }),
    ).toThrow(/removals/i)
  })

  it('preserves urls, replyToUsername, media, quotes, and leaves observedAt unset', async () => {
    const card = mapClickHouseCardToSavedCard({
      tweetId: '502',
      accountId: '900',
      createdAt: '2026-12-12T12:00:00.000Z',
      fullText: 'Which trees provide shade? https://t.co/abc',
      replyToTweetId: '499',
      replyToUsername: 'planner',
      favoriteCount: '3',
      retweetCount: '1',
      username: 'demo',
      accountDisplayName: 'Demo',
      avatarMediaUrl: null,
      media: [
        {
          mediaUrl: 'https://example.invalid/tree.jpg',
          mediaType: 'photo',
          width: 800,
          height: 600,
        },
      ],
      conversationId: '499',
      quoteTweetId: '600',
      quotedTweet: {
        tweetId: '600',
        accountId: '901',
        createdAt: '2026-12-10T12:00:00.000Z',
        fullText: 'A shaded street.',
        replyToTweetId: null,
        replyToUsername: null,
        favoriteCount: '3',
        retweetCount: null,
        username: 'demo_author',
        accountDisplayName: 'Demo Author',
        avatarMediaUrl: null,
        media: [],
      },
      urls: [
        {
          url: 'https://t.co/abc',
          expandedUrl: 'https://example.org/trees',
          displayUrl: 'example.org/trees',
        },
      ],
    })
    expect(card).toBeTruthy()
    expect(card?.observedAt).toBeUndefined()
    expect(card?.replyToUsername).toBe('planner')
    expect(card?.urls?.[0]?.expandedUrl).toBe('https://example.org/trees')
    expect(card?.quotedTweet?.id).toBe('600')

    // querySavedCollections throws 501 on semantic when provider is disabled.
    await expect(
      querySavedCollections(
        '111',
        { scope: 'all', mode: 'semantic', query: 'shade', sort: 'relevance', limit: 10 },
        {
          like: { generation: 1, writeRevision: 0, removalRevision: 0 },
          bookmark: { generation: 1, writeRevision: 0, removalRevision: 0 },
        },
      ),
    ).rejects.toBeInstanceOf(SavedSemanticNotEnabledError)
  })

  it('calls semanticProvider.search() and hydrates hits in order when enabled', async () => {
    const gatewayPostFetcher = jest.fn(async () => ({
      archiveRevision: 'snap-v2',
      like: { appliedGeneration: 1, appliedRevision: 2 },
      bookmark: { appliedGeneration: 1, appliedRevision: 2 },
      counts: { likes: 4, bookmarks: 2, both: 1, distinct: 5 },
      coverage: { cards: 4, indexed: 3, unavailable: 1 },
    }))
    const searchMock = jest.fn(async () => ({
      hits: [
        { tweetId: '502', score: 0.91 },
        { tweetId: '506', score: 0.85 },
      ],
      indexedCount: 3,
      nextCursor: 'sem-cursor-1',
    }))
    const cardsById = new Map(
      typedFixture.gatewayCards.data.tweets.map((c) => [c.tweetId, c]),
    )
    const result = await querySavedCollections(
      '111',
      {
        scope: 'all',
        mode: 'semantic',
        query: 'shade trees',
        sort: 'relevance',
        limit: 10,
      },
      {
        like: { generation: 1, writeRevision: 2, removalRevision: 1 },
        bookmark: { generation: 1, writeRevision: 2, removalRevision: 0 },
      },
      {
        baseUrl: 'http://127.0.0.1:8797',
        token: 'local-token',
        gatewayPostFetcher: gatewayPostFetcher as never,
        cardsFetcher: async (ids) => {
          const out = new Map()
          for (const id of Array.from(ids)) {
            const card = cardsById.get(id)
            if (card) out.set(id, card)
          }
          return out
        },
        semanticProvider: {
          isAvailable: () => true,
          search: searchMock,
        },
      },
    )

    expect(gatewayPostFetcher).toHaveBeenCalledWith(
      ['saved-status'],
      expect.objectContaining({ ownerId: '111' }),
      expect.objectContaining({ baseUrl: 'http://127.0.0.1:8797' }),
    )
    expect(searchMock).toHaveBeenCalledTimes(1)
    expect(result.semanticAvailable).toBe(true)
    expect(result.coverage.indexed).toBe(3)
    expect(result.nextCursor).toBe('sem-cursor-1')
    expect(result.items.map((i) => i.tweetId)).toEqual(['502', '506'])
  })

  it('uses POST JSON bodies (never GET query strings) for saved-collections and surfaces projection status errors', async () => {
    const gatewayPostFetcher = jest.fn(async () => ({
      revision: {
        archive: 'snap-1',
        like: { generation: 1, writeRevision: 1, removalRevision: 0, appliedRevision: 1 },
        bookmark: { generation: 1, writeRevision: 1, removalRevision: 0, appliedRevision: 1 },
      },
      syncPending: false,
      counts: { likes: 1, bookmarks: 0, both: 0, distinct: 1 },
      coverage: { cards: 1, indexed: null, unavailable: 0 },
      items: [{ tweetId: '501', liked: true, bookmarked: false, likedAt: null, bookmarkedAt: null }],
      nextCursor: null,
    }))
    const card501 = typedFixture.gatewayCards.data.tweets.find((c) => c.tweetId === '501')!

    const res = await querySavedCollections(
      '111',
      { scope: 'likes', mode: 'keyword', query: 'private secret phrase', sort: 'newest', limit: 20 },
      {
        like: { generation: 1, writeRevision: 1, removalRevision: 0 },
        bookmark: { generation: 1, writeRevision: 1, removalRevision: 0 },
      },
      {
        baseUrl: 'http://127.0.0.1:8797',
        token: 'local-token',
        gatewayPostFetcher: gatewayPostFetcher as never,
        cardsFetcher: async () => new Map([['501', card501]]),
      },
    )
    expect(gatewayPostFetcher).toHaveBeenCalledWith(
      ['saved-collections'],
      expect.objectContaining({
        ownerId: '111',
        query: 'private secret phrase',
        scope: 'likes',
        mode: 'keyword',
      }),
      expect.anything(),
    )
    expect(res.items.map((i) => i.tweetId)).toEqual(['501'])

    const unconfigured = await fetchSavedProjectionStatus(
      '111',
      {
        like: { generation: 1, writeRevision: 0, removalRevision: 0 },
        bookmark: { generation: 1, writeRevision: 0, removalRevision: 0 },
      },
      { baseUrl: '', token: '' },
    )
    expect(unconfigured).toEqual({ ok: false, reason: 'unconfigured' })

    const errored = await fetchSavedProjectionStatus(
      '111',
      {
        like: { generation: 1, writeRevision: 0, removalRevision: 0 },
        bookmark: { generation: 1, writeRevision: 0, removalRevision: 0 },
      },
      {
        baseUrl: 'http://127.0.0.1:8797',
        token: 'local-token',
        gatewayPostFetcher: jest.fn(async () => {
          throw new Error('boom')
        }) as never,
      },
    )
    expect(errored).toEqual({ ok: false, reason: 'error' })
  })
})
