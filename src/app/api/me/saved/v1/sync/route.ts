import { NextRequest, NextResponse } from 'next/server'
import {
  SAVED_RESPONSE_HEADERS,
  SavedAuthError,
  requireSavedExtensionBearer,
} from '@/lib/saved/auth'
import {
  SAVED_CONTRACT_VERSION,
  SAVED_MAX_SYNC_BODY_BYTES,
  parseSavedSyncRequest,
  type SavedErrorResponse,
  type SavedSyncResponse,
} from '@/lib/saved/contract'
import { applySavedSyncBatchInStore, SavedStoreError } from '@/lib/saved/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const preferredRegion = 'arn1'

function jsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: SAVED_RESPONSE_HEADERS })
}

export async function POST(request: NextRequest) {
  try {
    // Fail closed before reading/parsing the body when bearer auth is absent.
    const authHeader = request.headers.get('authorization')
    if (!authHeader || !/^Bearer \S+$/i.test(authHeader)) {
      return jsonResponse(
        {
          error: 'Bearer authentication is required for sync.',
          code: 'auth_required',
        } satisfies SavedErrorResponse,
        401,
      )
    }

    const declared = Number(request.headers.get('content-length') ?? 0)
    if (Number.isFinite(declared) && declared > SAVED_MAX_SYNC_BODY_BYTES) {
      return jsonResponse(
        {
          error: 'Sync batch payload is too large.',
          code: 'payload_too_large',
        } satisfies SavedErrorResponse,
        413,
      )
    }
    const raw = await request.text()
    if (Buffer.byteLength(raw, 'utf8') > SAVED_MAX_SYNC_BODY_BYTES) {
      return jsonResponse(
        {
          error: 'Sync batch payload is too large.',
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

    const parsed = parseSavedSyncRequest(body)
    if (!parsed.success) {
      return jsonResponse(
        {
          error: parsed.error.issues[0]?.message ?? 'Invalid sync batch.',
          code: 'invalid_request',
        } satisfies SavedErrorResponse,
        400,
      )
    }

    // Strict bearer + installation binding ONLY; ignores cookies completely.
    const principal = await requireSavedExtensionBearer(
      request,
      parsed.data.installation,
    )

    const result = await applySavedSyncBatchInStore({
      ownerAccountId: principal.ownerAccountId,
      kind: parsed.data.kind,
      generation: parsed.data.generation,
      installationId: principal.installationId,
      bindingSha256: principal.bindingSha256,
      events: parsed.data.events,
      backfillStatus: parsed.data.backfillStatus,
    })

    const response: SavedSyncResponse = {
      version: SAVED_CONTRACT_VERSION,
      kind: result.kind,
      generation: result.generation,
      installation: principal.installationId,
      nextExpectedSequence: result.nextSequence,
      writeRevision: result.writeRevision,
      removalRevision: result.removalRevision,
      results: result.outcomes.map((outcome) => ({
        sequence: outcome.sequence,
        tweetId: outcome.tweetId,
        status: outcome.status,
        itemRevision: outcome.itemRevision ?? 0,
        ...(outcome.reason ? { reason: outcome.reason } : {}),
      })),
      replayed: result.idempotent,
    }
    return jsonResponse(response, 200)
  } catch (error) {
    if (error instanceof SavedAuthError) {
      return jsonResponse(
        {
          error: error.message,
          code: error.code,
        } satisfies SavedErrorResponse,
        error.status,
      )
    }
    if (error instanceof SavedStoreError) {
      const extraHeaders =
        error.status === 429 && error.retryAfterSeconds
          ? {
              ...SAVED_RESPONSE_HEADERS,
              'Retry-After': String(error.retryAfterSeconds),
            }
          : SAVED_RESPONSE_HEADERS
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
          ...(error.expectedSequence !== undefined
            ? { expectedSequence: error.expectedSequence }
            : {}),
          ...(error.retryAfterSeconds !== undefined
            ? { retryAfterSeconds: error.retryAfterSeconds }
            : {}),
        } satisfies SavedErrorResponse,
        { status: error.status, headers: extraHeaders },
      )
    }
    return jsonResponse(
      {
        error: 'Unable to process sync batch.',
        code: 'store_unavailable',
        retryable: true,
      } satisfies SavedErrorResponse,
      503,
    )
  }
}
