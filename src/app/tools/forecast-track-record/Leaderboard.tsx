'use client'

import { Fragment, useMemo, useState } from 'react'
import { CARD, MUTED } from '@/components/portal/styles'
import {
  nextSort,
  percent,
  signed,
  sortAuthors,
  type AuthorProfile,
  type RankedAuthor,
  type Sort,
  type SortKey,
} from '@/lib/forecastTrackRecord/report'
import { captureProductAction } from '@/lib/productAnalytics'
import Avatar from './Avatar'

const COLUMNS: Array<{ key: SortKey; label: string; title?: string }> = [
  { key: 'rank', label: '#' },
  { key: 'author', label: 'Author' },
  { key: 'points', label: 'Points' },
  { key: 'hits', label: 'Hits' },
  { key: 'n', label: 'n' },
  { key: 'hit_rate', label: 'Hit rate (80% CI)' },
  { key: 'mean_brier', label: 'Mean Brier' },
  { key: 'skill', label: 'Skill' },
  {
    key: 'ambiguous_rate',
    label: 'Ambiguous',
    title:
      "Share of this author's judged forecasts the judge found too vague, joke-like or unsettleable",
  },
  { key: 'mean_edge_vs_market', label: 'Edge vs market' },
]

const align = (key: SortKey) => (key === 'author' ? 'text-left' : 'text-right')

export default function Leaderboard({
  authors,
  rankMin,
  profiles,
  selected,
  onSelect,
}: {
  authors: RankedAuthor[]
  rankMin: number
  profiles: Record<string, AuthorProfile>
  selected: string | null
  onSelect: (author: string) => void
}) {
  const [sort, setSort] = useState<Sort>({ key: 'rank', direction: 1 })
  const rows = useMemo(() => sortAuthors(authors, sort), [authors, sort])
  const firstProvisional = rows.findIndex((row) => row.rank === null)

  return (
    <>
      <div
        className={`${CARD} max-h-[70vh] overflow-auto`}
        tabIndex={0}
        role="region"
        aria-labelledby="leaderboard-heading"
      >
        <table className="w-full whitespace-nowrap text-sm tabular-nums">
          <thead>
            <tr>
              {COLUMNS.map(({ key, label, title }) => (
                <th
                  key={key}
                  scope="col"
                  title={title}
                  aria-sort={
                    sort.key !== key
                      ? 'none'
                      : sort.direction === 1
                        ? 'ascending'
                        : 'descending'
                  }
                  className={`sticky top-0 bg-white p-0 dark:bg-[#1b1b1e] ${align(key)}`}
                >
                  <button
                    type="button"
                    className={`w-full px-2.5 py-2 text-xs font-semibold hover:text-brand ${align(key)} ${MUTED}`}
                    onClick={() => {
                      setSort((current) => nextSort(current, key))
                      captureProductAction(
                        'forecast_track_record',
                        'sort_changed',
                      )
                    }}
                  >
                    {label}
                    {sort.key === key ? (
                      <span aria-hidden="true">
                        {sort.direction === 1 ? ' ▲' : ' ▼'}
                      </span>
                    ) : null}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <Fragment key={row.author}>
                {index === firstProvisional ? (
                  <tr className="bg-zinc-100 dark:bg-[#26262a]">
                    <td
                      colSpan={COLUMNS.length}
                      className={`px-2.5 py-2 text-xs font-semibold ${MUTED}`}
                    >
                      Provisional: fewer than {rankMin} scored calls, listed
                      after everyone ranked
                    </td>
                  </tr>
                ) : null}
                <tr
                  onClick={() => onSelect(row.author)}
                  className={`cursor-pointer border-t border-zinc-200 text-right hover:bg-brand/5 dark:border-[#26262a] [&>td]:px-2.5 [&>td]:py-2 ${
                    row.author === selected ? 'bg-brand/10' : ''
                  } ${row.rank === null ? MUTED : ''}`}
                >
                  <td>{row.rank ?? '–'}</td>
                  <td>
                    <button
                      type="button"
                      aria-pressed={row.author === selected}
                      className="flex items-center gap-1.5 hover:underline"
                      onClick={(event) => {
                        event.stopPropagation()
                        onSelect(row.author)
                      }}
                    >
                      <Avatar
                        author={row.author}
                        profile={profiles[row.author.toLowerCase()]}
                      />
                      @{row.author}
                    </button>
                  </td>
                  <td>{signed(row.points, 2)}</td>
                  <td>{row.hits}</td>
                  <td>{row.n}</td>
                  <td>
                    {percent(row.hit_rate)} ({percent(row.hit_rate_80ci[0])}–
                    {percent(row.hit_rate_80ci[1])})
                  </td>
                  <td>{row.mean_brier.toFixed(3)}</td>
                  <td>{signed(row.skill, 3)}</td>
                  <td>
                    {row.ambiguous_rate == null
                      ? '–'
                      : `${percent(row.ambiguous_rate)} of ${row.judged}`}
                  </td>
                  <td>
                    {row.mean_edge_vs_market == null
                      ? '–'
                      : `${signed(row.mean_edge_vs_market, 3)} (${row.n_with_market})`}
                  </td>
                </tr>
              </Fragment>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={COLUMNS.length}
                  className={`p-4 text-center ${MUTED}`}
                >
                  No author has a due, resolved claim yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <p className={`mt-2 text-[13px] ${MUTED}`}>
        Points = Σ(0.25 − Brier) over due, resolved claims: Brier points above a
        coin flip. Confident wrong calls subtract. Skill = 1 − shrunk Brier /
        0.25. Ambiguous = share of the author&apos;s judged forecasts the judge
        could not settle because they were vague, jokes or plans. Edge vs market
        = market Brier − author Brier where a market price at posting is known.
        Select an author to see all of their forecasts.
      </p>
    </>
  )
}
