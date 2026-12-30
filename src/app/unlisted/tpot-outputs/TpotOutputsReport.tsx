'use client'

import { Fragment, useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Maximize2,
  Minimize2,
  Search,
} from 'lucide-react'
import { CARD, MUTED, SERIF } from '@/components/portal/styles'
import {
  EXCLUDED_PROJECTS,
  EXPORTS_DB,
  OUTWARD_RECEIPTS,
  PROJECTS_DB,
  type EaRelevance,
  type ExportCategory,
  type ProjectEntry,
  type RankedExportEntry,
  type SourceLink,
} from './data'

type ProjectZoneFilter =
  | 'all'
  | 'Core TPOT'
  | 'Softer Rim'
  | 'high_credit'
  | 'excluded'

type ProjectSort =
  | 'weighted_impact'
  | 'impact_desc'
  | 'credit_desc'
  | 'ea_rel'
  | 'core_impact'
  | 'impact_asc'
  | 'category'
  | 'name'

type ExportFilter = 'all' | ExportCategory
type ExportSort = 'importance_desc' | 'early_desc' | 'rat_desc' | 'name'

const EA_RANK: Record<EaRelevance, number> = {
  High: 3,
  Medium: 2,
  Cultural: 1,
}

const CATEGORY_LABEL: Record<ExportCategory, string> = {
  book: 'Book / Thinker',
  substack: 'Substack / Blog',
  protocol: 'Practice / Tool',
  concept: 'Concept / Frame',
  busted: 'Excluded',
}

const EA_TIPS: Record<EaRelevance, string> = {
  High: 'High relevance to Effective Altruism / AI safety funders: AI alignment or evals, extreme suffering reduction, metascience/replications, or state capacity.',
  Medium:
    'Medium relevance: talent pipelines, mental health and burnout resilience, epistemic tools, or permanent physical hubs.',
  Cultural:
    'Cultural or economic output: indie books, media, art, or commercial products with less direct tie to EA cause areas.',
}

const ZONE_TIPS: Record<'Core TPOT' | 'Softer Rim' | 'Excluded', string> = {
  'Core TPOT':
    'Core TPOT: founder incubated primarily inside the Core TPOT social graph (typically ≥33% of pre-breakout outgoing replies went to Core TPOT accounts).',
  'Softer Rim':
    'Softer Rim: real early TPOT overlap (20%–32% early ties or AI/Cyborgism Rim spinout), shared with Rationalist & Progress Studies or broader Tech Twitter.',
  Excluded:
    'Explicitly Excluded: kept out of the 127-project ledger because early reply history shows incubation outside Core TPOT, name collisions, or minimal counterfactual credit.',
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
    return 'Share of outgoing pre-breakout replies and quotes directed at Core TPOT accounts (9,830-account social-graph cluster).'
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
    if (nM) base += ` (out of ${nM[1]} in-graph interactions)`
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
    'Reference benchmarks: @exgenesis = 85%, @__drewface (Fractal) = 75%, @algekalipso (QRI) = 56%, @dwarkesh_sp (excluded) = 19%, @NielsHoven (excluded) = 11%.',
  )
  return parts.join(' ')
}

function explainEarlyVsTwitter(e: RankedExportEntry): string {
  if (e.category === 'busted') {
    return `Disconfirmed or excluded during audit (${e.early_vs_base_label}). Either under-indexed in Core TPOT early on, led by another community, or failed tweet-level homonym checks.`
  }
  const parts: string[] = []
  if (e.early_vs_base_num != null) {
    parts.push(
      `In ${e.early_window}, Core TPOT accounts (9,830-account cluster) mentioned this ${e.early_vs_base_num}× more often per tweet than Broader Twitter (130,395 accounts in our 1-hop graph).`,
    )
  } else {
    parts.push(
      `Core TPOT vs. Broader Twitter early mention-rate ratio (${e.early_window}): ${e.early_vs_base_label}.`,
    )
  }
  if (e.early_vs_base_label.includes('→')) {
    parts.push(
      'The arrow (→) shows how the ratio changed in 2023–2026: a drop indicates broader Twitter caught up as the idea spread outward.',
    )
  }
  if (e.tpot_tweets_early != null || e.outer_tweets_late != null) {
    const counts: string[] = []
    if (e.tpot_tweets_early != null) {
      counts.push(
        `${e.tpot_tweets_early.toLocaleString()} early Core TPOT tweets`,
      )
    }
    if (e.outer_tweets_late != null) {
      counts.push(
        `${e.outer_tweets_late.toLocaleString()} later Broader Twitter tweets (2023–2026)`,
      )
    }
    parts.push(`Volume: ${counts.join('; ')}.`)
  }
  return parts.join(' ')
}

