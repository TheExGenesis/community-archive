import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ProfileContent from './ProfileContent'
import { deleteArchive } from '@/lib/db_insert'

const mockSearchOwnTweets = jest.fn()
jest.mock('@/app/settings/tweet-actions', () => ({
  searchOwnTweets: (...args: unknown[]) => mockSearchOwnTweets(...args),
}))

const mockFetch = jest.fn()
const originalFetch = global.fetch
const mockLogInsert = jest.fn().mockResolvedValue({ error: null })
const mockRpc = jest.fn()
const mockUpdateDownloadArchiveVisibility = jest.fn()
const mockRefresh = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}))

const mockStorageFrom = jest.fn()

jest.mock('@/utils/supabase', () => ({
  createBrowserClient: () => ({
    from: () => ({ insert: mockLogInsert }),
    rpc: mockRpc,
    storage: { from: mockStorageFrom },
  }),
}))

jest.mock('@/lib/db_insert', () => ({
  deleteArchive: jest.fn(),
}))

jest.mock('@/lib/posthog', () => ({
  capturePostHogEvent: jest.fn(),
}))

jest.mock('@/app/user/[account_id]/actions', () => ({
  updateDownloadArchiveVisibility: (...args: unknown[]) =>
    mockUpdateDownloadArchiveVisibility(...args),
}))

// user_metadata is client-writable; the component must act on the Twitter
// identity instead.
const user = {
  id: 'auth-user-123',
  user_metadata: {
    user_name: 'victim',
    provider_id: '999',
  },
  app_metadata: {},
  identities: [
    {
      id: '123',
      provider: 'twitter',
      identity_data: { provider_id: '123', user_name: 'ExampleUser' },
    },
  ],
} as any

