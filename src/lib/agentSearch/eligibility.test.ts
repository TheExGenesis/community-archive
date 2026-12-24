const mockCookieGet = jest.fn()
const mockGetUser = jest.fn()
const mockUploadsResult = jest.fn()
const mockConsentResult = jest.fn()
const mockUploadQuery = {
  select: jest.fn(),
  eq: jest.fn(),
}
const mockConsentQuery = {
  select: jest.fn(),
  or: jest.fn(),
  order: jest.fn(),
  range: jest.fn(),
}
const mockServiceFrom = jest.fn()

jest.mock('next/headers', () => ({
  cookies: () => ({ get: mockCookieGet }),
}))
jest.mock('@/utils/supabase', () => ({
  createServerClient: () => ({
    auth: { getUser: mockGetUser },
  }),
  createServerServiceRoleClient: () => ({ from: mockServiceFrom }),
}))

import {
  agentSearchAccessStatus,
  getAgentSearchAccess,
  getAgentSearchViewer,
} from './eligibility'

const member = {
  id: '00000000-0000-0000-0000-000000000001',
  app_metadata: { provider_id: '42', user_name: 'Example_User' },
  user_metadata: { provider_id: '999' },
}

function signedIn(user: unknown) {
  mockGetUser.mockResolvedValue({ data: { user }, error: null })
}

