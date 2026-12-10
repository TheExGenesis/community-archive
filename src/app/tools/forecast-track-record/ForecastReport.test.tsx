/** @jest-environment jsdom */

import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ForecastReportData } from '@/lib/forecastTrackRecord/report'
import { captureProductAction } from '@/lib/productAnalytics'
import ForecastReport from './ForecastReport'

jest.mock('@/lib/productAnalytics', () => ({ captureProductAction: jest.fn() }))

const score = (author: string, n: number) => ({
  author,
  points: 1,
  hits: n,
  n,
  hit_rate: 1,
  hit_rate_80ci: [0.5, 1] as [number, number],
  mean_brier: 0.1,
  skill: 0.2,
})

const report: ForecastReportData = {
  as_of: '2026-11-14',
  rank_min_n: 5,
  funnel: { 'Deadline passed': 1234, 'Judged forecasts shown': 5 },
  method: { claims: '5 recovered', scored: 3 },
  words: [{ word: 'likely', n: 4, came_true: 3, rate: 0.75, survey: [0.7] }],
  authors: [score('alice', 6), score('bob', 1)],
  claims: [
    {
      id: 'hostile',
      tid: '1',
      a: 'alice',
      out: 'yes',
      posted: '2020-01-01',
      claim: '<img src=x onerror=alert(1)> will happen',
      psrc: 'estimated, not original',
      p: 0.8,
      ev: 'javascript:alert(1)',
      text: '</script><script>alert(2)</script>',
    },
    ...Array.from({ length: 60 }, (_, i) => ({
      id: `b${i}`,
      a: 'bob',
      out: 'no',
      posted: '2021-01-01',
      claim: `Bob claim ${i}`,
      ev: 'https://example.com/evidence',
    })),
  ],
}

const respond = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body }) as Response
const fetchMock = jest.fn()

beforeEach(() => {
  jest.clearAllMocks()
  fetchMock.mockReset()
  global.fetch = fetchMock
  Element.prototype.scrollIntoView = jest.fn()
})

describe('ForecastReport', () => {
  it('shows the report, with stored text as text and only safe links', async () => {
    fetchMock.mockResolvedValue(respond(report))
    const { container } = render(<ForecastReport />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(
      await screen.findByText('<img src=x onerror=alert(1)> will happen'),
    ).toBeInTheDocument()
    expect(fetchMock.mock.calls[0][0]).toBe('/tools/forecast-track-record/data')
    expect(container.querySelector('img, script')).toBeNull()
    expect(container.querySelector('a[href^="javascript"]')).toBeNull()
    expect(screen.getByText(/estimated, not original/)).toBeInTheDocument()
    expect(screen.getByText('1,234')).toBeInTheDocument()
    expect(
      screen.getByRole('img', { name: /likely 75% of 4/ }),
    ).toBeInTheDocument()
    expect(screen.getByText(/Provisional: fewer than 5/)).toBeInTheDocument()
  })

  it('pages the list, filters it and shows one author', async () => {
    fetchMock.mockResolvedValue(respond(report))
    render(<ForecastReport />)
    const more = await screen.findByRole('button', { name: /Show more/ })
    expect(more).toHaveTextContent('11 left')
    expect(screen.queryByText('Bob claim 59')).toBeNull()
    fireEvent.click(more)
    expect(screen.getByText('Bob claim 59')).toBeInTheDocument()

    const table = screen.getByRole('table')
    fireEvent.click(within(table).getByRole('button', { name: /@alice/ }))
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
    expect(
      screen.getByRole('heading', { name: 'Forecasts (1)' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '@alice' })).toHaveAttribute(
      'href',
      '/user/alice',
    )
    fireEvent.click(screen.getByRole('button', { name: /Clear author/ }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Outcome' }), {
      target: { value: 'no' },
    })
    expect(
      screen.getByRole('heading', { name: 'Forecasts (60)' }),
    ).toBeInTheDocument()

    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'bob claim 7' },
    })
    expect(
      await screen.findByRole('heading', { name: 'Forecasts (1)' }),
    ).toBeInTheDocument()
    // Analytics gets the action only, never names or search text.
    for (const call of (captureProductAction as jest.Mock).mock.calls)
      expect(JSON.stringify(call)).not.toMatch(/alice|bob/i)
  })

  it('sorts the leaderboard with ranked authors first', async () => {
    fetchMock.mockResolvedValue(respond(report))
    render(<ForecastReport />)
    const table = await screen.findByRole('table')
    const header = within(table).getByRole('columnheader', { name: /Author/ })
    const button = within(header).getByRole('button')
    fireEvent.click(button)
    fireEvent.click(button)
    expect(header).toHaveAttribute('aria-sort', 'descending')
    expect(
      within(table)
        .getAllByRole('button', { name: /@/ })
        .map((b) => b.textContent),
    ).toEqual([
      expect.stringContaining('@alice'),
      expect.stringContaining('@bob'),
    ])
  })

  it('explains an empty store and a failed load', async () => {
    fetchMock.mockResolvedValueOnce(respond(null))
    const first = render(<ForecastReport />)
    expect(
      await screen.findByText(/No run has been uploaded/),
    ).toBeInTheDocument()
    first.unmount()

    fetchMock.mockResolvedValueOnce(respond({}, 503))
    const second = render(<ForecastReport />)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'could not be loaded',
    )
    second.unmount()

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<ForecastReport />)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'could not be loaded',
    )
    fetchMock.mockResolvedValueOnce(respond(report))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('table')).toBeInTheDocument()
  })
})