describe('ProfileContent opt-in preference', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = mockFetch
    mockUpdateDownloadArchiveVisibility.mockResolvedValue({ ok: true })
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  it.each([
    ['  Less time online  ', 'Less time online'],
    ['', 'User explicitly opted out via profile settings'],
  ])(
    'accepts an optional opt-out reason %j without deleting data',
    async (reason, expected) => {
      mockFetch.mockResolvedValueOnce(new Response('{}', { status: 200 }))
      render(
        <ProfileContent user={user} initialOptInData={null} archives={[]} />,
      )
      fireEvent.click(screen.getByRole('switch', { name: /explicit opt-out/i }))
      const input = screen.getByRole('textbox', {
        name: /why are you opting out/i,
      })
      expect(input).toHaveAttribute('maxLength', '1000')
      fireEvent.change(input, { target: { value: reason } })
      fireEvent.click(screen.getByRole('button', { name: 'Opt out only' }))
      await screen.findByText('Added to explicit opt-out list')
      expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toMatchObject({
        username: 'exampleuser',
        optedIn: false,
        explicitOptOut: true,
        optOutReason: expected,
      })
      expect(mockRpc).not.toHaveBeenCalled()
    },
  )

  it('preserves an optional reason after a failed opt-out so the user can retry', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Please retry' }), { status: 500 }),
    )
    render(<ProfileContent user={user} initialOptInData={null} archives={[]} />)
    fireEvent.click(screen.getByRole('switch', { name: /explicit opt-out/i }))
    const input = screen.getByRole('textbox', {
      name: /why are you opting out/i,
    })
    fireEvent.change(input, { target: { value: 'My reason' } })
    fireEvent.click(screen.getByRole('button', { name: 'Opt out only' }))
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Opt out only' }),
      ).toBeEnabled(),
    )
    expect(input).toHaveValue('My reason')
    mockFetch.mockResolvedValueOnce(new Response('{}', { status: 200 }))
    fireEvent.click(screen.getByRole('button', { name: 'Opt out only' }))
    await screen.findByText('Added to explicit opt-out list')
    expect(JSON.parse(mockFetch.mock.calls[1][1].body).optOutReason).toBe(
      'My reason',
    )
  })

  it('shows retry timing and preserves the prior state after a 429', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Too Many Requests' }), {
        status: 429,
        headers: { 'Retry-After': '60' },
      }),
    )

    render(<ProfileContent user={user} initialOptInData={null} archives={[]} />)

    const optInSwitch = screen.getByRole('switch', {
      name: /opt-in to tweet streaming/i,
    })
    fireEvent.click(optInSwitch)
    fireEvent.click(await screen.findByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Opt in' }))

    expect(
      await screen.findAllByText(
        'Too many requests. Please wait 1 minute and try again.',
      ),
    ).not.toHaveLength(0)
    expect(optInSwitch).not.toBeChecked()
    await waitFor(() => expect(optInSwitch).toBeEnabled())
  })

  it('allows only one opt-in mutation while the request is in flight', async () => {
    let resolveRequest: (response: Response) => void = () => undefined
    mockFetch.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveRequest = resolve
        }),
    )

    render(<ProfileContent user={user} initialOptInData={null} archives={[]} />)

    const optInSwitch = screen.getByRole('switch', {
      name: /opt-in to tweet streaming/i,
    })
    fireEvent.click(optInSwitch)
    fireEvent.click(await screen.findByRole('checkbox'))
    const confirmButton = screen.getByRole('button', { name: 'Opt in' })
    fireEvent.click(confirmButton)
    fireEvent.click(confirmButton)

    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(optInSwitch).toBeDisabled()

    resolveRequest(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    )

    await waitFor(() => expect(optInSwitch).toBeChecked())
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('shows Download Archive by default and lets the owner hide it', async () => {
    render(
      <ProfileContent
        user={user}
        accountId="42"
        initialOptInData={null}
        archives={[]}
      />,
    )

    const visibilitySwitch = screen.getByRole('switch', {
      name: /show download archive/i,
    })
    expect(visibilitySwitch).toBeChecked()

    fireEvent.click(visibilitySwitch)

    await waitFor(() =>
      expect(mockUpdateDownloadArchiveVisibility).toHaveBeenCalledWith(
        '42',
        false,
      ),
    )
    expect(visibilitySwitch).not.toBeChecked()
    expect(
      screen.getByText('Download Archive is hidden from your public profile'),
    ).toBeVisible()
  })

  it('deletes all data for the Twitter identity account, not user_metadata', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response('{"removed":1}', { status: 200 }),
    )
    render(<ProfileContent user={user} initialOptInData={null} archives={[]} />)

    const interaction = userEvent.setup()
    await interaction.click(screen.getByRole('tab', { name: 'My Archives' }))
    await interaction.click(
      screen.getByRole('button', { name: /delete all your data/i }),
    )
    await interaction.click(
      screen.getByRole('button', { name: 'Delete data only' }),
    )

    await screen.findByText('All data deleted successfully')
    expect(deleteArchive).toHaveBeenCalledWith(expect.anything(), '123')
    // The server derives the storage folder from the session; the browser
    // neither names it nor touches Storage.
    expect(mockFetch).toHaveBeenCalledWith('/api/archive', { method: 'DELETE' })
    expect(mockStorageFrom).not.toHaveBeenCalled()
    expect(mockLogInsert).toHaveBeenCalledWith(
      expect.objectContaining({ account_id: '123' }),
    )
  })

  it('offers opting out from the Delete All Your Data dialog', async () => {
    mockFetch
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{"removed":1}', { status: 200 }))
    render(<ProfileContent user={user} initialOptInData={null} archives={[]} />)

    const interaction = userEvent.setup()
    await interaction.click(screen.getByRole('tab', { name: 'My Archives' }))
    await interaction.click(
      screen.getByRole('button', { name: /delete all your data/i }),
    )
    expect(
      screen.getByText(/do you also want to opt out of future collection/i),
    ).toBeVisible()
    await interaction.click(
      screen.getByRole('button', { name: 'Delete & opt out' }),
    )

    await screen.findByText('Data deleted and added to explicit opt-out list')
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toMatchObject({
      username: 'exampleuser',
      optedIn: false,
      explicitOptOut: true,
    })
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/api/archive', {
      method: 'DELETE',
    })
    expect(mockLogInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        account_id: '123',
        action_type: 'opt_out_and_delete',
      }),
    )
  })

  it('lets the owner permanently delete one of their tweets', async () => {
    const interaction = userEvent.setup()
    jest.spyOn(window, 'confirm').mockReturnValue(true)
    mockRpc.mockResolvedValue({
      data: [{ deleted_tweets: 1 }],
      error: null,
    })

    render(
      <ProfileContent
        user={user}
        accountId="123"
        initialOptInData={null}
        archives={[]}
        initialTweets={[
          {
            tweet_id: '1234567890',
            created_at: '2026-08-15T00:00:00.000Z',
            full_text: 'A tweet I can remove',
            favorite_count: 3,
            retweet_count: 1,
          },
        ]}
      />,
    )

    await interaction.click(screen.getByRole('tab', { name: 'My Tweets' }))
    await interaction.click(
      screen.getByRole('button', { name: 'Delete tweet 1234567890' }),
    )

    await waitFor(() =>
      expect(mockRpc).toHaveBeenCalledWith('delete_own_tweets', {
        p_tweet_ids: ['1234567890'],
      }),
    )
    expect(await screen.findByText('Tweet deleted permanently')).toBeVisible()
    expect(screen.queryByText('A tweet I can remove')).not.toBeInTheDocument()
  })

  it.each([
    [200, { deleted: true, file: 'removed' }, 'Archive deleted successfully'],
    [
      500,
      {
        error: 'Archive deleted, but its raw archive file could not be removed',
        archiveDeleted: true,
      },
      'Archive deleted, but its raw archive file could not be removed',
    ],
  ])(
    'deletes one archive and its raw file through the server (HTTP %i)',
    async (status, body, message) => {
      const interaction = userEvent.setup()
      jest.spyOn(window, 'confirm').mockReturnValue(true)
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify(body), { status }),
      )

      render(
        <ProfileContent
          user={user}
          initialOptInData={null}
          archives={[
            {
              id: 42,
              created_at: '2026-10-01T00:00:00.000Z',
              accounts: { username: 'ExampleUser', num_tweets: 3 },
            },
          ]}
        />,
      )

      await interaction.click(screen.getByRole('tab', { name: 'My Archives' }))
      await interaction.click(screen.getByRole('button', { name: 'Delete' }))

      expect(await screen.findByText(message)).toBeVisible()
      expect(mockFetch).toHaveBeenCalledWith('/api/archive-uploads/42', {
        method: 'DELETE',
      })
      expect(mockRpc).not.toHaveBeenCalled()
      expect(mockRefresh).toHaveBeenCalled()
    },
  )
})

