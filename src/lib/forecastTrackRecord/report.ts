/** The report's shape as render_html.py's build_data() writes it, and the pure
 *  helpers the page uses to show it. */

export interface AuthorScore {
  author: string
  points: number
  hits: number
  n: number
  hit_rate: number
  hit_rate_80ci: [number, number]
  mean_brier: number
  skill: number
  ranked?: boolean
  judged?: number
  ambiguous_rate?: number | null
  already_known?: number
  mean_edge_vs_market?: number | null
  n_with_market?: number
}

export interface ForecastClaim {
  id: string
  /** Tweet id. */
  tid?: string | null
  /** Author's username. */
  a: string
  posted?: string | null
  claim?: string | null
  /** Resolution criteria. */
  crit?: string | null
  text?: string | null
  p?: number | null
  /** Where p came from: "stated", "implied" or an explanation. */
  psrc?: string | null
  /** p after recalibration. */
  pc?: number | null
  /** Confidence word found in the tweet. */
  cw?: string | null
  /** Deadline, and whether it was inferred. */
  dl?: string | null
  dli?: boolean
  due?: boolean
  dom?: string | null
  out: string
  scored?: boolean
  brier?: number | null
  /** Market price at posting, and the market's URL. */
  mp?: number | null
  murl?: string | null
  /** Evidence URL. */
  ev?: string | null
  note?: string | null
  known?: string | null
  /** Evidence that the outcome was already known. */
  kev?: string | null
}

export interface AuthorProfile {
  name?: string | null
  bio?: string | null
  loc?: string | null
  web?: string | null
  followers?: number | null
  following?: number | null
  tweets?: number | null
  joined?: string | null
  /** Avatar as a data: URI. */
  av?: string | null
}

export interface ConfidenceWord {
  word: string
  n: number
  came_true: number
  rate: number
  survey?: number[] | null
}

interface AuditVerdict {
  rate: number
  ci95: [number, number]
  projected: number
}

interface AuditStage {
  labeled: number
  population: number
  verdicts?: Record<string, AuditVerdict | undefined>
}

export interface ForecastAudit {
  scope?: string | null
  recall?: Array<{
    label: string
    sampled: number
    with_forecast: number
    rate: number
    ci95: [number, number]
    projected: number
    projected_ci95: [number, number]
  }>
  forecast?: AuditStage
  early?: AuditStage
  vague?: AuditStage
  rejudge?: {
    labeled: number
    agreement: {
      rate: number
      ci95: [number, number]
      yes_no_flips: number
      yes_no_both: number
    }
  }
}

type Count = number | string

export interface ForecastReportData {
  as_of?: string | null
  min_n?: number
  rank_min_n?: number
  min_judge_confidence?: number
  recalibrated?: boolean | string
  spread?: { authors: number; min_n: number; p_value: number } | null
  funnel?: Record<string, Count>
  method?: Record<string, Count>
  audit?: ForecastAudit
  words?: ConfidenceWord[]
  profiles?: Record<string, AuthorProfile>
  authors: AuthorScore[]
  claims: ForecastClaim[]
}

export const count = (value: unknown) =>
  typeof value === 'number'
    ? value.toLocaleString('en-US')
    : String(value ?? '–')
export const percent = (value: number | null | undefined) =>
  value == null ? '–' : `${Math.round(value * 100)}%`
export const signed = (value: number, digits: number) =>
  `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`

/** Links come from web research, so only http(s) ones are ever rendered. */
export const safeUrl = (url: string | null | undefined) =>
  url && /^https?:\/\//i.test(url) ? url : null

// The database's jsonb does not keep key order, so the page sets it. Counts
// from earlier pipeline stages, which are not listed here, come first.
const FUNNEL_ORDER = [
  'Judged forecasts shown',
  'Forecasts extracted',
  'Authors with a forecast',
  'Deadline passed',
  'Sent to the judge',
  'Resolved yes / no',
  'Unresolved / ambiguous',
  'Scored (due and resolved)',
  'Authors on the leaderboard',
]

