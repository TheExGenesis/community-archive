import 'server-only'

import { createServerServiceRoleClient } from '@/utils/supabase'
import type {
  SavedBackfillStatus,
  SavedBackfillUpdateStatus,
  SavedConnectionAction,
  SavedDeleteTarget,
  SavedErrorCode,
  SavedEventOutcome,
  SavedKind,
  SavedPurgeStatus,
  SavedSyncEvent,
} from './contract'

/**
 * Authoritative PostgreSQL store adapter for Saved.
 * Every call uses `createServerServiceRoleClient({ noStore: true, readSource: 'app' })`
 * so staging (`DATA_READ_SOURCE=production`) never routes private Saved state
 * through the production read bridge, and only invokes service_role-only
 * `public.saved_*` RPCs backed by `private.saved_*` tables.
 */

export interface SavedRpcResponse {
  data: unknown
  error: { message?: string; code?: string } | null
}

export interface SavedRpcClient {
  rpc(fn: string, params: Record<string, unknown>): Promise<SavedRpcResponse>
}

export interface SavedStoreDeps {
  createClient?: () => SavedRpcClient
}

export class SavedStoreError extends Error {
  constructor(
    readonly status: 400 | 403 | 409 | 429 | 503,
    readonly code: SavedErrorCode,
    message: string,
    readonly expectedSequence?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message)
  }
}

function defaultRpcClient(): SavedRpcClient {
  return createServerServiceRoleClient({
    noStore: true,
    readSource: 'app',
  }) as unknown as SavedRpcClient
}

function getClient(deps: SavedStoreDeps): SavedRpcClient {
  return deps.createClient ? deps.createClient() : defaultRpcClient()
}

export interface StoreSourceStatusAuthorized {
  authorized: true
  status: 'active' | null
  enabled: boolean
  paused: boolean
  generation: number
  writeRevision: number
  removalRevision: number
  lastSyncedAt: string | null
  lastObservedAt: string | null
  backfillStatus: SavedBackfillStatus
  purgeStatus?: SavedPurgeStatus
  updatedAt: string | null
  activeDeviceCount: number
  lastAcceptedSequence: number | null
}

export interface StoreSourceStatusUnauthorized {
  authorized: false
  status: 'revoked' | 'unregistered'
  enabled: null
  paused: null
  generation: null
  writeRevision: null
  removalRevision: null
  lastAcceptedSequence: null
  lastSyncedAt: string | null
  lastObservedAt: string | null
  backfillStatus: null
  updatedAt: string | null
  activeDeviceCount: null
}

export type StoreSourceStatus =
  | StoreSourceStatusAuthorized
  | StoreSourceStatusUnauthorized

export interface StoreGetStatusResult {
  authorized: boolean
  installationStatus: 'active' | 'revoked' | 'unregistered' | null
  sources: {
    like: StoreSourceStatus
    bookmark: StoreSourceStatus
  }
}

export interface StoreManageConnectionResult {
  ok: true
  action: SavedConnectionAction | 'resume'
  kind: SavedKind
  enabled: boolean
  paused: boolean
  generation: number
  writeRevision: number
  removalRevision: number
  backfillStatus: SavedBackfillStatus
  installation: {
    id: string
    status: 'active' | 'revoked'
    authorized: boolean
    generation: number
    lastAcceptedSequence: number
  } | null
  revokedDeviceCount: number
  activeDeviceCount?: number
  updatedAt: string | null
}

export interface StoreApplySyncOutcome {
  sequence: number
  tweetId: string
  status: SavedEventOutcome
  reason: string | null
  itemRevision: number | null
}

export interface StoreApplySyncResult {
  ok: true
  idempotent: boolean
  generation: number
  kind: SavedKind
  nextSequence: number
  writeRevision: number
  removalRevision: number
  appliedCount: number
  staleCount: number
  rejectedCount: number
  outcomes: StoreApplySyncOutcome[]
}

export interface StoreDeleteDataKindResult {
  kind: SavedKind
  generation: number
  writeRevision: number
  removalRevision: number
  deletedItems: number
  revokedDevices: number
  outboxId: string | number | null
}

