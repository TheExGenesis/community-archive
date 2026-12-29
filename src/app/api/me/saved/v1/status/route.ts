import { NextRequest, NextResponse } from 'next/server'
import {
  SAVED_RESPONSE_HEADERS,
  SavedAuthError,
  authenticateSavedStatus,
} from '@/lib/saved/auth'
import {
  SAVED_CONTRACT_VERSION,
  type SavedErrorResponse,
  type SavedKind,
  type SavedProjectionHealth,
  type SavedPurgeStatus,
  type SavedSourceStatus,
  type SavedStatusAuthorizedResponse,
  type SavedStatusUnauthorizedResponse,
} from '@/lib/saved/contract'
import {
  fetchSavedProjectionStatus,
  type SavedProjectionStatus,
} from '@/lib/saved/gateway'
import { getSavedSemanticSearchProvider } from '@/lib/saved/semantic'
import {
  SavedStoreError,
  getSavedStatusFromStore,
  type StoreSourceStatus,
} from '@/lib/saved/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const preferredRegion = 'arn1'

function jsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: SAVED_RESPONSE_HEADERS })
}

function unauthorizedStatus(): SavedStatusUnauthorizedResponse {
  return { version: SAVED_CONTRACT_VERSION, authorized: false }
}

function errorResponse(error: unknown) {
  if (error instanceof SavedAuthError || error instanceof SavedStoreError) {
    const body: SavedErrorResponse = {
      error: error.message,
      code: error.code,
    }
    return jsonResponse(body, error.status)
  }
  const body: SavedErrorResponse = {
    error: 'Saved status is temporarily unavailable.',
    code: 'store_unavailable',
    retryable: true,
  }
  return jsonResponse(body, 503)
}

function normalizePurgeStatus(value: unknown): SavedPurgeStatus {
  if (value === 'pending') return 'pending'
  if (value === 'complete' || value === 'completed') return 'complete'
  return 'none'
}

function mapSourceStatus(
  kind: SavedKind,
  source: StoreSourceStatus,
  projection: SavedProjectionStatus | null,
  projectionHealth: SavedProjectionHealth,
): SavedSourceStatus {
  if (!source.authorized) {
    // Do not leak generation, activeDeviceCount, purgeStatus, or checkpoints
    // for revoked/unregistered kinds.
    return {
      kind,
      enabled: false,
      paused: false,
      generation: 0,
      writeRevision: 0,
      removalRevision: 0,
      appliedGeneration: null,
      appliedRevision: null,
      activeDeviceCount: 0,
      lastAcceptedSequence: 0,
      lastSyncAt: null,
      lastObservedAt: null,
      backfillStatus: 'idle',
      purgeStatus: 'none',
    }
  }
  const proj = projectionHealth === 'ready' ? projection?.[kind] : null
  return {
    kind,
    enabled: source.enabled,
    paused: source.paused,
    generation: source.generation,
    writeRevision: source.writeRevision,
    removalRevision: source.removalRevision,
    appliedGeneration: proj ? proj.appliedGeneration : null,
    appliedRevision: proj ? proj.appliedRevision : null,
    activeDeviceCount: source.activeDeviceCount ?? 0,
    lastAcceptedSequence: source.lastAcceptedSequence ?? 0,
    lastSyncAt: source.lastSyncedAt ?? null,
    lastObservedAt: source.lastObservedAt ?? null,
    backfillStatus: source.backfillStatus ?? 'idle',
    purgeStatus: normalizePurgeStatus(source.purgeStatus),
  }
}

