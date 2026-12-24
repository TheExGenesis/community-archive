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

jest.mock('@/utils/supabase', () => ({
  createServerServiceRoleClient: () => ({ from: mockServiceFrom }),
}))

import {
  checkMemberEligibility,
  trustedMemberIdentity,
} from './memberEligibility'

const member = {
  id: '00000000-0000-0000-0000-000000000001',
  app_metadata: { provider_id: '42', user_name: 'Example_User' },
  user_metadata: { provider_id: '999', user_name: 'spoofed' },
  identities: [],
}

describe('checkMemberEligibility', () => {
  beforeEach(() => {
    jest.clearAllMocks()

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

    mockUploadsResult.mockResolvedValue({ count: 0, error: null })
    mockConsentResult.mockResolvedValue({ data: [], error: null })
  })

  test('rejects anonymous users without querying the database', async () => {
    await expect(
      checkMemberEligibility({ ...member, is_anonymous: true }),
    ).resolves.toEqual({
      isMember: false,
      hasCompletedUpload: false,
      optedIn: false,
      optedOut: false,
      accountId: null,
      username: '',
    })
    expect(mockServiceFrom).not.toHaveBeenCalled()
  })

  test('never reads identity from client-mutable user_metadata', () => {
    expect(
      trustedMemberIdentity({
        identities: [],
        app_metadata: {},
      }),
    ).toEqual({ accountId: null, username: '' })
  })

  test('prefers the Twitter OAuth identity over app_metadata', () => {
    expect(
      trustedMemberIdentity({
        identities: [
          {
            id: 'ident-1',
            user_id: member.id,
            identity_id: 'ident-1',
            provider: 'twitter',
            identity_data: { provider_id: '777', user_name: 'OAuth_User' },
          },
        ],
        app_metadata: { provider_id: '42', user_name: 'fallback_user' },
      }),
    ).toEqual({ accountId: '777', username: 'oauth_user' })
  })

  test('admits a member with a completed archive upload and no opt-in row', async () => {
    mockUploadsResult.mockResolvedValue({ count: 1, error: null })

    await expect(checkMemberEligibility(member)).resolves.toMatchObject({
      isMember: true,
      hasCompletedUpload: true,
      optedIn: false,
      optedOut: false,
      accountId: '42',
      username: 'example_user',
    })
    expect(mockUploadQuery.eq).toHaveBeenCalledWith('account_id', '42')
    expect(mockUploadQuery.eq).toHaveBeenCalledWith('upload_phase', 'completed')
    expect(mockConsentQuery.or).toHaveBeenCalledWith(
      `user_id.eq.${member.id},twitter_user_id.eq.42,username.ilike.example\\_user`,
    )
  })

  test('admits an opted-in member without a completed upload', async () => {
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

    await expect(checkMemberEligibility(member)).resolves.toMatchObject({
      isMember: true,
      hasCompletedUpload: false,
      optedIn: true,
      optedOut: false,
    })
  })

  test('admits a member with an admin username-only opt-in row', async () => {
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

    await expect(checkMemberEligibility(member)).resolves.toMatchObject({
      isMember: true,
      optedIn: true,
    })
  })

  test('does not let a recycled handle inherit another account opt-in', async () => {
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

    await expect(checkMemberEligibility(member)).resolves.toMatchObject({
      isMember: false,
      optedIn: false,
    })
  })

  test('explicit opt-out takes precedence over completed upload and opt-in', async () => {
    mockUploadsResult.mockResolvedValue({ count: 1, error: null })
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

    await expect(checkMemberEligibility(member)).resolves.toMatchObject({
      isMember: false,
      hasCompletedUpload: true,
      optedIn: true,
      optedOut: true,
    })
  })

  test('skips archive_upload query when the account has no numeric provider_id', async () => {
    mockConsentResult.mockResolvedValue({
      data: [
        {
          user_id: member.id,
          twitter_user_id: null,
          username: null,
          opted_in: true,
          explicit_optout: false,
        },
      ],
      error: null,
    })

    await expect(
      checkMemberEligibility({ ...member, app_metadata: {} }),
    ).resolves.toMatchObject({
      isMember: true,
      hasCompletedUpload: false,
      optedIn: true,
      accountId: null,
    })
    expect(mockServiceFrom).toHaveBeenCalledTimes(1)
    expect(mockServiceFrom).toHaveBeenCalledWith('optin')
  })

  test('checks subsequent consent pages before granting access', async () => {
    const optedInRow = {
      user_id: member.id,
      twitter_user_id: '42',
      username: 'example_user',
      opted_in: true,
      explicit_optout: false,
    }
    mockConsentResult
      .mockResolvedValueOnce({
        data: Array(1000).fill(optedInRow),
        error: null,
      })
      .mockResolvedValueOnce({
        data: [{ ...optedInRow, explicit_optout: true }],
        error: null,
      })

    await expect(checkMemberEligibility(member)).resolves.toMatchObject({
      isMember: false,
      optedOut: true,
    })
    expect(mockConsentQuery.range).toHaveBeenLastCalledWith(1000, 1999)
  })

  test('throws when archive_upload or optin lookups fail', async () => {
    mockConsentResult.mockResolvedValue({
      data: null,
      error: { message: 'timeout' },
    })

    await expect(checkMemberEligibility(member)).rejects.toThrow(
      'Opt-in check failed: timeout',
    )
  })
})