test('loads tweets only when the tab is opened, with retry instead of an empty result on failure', async () => {
  mockSearchOwnTweets
    .mockRejectedValueOnce(new Error('temporary'))
    .mockResolvedValueOnce({
      tweets: [
        {
          tweet_id: '10',
          created_at: '2026-09-06T00:00:00Z',
          full_text: 'My lazy-loaded tweet',
          favorite_count: 0,
          retweet_count: 0,
        },
      ],
      hasMore: false,
    })
  render(<ProfileContent user={user} initialOptInData={null} archives={[]} />)
  expect(mockSearchOwnTweets).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('tab', { name: 'My Tweets' }))
  expect(
    await screen.findByRole('button', { name: 'Retry loading tweets' }),
  ).toBeVisible()
  expect(
    screen.queryByText('No archived tweets found.'),
  ).not.toBeInTheDocument()
  await userEvent.click(
    screen.getByRole('button', { name: 'Retry loading tweets' }),
  )
  expect(await screen.findByText('My lazy-loaded tweet')).toBeVisible()
  await userEvent.click(screen.getByRole('tab', { name: 'Privacy Settings' }))
  await userEvent.click(screen.getByRole('tab', { name: 'My Tweets' }))
  expect(screen.getByText('My lazy-loaded tweet')).toBeVisible()
  expect(mockSearchOwnTweets).toHaveBeenCalledTimes(2)
})