describe('getAgentSearchViewer', () => {
  const savedPreview = process.env.NEXT_PUBLIC_ENABLE_MEMBER_PREVIEW

  beforeEach(() => {
    jest.clearAllMocks()
    delete process.env.NEXT_PUBLIC_ENABLE_MEMBER_PREVIEW
    mockCookieGet.mockReturnValue(undefined)

    // Each builder method returns the query; the terminal call resolves.
    mockUploadQuery.select.mockReturnValue(mockUploadQuery)
    let uploadEqCalls = 0
    mockUploadQuery.eq.mockImplementation(() =>
      ++uploadEqCalls % 2 === 0 ? mockUploadsResult() : mockUploadQuery,
    )
    mockConsentQuery.select.mockReturnValue(mockConsentQuery)
    mockConsentQuery.or.mockReturnValue(mockConsentQuery)
    mockConsentQuery.order.mockReturnValue(mockConsentQuery)
    mockConsentQuery.range.mockImplementation(() => mockConsentResult())
    mockServiceFrom.mockImplementation((table: string) =>
      table === 'archive_upload' ? mockUploadQuery : mockConsentQuery,
    )

    mockUploadsResult.mockResolvedValue({ count: 1, error: null })
    mockConsentResult.mockResolvedValue({ data: [], error: null })
  })

  afterAll(() => {
    if (savedPreview === undefined) {
      delete process.env.NEXT_PUBLIC_ENABLE_MEMBER_PREVIEW
    } else {
      process.env.NEXT_PUBLIC_ENABLE_MEMBER_PREVIEW = savedPreview
    }
  })

  test('treats the member preview cookie as the dev viewer', async () => {
    const env = process.env as Record<string, string | undefined>
    const savedNodeEnv = env.NODE_ENV
    env.NODE_ENV = 'development'
    mockCookieGet.mockImplementation((name: string) =>
      name === 'dev_as_member' ? { value: '1' } : undefined,
    )

    await expect(getAgentSearchViewer()).resolves.toEqual({
      ok: true,
      viewer: { accountId: 'dev', userId: null, preview: true },
    })
    expect(mockGetUser).not.toHaveBeenCalled()
    env.NODE_ENV = savedNodeEnv
  })

  test('ignores the preview cookie on deployed previews', async () => {
    process.env.NEXT_PUBLIC_ENABLE_MEMBER_PREVIEW = 'true'
    mockCookieGet.mockReturnValue({ value: '1' })
    signedIn(null)

    await expect(getAgentSearchViewer()).resolves.toEqual({
      ok: false,
      reason: 'signed_out',
    })
  })

  test('ignores the preview cookie where preview is disabled', async () => {
    mockCookieGet.mockReturnValue({ value: '1' })
    signedIn(null)

    await expect(getAgentSearchViewer()).resolves.toEqual({
      ok: false,
      reason: 'signed_out',
    })
  })

  test('admits a member with a completed upload and no opt-out', async () => {
    signedIn(member)

    await expect(getAgentSearchViewer()).resolves.toEqual({
      ok: true,
      viewer: { accountId: '42', userId: member.id, preview: false },
    })
    expect(mockServiceFrom).toHaveBeenCalledWith('archive_upload')
    expect(mockUploadQuery.select).toHaveBeenCalledWith('id', {
      count: 'exact',
      head: true,
    })
    expect(mockUploadQuery.eq).toHaveBeenCalledWith('account_id', '42')
    expect(mockUploadQuery.eq).toHaveBeenCalledWith('upload_phase', 'completed')
    expect(mockServiceFrom).toHaveBeenCalledWith('optin')
    expect(mockConsentQuery.select).toHaveBeenCalledWith(
      'user_id, twitter_user_id, username, opted_in, explicit_optout',
    )
    expect(mockConsentQuery.or).toHaveBeenCalledWith(
      `user_id.eq.${member.id},twitter_user_id.eq.42,username.ilike.example\\_user`,
    )
  })

  test('admits an opted-in member without a completed upload', async () => {
    signedIn(member)
    mockUploadsResult.mockResolvedValue({ count: 0, error: null })
    mockConsentResult.mockResolvedValue({
      data: [
        {
          user_id: member.id,
          twitter_user_id: '42',
          username: 'example_user',
          opted_in: true,
          explicit_optout: false,
        },
      ],
      error: null,
    })

    await expect(getAgentSearchViewer()).resolves.toEqual({
      ok: true,
      viewer: { accountId: '42', userId: member.id, preview: false },
    })
  })

  test('admits a member with a manual username-only opt-in row', async () => {
    signedIn(member)
    mockUploadsResult.mockResolvedValue({ count: 0, error: null })
    mockConsentResult.mockResolvedValue({
      data: [
        {
          user_id: null,
          twitter_user_id: null,
          username: 'Example_User',
          opted_in: true,
          explicit_optout: false,
        },
      ],
      error: null,
    })

    await expect(getAgentSearchViewer()).resolves.toEqual({
      ok: true,
      viewer: { accountId: '42', userId: member.id, preview: false },
    })
  })

  test('does not let a recycled handle inherit another account opt-in', async () => {
    signedIn(member)
    mockUploadsResult.mockResolvedValue({ count: 0, error: null })
    mockConsentResult.mockResolvedValue({
      data: [
        {
          user_id: 'other-user',
          twitter_user_id: '999',
          username: 'example_user',
          opted_in: true,
          explicit_optout: false,
        },
      ],
      error: null,
    })

    await expect(getAgentSearchViewer()).resolves.toEqual({
      ok: false,
      reason: 'not_eligible',
    })
  })

  test('refuses a signed-in user with neither an upload nor an opt-in', async () => {
    signedIn(member)
    mockUploadsResult.mockResolvedValue({ count: 0, error: null })

    await expect(getAgentSearchViewer()).resolves.toEqual({
      ok: false,
      reason: 'not_eligible',
    })
  })

  test('refuses a member who explicitly opted out even if uploaded or opted in', async () => {
    signedIn(member)
    mockConsentResult.mockResolvedValue({
      data: [
        {
          user_id: member.id,
          twitter_user_id: '42',
          username: 'example_user',
          opted_in: true,
          explicit_optout: false,
        },
        {
          user_id: null,
          twitter_user_id: null,
          username: 'example_user',
          opted_in: false,
          explicit_optout: true,
        },
      ],
      error: null,
    })

    await expect(getAgentSearchViewer()).resolves.toEqual({
      ok: false,
      reason: 'not_eligible',
    })
  })

  test('never takes the account id from user_metadata', async () => {
    signedIn({ ...member, app_metadata: {} })

    await expect(getAgentSearchViewer()).resolves.toEqual({
      ok: false,
      reason: 'not_eligible',
    })
    expect(mockServiceFrom).not.toHaveBeenCalled()
  })

  test('throws when a lookup fails instead of refusing the member', async () => {
    signedIn(member)
    mockConsentResult.mockResolvedValue({
      data: null,
      error: { message: 'timeout' },
    })

    await expect(getAgentSearchViewer()).rejects.toThrow('Opt-in check failed')
  })

  test('routes see a failed lookup as unavailable, answered with 503', async () => {
    signedIn(member)
    mockUploadsResult.mockResolvedValue({ count: 1, error: null })
    mockConsentResult.mockResolvedValue({
      data: null,
      error: { message: 'timeout' },
    })
    jest.spyOn(console, 'error').mockImplementation(() => {})

    const access = await getAgentSearchAccess()
    expect(access).toEqual({ ok: false, reason: 'unavailable' })
    expect(agentSearchAccessStatus('unavailable')).toBe(503)
    expect(agentSearchAccessStatus('signed_out')).toBe(401)
    expect(agentSearchAccessStatus('not_eligible')).toBe(403)
  })
})