export interface StoreDeleteDataResult {
  ok: true
  scope: SavedDeleteTarget
  kinds: StoreDeleteDataKindResult[]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function throwRpcFailure(message: string): never {
  throw new SavedStoreError(503, 'store_unavailable', message)
}

function mapRpcDomainError(payload: Record<string, unknown>): never {
  const code = typeof payload.code === 'string' ? payload.code : ''
  const expectedSequence =
    typeof payload.expectedSequence === 'number' &&
    Number.isSafeInteger(payload.expectedSequence)
      ? payload.expectedSequence
      : undefined

  switch (code) {
    case 'installation_revoked':
    case 'binding_mismatch':
      throw new SavedStoreError(
        403,
        'installation_revoked',
        'This installation is not authorized to sync.',
      )
    case 'consent_denied':
      throw new SavedStoreError(
        403,
        'installation_revoked',
        'Sync consent is not active for this collection.',
      )
    case 'generation_mismatch':
      // Never leak the current server generation to stale/revoked callers.
      throw new SavedStoreError(
        409,
        'generation_mismatch',
        'Sync generation is out of date. Reconnect from Saved on the website.',
      )
    case 'sequence_gap':
      throw new SavedStoreError(
        409,
        'sequence_gap',
        'Sync sequence gap detected. Resume from expectedSequence.',
        expectedSequence,
      )
    case 'rate_limited': {
      const retryAfterSeconds =
        typeof payload.retryAfterSeconds === 'number' &&
        Number.isFinite(payload.retryAfterSeconds) &&
        payload.retryAfterSeconds > 0
          ? Math.ceil(payload.retryAfterSeconds)
          : 60
      throw new SavedStoreError(
        429,
        'rate_limited',
        'Too many sync batches. Please retry shortly.',
        undefined,
        retryAfterSeconds,
      )
    }
    case 'source_disabled':
    case 'source_paused':
    case 'source_not_connected':
      throw new SavedStoreError(
        409,
        'installation_revoked',
        'This collection is paused or disconnected.',
      )
    case 'invalid_batch':
    case 'invalid_installation':
      throw new SavedStoreError(
        400,
        'invalid_request',
        'Invalid sync request payload.',
      )
    case 'owner_mismatch':
      throw new SavedStoreError(
        403,
        'installation_revoked',
        'Account ownership mismatch.',
      )
    default:
      throw new SavedStoreError(
        503,
        'store_unavailable',
        'Saved storage is temporarily unavailable.',
      )
  }
}

export async function getSavedStatusFromStore(
  ownerAccountId: string,
  installationId: string | null = null,
  bindingSha256: string | null = null,
  deps: SavedStoreDeps = {},
): Promise<StoreGetStatusResult> {
  const { data, error } = await getClient(deps).rpc('saved_get_status', {
    p_owner_account_id: ownerAccountId,
    p_installation_id: installationId,
    p_binding_sha256: bindingSha256,
  })
  if (error) {
    throwRpcFailure('Saved status is temporarily unavailable.')
  }
  const record = asRecord(data)
  if (!record || typeof record.authorized !== 'boolean') {
    throwRpcFailure('Saved status returned an invalid response.')
  }
  return record as unknown as StoreGetStatusResult
}

export async function manageSavedConnectionInStore(
  params: {
    ownerUserId: string
    ownerAccountId: string
    kind: SavedKind
    action: SavedConnectionAction
    installationId?: string | null
    bindingSha256?: string | null
  },
  deps: SavedStoreDeps = {},
): Promise<StoreManageConnectionResult> {
  const { data, error } = await getClient(deps).rpc('saved_manage_connection', {
    p_owner_user_id: params.ownerUserId,
    p_owner_account_id: params.ownerAccountId,
    p_kind: params.kind,
    p_action: params.action,
    p_installation_id: params.installationId ?? null,
    p_binding_sha256: params.bindingSha256 ?? null,
  })
  if (error) {
    throwRpcFailure('Unable to update Saved connection.')
  }
  const record = asRecord(data)
  if (!record) {
    throwRpcFailure('Saved connection returned an invalid response.')
  }
  if (record.ok === false) {
    mapRpcDomainError(record)
  }
  if (record.ok !== true) {
    throwRpcFailure('Saved connection returned an invalid response.')
  }
  return record as unknown as StoreManageConnectionResult
}

export async function applySavedSyncBatchInStore(
  params: {
    ownerAccountId: string
    kind: SavedKind
    generation: number
    installationId: string
    bindingSha256: string
    events: SavedSyncEvent[]
    backfillStatus?: SavedBackfillUpdateStatus
  },
  deps: SavedStoreDeps = {},
): Promise<StoreApplySyncResult> {
  // Pass only allowlisted event fields to the RPC.
  const sanitizedEvents = params.events.map((event) => ({
    sequence: event.sequence,
    baseRevision: event.baseRevision,
    operation: event.operation,
    tweetId: event.tweetId,
    observedAt: event.observedAt,
    savedAt: event.savedAt,
    position: event.position,
  }))

  const { data, error } = await getClient(deps).rpc('saved_apply_sync_batch', {
    p_owner_account_id: params.ownerAccountId,
    p_kind: params.kind,
    p_generation: params.generation,
    p_installation_id: params.installationId,
    p_binding_sha256: params.bindingSha256,
    p_events: sanitizedEvents,
    p_backfill_status: params.backfillStatus ?? null,
  })
  if (error) {
    throwRpcFailure('Unable to apply Saved sync batch.')
  }
  const record = asRecord(data)
  if (!record) {
    throwRpcFailure('Saved sync returned an invalid response.')
  }
  if (record.ok === false) {
    mapRpcDomainError(record)
  }
  if (record.ok !== true) {
    throwRpcFailure('Saved sync returned an invalid response.')
  }
  return record as unknown as StoreApplySyncResult
}

export async function deleteSavedDataInStore(
  params: {
    ownerUserId: string
    ownerAccountId: string
    target: SavedDeleteTarget
  },
  deps: SavedStoreDeps = {},
): Promise<StoreDeleteDataResult> {
  const { data, error } = await getClient(deps).rpc('saved_delete_data', {
    p_owner_user_id: params.ownerUserId,
    p_owner_account_id: params.ownerAccountId,
    p_scope: params.target,
  })
  if (error) {
    if (error.code === '42501' || error.message?.includes('owner_mismatch')) {
      throw new SavedStoreError(
        403,
        'installation_revoked',
        'Account ownership mismatch.',
      )
    }
    throwRpcFailure('Unable to delete Saved data.')
  }
  const record = asRecord(data)
  if (!record || record.ok !== true || !Array.isArray(record.kinds)) {
    if (record?.ok === false) {
      mapRpcDomainError(record)
    }
    throwRpcFailure('Saved delete returned an invalid response.')
  }
  return record as unknown as StoreDeleteDataResult
}