test('searches with a cleanup pattern and bulk-deletes the selected matches', async () => {
  const interaction = userEvent.setup()
  jest.spyOn(window, 'confirm').mockReturnValue(true)
  const match = (id: string) => ({
    tweet_id: id,
    created_at: '2016-01-01T00:00:00Z',
    full_text: `damn tweet ${id}`,
    favorite_count: 0,
    retweet_count: 0,
  })
  mockSearchOwnTweets
    .mockResolvedValueOnce({ tweets: [], hasMore: false })
    .mockResolvedValueOnce({ tweets: [match('1'), match('2')], hasMore: true })
    .mockResolvedValueOnce({ tweets: [match('3')], hasMore: false })
  mockRpc.mockResolvedValue({ data: [{ deleted_tweets: 3 }], error: null })
  render(<ProfileContent user={user} initialOptInData={null} archives={[]} />)
  await interaction.click(screen.getByRole('tab', { name: 'My Tweets' }))
  expect(await screen.findByText('No archived tweets found.')).toBeVisible()

  await interaction.click(screen.getByRole('button', { name: 'Swearing' }))
  expect(mockSearchOwnTweets).toHaveBeenLastCalledWith(
    expect.objectContaining({
      query: expect.stringContaining('fuck or shit'),
      offset: 0,
    }),
  )
  expect(await screen.findByText('damn tweet 2')).toBeVisible()
  await interaction.click(screen.getByRole('button', { name: 'Load more' }))
  expect(mockSearchOwnTweets).toHaveBeenLastCalledWith(
    expect.objectContaining({ offset: 2 }),
  )
  expect(await screen.findByText('damn tweet 3')).toBeVisible()

  await interaction.click(
    screen.getByRole('checkbox', { name: 'Select all shown tweets' }),
  )
  await interaction.click(
    screen.getByRole('button', { name: /Delete selected \(3\)/ }),
  )
  await waitFor(() =>
    expect(mockRpc).toHaveBeenCalledWith('delete_own_tweets', {
      p_tweet_ids: ['1', '2', '3'],
    }),
  )
  expect(await screen.findByText('3 tweets deleted permanently')).toBeVisible()
  expect(screen.queryByText('damn tweet 1')).not.toBeInTheDocument()
})

test('pages by the gateway offset, steps back after a deletion and drops overlap', async () => {
  const interaction = userEvent.setup()
  jest.spyOn(window, 'confirm').mockReturnValue(true)
  const row = (id: string) => ({
    tweet_id: id,
    created_at: '2016-01-01T00:00:00Z',
    full_text: `paged tweet ${id}`,
    favorite_count: 0,
    retweet_count: 0,
  })
  // Page one read 3 rows but one was hidden as already deleted.
  mockSearchOwnTweets
    .mockResolvedValueOnce({
      tweets: [row('9'), row('8')],
      hasMore: true,
      nextOffset: 3,
    })
    .mockResolvedValueOnce({
      tweets: [row('8'), row('6')],
      hasMore: false,
      nextOffset: 5,
    })
  mockRpc.mockResolvedValue({ data: [{ deleted_tweets: 1 }], error: null })
  render(<ProfileContent user={user} initialOptInData={null} archives={[]} />)
  await interaction.click(screen.getByRole('tab', { name: 'My Tweets' }))
  expect(await screen.findByText('paged tweet 9')).toBeVisible()

  await interaction.click(screen.getByRole('button', { name: 'Delete tweet 9' }))
  await waitFor(() =>
    expect(mockRpc).toHaveBeenCalledWith('delete_own_tweets', {
      p_tweet_ids: ['9'],
    }),
  )
  await waitFor(() =>
    expect(screen.queryByText('paged tweet 9')).not.toBeInTheDocument(),
  )

  await interaction.click(screen.getByRole('button', { name: 'Load more' }))
  expect(mockSearchOwnTweets).toHaveBeenLastCalledWith(
    expect.objectContaining({ offset: 2 }),
  )
  expect(await screen.findByText('paged tweet 6')).toBeVisible()
  expect(screen.getAllByText('paged tweet 8')).toHaveLength(1)
})

