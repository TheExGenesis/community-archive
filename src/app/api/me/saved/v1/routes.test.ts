/**
 * @jest-environment node
 */
jest.mock('@/lib/saved/auth', () => {
  const actual = jest.requireActual('@/lib/saved/auth')
  return {
    ...actual,
    requireSavedCookieSession: jest.fn(),
    requireSavedExtensionBearer: jest.fn(),
    authenticateSavedStatus: jest.fn(),
  }
})
jest.mock('@/lib/saved/store', () => {
  const actual = jest.requireActual('@/lib/saved/store')
  return {
    ...actual,
    getSavedStatusFromStore: jest.fn(),
    manageSavedConnectionInStore: jest.fn(),
    applySavedSyncBatchInStore: jest.fn(),
    deleteSavedDataInStore: jest.fn(),
  }
})
jest.mock('@/lib/saved/gateway', () => {
  const actual = jest.requireActual('@/lib/saved/gateway')
  return {
    ...actual,
    querySavedCollections: jest.fn(),
    fetchSavedProjectionStatus: jest.fn(),
  }
})

import { NextRequest } from 'next/server'
import {
  SAVED_BINDING_HEADER,
  SAVED_INSTALLATION_HEADER,
} from '@/lib/saved/contract'
import {
  SavedAuthError,
  authenticateSavedStatus,
  requireSavedCookieSession,
  requireSavedExtensionBearer,
} from '@/lib/saved/auth'
import {
  fetchSavedProjectionStatus,
  querySavedCollections,
} from '@/lib/saved/gateway'
import {
  SavedStoreError,
  applySavedSyncBatchInStore,
  deleteSavedDataInStore,
  getSavedStatusFromStore,
  manageSavedConnectionInStore,
} from '@/lib/saved/store'
import { GET as statusGet } from './status/route'
import { POST as queryPost } from './query/route'
import { POST as connectionsPost } from './connections/route'
import { POST as syncPost } from './sync/route'
import { DELETE as dataDelete } from './data/route'

function assertPrivacyHeaders(res: Response) {
  expect(res.headers.get('cache-control')).toBe('private, no-store')
  expect(res.headers.get('referrer-policy')).toBe('no-referrer')
  expect(res.headers.get('vary')).toBe('Authorization, Cookie')
}

