/** @jest-environment jsdom */

import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import MobileNavigation from './MobileNavigation'
import { getMobileNav } from '@/lib/navigation'

let mockAudience = {
  isMember: false,
  isAdmin: false,
  askEnabled: false,
  askVisible: false,
  localPreview: null as 'admin' | 'signed-out' | null,
}

jest.mock('next/navigation', () => ({
  usePathname: () => '/unlisted/tpot-funding-case',
}))

jest.mock('@/lib/posthog', () => ({
  capturePostHogEvent: jest.fn(),
}))

jest.mock('@/components/NavigationAudience', () => ({
  useNavigationAudience: () => mockAudience,
}))

describe('MobileNavigation sidebar', () => {
  beforeEach(() => {
    mockAudience = {
      isMember: false,
      isAdmin: false,
      askEnabled: false,
      askVisible: false,
      localPreview: null,
    }
  })

  it('hides the Admin section and Unlisted posts link for non-admins', () => {
    render(<MobileNavigation entries={getMobileNav()} />)
    fireEvent.click(
      screen.getByRole('button', { name: 'Open navigation menu' }),
    )

    expect(screen.queryByRole('link', { name: 'Unlisted posts' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Admin dashboard' })).toBeNull()
  })

  it('shows Unlisted posts and Admin dashboard in the sidebar for admins', () => {
    mockAudience = {
      ...mockAudience,
      isMember: true,
      isAdmin: true,
    }
    render(<MobileNavigation entries={getMobileNav()} />)
    fireEvent.click(
      screen.getByRole('button', { name: 'Open navigation menu' }),
    )

    const unlisted = screen.getByRole('link', { name: 'Unlisted posts' })
    expect(unlisted).toHaveAttribute('href', '/admin/unlisted')
    expect(unlisted).toHaveAttribute('aria-current', 'page')
    expect(
      screen.getByRole('link', { name: 'Admin dashboard' }),
    ).toHaveAttribute('href', '/admin')
  })

  it('shows Unlisted posts in the sidebar during local admin preview', () => {
    mockAudience = {
      ...mockAudience,
      localPreview: 'admin',
    }
    render(<MobileNavigation entries={getMobileNav()} />)
    fireEvent.click(
      screen.getByRole('button', { name: 'Open navigation menu' }),
    )

    expect(
      screen.getByRole('link', { name: 'Unlisted posts' }),
    ).toHaveAttribute('href', '/admin/unlisted')
  })
})
