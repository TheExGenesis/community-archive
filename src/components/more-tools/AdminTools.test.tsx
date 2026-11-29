/** @jest-environment jsdom */

import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import MoreToolsPage from '@/app/more-tools/page'
import { useNavigationAudience } from '@/components/NavigationAudience'

jest.mock('@/components/NavigationAudience', () => ({
  useNavigationAudience: jest.fn(),
}))

const viewAs = (isAdmin: boolean) =>
  (useNavigationAudience as jest.Mock).mockReturnValue({ isAdmin })

describe('More tools page', () => {
  it('lists the admin tools for admins', () => {
    viewAs(true)
    render(<MoreToolsPage />)
    expect(screen.getByRole('link', { name: /Warm paths/ })).toHaveAttribute(
      'href',
      '/tools/warm-paths',
    )
    expect(
      screen.getByRole('link', { name: /Forecast track record/ }),
    ).toHaveAttribute('href', '/tools/forecast-track-record')
  })

  it('hides them from everyone else', () => {
    viewAs(false)
    render(<MoreToolsPage />)
    expect(screen.getByRole('link', { name: /Strands/ })).toBeInTheDocument()
    expect(screen.queryByText('Admin tools')).toBeNull()
    expect(screen.queryByRole('link', { name: /Warm paths/ })).toBeNull()
  })
})
