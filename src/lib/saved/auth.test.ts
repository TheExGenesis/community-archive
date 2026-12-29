/**
 * @jest-environment node
 */
jest.mock('@/lib/portal/auth', () => ({ getCurrentUser: jest.fn() }))
jest.mock('@/utils/supabase', () => ({
  createServerServiceRoleClient: jest.fn(),
}))

import type { User } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import {
  SAVED_BINDING_HEADER,
  SAVED_INSTALLATION_HEADER,
} from './contract'
import {
  SavedAuthError,
  authenticateSavedStatus,
  generateInstallationCredential,
  requireSavedCookieSession,
  requireSavedExtensionBearer,
  resolveVerifiedOwnerAccountId,
  sha256Hex,
} from './auth'

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: '00000000-0000-4000-8000-000000000111',
    aud: 'authenticated',
    role: 'authenticated',
    created_at: '2026-12-01T00:00:00.000Z',
    app_metadata: { provider_id: '111' },
    user_metadata: { provider_id: '999999999' },
    identities: [],
    is_anonymous: false,
    ...overrides,
  } as User
}

describe('saved auth boundary', () => {
  it('resolves numeric X account IDs from trusted sources only', () => {
    expect(
      resolveVerifiedOwnerAccountId(
        makeUser({
          identities: [
            {
              id: 'id-1',
              user_id: 'u-1',
              identity_id: 'iid-1',
              provider: 'twitter',
              identity_data: { provider_id: '1234567890123456789' },
              created_at: '',
              last_sign_in_at: '',
              updated_at: '',
            },
          ],
          user_metadata: { provider_id: '222' },
        }),
      ),
    ).toBe('1234567890123456789')

    // Never trusts user_metadata.
    expect(
      resolveVerifiedOwnerAccountId(
        makeUser({
          app_metadata: {},
          identities: [],
          user_metadata: { provider_id: '222' },
        }),
      ),
    ).toBeNull()

    // Rejects anonymous sessions and non-numeric mock IDs.
    expect(
      resolveVerifiedOwnerAccountId(makeUser({ is_anonymous: true })),
    ).toBeNull()
    expect(
      resolveVerifiedOwnerAccountId(
        makeUser({ app_metadata: { provider_id: 'mock_alice' } }),
      ),
    ).toBeNull()
  })

  it('enforces cookie-only + exact same-origin on website routes', async () => {
    const validReq = new NextRequest('https://example.org/api/me/saved/v1/query', {
      method: 'POST',
      headers: { origin: 'https://example.org' },
    })
    const principal = await requireSavedCookieSession(validReq, {
      getSessionUser: async () => makeUser(),
    })
    expect(principal).toEqual({
      authType: 'session',
      userId: '00000000-0000-4000-8000-000000000111',
      ownerAccountId: '111',
    })

    // Rejects Authorization: Bearer even with valid session cookie + origin.
    const bearerReq = new NextRequest('https://example.org/api/me/saved/v1/query', {
      method: 'POST',
      headers: {
        origin: 'https://example.org',
        authorization: 'Bearer some-jwt',
      },
    })
    await expect(
      requireSavedCookieSession(bearerReq, {
        getSessionUser: async () => makeUser(),
      }),
    ).rejects.toMatchObject({ status: 403, code: 'bearer_not_allowed' })

    // Rejects cross-origin and missing Origin.
    const crossOrigin = new NextRequest('https://example.org/api/me/saved/v1/query', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    })
    await expect(
      requireSavedCookieSession(crossOrigin, {
        getSessionUser: async () => makeUser(),
      }),
    ).rejects.toMatchObject({ status: 403, code: 'forbidden_origin' })

    const missingOrigin = new NextRequest(
      'https://example.org/api/me/saved/v1/query',
      { method: 'POST' },
    )
    await expect(
      requireSavedCookieSession(missingOrigin, {
        getSessionUser: async () => makeUser(),
      }),
    ).rejects.toMatchObject({ status: 403, code: 'forbidden_origin' })
  })

  it('enforces bearer + installation binding only on sync and never falls back to cookies', async () => {
    const { credential, bindingSha256 } = generateInstallationCredential()
    const req = new NextRequest('https://example.org/api/me/saved/v1/sync', {
      method: 'POST',
      headers: {
        origin: 'chrome-extension://abcdef',
        authorization: 'Bearer ext-jwt',
        [SAVED_INSTALLATION_HEADER]: 'install-12345',
        [SAVED_BINDING_HEADER]: credential,
      },
    })
    const getSessionUser = jest.fn(async () => makeUser())
    const principal = await requireSavedExtensionBearer(req, 'install-12345', {
      getSessionUser,
      getUserByJwt: async (jwt) => (jwt === 'ext-jwt' ? makeUser() : null),
    })
    expect(getSessionUser).not.toHaveBeenCalled()
    expect(principal).toMatchObject({
      authType: 'bearer',
      ownerAccountId: '111',
      installationId: 'install-12345',
      bindingSha256,
    })
    expect(bindingSha256).toBe(sha256Hex(credential))

    // Malformed bearer never falls back to cookies.
    const badBearer = new NextRequest('https://example.org/api/me/saved/v1/sync', {
      method: 'POST',
      headers: {
        authorization: 'Bearer bad token with spaces',
        [SAVED_INSTALLATION_HEADER]: 'install-12345',
        [SAVED_BINDING_HEADER]: credential,
      },
    })
    await expect(
      requireSavedExtensionBearer(badBearer, 'install-12345', {
        getSessionUser,
        getUserByJwt: async () => makeUser(),
      }),
    ).rejects.toBeInstanceOf(SavedAuthError)
    expect(getSessionUser).not.toHaveBeenCalled()

    // Mismatched installation header vs body is rejected.
    const mismatch = new NextRequest('https://example.org/api/me/saved/v1/sync', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ext-jwt',
        [SAVED_INSTALLATION_HEADER]: 'install-aaaaa',
        [SAVED_BINDING_HEADER]: credential,
      },
    })
    await expect(
      requireSavedExtensionBearer(mismatch, 'install-bbbbb', {
        getUserByJwt: async () => makeUser(),
      }),
    ).rejects.toMatchObject({ status: 403, code: 'installation_revoked' })
  })

  it('supports dual auth on status without falling back on invalid bearer', async () => {
    const getSessionUser = jest.fn(async () => makeUser())
    const invalidBearer = new NextRequest(
      'https://example.org/api/me/saved/v1/status',
      {
        method: 'GET',
        headers: { authorization: 'Bearer revoked-token' },
      },
    )
    await expect(
      authenticateSavedStatus(invalidBearer, {
        getSessionUser,
        getUserByJwt: async () => null,
      }),
    ).rejects.toMatchObject({ status: 401, code: 'auth_required' })
    expect(getSessionUser).not.toHaveBeenCalled()

    const cookieReq = new NextRequest(
      'https://example.org/api/me/saved/v1/status',
      { method: 'GET' },
    )
    const sessionPrincipal = await authenticateSavedStatus(cookieReq, {
      getSessionUser,
    })
    expect(sessionPrincipal.authType).toBe('session')
  })
})
