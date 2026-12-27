'use client'

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Maximize2,
  Minimize2,
  Search,
} from 'lucide-react'
import { BODY, CARD, MUTED, SERIF } from '@/components/portal/styles'
import {
  FeedbackSessionBar,
  ItemCommentDrawerRow,
  ItemFeedbackControls,
  UnlistedFeedbackProvider,
  useUnlistedFeedback,
} from '@/components/unlisted/UnlistedFeedbackProvider'
import {
  CASE_TIERS,
  CASE_TIER_LABEL,
  caseTierSortKey,
  EXCLUDED_PROJECTS,
  EXPORT_ENTRIES,
  FLOW_UPSTREAM_RAT,
  FLOW_UPSTREAM_TPOT,
  OUTREACH_DB,
  PILOT_BUCKETS,
  PROJECTS_DB,
  SURVEY_QUESTIONS,
  TRANSFER_BAR_ITEMS,
  type EaRelevance,
  type ExportCategory,
  type FlowConceptRow,
  type OutreachEntry,
  type ProjectEntry,
  type SourceLink,
} from './data'

type MainTab = 'review' | 'strategy'

type ProjectZoneFilter =
  | 'vetted'
  | 'core'
  | 'peripheral'
  | 'lower'
  | 'long_tail'
  | 'all'
  | 'high_credit'
  | 'excluded'

type ProjectSort =
  | 'case_tier'
  | 'impact_desc'
  | 'weighted_impact'
  | 'credit_desc'
  | 'ea_rel'
  | 'votes_desc'
  | 'comments_desc'
  | 'core_impact'
  | 'impact_asc'
  | 'category'
  | 'name'

type OutreachListFilter = 'outreach_target' | 'referrer' | 'all'
type OutreachTierFilter =
  | 'all'
  | 'P1_Immediate'
  | 'P2_High_Value'
  | 'P3_Targeted_Backfill'
type OutreachSort = 'priority' | 'votes_desc' | 'comments_desc' | 'name'

type StreamFilter = 'all' | 'book' | 'substack' | 'protocol' | 'concept'
type FermiTab = 'B1' | 'B2' | 'A' | 'C'

const V1_TIERS = [
  { label: '$10B (40× Skeptical Haircut)', v1B: 10 },
  { label: '$400B (Living Gen: 8B × $5k)', v1B: 400 },
  { label: '$1,000B (Moderate Longtermist)', v1B: 1000 },
] as const

const REVIEW_JUMP_LINKS = [
  { href: '#database', label: '127 Projects' },
  { href: '#outreach', label: 'People to Reach Out To (118)' },
  { href: '#flows', label: 'Cultural & Intellectual Exports' },
  { href: '#receipts', label: 'Outward Credit Receipts' },
] as const

const STRATEGY_JUMP_LINKS = [
  { href: '#economics', label: 'How to Fund' },
  { href: '#fermi', label: 'GiveWell & Math' },
  { href: '#critiques', label: 'Risks & Survey' },
  { href: '#figure1', label: 'Figure 1 Summary' },
] as const

const EA_RANK: Record<EaRelevance, number> = {
  High: 3,
  Medium: 2,
  Cultural: 1,
}

const PRIORITY_RANK: Record<OutreachEntry['priority_tier'], number> = {
  P1_Immediate: 1,
  P2_High_Value: 2,
  P3_Targeted_Backfill: 3,
}

const EA_TIPS: Record<EaRelevance, string> = {
  High: 'High EA / AI Safety Relevance: directly targets AI alignment/evals, extreme suffering reduction, metascience/replications, or state capacity.',
  Medium:
    'Medium EA / Rationalist Relevance: strengthens talent pipelines, mental health/resilience, epistemic tools, or permanent community hubs.',
  Cultural:
    'Cultural / Economic Output: valuable indie books, art, consumer products, or scene culture, though less directly tied to EA cause areas.',
}

const ZONE_TIPS: Record<'Core TPOT' | 'Softer Rim' | 'Excluded', string> = {
  'Core TPOT':
    'Core TPOT: founder incubated primarily inside the Core TPOT social graph (typically ≥33% of pre-breakout replies/quotes went to Core TPOT accounts).',
  'Softer Rim':
    'Softer Rim: real early TPOT overlap or AI-rim spinout, but shared with Rationalism/EA, Progress Studies, or broader Tech Twitter.',
  Excluded:
    'Explicitly Excluded: kept out of the wins ledger because early reply history shows incubation outside Core TPOT (or minimal causal credit).',
}

const CASE_TIER_TIPS = {
  core: 'Core scene: events, camps, community hubs, digital infra, podcasts and salons that obviously would not exist without the scene.',
  peripheral:
    'High-profile peripheral: well-known projects whose founders interact heavily with the scene, so the scene plausibly supplied early adopters, inspiration, or support.',
  lower:
    'Lower-profile: core-scene projects with less outside recognition, or projects with a weaker connection to the scene.',
  long_tail:
    'Long tail: other audited projects not hand-picked for the funding case.',
} as const

const HEURISTIC_TIPS: Record<string, string> = {
  'Verified Venue Tweet':
    'Legible AI safety, frontier-lab, EA, policy, or founder bio PLUS a verified public tweet naming Vibecamp, JessCamp, Casa Tilo, Fractal, Commons SF, Jhourney, or Lighthaven.',
  'Heavy Host & Core Overlap':
    'High-legibility AI safety, frontier-lab, EA, or metascience figure selected via verified social-graph interaction counts with core venue hosts and Community Archive members.',
  'Core Venue Host':
    'Direct organizer/host of a core venue or camp who knows private/lurker AI-lab attendees.',
  'AI-Safety Bridge Referrer':
    'High-trust connector straddling AI safety/EA orgs and scene spaces who can refer and warm-intro survey witnesses.',
  'Scene Super-Connector':
    'High-centrality scene node who knows founders, researchers, and private burnout-recovery stories.',
}

function urlLabel(raw: string, idx: number): string {
  try {
    const url = new URL(raw)
    const host = url.hostname.replace(/^www\./, '')
    if (host === 'x.com' || host === 'twitter.com') {
      const parts = url.pathname.split('/').filter(Boolean)
      return parts[0] ? `@${parts[0]}` : `Tweet ${idx + 1}`
    }
    if (host === 'github.com') return 'GitHub'
    return host.length > 18 ? `${host.slice(0, 16)}…` : host
  } catch {
    return `Link ${idx + 1}`
  }
}

function shortTieSummary(raw: string): string {
  if (!raw) return '—'
  const pctM = raw.match(/(\d+(?:\.\d+)?%\s*(?:–|->|→)?\s*\d*(?:\.\d+)?%?)/)
  if (pctM) return pctM[1].trim()
  return raw.length > 18 ? `${raw.slice(0, 16)}…` : raw
}

function explainEarlyTies(raw: string, founders: string): string {
  if (!raw) {
    return 'Pre-breakout share of outgoing replies/quotes directed at Core TPOT accounts.'
  }
  const s = String(raw)
  const pctM = s.match(/(\d+(?:\.\d+)?)\s*%/)
  const nM = s.match(/N\s*=\s*([\d,]+)/i)
  const eraM = s.match(/(<=20\d\d|20\d\d[–-]\d\d|1st 2y|20\d\d)/i)
  const caM = s.match(/(\d+)\s*CA ties/i)
  const parts: string[] = []
  if (pctM) {
    let base = `Before breakout${
      eraM ? ` (${eraM[1].replace('<=', 'through ')})` : ''
    }, ${pctM[1]}% of ${founders.split(',')[0]}'s outgoing replies and quotes`
    if (nM) base += ` (out of ${nM[1]} total in-graph interactions)`
    base += ' went to Core TPOT accounts.'
    parts.push(base)
  } else if (caM) {
    parts.push(
      `Connected to ${caM[1]} Community Archive accounts in the social graph.`,
    )
  } else {
    parts.push(`Early Core TPOT social-graph signal: ${s}.`)
  }
  parts.push(
    'Reference scale: @exgenesis = 85%, @__drewface (Fractal) = 75%, @algekalipso (QRI) = 56%, @dwarkesh_sp (excluded) = 19%, @NielsHoven (excluded) = 11%.',
  )
  return parts.join(' ')
}

