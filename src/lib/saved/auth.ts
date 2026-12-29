import 'server-only'

import { createHash, randomBytes } from 'node:crypto'
import type { User } from '@supabase/supabase-js'
import type { NextRequest } from 'next/server'
import { getCurrentUser } from '@/lib/portal/auth'
import { getAccountIdentity } from '@/lib/twitterIdentity'
import { createServerServiceRoleClient } from '@/utils/supabase'
import {
  SAVED_BINDING_HEADER,
  SAVED_INSTALLATION_HEADER,
  SAVED_INSTALLATION_PATTERN,
  isValidUInt64String,
  type SavedErrorCode,
} from './contract'

const MAX_BEARER_HEADER_LENGTH = 8192
const MIN_BINDING_LENGTH = 16
const MAX_BINDING_LENGTH = 512

export const SAVED_RESPONSE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  Vary: 'Authorization, Cookie',
} as const

export class SavedAuthError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 503,
    readonly code: SavedErrorCode,
    message: string,
  ) {
    super(message)
  }
}

export interface SavedSessionPrincipal {
  authType: 'session'
  userId: string
  ownerAccountId: string
}

export interface SavedBearerPrincipal {
  authType: 'bearer'
  userId: string
  ownerAccountId: string
  installationId: string
  bindingSha256: string
}

export interface SavedStatusBearerPrincipal {
  authType: 'bearer'
  userId: string
  ownerAccountId: string
  installationId: string | null
  bindingSha256: string | null
}

