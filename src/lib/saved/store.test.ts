/**
 * @jest-environment node
 */
jest.mock('@/utils/supabase', () => ({
  createServerServiceRoleClient: jest.fn(),
}))

import { createServerServiceRoleClient } from '@/utils/supabase'
import {
  applySavedSyncBatchInStore,
  deleteSavedDataInStore,
  getSavedStatusFromStore,
  manageSavedConnectionInStore,
} from './store'

describe('saved store RPC adapter', () => {
  const rpcMock = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    ;(createServerServiceRoleClient as jest.Mock).mockReturnValue({
      rpc: rpcMock,
    })
  })

  it('always passes { noStore: true, readSource: "app" } to service role client', async () => {
    rpcMock.mockResolvedValue({
      data: {
        authorized: true,
        installationStatus: null,
        sources: { like: { authorized: true }, bookmark: { authorized: true } },
      },
      error: null,
    })

    await getSavedStatusFromStore('111', null)
    expect(createServerServiceRoleClient).toHaveBeenCalledWith({
      noStore: true,
      readSource: 'app',
    })
    expect(rpcMock).toHaveBeenCalledWith('saved_get_status', {
      p_owner_account_id: '111',
      p_installation_id: null,
      p_binding_sha256: null,
    })

    await getSavedStatusFromStore('111', 'install-1234', 'c'.repeat(64))
    expect(rpcMock).toHaveBeenCalledWith('saved_get_status', {
      p_owner_account_id: '111',
      p_installation_id: 'install-1234',
      p_binding_sha256: 'c'.repeat(64),
    })
  })

  it('calls saved_manage_connection with exact parameter names', async () => {
    rpcMock.mockResolvedValue({
      data: {
        ok: true,
        action: 'connect',
        kind: 'bookmark',
        enabled: true,
        paused: false,
        generation: 2,
        writeRevision: 0,
        removalRevision: 0,
        backfillStatus: 'idle',
        installation: {
          id: 'install-1234',
          status: 'active',
          authorized: true,
          generation: 2,
          lastAcceptedSequence: 0,
        },
        revokedDeviceCount: 0,
        updatedAt: '2026-12-19T12:00:00.000Z',
      },
      error: null,
    })

    await manageSavedConnectionInStore({
      ownerUserId: '00000000-0000-4000-8000-000000000111',
      ownerAccountId: '111',
      kind: 'bookmark',
      action: 'connect',
      installationId: 'install-1234',
      bindingSha256: 'a'.repeat(64),
    })

    expect(rpcMock).toHaveBeenCalledWith('saved_manage_connection', {
      p_owner_user_id: '00000000-0000-4000-8000-000000000111',
      p_owner_account_id: '111',
      p_kind: 'bookmark',
      p_action: 'connect',
      p_installation_id: 'install-1234',
      p_binding_sha256: 'a'.repeat(64),
    })
  })

  it('maps RPC domain errors without leaking generation', async () => {
    rpcMock.mockResolvedValueOnce({
      data: { ok: false, code: 'sequence_gap', expectedSequence: 42 },
      error: null,
    })
    await expect(
      applySavedSyncBatchInStore({
        ownerAccountId: '111',
        kind: 'like',
        generation: 1,
        installationId: 'install-1234',
        bindingSha256: 'b'.repeat(64),
        events: [
          {
            sequence: 44,
            baseRevision: 0,
            operation: 'add',
            tweetId: '501',
            observedAt: '2026-12-19T12:00:00.000Z',
            savedAt: '2026-12-19T12:00:00.000Z',
            position: null,
          },
        ],
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'sequence_gap',
      expectedSequence: 42,
    })

    rpcMock.mockResolvedValueOnce({
      data: { ok: false, code: 'generation_mismatch' },
      error: null,
    })
    await expect(
      applySavedSyncBatchInStore({
        ownerAccountId: '111',
        kind: 'like',
        generation: 1,
        installationId: 'install-1234',
        bindingSha256: 'b'.repeat(64),
        events: [
          {
            sequence: 1,
            baseRevision: 0,
            operation: 'add',
            tweetId: '501',
            observedAt: '2026-12-19T12:00:00.000Z',
            savedAt: '2026-12-19T12:00:00.000Z',
            position: null,
          },
        ],
      }),
    ).rejects.toMatchObject({ status: 409, code: 'generation_mismatch' })

    rpcMock.mockResolvedValueOnce({
      data: { ok: false, code: 'rate_limited', retryAfterSeconds: 17 },
      error: null,
    })
    await expect(
      applySavedSyncBatchInStore({
        ownerAccountId: '111',
        kind: 'like',
        generation: 1,
        installationId: 'install-1234',
        bindingSha256: 'b'.repeat(64),
        backfillStatus: 'complete',
        events: [
          {
            sequence: 2,
            baseRevision: 0,
            operation: 'observe',
            tweetId: '502',
            observedAt: '2026-12-19T12:00:00.000Z',
            savedAt: null,
            position: 0,
          },
        ],
      }),
    ).rejects.toMatchObject({
      status: 429,
      code: 'rate_limited',
      retryAfterSeconds: 17,
    })
    expect(rpcMock).toHaveBeenLastCalledWith(
      'saved_apply_sync_batch',
      expect.objectContaining({ p_backfill_status: 'complete' }),
    )
  })

  it('calls saved_delete_data with target scope', async () => {
    rpcMock.mockResolvedValue({
      data: {
        ok: true,
        scope: 'all',
        kinds: [
          {
            kind: 'like',
            generation: 2,
            writeRevision: 0,
            removalRevision: 0,
            deletedItems: 3,
            revokedDevices: 1,
            outboxId: 10,
          },
        ],
      },
      error: null,
    })

    const result = await deleteSavedDataInStore({
      ownerUserId: '00000000-0000-4000-8000-000000000111',
      ownerAccountId: '111',
      target: 'all',
    })
    expect(result.scope).toBe('all')
    expect(rpcMock).toHaveBeenCalledWith('saved_delete_data', {
      p_owner_user_id: '00000000-0000-4000-8000-000000000111',
      p_owner_account_id: '111',
      p_scope: 'all',
    })

    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'owner_mismatch' },
    })
    await expect(
      deleteSavedDataInStore({
        ownerUserId: '00000000-0000-4000-8000-000000000111',
        ownerAccountId: '111',
        target: 'all',
      }),
    ).rejects.toMatchObject({ status: 403 })
  })
})