describe('/api/me/saved/v1 routes', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('GET /status returns { authorized: false } without leaking generation for revoked installation', async () => {
    ;(authenticateSavedStatus as jest.Mock).mockResolvedValue({
      authType: 'bearer',
      userId: 'u-1',
      ownerAccountId: '111',
      installationId: 'revoked-install-1',
      bindingSha256: 'a'.repeat(64),
    })
    ;(getSavedStatusFromStore as jest.Mock).mockResolvedValue({
      authorized: false,
      installationStatus: 'revoked',
      sources: {
        like: { authorized: false, status: 'revoked' },
        bookmark: { authorized: false, status: 'revoked' },
      },
    })

    const req = new NextRequest('https://example.org/api/me/saved/v1/status', {
      headers: { authorization: 'Bearer ext-jwt' },
    })
    const res = await statusGet(req)
    assertPrivacyHeaders(res)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ version: 1, authorized: false })
    expect(body.sources).toBeUndefined()
    expect(body.generation).toBeUndefined()
  })

  it('GET /status never leaks generation to bearer caller without installation ID or binding', async () => {
    ;(authenticateSavedStatus as jest.Mock).mockResolvedValue({
      authType: 'bearer',
      userId: 'u-1',
      ownerAccountId: '111',
      installationId: null,
      bindingSha256: null,
    })

    const req = new NextRequest('https://example.org/api/me/saved/v1/status', {
      headers: { authorization: 'Bearer ext-jwt' },
    })
    const res = await statusGet(req)
    assertPrivacyHeaders(res)
    expect(await res.json()).toEqual({ version: 1, authorized: false })
    expect(getSavedStatusFromStore).not.toHaveBeenCalled()

    // Missing binding header must also return unauthorized without hitting store.
    ;(authenticateSavedStatus as jest.Mock).mockResolvedValue({
      authType: 'bearer',
      userId: 'u-1',
      ownerAccountId: '111',
      installationId: 'install-12345',
      bindingSha256: null,
    })
    const noBindingRes = await statusGet(req)
    assertPrivacyHeaders(noBindingRes)
    expect(await noBindingRes.json()).toEqual({ version: 1, authorized: false })
    expect(getSavedStatusFromStore).not.toHaveBeenCalled()
  })

  it('POST /query returns explicit non-cacheable 501 for semantic mode', async () => {
    ;(requireSavedCookieSession as jest.Mock).mockResolvedValue({
      authType: 'session',
      userId: 'u-1',
      ownerAccountId: '111',
    })

    const req = new NextRequest('https://example.org/api/me/saved/v1/query', {
      method: 'POST',
      headers: {
        origin: 'https://example.org',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        scope: 'all',
        mode: 'semantic',
        query: 'how cities adapt to heat',
        sort: 'relevance',
        limit: 30,
      }),
    })
    const res = await queryPost(req)
    assertPrivacyHeaders(res)
    expect(res.status).toBe(501)
    expect(await res.json()).toMatchObject({
      code: 'semantic_not_enabled',
      semanticAvailable: false,
    })
    expect(querySavedCollections).not.toHaveBeenCalled()
  })

  it('POST /query rejects bearer tokens with 403', async () => {
    ;(requireSavedCookieSession as jest.Mock).mockRejectedValue(
      new SavedAuthError(
        403,
        'bearer_not_allowed',
        'Bearer tokens are not accepted on this endpoint.',
      ),
    )

    const req = new NextRequest('https://example.org/api/me/saved/v1/query', {
      method: 'POST',
      headers: {
        origin: 'https://example.org',
        authorization: 'Bearer abc',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ scope: 'all', mode: 'browse' }),
    })
    const res = await queryPost(req)
    assertPrivacyHeaders(res)
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('bearer_not_allowed')
  })

  it('POST /connections issues a one-time credential when connecting an installation', async () => {
    ;(requireSavedCookieSession as jest.Mock).mockResolvedValue({
      authType: 'session',
      userId: 'u-1',
      ownerAccountId: '111',
    })
    ;(manageSavedConnectionInStore as jest.Mock).mockResolvedValue({
      ok: true,
      action: 'connect',
      kind: 'bookmark',
      enabled: true,
      paused: false,
      generation: 1,
      writeRevision: 0,
      removalRevision: 0,
      backfillStatus: 'idle',
      installation: {
        id: 'install-12345',
        status: 'active',
        authorized: true,
        generation: 1,
        lastAcceptedSequence: 0,
      },
      revokedDeviceCount: 0,
      updatedAt: '2026-12-19T12:00:00.000Z',
    })

    const req = new NextRequest(
      'https://example.org/api/me/saved/v1/connections',
      {
        method: 'POST',
        headers: {
          origin: 'https://example.org',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          kind: 'bookmark',
          action: 'connect',
          installation: 'install-12345',
        }),
      },
    )
    const res = await connectionsPost(req)
    assertPrivacyHeaders(res)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.installation.credential).toMatch(/^csi_/)
    expect(manageSavedConnectionInStore).toHaveBeenCalledWith(
      expect.objectContaining({
        bindingSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
    )
  })

  it('POST /sync requires bearer auth and returns expectedSequence on sequence_gap', async () => {
    const noBearerReq = new NextRequest(
      'https://example.org/api/me/saved/v1/sync',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      },
    )
    const unauthRes = await syncPost(noBearerReq)
    assertPrivacyHeaders(unauthRes)
    expect(unauthRes.status).toBe(401)

    ;(requireSavedExtensionBearer as jest.Mock).mockResolvedValue({
      authType: 'bearer',
      userId: 'u-1',
      ownerAccountId: '111',
      installationId: 'install-12345',
      bindingSha256: 'a'.repeat(64),
    })
    ;(applySavedSyncBatchInStore as jest.Mock).mockRejectedValue(
      new SavedStoreError(409, 'sequence_gap', 'Gap', 42),
    )

    const gapReq = new NextRequest('https://example.org/api/me/saved/v1/sync', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ext-jwt',
        [SAVED_INSTALLATION_HEADER]: 'install-12345',
        [SAVED_BINDING_HEADER]: 'csi_abcdefghijklmnop',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        generation: 1,
        installation: 'install-12345',
        kind: 'bookmark',
        events: [
          {
            sequence: 44,
            baseRevision: 0,
            operation: 'observe',
            tweetId: '502',
            observedAt: '2026-12-19T10:00:00Z',
            savedAt: null,
            position: 18,
          },
        ],
      }),
    })
    const gapRes = await syncPost(gapReq)
    assertPrivacyHeaders(gapRes)
    expect(gapRes.status).toBe(409)
    expect(await gapRes.json()).toMatchObject({
      code: 'sequence_gap',
      expectedSequence: 42,
    })

    // Rate limited returns HTTP 429 + Retry-After header.
    ;(applySavedSyncBatchInStore as jest.Mock).mockRejectedValueOnce(
      new SavedStoreError(429, 'rate_limited', 'Slow down', undefined, 25),
    )
    const rlReq = new NextRequest('https://example.org/api/me/saved/v1/sync', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ext-jwt',
        [SAVED_INSTALLATION_HEADER]: 'install-12345',
        [SAVED_BINDING_HEADER]: 'csi_abcdefghijklmnop',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        generation: 1,
        installation: 'install-12345',
        kind: 'bookmark',
        backfillStatus: 'complete',
        events: [
          {
            sequence: 45,
            baseRevision: 0,
            operation: 'observe',
            tweetId: '502',
            observedAt: '2026-12-19T10:00:00Z',
            savedAt: null,
            position: 18,
          },
        ],
      }),
    })
    const rlRes = await syncPost(rlReq)
    assertPrivacyHeaders(rlRes)
    expect(rlRes.status).toBe(429)
    expect(rlRes.headers.get('retry-after')).toBe('25')
    expect(await rlRes.json()).toMatchObject({
      code: 'rate_limited',
      retryAfterSeconds: 25,
    })
  })

  it('DELETE /data bumps generation and preserves public archive flag', async () => {
    ;(requireSavedCookieSession as jest.Mock).mockResolvedValue({
      authType: 'session',
      userId: 'u-1',
      ownerAccountId: '111',
    })
    ;(deleteSavedDataInStore as jest.Mock).mockResolvedValue({
      ok: true,
      scope: 'bookmark',
      kinds: [
        {
          kind: 'bookmark',
          generation: 2,
          writeRevision: 0,
          removalRevision: 0,
          deletedItems: 10,
          revokedDevices: 1,
          outboxId: 1,
        },
      ],
    })

    const req = new NextRequest('https://example.org/api/me/saved/v1/data', {
      method: 'DELETE',
      headers: {
        origin: 'https://example.org',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ target: 'bookmark' }),
    })
    const res = await dataDelete(req)
    assertPrivacyHeaders(res)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      version: 1,
      target: 'bookmark',
      generation: { bookmark: 2 },
      installationsRevoked: 1,
      purgeStatus: 'pending',
      publicArchiveUnchanged: true,
    })
  })

  it('GET /status reports session counts and syncPending cleanly', async () => {
    ;(authenticateSavedStatus as jest.Mock).mockResolvedValue({
      authType: 'session',
      userId: 'u-1',
      ownerAccountId: '111',
    })
    ;(getSavedStatusFromStore as jest.Mock).mockResolvedValue({
      authorized: true,
      installationStatus: null,
      sources: {
        like: {
          authorized: true,
          status: null,
          enabled: true,
          paused: false,
          generation: 1,
          writeRevision: 3,
          removalRevision: 1,
          lastSyncedAt: null,
          lastObservedAt: null,
          backfillStatus: 'in_progress',
          updatedAt: null,
          activeDeviceCount: 1,
          lastAcceptedSequence: 12,
        },
        bookmark: {
          authorized: true,
          status: null,
          enabled: false,
          paused: false,
          generation: 1,
          writeRevision: 0,
          removalRevision: 0,
          lastSyncedAt: null,
          lastObservedAt: null,
          backfillStatus: 'idle',
          updatedAt: null,
          activeDeviceCount: 0,
          lastAcceptedSequence: 0,
        },
      },
    })
    ;(fetchSavedProjectionStatus as jest.Mock).mockResolvedValue({
      ok: true,
      status: {
        archiveRevision: 'snap-1',
        like: { appliedGeneration: 1, appliedRevision: 2 },
        bookmark: { appliedGeneration: 1, appliedRevision: 0 },
        counts: { likes: 4, bookmarks: 2, both: 1, distinct: 5 },
        coverage: { cards: 4, indexed: null, unavailable: 1 },
      },
    })

    const req = new NextRequest('https://example.org/api/me/saved/v1/status')
    const res = await statusGet(req)
    assertPrivacyHeaders(res)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.authorized).toBe(true)
    expect(body.syncPending).toBe(true)
    expect(body.projectionStatus).toBe('ready')
    expect(body.projectionError).toBe(false)
    expect(body.counts).toEqual({ likes: 4, bookmarks: 2, both: 1, distinct: 5 })

    // Gateway outage surfaces explicit projectionError instead of faking sync lag.
    ;(fetchSavedProjectionStatus as jest.Mock).mockResolvedValueOnce({
      ok: false,
      reason: 'error',
    })
    const errRes = await statusGet(req)
    expect(errRes.status).toBe(200)
    const errBody = await errRes.json()
    expect(errBody.projectionStatus).toBe('unavailable')
    expect(errBody.projectionError).toBe(true)
    expect(errBody.syncPending).toBe(false)
    expect(errBody.sources.like.appliedGeneration).toBeNull()
    expect(errBody.sources.like.appliedRevision).toBeNull()
  })
})
