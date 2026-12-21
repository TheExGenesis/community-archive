import React from 'react'
import { render, screen } from '@testing-library/react'
import OptInPage from './page'
import { getOptInStatus, requireAuth } from '@/lib/auth-utils'
import { checkMemberEligibility } from '@/lib/memberEligibility'
import { isStagingOptInPreviewEnabled } from '@/lib/stagingOptInPreview'

jest.mock('@/lib/auth-utils', () => ({
  requireAuth: jest.fn(),
  getOptInStatus: jest.fn(),
}))
jest.mock('@/lib/memberEligibility', () => ({
  checkMemberEligibility: jest.fn(),
}))
jest.mock('@/lib/stagingOptInPreview', () => ({
  isStagingOptInPreviewEnabled: jest.fn(),
}))
jest.mock('@/components/OptInForm', () => ({
  __esModule: true,
  default: () => <div>Opt-in form</div>,
}))

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(requireAuth).mockResolvedValue({
    user: { id: 'member' },
  } as Awaited<ReturnType<typeof requireAuth>>)
  jest.mocked(isStagingOptInPreviewEnabled).mockReturnValue(false)
  jest.mocked(getOptInStatus).mockResolvedValue({ data: null, error: null })
  jest.mocked(checkMemberEligibility).mockResolvedValue({
    isMember: false,
    hasCompletedUpload: false,
    optedIn: false,
    optedOut: false,
    accountId: null,
    username: '',
  })
})

test('explains the bulletin requirement and preserves the destination through login', async () => {
  render(
    await OptInPage({
      searchParams: Promise.resolve({ redirect: '/bulletin' }),
    }),
  )
  expect(requireAuth).toHaveBeenCalledWith('/opt-in?redirect=/bulletin')
  expect(screen.getByText(/choose whether to opt in/i)).toBeInTheDocument()
  expect(
    screen.queryByRole('link', { name: /continue to the bulletin/i }),
  ).not.toBeInTheDocument()
})

test.each([true, false])(
  'only active membership offers the return link (isMember: %s)',
  async (isMember) => {
    jest.mocked(checkMemberEligibility).mockResolvedValue({
      isMember,
      hasCompletedUpload: false,
      optedIn: isMember,
      optedOut: !isMember,
      accountId: '42',
      username: 'member',
    })
    render(
      await OptInPage({
        searchParams: Promise.resolve({ redirect: '/bulletin' }),
      }),
    )
    const link = screen.queryByRole('link', {
      name: /continue to the bulletin/i,
    })
    if (!isMember) expect(link).not.toBeInTheDocument()
    else expect(link).toHaveAttribute('href', '/bulletin')
  },
)

test('offers the return link for archive uploaders even without an opt-in row', async () => {
  jest.mocked(checkMemberEligibility).mockResolvedValue({
    isMember: true,
    hasCompletedUpload: true,
    optedIn: false,
    optedOut: false,
    accountId: '42',
    username: 'member',
  })
  render(
    await OptInPage({
      searchParams: Promise.resolve({ redirect: '/explore' }),
    }),
  )
  expect(
    screen.getByRole('link', { name: /continue to explore/i }),
  ).toHaveAttribute('href', '/explore')
})

test.each([undefined, 'https://example.com', ['/bulletin']])(
  'ignores unrelated or malformed redirect destinations: %s',
  async (redirect) => {
    render(await OptInPage({ searchParams: Promise.resolve({ redirect }) }))
    expect(requireAuth).toHaveBeenCalledWith('/opt-in')
    expect(
      screen.queryByText(/the bulletin is available/i),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  },
)

test('mock opt-in never enables bulletin access', async () => {
  jest.mocked(isStagingOptInPreviewEnabled).mockReturnValue(true)
  render(
    await OptInPage({
      searchParams: Promise.resolve({
        redirect: '/bulletin',
        mockOptIn: '1',
      }),
    }),
  )
  expect(getOptInStatus).not.toHaveBeenCalled()
  expect(checkMemberEligibility).not.toHaveBeenCalled()
  expect(
    screen.queryByRole('link', { name: /continue to the bulletin/i }),
  ).not.toBeInTheDocument()
})
