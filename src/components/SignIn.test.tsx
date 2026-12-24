import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import SignIn from './SignIn'

const push = jest.fn()
const signInWithOAuth = jest.fn()
const setView = jest.fn()
let mockSearchParams = new URLSearchParams()
let mockPreviewState = {
  enabled: false,
  view: 'actual' as 'actual' | 'signed-in' | 'signed-out',
  setView,
}
let mockUserMetadata: {
  provider_id: string | null
  user_name: string | null
  avatar_url: string | null
} | null = null

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => mockSearchParams,
}))
jest.mock('@/components/NavigationAudience', () => ({
  useNavigationAudience: () => ({ localPreview: null }),
}))
jest.mock('@/components/PreviewSession', () => ({
  usePreviewSession: () => mockPreviewState,
}))
jest.mock('@/hooks/useAuthAndArchive', () => ({
  useAuthAndArchive: () => ({ userMetadata: mockUserMetadata }),
}))
jest.mock('@/utils/supabase', () => ({
  createBrowserClient: () => ({
    auth: { signInWithOAuth },
  }),
}))

describe('SignIn in-app browser prompt', () => {
  const originalUa = navigator.userAgent
  const originalStagingFlag = process.env.NEXT_PUBLIC_ENABLE_STAGING_DEV_LOGIN
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const originalFetch = global.fetch

  beforeEach(() => {
    mockSearchParams = new URLSearchParams()
    mockPreviewState = { enabled: false, view: 'actual', setView }
    mockUserMetadata = null
    delete process.env.NEXT_PUBLIC_ENABLE_STAGING_DEV_LOGIN
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
  })

  afterEach(() => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: originalUa,
    })
    if (originalStagingFlag === undefined) {
      delete process.env.NEXT_PUBLIC_ENABLE_STAGING_DEV_LOGIN
    } else {
      process.env.NEXT_PUBLIC_ENABLE_STAGING_DEV_LOGIN = originalStagingFlag
    }
    if (originalSupabaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl
    }
    global.fetch = originalFetch
    jest.clearAllMocks()
  })

  it('shows Open in Safari notice on fullPage inside Twitter for iPhone', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/24C5058a Twitter for iPhone/12.49',
    })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    render(<SignIn fullPage />)

    expect(
      await screen.findByText('Open in Safari to sign in with X'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Try signing in here anyway' }),
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: /Copy link for Safari/i }),
    )
    await screen.findByRole('button', {
      name: /Link copied — paste in Safari/i,
    })
    expect(writeText).toHaveBeenCalledWith(window.location.href)
  })

  it('does not show Open in Safari notice in standalone iOS Safari', () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6.1 Mobile/15E148 Safari/604.1',
    })

    render(<SignIn fullPage />)

    expect(
      screen.queryByText('Open in Safari to sign in with X'),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Sign in/i }),
    ).toBeInTheDocument()
  })

  it('keeps dev/staging admin login available on /login even when Preview view is simulated signed-in', async () => {
    process.env.NEXT_PUBLIC_ENABLE_STAGING_DEV_LOGIN = 'true'
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://staging-example.supabase.co'
    mockSearchParams = new URLSearchParams('redirect=/admin/unlisted')
    mockPreviewState = { enabled: true, view: 'signed-in', setView }
    mockUserMetadata = {
      user_name: 'preview_user',
      provider_id: null,
      avatar_url: null,
    }
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    })
    global.fetch = fetchMock as typeof fetch

    render(<SignIn fullPage />)

    const picker = screen.getByRole('combobox', {
      name: /Pick dev or staging user/i,
    })
    expect(picker).toHaveValue('xiq_dev')
    expect(
      screen.getByText(/Preview view is set to simulated sign-in/i),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Sign in as XIQ Dev' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/auth/dev-login',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            username: 'xiq_dev',
            providerId: 'mock_xiq',
            displayName: 'XIQ Dev',
          }),
        }),
      )
    })
    expect(setView).toHaveBeenCalledWith('actual')
    expect(push).not.toHaveBeenCalled()
  })

  it('defaults dev/staging login to numeric demo_owner when redirecting to /me/saved', async () => {
    process.env.NEXT_PUBLIC_ENABLE_STAGING_DEV_LOGIN = 'true'
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
    mockSearchParams = new URLSearchParams('redirect=/me/saved')
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    })
    global.fetch = fetchMock as typeof fetch

    render(<SignIn fullPage />)

    const picker = screen.getByRole('combobox', {
      name: /Pick dev or staging user/i,
    })
    expect(picker).toHaveValue('demo_owner')

    fireEvent.click(
      screen.getByRole('button', { name: 'Sign in as Demo Owner' }),
    )

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/auth/dev-login',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            username: 'demo_owner',
            providerId: '111',
            displayName: 'Demo Owner',
          }),
        }),
      )
    })
  })

  it('never exposes dev/staging user picker against the production Supabase host', () => {
    process.env.NEXT_PUBLIC_ENABLE_STAGING_DEV_LOGIN = 'true'
    process.env.NEXT_PUBLIC_SUPABASE_URL =
      'https://fabxmporizzqflnftavs.supabase.co'
    mockSearchParams = new URLSearchParams('redirect=/admin/unlisted')

    render(<SignIn fullPage />)

    expect(
      screen.queryByRole('combobox', { name: /Pick dev or staging user/i }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Sign in/i }),
    ).toBeInTheDocument()
  })
})