test('free-text search sends the query with the chosen filters', async () => {
  mockSearchOwnTweets.mockResolvedValue({ tweets: [], hasMore: false })
  render(<ProfileContent user={user} initialOptInData={null} archives={[]} />)
  await userEvent.click(screen.getByRole('tab', { name: 'My Tweets' }))
  fireEvent.change(screen.getByRole('combobox', { name: 'Tweet type' }), {
    target: { value: 'replies' },
  })
  await userEvent.type(
    screen.getByRole('searchbox', { name: 'Search your tweets' }),
    '"hot take"{enter}',
  )
  await waitFor(() =>
    expect(mockSearchOwnTweets).toHaveBeenLastCalledWith({
      query: '"hot take"',
      kind: 'replies',
      olderThanYears: 0,
      sort: 'newest',
      offset: 0,
    }),
  )
  expect(await screen.findByText('No tweets match this search.')).toBeVisible()
})

describe('ProfileContent data deletion', () => {
  const archiveDelete = ['/api/archive', { method: 'DELETE' }]

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = mockFetch
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  const deleteAllYourData = async () => {
    render(<ProfileContent user={user} initialOptInData={null} archives={[]} />)
    await userEvent.click(screen.getByRole('tab', { name: 'My Archives' }))
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete All Your Data' }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete data only' }),
    )
  }

  it('Delete All Your Data deletes the rows, then every archive file', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response('{"removed":3}', { status: 200 }),
    )

    await deleteAllYourData()

    expect(
      await screen.findByText('All data deleted successfully'),
    ).toBeVisible()
    expect(deleteArchive).toHaveBeenCalledWith(expect.anything(), '123')
    expect(mockFetch.mock.calls).toEqual([archiveDelete])
    expect(jest.mocked(deleteArchive).mock.invocationCallOrder[0]).toBeLessThan(
      mockFetch.mock.invocationCallOrder[0],
    )
  })

  it('Delete All Your Data reports archive files that were not deleted', async () => {
    mockFetch.mockResolvedValueOnce(
      new Response('{"error":"Failed to delete archive files"}', {
        status: 500,
      }),
    )

    await deleteAllYourData()

    expect(
      await screen.findByText('Failed to delete archive files'),
    ).toBeVisible()
    expect(
      screen.queryByText('All data deleted successfully'),
    ).not.toBeInTheDocument()
  })

  const optOutAndDelete = async () => {
    render(<ProfileContent user={user} initialOptInData={null} archives={[]} />)
    fireEvent.click(screen.getByRole('switch', { name: /explicit opt-out/i }))
    fireEvent.click(
      screen.getByRole('button', { name: 'Opt out and delete everything' }),
    )
  }

  it('opt out and delete saves the opt-out before deleting archive files', async () => {
    mockFetch
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{"removed":2}', { status: 200 }))

    await optOutAndDelete()

    expect(
      await screen.findByText(
        'Data deleted and added to explicit opt-out list',
      ),
    ).toBeVisible()
    expect(mockFetch.mock.calls[0][0]).toBe('/api/opt-in')
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toMatchObject({
      explicitOptOut: true,
    })
    expect(mockFetch.mock.calls[1]).toEqual(archiveDelete)
  })

  it('opt out and delete reports archive files that were not deleted', async () => {
    mockFetch
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(
        new Response('{"error":"Failed to delete archive files"}', {
          status: 500,
        }),
      )

    await optOutAndDelete()

    expect(
      await screen.findByText(
        'Opt-out saved and scraping blocked, but data deletion failed: Failed to delete archive files',
      ),
    ).toBeVisible()
  })
})
