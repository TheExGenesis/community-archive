import { NextRequest, NextResponse } from 'next/server'
import {
  SAVED_RESPONSE_HEADERS,
  SavedAuthError,
  requireSavedCookieSession,
} from '@/lib/saved/auth'
import {
  SAVED_CONTRACT_VERSION,
  SAVED_MAX_DELETE_BODY_BYTES,
  parseSavedDeleteRequest,
  type SavedDeleteResponse,
  type SavedErrorResponse,
} from '@/lib/saved/contract'
import { SavedStoreError, deleteSavedDataInStore } from '@/lib/saved/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const preferredRegion = 'arn1'

function jsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: SAVED_RESPONSE_HEADERS })
}

export async function DELETE(request: NextRequest) {
  try {
    const principal = await requireSavedCookieSession(request)

    const declared = Number(request.headers.get('content-length') ?? 0)
    if (Number.isFinite(declared) && declared > SAVED_MAX_DELETE_BODY_BYTES) {
      return jsonResponse(
        {
          error: 'Request payload is too large.',
          code: 'payload_too_large',
        } satisfies SavedErrorResponse,
        413,
      )
    }
    const raw = await request.text()
    if (Buffer.byteLength(raw, 'utf8') > SAVED_MAX_DELETE_BODY_BYTES) {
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

    const parsed = parseSavedDeleteRequest(body)
    if (!parsed.success) {
      return jsonResponse(
        {
          error: parsed.error.issues[0]?.message ?? 'Invalid delete request.',
          code: 'invalid_request',
        } satisfies SavedErrorResponse,
        400,
      )
    }

    const result = await deleteSavedDataInStore({
      ownerUserId: principal.userId,
      ownerAccountId: principal.ownerAccountId,
      target: parsed.data.target,
    })

    const generation: { like?: number; bookmark?: number } = {}
    let installationsRevoked = 0
    for (const kindResult of result.kinds) {
      generation[kindResult.kind] = kindResult.generation
      installationsRevoked += kindResult.revokedDevices
    }

    const response: SavedDeleteResponse = {
      version: SAVED_CONTRACT_VERSION,
      target: result.scope,
      generation,
      installationsRevoked,
      purgeStatus: 'pending',
      publicArchiveUnchanged: true,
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
        error: 'Unable to delete Saved data.',
        code: 'store_unavailable',
        retryable: true,
      } satisfies SavedErrorResponse,
      503,
    )
  }
}
