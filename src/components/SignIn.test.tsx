import { fireEvent, render, screen } from '@testing-library/react'
import SignIn from './SignIn'

const push = jest.fn()
const signInWithOAuth = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(),
}))
jest.mock('@/components/NavigationAudience', () => ({
  useNavigationAudience: () => ({ localPreview: null }),
}))
jest.mock('@/components/PreviewSession', () => ({
  usePreviewSession: () => ({ enabled: false, setView: jest.fn() }),
}))
jest.mock('@/hooks/useAuthAndArchive', () => ({
  useAuthAndArchive: () => ({ userMetadata: null }),
}))
jest.mock('@/utils/supabase', () => ({
  createBrowserClient: () => ({
    auth: { signInWithOAuth },
  }),
}))

describe('SignIn in-app browser prompt', () => {
  const originalUa = navigator.userAgent

  afterEach(() => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: originalUa,
    })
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
})