function explainTpotVsRat(e: RankedExportEntry): string {
  if (e.category === 'busted') {
    return `Comparison against the Rationalist & Progress Studies cluster (3,345 accounts): ${e.tpot_vs_rat_label}.`
  }
  if (e.tpot_vs_rat_num != null) {
    return `In ${e.early_window}, Core TPOT mentioned this ${e.tpot_vs_rat_num}× more often per tweet than the Rationalist & Progress Studies cluster (3,345 accounts — e.g. Scott Alexander, Zvi Mowshowitz, Eliezer Yudkowsky, Robin Hanson, Jason Crawford, Patrick McKenzie). Values >1× mean Core TPOT was denser early on.`
  }
  return `Comparison against the Rationalist & Progress Studies cluster (3,345 accounts, covering rationalists, EAs, economists, and Progress Studies writers): ${e.tpot_vs_rat_label}.`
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
      const maxW = 340
      const margin = 12
      let left = rect.left + rect.width / 2 - maxW / 2
      if (left < margin) left = margin
      if (left + maxW > window.innerWidth - margin) {
        left = Math.max(margin, window.innerWidth - maxW - margin)
      }
      const placeBelow = rect.top < 120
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
        maxWidth: 340,
      }}
      className="pointer-events-none fixed z-[9999] rounded-md border border-zinc-700 bg-zinc-950/95 px-3 py-2 text-[11.5px] leading-relaxed text-zinc-100 shadow-xl"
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
      className="cursor-help underline decoration-zinc-400/70 decoration-dotted underline-offset-4 dark:decoration-zinc-500"
    >
      {children}
    </span>
  )
}

function QuietLinks({ links }: { links: SourceLink[] }) {
  if (!links.length) {
    return <span className={`text-[11px] ${MUTED}`}>—</span>
  }
  return (
    <div className="flex flex-wrap gap-x-2.5 gap-y-1">
      {links.map((link) => (
        <a
          key={`${link.label}-${link.href}`}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 font-mono text-[11px] text-zinc-600 underline decoration-zinc-300 underline-offset-2 transition-colors hover:text-zinc-950 hover:decoration-zinc-700 dark:text-zinc-400 dark:decoration-zinc-700 dark:hover:text-zinc-100 dark:hover:decoration-zinc-300"
        >
          {link.label}
          <ExternalLink className="h-2.5 w-2.5 opacity-60" aria-hidden="true" />
        </a>
      ))}
    </div>
  )
}

