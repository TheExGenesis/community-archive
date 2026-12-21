import React from 'react'
import { render, screen } from '@testing-library/react'

const mockVisible = jest.fn()
const mockViewer = jest.fn()
const mockSharedRuns = jest.fn()
const mockEnabled = jest.fn()

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
}))
jest.mock('@/components/agentSearch/AgentSearch', () => ({
  __esModule: true,
  default: () => <div>AgentSearch mock</div>,
}))
jest.mock('@/lib/agentSearch/visibility', () => ({
  agentSearchVisible: () => mockVisible(),
}))
jest.mock('@/lib/agentSearch/eligibility', () => ({
  getAgentSearchViewer: () => mockViewer(),
}))
jest.mock('@/lib/agentSearch/sharedConversation', () => ({
  sharedConversationRuns: (...args: unknown[]) => mockSharedRuns(...args),
}))
jest.mock('@/lib/agentSearch/enabled', () => ({
  agentSearchEnabled: () => mockEnabled(),
}))

import AskTheArchivePage from './page'

describe('AskTheArchivePage', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockVisible.mockResolvedValue(true)
    mockEnabled.mockReturnValue(true)
    mockSharedRuns.mockResolvedValue(null)
  })

  test('directs signed-in non-members to opt in and preserves their search handoff', async () => {
    mockViewer.mockResolvedValue({ ok: false, reason: 'not_eligible' })

    render(
      await AskTheArchivePage({
        searchParams: Promise.resolve({ q: 'epistemics' }),
      }),
    )

    expect(
      screen.getByText(
        /members who have opted in or uploaded their Twitter archive/i,
      ),
    ).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Opt in to the archive' }),
    ).toHaveAttribute(
      'href',
      `/opt-in?redirect=${encodeURIComponent('/search/ask?q=epistemics')}`,
    )
    expect(
      screen.getByRole('link', { name: 'upload your archive' }),
    ).toHaveAttribute('href', '/#upload-archive')
  })

  test('renders AgentSearch for eligible members', async () => {
    mockViewer.mockResolvedValue({
      ok: true,
      viewer: { accountId: '42', userId: 'u1', preview: false },
    })

    render(await AskTheArchivePage({ searchParams: Promise.resolve({}) }))

    expect(screen.getByText('AgentSearch mock')).toBeVisible()
  })
})
