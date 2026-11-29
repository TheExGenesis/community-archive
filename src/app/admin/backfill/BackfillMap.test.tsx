/** @jest-environment jsdom */

import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { BackfillMapGrid } from '@/lib/backfillMap'
import { buildBackfillView } from '@/lib/backfillProgress'
import { account, snapshot } from '@/lib/backfillProgress.fixtures'
import { captureProductAction } from '@/lib/productAnalytics'
import BackfillMap from './BackfillMap'

jest.mock('@/lib/productAnalytics', () => ({ captureProductAction: jest.fn() }))
jest.mock('next-themes', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}))

const grid: BackfillMapGrid = {
  radius: 1,
  cells: [
    { x: 0, y: 0, region: 0 },
    { x: 1.732, y: 0, region: 0 },
    { x: 3.464, y: 0, region: 0 },
  ],
  regions: [{ id: 0, name: 'Test region', short: 'Test', x: 0, y: 0 }],
}
const rows = buildBackfillView(
  snapshot([
    account('1', { username: 'alice' }),
    account('2', {
      username: 'bob',
      nightly: { last_refresh_at: null, waiting_full_timeline: true },
    }),
    account('3', { username: 'carol', profile_tweets: null }),
  ]),
  { generatedAt: '2026-11-27T15:30:00Z', counts: { '1': 250, '2': 900 } },
).rows

beforeEach(() => {
  jest.mocked(captureProductAction).mockClear()
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.matchMedia = jest.fn().mockReturnValue({ matches: true })
  // The canvas is decoration here; everything asserted is text.
  HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue(null)
})

const onShowInTable = jest.fn()
const renderMap = (visible = rows) =>
  render(
    <BackfillMap
      rows={visible}
      grid={grid}
      placements={{ '1': 0, '2': 1 }}
      snapshotAt="2026-11-27T15:40:00Z"
      countsAt="2026-11-27T15:30:00Z"
      onShowInTable={onShowInTable}
    />,
  )

test('says how many are placed and lists everyone else', () => {
  renderMap()
  expect(screen.getByText('2 of 3 members placed')).toBeInTheDocument()
  const list = screen.getByRole('region', { name: 'Not on the map' })
  expect(list).toHaveTextContent('Not on the map: 1 members')
  expect(within(list).getByRole('link', { name: '@carol' })).toHaveAttribute(
    'href',
    '/user/3',
  )
  expect(list).toHaveTextContent('1 without a figure')
})

test('works by keyboard: read a cell, open it, show it in the table', () => {
  renderMap()
  const map = screen.getByRole('application')
  fireEvent.keyDown(map, { key: 'ArrowRight' })
  expect(screen.getByRole('status')).toHaveTextContent('Test region · cell 0')
  expect(screen.getByRole('status')).toHaveTextContent('25.0% overall')
  fireEvent.keyDown(map, { key: 'ArrowRight' })
  expect(screen.getByRole('status')).toHaveTextContent('Test region · cell 1')
  expect(screen.getByRole('status')).toHaveTextContent(
    '1 never (1 waiting for full timeline)',
  )
  fireEvent.keyDown(map, { key: 'Enter' })
  const cell = screen.getByRole('region', { name: 'Selected cell' })
  expect(within(cell).getByRole('link', { name: '@bob' })).toHaveAttribute(
    'href',
    '/user/2',
  )
  expect(
    within(cell).getByRole('meter', { name: '90% complete' }),
  ).toBeInTheDocument()
  fireEvent.click(within(cell).getByRole('button', { name: 'Show in table' }))
  expect(onShowInTable).toHaveBeenCalledWith(1)
  expect(captureProductAction).toHaveBeenCalledWith(
    'admin_backfill',
    'node_selected',
  )
  fireEvent.keyDown(map, { key: 'Escape' })
  expect(
    screen.queryByRole('region', { name: 'Selected cell' }),
  ).not.toBeInTheDocument()
})

test('freshness is labelled as a check, with its own legend', () => {
  renderMap()
  fireEvent.click(screen.getByRole('button', { name: 'Last refreshed' }))
  const legend = screen.getByRole('list', {
    name: 'Legend: time since last refreshed',
  })
  expect(legend).toHaveTextContent('Up to 36 hours')
  expect(legend).toHaveTextContent('Never refreshed')
  expect(legend).toHaveTextContent('No members')
  expect(screen.getByText(/not that we hold its newest tweets/)).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Stalest member' }),
  ).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Median member' }))
  expect(captureProductAction).toHaveBeenLastCalledWith(
    'admin_backfill',
    'setting_changed',
  )
})

test('an open cell closes when the filters leave it empty', () => {
  const { rerender } = renderMap()
  const map = screen.getByRole('application')
  fireEvent.keyDown(map, { key: 'ArrowRight' })
  fireEvent.keyDown(map, { key: 'Enter' })
  expect(
    screen.getByRole('region', { name: 'Selected cell' }),
  ).toBeInTheDocument()
  rerender(
    <BackfillMap
      rows={rows.slice(1)}
      grid={grid}
      placements={{ '1': 0, '2': 1 }}
      snapshotAt="2026-11-27T15:40:00Z"
      countsAt={null}
      onShowInTable={onShowInTable}
    />,
  )
  expect(
    screen.queryByRole('region', { name: 'Selected cell' }),
  ).not.toBeInTheDocument()
  expect(screen.getByText('1 of 2 members placed')).toBeInTheDocument()
})
