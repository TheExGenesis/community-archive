import { NextRequest, NextResponse } from 'next/server'
import {
  SAVED_RESPONSE_HEADERS,
  SavedAuthError,
  requireSavedCookieSession,
} from '@/lib/saved/auth'
import {
  SAVED_MAX_QUERY_BODY_BYTES,
  parseSavedQueryRequest,
  type SavedErrorResponse,
} from '@/lib/saved/contract'
import {
  SavedGatewayError,
  querySavedCollections,
} from '@/lib/saved/gateway'
import {
  SavedSemanticNotEnabledError,
  getSavedSemanticSearchProvider,
} from '@/lib/saved/semantic'
import { SavedStoreError, getSavedStatusFromStore } from '@/lib/saved/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const preferredRegion = 'arn1'

function jsonResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: SAVED_RESPONSE_HEADERS })
}

async function readBoundedJson(
  request: NextRequest,
  maxBytes: number,
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (Number.isFinite(declared) && declared > maxBytes) {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: 'Request payload is too large.',
          code: 'payload_too_large',
        } satisfies SavedErrorResponse,
        413,
      ),
    }
  }
  const raw = await request.text()
  if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: 'Request payload is too large.',
          code: 'payload_too_large',
        } satisfies SavedErrorResponse,
        413,
      ),
    }
  }
  try {
    return { ok: true, data: raw ? JSON.parse(raw) : {} }
  } catch {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: 'Request body must be valid JSON.',
          code: 'invalid_request',
        } satisfies SavedErrorResponse,
        400,
      ),
    }
  }
}

export async function POST(request: NextRequest) {
  try {
    const principal = await requireSavedCookieSession(request)
    const bodyResult = await readBoundedJson(
      request,
      SAVED_MAX_QUERY_BODY_BYTES,
    )
    if (!bodyResult.ok) return bodyResult.response

    const parsed = parseSavedQueryRequest(bodyResult.data)
    if (!parsed.success) {
      return jsonResponse(
        {
          error: parsed.error.issues[0]?.message ?? 'Invalid query request.',
          code: 'invalid_request',
        } satisfies SavedErrorResponse,
        400,
      )
    }

    // Never silently fall back from semantic search to keyword or global search.
    if (parsed.data.mode === 'semantic') {
      const provider = getSavedSemanticSearchProvider()
      if (!provider.isAvailable()) {
        const err = new SavedSemanticNotEnabledError()
        return jsonResponse(
          {
            error: err.message,
            code: err.code,
            semanticAvailable: false,
          } satisfies SavedErrorResponse,
          err.status,
        )
      }
    }

    const storeStatus = await getSavedStatusFromStore(
      principal.ownerAccountId,
      null,
      null,
    )
    const authoritative = {
      like: storeStatus.sources.like.authorized
        ? {
            generation: storeStatus.sources.like.generation,
            writeRevision: storeStatus.sources.like.writeRevision,
            removalRevision: storeStatus.sources.like.removalRevision,
          }
        : { generation: 1, writeRevision: 0, removalRevision: 0 },
      bookmark: storeStatus.sources.bookmark.authorized
        ? {
            generation: storeStatus.sources.bookmark.generation,
            writeRevision: storeStatus.sources.bookmark.writeRevision,
            removalRevision: storeStatus.sources.bookmark.removalRevision,
          }
        : { generation: 1, writeRevision: 0, removalRevision: 0 },
    }

    const result = await querySavedCollections(
      principal.ownerAccountId,
      parsed.data,
      authoritative,
    )
    return jsonResponse(result, 200)
  } catch (error) {
    if (error instanceof SavedSemanticNotEnabledError) {
      return jsonResponse(
        {
          error: error.message,
          code: error.code,
          semanticAvailable: false,
        } satisfies SavedErrorResponse,
        501,
      )
    }
    if (
      error instanceof SavedAuthError ||
      error instanceof SavedStoreError ||
      error instanceof SavedGatewayError
    ) {
      const body: SavedErrorResponse = {
        error: error.message,
        code: error.code,
        ...(error instanceof SavedGatewayError
          ? { retryable: error.retryable }
          : {}),
      }
      return jsonResponse(body, error.status)
    }
    return jsonResponse(
      {
        error: 'Saved collections are temporarily unavailable.',
        code: 'gateway_unavailable',
        retryable: true,
      } satisfies SavedErrorResponse,
      502,
    )
  }
}