export async function GET(request: NextRequest) {
  try {
    const principal = await authenticateSavedStatus(request)

    // Bearer callers MUST present BOTH a registered installation ID and a
    // matching binding credential; otherwise return unauthorized with zero
    // leaked generation/checkpoint metadata.
    if (
      principal.authType === 'bearer' &&
      (!principal.installationId || !principal.bindingSha256)
    ) {
      return jsonResponse(unauthorizedStatus(), 200)
    }

    const storeStatus = await getSavedStatusFromStore(
      principal.ownerAccountId,
      principal.authType === 'bearer' ? principal.installationId : null,
      principal.authType === 'bearer' ? principal.bindingSha256 : null,
    )

    if (principal.authType === 'bearer') {
      const activeKinds: SavedKind[] = []
      if (storeStatus.sources.like.authorized) activeKinds.push('like')
      if (storeStatus.sources.bookmark.authorized) activeKinds.push('bookmark')
      if (!storeStatus.authorized || activeKinds.length === 0) {
        return jsonResponse(unauthorizedStatus(), 200)
      }

      const likeSource = mapSourceStatus(
        'like',
        storeStatus.sources.like,
        null,
        'unconfigured',
      )
      const bookmarkSource = mapSourceStatus(
        'bookmark',
        storeStatus.sources.bookmark,
        null,
        'unconfigured',
      )
      const activeSource = storeStatus.sources.like.authorized
        ? storeStatus.sources.like
        : storeStatus.sources.bookmark.authorized
          ? storeStatus.sources.bookmark
          : null

      const body: SavedStatusAuthorizedResponse = {
        version: SAVED_CONTRACT_VERSION,
        authorized: true,
        authType: 'bearer',
        semanticAvailable: getSavedSemanticSearchProvider().isAvailable(),
        syncPending: false,
        projectionStatus: 'unconfigured',
        projectionError: false,
        archiveRevision: null,
        sources: {
          like: likeSource,
          bookmark: bookmarkSource,
        },
        installation: {
          id: principal.installationId!,
          status: 'active',
          generation: activeSource?.generation ?? 0,
          kinds: activeKinds,
          lastAcceptedSequence: activeSource?.lastAcceptedSequence ?? 0,
        },
        counts: null,
        coverage: null,
      }
      return jsonResponse(body, 200)
    }

    const likeAuth = storeStatus.sources.like.authorized
      ? {
          generation: storeStatus.sources.like.generation,
          writeRevision: storeStatus.sources.like.writeRevision,
          removalRevision: storeStatus.sources.like.removalRevision,
        }
      : { generation: 1, writeRevision: 0, removalRevision: 0 }
    const bookmarkAuth = storeStatus.sources.bookmark.authorized
      ? {
          generation: storeStatus.sources.bookmark.generation,
          writeRevision: storeStatus.sources.bookmark.writeRevision,
          removalRevision: storeStatus.sources.bookmark.removalRevision,
        }
      : { generation: 1, writeRevision: 0, removalRevision: 0 }

    const projectionResult = await fetchSavedProjectionStatus(
      principal.ownerAccountId,
      { like: likeAuth, bookmark: bookmarkAuth },
    )

    const projectionHealth: SavedProjectionHealth = projectionResult.ok
      ? 'ready'
      : projectionResult.reason === 'unconfigured'
        ? 'unconfigured'
        : 'unavailable'
    const projection = projectionResult.ok ? projectionResult.status : null

    const likeSource = mapSourceStatus(
      'like',
      storeStatus.sources.like,
      projection,
      projectionHealth,
    )
    const bookmarkSource = mapSourceStatus(
      'bookmark',
      storeStatus.sources.bookmark,
      projection,
      projectionHealth,
    )

    // Only report syncPending when we actually read a live projection; never
    // disguise a gateway outage as sync lag.
    const syncPending =
      projectionHealth === 'ready' &&
      ((likeSource.appliedGeneration !== null &&
        likeSource.appliedGeneration < likeSource.generation) ||
        (likeSource.appliedRevision !== null &&
          likeSource.appliedRevision < likeSource.writeRevision) ||
        (bookmarkSource.appliedGeneration !== null &&
          bookmarkSource.appliedGeneration < bookmarkSource.generation) ||
        (bookmarkSource.appliedRevision !== null &&
          bookmarkSource.appliedRevision < bookmarkSource.writeRevision))

    const body: SavedStatusAuthorizedResponse = {
      version: SAVED_CONTRACT_VERSION,
      authorized: true,
      authType: 'session',
      semanticAvailable: getSavedSemanticSearchProvider().isAvailable(),
      syncPending,
      projectionStatus: projectionHealth,
      projectionError: projectionHealth === 'unavailable',
      archiveRevision: projection?.archiveRevision ?? null,
      sources: {
        like: likeSource,
        bookmark: bookmarkSource,
      },
      counts: projection?.counts ?? null,
      coverage: projection?.coverage ?? null,
    }
    return jsonResponse(body, 200)
  } catch (error) {
    return errorResponse(error)
  }
}