export function orderedFunnel(
  funnel: ForecastReportData['funnel'],
): Array<[string, Count]> {
  return Object.entries(funnel ?? {}).sort(
    ([a], [b]) => FUNNEL_ORDER.indexOf(a) - FUNNEL_ORDER.indexOf(b),
  )
}

export function reportSummary(report: ForecastReportData): string {
  const parts = [
    `Scored as of ${report.as_of ?? 'n/a'}. Only claims whose deadline has passed count toward the leaderboard` +
      (report.min_judge_confidence
        ? ` (judge confidence ≥ ${report.min_judge_confidence}).`
        : '.'),
  ]
  if (report.recalibrated === 'both')
    parts.push(
      "Implied probabilities are recalibrated on the LLM's reading of the tweet plus its confidence word, fitted on other authors' outcomes; stated numbers are kept.",
    )
  else if (report.recalibrated === 'words')
    parts.push(
      "Implied probabilities are replaced by how often other authors' claims with the same confidence word came true; stated numbers are kept.",
    )
  else if (report.recalibrated)
    parts.push(
      'Implied probabilities are recalibrated against how often similarly worded claims by other authors came true; stated numbers are kept.',
    )
  if (report.spread)
    parts.push(
      `Spread test: among ${report.spread.authors} authors with ≥ ${report.spread.min_n} scored claims, shuffled outcomes produce at least this much spread ${percent(report.spread.p_value)} of the time.`,
    )
  return parts.join(' ')
}

export type RankedAuthor = AuthorScore & { rank: number | null }

/** Numbers the ranked authors, in stored order; provisional ones get no rank. */
export function rankAuthors(report: ForecastReportData): RankedAuthor[] {
  let rank = 0
  return report.authors.map((author) => ({
    ...author,
    rank:
      (author.ranked ?? author.n >= (report.rank_min_n || 1)) ? ++rank : null,
  }))
}

export const SORT_KEYS = [
  'rank',
  'author',
  'points',
  'hits',
  'n',
  'hit_rate',
  'mean_brier',
  'skill',
  'ambiguous_rate',
  'mean_edge_vs_market',
] as const
export type SortKey = (typeof SORT_KEYS)[number]
export interface Sort {
  key: SortKey
  direction: 1 | -1
}

/** Clicking a column flips it, or starts it with its best values first. */
export const nextSort = (current: Sort, key: SortKey): Sort =>
  current.key === key
    ? { key, direction: current.direction === 1 ? -1 : 1 }
    : {
        key,
        direction: ['rank', 'author', 'mean_brier'].includes(key) ? 1 : -1,
      }

/** Ranked authors always come before provisional ones, whatever the sort;
 *  missing values come last. */
export function sortAuthors(authors: RankedAuthor[], { key, direction }: Sort) {
  return [...authors].sort((x, y) => {
    if ((x.rank === null) !== (y.rank === null)) return x.rank === null ? 1 : -1
    const a = x[key]
    const b = y[key]
    if (a == null || b == null)
      return a == null && b == null ? 0 : a == null ? 1 : -1
    return (
      (typeof a === 'string'
        ? a.localeCompare(String(b))
        : Number(a) - Number(b)) * direction
    )
  })
}

export interface ClaimFilter {
  author: string | null
  query: string
  domain: string
  outcome: string
  due: '' | '1' | '0'
}

export function filterClaims(claims: ForecastClaim[], filter: ClaimFilter) {
  const query = filter.query.trim().toLowerCase()
  return claims
    .filter(
      (claim) =>
        (!filter.author || claim.a === filter.author) &&
        (!filter.domain || (claim.dom ?? 'other') === filter.domain) &&
        (!filter.outcome || claim.out === filter.outcome) &&
        (!filter.due || (filter.due === '1') === Boolean(claim.due)) &&
        (!query ||
          [claim.claim, claim.text, claim.a, claim.note, claim.crit].some(
            (value) => value?.toLowerCase().includes(query),
          )),
    )
    .sort((a, b) => (a.posted ?? '').localeCompare(b.posted ?? ''))
}
