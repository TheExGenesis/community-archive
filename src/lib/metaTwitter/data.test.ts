const fromMock = jest.fn()
const rpcMock = jest.fn()

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: fromMock, rpc: rpcMock }),
}))

jest.mock('next/cache', () => ({
  unstable_cache: (callback: unknown) => callback,
}))

import { getCachedProfileHeader, resolvePublicProfileIdentity } from './data'

type QueryResult = { data: unknown; error: unknown }

const queryFor = (result: QueryResult) => {
  const query = {
    select: jest.fn(),
    eq: jest.fn(),
    ilike: jest.fn(),
    order: jest.fn(),
    limit: jest.fn(),
    maybeSingle: jest.fn(async () => result),
  }
  query.select.mockReturnValue(query)
  query.eq.mockReturnValue(query)
  query.ilike.mockReturnValue(query)
  query.order.mockReturnValue(query)
  query.limit.mockReturnValue(query)
  return query
}

const account = {
  account_id: '42',
  username: 'alice',
  account_display_name: 'Alice',
  created_at: null,
  num_tweets: 10,
  num_followers: 20,
  num_following: 30,
  num_likes: 40,
}

const profile = {
  bio: 'Bio',
  website: null,
  location: null,
  avatar_media_url: null,
  header_media_url: null,
}

beforeEach(() => {
  fromMock.mockReset()
  rpcMock.mockReset()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://archive.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key'
})

const missingFunction = {
  data: null,
  error: { code: 'PGRST202', message: 'function not found' },
}

test('does not infer membership from all_account presence', async () => {
  const results: Record<string, QueryResult> = {
    all_account: { data: account, error: null },
    all_profile: { data: profile, error: null },
  }
  fromMock.mockImplementation((table: string) => queryFor(results[table]))
  rpcMock.mockResolvedValue({ data: [], error: null })

  await expect(getCachedProfileHeader('42')).resolves.toMatchObject({
    account_id: '42',
    has_archive: false,
    is_opted_in: false,
  })
  expect(rpcMock).toHaveBeenCalledWith(
    'directory_member_by_account_id',
    { p_account_id: '42' },
    { get: true },
  )
  // The membership flags never evaluate the whole directory view.
  expect(fromMock).not.toHaveBeenCalledWith('user_directory')
})

test('preserves authoritative uploader and opt-in flags', async () => {
  const results: Record<string, QueryResult> = {
    all_account: { data: account, error: null },
    all_profile: { data: profile, error: null },
  }
  fromMock.mockImplementation((table: string) => queryFor(results[table]))
  rpcMock.mockResolvedValue({
    data: [{ account_id: '42', has_archive: true, is_opted_in: true }],
    error: null,
  })

  await expect(getCachedProfileHeader('42')).resolves.toMatchObject({
    has_archive: true,
    is_opted_in: true,
  })
})

test('reads membership flags from the view while the lookup is not deployed', async () => {
  const results: Record<string, QueryResult> = {
    all_account: { data: account, error: null },
    all_profile: { data: profile, error: null },
    user_directory: {
      data: { has_archive: true, is_opted_in: false },
      error: null,
    },
  }
  fromMock.mockImplementation((table: string) => queryFor(results[table]))
  rpcMock.mockResolvedValue(missingFunction)

  await expect(getCachedProfileHeader('42')).resolves.toMatchObject({
    has_archive: true,
    is_opted_in: false,
  })
  expect(fromMock).toHaveBeenCalledWith('user_directory')
})

test('does not turn a membership read failure into cached non-membership', async () => {
  const membershipError = { code: '57014', message: 'membership unavailable' }
  const results: Record<string, QueryResult> = {
    all_account: { data: account, error: null },
    all_profile: { data: profile, error: null },
  }
  fromMock.mockImplementation((table: string) => queryFor(results[table]))
  rpcMock.mockResolvedValue({ data: null, error: membershipError })

  await expect(getCachedProfileHeader('42')).rejects.toBe(membershipError)
  expect(fromMock).not.toHaveBeenCalledWith('user_directory')
})

