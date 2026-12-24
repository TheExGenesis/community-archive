import { NextRequest, NextResponse } from 'next/server'
import {
  SAVED_RESPONSE_HEADERS,
  SavedAuthError,
  generateInstallationCredential,
  requireSavedCookieSession,
} from '@/lib/saved/auth'
import {
  SAVED_CONTRACT_VERSION,
  SAVED_MAX_CONNECTIONS_BODY_BYTES,
  parseSavedConnectionsRequest,
  type SavedConnectionsResponse,
  type SavedErrorResponse,
} from '@/lib/saved/contract'
import {
  SavedStoreError,
  manageSavedConnectionInStore,
} from '@/lib/saved/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const preferredRegion = 'arn1'

function jsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: SAVED_RESPONSE_HEADERS })
}

export async function POST(request: NextRequest) {
  try {
    const principal = await requireSavedCookieSession(request)

    const declared = Number(request.headers.get('content-length') ?? 0)
    if (
      Number.isFinite(declared) &&
      declared > SAVED_MAX_CONNECTIONS_BODY_BYTES
    ) {
      return jsonResponse(
        {
          error: 'Request payload is too large.',
          code: 'payload_too_large',
        } satisfies SavedErrorResponse,
        413,
      )
    }
    const raw = await request.text()
    if (Buffer.byteLength(raw, 'utf8') > SAVED_MAX_CONNECTIONS_BODY_BYTES) {
      return jsonResponse(
        {
          error: 'Request payload is too large.',
          code: 'payload_too_large',
        } satisfies SavedErrorResponse,
        413,
      )
    }
    let body: unknown
    try {
      body = raw ? JSON.parse(raw) : {}
    } catch {
      return jsonResponse(
        {
          error: 'Request body must be valid JSON.',
          code: 'invalid_request',
        } satisfies SavedErrorResponse,
        400,
      )
    }

    const parsed = parseSavedConnectionsRequest(body)
    if (!parsed.success) {
      return jsonResponse(
        {
          error:
            parsed.error.issues[0]?.message ?? 'Invalid connections request.',
          code: 'invalid_request',
        } satisfies SavedErrorResponse,
        400,
      )
    }

    let issuedCredential: string | undefined
    let bindingSha256: string | null = parsed.data.bindingHash ?? null
    if (
      parsed.data.action === 'connect' &&
      parsed.data.installation &&
      !bindingSha256
    ) {
      const generated = generateInstallationCredential()
      issuedCredential = generated.credential
      bindingSha256 = generated.bindingSha256
    }

    const result = await manageSavedConnectionInStore({
      ownerUserId: principal.userId,
      ownerAccountId: principal.ownerAccountId,
      kind: parsed.data.kind,
      action: parsed.data.action,
      installationId: parsed.data.installation ?? null,
      bindingSha256,
    })

    const activeDeviceCount =
      typeof result.activeDeviceCount === 'number'
        ? result.activeDeviceCount
        : result.installation?.status === 'active'
          ? 1
          : 0

    const response: SavedConnectionsResponse = {
      version: SAVED_CONTRACT_VERSION,
      kind: parsed.data.kind,
      action: parsed.data.action,
      source: {
        kind: result.kind,
        enabled: result.enabled,
        paused: result.paused,
        generation: result.generation,
        writeRevision: result.writeRevision,
        removalRevision: result.removalRevision,
        appliedGeneration: null,
        appliedRevision: null,
        activeDeviceCount,
        lastAcceptedSequence: result.installation?.lastAcceptedSequence ?? 0,
        lastSyncAt: null,
        lastObservedAt: null,
        backfillStatus:
          activeDeviceCount === 0 && result.backfillStatus === 'in_progress'
            ? 'idle'
            : (result.backfillStatus ?? 'idle'),
        purgeStatus: 'none',
      },
      ...(result.installation
        ? {
            installation: {
              id: result.installation.id,
              status: result.installation.status,
              generation: result.installation.generation,
              ...(issuedCredential ? { credential: issuedCredential } : {}),
            },
          }
        : {}),
    }
    return jsonResponse(response, 200)
  } catch (error) {
    if (error instanceof SavedAuthError || error instanceof SavedStoreError) {
      return jsonResponse(
        {
          error: error.message,
          code: error.code,
        } satisfies SavedErrorResponse,
        error.status,
      )
    }
    return jsonResponse(
      {
        error: 'Unable to update Saved connection.',
        code: 'store_unavailable',
        retryable: true,
      } satisfies SavedErrorResponse,
      503,
    )
  }
}