export interface SavedAuthDeps {
  getSessionUser?: () => Promise<User | null>
  getUserByJwt?: (jwt: string) => Promise<User | null>
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function generateInstallationCredential(
  random: (size: number) => Buffer = randomBytes,
): { credential: string; bindingSha256: string } {
  const credential = `csi_${random(32).toString('base64url')}`
  return { credential, bindingSha256: sha256Hex(credential) }
}

/**
 * Resolves the verified numeric X account ID (UInt64 string) strictly from
 * trusted provider identity (`identities` or server-written `app_metadata`).
 * Rejects anonymous users, `user_metadata`, and non-numeric IDs.
 */
export function resolveVerifiedOwnerAccountId(
  user: User | null | undefined,
): string | null {
  if (!user || user.is_anonymous === true) return null
  const { providerId } = getAccountIdentity(user)
  if (!isValidUInt64String(providerId)) return null
  return providerId
}

async function defaultGetUserByJwt(jwt: string): Promise<User | null> {
  // Cookie-free client scoped to the app database so bearer verification never
  // falls back to browser cookies or routes through staging's prod read bridge.
  const supabase = createServerServiceRoleClient({
    noStore: true,
    readSource: 'app',
  })
  const { data, error } = await supabase.auth.getUser(jwt)
  if (error || !data?.user || data.user.is_anonymous === true) return null
  return data.user
}

function parseBearerToken(authorization: string): string | null {
  if (authorization.length > MAX_BEARER_HEADER_LENGTH) return null
  if (!/^Bearer \S+$/i.test(authorization)) return null
  const token = authorization.slice(7).trim()
  return token.length > 0 ? token : null
}

function parseBindingHeader(raw: string | null): string | null {
  if (raw === null) return null
  const value = raw.trim()
  if (
    value.length < MIN_BINDING_LENGTH ||
    value.length > MAX_BINDING_LENGTH ||
    /\s/.test(value)
  ) {
    throw new SavedAuthError(
      401,
      'auth_required',
      'Invalid installation binding credential.',
    )
  }
  return sha256Hex(value)
}

function parseInstallationHeader(raw: string | null): string | null {
  if (raw === null) return null
  const value = raw.trim()
  if (!SAVED_INSTALLATION_PATTERN.test(value)) {
    throw new SavedAuthError(
      400,
      'invalid_request',
      'Invalid installation identifier.',
    )
  }
  return value
}

export function assertExactSameOrigin(request: NextRequest): void {
  const origin = request.headers.get('origin')
  if (!origin || origin !== request.nextUrl.origin) {
    throw new SavedAuthError(
      403,
      'forbidden_origin',
      'Cross-origin requests are not allowed for this endpoint.',
    )
  }
}

function requireVerifiedPrincipal(user: User | null): {
  userId: string
  ownerAccountId: string
} {
  if (!user || user.is_anonymous === true) {
    throw new SavedAuthError(
      401,
      'auth_required',
      'Sign in to Community Archive to access Saved.',
    )
  }
  const ownerAccountId = resolveVerifiedOwnerAccountId(user)
  if (!ownerAccountId) {
    throw new SavedAuthError(
      403,
      'identity_required',
      'A verified numeric X account identity is required for Saved.',
    )
  }
  return { userId: user.id, ownerAccountId }
}

/**
 * Cookie-only auth for website mutation/query routes (`query`, `connections`,
 * `DELETE data`). Rejects any Authorization header and requires exact
 * `Origin === request.nextUrl.origin`. Never consults `dev_as_member`.
 */
export async function requireSavedCookieSession(
  request: NextRequest,
  deps: SavedAuthDeps = {},
): Promise<SavedSessionPrincipal> {
  if (request.headers.get('authorization') !== null) {
    throw new SavedAuthError(
      403,
      'bearer_not_allowed',
      'Bearer tokens are not accepted on this endpoint.',
    )
  }
  assertExactSameOrigin(request)
  const getSessionUser = deps.getSessionUser ?? getCurrentUser
  const user = await getSessionUser()
  const verified = requireVerifiedPrincipal(user)
  return { authType: 'session', ...verified }
}

/**
 * Bearer-only auth for extension sync (`POST /sync`). Ignores cookies so
 * `chrome-extension://` requests avoid CSRF. Malformed or invalid bearer
 * tokens fail closed and never fall back to cookies.
 */
export async function requireSavedExtensionBearer(
  request: NextRequest,
  bodyInstallation?: string,
  deps: SavedAuthDeps = {},
): Promise<SavedBearerPrincipal> {
  const authorization = request.headers.get('authorization')
  if (authorization === null) {
    throw new SavedAuthError(
      401,
      'auth_required',
      'Bearer authentication is required for sync.',
    )
  }
  const token = parseBearerToken(authorization)
  if (!token) {
    throw new SavedAuthError(
      401,
      'auth_required',
      'Invalid bearer token format.',
    )
  }

  const headerInstallation = parseInstallationHeader(
    request.headers.get(SAVED_INSTALLATION_HEADER),
  )
  const installationId = headerInstallation ?? bodyInstallation ?? null
  if (!installationId || !SAVED_INSTALLATION_PATTERN.test(installationId)) {
    throw new SavedAuthError(
      400,
      'invalid_request',
      'A valid installation identifier is required for sync.',
    )
  }
  if (
    headerInstallation &&
    bodyInstallation &&
    headerInstallation !== bodyInstallation
  ) {
    throw new SavedAuthError(
      403,
      'installation_revoked',
      'Installation header does not match request body.',
    )
  }

  const bindingSha256 = parseBindingHeader(
    request.headers.get(SAVED_BINDING_HEADER),
  )
  if (!bindingSha256) {
    throw new SavedAuthError(
      401,
      'auth_required',
      'Installation binding credential is required for sync.',
    )
  }

  const getUserByJwt = deps.getUserByJwt ?? defaultGetUserByJwt
  const user = await getUserByJwt(token)
  const verified = requireVerifiedPrincipal(user)
  return {
    authType: 'bearer',
    ...verified,
    installationId,
    bindingSha256,
  }
}

/**
 * Dual-mode auth for `GET /status`: accepts either a website session cookie OR
 * an extension bearer token. If an Authorization header is present, cookies are
 * ignored and an invalid bearer fails closed with 401.
 */
export async function authenticateSavedStatus(
  request: NextRequest,
  deps: SavedAuthDeps = {},
): Promise<SavedSessionPrincipal | SavedStatusBearerPrincipal> {
  const authorization = request.headers.get('authorization')
  if (authorization !== null) {
    const token = parseBearerToken(authorization)
    if (!token) {
      throw new SavedAuthError(
        401,
        'auth_required',
        'Invalid bearer token format.',
      )
    }
    const installationId = parseInstallationHeader(
      request.headers.get(SAVED_INSTALLATION_HEADER),
    )
    const bindingSha256 = parseBindingHeader(
      request.headers.get(SAVED_BINDING_HEADER),
    )
    const getUserByJwt = deps.getUserByJwt ?? defaultGetUserByJwt
    const user = await getUserByJwt(token)
    const verified = requireVerifiedPrincipal(user)
    return {
      authType: 'bearer',
      ...verified,
      installationId,
      bindingSha256,
    }
  }

  const getSessionUser = deps.getSessionUser ?? getCurrentUser
  const user = await getSessionUser()
  const verified = requireVerifiedPrincipal(user)
  return { authType: 'session', ...verified }
}