export default function TpotOutputsReport() {
  // Projects state
  const [projZone, setProjZone] = useState<ProjectZoneFilter>('all')
  const [projCat, setProjCat] = useState<string>('All')
  const [projSort, setProjSort] = useState<ProjectSort>('weighted_impact')
  const [projQuery, setProjQuery] = useState('')
  const [projFullScreen, setProjFullScreen] = useState(false)
  const [expandedProjects, setExpandedProjects] = useState<
    Record<string, boolean>
  >({})

  // Exports state
  const [exportFilter, setExportFilter] = useState<ExportFilter>('all')
  const [exportSort, setExportSort] = useState<ExportSort>('importance_desc')
  const [exportQuery, setExportQuery] = useState('')
  const [exportFullScreen, setExportFullScreen] = useState(false)
  const [expandedExports, setExpandedExports] = useState<
    Record<string, boolean>
  >({})

  const toggleProjectExpand = (id: string) => {
    setExpandedProjects((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const toggleExportExpand = (key: string) => {
    setExpandedExports((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  useEffect(() => {
    const anyFs = projFullScreen || exportFullScreen
    if (!anyFs) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setProjFullScreen(false)
        setExportFullScreen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [projFullScreen, exportFullScreen])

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

  const coreCount = useMemo(
    () => PROJECTS_DB.filter((p) => p.ecosystem_zone === 'Core TPOT').length,
    [],
  )
  const rimCount = useMemo(
    () => PROJECTS_DB.filter((p) => p.ecosystem_zone === 'Softer Rim').length,
    [],
  )
  const highCreditCount = useMemo(
    () => PROJECTS_DB.filter((p) => p.tpot_credit_pct >= 60).length,
    [],
  )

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
      return EXCLUDED_PROJECTS.filter(matchesSearch)
    }

    let rows: ProjectEntry[] = [...PROJECTS_DB]
    if (projZone === 'Core TPOT' || projZone === 'Softer Rim') {
      rows = rows.filter((r) => r.ecosystem_zone === projZone)
    } else if (projZone === 'high_credit') {
      rows = rows.filter((r) => r.tpot_credit_pct >= 60)
    }
    if (projCat !== 'All') {
      rows = rows.filter((r) => r.category === projCat)
    }
    if (q) rows = rows.filter(matchesSearch)

    rows.sort((a, b) => {
      if (projSort === 'weighted_impact') {
        return (
          b.weighted_impact - a.weighted_impact ||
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
      if (projSort === 'credit_desc') {
        return (
          b.tpot_credit_pct - a.tpot_credit_pct ||
          b.impact_score - a.impact_score
        )
      }
      if (projSort === 'ea_rel') {
        return (
          EA_RANK[b.ea_relevance] - EA_RANK[a.ea_relevance] ||
          b.weighted_impact - a.weighted_impact
        )
      }
      if (projSort === 'core_impact') {
        const za = a.ecosystem_zone === 'Core TPOT' ? 0 : 1
        const zb = b.ecosystem_zone === 'Core TPOT' ? 0 : 1
        return za - zb || b.weighted_impact - a.weighted_impact
      }
      if (projSort === 'category') {
        return (
          a.category.localeCompare(b.category) ||
          b.weighted_impact - a.weighted_impact
        )
      }
      return a.project_name.localeCompare(b.project_name)
    })
    return rows
  }, [projZone, projCat, projQuery, projSort])

  const exportCounts = useMemo(() => {
    const counts: Record<ExportCategory, number> = {
      book: 0,
      substack: 0,
      protocol: 0,
      concept: 0,
      busted: 0,
    }
    for (const e of EXPORTS_DB) counts[e.category] += 1
    return counts
  }, [])

  const verifiedExportTotal =
    exportCounts.book +
    exportCounts.substack +
    exportCounts.protocol +
    exportCounts.concept

  const filteredExports = useMemo(() => {
    const q = exportQuery.trim().toLowerCase()
    const rows = EXPORTS_DB.filter((e) => {
      if (exportFilter === 'all') {
        if (e.category === 'busted') return false
      } else if (e.category !== exportFilter) {
        return false
      }
      if (!q) return true
      return `${e.name} ${e.desc} ${e.early_vs_base_label} ${e.tpot_vs_rat_label} ${CATEGORY_LABEL[e.category]}`
        .toLowerCase()
        .includes(q)
    })

    if (exportFilter !== 'busted') {
      rows.sort((a, b) => {
        if (exportSort === 'importance_desc') {
          return (
            (b.importance_score ?? 0) - (a.importance_score ?? 0) ||
            (b.early_vs_base_num ?? 0) - (a.early_vs_base_num ?? 0)
          )
        }
        if (exportSort === 'early_desc') {
          return (
            (b.early_vs_base_num ?? -1) - (a.early_vs_base_num ?? -1) ||
            (b.importance_score ?? 0) - (a.importance_score ?? 0)
          )
        }
        if (exportSort === 'rat_desc') {
          return (
            (b.tpot_vs_rat_num ?? -1) - (a.tpot_vs_rat_num ?? -1) ||
            (b.importance_score ?? 0) - (a.importance_score ?? 0)
          )
        }
        return a.name.localeCompare(b.name)
      })
    }

    return rows
  }, [exportFilter, exportSort, exportQuery])

  return (
    <div className="flex flex-col gap-12 pb-20">
      <FloatingTipOverlay />

      {/* ==================== EDITORIAL HEADER ==================== */}
      <header className="flex flex-col gap-5 border-b border-zinc-200 pb-7 dark:border-[#26262a]">
        <div className="max-w-3xl space-y-3">
          <h1
            className="text-3xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 sm:text-[42px] sm:leading-[1.12]"
            style={SERIF}
          >
            What Has TPOT Produced?
          </h1>
          <p className="text-[15.5px] leading-relaxed text-zinc-700 dark:text-zinc-300">
            A sourced inventory of{' '}
            <strong className="font-semibold text-zinc-950 dark:text-zinc-100">
              {PROJECTS_DB.length} projects
            </strong>{' '}
            and{' '}
            <strong className="font-semibold text-zinc-950 dark:text-zinc-100">
              {verifiedExportTotal} books, writers, practices, and concepts
            </strong>{' '}
            that incubated in or spread outward from the TPOT social graph
            (2018–2026) — alongside {EXCLUDED_PROJECTS.length} projects and{' '}
            {exportCounts.busted} concepts we audited and explicitly excluded
            where attribution didn&apos;t hold up.
          </p>
          <p className={`text-sm leading-relaxed ${MUTED}`}>
            Every row links to primary sources. Hover any underlined header,
            filter button, or metric for an explanation of how it was
            calculated.
          </p>
        </div>

        <nav
          aria-label="Contents"
          className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm"
        >
          <a
            href="#projects"
            className="font-medium text-zinc-900 underline decoration-zinc-300 underline-offset-4 hover:decoration-zinc-900 dark:text-zinc-100 dark:decoration-zinc-700 dark:hover:decoration-zinc-100"
          >
            1. Projects ({PROJECTS_DB.length})
          </a>
          <a
            href="#exports"
            className="font-medium text-zinc-900 underline decoration-zinc-300 underline-offset-4 hover:decoration-zinc-900 dark:text-zinc-100 dark:decoration-zinc-700 dark:hover:decoration-zinc-100"
          >
            2. Books, Writers, Practices &amp; Concepts ({verifiedExportTotal})
          </a>
          <a
            href="#receipts"
            className="font-medium text-zinc-900 underline decoration-zinc-300 underline-offset-4 hover:decoration-zinc-900 dark:text-zinc-100 dark:decoration-zinc-700 dark:hover:decoration-zinc-100"
          >
            3. Outward Credit Receipts
          </a>
          <a
            href="#methodology"
            className="text-zinc-500 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900 dark:text-zinc-400 dark:decoration-zinc-700 dark:hover:text-zinc-100"
          >
            How these numbers work
          </a>
        </nav>

        {/* Plain-English Methodology Disclosure */}
        <details
          id="methodology"
          className="scroll-mt-20 rounded-lg border border-zinc-200 bg-white/80 px-4 py-3 text-[13px] leading-relaxed text-zinc-700 dark:border-[#26262a] dark:bg-[#19191d] dark:text-zinc-300"
        >
          <summary className="cursor-pointer font-medium text-zinc-900 dark:text-zinc-100">
            How communities and metrics were calculated (Core TPOT vs.
            Rationalist &amp; Progress Studies vs. Broader Twitter)
          </summary>
          <div className="mt-3 grid grid-cols-1 gap-4 border-t border-zinc-200 pt-3 dark:border-[#26262a] md:grid-cols-2">
            <div className="space-y-2">
              <p className="font-medium text-zinc-900 dark:text-zinc-100">
                1. Unsupervised social-graph clusters (not hand-picked)
              </p>
              <p>
                We clustered <strong>158,391 accounts</strong> in the Community
                Archive 1-hop social graph (165.7M original tweets, 2016–2026)
                using mutual reply/interaction structure:
              </p>
              <ul className="list-disc space-y-1 pl-5 text-xs text-zinc-600 dark:text-zinc-400">
                <li>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    Core TPOT (9,830 accounts):
                  </strong>{' '}
                  post-rationalist, meditation, and indie-scene core (e.g.{' '}
                  <code>@visakanv</code>, <code>@eigenrobot</code>,{' '}
                  <code>@nosilverv</code>, <code>@exgenesis</code>,{' '}
                  <code>@eshear</code>, <code>@__drewface</code>,{' '}
                  <code>@gptbrooke</code>, <code>@m_ashcroft</code>).
                </li>
                <li>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    Rationalist &amp; Progress Studies (3,345 accounts):
                  </strong>{' '}
                  rationalists, Effective Altruism, economics, and{' '}
                  <em>Progress Studies</em> (the writers and researchers focused
                  on scientific/institutional progress who cluster tightly with
                  rationalists in the reply graph — e.g.{' '}
                  <code>@NathanpmYoung</code>, <code>@ESYudkowsky</code>,{' '}
                  <code>@slatestarcodex</code>, <code>@TheZvi</code>,{' '}
                  <code>@patio11</code>, <code>@robinhanson</code>,{' '}
                  <code>@jasoncrawford</code>, <code>@dwarkesh_sp</code>).
                </li>
                <li>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    Broader Twitter (130,395 accounts):
                  </strong>{' '}
                  all other mapped accounts in the 1-hop graph outside these
                  specialized clusters, used as the baseline rate.
                </li>
              </ul>
            </div>

            <div className="space-y-2">
              <p className="font-medium text-zinc-900 dark:text-zinc-100">
                2. How the table ratios work
              </p>
              <ul className="list-disc space-y-1.5 pl-5 text-xs text-zinc-600 dark:text-zinc-400">
                <li>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    TPOT vs. Twitter (early):
                  </strong>{' '}
                  Core TPOT&apos;s mentions per million tweets divided by
                  Broader Twitter&apos;s mentions per million tweets during the
                  early window (typically 2018–2022). An arrow like{' '}
                  <code>39× → 7.8×</code> shows how that multiple compressed in
                  2023–2026 as broader Twitter adopted the idea.
                </li>
                <li>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    vs. Rationalists:
                  </strong>{' '}
                  Core TPOT&apos;s early per-million-tweet rate divided by the
                  Rationalist &amp; Progress Studies cluster&apos;s early rate.
                  Numbers above <code>1×</code> mean Core TPOT was ahead of or
                  denser than Rationalists; items led by Rationalists (e.g.{' '}
                  <code>agentic</code>, <code>prediction markets</code>,{' '}
                  <code>Manifold</code>) were excluded.
                </li>
                <li>
                  <strong className="text-zinc-800 dark:text-zinc-200">
                    Founders &amp; Early Ties (projects):
                  </strong>{' '}
                  the percentage of a founder&apos;s outgoing replies/quotes
                  before breakout (usually through 2022) directed at Core TPOT
                  accounts. Rough counterfactual TPOT credit (%) is a working
                  estimate intended to be refined by asking founders directly.
                </li>
              </ul>
            </div>
          </div>
        </details>
      </header>

      {/* ==================== SECTION 1: PROJECTS TABLE ==================== */}
      <section id="projects" className="scroll-mt-20">
        <div
          className={
            projFullScreen
              ? 'fixed inset-0 z-50 flex flex-col gap-3 overflow-hidden bg-white p-4 dark:bg-[#141417] sm:p-6'
              : `${CARD} flex flex-col gap-3.5 p-4 sm:p-6`
          }
        >
          {/* Card Header with Top-Right Full Screen */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <h2
                  className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
                  style={SERIF}
                >
                  1. Projects
                </h2>
                <span className={`font-mono text-xs ${MUTED}`}>
                  Showing {filteredProjects.length} of{' '}
                  {projZone === 'excluded'
                    ? EXCLUDED_PROJECTS.length
                    : PROJECTS_DB.length}{' '}
                  · {coreCount} Core / {rimCount} Softer Rim
                </span>
              </div>
              <p className={`mt-1 text-xs leading-relaxed ${MUTED}`}>
                One project per row, sorted by TPOT-weighted impact (overall
                impact × rough TPOT credit). Click <strong>Read more</strong>{' '}
                for the full impact case, founders, and attribution evidence.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setProjFullScreen(!projFullScreen)}
              aria-expanded={projFullScreen}
              className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-[#34343b] dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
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

          {/* Filter & Sort Row */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap rounded-md border border-zinc-200 bg-zinc-50 p-0.5 dark:border-[#2a2a30] dark:bg-zinc-900">
              {(
                [
                  [
                    'all',
                    `All (${PROJECTS_DB.length})`,
                    `All ${PROJECTS_DB.length} verified single projects (${coreCount} Core TPOT + ${rimCount} Softer Rim), excluding the ${EXCLUDED_PROJECTS.length} audited rejections.`,
                  ],
                  [
                    'Core TPOT',
                    `Core (${coreCount})`,
                    'Core TPOT: founder incubated primarily inside the Core TPOT social graph (typically ≥33% of pre-breakout outgoing replies went to Core TPOT accounts).',
                  ],
                  [
                    'Softer Rim',
                    `Softer Rim (${rimCount})`,
                    'Softer Rim: real early TPOT overlap (20%–32% early ties or AI/Cyborgism Rim spinout), shared with Rationalist & Progress Studies or broader Tech Twitter.',
                  ],
                  [
                    'high_credit',
                    `Credit ≥60% (${highCreditCount})`,
                    'Projects with ≥60% rough estimated counterfactual TPOT credit — outputs that very likely would not exist, or would look substantially different, without TPOT.',
                  ],
                  [
                    'excluded',
                    `Excluded (${EXCLUDED_PROJECTS.length})`,
                    `Explicitly Excluded: ${EXCLUDED_PROJECTS.length} audited single projects kept out of the ledger due to incubation outside Core TPOT, name collisions, or minimal counterfactual credit.`,
                  ],
                ] as const
              ).map(([val, label, tip]) => (
                <button
                  key={val}
                  type="button"
                  data-tip={tip}
                  onClick={() => setProjZone(val)}
                  aria-pressed={projZone === val}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                    projZone === val
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                      : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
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
              className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-800 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-200"
            >
              <option value="weighted_impact">
                Sort: TPOT-Weighted Impact (Impact × Credit)
              </option>
              <option value="impact_desc">Sort: Impact (High → Low)</option>
              <option value="credit_desc">Sort: TPOT Credit %</option>
              <option value="ea_rel">Sort: EA Relevance</option>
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
                placeholder="Filter by project, founder, @handle, funding…"
                className="w-full rounded-md border border-zinc-200 bg-white py-1.5 pl-8 pr-3 text-xs text-zinc-900 focus:border-zinc-500 focus:outline-none dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-100"
              />
            </div>
          </div>

          {/* Category Filter Chips */}
          {projZone !== 'excluded' ? (
            <div className="flex flex-wrap gap-1.5">
              {projectCategories.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => setProjCat(c.name)}
                  aria-pressed={projCat === c.name}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                    projCat === c.name
                      ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                      : 'border-zinc-200 bg-transparent text-zinc-600 hover:border-zinc-400 hover:text-zinc-900 dark:border-[#2e2e34] dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {c.name} ({c.count})
                </button>
              ))}
            </div>
          ) : null}

          {/* Projects Table */}
          <div
            className={`overflow-auto rounded-md border border-zinc-200 dark:border-[#2a2a30] ${
              projFullScreen ? 'min-h-0 flex-1' : 'max-h-[72vh]'
            }`}
          >
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-zinc-50/95 backdrop-blur dark:bg-[#1b1b20]/95">
                <tr className="border-b border-zinc-200 font-mono text-[10px] uppercase tracking-wider text-zinc-500 dark:border-[#2a2a30] dark:text-zinc-400">
                  <th
                    className="w-[70px] cursor-pointer px-2.5 py-2 text-right hover:text-zinc-900 dark:hover:text-zinc-100"
                    onClick={() => setProjSort('weighted_impact')}
                    data-tip="TPOT-Weighted Impact = Impact Score × (Rough TPOT Credit / 100). Ranks projects that are both substantial and strongly attributable to TPOT."
                  >
                    <Tip text="TPOT-Weighted Impact = Impact Score × (Rough TPOT Credit / 100).">
                      Weighted
                    </Tip>
                  </th>
                  <th
                    className="w-[62px] cursor-pointer px-2.5 py-2 text-right hover:text-zinc-900 dark:hover:text-zinc-100"
                    onClick={() =>
                      setProjSort(
                        projSort === 'impact_desc'
                          ? 'impact_asc'
                          : 'impact_desc',
                      )
                    }
                    data-tip="Overall real-world impact score (1–100) weighing funding/revenue scale, users/papers/institutions, and permanence."
                  >
                    <Tip text="Overall real-world impact score (1–100) weighing funding/revenue scale, adoption, and institutional permanence.">
                      Impact
                    </Tip>
                  </th>
                  <th
                    className="w-[64px] cursor-pointer px-2.5 py-2 text-right hover:text-zinc-900 dark:hover:text-zinc-100"
                    onClick={() => setProjSort('credit_desc')}
                    data-tip="Rough working counterfactual estimate (5%–95%) of how much of this project's existence, direction, or scale is attributable to TPOT."
                  >
                    <Tip text="Rough working counterfactual estimate (5%–95%) of how much of this project's existence, direction, or scale is attributable to TPOT.">
                      Credit
                    </Tip>
                  </th>
                  <th
                    className="w-[74px] cursor-pointer px-2.5 py-2 hover:text-zinc-900 dark:hover:text-zinc-100"
                    onClick={() => setProjSort('ea_rel')}
                    data-tip="Relevance to Effective Altruism / AI Safety cause areas (High, Medium, or Cultural)."
                  >
                    <Tip text="Relevance to EA / AI safety cause areas: High = AI safety, extreme suffering, metascience, state capacity; Medium = talent, mental health, hubs; Cultural = indie media/books/consumer.">
                      EA Fit
                    </Tip>
                  </th>
                  <th className="min-w-[175px] px-2.5 py-2">Project</th>
                  <th
                    className="min-w-[145px] max-w-[190px] px-2.5 py-2"
                    data-tip="Founders plus Early Core TPOT Ties: % of their pre-breakout outgoing replies directed at Core TPOT accounts. Hover any row's percentage for a plain-English breakdown."
                  >
                    <Tip text="Founders plus Early Core TPOT Ties: % of outgoing pre-breakout replies directed at Core TPOT accounts.">
                      Founders &amp; Ties
                    </Tip>
                  </th>
                  <th className="min-w-[270px] px-2.5 py-2">
                    Summary &amp; Evidence
                  </th>
                  <th className="min-w-[120px] max-w-[165px] px-2.5 py-2">
                    Funding
                  </th>
                  <th className="min-w-[100px] px-2.5 py-2">Sources</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/80 dark:divide-[#24242a]">
                {filteredProjects.map((r) => {
                  const isExcluded = r.ecosystem_zone === 'Excluded'
                  const rowKey = isExcluded ? `ex:${r.id}` : r.id
                  const isExpanded = Boolean(expandedProjects[rowKey])
                  const p = isExcluded ? null : (r as ProjectEntry)
                  const tieTip = explainEarlyTies(
                    r.early_tpot_tie_pct,
                    r.founders || 'this founder',
                  )
                  const links: SourceLink[] = (r.primary_urls || [])
                    .slice(0, isExpanded ? 4 : 2)
                    .map((u, idx) => ({ label: urlLabel(u, idx), href: u }))

                  return (
                    <tr
                      key={rowKey}
                      className="align-top transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-900/40"
                    >
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                        {p ? (
                          <span
                            data-tip={`TPOT-Weighted Impact = ${p.weighted_impact} (${p.impact_score} impact × ~${p.tpot_credit_pct}% rough TPOT credit).`}
                            className="cursor-help font-semibold"
                          >
                            {p.weighted_impact}
                          </span>
                        ) : (
                          <span className={MUTED}>—</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                        {p ? (
                          <span
                            data-tip={`Impact ${p.impact_score}/100 (${p.impact_tier}): ${p.impact_rationale}`}
                            className="cursor-help"
                          >
                            {p.impact_score}
                          </span>
                        ) : (
                          <span className={MUTED}>—</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                        {p ? (
                          <span
                            data-tip={`Rough counterfactual TPOT credit: ~${p.tpot_credit_pct}%. Working estimate to be refined via founder outreach.`}
                            className="cursor-help"
                          >
                            ~{p.tpot_credit_pct}%
                          </span>
                        ) : (
                          <span className={MUTED}>—</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-[11.5px] text-zinc-600 dark:text-zinc-400">
                        {p ? (
                          <span
                            data-tip={EA_TIPS[p.ea_relevance]}
                            className={`cursor-help ${
                              p.ea_relevance === 'High'
                                ? 'font-semibold text-zinc-900 dark:text-zinc-100'
                                : ''
                            }`}
                          >
                            {p.ea_relevance}
                          </span>
                        ) : (
                          <span>Excluded</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                            {r.project_name}
                          </span>
                          <span
                            data-tip={ZONE_TIPS[r.ecosystem_zone]}
                            className="cursor-help font-mono text-[10px] uppercase tracking-wide text-zinc-500 dark:text-zinc-400"
                          >
                            {r.ecosystem_zone === 'Core TPOT'
                              ? 'Core'
                              : r.ecosystem_zone === 'Softer Rim'
                                ? 'Rim'
                                : 'Excluded'}
                          </span>
                        </div>
                        {isExpanded ? (
                          <div className={`mt-0.5 text-[11px] ${MUTED}`}>
                            {r.category}
                          </div>
                        ) : null}
                      </td>
                      <td className="max-w-[190px] px-2.5 py-2">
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
                        <div className="mt-0.5 font-mono text-[10.5px] text-zinc-500 dark:text-zinc-400">
                          <Tip text={tieTip}>
                            {isExpanded
                              ? r.early_tpot_tie_pct
                              : shortTieSummary(r.early_tpot_tie_pct)}
                          </Tip>
                        </div>
                      </td>
                      <td className="px-2.5 py-2">
                        {isExpanded ? (
                          <div className="space-y-1.5 text-[12px] leading-relaxed">
                            <p className="text-zinc-800 dark:text-zinc-200">
                              {r.what_it_is}
                            </p>
                            <p className="text-zinc-800 dark:text-zinc-200">
                              <strong className="font-semibold">Impact:</strong>{' '}
                              {r.impact_case}
                            </p>
                            <p className={MUTED}>
                              <strong className="font-semibold text-zinc-700 dark:text-zinc-300">
                                Attribution:
                              </strong>{' '}
                              {r.evidence_and_attribution}
                            </p>
                            <button
                              type="button"
                              onClick={() => toggleProjectExpand(rowKey)}
                              className="inline-flex items-center gap-0.5 font-mono text-[11px] text-zinc-600 underline decoration-zinc-300 underline-offset-2 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
                            >
                              Show less
                              <ChevronUp className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-baseline gap-2">
                            <span className="line-clamp-1 flex-1 text-[12px] text-zinc-700 dark:text-zinc-300">
                              {p?.impact_rationale || r.impact_case}
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleProjectExpand(rowKey)}
                              className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] text-zinc-500 underline decoration-zinc-300 underline-offset-2 hover:text-zinc-950 dark:text-zinc-400 dark:decoration-zinc-700 dark:hover:text-zinc-100"
                            >
                              Read more
                              <ChevronDown className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="max-w-[165px] px-2.5 py-2">
                        <div
                          className={
                            isExpanded
                              ? 'text-[11.5px] text-zinc-700 dark:text-zinc-300'
                              : 'truncate text-[11.5px] text-zinc-700 dark:text-zinc-300'
                          }
                          title={!isExpanded ? r.funding_summary : undefined}
                        >
                          {r.funding_summary}
                        </div>
                      </td>
                      <td className="px-2.5 py-2">
                        <QuietLinks links={links} />
                      </td>
                    </tr>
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

      {/* ==================== SECTION 2: CULTURAL & INTELLECTUAL EXPORTS ==================== */}
      <section id="exports" className="scroll-mt-20">
        <div
          className={
            exportFullScreen
              ? 'fixed inset-0 z-50 flex flex-col gap-3 overflow-hidden bg-white p-4 dark:bg-[#141417] sm:p-6'
              : `${CARD} flex flex-col gap-3.5 p-4 sm:p-6`
          }
        >
          {/* Card Header with Top-Right Full Screen */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <h2
                  className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
                  style={SERIF}
                >
                  2. Books, Writers, Practices &amp; Concepts
                </h2>
                <span className={`font-mono text-xs ${MUTED}`}>
                  Showing {filteredExports.length} of{' '}
                  {exportFilter === 'busted'
                    ? exportCounts.busted
                    : verifiedExportTotal}{' '}
                  · One item per row
                </span>
              </div>
              <p className={`mt-1 max-w-3xl text-xs leading-relaxed ${MUTED}`}>
                {verifiedExportTotal} verified books, thinkers, Substacks,
                practices, and concepts ranked by downstream importance and
                reach — plus {exportCounts.busted} overclaimed or disconfirmed
                items kept explicitly separate. Hover any number for its exact
                calculation.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setExportFullScreen(!exportFullScreen)}
              aria-expanded={exportFullScreen}
              className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-[#34343b] dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              {exportFullScreen ? (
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

          {/* Export Filter & Sort Row */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap rounded-md border border-zinc-200 bg-zinc-50 p-0.5 dark:border-[#2a2a30] dark:bg-zinc-900">
              {(
                [
                  [
                    'all',
                    `All Verified (${verifiedExportTotal})`,
                    `All ${verifiedExportTotal} verified books, Substacks, practices, and concepts ranked by importance.`,
                  ],
                  [
                    'book',
                    `Books (${exportCounts.book})`,
                    'Books and thinkers disproportionately revived, discussed, or exported by Core TPOT before wider pickup.',
                  ],
                  [
                    'substack',
                    `Substacks & Blogs (${exportCounts.substack})`,
                    'Independent writers, Substacks, and personal blogs incubated in or amplified outward from Core TPOT.',
                  ],
                  [
                    'protocol',
                    `Practices & Tools (${exportCounts.protocol})`,
                    'Contemplative, somatic, therapeutic, social, and software practices tested and popularized in Core TPOT.',
                  ],
                  [
                    'concept',
                    `Concepts (${exportCounts.concept})`,
                    'Idioms, frames, and mental models disproportionately adopted early in Core TPOT before spreading outward.',
                  ],
                  [
                    'busted',
                    `Excluded (${exportCounts.busted})`,
                    'Negative controls, homonym traps, and Rationalist-led terms (such as "agentic") audited and rejected as TPOT exports.',
                  ],
                ] as const
              ).map(([val, label, tip]) => (
                <button
                  key={val}
                  type="button"
                  data-tip={tip}
                  onClick={() => setExportFilter(val)}
                  aria-pressed={exportFilter === val}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                    exportFilter === val
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                      : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {exportFilter !== 'busted' ? (
              <select
                value={exportSort}
                onChange={(e) => setExportSort(e.target.value as ExportSort)}
                aria-label="Sort exports"
                className="rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-800 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-200"
              >
                <option value="importance_desc">
                  Sort: Importance &amp; Reach (High → Low)
                </option>
                <option value="early_desc">
                  Sort: Early TPOT vs. Twitter (High → Low)
                </option>
                <option value="rat_desc">
                  Sort: TPOT vs. Rationalists (High → Low)
                </option>
                <option value="name">Sort: Name (A–Z)</option>
              </select>
            ) : null}

            <div className="relative min-w-[200px] flex-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={exportQuery}
                onChange={(e) => setExportQuery(e.target.value)}
                placeholder="Search book, author, Substack, practice, concept…"
                className="w-full rounded-md border border-zinc-200 bg-white py-1.5 pl-8 pr-3 text-xs text-zinc-900 focus:border-zinc-500 focus:outline-none dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-100"
              />
            </div>
          </div>

          {/* Exports Table */}
          <div
            className={`overflow-auto rounded-md border border-zinc-200 dark:border-[#2a2a30] ${
              exportFullScreen ? 'min-h-0 flex-1' : 'max-h-[72vh]'
            }`}
          >
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-zinc-50/95 backdrop-blur dark:bg-[#1b1b20]/95">
                <tr className="border-b border-zinc-200 font-mono text-[10px] uppercase tracking-wider text-zinc-500 dark:border-[#2a2a30] dark:text-zinc-400">
                  <th
                    className="w-[78px] cursor-pointer px-2.5 py-2 text-right hover:text-zinc-900 dark:hover:text-zinc-100"
                    onClick={() => setExportSort('importance_desc')}
                  >
                    <Tip text="Importance & Reach score (1–100): weighs downstream reach outside TPOT, strength of Core TPOT's early lead, and relevance to founders, researchers, mental health, or AI discourse.">
                      Importance
                    </Tip>
                  </th>
                  <th className="min-w-[215px] px-2.5 py-2">Item</th>
                  <th
                    className="w-[125px] cursor-pointer px-2.5 py-2 text-right hover:text-zinc-900 dark:hover:text-zinc-100"
                    onClick={() => setExportSort('early_desc')}
                  >
                    <Tip text="Early TPOT vs. Broader Twitter: Core TPOT's mentions per million tweets divided by Broader Twitter's (130k accounts) during 2018–2022. Arrows (→) show 2023–2026 compression as the idea spread outward.">
                      TPOT vs. Twitter
                    </Tip>
                  </th>
                  <th
                    className="w-[130px] cursor-pointer px-2.5 py-2 text-right hover:text-zinc-900 dark:hover:text-zinc-100"
                    onClick={() => setExportSort('rat_desc')}
                  >
                    <Tip text="Core TPOT vs. Rationalist & Progress Studies: Core TPOT's early per-tweet mention rate divided by the Rationalist & Progress Studies cluster (3,345 accounts, e.g. Scott Alexander, Zvi Mowshowitz, Eliezer Yudkowsky, Robin Hanson, Jason Crawford).">
                      vs. Rationalists
                    </Tip>
                  </th>
                  <th className="min-w-[280px] px-2.5 py-2">
                    Why It Matters &amp; How It Spread
                  </th>
                  <th className="min-w-[140px] px-2.5 py-2">Receipts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/80 dark:divide-[#24242a]">
                {filteredExports.map((e) => {
                  const isExpanded = Boolean(expandedExports[e.key])
                  const isLong = e.desc.length > 115

                  return (
                    <Fragment key={e.key}>
                      <tr className="align-top transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-900/40">
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                          {e.importance_score != null ? (
                            <span
                              data-tip={`Importance score ${e.importance_score}/100 (weighing downstream reach outside TPOT, early Core TPOT lead, and cultural/intellectual relevance).`}
                              className="cursor-help font-semibold"
                            >
                              {e.importance_score}
                            </span>
                          ) : (
                            <span className={MUTED}>—</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2">
                          <div className="font-semibold text-zinc-950 dark:text-zinc-100">
                            {e.name}
                          </div>
                          {exportFilter === 'all' ? (
                            <div className="mt-0.5 font-mono text-[10px] uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                              {CATEGORY_LABEL[e.category]}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                          <Tip text={explainEarlyVsTwitter(e)}>
                            {e.early_vs_base_label}
                          </Tip>
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                          <Tip text={explainTpotVsRat(e)}>
                            {e.tpot_vs_rat_label}
                          </Tip>
                        </td>
                        <td className="px-2.5 py-2">
                          {isExpanded || !isLong ? (
                            <div className="space-y-1 text-[12px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                              <p>{e.desc}</p>
                              {isLong ? (
                                <button
                                  type="button"
                                  onClick={() => toggleExportExpand(e.key)}
                                  className="inline-flex items-center gap-0.5 font-mono text-[11px] text-zinc-500 underline decoration-zinc-300 underline-offset-2 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
                                >
                                  Show less
                                  <ChevronUp className="h-3 w-3" />
                                </button>
                              ) : null}
                            </div>
                          ) : (
                            <div className="flex items-baseline gap-2">
                              <span className="line-clamp-1 flex-1 text-[12px] text-zinc-700 dark:text-zinc-300">
                                {e.desc}
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleExportExpand(e.key)}
                                className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[11px] text-zinc-500 underline decoration-zinc-300 underline-offset-2 hover:text-zinc-950 dark:text-zinc-400 dark:decoration-zinc-700 dark:hover:text-zinc-100"
                              >
                                Read more
                                <ChevronDown className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-2">
                          <QuietLinks
                            links={e.links.slice(0, isExpanded ? 4 : 2)}
                          />
                        </td>
                      </tr>
                    </Fragment>
                  )
                })}
                {filteredExports.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className={`px-4 py-8 text-center text-xs ${MUTED}`}
                    >
                      No exports match your current filters.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* ==================== SECTION 3: OUTWARD CREDIT RECEIPTS ==================== */}
      <section id="receipts" className="scroll-mt-20 space-y-4">
        <div className="max-w-3xl">
          <h2
            className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
            style={SERIF}
          >
            3. Outward Credit Receipts
          </h2>
          <p className={`mt-1 text-sm leading-relaxed ${MUTED}`}>
            Primary public statements from researchers, founders, and hosts on
            what came out of the scene — and why the venues holding it together
            struggle to capture the value they generate.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {OUTWARD_RECEIPTS.map((item) => (
            <article
              key={item.id}
              className={`${CARD} flex flex-col gap-2.5 p-5`}
            >
              <div className="flex items-baseline justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>{item.context}</span>
                <span className="shrink-0 font-mono">{item.year}</span>
              </div>
              <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                {item.title}
              </h3>
              <p className="text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                {item.body}
              </p>
              <div className="mt-auto pt-2">
                <QuietLinks links={item.links} />
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  )
}