function FloatingTipOverlay() {
  const [tip, setTip] = useState<{
    text: string
    left: number
    top: number
  } | null>(null)

  useEffect(() => {
    const showFor = (el: HTMLElement | null) => {
      if (!el) {
        setTip(null)
        return
      }
      const text = el.getAttribute('data-tip')
      if (!text) {
        setTip(null)
        return
      }
      const rect = el.getBoundingClientRect()
      const maxW = 320
      const margin = 12
      let left = rect.left + rect.width / 2 - maxW / 2
      if (left < margin) left = margin
      if (left + maxW > window.innerWidth - margin) {
        left = Math.max(margin, window.innerWidth - maxW - margin)
      }
      const placeBelow = rect.top < 110
      const top = placeBelow ? rect.bottom + 8 : rect.top - 8
      setTip({ text, left, top: placeBelow ? top : -top })
    }

    const onOver = (e: Event) => {
      const target = (e.target as HTMLElement | null)?.closest?.(
        '[data-tip]',
      ) as HTMLElement | null
      if (target) showFor(target)
    }
    const onOut = (e: Event) => {
      const target = (e.target as HTMLElement | null)?.closest?.(
        '[data-tip]',
      ) as HTMLElement | null
      if (!target) return
      const related = (e as MouseEvent).relatedTarget as HTMLElement | null
      if (related && target.contains(related)) return
      setTip(null)
    }
    const onScroll = () => setTip(null)

    document.addEventListener('mouseover', onOver)
    document.addEventListener('mouseout', onOut)
    document.addEventListener('focusin', onOver)
    document.addEventListener('focusout', onOut)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mouseover', onOver)
      document.removeEventListener('mouseout', onOut)
      document.removeEventListener('focusin', onOver)
      document.removeEventListener('focusout', onOut)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [])

  if (!tip) return null
  const isAbove = tip.top < 0
  const y = Math.abs(tip.top)

  return (
    <div
      role="tooltip"
      style={{
        left: tip.left,
        top: y,
        transform: isAbove ? 'translateY(-100%)' : undefined,
        maxWidth: 320,
      }}
      className="pointer-events-none fixed z-[9999] rounded-lg border border-zinc-700 bg-zinc-950/95 px-3 py-2 text-[11.5px] leading-relaxed text-zinc-100 shadow-2xl"
    >
      {tip.text}
    </div>
  )
}

function Tip({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <span
      data-tip={text}
      tabIndex={0}
      className="cursor-help border-b border-dotted border-zinc-400 dark:border-zinc-500"
    >
      {children}
    </span>
  )
}

function SourcePills({
  links,
  emptyLabel,
  compact = false,
}: {
  links: SourceLink[]
  emptyLabel?: string
  compact?: boolean
}) {
  if (!links.length) {
    return emptyLabel ? (
      <span className={`text-[11px] ${MUTED}`}>{emptyLabel}</span>
    ) : null
  }
  return (
    <div className="flex flex-wrap gap-1">
      {links.map((link) => (
        <a
          key={`${link.label}-${link.href}`}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className={`inline-flex items-center gap-0.5 rounded border border-zinc-200 bg-zinc-50 font-mono font-medium text-sky-700 transition-colors hover:border-sky-400 hover:bg-sky-50/70 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-sky-400 dark:hover:border-sky-500/60 ${
            compact ? 'px-1.5 py-0.5 text-[10.5px]' : 'px-2 py-0.5 text-[11px]'
          }`}
        >
          {link.label}
          <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
        </a>
      ))}
    </div>
  )
}

function PillBadge({
  tone,
  tip,
  compact = false,
  children,
}: {
  tone: 'teal' | 'amber' | 'rose' | 'sky' | 'violet'
  tip?: string
  compact?: boolean
  children: React.ReactNode
}) {
  const styles: Record<typeof tone, string> = {
    teal: 'bg-teal-500/12 text-teal-700 dark:bg-teal-400/15 dark:text-teal-300',
    amber:
      'bg-amber-500/15 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300',
    rose: 'bg-rose-500/12 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300',
    sky: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300',
    violet:
      'bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300',
  }
  return (
    <span
      data-tip={tip}
      tabIndex={tip ? 0 : undefined}
      className={`inline-flex items-center whitespace-nowrap rounded-full font-mono font-medium ${
        compact ? 'px-2 py-0.5 text-[10.5px]' : 'px-2.5 py-0.5 text-[11px]'
      } ${tip ? 'cursor-help' : ''} ${styles[tone]}`}
    >
      {children}
    </span>
  )
}

function FlowTableCard({
  accentClass,
  eyebrow,
  title,
  headColLabel,
  jumpColLabel,
  rows,
}: {
  accentClass: string
  eyebrow: string
  title: string
  headColLabel: string
  jumpColLabel: string
  rows: FlowConceptRow[]
}) {
  const { getItem, onlyWithFeedback } = useUnlistedFeedback()
  const visibleRows = useMemo(() => {
    if (!onlyWithFeedback) return rows
    return rows.filter((r) => {
      const fb = getItem(r.key)
      return fb.up + fb.down + fb.comments.length > 0
    })
  }, [rows, onlyWithFeedback, getItem])

  return (
    <div className={`${CARD} border-t-[3px] ${accentClass} p-4`}>
      <p className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        {eyebrow}
      </p>
      <h3 className="mt-0.5 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
        {title}
      </h3>
      <div className="mt-2.5 overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-200 font-mono text-[10px] uppercase tracking-wider text-zinc-500 dark:border-[#2a2a30] dark:text-zinc-400">
              <th className="py-1.5 pr-2">Vote</th>
              <th className="py-1.5 pr-2">Concept / Export</th>
              <th className="py-1.5 pr-2 text-right">{headColLabel}</th>
              <th className="py-1.5 text-right">{jumpColLabel}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200 dark:divide-[#24242a]">
            {visibleRows.map((row) => (
              <Fragment key={row.key}>
                <tr className="hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40">
                  <td className="py-1.5 pr-2">
                    <ItemFeedbackControls itemKey={row.key} compact />
                  </td>
                  <td className="py-1.5 pr-2">
                    <code className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                      {row.concept}
                    </code>
                    {row.note ? (
                      <span className={`ml-1.5 ${MUTED}`}>{row.note}</span>
                    ) : null}
                  </td>
                  <td className="py-1.5 pr-2 text-right font-mono text-zinc-600 dark:text-zinc-300">
                    {row.headStart}
                  </td>
                  <td className="py-1.5 text-right font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                    {row.downstream}
                  </td>
                </tr>
                <ItemCommentDrawerRow
                  itemKey={row.key}
                  itemLabel={row.concept}
                  colSpan={4}
                />
              </Fragment>
            ))}
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={4} className={`py-4 text-center text-xs ${MUTED}`}>
                  No voted or commented concepts in this column yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function TpotFundingCaseReportInner() {
  const { getItem, onlyWithFeedback } = useUnlistedFeedback()

  // Main page tab
  const [mainTab, setMainTab] = useState<MainTab>('review')

  // Deep links from the one-pager: strategy-tab anchors need the tab switched
  // before the target exists, so scroll once the tab has rendered.
  const hashHandled = useRef(false)
  useEffect(() => {
    const hash = window.location.hash
    if (!hash || hashHandled.current) return
    const wantsStrategy = STRATEGY_JUMP_LINKS.some((l) => l.href === hash)
    if (wantsStrategy && mainTab !== 'strategy') {
      setMainTab('strategy')
      return
    }
    hashHandled.current = true
    window.setTimeout(() => {
      document.getElementById(hash.slice(1))?.scrollIntoView()
    }, 300)
    // Only the initial hash matters; later tab clicks must not re-scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainTab === 'strategy'])

  // Project DB state
  const [projZone, setProjZone] = useState<ProjectZoneFilter>('vetted')
  const [projCat, setProjCat] = useState<string>('All')
  const [projSort, setProjSort] = useState<ProjectSort>('case_tier')
  const [projQuery, setProjQuery] = useState('')
  const [projFullScreen, setProjFullScreen] = useState(false)
  const [expandedProjects, setExpandedProjects] = useState<
    Record<string, boolean>
  >({})

  // Outreach CRM state
  const [outList, setOutList] = useState<OutreachListFilter>('outreach_target')
  const [outTier, setOutTier] = useState<OutreachTierFilter>('all')
  const [outHeur, setOutHeur] = useState('')
  const [outVenue, setOutVenue] = useState('')
  const [outQuery, setOutQuery] = useState('')
  const [outSort, setOutSort] = useState<OutreachSort>('priority')
  const [outFullScreen, setOutFullScreen] = useState(false)
  const [expandedPeople, setExpandedPeople] = useState<Record<string, boolean>>(
    {},
  )

  // Cultural flows / Economics / Fermi / Survey state
  const [streamFilter, setStreamFilter] = useState<StreamFilter>('all')
  const [exportFilter, setExportFilter] = useState<ExportCategory>('book')
  const [pilotScale, setPilotScale] = useState<number>(2)
  const [fermiTab, setFermiTab] = useState<FermiTab>('B1')
  const [copiedSurvey, setCopiedSurvey] = useState(false)

  // Model B1 state (default tab)
  const [b1r, setB1r] = useState(5.0)
  const [b1t, setB1t] = useState(3.0)
  const [b1val, setB1val] = useState(8000)

  // Model B2 state
  const [b2TierIdx, setB2TierIdx] = useState(1)
  const [b2p, setB2p] = useState(2.0)
  const [b2bp, setB2bp] = useState(3.0)
  const [b2hc, setB2hc] = useState(75)

  // Model A state
  const [a1n, setA1n] = useState(3000)
  const [a1cf, setA1cf] = useState(40)
  const [a1w, setA1w] = useState(1.6)
  const [a2p, setA2p] = useState(1000)
  const [a2pw, setA2pw] = useState(6.0)
  const [a2m, setA2m] = useState(400)
  const [a3w, setA3w] = useState(48)

  const toggleProjectExpand = (id: string) => {
    setExpandedProjects((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const togglePersonExpand = (key: string) => {
    setExpandedPeople((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  // Full screen Esc handler & scroll lock
  useEffect(() => {
    const anyFs = projFullScreen || outFullScreen
    if (!anyFs) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setProjFullScreen(false)
        setOutFullScreen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [projFullScreen, outFullScreen])

  // Project categories with counts
  const projectCategories = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const p of PROJECTS_DB) {
      counts[p.category] = (counts[p.category] ?? 0) + 1
    }
    return [
      { name: 'All', count: PROJECTS_DB.length },
      ...Object.keys(counts)
        .sort()
        .map((c) => ({ name: c, count: counts[c] })),
    ]
  }, [])

  const tierCounts = useMemo(() => {
    const c = { core: 0, peripheral: 0, lower: 0, long_tail: 0 }
    for (const p of PROJECTS_DB) c[CASE_TIERS[p.id]?.tier ?? 'long_tail']++
    return c
  }, [])
  const vettedCount = tierCounts.core + tierCounts.peripheral + tierCounts.lower
  const highCreditCount = useMemo(
    () => PROJECTS_DB.filter((p) => p.tpot_credit_pct >= 60).length,
    [],
  )

  // Filtered & sorted projects
  const filteredProjects = useMemo(() => {
    const q = projQuery.trim().toLowerCase()
    const matchesSearch = (r: {
      project_name: string
      founders: string
      category: string
      what_it_is: string
      impact_case: string
      evidence_and_attribution: string
      funding_summary: string
      impact_rationale?: string
    }) => {
      if (!q) return true
      return `${r.project_name} ${r.founders} ${r.category} ${r.what_it_is} ${r.impact_case} ${r.evidence_and_attribution} ${r.funding_summary} ${r.impact_rationale ?? ''}`
        .toLowerCase()
        .includes(q)
    }

    if (projZone === 'excluded') {
      return EXCLUDED_PROJECTS.filter((r) => {
        if (!matchesSearch(r)) return false
        if (onlyWithFeedback) {
          const fb = getItem(`excluded:${r.id}`)
          if (fb.up + fb.down + fb.comments.length === 0) return false
        }
        return true
      })
    }

    let rows: ProjectEntry[] = [...PROJECTS_DB]
    if (projZone === 'vetted') {
      rows = rows.filter((r) => CASE_TIERS[r.id])
    } else if (projZone === 'long_tail') {
      rows = rows.filter((r) => !CASE_TIERS[r.id])
    } else if (
      projZone === 'core' ||
      projZone === 'peripheral' ||
      projZone === 'lower'
    ) {
      rows = rows.filter((r) => CASE_TIERS[r.id]?.tier === projZone)
    } else if (projZone === 'high_credit') {
      rows = rows.filter((r) => r.tpot_credit_pct >= 60)
    }
    if (projCat !== 'All') {
      rows = rows.filter((r) => r.category === projCat)
    }
    if (q) rows = rows.filter(matchesSearch)
    if (onlyWithFeedback) {
      rows = rows.filter((r) => {
        const fb = getItem(`project:${r.id}`)
        return fb.up + fb.down + fb.comments.length > 0
      })
    }

    rows.sort((a, b) => {
      if (projSort === 'case_tier') {
        return (
          caseTierSortKey(a.id) - caseTierSortKey(b.id) ||
          b.impact_score - a.impact_score
        )
      }
      if (projSort === 'impact_desc') {
        return (
          b.impact_score - a.impact_score ||
          b.tpot_credit_pct - a.tpot_credit_pct
        )
      }
      if (projSort === 'impact_asc') {
        return (
          a.impact_score - b.impact_score ||
          a.project_name.localeCompare(b.project_name)
        )
      }
      if (projSort === 'weighted_impact') {
        return (
          b.weighted_impact - a.weighted_impact ||
          b.impact_score - a.impact_score
        )
      }
      if (projSort === 'credit_desc') {
        return (
          b.tpot_credit_pct - a.tpot_credit_pct ||
          b.impact_score - a.impact_score
        )
      }
      if (projSort === 'ea_rel') {
        return (
          EA_RANK[b.ea_relevance] - EA_RANK[a.ea_relevance] ||
          b.impact_score - a.impact_score
        )
      }
      if (projSort === 'votes_desc') {
        const fa = getItem(`project:${a.id}`)
        const fb = getItem(`project:${b.id}`)
        return (
          fb.up - fb.down - (fa.up - fa.down) ||
          fb.up - fa.up ||
          b.impact_score - a.impact_score
        )
      }
      if (projSort === 'comments_desc') {
        const fa = getItem(`project:${a.id}`)
        const fb = getItem(`project:${b.id}`)
        return (
          fb.comments.length - fa.comments.length ||
          b.impact_score - a.impact_score
        )
      }
      if (projSort === 'core_impact') {
        const za = a.ecosystem_zone === 'Core TPOT' ? 0 : 1
        const zb = b.ecosystem_zone === 'Core TPOT' ? 0 : 1
        return za - zb || b.impact_score - a.impact_score
      }
      if (projSort === 'category') {
        return (
          a.category.localeCompare(b.category) ||
          b.impact_score - a.impact_score
        )
      }
      return a.project_name.localeCompare(b.project_name)
    })
    return rows
  }, [projZone, projCat, projQuery, projSort, onlyWithFeedback, getItem])

  // Filtered & sorted outreach contacts
  const filteredOutreach = useMemo(() => {
    const q = outQuery.trim().toLowerCase()
    const v = outVenue.toLowerCase()
    const rows = OUTREACH_DB.filter((r) => {
      if (outList !== 'all' && r.list_type !== outList) return false
      if (outTier !== 'all' && r.priority_tier !== outTier) return false
      if (outHeur && r.discovery_heuristic !== outHeur) return false
      if (v && !r.venues_connected.toLowerCase().includes(v)) return false
      if (q) {
        const hay =
          `${r.name} ${r.handle} ${r.role_affiliation} ${r.venues_connected} ${r.evidence_summary} ${r.warm_intro_path} ${r.suggested_ask} ${r.discovery_heuristic}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      if (onlyWithFeedback) {
        const fb = getItem(r.key)
        if (fb.up + fb.down + fb.comments.length === 0) return false
      }
      return true
    })

    rows.sort((a, b) => {
      if (outSort === 'votes_desc') {
        const fa = getItem(a.key)
        const fb = getItem(b.key)
        return (
          fb.up - fb.down - (fa.up - fa.down) ||
          fb.up - fa.up ||
          PRIORITY_RANK[a.priority_tier] - PRIORITY_RANK[b.priority_tier]
        )
      }
      if (outSort === 'comments_desc') {
        const fa = getItem(a.key)
        const fb = getItem(b.key)
        return (
          fb.comments.length - fa.comments.length ||
          PRIORITY_RANK[a.priority_tier] - PRIORITY_RANK[b.priority_tier]
        )
      }
      if (outSort === 'name') {
        return a.name.localeCompare(b.name)
      }
      return (
        PRIORITY_RANK[a.priority_tier] - PRIORITY_RANK[b.priority_tier] ||
        a.name.localeCompare(b.name)
      )
    })
    return rows
  }, [
    outList,
    outTier,
    outHeur,
    outVenue,
    outQuery,
    outSort,
    onlyWithFeedback,
    getItem,
  ])

  const filteredTransferBars = useMemo(
    () =>
      streamFilter === 'all'
        ? TRANSFER_BAR_ITEMS.filter((item) => item.highlight)
        : TRANSFER_BAR_ITEMS.filter((item) => item.stream === streamFilter),
    [streamFilter],
  )

  const exportCounts = useMemo(() => {
    const counts: Record<ExportCategory, number> = {
      book: 0,
      substack: 0,
      protocol: 0,
      concept: 0,
      busted: 0,
    }
    for (const e of EXPORT_ENTRIES) {
      counts[e.category] += 1
    }
    return counts
  }, [])

  const filteredExports = useMemo(
    () =>
      EXPORT_ENTRIES.filter((entry) => {
        if (entry.category !== exportFilter) return false
        if (onlyWithFeedback) {
          const fb = getItem(entry.key)
          if (fb.up + fb.down + fb.comments.length === 0) return false
        }
        return true
      }),
    [exportFilter, onlyWithFeedback, getItem],
  )

  const setPresetA = (preset: 'cons' | 'base' | 'opt') => {
    const map = {
      cons: [1500, 30, 0.5, 100, 4.5, 30, 16],
      base: [3000, 40, 1.6, 1000, 6.0, 400, 48],
      opt: [5000, 50, 3.6, 5000, 12.5, 2880, 165],
    } as const
    const [n, cf, w, p, pw, m, w3] = map[preset]
    setA1n(n)
    setA1cf(cf)
    setA1w(w)
    setA2p(p)
    setA2pw(pw)
    setA2m(m)
    setA3w(w3)
  }

  // Model A calculations
  const wA1 = a1n * (a1cf / 100) * a1w
  const wA2 = a2p * a2pw + a2m
  const totalW = wA1 + wA2 + a3w
  const cpw = 1_000_000 / Math.max(1, totalW)
  const cpq = cpw * 7
  const vsGD = 132 / cpw
  const shareA2 = (wA2 / Math.max(1, totalW)) * 100
  const aBars = [
    { label: 'StrongMinds Therapy (2024 HLI)', val: 40, color: 'bg-sky-600' },
    { label: 'GiveDirectly Cash (HLI)', val: 7.55, color: 'bg-zinc-400' },
    {
      label: 'Blended Fund ($1M)',
      val: totalW / 1000,
      color: 'bg-teal-600',
    },
    {
      label: '↳ Venues & Hubs only ($500k)',
      val: wA1 / 500,
      color: 'bg-amber-600',
    },
    {
      label: '↳ Pain & Crisis R&D ($250k)',
      val: wA2 / 250,
      color: 'bg-violet-600',
    },
  ]
  const maxABar = Math.max(45, ...aBars.map((b) => b.val))

  // Model B1 calculations
  const rys = b1r * b1t
  const costPerRY = 1_000_000 / rys
  const b1EvM = (rys * b1val) / 1000
  const b1Roi = b1EvM
  const vsMats = 100_000 / costPerRY
  const b1Breakeven = 10 / b1t

  // Model B2 calculations
  const b2Tier = V1_TIERS[b2TierIdx]
  const netBp = (b2p / 100) * b2bp * (1 - b2hc / 100)
  const b2EvM = netBp * b2Tier.v1B * 10
  const b2Lives = (b2EvM * 1_000_000) / 5000

  const copySurvey = async () => {
    const text = SURVEY_QUESTIONS.map(
      (q, i) => `${i + 1}. ${q.title}: ${q.body}`,
    ).join('\n\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopiedSurvey(true)
      window.setTimeout(() => setCopiedSurvey(false), 1800)
    } catch {
      window.prompt('Copy survey questions:', text)
    }
  }

  return (
    <div className="flex flex-col gap-8 pb-16">
      <FloatingTipOverlay />

      {/* ==================== COMPACT HEADER & THE PLAN ==================== */}
      <header className="flex flex-col gap-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-widest text-zinc-500 dark:text-[#8e8e9c]">
            Community Archive Working Draft · Dec 12, 2026
          </p>
          <h1
            className="mt-1.5 text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-4xl"
            style={SERIF}
          >
            The Case for Funding Hosts &amp; Venues
          </h1>
        </div>

        <div className={`${CARD} border-l-[3px] border-l-teal-600 p-4 sm:p-5`}>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            Here&apos;s the Plan
          </p>
          <ol className="mt-2.5 space-y-1.5 text-sm leading-relaxed text-zinc-800 dark:text-zinc-200">
            <li>
              <strong className="font-mono text-teal-700 dark:text-teal-400">
                0.
              </strong>{' '}
              Focus on supporting <strong>hosts and venues</strong> rather than
              an amorphous notion of &ldquo;TPOT.&rdquo;
            </li>
            <li>
              <strong className="font-mono text-teal-700 dark:text-teal-400">
                1.
              </strong>{' '}
              List <strong>TPOT projects</strong> (127 single-project rows
              below).
            </li>
            <li>
              <strong className="font-mono text-teal-700 dark:text-teal-400">
                2.
              </strong>{' '}
              Ask <strong>people that EA cares about</strong> (118 outreach
              targets &amp; referrers) how impactful the host events, venues, or
              the general TPOT online scene were for them, their projects, and
              their mental health.
            </li>
            <li>
              <strong className="font-mono text-teal-700 dark:text-teal-400">
                3.
              </strong>{' '}
              Once we have those responses, argue in terms of the{' '}
              <strong>counterfactual of their projects being made</strong> and{' '}
              <strong>AI researcher hours recovered from burnout</strong>.
            </li>
          </ol>
        </div>

        {/* Main View Switcher + Section Jump Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white/95 px-3 py-2.5 dark:border-[#26262a] dark:bg-[#1b1b1e]/95">
          <div
            role="tablist"
            aria-label="Report views"
            className="inline-flex flex-wrap rounded-lg border border-zinc-200 bg-zinc-100 p-0.5 dark:border-[#2a2a30] dark:bg-zinc-900"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mainTab === 'review'}
              onClick={() => setMainTab('review')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                mainTab === 'review'
                  ? 'bg-zinc-900 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-900'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              Projects, People, Exports &amp; Receipts
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mainTab === 'strategy'}
              onClick={() => setMainTab('strategy')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                mainTab === 'strategy'
                  ? 'bg-zinc-900 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-900'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              Funding Plan, GiveWell Math, Survey &amp; Figure 1
            </button>
          </div>

          <nav
            aria-label="Section links"
            className="flex flex-wrap items-center gap-1"
          >
            {(mainTab === 'review'
              ? REVIEW_JUMP_LINKS
              : STRATEGY_JUMP_LINKS
            ).map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="rounded-md px-2 py-1 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
              >
                {item.label}
              </a>
            ))}
          </nav>
        </div>

        <FeedbackSessionBar />
      </header>

      {/* ==================== TAB 1: REVIEW BOARD (PROJECTS, PEOPLE, EXPORTS, RECEIPTS) ==================== */}
      {mainTab === 'review' ? (
        <div className="flex flex-col gap-12">
          {/* ---------- SECTION 1: 127-ROW MASTER PROJECT DATABASE ---------- */}
          <section id="database" className="flex scroll-mt-20 flex-col gap-4">
            <div
              className={
                projFullScreen
                  ? 'fixed inset-0 z-50 flex flex-col gap-2.5 overflow-hidden bg-white p-4 dark:bg-[#141417] sm:p-5'
                  : `${CARD} flex flex-col gap-3 p-4 sm:p-5`
              }
            >
              {/* Dedicated Card Header: Title left, Full Screen pinned top-right */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <h2
                      className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-2xl"
                      style={SERIF}
                    >
                      1. TPOT Projects ({PROJECTS_DB.length})
                    </h2>
                    <span className={`font-mono text-xs ${MUTED}`}>
                      Showing {filteredProjects.length} of{' '}
                      {projZone === 'excluded'
                        ? EXCLUDED_PROJECTS.length
                        : PROJECTS_DB.length}{' '}
                      · {tierCounts.core} core / {tierCounts.peripheral}{' '}
                      peripheral / {tierCounts.lower} lower-profile
                    </span>
                  </div>
                  <p className={`mt-0.5 text-xs ${MUTED}`}>
                    Click <strong>Read more</strong> on any row for full impact
                    case, founders, and evidence. Hover dotted terms for
                    definitions.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setProjFullScreen(!projFullScreen)}
                  aria-expanded={projFullScreen}
                  className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-[#34343b] dark:bg-zinc-900 dark:text-zinc-200"
                >
                  {projFullScreen ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Exit Full Screen (Esc)
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Full Screen
                    </>
                  )}
                </button>
              </div>

              {/* Filter Toolbar */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex flex-wrap rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                  {(
                    [
                      [
                        'vetted',
                        `Funding case (${vettedCount})`,
                        'The hand-vetted funding-case list: core scene projects, high-profile peripheral projects, and lower-profile projects.',
                      ],
                      [
                        'core',
                        `Core scene (${tierCounts.core})`,
                        CASE_TIER_TIPS.core,
                      ],
                      [
                        'peripheral',
                        `Peripheral (${tierCounts.peripheral})`,
                        CASE_TIER_TIPS.peripheral,
                      ],
                      [
                        'lower',
                        `Lower-profile (${tierCounts.lower})`,
                        CASE_TIER_TIPS.lower,
                      ],
                      [
                        'long_tail',
                        `Long tail (${tierCounts.long_tail})`,
                        CASE_TIER_TIPS.long_tail,
                      ],
                      [
                        'all',
                        `All (${PROJECTS_DB.length})`,
                        `All ${PROJECTS_DB.length} audited single projects, excluding the ${EXCLUDED_PROJECTS.length} audited rejections.`,
                      ],
                      [
                        'high_credit',
                        `Credit ≥60% (${highCreditCount})`,
                        'Projects with ≥60% rough estimated counterfactual TPOT credit — outputs that very likely would not exist, or would look substantially different, without TPOT.',
                      ],
                      [
                        'excluded',
                        `Excluded (${EXCLUDED_PROJECTS.length})`,
                        `Explicitly Excluded: ${EXCLUDED_PROJECTS.length} audited single projects kept out of the wins ledger due to incubation outside Core TPOT, name collisions, or minimal counterfactual credit.`,
                      ],
                    ] as const
                  ).map(([val, label, tip]) => (
                    <button
                      key={val}
                      type="button"
                      data-tip={tip}
                      onClick={() => setProjZone(val)}
                      aria-pressed={projZone === val}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        projZone === val
                          ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                          : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <select
                  value={projSort}
                  onChange={(e) => setProjSort(e.target.value as ProjectSort)}
                  aria-label="Sort projects"
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-800 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <option value="case_tier">Sort: Funding-Case Tier</option>
                  <option value="weighted_impact">
                    Sort: TPOT-Weighted Impact (Impact × Credit)
                  </option>
                  <option value="impact_desc">Sort: Impact (High → Low)</option>
                  <option value="credit_desc">Sort: TPOT Credit %</option>
                  <option value="ea_rel">Sort: EA Relevance</option>
                  <option value="votes_desc">Sort: Net Votes (👍 − 👎)</option>
                  <option value="comments_desc">
                    Sort: Most Discussed (💬)
                  </option>
                  <option value="core_impact">Sort: Core TPOT First</option>
                  <option value="impact_asc">Sort: Impact (Low → High)</option>
                  <option value="category">Sort: Category</option>
                  <option value="name">Sort: Name (A–Z)</option>
                </select>

                <div className="relative min-w-[200px] flex-1">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={projQuery}
                    onChange={(e) => setProjQuery(e.target.value)}
                    placeholder="Search project, founder, @handle, impact…"
                    className="w-full rounded-lg border border-zinc-200 bg-white py-1.5 pl-8 pr-3 text-xs text-zinc-900 focus:border-teal-500 focus:outline-none dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
              </div>

              {/* Category filter chips */}
              {projZone !== 'excluded' ? (
                <div className="flex flex-wrap gap-1">
                  {projectCategories.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => setProjCat(c.name)}
                      aria-pressed={projCat === c.name}
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                        projCat === c.name
                          ? 'border-teal-600 bg-teal-600 text-white'
                          : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-300'
                      }`}
                    >
                      {c.name} ({c.count})
                    </button>
                  ))}
                </div>
              ) : null}

              {/* Thin-Row Projects Table */}
              <div
                className={`overflow-auto rounded-lg border border-zinc-200 dark:border-[#2a2a30] ${
                  projFullScreen ? 'min-h-0 flex-1' : 'max-h-[72vh]'
                }`}
              >
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-zinc-50/95 backdrop-blur dark:bg-[#1d1d22]/95">
                    <tr className="border-b border-zinc-200 font-mono text-[10px] uppercase tracking-wider text-zinc-500 dark:border-[#2a2a30] dark:text-zinc-400">
                      <th className="w-[122px] px-2 py-2">Vote</th>
                      <th
                        className="w-[64px] cursor-pointer px-2 py-2 hover:text-zinc-900 dark:hover:text-zinc-100"
                        onClick={() =>
                          setProjSort(
                            projSort === 'impact_desc'
                              ? 'impact_asc'
                              : 'impact_desc',
                          )
                        }
                        data-tip="Overall real-world impact score (1–100) weighing funding/revenue scale, users/papers/institutions, and permanence. Click to toggle sort."
                      >
                        Impact{' '}
                        {projSort === 'impact_asc'
                          ? '▴'
                          : projSort === 'impact_desc'
                            ? '▾'
                            : ''}
                      </th>
                      <th
                        className="w-[66px] cursor-pointer px-2 py-2 hover:text-zinc-900 dark:hover:text-zinc-100"
                        onClick={() =>
                          setProjSort(
                            projSort === 'credit_desc'
                              ? 'weighted_impact'
                              : 'credit_desc',
                          )
                        }
                        data-tip="Rough working counterfactual estimate (5%–95%) of how much of this project's existence, direction, or scale is attributable to TPOT. Click to sort."
                      >
                        Credit{' '}
                        {projSort === 'credit_desc'
                          ? '▾'
                          : projSort === 'weighted_impact'
                            ? '★'
                            : ''}
                      </th>
                      <th
                        className="w-[74px] cursor-pointer px-2 py-2 hover:text-zinc-900 dark:hover:text-zinc-100"
                        onClick={() => setProjSort('ea_rel')}
                        data-tip="EA / AI Safety Relevance: High = AI safety, extreme suffering reduction, metascience, or state capacity; Medium = talent, mental health, epistemics, or hubs; Cultural = indie art, books, consumer products."
                      >
                        EA {projSort === 'ea_rel' ? '▾' : ''}
                      </th>
                      <th className="min-w-[165px] px-2 py-2">Project</th>
                      <th
                        className="min-w-[140px] max-w-[180px] px-2 py-2"
                        data-tip="Founders plus Early Core TPOT Ties (% of outgoing pre-breakout replies directed at Core TPOT accounts). Hover the tie % or click Read more."
                      >
                        Founders &amp; Ties
                      </th>
                      <th className="min-w-[260px] px-2 py-2">
                        Summary &amp; Impact Case
                      </th>
                      <th className="min-w-[115px] max-w-[155px] px-2 py-2">
                        Funding
                      </th>
                      <th className="min-w-[95px] px-2 py-2">Links</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-[#24242a]">
                    {filteredProjects.map((r) => {
                      const isExcluded = r.ecosystem_zone === 'Excluded'
                      const itemKey = isExcluded
                        ? `excluded:${r.id}`
                        : `project:${r.id}`
                      const isExpanded = Boolean(expandedProjects[itemKey])
                      const p = isExcluded ? null : (r as ProjectEntry)
                      const caseInfo = isExcluded ? undefined : CASE_TIERS[r.id]
                      const zTone =
                        r.ecosystem_zone === 'Core TPOT'
                          ? 'teal'
                          : r.ecosystem_zone === 'Softer Rim'
                            ? 'sky'
                            : 'rose'
                      const scTone = p
                        ? p.impact_score >= 84
                          ? 'teal'
                          : p.impact_score >= 70
                            ? 'sky'
                            : p.impact_score >= 55
                              ? 'amber'
                              : 'rose'
                        : 'rose'
                      const crTone = p
                        ? p.tpot_credit_pct >= 70
                          ? 'teal'
                          : p.tpot_credit_pct >= 40
                            ? 'sky'
                            : 'amber'
                        : 'rose'
                      const eaTone = p
                        ? p.ea_relevance === 'High'
                          ? 'violet'
                          : p.ea_relevance === 'Medium'
                            ? 'sky'
                            : 'amber'
                        : 'rose'
                      const tieTip = explainEarlyTies(
                        r.early_tpot_tie_pct,
                        r.founders || 'this founder',
                      )
                      const links: SourceLink[] = (r.primary_urls || [])
                        .slice(0, isExpanded ? 4 : 2)
                        .map((u, idx) => ({ label: urlLabel(u, idx), href: u }))

                      return (
                        <Fragment key={itemKey}>
                          <tr className="align-middle hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40">
                            <td className="px-2 py-1.5 align-top">
                              <ItemFeedbackControls itemKey={itemKey} compact />
                            </td>
                            <td className="px-2 py-1.5 align-top">
                              {p ? (
                                <PillBadge
                                  compact
                                  tone={scTone}
                                  tip={`Score ${p.impact_score}/100 (${p.impact_tier}): ${p.impact_rationale}`}
                                >
                                  {p.impact_score}
                                </PillBadge>
                              ) : (
                                <PillBadge compact tone="rose">
                                  Excl.
                                </PillBadge>
                              )}
                            </td>
                            <td className="px-2 py-1.5 align-top">
                              {p ? (
                                <PillBadge
                                  compact
                                  tone={crTone}
                                  tip={`Rough counterfactual TPOT credit: ~${p.tpot_credit_pct}% (weighted impact = ${p.weighted_impact}).`}
                                >
                                  ~{p.tpot_credit_pct}%
                                </PillBadge>
                              ) : (
                                <span className={MUTED}>—</span>
                              )}
                            </td>
                            <td className="px-2 py-1.5 align-top">
                              {p ? (
                                <PillBadge
                                  compact
                                  tone={eaTone}
                                  tip={EA_TIPS[p.ea_relevance]}
                                >
                                  {p.ea_relevance}
                                </PillBadge>
                              ) : (
                                <span className={MUTED}>—</span>
                              )}
                            </td>
                            <td className="px-2 py-1.5 align-top">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                                  {r.project_name}
                                </span>
                                {caseInfo ? null : (
                                  <PillBadge
                                    compact
                                    tone={zTone}
                                    tip={ZONE_TIPS[r.ecosystem_zone]}
                                  >
                                    {r.ecosystem_zone === 'Core TPOT'
                                      ? 'Graph core'
                                      : r.ecosystem_zone === 'Softer Rim'
                                        ? 'Graph rim'
                                        : 'Excl'}
                                  </PillBadge>
                                )}
                                {caseInfo ? (
                                  <PillBadge
                                    compact
                                    tone={
                                      caseInfo.tier === 'core'
                                        ? 'teal'
                                        : caseInfo.tier === 'peripheral'
                                          ? 'sky'
                                          : 'amber'
                                    }
                                    tip={CASE_TIER_TIPS[caseInfo.tier]}
                                  >
                                    {caseInfo.group ??
                                      CASE_TIER_LABEL[caseInfo.tier]}
                                  </PillBadge>
                                ) : null}
                              </div>
                              {isExpanded ? (
                                <div className={`mt-0.5 text-[11px] ${MUTED}`}>
                                  {r.id} · {r.category}
                                </div>
                              ) : null}
                            </td>
                            <td className="max-w-[180px] px-2 py-1.5 align-top">
                              <div
                                className={
                                  isExpanded
                                    ? 'text-[11.5px] text-zinc-800 dark:text-zinc-200'
                                    : 'truncate text-[11.5px] text-zinc-800 dark:text-zinc-200'
                                }
                                title={!isExpanded ? r.founders : undefined}
                              >
                                {r.founders}
                              </div>
                              <div className="font-mono text-[10.5px] text-zinc-500 dark:text-zinc-400">
                                <Tip text={tieTip}>
                                  {isExpanded
                                    ? r.early_tpot_tie_pct
                                    : shortTieSummary(r.early_tpot_tie_pct)}
                                </Tip>
                              </div>
                            </td>
                            <td className="px-2 py-1.5 align-top">
                              {isExpanded ? (
                                <div className="space-y-1 text-[11.5px] leading-relaxed">
                                  <div className="text-zinc-800 dark:text-zinc-200">
                                    {r.what_it_is}
                                  </div>
                                  <div className="text-zinc-800 dark:text-zinc-200">
                                    <strong>Impact:</strong> {r.impact_case}
                                  </div>
                                  <div className={MUTED}>
                                    <strong>Evidence:</strong>{' '}
                                    {r.evidence_and_attribution}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => toggleProjectExpand(itemKey)}
                                    className="inline-flex items-center gap-0.5 font-mono text-[11px] font-medium text-teal-700 hover:underline dark:text-teal-400"
                                  >
                                    Show less
                                    <ChevronUp className="h-3 w-3" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-2">
                                  <span className="line-clamp-1 flex-1 text-[11.5px] text-zinc-700 dark:text-zinc-300">
                                    {p?.impact_rationale || r.impact_case}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => toggleProjectExpand(itemKey)}
                                    className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] font-medium text-teal-700 hover:underline dark:text-teal-400"
                                  >
                                    Read more
                                    <ChevronDown className="h-3 w-3" />
                                  </button>
                                </div>
                              )}
                            </td>
                            <td className="max-w-[155px] px-2 py-1.5 align-top">
                              <div
                                className={
                                  isExpanded
                                    ? 'text-[11px] text-zinc-700 dark:text-zinc-300'
                                    : 'truncate text-[11px] text-zinc-700 dark:text-zinc-300'
                                }
                                title={
                                  !isExpanded ? r.funding_summary : undefined
                                }
                              >
                                {r.funding_summary}
                              </div>
                            </td>
                            <td className="px-2 py-1.5 align-top">
                              <SourcePills
                                links={links}
                                emptyLabel="—"
                                compact
                              />
                            </td>
                          </tr>
                          <ItemCommentDrawerRow
                            itemKey={itemKey}
                            itemLabel={r.project_name}
                            colSpan={9}
                          />
                        </Fragment>
                      )
                    })}
                    {filteredProjects.length === 0 ? (
                      <tr>
                        <td
                          colSpan={9}
                          className={`px-4 py-8 text-center text-xs ${MUTED}`}
                        >
                          No projects match your current filters.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* ---------- SECTION 2: 118-ROW PEOPLE TO REACH OUT TO ---------- */}
          <section id="outreach" className="flex scroll-mt-20 flex-col gap-4">
            <div
              className={
                outFullScreen
                  ? 'fixed inset-0 z-50 flex flex-col gap-2.5 overflow-hidden bg-white p-4 dark:bg-[#141417] sm:p-5'
                  : `${CARD} flex flex-col gap-3 p-4 sm:p-5`
              }
            >
              {/* Dedicated Card Header: Title left, Full Screen pinned top-right */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <h2
                      className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-2xl"
                      style={SERIF}
                    >
                      2. People to Reach Out To ({OUTREACH_DB.length})
                    </h2>
                    <span className={`font-mono text-xs ${MUTED}`}>
                      Showing {filteredOutreach.length} of {OUTREACH_DB.length}{' '}
                      · 98 Direct Targets + 20 Referrers
                    </span>
                  </div>
                  <p className={`mt-0.5 text-xs ${MUTED}`}>
                    Thumbs up the strongest witnesses, thumbs down anyone to
                    skip, or comment if you can make a warm intro. Click{' '}
                    <strong>Read more</strong> for full evidence, intro path,
                    and suggested ask.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setOutFullScreen(!outFullScreen)}
                  aria-expanded={outFullScreen}
                  className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-[#34343b] dark:bg-zinc-900 dark:text-zinc-200"
                >
                  {outFullScreen ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Exit Full Screen (Esc)
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Full Screen
                    </>
                  )}
                </button>
              </div>

              {/* Collapsible Methodology Note */}
              <details className="rounded-lg border border-zinc-200 bg-zinc-50/70 px-3 py-2 text-xs dark:border-[#2a2a30] dark:bg-zinc-900/50">
                <summary className="cursor-pointer font-medium text-zinc-800 dark:text-zinc-200">
                  How this list was built (Discovery Heuristics &amp; Priority
                  Tiers)
                </summary>
                <div className={`mt-2 space-y-1.5 leading-relaxed ${MUTED}`}>
                  <p>
                    <strong className="text-zinc-800 dark:text-zinc-200">
                      Verified Venue Tweet (58):
                    </strong>{' '}
                    Legible AI safety, frontier-lab, EA, policy, or founder bio
                    plus a verified public tweet naming Vibecamp, JessCamp, Casa
                    Tilo, Fractal, Commons SF, Jhourney, or Lighthaven.
                  </p>
                  <p>
                    <strong className="text-zinc-800 dark:text-zinc-200">
                      Heavy Host &amp; Core Overlap (40):
                    </strong>{' '}
                    High-legibility AI safety, frontier-lab, EA, and metascience
                    figures (<code>@AmandaAskell</code>,{' '}
                    <code>@NeelNanda5</code>, <code>@TheZvi</code>,{' '}
                    <code>@RyanGreenblatt</code>, etc.) selected via verified
                    social-graph interaction counts with core hosts and
                    Community Archive members.
                  </p>
                  <p>
                    <strong className="text-zinc-800 dark:text-zinc-200">
                      Super-Connector Referrers (20):
                    </strong>{' '}
                    Core venue hosts, AI-safety bridge referrers, and scene
                    connectors who know private/lurker attendees.
                  </p>
                </div>
              </details>

              {/* Outreach Filter Toolbar */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex flex-wrap rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                  {(
                    [
                      ['outreach_target', 'Targets (98)'],
                      ['referrer', 'Referrers (20)'],
                      ['all', 'All (118)'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setOutList(val)}
                      aria-pressed={outList === val}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        outList === val
                          ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                          : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex flex-wrap rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                  {(
                    [
                      ['all', 'All'],
                      ['P1_Immediate', 'P1'],
                      ['P2_High_Value', 'P2'],
                      ['P3_Targeted_Backfill', 'P3'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setOutTier(val)}
                      aria-pressed={outTier === val}
                      className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                        outTier === val
                          ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                          : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <select
                  value={outHeur}
                  onChange={(e) => setOutHeur(e.target.value)}
                  aria-label="Filter by discovery heuristic"
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-800 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <option value="">All Heuristics</option>
                  <option value="Verified Venue Tweet">
                    Verified Venue Tweet (58)
                  </option>
                  <option value="Heavy Host & Core Overlap">
                    Heavy Host &amp; Core Overlap (40)
                  </option>
                  <option value="Core Venue Host">Core Venue Host (9)</option>
                  <option value="AI-Safety Bridge Referrer">
                    AI-Safety Bridge Referrer (4)
                  </option>
                  <option value="Scene Super-Connector">
                    Scene Super-Connector (7)
                  </option>
                </select>

                <select
                  value={outVenue}
                  onChange={(e) => setOutVenue(e.target.value)}
                  aria-label="Filter by venue"
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-800 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <option value="">All Venues</option>
                  <option value="vibecamp">Vibecamp</option>
                  <option value="jesscamp">JessCamp</option>
                  <option value="casa tilo">Casa Tilo</option>
                  <option value="fractal">Fractal</option>
                  <option value="commons sf">Commons SF</option>
                  <option value="jhourney">Jhourney / Jhana</option>
                  <option value="lighthaven">Lighthaven</option>
                </select>

                <select
                  value={outSort}
                  onChange={(e) => setOutSort(e.target.value as OutreachSort)}
                  aria-label="Sort contacts"
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-800 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <option value="priority">Sort: Priority (P1 → P3)</option>
                  <option value="votes_desc">Sort: Net Votes (👍 − 👎)</option>
                  <option value="comments_desc">
                    Sort: Most Discussed (💬)
                  </option>
                  <option value="name">Sort: Name (A–Z)</option>
                </select>

                <div className="relative min-w-[180px] flex-1">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={outQuery}
                    onChange={(e) => setOutQuery(e.target.value)}
                    placeholder="Search name, @handle, Anthropic, OpenAI…"
                    className="w-full rounded-lg border border-zinc-200 bg-white py-1.5 pl-8 pr-3 text-xs text-zinc-900 focus:border-teal-500 focus:outline-none dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </div>
              </div>

              {/* Thin-Row Outreach Table */}
              <div
                className={`overflow-auto rounded-lg border border-zinc-200 dark:border-[#2a2a30] ${
                  outFullScreen ? 'min-h-0 flex-1' : 'max-h-[68vh]'
                }`}
              >
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-zinc-50/95 backdrop-blur dark:bg-[#1d1d22]/95">
                    <tr className="border-b border-zinc-200 font-mono text-[10px] uppercase tracking-wider text-zinc-500 dark:border-[#2a2a30] dark:text-zinc-400">
                      <th className="w-[122px] px-2 py-2">Vote</th>
                      <th className="min-w-[165px] px-2 py-2">
                        Person &amp; Tier
                      </th>
                      <th
                        className="w-[125px] px-2 py-2"
                        data-tip="Discovery rule that surfaced this contact: Verified Venue Tweet, Heavy Host & Core Overlap, or Referrer role."
                      >
                        Heuristic
                      </th>
                      <th className="min-w-[175px] max-w-[230px] px-2 py-2">
                        Role / Affiliation
                      </th>
                      <th className="min-w-[115px] max-w-[150px] px-2 py-2">
                        Venues
                      </th>
                      <th className="min-w-[260px] px-2 py-2">
                        Evidence, Intro &amp; Ask
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-[#24242a]">
                    {filteredOutreach.map((r) => {
                      const isExpanded = Boolean(expandedPeople[r.key])
                      const pTone =
                        r.priority_tier === 'P1_Immediate'
                          ? 'teal'
                          : r.priority_tier === 'P2_High_Value'
                            ? 'sky'
                            : 'amber'
                      const pLabel =
                        r.priority_tier === 'P1_Immediate'
                          ? 'P1'
                          : r.priority_tier === 'P2_High_Value'
                            ? 'P2'
                            : 'P3'
                      const hTone =
                        r.discovery_heuristic === 'Verified Venue Tweet'
                          ? 'teal'
                          : r.discovery_heuristic ===
                              'Heavy Host & Core Overlap'
                            ? 'violet'
                            : 'sky'
                      const hShort =
                        r.discovery_heuristic === 'Verified Venue Tweet'
                          ? 'Venue Tweet'
                          : r.discovery_heuristic ===
                              'Heavy Host & Core Overlap'
                            ? 'Host Overlap'
                            : r.discovery_heuristic === 'Core Venue Host'
                              ? 'Venue Host'
                              : r.discovery_heuristic ===
                                  'AI-Safety Bridge Referrer'
                                ? 'Bridge Ref'
                                : 'Connector'
                      const handleClean = r.handle.replace(/^@/, '')

                      return (
                        <Fragment key={r.key}>
                          <tr className="align-top hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40">
                            <td className="px-2 py-1.5">
                              <ItemFeedbackControls itemKey={r.key} compact />
                            </td>
                            <td className="px-2 py-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                                  {r.name}
                                </span>
                                <PillBadge compact tone={pTone}>
                                  {pLabel}
                                </PillBadge>
                              </div>
                              <a
                                href={`https://x.com/${handleClean}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-mono text-[10.5px] text-sky-700 hover:underline dark:text-sky-400"
                              >
                                {r.handle}
                              </a>
                            </td>
                            <td className="px-2 py-1.5">
                              <PillBadge
                                compact
                                tone={hTone}
                                tip={HEURISTIC_TIPS[r.discovery_heuristic]}
                              >
                                {hShort}
                              </PillBadge>
                            </td>
                            <td className="max-w-[230px] px-2 py-1.5">
                              <div
                                className={
                                  isExpanded
                                    ? 'text-[11.5px] text-zinc-800 dark:text-zinc-200'
                                    : 'truncate text-[11.5px] text-zinc-800 dark:text-zinc-200'
                                }
                                title={
                                  !isExpanded ? r.role_affiliation : undefined
                                }
                              >
                                {r.role_affiliation}
                              </div>
                            </td>
                            <td className="max-w-[150px] px-2 py-1.5">
                              <div
                                className={
                                  isExpanded
                                    ? 'text-[11px] text-zinc-700 dark:text-zinc-300'
                                    : 'truncate text-[11px] text-zinc-700 dark:text-zinc-300'
                                }
                                title={
                                  !isExpanded ? r.venues_connected : undefined
                                }
                              >
                                {r.venues_connected}
                              </div>
                            </td>
                            <td className="px-2 py-1.5">
                              {isExpanded ? (
                                <div className="space-y-1 text-[11.5px] leading-relaxed">
                                  <div className="text-zinc-800 dark:text-zinc-200">
                                    <strong>Evidence:</strong>{' '}
                                    {r.evidence_summary}
                                  </div>
                                  <div className="font-mono text-[11px] text-zinc-700 dark:text-zinc-300">
                                    <strong>Warm intro:</strong>{' '}
                                    {r.warm_intro_path}
                                  </div>
                                  <div className={MUTED}>
                                    <strong>Suggested ask:</strong>{' '}
                                    {r.suggested_ask}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                    {r.evidence_tweet_url ? (
                                      <SourcePills
                                        compact
                                        links={[
                                          {
                                            label: 'Tweet Receipt',
                                            href: r.evidence_tweet_url,
                                          },
                                        ]}
                                      />
                                    ) : null}
                                    <button
                                      type="button"
                                      onClick={() => togglePersonExpand(r.key)}
                                      className="inline-flex items-center gap-0.5 font-mono text-[11px] font-medium text-teal-700 hover:underline dark:text-teal-400"
                                    >
                                      Show less
                                      <ChevronUp className="h-3 w-3" />
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex items-center gap-2">
                                  <span className="line-clamp-1 flex-1 text-[11.5px] text-zinc-700 dark:text-zinc-300">
                                    {r.evidence_summary}
                                  </span>
                                  {r.evidence_tweet_url ? (
                                    <a
                                      href={r.evidence_tweet_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex shrink-0 items-center gap-0.5 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10.5px] text-sky-700 hover:border-sky-400 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-sky-400"
                                    >
                                      Tweet
                                      <ExternalLink className="h-2.5 w-2.5" />
                                    </a>
                                  ) : null}
                                  <button
                                    type="button"
                                    onClick={() => togglePersonExpand(r.key)}
                                    className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] font-medium text-teal-700 hover:underline dark:text-teal-400"
                                  >
                                    Read more
                                    <ChevronDown className="h-3 w-3" />
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                          <ItemCommentDrawerRow
                            itemKey={r.key}
                            itemLabel={`${r.name} (${r.handle})`}
                            colSpan={6}
                          />
                        </Fragment>
                      )
                    })}
                    {filteredOutreach.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className={`px-4 py-8 text-center text-xs ${MUTED}`}
                        >
                          No outreach contacts match your current filters.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* ---------- SECTION 3: CULTURAL & INTELLECTUAL EXPORTS ---------- */}
          <section id="flows" className="flex scroll-mt-20 flex-col gap-5">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-widest text-zinc-500 dark:text-[#8e8e9c]">
                181+ Books, Substacks &amp; Practices + 97 Concepts Audited
              </p>
              <h2
                className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100"
                style={SERIF}
              >
                3. Cultural &amp; Intellectual Exports
              </h2>
              <p className={`mt-1.5 max-w-4xl ${BODY}`}>
                Core TPOT repeatedly incubates books, somatic/meditative
                practices, indie writers, and psychological frames years before
                they spread to Rationalism, Silicon Valley, and mainstream media
                — while Rationalism feeds markets, AI safety engineering, and
                forecasting back into TPOT.
              </p>
            </div>

            {/* Figure 2 Concentration Bars */}
            <div className={`${CARD} flex flex-col gap-3.5 p-4 sm:p-5`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Figure 2 · Verified Outward Transfers From Core TPOT
                    (&ldquo;agentic&rdquo; Dropped After Audit)
                  </p>
                  <h3 className="mt-0.5 text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Early Core TPOT Concentration vs. Broader Twitter Baseline
                  </h3>
                </div>
                <div className="inline-flex flex-wrap rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                  {(
                    [
                      ['all', 'Top Highlights (12)'],
                      ['book', 'Books'],
                      ['substack', 'Substacks'],
                      ['protocol', 'Practices'],
                      ['concept', 'Concepts'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setStreamFilter(val)}
                      aria-pressed={streamFilter === val}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        streamFilter === val
                          ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                          : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                {filteredTransferBars.map((item) => {
                  const maxMult = Math.max(
                    ...filteredTransferBars.map((i) => i.mult),
                    10,
                  )
                  const pct = Math.max(4, (item.mult / maxMult) * 100)
                  return (
                    <div
                      key={`${item.stream}-${item.label}`}
                      className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[210px_1fr_240px] sm:gap-3"
                    >
                      <div className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-200">
                        {item.label}
                      </div>
                      <div className="h-2.5 overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800">
                        <div
                          className={`h-full rounded-full ${item.colorClass}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="font-mono text-[11px] text-zinc-600 dark:text-zinc-400 sm:text-right">
                        {item.tag}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Bidirectional Flow Tables */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <FlowTableCard
                accentClass="border-t-teal-600 dark:border-t-teal-400"
                eyebrow="Flow 1 · Core TPOT → Rationalist & Progress"
                title="Where TPOT Sits Upstream of Rationalism"
                headColLabel="Head Start"
                jumpColLabel="Downstream Jump"
                rows={FLOW_UPSTREAM_TPOT}
              />
              <FlowTableCard
                accentClass="border-t-sky-600 dark:border-t-sky-400"
                eyebrow="Flow 2 · Rationalist & Progress → Core TPOT"
                title="Where Rationalism Sits Upstream of TPOT"
                headColLabel="Rat/Prog Head Start"
                jumpColLabel="TPOT Catch-Up"
                rows={FLOW_UPSTREAM_RAT}
              />
            </div>

            {/* 5-Tab 41-Item Sourced Export Catalog */}
            <div className={`${CARD} flex flex-col gap-3 p-4 sm:p-5`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Sourced Export Catalog ({EXPORT_ENTRIES.length} Items · One
                    Row Per Item) · Vote &amp; Comment on Any Entry
                  </p>
                  <h3 className="mt-0.5 text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Books, Substacks, Practices, Concepts — Plus Overclaims
                    Dropped
                  </h3>
                </div>
                <div className="inline-flex flex-wrap rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                  {(
                    [
                      ['book', `Books (${exportCounts.book})`],
                      ['substack', `Substacks (${exportCounts.substack})`],
                      ['protocol', `Practices (${exportCounts.protocol})`],
                      ['concept', `Concepts (${exportCounts.concept})`],
                      ['busted', `Dropped (${exportCounts.busted})`],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setExportFilter(val)}
                      aria-pressed={exportFilter === val}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        exportFilter === val
                          ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                          : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-[#2a2a30]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200 bg-zinc-50 font-mono text-[10px] uppercase tracking-wider text-zinc-500 dark:border-[#2a2a30] dark:bg-[#1d1d22] dark:text-zinc-400">
                      <th className="w-[122px] px-2.5 py-2">Vote</th>
                      <th className="min-w-[175px] px-2.5 py-2">
                        Artifact / Idea
                      </th>
                      <th className="w-[105px] px-2.5 py-2 text-right">
                        Early vs. Base
                      </th>
                      <th className="w-[105px] px-2.5 py-2 text-right">
                        vs. Rat/Prog
                      </th>
                      <th className="min-w-[260px] px-2.5 py-2">
                        How It Spread &amp; Downstream Proof
                      </th>
                      <th className="min-w-[140px] px-2.5 py-2">Receipts</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-[#24242a]">
                    {filteredExports.map((e) => (
                      <Fragment key={e.key}>
                        <tr className="align-top hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40">
                          <td className="px-2.5 py-2">
                            <ItemFeedbackControls itemKey={e.key} compact />
                          </td>
                          <td className="px-2.5 py-2 font-semibold text-zinc-900 dark:text-zinc-100">
                            {e.name}
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono text-zinc-700 dark:text-zinc-300">
                            {e.earlyVsBase}
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono text-zinc-700 dark:text-zinc-300">
                            {e.tpotVsRat}
                          </td>
                          <td className="px-2.5 py-2 text-[11.5px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                            {e.desc}
                          </td>
                          <td className="px-2.5 py-2">
                            <SourcePills
                              links={e.links}
                              emptyLabel="—"
                              compact
                            />
                          </td>
                        </tr>
                        <ItemCommentDrawerRow
                          itemKey={e.key}
                          itemLabel={e.name}
                          colSpan={6}
                        />
                      </Fragment>
                    ))}
                    {filteredExports.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className={`px-4 py-6 text-center text-xs ${MUTED}`}
                        >
                          No voted or commented items in this tab yet.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* ---------- SECTION 4: OUTWARD CREDIT RECEIPTS ---------- */}
          <section id="receipts" className="flex scroll-mt-20 flex-col gap-4">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-widest text-zinc-500 dark:text-[#8e8e9c]">
                Verbatim Primary Sources · Outsiders Crediting the Scene + Hosts
                Explaining Why They Burn Out
              </p>
              <h2
                className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100"
                style={SERIF}
              >
                4. Outward Credit Receipts &amp; The Host Bottleneck
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
                <div className="flex items-center justify-between gap-2">
                  <PillBadge tone="sky">Design &amp; Tech · 62k flw</PillBadge>
                  <span className={`font-mono text-[11px] ${MUTED}`}>2020</span>
                </div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Andy Matuschak (HCI / Ex-Apple)
                </h3>
                <blockquote className={`text-xs leading-relaxed ${MUTED}`}>
                  &ldquo;Unsettling: basically *all* my significant life
                  improvements from the past few years are attributable to
                  Twitter. It&apos;s responsible (directly/indirectly) for all
                  my important new relationships... all my current projects, my
                  income...&rdquo;
                </blockquote>
                <SourcePills
                  compact
                  links={[
                    {
                      label: 'Tweet (to @nickcammarata)',
                      href: 'https://x.com/andy_matuschak/status/1321684952119828480',
                    },
                    {
                      label: 'On @Meaningness',
                      href: 'https://x.com/andy_matuschak/status/1282542882780360706',
                    },
                  ]}
                />
              </div>

              <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
                <div className="flex items-center justify-between gap-2">
                  <PillBadge tone="sky">Media / Tech CEO · 121k flw</PillBadge>
                  <span className={`font-mono text-[11px] ${MUTED}`}>
                    Jun 2025
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Dan Shipper (CEO, Every) &amp; Christine Peterson (Foresight
                  Co-founder)
                </h3>
                <blockquote className={`text-xs leading-relaxed ${MUTED}`}>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    Dan Shipper:
                  </strong>{' '}
                  &ldquo;The New York Times did a profile on me and @every a
                  couple weeks ago, and this [Jhourney retreat] felt
                  better.&rdquo; ·{' '}
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    Christine Peterson (Foresight):
                  </strong>{' '}
                  &ldquo;Agree it&apos;s life-changing. I was able to get into
                  jhana 4 repeatedly.&rdquo;
                </blockquote>
                <SourcePills
                  compact
                  links={[
                    {
                      label: 'Dan Shipper',
                      href: 'https://x.com/danshipper/status/1933990021767352462',
                    },
                    {
                      label: 'Christine Peterson',
                      href: 'https://x.com/lifeext/status/1765086018217365720',
                    },
                    {
                      label: 'Nora Belrose',
                      href: 'https://x.com/norabelrose/status/1802378489129259273',
                    },
                    {
                      label: 'Robert Long',
                      href: 'https://x.com/rgblong/status/1585769612540518401',
                    },
                  ]}
                />
              </div>

              <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
                <div className="flex items-center justify-between gap-2">
                  <PillBadge tone="violet">AI Labs &amp; NYU</PillBadge>
                  <span className={`font-mono text-[11px] ${MUTED}`}>
                    2024–26
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Anthropic, Microsoft Research &amp; David Chalmers
                </h3>
                <blockquote className={`text-xs leading-relaxed ${MUTED}`}>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    Dimitris Papailiopoulos (MSR):
                  </strong>{' '}
                  &ldquo;related to the view of them as simulators in
                  superposition [citing @repligate]&rdquo; ·{' '}
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    David Chalmers (NYU):
                  </strong>{' '}
                  added 8 pages on &ldquo;the simulators framework, the persona
                  selection hypothesis.&rdquo;
                </blockquote>
                <SourcePills
                  compact
                  links={[
                    {
                      label: 'MSR Paper Tweet',
                      href: 'https://x.com/DimitrisPapail/status/1844463075442950229',
                    },
                    {
                      label: 'Chalmers (990♥)',
                      href: 'https://x.com/davidchalmers42/status/2044097665743335508',
                    },
                    {
                      label: 'Anthropic PSM',
                      href: 'https://alignment.anthropic.com/2026/psm/',
                    },
                  ]}
                />
              </div>

              <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
                <div className="flex items-center justify-between gap-2">
                  <PillBadge tone="teal">Founders &amp; Campuses</PillBadge>
                  <span className={`font-mono text-[11px] ${MUTED}`}>
                    2020–26
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Roam ($200M), Fractal Tech &amp; Global Campuses
                </h3>
                <blockquote className={`text-xs leading-relaxed ${MUTED}`}>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    Conor White-Sullivan (Roam):
                  </strong>{' '}
                  &ldquo;@visakanv... is the guy who taught me how to
                  twitter.&rdquo; ·{' '}
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    Tyler Alterman:
                  </strong>{' '}
                  &ldquo;15 [neighborhood campuses] are launching all over the
                  world&rdquo; + SF&apos;s <code>cool4school</code> + Fractal
                  Tech acquired AI startup.
                </blockquote>
                <SourcePills
                  compact
                  links={[
                    {
                      label: 'Roam→Visa',
                      href: 'https://x.com/Conaw/status/1316197982966956032',
                    },
                    {
                      label: 'Fractal Exit',
                      href: 'https://x.com/__drewface/status/1983942128829968580',
                    },
                    {
                      label: '15 Campuses',
                      href: 'https://x.com/TylerAlterman/status/1935510431709430051',
                    },
                  ]}
                />
              </div>

              <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
                <div className="flex items-center justify-between gap-2">
                  <PillBadge tone="sky">Outsider Builders</PillBadge>
                  <span className={`font-mono text-[11px] ${MUTED}`}>
                    2023–26
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Founders &amp; Outsiders Crediting Key Nodes
                </h3>
                <blockquote className={`text-xs leading-relaxed ${MUTED}`}>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    @GarshytHoel:
                  </strong>{' '}
                  adult happiness 4/10 turned around by one{' '}
                  <code>@nickcammarata</code> thread ·{' '}
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    @yacineMTB (381k):
                  </strong>{' '}
                  entered TPOT → Dingboard → X/xAI → hardware startup ·{' '}
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    @danielgolliher:
                  </strong>{' '}
                  credited Visa on Max NY post #100.
                </blockquote>
                <SourcePills
                  compact
                  links={[
                    {
                      label: '@GarshytHoel',
                      href: 'https://x.com/GarshytHoel/status/1677083348873936896',
                    },
                    {
                      label: '@yacineMTB',
                      href: 'https://x.com/yacineMTB/status/2024127881199124839',
                    },
                    {
                      label: 'Max NY→Visa',
                      href: 'https://x.com/danielgolliher/status/1765809013072023970',
                    },
                  ]}
                />
              </div>

              <div
                className={`${CARD} flex flex-col gap-2.5 border-rose-500/40 p-4 dark:border-rose-500/35`}
              >
                <div className="flex items-center justify-between gap-2">
                  <PillBadge tone="rose">The Host Bottleneck</PillBadge>
                  <span className={`font-mono text-[11px] ${MUTED}`}>
                    2025–26
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Why Hosts Burn Out: Casa Tilo &amp; JessCamp
                </h3>
                <blockquote className={`text-xs leading-relaxed ${MUTED}`}>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    @RichDecibels (Casa Tilo):
                  </strong>{' '}
                  3 spontaneous $5,000 guest gifts yet{' '}
                  <strong className="text-rose-700 dark:text-rose-400">
                    €60,000 in the red
                  </strong>{' '}
                  —{' '}
                  <em>
                    &ldquo;these are all private stories that I can&apos;t
                    easily turn into marketing material.&rdquo;
                  </em>{' '}
                  ·{' '}
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    @frideswyth:
                  </strong>{' '}
                  announced the last JessCamp over venue costs.
                </blockquote>
                <SourcePills
                  compact
                  links={[
                    {
                      label: 'Casa Tilo €60k Red',
                      href: 'https://x.com/RichDecibels/status/1929849542612013115',
                    },
                    {
                      label: '3× $5k Gifts',
                      href: 'https://x.com/RichDecibels/status/1944852707740889105',
                    },
                    {
                      label: 'Last JessCamp',
                      href: 'https://x.com/frideswyth/status/2042651756979470369',
                    },
                  ]}
                />
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {/* ==================== TAB 2: FUNDING PLAN, GIVEWELL MATH, SURVEY & FIGURE 1 (AT BOTTOM) ==================== */}
      {mainTab === 'strategy' ? (
        <div className="flex flex-col gap-12">
          {/* ---------- ECONOMICS & PILOT ---------- */}
          <section id="economics" className="flex scroll-mt-20 flex-col gap-5">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-widest text-zinc-500 dark:text-[#8e8e9c]">
                Club-Good Economics · Hosts &amp; Venues as Low-Cost Project
                &amp; Talent Incubators
              </p>
              <h2
                className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl"
                style={SERIF}
              >
                Funding the Soil Without Poisoning the Rainforest
              </h2>
              <p className={`mt-2 max-w-4xl ${BODY}`}>
                Events like Vibecamp, JessCamp, Casa Tilo, Fractal, and The
                Commons SF are{' '}
                <strong>
                  <Tip text="Club good: an event or space where organizers can charge admission, so it is excludable — yet its biggest benefits spill over freely to outside fields (like global AI safety) that the host cannot charge for.">
                    club goods with massive unpriced externalities
                  </Tip>
                </strong>
                . If hosts raise ticket prices to $3,000 to cover leases, they
                price out the young students, artists, and indie builders who
                make the room psychologically restorative for senior AI
                researchers. Funding neutral venue/host infrastructure +
                no-application retroactive awards scales how many new winners
                get born without creating grant-speak.
              </p>
            </div>

            <div className={`${CARD} flex flex-col gap-5 p-5`}>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="flex flex-col gap-2 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-[#2a2a30] dark:bg-zinc-900/60">
                  <div className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                    Stage 0 · Early Tinkering &amp; Exploration
                  </div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Weird Ideas &amp; Unpaid Side Quests
                  </h3>
                  <p className={`text-xs leading-relaxed ${MUTED}`}>
                    High-variance, half-baked conversations and experiments.
                    Impossible to evaluate in advance.
                  </p>
                  <div className="mt-auto pt-1">
                    <PillBadge tone="rose">
                      Do NOT fund with grant applications
                    </PillBadge>
                  </div>
                </div>

                <div className="flex flex-col gap-2 rounded-xl border-2 border-teal-500/50 bg-teal-50/40 p-4 dark:border-teal-400/40 dark:bg-teal-950/20">
                  <div className="font-mono text-[10.5px] uppercase tracking-wider text-teal-700 dark:text-teal-300">
                    Stage 1 · Hosts, Venues &amp; Gatherings ★
                  </div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    The Informal Incubator Layer
                  </h3>
                  <p className={`text-xs leading-relaxed ${MUTED}`}>
                    Where collaborators meet, burned-out researchers recover,
                    and early ideas become real projects. Hosts absorb the rent
                    and capture almost none of the upside.
                  </p>
                  <div className="mt-auto pt-1">
                    <PillBadge tone="teal">
                      Highest Philanthropic Leverage
                    </PillBadge>
                  </div>
                </div>

                <div className="flex flex-col gap-2 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-[#2a2a30] dark:bg-zinc-900/60">
                  <div className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                    Stage 2 · Mature Spinouts
                  </div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Softmax, Jhourney, Fractal, Anima, Chroma, NSM
                  </h3>
                  <p className={`text-xs leading-relaxed ${MUTED}`}>
                    Once a project becomes legible, VCs, tuition, customers, or
                    direct EA funds step in and scale it.
                  </p>
                  <div className="mt-auto pt-1">
                    <PillBadge tone="sky">
                      External markets &amp; direct donors pay here
                    </PillBadge>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 dark:border-[#2a2a30] dark:bg-zinc-900/40">
                  <p className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                    Simple Distribution Plan
                  </p>
                  <h3 className="mt-1 text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    ~$2M Across 5–10 Proven Venues &amp; Hosts (80% Right Is
                    Good Enough)
                  </h3>
                  <ul className="mt-2.5 list-disc space-y-2 pl-5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                    <li>
                      <strong>Clear anchor recipients:</strong> Vibecamp,
                      JessCamp, Casa Tilo, Fractal, The Commons SF, plus 3–5
                      proven regional camps/hosts (Treeweek, Caulicamp,
                      Vivarium, etc.).
                    </li>
                    <li>
                      <strong>No premature bureaucracy:</strong> Fund venue
                      leases, ticket subsidies for broke builders, and host
                      runway directly — never require grant-speak proposals from
                      attendees.
                    </li>
                    <li>
                      <strong>Guardrails:</strong> Require 2+ years of unpaid
                      track record + run an 18-month cultural distortion check
                      with a pause switch if any bucket attracts opportunists.
                    </li>
                  </ul>
                </div>

                <div className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 dark:border-[#2a2a30] dark:bg-zinc-900/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                      Proposed Neutral Pilot Breakdown
                    </p>
                    <div className="inline-flex rounded-lg border border-zinc-200 bg-white p-0.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                      {[1, 2, 3].map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setPilotScale(s)}
                          aria-pressed={pilotScale === s}
                          className={`rounded-md px-2.5 py-0.5 font-mono text-xs font-medium ${
                            pilotScale === s
                              ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                              : 'text-zinc-600 dark:text-zinc-400'
                          }`}
                        >
                          ${s}.0M
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-3 flex h-6 overflow-hidden rounded-lg font-mono text-[10.5px] font-semibold text-white">
                    {PILOT_BUCKETS.map((b) => (
                      <div
                        key={b.name}
                        style={{ width: `${b.pct}%` }}
                        className={`${b.barClass} flex items-center justify-center`}
                      >
                        {b.pct}%
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 divide-y divide-zinc-200 text-xs dark:divide-[#2a2a30]">
                    {PILOT_BUCKETS.map((b) => (
                      <div
                        key={b.name}
                        className="flex items-center justify-between gap-2 py-1.5"
                      >
                        <span className="flex items-center gap-2 text-zinc-700 dark:text-zinc-300">
                          <span
                            className={`inline-block h-2 w-2 shrink-0 rounded-full ${b.dotClass}`}
                          />
                          {b.name}
                        </span>
                        <strong className="shrink-0 font-mono text-zinc-900 dark:text-zinc-100">
                          ${Math.round((1000 * pilotScale * b.pct) / 100)}k
                        </strong>
                      </div>
                    ))}
                  </div>
                  <p className={`mt-2.5 text-[11px] ${MUTED}`}>
                    <strong>Month-18 Guardrails:</strong> require 2+ yr unpaid
                    track record + anonymous cultural distortion poll of ~50
                    regulars with a pause switch if any bucket attracts
                    grant-speak.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* ---------- GIVEWELL & FERMI MATH ---------- */}
          <section id="fermi" className="flex scroll-mt-20 flex-col gap-5">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-widest text-zinc-500 dark:text-[#8e8e9c]">
                Connecting Researcher Value Directly to GiveWell · Best-Guess
                Verdicts + Interactive Simulator
              </p>
              <h2
                className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl"
                style={SERIF}
              >
                How Does a $2M Venue Fund Stack Up Against GiveWell?
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div
                className={`${CARD} border-t-[3px] border-t-sky-600 p-5 dark:border-t-sky-400`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <PillBadge tone="sky">
                    Bridge 1 · The Substitution Bar (Strongest)
                  </PillBadge>
                  <span className={`font-mono text-[11px] ${MUTED}`}>
                    No x-risk math needed
                  </span>
                </div>
                <h3 className="mt-2 text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  1. Compete Against the ~$100k / Researcher-Year AI Safety Bar
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
                  EA/rationalist funders already fund AI safety pipelines (MATS,
                  LTFF, Lightcone Commons) instead of GiveWell at roughly{' '}
                  <strong>
                    $100,000 per counterfactual AI-safety researcher-year
                  </strong>
                  .
                </p>
                <p className={`mt-2 text-xs leading-relaxed ${MUTED}`}>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    Breakeven for $2M across 5–10 venues (2 yrs):
                  </strong>{' '}
                  just <strong>20 counterfactual researcher-years</strong> —
                  achieved by keeping <strong>7 researchers</strong> from
                  burning out for 3 years (= 21 R-yrs), OR giving{' '}
                  <strong>200 researchers</strong> a +5% clarity/mental-health
                  lift over 2 years (= 20 R-yrs). That matches{' '}
                  <Tip text="MATS (ML Alignment & Theory Scholars) and LTFF (Long-Term Future Fund) are flagship AI-safety training and grant programs costing roughly ~$100,000 per added productive researcher-year.">
                    MATS/LTFF
                  </Tip>{' '}
                  on replacement cost alone — clearing GiveWell by transitivity!
                </p>
              </div>

              <div
                className={`${CARD} border-t-[3px] border-t-teal-600 p-5 dark:border-t-teal-400`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <PillBadge tone="teal">
                    Bridge 2 · Direct GiveWell Conversion
                  </PillBadge>
                  <span className={`font-mono text-[11px] ${MUTED}`}>
                    Living generation only
                  </span>
                </div>
                <h3 className="mt-2 text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  2. Explicit GiveWell Math (8B Living People × $5,000/Life)
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
                  Pricing only the <strong>8B people alive today</strong> at
                  GiveWell&apos;s $5,000/life ($40T →{' '}
                  <strong>$400B per 1% catastrophic risk cut</strong>), $2M
                  matches{' '}
                  <Tip text="Against Malaria Foundation — GiveWell’s flagship top charity benchmark, saving approximately 1 life per $5,000 donated.">
                    GiveWell AMF
                  </Tip>{' '}
                  (~400 lives) at a risk cut of just <strong>0.000005%</strong>{' '}
                  (1 in 20M).
                </p>
                <p className={`mt-2 text-xs leading-relaxed ${MUTED}`}>
                  If the entire AI safety field (~5,000 researcher-years) cuts
                  risk by 1%, 1 average researcher-year = $80M
                  GiveWell-equivalent. Even after a brutal{' '}
                  <strong>90% skepticism discount</strong> ($8M/R-yr),{' '}
                  <strong>20 researcher-years = ~$160M (~80× GiveWell)</strong>{' '}
                  — and even{' '}
                  <strong>
                    1 single prevented burnout year = ~$8M (~4× GiveWell)
                  </strong>
                  .
                </p>
              </div>

              <div
                className={`${CARD} border-t-[3px] border-t-amber-600 p-5 dark:border-t-amber-400`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <PillBadge tone="amber">Model A · Direct Happiness</PillBadge>
                  <span className={`font-mono text-[11px] ${MUTED}`}>
                    Be honest: don&apos;t pitch venues here
                  </span>
                </div>
                <h3 className="mt-2 text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  3. Direct Well-Being (
                  <Tip text="Wellbeing-Adjusted Life Year: 1 WELLBY = a 1-point increase on a 0–10 life-satisfaction scale sustained for 1 year (roughly 1/7th of a QALY).">
                    WELLBYs
                  </Tip>
                  ): Loses on Western Rents Alone
                </h3>
                <p className={`mt-2 text-xs leading-relaxed ${MUTED}`}>
                  At our baseline, Western venues cost{' '}
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    ~$260 per WELLBY
                  </strong>{' '}
                  — losing clearly to{' '}
                  <Tip text="StrongMinds provides group talk therapy for depression in Africa — Happier Lives Institute’s top direct-wellbeing benchmark at roughly $14–$25 per WELLBY.">
                    StrongMinds
                  </Tip>{' '}
                  ($14–$25/WELLBY) and GiveWell. Only globally scalable
                  pain/crisis orgs (ClusterFree, PsychCrisis) bring a blended
                  fund near{' '}
                  <Tip text="GiveDirectly sends unconditional cash transfers to extremely poor households — Happier Lives Institute baseline at roughly $132 per WELLBY.">
                    GiveDirectly
                  </Tip>{' '}
                  ($132/WELLBY). <strong>Conclusion:</strong>{' '}
                  <em>
                    Don&apos;t pitch venues as a GiveWell happiness substitute.
                  </em>
                </p>
              </div>

              <div
                className={`${CARD} border-t-[3px] border-t-violet-600 p-5 dark:border-t-violet-400`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <PillBadge tone="violet">
                    Model C · Corrected Historical Spend
                  </PillBadge>
                  <span className={`font-mono text-[11px] ${MUTED}`}>
                    Audited 2020–2026
                  </span>
                </div>
                <h3 className="mt-2 text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  4. Audited Spend Denominator: 127 Outputs on Tiny Philanthropy
                </h3>
                <p className={`mt-2 text-xs leading-relaxed ${MUTED}`}>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    Corrected split:
                  </strong>{' '}
                  Pre-2025 shared venue/camp infra received only{' '}
                  <strong>~$100k–$250k</strong> (Commons SF GoFundMe, Vibecamp
                  EV grant, small grants). Including all Core TPOT
                  project/research grants, Core 2020–26 philanthropy is{' '}
                  <strong>~$1.5M–$2.2M</strong> (or <strong>~$5M–$6.5M+</strong>{' '}
                  including Softer Rim nonprofits QRI, New Science, and Anima
                  Labs) — still 7×–10× less than Lightcone Commons Round 1
                  ($45.1M) alone.
                </p>
              </div>
            </div>

            {/* Interactive Simulator */}
            <div className={`${CARD} flex flex-col gap-5 p-5`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Interactive Stress-Test · Adjust Any Assumption ($1M / yr
                    Annualized)
                  </p>
                  <h3 className="mt-0.5 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                    {fermiTab === 'B1' &&
                      'Model B1: AI Safety Talent Retention & Productivity Breakeven ($100k / R-Yr Bar)'}
                    {fermiTab === 'B2' &&
                      'Model B2: Hits-Based Incubator Value (Living-Generation GiveWell EV)'}
                    {fermiTab === 'A' &&
                      'Model A: Direct Well-Being (WELLBYs vs. StrongMinds & GiveDirectly)'}
                    {fermiTab === 'C' &&
                      'Model C: Audited Historical Philanthropic Spend Comparison (2020–2026)'}
                  </h3>
                </div>
                <div className="inline-flex flex-wrap rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                  {(
                    [
                      ['B1', 'B1 · Talent Retention'],
                      ['B2', 'B2 · Hits-Based EV'],
                      ['A', 'A · Direct Well-Being'],
                      ['C', 'C · Audited Spend'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setFermiTab(val)}
                      aria-pressed={fermiTab === val}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        fermiTab === val
                          ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                          : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {fermiTab === 'B1' ? (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                  <div className="flex flex-col gap-3">
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="flex justify-between">
                        <span>
                          Researchers recovered or routed per year (per $1M/yr)
                        </span>
                        <strong className="font-mono">{b1r.toFixed(1)}</strong>
                      </span>
                      <input
                        type="range"
                        min={0.5}
                        max={15}
                        step={0.5}
                        value={b1r}
                        onChange={(e) => setB1r(Number(e.target.value))}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="flex justify-between">
                        <span>Extra productive years per researcher</span>
                        <strong className="font-mono">
                          {b1t.toFixed(1)} yrs
                        </strong>
                      </span>
                      <input
                        type="range"
                        min={1}
                        max={5}
                        step={0.5}
                        value={b1t}
                        onChange={(e) => setB1t(Number(e.target.value))}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="flex justify-between">
                        <span>
                          GiveWell-equiv value per researcher-year (after
                          haircut)
                        </span>
                        <strong className="font-mono">
                          ${(b1val / 1000).toFixed(1)}M
                        </strong>
                      </span>
                      <input
                        type="range"
                        min={500}
                        max={20000}
                        step={500}
                        value={b1val}
                        onChange={(e) => setB1val(Number(e.target.value))}
                      />
                    </label>
                  </div>
                  <div className="flex flex-col gap-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                        <div className="font-mono text-[10.5px] uppercase text-zinc-500">
                          Cost per Researcher-Year
                        </div>
                        <div className="mt-1 text-2xl font-bold text-teal-700 dark:text-teal-400">
                          ${Math.round(costPerRY).toLocaleString()}
                        </div>
                        <p className={`mt-0.5 text-xs ${MUTED}`}>
                          {rys.toFixed(1)} researcher-yrs / yr
                        </p>
                      </div>
                      <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                        <div className="font-mono text-[10.5px] uppercase text-zinc-500">
                          GiveWell-Equiv EV / Multiple
                        </div>
                        <div className="mt-1 text-2xl font-bold text-teal-700 dark:text-teal-400">
                          ${b1EvM.toFixed(1)}M ({b1Roi.toFixed(0)}×)
                        </div>
                        <p className={`mt-0.5 text-xs ${MUTED}`}>
                          {vsMats.toFixed(2)}× MATS / LTFF ($100k/yr)
                        </p>
                      </div>
                    </div>
                    <div className="rounded-xl border border-teal-500/30 bg-teal-50/50 p-3.5 text-xs leading-relaxed text-zinc-800 dark:border-teal-400/25 dark:bg-teal-950/20 dark:text-zinc-200">
                      <strong>Breakeven check:</strong> At {b1t.toFixed(1)}{' '}
                      extra years per researcher, $1M/yr only needs{' '}
                      <strong>{b1Breakeven.toFixed(1)} researchers/yr</strong>{' '}
                      to beat the $100k/researcher-year MATS/LTFF field-building
                      bar. Your current sliders imply{' '}
                      <strong>
                        ${Math.round(costPerRY).toLocaleString()}/R-yr
                      </strong>{' '}
                      ({vsMats >= 1 ? 'clears' : 'falls short of'} the MATS
                      bar).
                    </div>
                  </div>
                </div>
              ) : null}

              {fermiTab === 'B2' ? (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                  <div className="flex flex-col gap-3">
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="flex justify-between">
                        <span>
                          Value placed on 1% global catastrophic risk reduction
                        </span>
                        <strong className="font-mono">{b2Tier.label}</strong>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={1}
                        value={b2TierIdx}
                        onChange={(e) => setB2TierIdx(Number(e.target.value))}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="flex justify-between">
                        <span>
                          Annual chance of catalyzing 1 major lab, framework, or
                          org
                        </span>
                        <strong className="font-mono">{b2p.toFixed(1)}%</strong>
                      </span>
                      <input
                        type="range"
                        min={0.2}
                        max={10}
                        step={0.2}
                        value={b2p}
                        onChange={(e) => setB2p(Number(e.target.value))}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="flex justify-between">
                        <span>Risk reduction if that hit happens</span>
                        <strong className="font-mono">
                          {(b2bp / 100).toFixed(3)}% ({b2bp.toFixed(1)} bp)
                        </strong>
                      </span>
                      <input
                        type="range"
                        min={0.5}
                        max={15}
                        step={0.5}
                        value={b2bp}
                        onChange={(e) => setB2bp(Number(e.target.value))}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="flex justify-between">
                        <span>Skepticism discount (% shaved off top)</span>
                        <strong className="font-mono">{b2hc}% discount</strong>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={95}
                        step={5}
                        value={b2hc}
                        onChange={(e) => setB2hc(Number(e.target.value))}
                      />
                    </label>
                  </div>
                  <div className="flex flex-col gap-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                        <div className="font-mono text-[10.5px] uppercase text-zinc-500">
                          GiveWell-Equivalent EV
                        </div>
                        <div className="mt-1 text-2xl font-bold text-teal-700 dark:text-teal-400">
                          ${b2EvM.toFixed(1)}M
                        </div>
                        <p className={`mt-0.5 text-xs ${MUTED}`}>
                          {b2EvM.toFixed(1)}× GiveWell
                        </p>
                      </div>
                      <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                        <div className="font-mono text-[10.5px] uppercase text-zinc-500">
                          Equivalent Lives Saved
                        </div>
                        <div className="mt-1 text-2xl font-bold text-zinc-900 dark:text-zinc-100">
                          {Math.round(b2Lives).toLocaleString()}
                        </div>
                        <p className={`mt-0.5 text-xs ${MUTED}`}>
                          {(netBp / 100).toFixed(5)}% net risk cut
                        </p>
                      </div>
                    </div>
                    <div className="rounded-xl border border-sky-500/30 bg-sky-50/50 p-3.5 text-xs leading-relaxed text-zinc-800 dark:border-sky-400/25 dark:bg-sky-950/20 dark:text-zinc-200">
                      <strong>Sensitivity check:</strong> Even with a {b2hc}%
                      skepticism haircut under <strong>{b2Tier.label}</strong>,
                      a {b2p.toFixed(1)}%/yr hit rate yielding {b2bp.toFixed(1)}{' '}
                      bp risk reduction clears GiveWell by{' '}
                      <strong>{b2EvM.toFixed(1)}×</strong>.
                    </div>
                  </div>
                </div>
              ) : null}

              {fermiTab === 'A' ? (
                <div className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={MUTED}>Presets:</span>
                    {(
                      [
                        ['cons', 'Conservative'],
                        ['base', 'Our Baseline'],
                        ['opt', 'Optimistic'],
                      ] as const
                    ).map(([p, lbl]) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setPresetA(p)}
                        className="rounded-md border border-zinc-300 bg-white px-2.5 py-1 font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                    <div className="flex flex-col gap-2.5 text-xs">
                      <label className="flex flex-col gap-1">
                        <span className="flex justify-between">
                          <span>People served per year ($500k venues)</span>
                          <strong className="font-mono">
                            {a1n.toLocaleString()}
                          </strong>
                        </span>
                        <input
                          type="range"
                          min={500}
                          max={8000}
                          step={250}
                          value={a1n}
                          onChange={(e) => setA1n(Number(e.target.value))}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="flex justify-between">
                          <span>Share of benefit caused by funding (%)</span>
                          <strong className="font-mono">{a1cf}%</strong>
                        </span>
                        <input
                          type="range"
                          min={10}
                          max={80}
                          step={5}
                          value={a1cf}
                          onChange={(e) => setA1cf(Number(e.target.value))}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="flex justify-between">
                          <span>WELLBY gain per person</span>
                          <strong className="font-mono">
                            {a1w.toFixed(1)}
                          </strong>
                        </span>
                        <input
                          type="range"
                          min={0.2}
                          max={4.5}
                          step={0.1}
                          value={a1w}
                          onChange={(e) => setA1w(Number(e.target.value))}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="flex justify-between">
                          <span>
                            Severe pain/crisis patients ($250k R&amp;D)
                          </span>
                          <strong className="font-mono">
                            {a2p.toLocaleString()}
                          </strong>
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={6000}
                          step={100}
                          value={a2p}
                          onChange={(e) => setA2p(Number(e.target.value))}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="flex justify-between">
                          <span>WELLBY gain per patient</span>
                          <strong className="font-mono">
                            {a2pw.toFixed(1)}
                          </strong>
                        </span>
                        <input
                          type="range"
                          min={1}
                          max={15}
                          step={0.5}
                          value={a2pw}
                          onChange={(e) => setA2pw(Number(e.target.value))}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="flex justify-between">
                          <span>Additional meditation/somatic WELLBYs</span>
                          <strong className="font-mono">
                            {a2m.toLocaleString()}
                          </strong>
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={5000}
                          step={100}
                          value={a2m}
                          onChange={(e) => setA2m(Number(e.target.value))}
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="flex justify-between">
                          <span>Scholarship WELLBYs ($250k)</span>
                          <strong className="font-mono">{a3w}</strong>
                        </span>
                        <input
                          type="range"
                          min={10}
                          max={300}
                          step={2}
                          value={a3w}
                          onChange={(e) => setA3w(Number(e.target.value))}
                        />
                      </label>
                    </div>

                    <div className="flex flex-col gap-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                          <div className="font-mono text-[10.5px] uppercase text-zinc-500">
                            Blended Cost / WELLBY
                          </div>
                          <div className="mt-1 text-2xl font-bold text-zinc-900 dark:text-zinc-100">
                            ${Math.round(cpw)}
                          </div>
                          <p className={`mt-0.5 text-xs ${MUTED}`}>
                            {Math.round(totalW).toLocaleString()} WELLBYs / yr
                          </p>
                        </div>
                        <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 dark:border-[#2a2a30] dark:bg-zinc-900">
                          <div className="font-mono text-[10.5px] uppercase text-zinc-500">
                            Rough Cost / QALY
                          </div>
                          <div className="mt-1 text-2xl font-bold text-zinc-900 dark:text-zinc-100">
                            ${Math.round(cpq).toLocaleString()}
                          </div>
                          <p className={`mt-0.5 text-xs ${MUTED}`}>
                            {vsGD.toFixed(2)}× GiveDirectly
                          </p>
                        </div>
                      </div>

                      <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 dark:border-[#2a2a30] dark:bg-zinc-900/60">
                        <div className="mb-2 font-mono text-[10.5px] uppercase text-zinc-500">
                          WELLBYs per $1,000 Spent
                        </div>
                        <div className="flex flex-col gap-2">
                          {aBars.map((b) => (
                            <div
                              key={b.label}
                              className="grid grid-cols-[170px_1fr_44px] items-center gap-2 text-[11px]"
                            >
                              <span className="truncate text-zinc-700 dark:text-zinc-300">
                                {b.label}
                              </span>
                              <div className="h-2.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                                <div
                                  className={`h-full rounded-full ${b.color}`}
                                  style={{
                                    width: `${Math.min(100, (b.val / maxABar) * 100)}%`,
                                  }}
                                />
                              </div>
                              <span className="text-right font-mono font-semibold">
                                {b.val.toFixed(1)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="rounded-xl border border-amber-500/30 bg-amber-50/60 p-3.5 text-xs leading-relaxed text-zinc-800 dark:border-amber-400/25 dark:bg-amber-950/20 dark:text-zinc-200">
                        <strong>Honest takeaway:</strong> {shareA2.toFixed(0)}%
                        of total WELLBYs come from globally scalable pain/crisis
                        R&amp;D (ClusterFree / PsychCrisis). Western venues
                        alone cannot beat GiveWell on pure happiness — pitch
                        venues on Model B1!
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              {fermiTab === 'C' ? (
                <div className="flex flex-col gap-3">
                  {[
                    {
                      name: 'Shared Venue/Camp Infra (Pre-2025)',
                      sub: 'Commons SF, Vibecamp EV, small grants',
                      pct: 1.2,
                      color: 'bg-teal-600',
                      val: '~$100k–$250k',
                    },
                    {
                      name: 'All Core TPOT Grants (2020–26)',
                      sub: 'Incl. MAI, ACX, EV, CA, Vibecamp $300k',
                      pct: 4.5,
                      color: 'bg-teal-500',
                      val: '~$1.5M–$2.2M',
                    },
                    {
                      name: 'Broad Ecosystem + Softer Rim',
                      sub: 'Incl. QRI ($1.28M), New Science, Anima',
                      pct: 13.5,
                      color: 'bg-sky-600',
                      val: '~$5.0M–$6.5M+',
                    },
                    {
                      name: 'Early Rationalism (Yr 1–7)',
                      sub: 'MIRI + CFAR + LW (2009–16)',
                      pct: 31,
                      color: 'bg-amber-600',
                      val: '~$10M–$18M',
                    },
                    {
                      name: 'EA Community Building',
                      sub: 'Open Phil through mid-2022',
                      pct: 77,
                      color: 'bg-violet-600',
                      val: '$34.7M+',
                    },
                    {
                      name: 'Lightcone Commons Round 1',
                      sub: "147 grants (Nov '26); Anima got $2.14M",
                      pct: 100,
                      color: 'bg-rose-600',
                      val: '$45.1M',
                    },
                  ].map((row) => (
                    <div
                      key={row.name}
                      className="grid grid-cols-1 items-center gap-1.5 sm:grid-cols-[240px_1fr_115px] sm:gap-3"
                    >
                      <div>
                        <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                          {row.name}
                        </div>
                        <div className={`text-[11px] ${MUTED}`}>{row.sub}</div>
                      </div>
                      <div className="h-3 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                        <div
                          className={`h-full rounded-full ${row.color}`}
                          style={{ width: `${row.pct}%` }}
                        />
                      </div>
                      <div className="font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100 sm:text-right">
                        {row.val}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </section>

          {/* ---------- RISKS & REFINED SURVEY ---------- */}
          <section id="critiques" className="flex scroll-mt-20 flex-col gap-5">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-widest text-zinc-500 dark:text-[#8e8e9c]">
                Risks, Honest Counter-Examples &amp; Refined Testimonial Survey
              </p>
              <h2
                className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl"
                style={SERIF}
              >
                Honest Counter-Examples &amp; The 2-Minute Testimonial Survey
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
                <PillBadge tone="rose">Cults &amp; Fringe Drift</PillBadge>
                <blockquote className={`text-xs leading-relaxed ${MUTED}`}>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    @deepfates (63k):
                  </strong>{' '}
                  &ldquo;there are a lot of cults around TPOT.&rdquo; ·{' '}
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    @1thousandfaces_:
                  </strong>{' '}
                  Leverage Research themes still echo across TPOT, rationalism,
                  and EA.
                </blockquote>
                <SourcePills
                  compact
                  links={[
                    {
                      label: '@deepfates',
                      href: 'https://x.com/deepfates/status/1849891159210066311',
                    },
                    {
                      label: '@1thousandfaces_',
                      href: 'https://x.com/1thousandfaces_/status/2072821651620991176',
                    },
                  ]}
                />
              </div>

              <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
                <PillBadge tone="rose">
                  Event Safety &amp; Emotional Fallout
                </PillBadge>
                <blockquote className={`text-xs leading-relaxed ${MUTED}`}>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    @gptbrooke:
                  </strong>{' '}
                  &ldquo;the safety side of Vibecamp has been far and away the
                  most difficult part of the job.&rdquo; ·{' '}
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    @bashu_thanks:
                  </strong>{' '}
                  &ldquo;Having a Bad time at the Good Times place.&rdquo;
                </blockquote>
                <SourcePills
                  compact
                  links={[
                    {
                      label: '@gptbrooke',
                      href: 'https://x.com/gptbrooke/status/2041635831308546264',
                    },
                    {
                      label: '@bashu_thanks',
                      href: 'https://x.com/bashu_thanks/status/2068814310810493296',
                    },
                  ]}
                />
              </div>

              <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
                <PillBadge tone="rose">
                  Extremist Drift &amp; Agency Posturing
                </PillBadge>
                <blockquote className={`text-xs leading-relaxed ${MUTED}`}>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    @nomanautomata:
                  </strong>{' '}
                  tolerating extremists wrecks the party ·{' '}
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    @valhalla_dev:
                  </strong>{' '}
                  &ldquo;people telling you &lsquo;you can just do things&rsquo;
                  are on year 2 of not doing anything&rdquo; ·{' '}
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    @QiaochuYuan:
                  </strong>{' '}
                  trauma crab-bucketing.
                </blockquote>
                <SourcePills
                  compact
                  links={[
                    {
                      label: '@nomanautomata',
                      href: 'https://x.com/nomanautomata/status/2015965065003074032',
                    },
                    {
                      label: '@valhalla_dev',
                      href: 'https://x.com/valhalla_dev/status/1987222335032590469',
                    },
                  ]}
                />
              </div>
            </div>

            {/* 7-Question Testimonial Survey */}
            <div className={`${CARD} flex flex-col gap-4 p-5`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Ready to Send to Our 98 Outreach Targets · Drops the
                    &ldquo;TPOT&rdquo; Label
                  </p>
                  <h3 className="mt-0.5 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                    2-Minute Venue Impact &amp; Testimonial Survey (For AI
                    Researchers, EAs &amp; Builders)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => void copySurvey()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  {copiedSurvey ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-teal-600" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Survey Questions
                    </>
                  )}
                </button>
              </div>
              <ol className="m-0 list-decimal space-y-2.5 pl-5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                {SURVEY_QUESTIONS.map((q) => (
                  <li key={q.title}>
                    <strong className="text-zinc-900 dark:text-zinc-100">
                      {q.title}:
                    </strong>{' '}
                    {q.body}
                  </li>
                ))}
              </ol>
            </div>
          </section>

          {/* ---------- FIGURE 1 EXECUTIVE SUMMARY SLIDE (MOVED TO BOTTOM) ---------- */}
          <section id="figure1" className="scroll-mt-20">
            <figure className="m-0 flex flex-col gap-4 rounded-2xl border border-[#283847] bg-[#0F171E] p-5 text-[#F1F5F9] shadow-xl sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#283847] pb-3">
                <span className="font-mono text-[11px] font-medium uppercase tracking-widest text-[#4FD1C5]">
                  Figure 1 · Executive Summary Slide
                </span>
                <span className="font-mono text-[11px] text-[#9FB0C2]">
                  230M tweets · 465 directory listings · 5 grant registries ·
                  127 verified projects
                </span>
              </div>

              <div
                className="text-xl font-bold leading-snug tracking-tight sm:text-[28px]"
                style={SERIF}
              >
                <span className="text-[#4FD1C5]">
                  ~$1.5M–$2.2M in Core philanthropy
                </span>{' '}
                sparked 127 verified organizations, labs, tools, books, and hubs
                — now the hosts holding the soil together are burning out.
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="flex flex-col gap-2 rounded-xl border border-t-[3px] border-[#283847] border-t-[#3EC3B1] bg-[#17222C] p-4">
                  <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#9FB0C2]">
                    1 · Tiny Spend So Far
                  </div>
                  <div className="text-2xl font-bold leading-none text-[#4FD1C5]">
                    $1.5M–$2.2M
                  </div>
                  <ul className="m-0 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#D6E0EA]">
                    <li>
                      Total Core TPOT project &amp; infra grants across 2020–26
                      (
                      <strong className="text-white">
                        ~$100k–$250k shared venue/camp infra pre-2025
                      </strong>
                      ).
                    </li>
                    <li>
                      Incl. Softer Rim nonprofits (QRI, New Science, Anima):{' '}
                      <strong className="text-white">~$5M–$6.5M+</strong>.
                    </li>
                    <li>
                      Still <strong className="text-white">7×–10× less</strong>{' '}
                      than{' '}
                      <Tip text="Lightcone Commons Round 1 (Nov 2026): a $45.1M coordinated rationalist/EA grant round across 147 projects, 23 funders, and 17 evaluators (including Nathan Young).">
                        Lightcone Commons R1
                      </Tip>{' '}
                      ($45.1M in one round).
                    </li>
                  </ul>
                  <div className="mt-auto border-t border-dashed border-[#283847] pt-2 text-[11.5px] text-[#9FB0C2]">
                    One $2M venue fund stabilizes 5–10 core spaces for 2 years.
                  </div>
                </div>

                <div className="flex flex-col gap-2 rounded-xl border border-t-[3px] border-[#283847] border-t-[#F6AD55] bg-[#17222C] p-4">
                  <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#9FB0C2]">
                    2 · The Club-Good Engine
                  </div>
                  <div className="text-2xl font-bold leading-none text-[#F6AD55]">
                    5–10 Key Venues
                  </div>
                  <ul className="m-0 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#D6E0EA]">
                    <li>
                      <strong className="text-white">
                        Vibecamp, JessCamp, Casa Tilo, Fractal, Commons SF
                      </strong>{' '}
                      &amp; smaller camps act as low-cost project &amp; talent
                      incubators.
                    </li>
                    <li>
                      <strong className="text-white">
                        Why tickets can&apos;t solve it:
                      </strong>{' '}
                      raising prices to $3k prices out the young builders who
                      make the room restorative.
                    </li>
                    <li>
                      <strong className="text-white">The bottleneck:</strong>{' '}
                      Casa Tilo €60k in red; JessCamp closed over venue rent.
                    </li>
                  </ul>
                  <div className="mt-auto border-t border-dashed border-[#283847] pt-2 text-[11.5px] text-[#9FB0C2]">
                    Value accrues to global AI safety &amp; founders — not the
                    host&apos;s bank account.
                  </div>
                </div>

                <div className="flex flex-col gap-2 rounded-xl border border-t-[3px] border-[#283847] border-t-[#63B3ED] bg-[#17222C] p-4">
                  <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#9FB0C2]">
                    3 · Verified Outputs
                  </div>
                  <div className="text-2xl font-bold leading-none text-[#63B3ED]">
                    127 Projects
                  </div>
                  <ul className="m-0 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#D6E0EA]">
                    <li>
                      <strong className="text-white">93 Core TPOT:</strong>{' '}
                      Softmax, PsychCrisis, Fractal NYC/Tech/U, Jhourney,
                      Chroma, Commons SF, NSM, MAI, repeng, ChinaRxiv, EEG
                      Replication, Berkeley Alembic, Ultraspeaking, 19
                      venues/camps.
                    </li>
                    <li>
                      <strong className="text-white">34 Softer Rim:</strong>{' '}
                      Anima Labs ($2.14M, incl. $300k Nathan eval&apos;d),
                      ClusterFree, QRI, Palisade, ARIA Safeguarded AI.
                    </li>
                  </ul>
                  <div className="mt-auto border-t border-dashed border-[#283847] pt-2 text-[11.5px] text-[#9FB0C2]">
                    Strict exclusions: Dwarkesh, Mentava, Goodfire, Verci, Edge
                    City, &ldquo;agentic&rdquo; AI.
                  </div>
                </div>

                <div className="flex flex-col gap-2 rounded-xl border border-t-[3px] border-[#283847] border-t-[#B794F4] bg-[#17222C] p-4">
                  <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#9FB0C2]">
                    4 · The GiveWell Bridge
                  </div>
                  <div className="text-2xl font-bold leading-none text-[#B794F4]">
                    ≤$100k / R-Yr
                  </div>
                  <ul className="m-0 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#D6E0EA]">
                    <li>
                      <strong className="text-white">Substitution bar:</strong>{' '}
                      <Tip text="MATS (ML Alignment & Theory Scholars) and LTFF (Long-Term Future Fund) are flagship AI-safety training and grant programs costing roughly ~$100,000 per added productive researcher-year.">
                        MATS/LTFF
                      </Tip>{' '}
                      pay ~$100k per added AI-safety researcher-year (already
                      clearing GiveWell in EA portfolios).
                    </li>
                    <li>
                      <strong className="text-white">
                        $2M breaks even at 20 researcher-yrs
                      </strong>{' '}
                      (7 researchers avoiding burnout × 3 yrs, or +5% lift
                      across 200 researchers over 2 yrs).
                    </li>
                    <li>
                      <strong className="text-white">
                        Direct GiveWell EV:
                      </strong>{' '}
                      ~80× GiveWell even after a 90% skepticism haircut.
                    </li>
                  </ul>
                  <div className="mt-auto border-t border-dashed border-[#283847] pt-2 text-[11.5px] text-[#9FB0C2]">
                    Next step: collect 5–10+ testimonials from our 118 verified
                    outreach contacts.
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#283847] pt-3 text-xs text-[#9FB0C2]">
                <span>
                  <strong className="text-white">Bottom line:</strong> Compete
                  against the $100k/researcher-year AI-safety field-building bar
                  — not Western hangout happiness.
                </span>
                <span className="font-mono text-[11px]">
                  Draft summary · refine after testimonial survey results
                </span>
              </div>
            </figure>
          </section>
        </div>
      ) : null}
    </div>
  )
}

export default function TpotFundingCaseReport() {
  return (
    <UnlistedFeedbackProvider slug="tpot-funding-case">
      <TpotFundingCaseReportInner />
    </UnlistedFeedbackProvider>
  )
}
