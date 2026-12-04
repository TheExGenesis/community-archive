import {
  filterClaims,
  nextSort,
  orderedFunnel,
  rankAuthors,
  safeUrl,
  sortAuthors,
  type AuthorScore,
  type ForecastClaim,
} from './report'

const author = (
  name: string,
  n: number,
  extra: Partial<AuthorScore> = {},
): AuthorScore => ({
  author: name,
  points: 0,
  hits: 0,
  n,
  hit_rate: 0,
  hit_rate_80ci: [0, 1],
  mean_brier: 0.25,
  skill: 0,
  ...extra,
})

describe('forecast report helpers', () => {
  it('ranks only authors with enough scored calls and keeps them first', () => {
    const ranked = rankAuthors({
      rank_min_n: 5,
      claims: [],
      authors: [
        author('a', 9, { points: 1 }),
        author('b', 5, { points: 2, mean_edge_vs_market: 0.1 }),
        author('c', 1, { points: 3 }),
      ],
    })
    expect(ranked.map((row) => row.rank)).toEqual([1, 2, null])
    const order = (key: 'points' | 'mean_edge_vs_market', direction: 1 | -1) =>
      sortAuthors(ranked, { key, direction }).map((row) => row.author)
    expect(order('points', -1)).toEqual(['b', 'a', 'c'])
    // Missing values come last in both directions.
    expect(order('mean_edge_vs_market', 1)).toEqual(['b', 'a', 'c'])
    expect(order('mean_edge_vs_market', -1)).toEqual(['b', 'a', 'c'])
  })

  it('starts each column with its best values, then flips it', () => {
    const points = nextSort({ key: 'rank', direction: 1 }, 'points')
    expect(points).toEqual({ key: 'points', direction: -1 })
    expect(nextSort(points, 'points').direction).toBe(1)
    expect(nextSort(points, 'mean_brier').direction).toBe(1)
  })

  it('restores the funnel order the database does not keep', () => {
    expect(
      orderedFunnel({
        'Deadline passed': 2,
        'Scored (due and resolved)': 1,
        'Judged forecasts shown': 3,
        'Recovered from transcripts': 4,
      }).map(([label]) => label),
    ).toEqual([
      'Recovered from transcripts',
      'Judged forecasts shown',
      'Deadline passed',
      'Scored (due and resolved)',
    ])
  })

  it('filters forecasts and lists them by date', () => {
    const claims: ForecastClaim[] = [
      { id: '1', a: 'x', out: 'yes', due: true, posted: '2022', claim: 'Rain' },
      { id: '2', a: 'x', out: 'no', due: false, posted: '2020', note: 'RAINY' },
      { id: '3', a: 'y', out: 'yes', due: true, posted: '2021', dom: 'ai' },
    ]
    const all = { author: null, query: '', domain: '', outcome: '' }
    const ids = (filter: Partial<Parameters<typeof filterClaims>[1]>) =>
      filterClaims(claims, { ...all, due: '', ...filter }).map((c) => c.id)
    expect(ids({})).toEqual(['2', '3', '1'])
    expect(ids({ author: 'x', query: ' rain ' })).toEqual(['2', '1'])
    expect(ids({ domain: 'other' })).toEqual(['2', '1'])
    expect(ids({ outcome: 'yes', due: '1' })).toEqual(['3', '1'])
    expect(ids({ due: '0' })).toEqual(['2'])
  })

  it('allows only web links', () => {
    expect(safeUrl('https://example.com')).toBe('https://example.com')
    expect(safeUrl('javascript:alert(1)')).toBeNull()
    expect(safeUrl('data:text/html,x')).toBeNull()
    expect(safeUrl(null)).toBeNull()
  })
})