describe('resolvePublicProfileIdentity', () => {
  test('resolves a handle through the bounded live membership RPC', async () => {
    rpcMock.mockResolvedValue({
      data: [{ account_id: '42', username: 'alice' }],
      error: null,
    })

    await expect(resolvePublicProfileIdentity('Alice')).resolves.toEqual({
      accountId: '42',
      username: 'alice',
    })
    expect(rpcMock).toHaveBeenCalledWith(
      'directory_members_by_username',
      {
        p_usernames: ['alice'],
      },
      { get: true },
    )
    expect(fromMock).not.toHaveBeenCalled()
  })

  test('does not retry an ineligible handle through the slower directory view', async () => {
    rpcMock.mockResolvedValue({ data: [], error: null })

    await expect(resolvePublicProfileIdentity('Alice')).resolves.toBeNull()
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(fromMock).not.toHaveBeenCalled()
  })

  test('checks membership again on the next request and preserves literal underscores', async () => {
    rpcMock
      .mockResolvedValueOnce({
        data: [{ account_id: '42', username: 'alice_dev' }],
        error: null,
      })
      .mockResolvedValueOnce({ data: [], error: null })

    await expect(resolvePublicProfileIdentity('Alice_dev')).resolves.toEqual({
      accountId: '42',
      username: 'alice_dev',
    })
    await expect(resolvePublicProfileIdentity('Alice_dev')).resolves.toBeNull()
    expect(rpcMock).toHaveBeenCalledTimes(2)
    expect(rpcMock).toHaveBeenLastCalledWith(
      'directory_members_by_username',
      { p_usernames: ['alice_dev'] },
      { get: true },
    )
    expect(fromMock).not.toHaveBeenCalled()
  })

  test('resolves an account ID through the bounded per-account lookup', async () => {
    rpcMock.mockResolvedValue({
      data: [{ account_id: '42', username: 'alice' }],
      error: null,
    })

    await expect(resolvePublicProfileIdentity('42')).resolves.toEqual({
      accountId: '42',
      username: 'alice',
    })
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(rpcMock).toHaveBeenCalledWith(
      'directory_member_by_account_id',
      { p_account_id: '42' },
      { get: true },
    )
    expect(fromMock).not.toHaveBeenCalled()
  })

  test('returns null when the lookup finds no directory member, without retrying the view', async () => {
    rpcMock.mockResolvedValue({ data: [], error: null })

    await expect(resolvePublicProfileIdentity('42')).resolves.toBeNull()
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(fromMock).not.toHaveBeenCalled()
  })

  test('uses the previous identity RPC while the account lookup is not deployed', async () => {
    rpcMock.mockResolvedValueOnce(missingFunction).mockResolvedValueOnce({
      data: [{ account_id: '42', username: 'alice' }],
      error: null,
    })

    await expect(resolvePublicProfileIdentity('42')).resolves.toEqual({
      accountId: '42',
      username: 'alice',
    })
    expect(rpcMock).toHaveBeenLastCalledWith(
      'resolve_directory_identity',
      { identifier: '42' },
      { get: true },
    )
    expect(fromMock).not.toHaveBeenCalled()
  })

  test('falls back to the view when neither account RPC is deployed', async () => {
    rpcMock.mockResolvedValue(missingFunction)
    const query = queryFor({
      data: { account_id: '42', username: 'alice' },
      error: null,
    })
    fromMock.mockReturnValue(query)

    await expect(resolvePublicProfileIdentity('42')).resolves.toEqual({
      accountId: '42',
      username: 'alice',
    })
    expect(rpcMock).toHaveBeenCalledTimes(2)
    expect(query.eq).toHaveBeenCalledWith('account_id', '42')
  })

  test('propagates an account lookup error without falling back', async () => {
    const rpcError = { code: '57014', message: 'statement timeout' }
    rpcMock.mockResolvedValue({ data: null, error: rpcError })

    await expect(resolvePublicProfileIdentity('42')).rejects.toBe(rpcError)
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(fromMock).not.toHaveBeenCalled()
  })

  test('falls back to the directory view when the RPC is not deployed', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: 'PGRST202', message: 'function not found' },
    })
    const query = queryFor({
      data: { account_id: '42', username: 'alice' },
      error: null,
    })
    fromMock.mockReturnValue(query)

    await expect(resolvePublicProfileIdentity('alice')).resolves.toEqual({
      accountId: '42',
      username: 'alice',
    })
    expect(fromMock).toHaveBeenCalledWith('user_directory')
    expect(query.ilike).toHaveBeenCalledWith('username', 'alice')
  })

  test('propagates other RPC errors without falling back', async () => {
    const rpcError = { code: '57014', message: 'statement timeout' }
    rpcMock.mockResolvedValue({ data: null, error: rpcError })

    await expect(resolvePublicProfileIdentity('alice')).rejects.toBe(rpcError)
    expect(fromMock).not.toHaveBeenCalled()
  })

  test('keeps directory_id lookups on the view', async () => {
    const query = queryFor({
      data: { account_id: '42', username: 'alice' },
      error: null,
    })
    fromMock.mockReturnValue(query)

    await expect(resolvePublicProfileIdentity('archive:42')).resolves.toEqual({
      accountId: '42',
      username: 'alice',
    })
    expect(query.eq).toHaveBeenCalledWith('directory_id', 'archive:42')
    expect(rpcMock).not.toHaveBeenCalled()
  })
})
