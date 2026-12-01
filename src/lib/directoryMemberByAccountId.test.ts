import {
  isMissingFunctionError,
  readDirectoryMemberByAccountId,
} from './directoryMemberByAccountId'

const clientFor = (result: unknown) => {
  const rpc = jest.fn(async () => result)
  return { client: { rpc } as any, rpc }
}

test('reads one member with a GET so read-only public clients can use it', async () => {
  const member = { account_id: '42', username: 'alice', has_archive: true }
  const { client, rpc } = clientFor({ data: [member], error: null })

  await expect(readDirectoryMemberByAccountId(client, '42')).resolves.toEqual({
    member,
    missing: false,
    error: null,
  })
  expect(rpc).toHaveBeenCalledWith(
    'directory_member_by_account_id',
    { p_account_id: '42' },
    { get: true },
  )
})

test('reports a non-member as null, not as a missing function', async () => {
  const { client } = clientFor({ data: [], error: null })

  await expect(readDirectoryMemberByAccountId(client, '42')).resolves.toEqual({
    member: null,
    missing: false,
    error: null,
  })
})

test.each(['PGRST202', '42883'])(
  'flags an undeployed function (%s) so the caller can use the view',
  async (code) => {
    const { client } = clientFor({ data: null, error: { code } })

    await expect(readDirectoryMemberByAccountId(client, '42')).resolves.toEqual(
      { member: null, missing: true, error: null },
    )
    expect(isMissingFunctionError({ code })).toBe(true)
  },
)

test('returns every other error: a failed policy read is never a non-member', async () => {
  const error = { code: '57014', message: 'statement timeout' }
  const { client } = clientFor({ data: null, error })

  await expect(readDirectoryMemberByAccountId(client, '42')).resolves.toEqual({
    member: null,
    missing: false,
    error,
  })
})
