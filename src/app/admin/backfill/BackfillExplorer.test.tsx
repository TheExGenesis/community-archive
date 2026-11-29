/** @jest-environment jsdom */

import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { buildBackfillView } from '@/lib/backfillProgress'
import { captureProductAction } from '@/lib/productAnalytics'
import { account, snapshot } from '@/lib/backfillProgress.fixtures'
import { BackfillExplorer } from './BackfillExplorer'

jest.mock('@/lib/productAnalytics', () => ({ captureProductAction: jest.fn() }))
// The map has its own tests; here it stands in for what it is given.
jest.mock('next/dynamic', () => () => {
  function MapStub(props: {
    rows: { id: string }[]
    onShowInTable: (cell: number) => void
  }) {
    return (
      <button onClick={() => props.onShowInTable(1)}>
        map of {props.rows.map((row) => row.id).join(',')}
      </button>
    )
  }
  return MapStub
})

const monthly = {
  status: 'pending',
  planned: 10,
  done: 4,
  with_tweets: 3,
  failed: 1,
  pending: 5,
  oldest_reached: '2019-02-01',
  requests: 40,
  tweets_gained: 300,
}

function rows() {
  return buildBackfillView(
    snapshot([
      account('1', {
        username: 'alice',
        crawls: { ...account('1').crawls, monthly },
      }),
      account('2', { username: 'bob', profile_tweets: 100 }),
      account('3', { username: 'carol', rank: null }),
    ]),
    { generatedAt: 'x', counts: { '1': 250, '2': 95, '3': 900 } },
  ).rows
}

const map = {
  grid: {
    radius: 1,
    cells: [
      { x: 0, y: 0, region: 0 },
      { x: 2, y: 0, region: 0 },
    ],
    regions: [{ id: 0, name: 'Region', short: 'Region', x: 0, y: 0 }],
  },
  placements: { '1': 0, '2': 1 },
}
const renderExplorer = (
  props: Partial<React.ComponentProps<typeof BackfillExplorer>> = {},
) =>
  render(
    <BackfillExplorer
      rows={rows()}
      map={map}
      snapshotAt="2026-11-27T15:40:00Z"
      countsAt={null}
      {...props}
    />,
  )

const bodyRows = () =>
  within(screen.getAllByRole('rowgroup')[1]).getAllByRole('row')
const names = () =>
  bodyRows().map((row) => within(row).getByRole('link').textContent)

test('lists members by priority with profile links and bars', () => {
  renderExplorer()
  expect(names()).toEqual(['@alice', '@bob', '@carol'])
  expect(screen.getByRole('link', { name: '@alice' })).toHaveAttribute(
    'href',
    '/user/1',
  )
  expect(
    screen.getByRole('meter', { name: '25% complete' }),
  ).toBeInTheDocument()
  expect(bodyRows()[0]).toHaveTextContent(
    '4/10 months · 3 with tweets · 1 failed · back to 2019-02',
  )
  expect(screen.getByText('3 of 3 members')).toBeInTheDocument()
})

test('sorts by a column and toggles direction', () => {
  renderExplorer()
  fireEvent.click(screen.getByRole('button', { name: /Completeness/ }))
  expect(names()).toEqual(['@alice', '@carol', '@bob'])
  fireEvent.click(screen.getByRole('button', { name: /Completeness/ }))
  expect(names()).toEqual(['@bob', '@carol', '@alice'])
  expect(captureProductAction).toHaveBeenCalledWith(
    'admin_backfill',
    'sort_changed',
  )
})

test('filters by text and status', () => {
  renderExplorer()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bo' } })
  expect(names()).toEqual(['@bob'])
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: 'Under 50% complete' }))
  expect(names()).toEqual(['@alice'])
  expect(
    screen.getByRole('button', { name: 'Under 50% complete' }),
  ).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Monthly pending' }))
  expect(names()).toEqual(['@alice'])
  expect(captureProductAction).toHaveBeenCalledWith(
    'admin_backfill',
    'filter_changed',
  )
})

test('the table filters apply to the map, and a cell filters the table', () => {
  renderExplorer()
  fireEvent.click(screen.getByRole('button', { name: 'Map' }))
  expect(captureProductAction).toHaveBeenLastCalledWith(
    'admin_backfill',
    'view_changed',
  )
  expect(screen.getByText('map of 1,2,3')).toBeInTheDocument()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bo' } })
  fireEvent.click(screen.getByText('map of 2'))

  // Show in table: back on the table, filtered to that cell.
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
  expect(names()).toEqual(['@bob'])
  expect(screen.getByText('1 of 3 members')).toBeInTheDocument()

  // The map still shows every cell.
  fireEvent.click(screen.getByRole('button', { name: 'Map' }))
  expect(screen.getByText('map of 1,2,3')).toBeInTheDocument()
  expect(screen.getByText('3 of 3 members')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Table' }))
  fireEvent.click(screen.getByRole('button', { name: /Map cell 1/ }))
  expect(names()).toEqual(['@alice', '@bob', '@carol'])
})

test('the table still works when map positions are unavailable', () => {
  renderExplorer({ map: null })
  expect(names()).toEqual(['@alice', '@bob', '@carol'])
  fireEvent.click(screen.getByRole('button', { name: 'Map' }))
  expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded')
})
