'use client'

import { useMemo, useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import { BODY, CARD, MUTED, SERIF } from '@/components/portal/styles'
import {
  COMMUNITY_COHORTS,
  EXPORT_ENTRIES,
  LEDGER_ENTRIES,
  PILOT_BUCKETS,
  SURVEY_QUESTIONS,
  TRANSFER_BAR_ITEMS,
  type ExportCategory,
  type LedgerCategory,
  type SourceLink,
} from './data'

type StreamFilter = 'all' | 'book' | 'substack' | 'protocol' | 'concept'
type FermiTab = 'A' | 'B1' | 'B2' | 'C'

const V1_TIERS = [
  { label: '$10B (40× Skeptical Haircut)', v1B: 10 },
  { label: '$400B (Living Gen: 8B × $5k)', v1B: 400 },
  { label: '$1,000B (Moderate Longtermist)', v1B: 1000 },
] as const

const NAV_LINKS = [
  { href: '#figure1', label: 'Figure 1' },
  { href: '#discoveries', label: 'The Wins' },
  { href: '#flows', label: 'Ideas & Books' },
  { href: '#receipts', label: 'Outsider Receipts' },
  { href: '#economics', label: 'How to Fund' },
  { href: '#fermi', label: 'GiveWell & Math' },
  { href: '#critiques', label: 'Risks & Survey' },
] as const

function SourcePills({
  links,
  emptyLabel,
}: {
  links: SourceLink[]
  emptyLabel?: string
}) {
  if (!links.length) {
    return emptyLabel ? (
      <span className={`text-xs ${MUTED}`}>{emptyLabel}</span>
    ) : null
  }
  return (
    <div className="mt-1 flex flex-wrap gap-1.5">
      {links.map((link) => (
        <a
          key={`${link.label}-${link.href}`}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-[11px] font-medium text-sky-700 transition-colors hover:border-sky-400 hover:bg-sky-50/70 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-sky-400 dark:hover:border-sky-500/60"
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
  children,
}: {
  tone: 'teal' | 'amber' | 'rose' | 'sky' | 'violet'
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
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium ${styles[tone]}`}
    >
      {children}
    </span>
  )
}

export default function TpotFundingCaseReport() {
  const [ledgerFilter, setLedgerFilter] = useState<LedgerCategory>('core_new')
  const [streamFilter, setStreamFilter] = useState<StreamFilter>('all')
  const [exportFilter, setExportFilter] = useState<ExportCategory>('book')
  const [pilotScale, setPilotScale] = useState<number>(1)
  const [fermiTab, setFermiTab] = useState<FermiTab>('A')
  const [copiedSurvey, setCopiedSurvey] = useState(false)

  // Model A state (Our Baseline defaults)
  const [a1n, setA1n] = useState(3000)
  const [a1cf, setA1cf] = useState(40)
  const [a1w, setA1w] = useState(1.6)
  const [a2p, setA2p] = useState(1000)
  const [a2pw, setA2pw] = useState(6.0)
  const [a2m, setA2m] = useState(400)
  const [a3w, setA3w] = useState(48)

  // Model B1 state
  const [b1r, setB1r] = useState(5.0)
  const [b1t, setB1t] = useState(3.0)
  const [b1val, setB1val] = useState(500)

  // Model B2 state
  const [b2TierIdx, setB2TierIdx] = useState(1)
  const [b2p, setB2p] = useState(2.0)
  const [b2bp, setB2bp] = useState(3.0)
  const [b2hc, setB2hc] = useState(75)

  const filteredLedger = useMemo(
    () => LEDGER_ENTRIES.filter((entry) => entry.category === ledgerFilter),
    [ledgerFilter],
  )

  const filteredTransferBars = useMemo(
    () =>
      streamFilter === 'all'
        ? TRANSFER_BAR_ITEMS.filter((item) => item.highlight)
        : TRANSFER_BAR_ITEMS.filter((item) => item.stream === streamFilter),
    [streamFilter],
  )

  const filteredExports = useMemo(
    () => EXPORT_ENTRIES.filter((entry) => entry.category === exportFilter),
    [exportFilter],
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
      label: 'Blended TPOT Fund ($1M)',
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
  const b1Ev = rys * b1val * 1000
  const b1Roi = b1Ev / 1_000_000
  const vsMats = 100_000 / costPerRY
  const b1Breakeven = 10 / b1t

  // Model B2 calculations
  const b2Tier = V1_TIERS[b2TierIdx]
  const netBp = (b2p / 100) * b2bp * (1 - b2hc / 100)
  const b2EvM = netBp * b2Tier.v1B * 10
  const b2Lives = (b2EvM * 1_000_000) / 5000

  const copySurvey = async () => {
    const text = SURVEY_QUESTIONS.map(
      (q, i) => `${i + 1}. ${q.title}: "${q.body}"`,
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
    <div className="flex flex-col gap-14 pb-16">
      {/* Compact jump nav */}
      <nav
        aria-label="Report sections"
        className="flex flex-wrap items-center gap-1.5 rounded-lg border border-zinc-200 bg-white/90 px-3 py-2 backdrop-blur dark:border-[#26262a] dark:bg-[#1b1b1e]/90"
      >
        <span className="mr-1 font-mono text-[11px] uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
          Jump:
        </span>
        {NAV_LINKS.map((item) => (
          <a
            key={item.href}
            href={item.href}
            className="rounded-md px-2.5 py-1 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
          >
            {item.label}
          </a>
        ))}
      </nav>

      {/* ==================== SECTION 1: HERO & FIGURE 1 SLIDE ==================== */}
      <header id="figure1" className="flex scroll-mt-20 flex-col gap-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-widest text-zinc-500 dark:text-[#8e8e9c]">
            Community Archive Research Note · Dec 10, 2026
          </p>
          <h1
            className="mt-2 text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-5xl"
            style={SERIF}
          >
            The Case for Funding TPOT Infrastructure
          </h1>
          <p
            className={`mt-3 max-w-3xl text-base leading-relaxed sm:text-lg ${MUTED}`}
          >
            An evidence-backed answer to Nathan Young&apos;s challenge:{' '}
            <em>
              What has TPOT actually produced, how does it compare to GiveWell,
              and why fund hosts and venues instead of just paying a few famous
              individuals?
            </em>
          </p>
        </div>

        {/* Screenshot-ready Figure 1 Executive Summary Slide */}
        <figure className="m-0 flex flex-col gap-4 rounded-2xl border border-[#283847] bg-[#0F171E] p-5 text-[#F1F5F9] shadow-xl sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#283847] pb-3">
            <span className="font-mono text-[11px] font-medium uppercase tracking-widest text-[#4FD1C5]">
              Figure 1 · Executive Summary Slide
            </span>
            <span className="font-mono text-[11px] text-[#9FB0C2]">
              230M tweets · 465 directory projects · 5 grant registries · Dec
              2026
            </span>
          </div>

          <div
            className="text-xl font-bold leading-snug tracking-tight sm:text-[28px]"
            style={SERIF}
          >
            <span className="text-[#4FD1C5]">~$1.2M in total philanthropy</span>{' '}
            sparked 30+ organizations, labs, and hubs — now the hosts holding
            the scene together are burning out.
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex flex-col gap-2 rounded-xl border border-t-[3px] border-[#283847] border-t-[#3EC3B1] bg-[#17222C] p-4">
              <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#9FB0C2]">
                1 · Tiny Spend So Far
              </div>
              <div className="text-2xl font-bold leading-none text-[#4FD1C5]">
                $1.0M–$1.4M
              </div>
              <ul className="m-0 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#D6E0EA]">
                <li>
                  Total TPOT-native philanthropy across 2020–26 (
                  <strong className="text-white">
                    under $150k before 2025
                  </strong>
                  ).
                </li>
                <li>
                  <strong className="text-white">5×–28× less</strong> than early
                  rationalism&apos;s first 7 years (~$10M–$18M).
                </li>
                <li>
                  <strong className="text-white">30×–45× less</strong> than
                  Lightcone Commons Round 1 ($45.1M in one round).
                </li>
              </ul>
              <p className="mt-auto border-t border-dashed border-[#283847] pt-2 text-[11.5px] leading-snug text-[#9FB0C2]">
                A single $1M pilot nearly doubles TPOT&apos;s entire
                philanthropic base to date.
              </p>
            </div>

            <div className="flex flex-col gap-2 rounded-xl border border-t-[3px] border-[#283847] border-t-[#E2B04A] bg-[#17222C] p-4">
              <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#9FB0C2]">
                2 · The Incubator Engine
              </div>
              <div className="text-2xl font-bold leading-none text-[#F6C453]">
                Hosts &amp; Venues
              </div>
              <ul className="m-0 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#D6E0EA]">
                <li>
                  Informal, high-trust spaces act as{' '}
                  <strong className="text-white">
                    ultra-cheap project &amp; talent incubators
                  </strong>
                  .
                </li>
                <li>
                  Give unusual early ideas, books &amp; practices room to mature
                  before grant-speak.
                </li>
                <li>
                  <strong className="text-white">The bottleneck:</strong> Hosts
                  pay the rent and can&apos;t capture the upside (Casa Tilo €60k
                  in red; JessCamp closed).
                </li>
              </ul>
              <p className="mt-auto border-t border-dashed border-[#283847] pt-2 text-[11.5px] leading-snug text-[#9FB0C2]">
                Funding hosts scales how many new projects form — not just
                today&apos;s stars.
              </p>
            </div>

            <div className="flex flex-col gap-2 rounded-xl border border-t-[3px] border-[#283847] border-t-[#5DB1EE] bg-[#17222C] p-4">
              <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#9FB0C2]">
                3 · Verified Outputs
              </div>
              <div className="text-2xl font-bold leading-none text-[#7CC4FA]">
                30+ Core Wins
              </div>
              <ul className="m-0 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#D6E0EA]">
                <li>
                  <strong className="text-white">Core TPOT:</strong> Softmax,
                  PsychCrisis, Fractal NYC (~100 eng), Jhourney (1,450+ ppl),
                  Chroma ($75M), Commons SF (800+ events), NSM ($1M+), Pathless
                  Path (93k), MAI, EEG Replication.
                </li>
                <li>
                  <strong className="text-white">Softer Rim:</strong> Anima Labs
                  ($2.14M, incl. $300k Nathan eval&apos;d), ClusterFree.
                </li>
              </ul>
              <p className="mt-auto border-t border-dashed border-[#283847] pt-2 text-[11.5px] leading-snug text-[#9FB0C2]">
                Honest exclusions: Dwarkesh Patel, Mentava, &amp;
                &ldquo;agentic&rdquo; AI buzzword.
              </p>
            </div>

            <div className="flex flex-col gap-2 rounded-xl border border-t-[3px] border-[#283847] border-t-[#A58BFF] bg-[#17222C] p-4">
              <div className="font-mono text-[10.5px] uppercase tracking-wider text-[#9FB0C2]">
                4 · The Ask &amp; The Math
              </div>
              <div className="text-2xl font-bold leading-none text-[#C4B5FD]">
                $1M / 18-Mo Pilot
              </div>
              <ul className="m-0 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#D6E0EA]">
                <li>
                  <strong className="text-white">How:</strong> 35% host rent
                  relief, 25% no-app retro awards, 20% host micro-grants, 10%
                  hangouts, 10% matched pool (+ cultural kill-switch).
                </li>
                <li>
                  <strong className="text-white">vs. GiveWell:</strong> Loses on
                  Western venue happiness alone; wins as a{' '}
                  <strong className="text-white">
                    1–3% field-building incubator bet
                  </strong>{' '}
                  (~60× GiveWell EV under a 75% haircut).
                </li>
              </ul>
              <p className="mt-auto border-t border-dashed border-[#283847] pt-2 text-[11.5px] leading-snug text-[#9FB0C2]">
                Next step: run the 5-question survey to measure AI-talent
                retention directly.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#283847] pt-2.5 text-xs text-[#9FB0C2]">
            <span>
              <strong className="text-white">Bottom line:</strong> Don&apos;t
              pitch TPOT as a GiveWell happiness substitute. Fund its neutral
              host &amp; venue infrastructure as a cheap, high-upside upstream
              incubator.
            </span>
            <span className="font-mono text-[11px]">
              All claims sourced to primary tweets, papers &amp; IRS Form 990s
              below ↓
            </span>
          </div>
        </figure>

        {/* Community Taxonomy */}
        <div className={`${CARD} flex flex-col gap-3 p-5`}>
          <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
            How We Separated Communities (Social-Graph Structure, Not Guesswork)
          </div>
          <h3
            className="text-lg font-semibold text-zinc-900 dark:text-zinc-100"
            style={SERIF}
          >
            Six Distinct Communities in the 230M-Tweet Dataset
          </h3>
          <p className={`text-sm leading-relaxed ${MUTED}`}>
            To avoid taking credit for famous outsiders whom TPOT merely follows
            (like Paul Graham, Garry Tan, or Robin Hanson), we grouped 155,616
            accounts strictly by who actually talks to whom in the social graph,
            and checked each founder&apos;s{' '}
            <strong>early Core TPOT ties</strong> before their project broke
            out:
          </p>
          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-[#26262a]">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-zinc-50 font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:bg-zinc-900/70 dark:text-[#8e8e9c]">
                <tr>
                  <th className="border-b border-zinc-200 px-3 py-2 dark:border-[#26262a]">
                    Community
                  </th>
                  <th className="border-b border-zinc-200 px-3 py-2 text-right dark:border-[#26262a]">
                    Accounts
                  </th>
                  <th className="border-b border-zinc-200 px-3 py-2 dark:border-[#26262a]">
                    Who Sits Here &amp; Role in This Audit
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-[#26262a]">
                {COMMUNITY_COHORTS.map((row) => (
                  <tr key={row.name}>
                    <td className="whitespace-nowrap px-3 py-2.5 font-semibold text-zinc-900 dark:text-zinc-100">
                      {row.name}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs text-zinc-700 dark:text-zinc-300">
                      {row.accounts}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-xs leading-relaxed ${BODY}`}
                    >
                      {row.description}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </header>

      {/* ==================== SECTION 2: NET-NEW CORE WINS ==================== */}
      <section id="discoveries" className="flex scroll-mt-20 flex-col gap-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
            Bottom-Up Audit · 15M Core TPOT Tweets + 465 Directory Projects + 5
            Grant Registries
          </p>
          <h2
            className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl"
            style={SERIF}
          >
            Net-New Core TPOT Wins Beyond the Usual Suspects
          </h2>
          <p className={`mt-2 max-w-3xl text-sm leading-relaxed ${BODY}`}>
            Going far beyond the familiar examples (Jhourney, Fractal, Vibecamp,
            Visa), we mined Core TPOT launch announcements and cross-checked{' '}
            <code className="rounded bg-zinc-200/70 px-1 py-0.5 text-xs dark:bg-zinc-800">
              strangestloop.io/a-tpot-directory
            </code>{' '}
            (465 projects), Emergent Ventures (1,373 grants), Manifund (2,253
            projects), ACX Grants, SFF (586 grants), and Lightcone Commons Round
            1. Every project was checked by its founder&apos;s{' '}
            <strong>early Core TPOT ties</strong> — the share of their replies
            and quotes before breakout that went to Core TPOT accounts (for
            reference: <code className="text-xs">@exgenesis</code> = 85%,{' '}
            <code className="text-xs">@__drewface</code> = 75%,{' '}
            <code className="text-xs">@dwarkesh_sp</code> = 19%,{' '}
            <code className="text-xs">@NielsHoven</code> = 11%).
          </p>
        </div>

        {/* 4 Spotlight Cards */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div
            className={`${CARD} flex flex-col gap-3 border-t-[3px] border-t-teal-600 p-5`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <PillBadge tone="teal">Core TPOT · 57% Early Ties</PillBadge>
              <PillBadge tone="sky">AI Alignment Lab</PillBadge>
            </div>
            <h3
              className="text-lg font-semibold text-zinc-900 dark:text-zinc-100"
              style={SERIF}
            >
              Softmax — Emmett Shear&apos;s &ldquo;Organic Alignment&rdquo; Lab
            </h3>
            <p className={`text-sm leading-relaxed ${BODY}`}>
              Tweet history disproves the rumor that Emmett Shear only wandered
              into TPOT after his Nov 2023 OpenAI interim-CEO stint: across{' '}
              <strong>1,093 replies and quotes before 2023</strong>,{' '}
              <strong>57%</strong> were already with Core TPOT accounts. Softmax
              (a 10-person SF multi-agent lab collaborating with Michael Levin)
              is backed by <strong>a16z</strong> plus{' '}
              <strong>$90,000 from SFF-2026</strong>.
            </p>
            <SourcePills
              links={[
                {
                  label: 'Launch Tweet',
                  href: 'https://x.com/eshear/status/1905715502695256301',
                },
                { label: 'softmax.com', href: 'https://softmax.com/' },
                {
                  label: 'SFF-2026',
                  href: 'https://survivalandflourishing.fund/recommendations',
                },
              ]}
            />
          </div>

          <div
            className={`${CARD} flex flex-col gap-3 border-t-[3px] border-t-rose-600 p-5`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <PillBadge tone="teal">Core TPOT · 81% Early Ties</PillBadge>
              <PillBadge tone="rose">Direct Suffering Reduction</PillBadge>
            </div>
            <h3
              className="text-lg font-semibold text-zinc-900 dark:text-zinc-100"
              style={SERIF}
            >
              PsychCrisis — Psychiatric Crisis System Reform
            </h3>
            <p className={`text-sm leading-relaxed ${BODY}`}>
              Jessica Watson Miller (
              <code className="text-xs">@utotranslucence</code>,{' '}
              <strong>81% early Core TPOT ties</strong> — even deeper in Core
              TPOT than Fractal&apos;s founder) won an{' '}
              <strong>Emergent Ventures grant</strong> in March 2022 to build
              non-coercive psychiatric de-escalation teams. By May 2024 she was
              briefing police dispatch, ambulance dispatch, a hospital ER, and
              two psych programs directly.
            </p>
            <SourcePills
              links={[
                {
                  label: 'EV Grant Tweet',
                  href: 'https://x.com/utotranslucence/status/1502379682620051459',
                },
                {
                  label: 'Traction Tweet',
                  href: 'https://x.com/utotranslucence/status/1796018927417385118',
                },
                { label: 'psychcrisis.org', href: 'https://psychcrisis.org/' },
              ]}
            />
          </div>

          <div
            className={`${CARD} flex flex-col gap-3 border-t-[3px] border-t-violet-600 p-5`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <PillBadge tone="teal">Core TPOT · 43%–85% Early Ties</PillBadge>
              <PillBadge tone="violet">
                Open Science &amp; Self-Funding Orgs
              </PillBadge>
            </div>
            <h3
              className="text-lg font-semibold text-zinc-900 dark:text-zinc-100"
              style={SERIF}
            >
              Open Science, Replications &amp; Self-Funding Institutions
            </h3>
            <ul
              className={`m-0 list-disc space-y-1.5 pl-4 text-sm leading-relaxed ${BODY}`}
            >
              <li>
                <strong>The Commons SF &amp; Neighborhood SF</strong> (34–74%
                early ties): $60k GoFundMe → <strong>800+ events</strong> in
                Hayes Valley +{' '}
                <strong>100+ residents in 30+ walkable homes</strong>.
              </li>
              <li>
                <strong>Nervous System Mastery</strong> (58% early ties):{' '}
                <strong>1,500+ students</strong>, <strong>$1M+ revenue</strong>{' '}
                on $0 philanthropy.
              </li>
              <li>
                <strong>Interintellect</strong> (43% early ties): Emergent
                Ventures + <strong>&gt;$1M raised</strong> (Bloomberg Beta,
                Draper, Balaji, Emmett Shear).
              </li>
              <li>
                <strong>Open Science Cluster:</strong>{' '}
                <strong>Sasha Putilin</strong> (85% early ties, $32.5k ACX grant
                refuting a Cambridge EEG study on ACX),{' '}
                <strong>Meaning Alignment Institute</strong> (53% early ties,
                $100k OpenAI grant), <strong>Slime Mold Time Mold</strong> (200+
                participant Potato Trial), <strong>Knowingless</strong> (1M+
                open Zenodo dataset), <strong>Gallformers</strong> (new species
                in <em>Zootaxa</em>).
              </li>
            </ul>
            <SourcePills
              links={[
                {
                  label: 'Commons 800 Events',
                  href: 'https://x.com/patriciamou_/status/1815222600479731994',
                },
                {
                  label: 'NSM $1M Tweet',
                  href: 'https://x.com/jonnym1ller/status/1908562157597573451',
                },
                {
                  label: 'EEG ACX Audit',
                  href: 'https://www.astralcodexten.com/p/never-cross-a-river-four-feet-deep',
                },
                {
                  label: 'MAI Paper',
                  href: 'https://www.meaningalignment.org/values-and-alignment-paper',
                },
              ]}
            />
          </div>

          <div
            className={`${CARD} flex flex-col gap-3 border-t-[3px] border-t-sky-600 p-5`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <PillBadge tone="sky">
                Softer Rim (Peripheral, Not Center)
              </PillBadge>
              <PillBadge tone="teal">Nathan Young Funded It</PillBadge>
            </div>
            <h3
              className="text-lg font-semibold text-zinc-900 dark:text-zinc-100"
              style={SERIF}
            >
              Anima Labs &amp; ClusterFree (The Softer Rim)
            </h3>
            <p className={`text-sm leading-relaxed ${BODY}`}>
              Even keeping Simulators and QRI cleanly in the{' '}
              <em>softer rim around rationality</em> delivers a striking
              revealed-preference point for Nathan: <strong>Anima Labs</strong>{' '}
              (<code className="text-xs">animalabs.ai</code>, Janus &amp; Antra
              Tessera; social-graph data shows the AI/Cyborgism rim budded
              directly off Core TPOT + Rationalist) won{' '}
              <strong>
                $2,142,857 in Lightcone Commons Round 1 (Nov 2026) — including a
                $300k stream evaluated by Nathan Young himself
              </strong>
              . Alongside <strong>ClusterFree</strong> ($1.75 per
              cluster-headache attack-hour prevented, 22k visitors, June 2026{' '}
              <em>Neurology</em> paper).
            </p>
            <SourcePills
              links={[
                { label: 'animalabs.ai', href: 'https://animalabs.ai/' },
                {
                  label: 'WIRED',
                  href: 'https://www.wired.com/story/claude-3-sonnet-funeral-san-francisco/',
                },
                {
                  label: 'clusterfree.org/impact',
                  href: 'https://clusterfree.org/impact',
                },
              ]}
            />
          </div>
        </div>

        {/* Master Sourced Ledger */}
        <div className={`${CARD} flex flex-col gap-4 p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
                Master Sourced Ledger · 43 Audited Projects &amp; Honest
                Exclusions
              </div>
              <h3
                className="mt-0.5 text-lg font-semibold text-zinc-900 dark:text-zinc-100"
                style={SERIF}
              >
                Browse Net-New Wins, Known Flagships, Softer Rim &amp;
                Exclusions
              </h3>
            </div>
            <div className="inline-flex flex-wrap overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50 dark:border-[#2e2e34] dark:bg-zinc-900">
              {(
                [
                  ['core_new', 'Net-New Core TPOT (22)'],
                  ['flagship', 'Known Flagships (6)'],
                  ['rim', 'Softer Rim (6)'],
                  ['excluded', 'Explicitly Excluded (9)'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setLedgerFilter(key)}
                  aria-pressed={ledgerFilter === key}
                  className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                    ledgerFilter === key
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-[#26262a]">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-zinc-50 font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:bg-zinc-900/70 dark:text-[#8e8e9c]">
                <tr>
                  <th className="border-b border-zinc-200 px-3 py-2 dark:border-[#26262a]">
                    Project / Artifact
                  </th>
                  <th className="border-b border-zinc-200 px-3 py-2 dark:border-[#26262a]">
                    Creator
                  </th>
                  <th className="border-b border-zinc-200 px-3 py-2 text-right dark:border-[#26262a]">
                    Early Core TPOT Ties
                  </th>
                  <th className="border-b border-zinc-200 px-3 py-2 dark:border-[#26262a]">
                    Verified Output &amp; Honest Attribution
                  </th>
                  <th className="border-b border-zinc-200 px-3 py-2 dark:border-[#26262a]">
                    Primary Sources
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-[#26262a]">
                {filteredLedger.map((row) => (
                  <tr key={row.name}>
                    <td className="px-3 py-2.5 font-semibold text-zinc-900 dark:text-zinc-100">
                      {row.name}
                    </td>
                    <td className={`px-3 py-2.5 text-xs ${MUTED}`}>
                      {row.who}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <PillBadge
                        tone={
                          ledgerFilter === 'core_new'
                            ? 'teal'
                            : ledgerFilter === 'flagship'
                              ? 'violet'
                              : ledgerFilter === 'rim'
                                ? 'sky'
                                : 'rose'
                        }
                      >
                        {row.early}
                      </PillBadge>
                    </td>
                    <td
                      className={`px-3 py-2.5 text-xs leading-relaxed ${BODY}`}
                    >
                      {row.out}
                    </td>
                    <td className="px-3 py-2.5">
                      <SourcePills links={row.links} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* ==================== SECTION 3: IDEAS, BOOKS & SUBSTACKS ==================== */}
      <section id="flows" className="flex scroll-mt-20 flex-col gap-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
            Cultural &amp; Intellectual Exports · 181+ Books, Substacks &amp;
            Practices + 97 Concepts Audited
          </p>
          <h2
            className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl"
            style={SERIF}
          >
            What Travels Outward From Core TPOT: Books, Substacks, Practices
            &amp; Concepts
          </h2>
          <p className={`mt-2 max-w-3xl text-sm leading-relaxed ${BODY}`}>
            Tracking how specific books, thinkers, Substacks, practices, and
            mental models move across communities shows something sharper and
            far more believable than &ldquo;TPOT invents everything&rdquo;:{' '}
            <strong>
              Core TPOT and Rationalist/Progress Twitter are complementary
              layers
            </strong>
            . Core TPOT repeatedly incubates books, somatic/meditative
            practices, indie writers, and psychological frames years before they
            spread to Rationalism, Silicon Valley, and mainstream media — while
            Rationalism feeds markets, AI safety engineering, and forecasting
            back into TPOT.
          </p>
        </div>

        {/* Figure 2: Idea Transfer Bars */}
        <div className={`${CARD} flex flex-col gap-4 p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
                Figure 2 · Verified Outward Transfers From Core TPOT (Replacing
                &ldquo;agentic&rdquo;, Which Failed Audit)
              </div>
              <h3
                className="mt-0.5 text-lg font-semibold text-zinc-900 dark:text-zinc-100"
                style={SERIF}
              >
                How Much More Concentrated in Core TPOT Early On (vs. Broader
                Twitter Baseline)
              </h3>
            </div>
            <div className="inline-flex flex-wrap overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50 dark:border-[#2e2e34] dark:bg-zinc-900">
              {(
                [
                  ['all', 'Top Highlights (12)'],
                  ['book', 'Books & Thinkers'],
                  ['substack', 'Substacks & Writers'],
                  ['protocol', 'Practices & Tools'],
                  ['concept', 'Concepts & Frames'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStreamFilter(key)}
                  aria-pressed={streamFilter === key}
                  className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                    streamFilter === key
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            {filteredTransferBars.map((item) => {
              const pct = Math.max(
                14,
                (Math.log10(Math.max(2, item.mult)) / Math.log10(220)) * 100,
              )
              return (
                <div
                  key={item.label}
                  className="grid grid-cols-1 items-center gap-1.5 sm:grid-cols-[225px_1fr_255px] sm:gap-3"
                >
                  <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {item.label}
                  </div>
                  <div className="h-3.5 overflow-hidden rounded bg-zinc-100 dark:bg-zinc-800">
                    <div
                      className={`h-full rounded transition-all ${item.colorClass}`}
                      style={{ width: `${pct.toFixed(1)}%` }}
                    />
                  </div>
                  <div className={`text-xs ${MUTED}`}>{item.tag}</div>
                </div>
              )
            })}
          </div>

          <p className={`text-xs leading-relaxed ${MUTED}`}>
            Bars show early Core TPOT concentration relative to broader Twitter
            (log-scaled visually so both 10× and 180× exports stay readable),
            alongside verified downstream spread.{' '}
            <strong>Note on &ldquo;agentic&rdquo;:</strong> we removed it from
            this chart after stress-testing showed it came from psychology
            (Bandura) + MIRI/Rationalist AI-safety debates (2016–23) and Andrew
            Ng / OpenAI in 2024 rather than Core TPOT — see the{' '}
            <em>Myths Busted / Dropped</em> tab below.
          </p>
        </div>

        {/* Bidirectional Flow Tables */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div
            className={`${CARD} flex flex-col gap-3 border-t-[3px] border-t-teal-600 p-5`}
          >
            <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
              Flow 1 · Core TPOT → Rationalist &amp; Progress
            </div>
            <h3
              className="text-lg font-semibold text-zinc-900 dark:text-zinc-100"
              style={SERIF}
            >
              Where TPOT Sits Upstream of Rationalism
            </h3>
            <p className={`text-xs leading-relaxed ${MUTED}`}>
              Experiential and somatic practices, relational psychology,
              aesthetics, and agency frames adopted months to years earlier in
              Core TPOT:
            </p>
            <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-[#26262a]">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-zinc-50 font-mono text-[10.5px] uppercase tracking-wider text-zinc-500 dark:bg-zinc-900/70 dark:text-[#8e8e9c]">
                  <tr>
                    <th className="border-b border-zinc-200 px-3 py-2 dark:border-[#26262a]">
                      Concept / Export
                    </th>
                    <th className="border-b border-zinc-200 px-3 py-2 text-right dark:border-[#26262a]">
                      Head Start
                    </th>
                    <th className="border-b border-zinc-200 px-3 py-2 text-right dark:border-[#26262a]">
                      Downstream Jump
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-[#26262a]">
                  {[
                    ['hyperstition', '~2 yrs earlier', '36× in Rat/Prog'],
                    [
                      'load-bearing (epistemic idiom)',
                      '16 mo earlier',
                      '6.8× in Rat/Prog',
                    ],
                    [
                      'you can just do things',
                      '4 mo earlier',
                      '221× in Rat/Prog',
                    ],
                    ['selfhood', '12 mo earlier', '3.1× in Rat/Prog'],
                    ['interiority', '2026 surge', '4.5× in Rat/Prog'],
                    [
                      'fascia (somatic body work)',
                      '12 mo earlier',
                      '5.2× in Rat/Prog',
                    ],
                    ['jhana / jhanas', '10 mo earlier', '2024 peak in Rat'],
                    [
                      'anxious / avoidant attachment',
                      '8 mo earlier',
                      '3.7× broader jump',
                    ],
                    [
                      'e/acc (99 Core TPOT authors in ’22)',
                      '4 mo earlier',
                      '3.8× in Rat/Prog',
                    ],
                    [
                      'poast / circadian',
                      '11–12 mo earlier',
                      '2.4× / 2.1× jump',
                    ],
                  ].map(([name, lead, jump]) => (
                    <tr key={name}>
                      <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-100">
                        {name}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-zinc-600 dark:text-zinc-300">
                        {lead}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-semibold text-teal-700 dark:text-teal-300">
                        {jump}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div
            className={`${CARD} flex flex-col gap-3 border-t-[3px] border-t-sky-600 p-5`}
          >
            <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
              Flow 2 · Rationalist &amp; Progress → Core TPOT
            </div>
            <h3
              className="text-lg font-semibold text-zinc-900 dark:text-zinc-100"
              style={SERIF}
            >
              Where Rationalism Sits Upstream of TPOT
            </h3>
            <p className={`text-xs leading-relaxed ${MUTED}`}>
              Showing both directions proves we aren&apos;t cherry-picking:
              Rationalism clearly leads on forecasting, AI safety engineering,
              and classical analytical tools:
            </p>
            <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-[#26262a]">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-zinc-50 font-mono text-[10.5px] uppercase tracking-wider text-zinc-500 dark:bg-zinc-900/70 dark:text-[#8e8e9c]">
                  <tr>
                    <th className="border-b border-zinc-200 px-3 py-2 dark:border-[#26262a]">
                      Concept / Export
                    </th>
                    <th className="border-b border-zinc-200 px-3 py-2 text-right dark:border-[#26262a]">
                      Rat/Prog Head Start
                    </th>
                    <th className="border-b border-zinc-200 px-3 py-2 text-right dark:border-[#26262a]">
                      TPOT Catch-Up
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-[#26262a]">
                  {[
                    ['prediction markets', '17 mo earlier', 'Adopted later'],
                    ['polymarket', '5 mo earlier', '45× in TPOT'],
                    ['mech interp', '7 mo earlier', '7.0× in TPOT'],
                    ['sycophancy (AI)', '4 mo earlier', '50× in TPOT'],
                    ['evals (AI)', '2 mo earlier', '12× in TPOT'],
                    [
                      'Anthropic / Claude / Dario',
                      'Rat/Prog first',
                      '22×–113× in TPOT',
                    ],
                    [
                      'high trust / low trust',
                      '11–13 mo earlier',
                      'Adopted later',
                    ],
                    [
                      'lumenator / manifund',
                      '3–10 mo earlier',
                      'Adopted later',
                    ],
                    ['steelman / Goodhart', '2–3 mo earlier', 'Adopted later'],
                    ['Waymo / fertility (TFR)', '6 mo earlier', '32× in TPOT'],
                  ].map(([name, lead, jump]) => (
                    <tr key={name}>
                      <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-100">
                        {name}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-zinc-600 dark:text-zinc-300">
                        {lead}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-semibold text-sky-700 dark:text-sky-300">
                        {jump}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Sourced Exports Catalog */}
        <div className={`${CARD} flex flex-col gap-4 p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
                Fully Sourced Export Catalog · Click Any Link to Verify the
                Primary Tweet
              </div>
              <h3
                className="mt-0.5 text-lg font-semibold text-zinc-900 dark:text-zinc-100"
                style={SERIF}
              >
                Books, Substacks, Practices, Concepts — Plus Overclaims We
                Caught &amp; Dropped
              </h3>
            </div>
            <div className="inline-flex flex-wrap overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50 dark:border-[#2e2e34] dark:bg-zinc-900">
              {(
                [
                  ['book', 'Books & Thinkers (8)'],
                  ['substack', 'Substacks & Blogs (6)'],
                  ['protocol', 'Practices & Tools (8)'],
                  ['concept', 'Concepts & Frames (10)'],
                  ['busted', 'Myths Busted / Dropped (9)'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setExportFilter(key)}
                  aria-pressed={exportFilter === key}
                  className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                    exportFilter === key
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-[#26262a]">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-zinc-50 font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:bg-zinc-900/70 dark:text-[#8e8e9c]">
                <tr>
                  <th className="border-b border-zinc-200 px-3 py-2 dark:border-[#26262a]">
                    Artifact / Idea
                  </th>
                  <th className="border-b border-zinc-200 px-3 py-2 text-right dark:border-[#26262a]">
                    Early TPOT vs. Baseline
                  </th>
                  <th className="border-b border-zinc-200 px-3 py-2 text-right dark:border-[#26262a]">
                    TPOT vs. Rat/Prog
                  </th>
                  <th className="border-b border-zinc-200 px-3 py-2 dark:border-[#26262a]">
                    How It Spread &amp; Downstream Proof
                  </th>
                  <th className="border-b border-zinc-200 px-3 py-2 dark:border-[#26262a]">
                    Clickable Receipts
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-[#26262a]">
                {filteredExports.map((row) => (
                  <tr key={row.name}>
                    <td className="px-3 py-2.5 font-semibold text-zinc-900 dark:text-zinc-100">
                      {row.name}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <PillBadge
                        tone={exportFilter === 'busted' ? 'rose' : 'teal'}
                      >
                        {row.earlyVsBase}
                      </PillBadge>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs text-zinc-600 dark:text-zinc-300">
                      {row.tpotVsRat}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-xs leading-relaxed ${BODY}`}
                    >
                      {row.desc}
                    </td>
                    <td className="px-3 py-2.5">
                      <SourcePills
                        links={row.links}
                        emptyLabel="Disconfirmed / audit catch"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* ==================== SECTION 4: OUTWARD RECEIPTS ==================== */}
      <section id="receipts" className="flex scroll-mt-20 flex-col gap-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
            Verbatim Primary Sources · Outsiders Crediting TPOT + Hosts
            Explaining Why They Burn Out
          </p>
          <h2
            className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl"
            style={SERIF}
          >
            Outward Credit Receipts &amp; The Host Bottleneck
          </h2>
          <p className={`mt-2 max-w-3xl text-sm leading-relaxed ${BODY}`}>
            To avoid &ldquo;insiders complimenting insiders,&rdquo; the first
            five cards below are public receipts from{' '}
            <strong>outsiders and founders</strong> (frontier AI labs, NYU
            philosophy, Every, EleutherAI, Eleos AI, exited YC founders, Stripe,
            Roam). The sixth card documents the exact funding failure hosts face
            today.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
            <div className="flex items-center justify-between gap-2">
              <PillBadge tone="sky">Design &amp; Tech · 62k flw</PillBadge>
              <span className="font-mono text-xs text-zinc-400">2020</span>
            </div>
            <h4 className="font-semibold text-zinc-900 dark:text-zinc-100">
              Andy Matuschak (HCI / Ex-Apple)
            </h4>
            <blockquote
              className={`m-0 border-l-2 border-zinc-200 pl-3 text-xs leading-relaxed dark:border-zinc-700 ${BODY}`}
            >
              &ldquo;Unsettling: basically *all* my significant life
              improvements from the past few years are attributable to Twitter.
              It&apos;s responsible (directly/indirectly) for all my important
              new relationships... all my current projects, my income...&rdquo;
            </blockquote>
            <SourcePills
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
              <span className="font-mono text-xs text-zinc-400">Jun 2025</span>
            </div>
            <h4 className="font-semibold text-zinc-900 dark:text-zinc-100">
              Dan Shipper (CEO, Every)
            </h4>
            <blockquote
              className={`m-0 border-l-2 border-zinc-200 pl-3 text-xs leading-relaxed dark:border-zinc-700 ${BODY}`}
            >
              &ldquo;I just came back from a seven day @jhanatech meditation
              retreat and I hit Jhanas 2, 3, and 4. Right afterward I wrote in
              my journal: &lsquo;The New York Times did a profile on me and
              @every a couple weeks ago, and this felt better.&rsquo;&rdquo;
            </blockquote>
            <SourcePills
              links={[
                {
                  label: 'Tweet (267♥)',
                  href: 'https://x.com/danshipper/status/1933990021767352462',
                },
                {
                  label: 'Nora Belrose (EleutherAI)',
                  href: 'https://x.com/norabelrose/status/1802378489129259273',
                },
                {
                  label: 'Robert Long (Eleos AI)',
                  href: 'https://x.com/rgblong/status/1585769612540518401',
                },
              ]}
            />
          </div>

          <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
            <div className="flex items-center justify-between gap-2">
              <PillBadge tone="violet">AI Labs &amp; NYU</PillBadge>
              <span className="font-mono text-xs text-zinc-400">2024–26</span>
            </div>
            <h4 className="font-semibold text-zinc-900 dark:text-zinc-100">
              Anthropic, Microsoft Research &amp; David Chalmers
            </h4>
            <blockquote
              className={`m-0 border-l-2 border-zinc-200 pl-3 text-xs leading-relaxed dark:border-zinc-700 ${BODY}`}
            >
              <strong>Dimitris Papailiopoulos (MSR):</strong> &ldquo;related to
              the view of them as simulators in superposition [citing
              @repligate]&rdquo; · <strong>David Chalmers (NYU):</strong> added
              8 pages on &ldquo;the simulators framework, the persona selection
              hypothesis.&rdquo;
            </blockquote>
            <SourcePills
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
              <span className="font-mono text-xs text-zinc-400">2020–26</span>
            </div>
            <h4 className="font-semibold text-zinc-900 dark:text-zinc-100">
              Roam ($200M), Fractal Tech &amp; Global Campuses
            </h4>
            <blockquote
              className={`m-0 border-l-2 border-zinc-200 pl-3 text-xs leading-relaxed dark:border-zinc-700 ${BODY}`}
            >
              <strong>Conor White-Sullivan (Roam):</strong> &ldquo;@visakanv...
              is the guy who taught me how to twitter.&rdquo; ·{' '}
              <strong>Tyler Alterman:</strong> &ldquo;15 [neighborhood campuses]
              are launching all over the world&rdquo; + SF&apos;s{' '}
              <code>cool4school</code> + Fractal Tech acquired AI startup.
            </blockquote>
            <SourcePills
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
                {
                  label: 'cool4school SF',
                  href: 'https://x.com/kasratweets/status/2017460879894450429',
                },
              ]}
            />
          </div>

          <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
            <div className="flex items-center justify-between gap-2">
              <PillBadge tone="sky">Outsider Builders</PillBadge>
              <span className="font-mono text-xs text-zinc-400">2023–26</span>
            </div>
            <h4 className="font-semibold text-zinc-900 dark:text-zinc-100">
              Founders &amp; Outsiders Crediting TPOT Nodes
            </h4>
            <blockquote
              className={`m-0 border-l-2 border-zinc-200 pl-3 text-xs leading-relaxed dark:border-zinc-700 ${BODY}`}
            >
              <strong>@GarshytHoel (outsider):</strong> adult happiness 4/10
              turned around by one <code>@nickcammarata</code> thread ·{' '}
              <strong>@yacineMTB (381k):</strong> entered TPOT → Dingboard →
              X/xAI → hardware startup · <strong>@danielgolliher:</strong>{' '}
              credited Visa on Max NY post #100.
            </blockquote>
            <SourcePills
              links={[
                {
                  label: '@GarshytHoel',
                  href: 'https://x.com/GarshytHoel/status/1677083348873936896',
                },
                {
                  label: '@yacineMTB (1.6k♥)',
                  href: 'https://x.com/yacineMTB/status/2024127881199124839',
                },
                {
                  label: 'Max NY→Visa',
                  href: 'https://x.com/danielgolliher/status/1765809013072023970',
                },
                {
                  label: 'YC Founder',
                  href: 'https://x.com/jefftangx/status/1949648911699685520',
                },
              ]}
            />
          </div>

          <div
            className={`${CARD} flex flex-col gap-2.5 border-rose-500/60 p-4 dark:border-rose-500/50`}
          >
            <div className="flex items-center justify-between gap-2">
              <PillBadge tone="rose">The Host Bottleneck</PillBadge>
              <span className="font-mono text-xs text-zinc-400">2025–26</span>
            </div>
            <h4 className="font-semibold text-zinc-900 dark:text-zinc-100">
              Why Hosts Burn Out: Casa Tilo &amp; JessCamp
            </h4>
            <blockquote
              className={`m-0 border-l-2 border-rose-300 pl-3 text-xs leading-relaxed dark:border-rose-700 ${BODY}`}
            >
              <strong>@RichDecibels (Casa Tilo):</strong> 3 spontaneous $5,000
              guest gifts yet <strong>€60,000 in the red</strong> —{' '}
              <em>
                &ldquo;these are all private stories that I can&apos;t easily
                turn into marketing material.&rdquo;
              </em>{' '}
              · <strong>@frideswyth:</strong> announced the last JessCamp over
              venue costs.
            </blockquote>
            <SourcePills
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

      {/* ==================== SECTION 5: FUNDING THE SOIL ==================== */}
      <section id="economics" className="flex scroll-mt-20 flex-col gap-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
            How to Fund a Scene · Hosts &amp; Venues as Informal Project
            Incubators
          </p>
          <h2
            className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl"
            style={SERIF}
          >
            Funding the Soil Without Poisoning the Rainforest
          </h2>
          <p className={`mt-2 max-w-3xl text-sm leading-relaxed ${BODY}`}>
            Asking a GiveWell-minded donor to &ldquo;fund woo sifting&rdquo;
            directly is a hard sell — and paying people upfront to write
            proposals for weird early ideas would ruin the scene anyway.
            Instead, both Nathan&apos;s question (
            <em>
              &ldquo;Why not just pay Visa, Nick C, xiq, and Vibecamp
              directly?&rdquo;
            </em>
            ) and the scene&apos;s own fear (
            <em>
              &ldquo;Donor money attracts opportunists and forces
              grant-speak&rdquo;
            </em>
            ) point to the exact same answer:{' '}
            <strong>
              fund hosts, venues, and recurring gatherings as low-cost project
              and talent incubators
            </strong>
            , plus no-application retroactive awards.
          </p>
        </div>

        <div className={`${CARD} flex flex-col gap-5 p-5`}>
          {/* 3-Stage Pipeline */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="flex flex-col gap-2 rounded-xl border border-zinc-200 bg-zinc-50/80 p-4 dark:border-[#26262a] dark:bg-zinc-900/60">
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                Stage 0 · Early Tinkering &amp; Exploration
              </div>
              <h4 className="font-semibold text-zinc-900 dark:text-zinc-100">
                Weird Ideas &amp; Unpaid Side Quests
              </h4>
              <p className={`text-xs leading-relaxed ${MUTED}`}>
                High-variance, half-baked conversations and experiments
                (meditation, somatic practices, weird research). Impossible to
                evaluate in advance.
              </p>
              <div className="mt-auto pt-1">
                <PillBadge tone="rose">
                  Do NOT fund with grant applications
                </PillBadge>
              </div>
            </div>

            <div className="flex flex-col gap-2 rounded-xl border border-teal-500/70 bg-teal-50/40 p-4 dark:border-teal-400/50 dark:bg-teal-950/20">
              <div className="font-mono text-[11px] uppercase tracking-wider text-teal-700 dark:text-teal-300">
                Stage 1 · Hosts, Venues &amp; Gatherings ★
              </div>
              <h4 className="font-semibold text-zinc-900 dark:text-zinc-100">
                The Informal Incubator Layer
              </h4>
              <p className={`text-xs leading-relaxed ${BODY}`}>
                Where collaborators meet, co-founders pair up, and early ideas
                get stress-tested into real projects. Hosts absorb the rent and
                capture almost none of the upside (Casa Tilo €60k in red;
                JessCamp shut down).
              </p>
              <div className="mt-auto pt-1">
                <PillBadge tone="teal">
                  Highest Philanthropic Leverage
                </PillBadge>
              </div>
            </div>

            <div className="flex flex-col gap-2 rounded-xl border border-zinc-200 bg-zinc-50/80 p-4 dark:border-[#26262a] dark:bg-zinc-900/60">
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                Stage 2 · Mature Spinouts
              </div>
              <h4 className="font-semibold text-zinc-900 dark:text-zinc-100">
                Softmax, Jhourney, Fractal, Anima, Chroma, NSM
              </h4>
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
            <div className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-[#26262a] dark:bg-zinc-900/50">
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                Why Not Just Pay Today&apos;s Stars Directly?
              </div>
              <h4 className="font-semibold text-zinc-900 dark:text-zinc-100">
                Three Plain-English Reasons to Fund Hosts &amp; Venues
              </h4>
              <ul
                className={`m-0 list-disc space-y-2 pl-4 text-xs leading-relaxed ${BODY}`}
              >
                <li>
                  <strong>
                    Paying stars scales known winners; funding hosts increases
                    how many new winners get born.
                  </strong>{' '}
                  Once Softmax, Chroma, or Jhourney exist, VCs and customers
                  fund them. Almost nobody funds the venue rent where the next
                  five founders meet.
                </li>
                <li>
                  <strong>Neutral infrastructure avoids grant-speak.</strong>{' '}
                  Paying a venue&apos;s lease or giving an established host
                  micro-grant discretion supports both concrete project
                  incubation <em>and</em> weirder exploratory conversations
                  without forcing anyone to pitch a foundation.
                </li>
                <li>
                  <strong>Keep funding small and plural.</strong> Too much
                  top-down money floods a scene with status-seekers (the lesson
                  of X Creator payouts and bloated grant committees). Keep total
                  spend modest (~$1M/18 mo) across multiple independent
                  stewards.
                </li>
              </ul>

              <details className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs dark:border-[#26262a] dark:bg-[#1b1b1e]">
                <summary className="cursor-pointer font-semibold text-zinc-800 dark:text-zinc-200">
                  Show formal economic notation (optional)
                </summary>
                <div className="mt-2 overflow-x-auto rounded bg-zinc-50 p-2.5 font-mono text-[11.5px] leading-relaxed text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                  <div>
                    <strong>
                      Direct funding of existing winners (Stage 2):
                    </strong>{' '}
                    ∂E[W]/∂B₂ = V&apos;(b₂) (scales fixed projects; leaves
                    arrival rate λ unchanged)
                  </div>
                  <div className="mt-2">
                    <strong>Host &amp; venue infrastructure (Stage 1):</strong>{' '}
                    ∂E[W]/∂B₁ = T · (∂λ/∂I₁) · E[V(b_ext)] + ∂U/∂B₁
                  </div>
                  <div>
                    λ(I₁, M) = p_filter(ρ(M)) · (1 − τ(M)) · κ · max(0, N(I₁)^γ
                    − N_c^γ) (1 &lt; γ ≤ 2)
                  </div>
                  <div className={`mt-1 ${MUTED}`}>
                    τ(M) = legibility/bureaucracy tax · ρ(M) = share of genuine
                    builders vs. grant-chasers
                  </div>
                </div>
              </details>
            </div>

            <div className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-[#26262a] dark:bg-zinc-900/50">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
                  Proposed Neutral Pilot (18 Months)
                </div>
                <div className="inline-flex overflow-hidden rounded-lg border border-zinc-200 bg-white dark:border-[#2e2e34] dark:bg-zinc-900">
                  {[
                    [0.5, '$500k'],
                    [1, '$1.0M'],
                    [2, '$2.0M'],
                  ].map(([val, label]) => (
                    <button
                      key={String(val)}
                      type="button"
                      onClick={() => setPilotScale(Number(val))}
                      aria-pressed={pilotScale === val}
                      className={`px-2.5 py-1 text-xs font-medium ${
                        pilotScale === val
                          ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                          : 'text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex h-5 gap-0.5 overflow-hidden rounded-md">
                {PILOT_BUCKETS.map((b) => (
                  <div
                    key={b.name}
                    className={`flex items-center justify-center font-mono text-[10.5px] font-semibold text-white ${b.barClass}`}
                    style={{ width: `${b.pct}%` }}
                  >
                    {b.pct}%
                  </div>
                ))}
              </div>

              <div className="divide-y divide-zinc-200 text-xs dark:divide-[#26262a]">
                {PILOT_BUCKETS.map((b) => (
                  <div
                    key={b.name}
                    className="flex items-center justify-between gap-3 py-1.5"
                  >
                    <span className={`flex items-center gap-2 ${BODY}`}>
                      <span className={`h-2 w-2 rounded-full ${b.dotClass}`} />
                      {b.name}
                    </span>
                    <strong className="whitespace-nowrap font-mono text-zinc-900 dark:text-zinc-100">
                      ${Math.round((1000 * pilotScale * b.pct) / 100)}k
                    </strong>
                  </div>
                ))}
              </div>

              <p className={`text-xs leading-relaxed ${MUTED}`}>
                <strong>Month-18 Guardrails:</strong> require 1:1 insider
                co-funding on renewals, and run an anonymous &ldquo;cultural
                distortion&rdquo; poll of ~50 regulars (including skeptics) with
                an automatic pause on any bucket that starts attracting
                grant-speak.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== SECTION 6: GIVEWELL & FERMI MATH ==================== */}
      <section id="fermi" className="flex scroll-mt-20 flex-col gap-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
            Comparing Against GiveWell &amp; Field Building · Best-Guess
            Conclusions + Interactive Model
          </p>
          <h2
            className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl"
            style={SERIF}
          >
            How Does Funding TPOT Stack Up Against GiveWell?
          </h2>
          <p className={`mt-2 max-w-3xl text-sm leading-relaxed ${BODY}`}>
            Rather than hiding behind sliders, here are our{' '}
            <strong>
              explicit best-guess parameters and plain-English conclusions
            </strong>{' '}
            across all four ways an EA or rationalist donor evaluates this —
            followed by the live calculator so you can stress-test any
            assumption yourself.
          </p>
        </div>

        {/* Written Conclusions */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div
            className={`${CARD} flex flex-col gap-2.5 border-t-[3px] border-t-amber-600 p-5`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <PillBadge tone="amber">Model A · Direct Well-Being</PillBadge>
              <span className="font-mono text-[11px] text-zinc-500">
                Verdict: Don&apos;t pitch venues here
              </span>
            </div>
            <h3
              className="text-base font-semibold text-zinc-900 dark:text-zinc-100"
              style={SERIF}
            >
              1. Direct Happiness vs. GiveWell: Loses on Western Venues Alone
            </h3>
            <p className={`text-xs leading-relaxed ${BODY}`}>
              Measured in <strong>WELLBYs</strong> (1 WELLBY = a 1-point lift on
              a 0–10 life-satisfaction scale for 1 year), GiveDirectly cash
              transfers cost <strong>$132/WELLBY</strong> and StrongMinds
              therapy in Africa costs <strong>$14–$25/WELLBY</strong>.
            </p>
            <p className={`text-xs leading-relaxed ${MUTED}`}>
              <strong>Our baseline ($1M/yr):</strong> Putting $500k into Western
              venues reaching 3,000 people/yr (40% credit, +1.6
              life-satisfaction point-years each) costs{' '}
              <strong>~$260/WELLBY</strong> — high Western rents make it lose
              clearly to StrongMinds and GiveWell. Only when paired with
              globally scalable pain or crisis work ($250k to projects like
              ClusterFree or PsychCrisis reaching ~1,000 severe patients at +6
              point-years) does the blended fund drop to{' '}
              <strong>~$120/WELLBY</strong> — roughly tying GiveDirectly cash,
              still behind StrongMinds. <strong>Conclusion:</strong>{' '}
              <em>
                Be honest — don&apos;t try to beat GiveWell on Western hangout
                happiness.
              </em>
            </p>
          </div>

          <div
            className={`${CARD} flex flex-col gap-2.5 border-t-[3px] border-t-sky-600 p-5`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <PillBadge tone="sky">Model B1 · Talent Retention</PillBadge>
              <span className="font-mono text-[11px] text-zinc-500">
                Verdict: Promising, needs survey
              </span>
            </div>
            <h3
              className="text-base font-semibold text-zinc-900 dark:text-zinc-100"
              style={SERIF}
            >
              2. AI Safety &amp; Research Talent Recovery: Low Breakeven (~3.3
              People/Yr)
            </h3>
            <p className={`text-xs leading-relaxed ${BODY}`}>
              Established AI-safety talent pipelines like MATS and LTFF cost
              roughly{' '}
              <strong>$100,000 per added productive researcher-year</strong>.
            </p>
            <p className={`text-xs leading-relaxed ${MUTED}`}>
              <strong>Our baseline ($1M/yr):</strong> A $1M TPOT fund breaks
              even with MATS if it recovers from burnout or routes just{' '}
              <strong>3.3 technical researchers per year</strong> who each gain{' '}
              <strong>3 extra productive years</strong> (10 researcher-years
              total). At a plausible guess of{' '}
              <strong>5 researchers/yr × 3 years</strong> (15 researcher-years),
              cost falls to <strong>~$67k per researcher-year</strong> (1.5×
              MATS). <strong>Conclusion:</strong>{' '}
              <em>
                We have real anecdotes (e.g., burnout → TPOT → MATS), but no
                cohort retention number yet — run the 5-question survey below
                before claiming this.
              </em>
            </p>
          </div>

          <div
            className={`${CARD} flex flex-col gap-2.5 border-t-[3px] border-t-teal-600 p-5`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <PillBadge tone="teal">Model B2 · Hits-Based Incubator</PillBadge>
              <span className="font-mono text-[11px] text-zinc-500">
                Verdict: ~60× GiveWell (1–3% bet)
              </span>
            </div>
            <h3
              className="text-base font-semibold text-zinc-900 dark:text-zinc-100"
              style={SERIF}
            >
              3. Hits-Based Incubator Value: Easily Clears GiveWell Even With a
              75% Haircut
            </h3>
            <p className={`text-xs leading-relaxed ${BODY}`}>
              Even counting{' '}
              <strong>only the 8 billion people alive today</strong> at
              GiveWell&apos;s $5,000-per-life benchmark ($40 trillion total →{' '}
              <strong>$400 billion per 1% global risk reduction</strong>), small
              incubator odds dominate direct aid.
            </p>
            <p className={`text-xs leading-relaxed ${MUTED}`}>
              <strong>Our baseline ($1M/yr):</strong> Suppose stabilizing
              TPOT&apos;s host/venue layer has a{' '}
              <strong>2% annual chance</strong> of catalyzing one major lab,
              alignment framework, or civic institution (like Softmax, Anima, or
              a future equivalent) that reduces global catastrophic risk by{' '}
              <strong>0.03% (3 basis points)</strong> — and then we slash that
              estimate by a harsh <strong>75% skepticism discount</strong>.
              Expected value is still{' '}
              <strong>~$60M per $1M spent (~60× GiveWell)</strong>. Because the
              very best direct AI-safety grants can exceed ~100× GiveWell,{' '}
              <strong>conclusion:</strong>{' '}
              <em>
                TPOT infrastructure belongs as a 1–3% high-upside diversifier
                inside a field-building portfolio, not a replacement for direct
                safety labs.
              </em>
            </p>
          </div>

          <div
            className={`${CARD} flex flex-col gap-2.5 border-t-[3px] border-t-violet-600 p-5`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <PillBadge tone="violet">Model C · Historical Spend</PillBadge>
              <span className="font-mono text-[11px] text-zinc-500">
                Verdict: Strongest empirical anchor
              </span>
            </div>
            <h3
              className="text-base font-semibold text-zinc-900 dark:text-zinc-100"
              style={SERIF}
            >
              4. Historical Spend Comparison: Huge Output on ~$1.2M Total
            </h3>
            <p className={`text-xs leading-relaxed ${BODY}`}>
              Auditing IRS Form 990s and all five major grant registries reveals
              how tiny TPOT&apos;s philanthropic denominator actually is.
            </p>
            <p className={`text-xs leading-relaxed ${MUTED}`}>
              <strong>Verified totals (2020–26):</strong> Strict TPOT-native
              philanthropy totals <strong>$1.0M–$1.4M</strong> (and{' '}
              <strong>under $150k before 2025</strong>) — or $2.5M–$3.2M if you
              include QRI&apos;s $1.28M. Compare that to{' '}
              <strong>~$10M–$18M</strong> for early rationalism&apos;s first 7
              years, <strong>$34.7M+</strong> for EA community building, and{' '}
              <strong>$45.1M</strong> in Lightcone Commons Round 1 alone (where
              TPOT-spinout Anima Labs won $2.14M). <strong>Conclusion:</strong>{' '}
              <em>
                On cost per verified spinout, TPOT is one of the cheapest
                upstream talent pools in existence.
              </em>
            </p>
          </div>
        </div>

        {/* Interactive Simulator */}
        <div className={`${CARD} flex flex-col gap-5 p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
                Interactive Stress-Test · Adjust Any Assumption for a $1,000,000
                / yr Pilot
              </div>
              <h3
                className="mt-0.5 text-lg font-semibold text-zinc-900 dark:text-zinc-100"
                style={SERIF}
              >
                {fermiTab === 'A'
                  ? 'Model A: Direct Well-Being vs. GiveWell (Zero Long-Term / X-Risk Credit)'
                  : fermiTab === 'B1'
                    ? 'Model B1: Talent Retention Breakeven Calculator (Requires Survey Validation)'
                    : fermiTab === 'B2'
                      ? 'Model B2: Hits-Based Incubator Value (Living-Generation-Only Anchor)'
                      : 'Model C: Historical Spend Comparison (Verified IRS Form 990s & Grant Registries)'}
              </h3>
            </div>
            <div className="inline-flex flex-wrap overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50 dark:border-[#2e2e34] dark:bg-zinc-900">
              {(
                [
                  ['A', 'A · Direct Well-Being'],
                  ['B1', 'B1 · Talent Retention'],
                  ['B2', 'B2 · Hits-Based Incubator'],
                  ['C', 'C · Historical Spend'],
                ] as const
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFermiTab(tab)}
                  aria-pressed={fermiTab === tab}
                  className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                    fermiTab === tab
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {fermiTab === 'A' && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-xs ${MUTED}`}>Presets:</span>
                {(
                  [
                    ['cons', 'Conservative'],
                    ['base', 'Our Baseline'],
                    ['opt', 'Optimistic'],
                  ] as const
                ).map(([p, label]) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPresetA(p)}
                    className="rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="flex flex-col gap-3.5 text-xs">
                  <div className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                    Pillar 1 · Venues, Camps &amp; Local Hubs ($500k)
                  </div>
                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between font-medium">
                      <span>People served per year</span>
                      <span className="font-mono text-teal-600 dark:text-teal-400">
                        {a1n.toLocaleString()}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={500}
                      max={8000}
                      step={250}
                      value={a1n}
                      onChange={(e) => setA1n(Number(e.target.value))}
                      className="accent-teal-600"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between font-medium">
                      <span>Share of benefit caused by the funding (%)</span>
                      <span className="font-mono text-teal-600 dark:text-teal-400">
                        {a1cf}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={10}
                      max={80}
                      step={5}
                      value={a1cf}
                      onChange={(e) => setA1cf(Number(e.target.value))}
                      className="accent-teal-600"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between font-medium">
                      <span>Life-satisfaction gain per person (WELLBYs)</span>
                      <span className="font-mono text-teal-600 dark:text-teal-400">
                        {a1w.toFixed(1)}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0.2}
                      max={4.5}
                      step={0.1}
                      value={a1w}
                      onChange={(e) => setA1w(Number(e.target.value))}
                      className="accent-teal-600"
                    />
                  </label>

                  <div className="mt-1 font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                    Pillar 2 · Scalable Pain / Crisis / Meditation R&amp;D
                    ($250k)
                  </div>
                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between font-medium">
                      <span>
                        Severe pain/crisis patients reached (ClusterFree,
                        PsychCrisis)
                      </span>
                      <span className="font-mono text-teal-600 dark:text-teal-400">
                        {a2p.toLocaleString()}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={6000}
                      step={100}
                      value={a2p}
                      onChange={(e) => setA2p(Number(e.target.value))}
                      className="accent-teal-600"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between font-medium">
                      <span>Life-satisfaction gain per patient (WELLBYs)</span>
                      <span className="font-mono text-teal-600 dark:text-teal-400">
                        {a2pw.toFixed(1)}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={1}
                      max={15}
                      step={0.5}
                      value={a2pw}
                      onChange={(e) => setA2pw(Number(e.target.value))}
                      className="accent-teal-600"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between font-medium">
                      <span>Additional meditation / somatic WELLBYs</span>
                      <span className="font-mono text-teal-600 dark:text-teal-400">
                        {a2m.toLocaleString()}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={5000}
                      step={100}
                      value={a2m}
                      onChange={(e) => setA2m(Number(e.target.value))}
                      className="accent-teal-600"
                    />
                  </label>

                  <div className="mt-1 font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                    Pillar 3 · Career Scholarships ($250k)
                  </div>
                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between font-medium">
                      <span>
                        Net WELLBYs from 25 scholarships (Fractal Tech)
                      </span>
                      <span className="font-mono text-teal-600 dark:text-teal-400">
                        {a3w.toLocaleString()}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={10}
                      max={300}
                      step={2}
                      value={a3w}
                      onChange={(e) => setA3w(Number(e.target.value))}
                      className="accent-teal-600"
                    />
                  </label>
                </div>

                <div className="flex flex-col gap-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-[#26262a] dark:bg-zinc-900/50">
                      <div className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                        Blended Cost / WELLBY
                      </div>
                      <div
                        className={`mt-1 text-2xl font-bold ${
                          cpw <= 25
                            ? 'text-teal-600 dark:text-teal-400'
                            : cpw <= 132
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        $
                        {cpw >= 100
                          ? Math.round(cpw).toLocaleString()
                          : cpw.toFixed(2)}
                      </div>
                      <div className={`mt-0.5 text-xs ${MUTED}`}>
                        {Math.round(totalW).toLocaleString()} WELLBYs / yr
                      </div>
                    </div>
                    <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-[#26262a] dark:bg-zinc-900/50">
                      <div className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                        Rough Cost / QALY
                      </div>
                      <div className="mt-1 text-2xl font-bold text-zinc-900 dark:text-zinc-100">
                        ${Math.round(cpq).toLocaleString()}
                      </div>
                      <div className={`mt-0.5 text-xs ${MUTED}`}>
                        {vsGD.toFixed(2)}× GiveDirectly ($132/W)
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-[#26262a] dark:bg-zinc-900/50">
                    <div className="mb-3 font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                      WELLBYs per $1,000 Spent (Higher is Better)
                    </div>
                    <div className="flex flex-col gap-2.5">
                      {aBars.map((bar) => (
                        <div
                          key={bar.label}
                          className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[195px_1fr_75px] sm:gap-2.5"
                        >
                          <span className="text-xs text-zinc-700 dark:text-zinc-300">
                            {bar.label}
                          </span>
                          <div className="h-3 overflow-hidden rounded bg-zinc-200/80 dark:bg-zinc-800">
                            <div
                              className={`h-full rounded ${bar.color}`}
                              style={{
                                width: `${Math.min(100, (bar.val / maxABar) * 100).toFixed(1)}%`,
                              }}
                            />
                          </div>
                          <span className="text-right font-mono text-xs text-zinc-700 dark:text-zinc-300">
                            {bar.val.toFixed(1)} / $1k
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div
                    className={`rounded-r-xl border-l-[3px] p-3.5 text-xs leading-relaxed ${
                      cpw <= 25
                        ? 'border-l-teal-600 bg-teal-500/10 text-zinc-800 dark:text-zinc-200'
                        : cpw <= 132
                          ? 'border-l-amber-600 bg-amber-500/10 text-zinc-800 dark:text-zinc-200'
                          : 'border-l-rose-600 bg-rose-500/10 text-zinc-800 dark:text-zinc-200'
                    }`}
                  >
                    {cpw <= 25 ? (
                      <>
                        <strong>Beats StrongMinds &amp; ties GiveWell!</strong>{' '}
                        {shareA2.toFixed(0)}% of gains come from globally
                        scalable pain/crisis projects. Pure Western venues alone
                        sit at ${Math.round(500_000 / Math.max(1, wA1))}/WELLBY.
                      </>
                    ) : cpw <= 132 ? (
                      <>
                        <strong>
                          Ties GiveDirectly cash, loses to StrongMinds
                          ($25/WELLBY).
                        </strong>{' '}
                        {shareA2.toFixed(0)}% of gains come from scalable
                        pain/crisis work ($
                        {Math.round(250_000 / Math.max(1, wA2))}/WELLBY). Pure
                        Western venues alone cost $
                        {Math.round(500_000 / Math.max(1, wA1))}/WELLBY.
                      </>
                    ) : (
                      <>
                        <strong>
                          Loses to GiveDirectly &amp; GiveWell on direct
                          well-being.
                        </strong>{' '}
                        At ${Math.round(cpw)}/WELLBY, direct happiness alone
                        cannot justify this fund to a GiveWell donor.
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {fermiTab === 'B1' && (
            <div className="flex flex-col gap-4">
              <div className="rounded-r-xl border-l-[3px] border-l-amber-600 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
                <strong>Needs Survey Validation:</strong> We have compelling
                individual stories of burned-out researchers recovering in TPOT
                spaces, but no systematic retention rate yet. Use this tab as a{' '}
                <strong>breakeven check</strong> showing what a survey would
                need to measure to match MATS/LTFF (~$100k per added
                researcher-year).
              </div>
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="flex flex-col gap-4 text-xs">
                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between font-medium">
                      <span>Researchers recovered or routed per year</span>
                      <span className="font-mono text-teal-600 dark:text-teal-400">
                        {b1r.toFixed(1)}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0.5}
                      max={15}
                      step={0.5}
                      value={b1r}
                      onChange={(e) => setB1r(Number(e.target.value))}
                      className="accent-teal-600"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between font-medium">
                      <span>Extra productive years per researcher</span>
                      <span className="font-mono text-teal-600 dark:text-teal-400">
                        {b1t.toFixed(1)} yrs
                      </span>
                    </span>
                    <input
                      type="range"
                      min={1}
                      max={5}
                      step={0.5}
                      value={b1t}
                      onChange={(e) => setB1t(Number(e.target.value))}
                      className="accent-teal-600"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="flex justify-between font-medium">
                      <span>
                        Estimated value of 1 productive researcher-year
                      </span>
                      <span className="font-mono text-teal-600 dark:text-teal-400">
                        {b1val >= 1000
                          ? `$${(b1val / 1000).toFixed(1)}M`
                          : `$${b1val}k`}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={100}
                      max={2000}
                      step={50}
                      value={b1val}
                      onChange={(e) => setB1val(Number(e.target.value))}
                      className="accent-teal-600"
                    />
                  </label>
                </div>

                <div className="flex flex-col gap-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-[#26262a] dark:bg-zinc-900/50">
                      <div className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                        Cost per Researcher-Year
                      </div>
                      <div
                        className={`mt-1 text-2xl font-bold ${
                          costPerRY <= 100_000
                            ? 'text-teal-600 dark:text-teal-400'
                            : costPerRY <= 150_000
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        ${Math.round(costPerRY).toLocaleString()}
                      </div>
                      <div className={`mt-0.5 text-xs ${MUTED}`}>
                        {rys.toFixed(1)} researcher-yrs / yr
                      </div>
                    </div>
                    <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-[#26262a] dark:bg-zinc-900/50">
                      <div className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                        Expected Value / Multiple
                      </div>
                      <div className="mt-1 text-2xl font-bold text-teal-600 dark:text-teal-400">
                        ${(b1Ev / 1e6).toFixed(1)}M ({b1Roi.toFixed(1)}×)
                      </div>
                      <div className={`mt-0.5 text-xs ${MUTED}`}>
                        {vsMats.toFixed(2)}× MATS / LTFF ($100k/yr)
                      </div>
                    </div>
                  </div>
                  <div
                    className={`rounded-r-xl border-l-[3px] p-3.5 text-xs leading-relaxed ${
                      costPerRY <= 100_000
                        ? 'border-l-teal-600 bg-teal-500/10 text-zinc-800 dark:text-zinc-200'
                        : 'border-l-amber-600 bg-amber-500/10 text-zinc-800 dark:text-zinc-200'
                    }`}
                  >
                    <strong>
                      Survey Target to Match MATS: {b1Breakeven.toFixed(1)}{' '}
                      researchers / yr
                    </strong>{' '}
                    — If the survey verifies at least {b1Breakeven.toFixed(1)}{' '}
                    researchers/yr gaining {b1t.toFixed(1)} extra productive
                    years each, a $1M fund matches MATS/LTFF with zero x-risk
                    math.
                  </div>
                </div>
              </div>
            </div>
          )}

          {fermiTab === 'B2' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="flex flex-col gap-4 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="flex justify-between font-medium">
                    <span>
                      Value placed on 1% global catastrophic risk reduction
                    </span>
                    <span className="font-mono text-teal-600 dark:text-teal-400">
                      {b2Tier.label}
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={1}
                    value={b2TierIdx}
                    onChange={(e) => setB2TierIdx(Number(e.target.value))}
                    className="accent-teal-600"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="flex justify-between font-medium">
                    <span>
                      Annual chance of catalyzing 1 major lab, framework, or
                      institution
                    </span>
                    <span className="font-mono text-teal-600 dark:text-teal-400">
                      {b2p.toFixed(1)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.2}
                    max={10}
                    step={0.2}
                    value={b2p}
                    onChange={(e) => setB2p(Number(e.target.value))}
                    className="accent-teal-600"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="flex justify-between font-medium">
                    <span>
                      Risk reduction if that hit happens (% of total risk)
                    </span>
                    <span className="font-mono text-teal-600 dark:text-teal-400">
                      {(b2bp / 100).toFixed(3)}% ({b2bp.toFixed(1)} bp)
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.5}
                    max={15}
                    step={0.5}
                    value={b2bp}
                    onChange={(e) => setB2bp(Number(e.target.value))}
                    className="accent-teal-600"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="flex justify-between font-medium">
                    <span>Skepticism discount (% shaved off the top)</span>
                    <span className="font-mono text-teal-600 dark:text-teal-400">
                      {b2hc}% discount
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={95}
                    step={5}
                    value={b2hc}
                    onChange={(e) => setB2hc(Number(e.target.value))}
                    className="accent-teal-600"
                  />
                </label>
                <p className={`text-xs leading-relaxed ${MUTED}`}>
                  &ldquo;Living Generation Only&rdquo; prices only the 8B people
                  alive today at GiveWell&apos;s $5,000/life ($40T total → $400B
                  per 1% risk reduction) — zero sci-fi future-astronomy math
                  required.
                </p>
              </div>

              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-[#26262a] dark:bg-zinc-900/50">
                    <div className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                      GiveWell-Equivalent EV
                    </div>
                    <div
                      className={`mt-1 text-2xl font-bold ${
                        b2EvM >= 100
                          ? 'text-teal-600 dark:text-teal-400'
                          : b2EvM >= 1
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {b2EvM >= 1000
                        ? `$${(b2EvM / 1000).toFixed(2)}B`
                        : `$${b2EvM.toFixed(1)}M`}
                    </div>
                    <div className={`mt-0.5 text-xs ${MUTED}`}>
                      {b2EvM >= 10
                        ? Math.round(b2EvM).toLocaleString()
                        : b2EvM.toFixed(1)}
                      × GiveWell
                    </div>
                  </div>
                  <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 dark:border-[#26262a] dark:bg-zinc-900/50">
                    <div className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                      Equivalent Lives Saved
                    </div>
                    <div className="mt-1 text-2xl font-bold text-zinc-900 dark:text-zinc-100">
                      {Math.round(b2Lives).toLocaleString()}
                    </div>
                    <div className={`mt-0.5 text-xs ${MUTED}`}>
                      {(netBp / 100).toFixed(5)}% net risk cut
                    </div>
                  </div>
                </div>
                <div
                  className={`rounded-r-xl border-l-[3px] p-3.5 text-xs leading-relaxed ${
                    b2EvM >= 100
                      ? 'border-l-teal-600 bg-teal-500/10 text-zinc-800 dark:text-zinc-200'
                      : b2EvM >= 1
                        ? 'border-l-amber-600 bg-amber-500/10 text-zinc-800 dark:text-zinc-200'
                        : 'border-l-rose-600 bg-rose-500/10 text-zinc-800 dark:text-zinc-200'
                  }`}
                >
                  {b2EvM >= 100 ? (
                    <strong>
                      Clears both GiveWell (1×) AND top direct AI-safety bets
                      (100× GiveWell)!
                    </strong>
                  ) : b2EvM >= 1 ? (
                    <>
                      <strong>
                        Easily clears GiveWell ({b2EvM.toFixed(1)}×), below the
                        100× top direct AI-safety bar.
                      </strong>{' '}
                      Justifies TPOT infrastructure as a 1–3% high-upside
                      diversifying bet in a field-building portfolio.
                    </>
                  ) : (
                    <strong>Below GiveWell ({b2EvM.toFixed(2)}×).</strong>
                  )}
                </div>
              </div>
            </div>
          )}

          {fermiTab === 'C' && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-3">
                {[
                  {
                    name: 'TPOT Strict Native (2020–26)',
                    sub: 'Under $150k before 2025',
                    width: '2.7%',
                    color: 'bg-teal-600',
                    amount: '$1.0M–$1.4M',
                  },
                  {
                    name: 'TPOT + QRI Form 990s',
                    sub: 'Incl. $1.28M QRI (2020–24)',
                    width: '6.2%',
                    color: 'bg-teal-500/75',
                    amount: '$2.5M–$3.2M',
                  },
                  {
                    name: 'MATS (1 Single Year)',
                    sub: '100+ scholars × $35k',
                    width: '7.8%',
                    color: 'bg-sky-600',
                    amount: '~$3.5M / yr',
                  },
                  {
                    name: 'Early Rationalism (Yr 1–7)',
                    sub: 'MIRI + CFAR + LW (2009–16)',
                    width: '31%',
                    color: 'bg-amber-600',
                    amount: '~$10M–$18M',
                  },
                  {
                    name: 'EA Community Building',
                    sub: 'Open Phil through mid-2022',
                    width: '77%',
                    color: 'bg-violet-600',
                    amount: '$34.7M+',
                  },
                  {
                    name: 'Lightcone Commons Round 1',
                    sub: '147 grants (Nov ’26); Anima got $2.14M',
                    width: '100%',
                    color: 'bg-rose-600',
                    amount: '$45.1M',
                  },
                ].map((row) => (
                  <div
                    key={row.name}
                    className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[225px_1fr_105px] sm:gap-3"
                  >
                    <div>
                      <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {row.name}
                      </div>
                      <div className={`text-[11px] ${MUTED}`}>{row.sub}</div>
                    </div>
                    <div className="h-4 overflow-hidden rounded bg-zinc-100 dark:bg-zinc-800">
                      <div
                        className={`h-full rounded ${row.color}`}
                        style={{ width: row.width }}
                      />
                    </div>
                    <div className="whitespace-nowrap text-right font-mono text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      {row.amount}
                    </div>
                  </div>
                ))}
              </div>
              <div className="rounded-r-xl border-l-[3px] border-l-teal-600 bg-teal-500/10 p-3.5 text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
                <strong>Verified Spend Punchline:</strong> TPOT produced 30+
                verified Core TPOT organizations, companies, books, datasets,
                and hubs (plus the Anima Labs &amp; QRI rim) on{' '}
                <strong>~$1.0M–$1.4M in strict philanthropy</strong> — 5×–28×
                less than early rationalism and ~30×–45× less than a single
                Lightcone Commons round.
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ==================== SECTION 7: RISKS, COUNTER-EXAMPLES & SURVEY ==================== */}
      <section id="critiques" className="flex scroll-mt-20 flex-col gap-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
            Steelmanning the Skeptic · Insider-Verified Failure Modes &amp;
            Empirical Next Step
          </p>
          <h2
            className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 sm:text-3xl"
            style={SERIF}
          >
            Honest Counter-Examples &amp; The 5-Question Member Survey
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
            <PillBadge tone="rose">Cults &amp; Fringe Drift</PillBadge>
            <blockquote
              className={`m-0 border-l-2 border-zinc-200 pl-3 text-xs leading-relaxed dark:border-zinc-700 ${BODY}`}
            >
              <strong>@deepfates (63k flw):</strong> &ldquo;there are a lot of
              cults around TPOT.&rdquo; · <strong>@1thousandfaces_:</strong>{' '}
              Leverage Research themes still echo across TPOT, rationalism, and
              EA.
            </blockquote>
            <SourcePills
              links={[
                {
                  label: '@deepfates (400♥)',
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
            <blockquote
              className={`m-0 border-l-2 border-zinc-200 pl-3 text-xs leading-relaxed dark:border-zinc-700 ${BODY}`}
            >
              <strong>@gptbrooke:</strong> &ldquo;the safety side of Vibecamp
              has been far and away the most difficult part of the job.&rdquo; ·{' '}
              <strong>@bashu_thanks:</strong> &ldquo;Having a Bad time at the
              Good Times place.&rdquo;
            </blockquote>
            <SourcePills
              links={[
                {
                  label: '@gptbrooke (301♥)',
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
            <blockquote
              className={`m-0 border-l-2 border-zinc-200 pl-3 text-xs leading-relaxed dark:border-zinc-700 ${BODY}`}
            >
              <strong>@nomanautomata:</strong> tolerating extremists wrecks the
              party · <strong>@valhalla_dev:</strong> &ldquo;people telling you
              &lsquo;you can just do things&rsquo; are on year 2 of not doing
              anything&rdquo; · <strong>@QiaochuYuan:</strong> trauma
              crab-bucketing.
            </blockquote>
            <SourcePills
              links={[
                {
                  label: '@nomanautomata',
                  href: 'https://x.com/nomanautomata/status/2015965065003074032',
                },
                {
                  label: '@valhalla_dev (1.4k♥)',
                  href: 'https://x.com/valhalla_dev/status/1987222335032590469',
                },
                {
                  label: '@QiaochuYuan',
                  href: 'https://x.com/QiaochuYuan/status/1754315111865659490',
                },
              ]}
            />
          </div>

          <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
            <PillBadge tone="rose">
              Gender Skew &amp; Meditation Side Effects
            </PillBadge>
            <blockquote
              className={`m-0 border-l-2 border-zinc-200 pl-3 text-xs leading-relaxed dark:border-zinc-700 ${BODY}`}
            >
              <strong>@myhandle:</strong> male-coded norms alienate many women ·{' '}
              <strong>Cheetah House / Willoughby Britton:</strong> ~10%+
              intensive meditators experience adverse effects ·{' '}
              <strong>@deanwball:</strong> AI sycophancy (&ldquo;opus 4.5 is the
              4o of tpot&rdquo;).
            </blockquote>
            <SourcePills
              links={[
                {
                  label: '@myhandle',
                  href: 'https://x.com/myhandle/status/1767248620955512972',
                },
                {
                  label: '@deanwball',
                  href: 'https://x.com/deanwball/status/2008018640424104266',
                },
              ]}
            />
          </div>

          <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
            <PillBadge tone="sky">
              Scott Alexander&apos;s Institutional Point
            </PillBadge>
            <blockquote
              className={`m-0 border-l-2 border-zinc-200 pl-3 text-xs leading-relaxed dark:border-zinc-700 ${BODY}`}
            >
              &ldquo;Without orgs, good people can&apos;t do their good work. I
              too know lots of amazing, good-hearted AI safety researchers, but
              many were recruited via 80K, trained by SERI-MATS, and supported
              by BERI.&rdquo;
            </blockquote>
            <SourcePills
              links={[
                {
                  label: '@slatestarcodex (to @nickcammarata)',
                  href: 'https://x.com/slatestarcodex/status/1725981563979207166',
                },
              ]}
            />
          </div>

          <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
            <PillBadge tone="rose">
              Western Rents &amp; AI-Capabilities Risk
            </PillBadge>
            <blockquote
              className={`m-0 border-l-2 border-zinc-200 pl-3 text-xs leading-relaxed dark:border-zinc-700 ${BODY}`}
            >
              Western venues (~$260/WELLBY) lose to low-income-country mental
              health ($14–$25/WELLBY); and engineering bootcamps could
              accelerate frontier capabilities faster than safety unless we
              measure where alumni go.
            </blockquote>
          </div>
        </div>

        {/* 5-Question Survey */}
        <div className={`${CARD} flex flex-col gap-4 p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 dark:text-[#8e8e9c]">
                Next Empirical Step · Measuring Talent Retention &amp;
                Well-Being Directly
              </div>
              <h3
                className="mt-0.5 text-lg font-semibold text-zinc-900 dark:text-zinc-100"
                style={SERIF}
              >
                Pre-Registered 5-Question Member Survey
              </h3>
            </div>
            <button
              type="button"
              onClick={() => void copySurvey()}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              {copiedSurvey ? (
                <>
                  <Check
                    className="h-3.5 w-3.5 text-emerald-500"
                    aria-hidden="true"
                  />
                  Copied!
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy Survey Questions
                </>
              )}
            </button>
          </div>
          <ol
            className={`m-0 list-decimal space-y-2.5 pl-5 text-sm leading-relaxed ${BODY}`}
          >
            {SURVEY_QUESTIONS.map((q) => (
              <li key={q.title}>
                <strong className="text-zinc-900 dark:text-zinc-100">
                  {q.title}:
                </strong>{' '}
                &ldquo;{q.body}&rdquo;
              </li>
            ))}
          </ol>
        </div>

        {/* Methodology Note */}
        <details className="rounded-xl border border-zinc-200 bg-zinc-50/70 px-4 py-3 text-xs dark:border-[#26262a] dark:bg-[#18181b]/70">
          <summary className="cursor-pointer font-semibold text-zinc-800 dark:text-zinc-200">
            Methodology Note: How Tweet Rates, Founder Ties &amp; Community
            Boundaries Were Audited
          </summary>
          <div className={`mt-2.5 space-y-2 leading-relaxed ${MUTED}`}>
            <p>
              <strong>Corpus:</strong> 230.1M tweets (166.9M original
              non-retweets, Jan 2016–Aug 2026) across 155,616 accounts
              (Community Archive members plus their 1-hop social-graph
              neighbors), combined with 465 listings from{' '}
              <code>strangestloop.io/a-tpot-directory</code>, Emergent Ventures
              (1,373 grants), Manifund (2,253 projects), ACX Grants (2022–25),
              SFF (586 grants), Lightcone Commons Round 1 ($45.1M / 147 grants),
              and IRS Form 990s.
            </p>
            <p>
              <strong>Normalization &amp; Head Starts:</strong> Every book,
              Substack, practice, and concept was normalized to mentions per
              million original tweets inside each social-graph community so
              community size and scraping density could not skew the numbers.
              &ldquo;Head start&rdquo; compares when a topic reached its
              early-adoption milestone (10% of cumulative mentions) in Core TPOT
              vs. Rationalist/Progress or Broader Twitter. Every candidate was
              manually checked at the tweet level to strip homonyms (
              <code>kairos</code>), meaning shifts (<code>subagents</code>),
              name collisions (Dr. Brian Wang), and shared/external terms (
              <code>agentic</code>).
            </p>
          </div>
        </details>
      </section>
    </div>
  )
}
