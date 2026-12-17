'use client'

import { useEffect, useMemo, useState } from 'react'
import { useTheme } from 'next-themes'
import { ChevronDown } from 'lucide-react'
import { TweetRow } from '@/components/portal/TweetRow'
import { BODY, CARD, MUTED, SERIF } from '@/components/portal/styles'
import type { PortalTweet } from '@/lib/portal/types'
import rawData from './data.json'

interface MonthlyRow {
  m: string
  all_n: number
  ca_n: number
  ca_no_lp_n: number
  out_n: number
  out_no_hp_n: number
  ca_au: number
  ca_ppm: number
  ca_no_lp_ppm: number
  out_ppm: number
  out_no_hp_ppm: number
}

interface BenchmarkRow {
  key: string
  label: string
  tot_ca: number
  ca_share: number
  overidx: number
}

interface FeaturedTweetItem {
  era: 'e1' | 'e2' | 'e3' | 'e4'
  caption: string
  caReplies: number
  tweet: PortalTweet
}

const DATA = rawData as unknown as {
  monthly: MonthlyRow[]
  benchmarks: BenchmarkRow[]
  featuredTweets: FeaturedTweetItem[]
}

const ERA_BANDS = [
  {
    m0: '2018-01',
    m1: '2020-12',
    label: 'ERA 1 · BRIDGES & 1ST WAVE',
    lightFill: 'rgba(29, 127, 194, 0.055)',
    darkFill: 'rgba(93, 177, 238, 0.08)',
    lightCol: '#1D7FC2',
    darkCol: '#6CB8F0',
  },
  {
    m0: '2021-01',
    m1: '2022-12',
    label: 'ERA 2 · TROUGH',
    lightFill: 'rgba(100, 116, 139, 0.065)',
    darkFill: 'rgba(148, 163, 184, 0.08)',
    lightCol: '#5F6874',
    darkCol: '#9CA3AF',
  },
  {
    m0: '2023-01',
    m1: '2024-12',
    label: 'ERA 3 · TPOT REVIVAL',
    lightFill: 'rgba(13, 138, 125, 0.065)',
    darkFill: 'rgba(62, 195, 177, 0.09)',
    lightCol: '#0D8A7D',
    darkCol: '#4FD1C5',
  },
  {
    m0: '2025-01',
    m1: '2026-08',
    label: 'ERA 4 · PEAK & LLMs',
    lightFill: 'rgba(184, 123, 20, 0.065)',
    darkFill: 'rgba(229, 176, 77, 0.09)',
    lightCol: '#B87B14',
    darkCol: '#E5B04D',
  },
] as const

const PINS = [
  { m: '2020-09', label: "Sep '20: post-rat survey", ly: 39, anchor: 'end' as const },
  { m: '2021-04', label: "Apr '21: @goblinodds", ly: 54, anchor: 'start' as const },
  { m: '2023-10', label: "Fall '23: Morphenius / Ashcroft", ly: 69, anchor: 'end' as const },
  { m: '2024-05', label: "May '24: Cate Hall + @eshear", ly: 39, anchor: 'middle' as const },
  { m: '2025-08', label: "Aug '25: CA peak", ly: 69, anchor: 'start' as const },
  { m: '2026-04', label: "Apr '26: LLMs & Grok", ly: 54, anchor: 'end' as const },
]

const BENCH_ORDER = [
  'aoa',
  'ifs',
  'jhanas',
  'enneagram',
  'attachment',
  'mbti',
  'big5',
  'astrology',
]

const ERAS = [
  {
    id: 'e1' as const,
    tag: 'Era 1 · 2018–2020',
    title: 'Typology Bridges & The First TPOT Wave',
    accentBorder: 'border-l-[#1D7FC2] dark:border-l-[#5DB1EE]',
    tagClass: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
    voices: '@vgr · @HeidiPriebe1 · @QiaochuYuan · @lisatomic5 · @xuenay',
    summary:
      'The Enneagram wasn’t invented in TPOT—it arrived through adjacent typology and therapy-fluent Twitter. Early defenders like Venkatesh Rao and Qiaochu Yuan pointed out what made it stick over Myers-Briggs: it describes developmental paths and stress modes rather than static boxes. Heidi Priebe reframed it as a trauma-healing lens, and a September 2020 post-rationalist survey thread pulled a wave of archive members into comparing types.',
  },
  {
    id: 'e2' as const,
    tag: 'Era 2 · 2021–2022',
    title: 'The Trough: Mockery Inside TPOT, Culture War Outside',
    accentBorder: 'border-l-zinc-400 dark:border-l-zinc-500',
    tagClass: 'bg-zinc-500/10 text-zinc-700 dark:text-zinc-300',
    voices: '@goblinodds · @myhandle · @vgr · @emollick',
    summary:
      'After the lockdown spike, interest inside the archive fell by more than half. Typologies were lumped together with zodiac signs and teased alongside IQ flexing, while outside TPOT, Christian Twitter argued over whether the Enneagram was “occult” or “pronouns for Evangelicals.” Even during the lull, observers noticed a revealing quirk: rationalists got along strangely well with meditation and Enneagram people.',
  },
  {
    id: 'e3' as const,
    tag: 'Era 3 · 2023–2024',
    title: 'The Ego-Glitch & “Useful Fiction” Revival',
    accentBorder: 'border-l-[#0D8A7D] dark:border-l-[#3EC3B1]',
    tagClass: 'bg-teal-600/10 text-teal-800 dark:text-teal-300',
    voices: '@Morphenius · @m_ashcroft · @SpencrGreenberg · @catehall · @eshear',
    summary:
      'While wider Twitter kept moving on, TPOT quietly revived the Enneagram by stripping away the horoscope framing. In 2023, @Morphenius and Michael Ashcroft talked about it as a map of ego-glitches and disintegration patterns. In early 2024, Spencer Greenberg’s Clearer Thinking test gave skeptical rationalists empirical permission, and Cate Hall’s May 2024 “useful fiction” essay—amplified by Emmett Shear and later woven into her book You Can Just Do Things—converted cerebral holdouts across the scene.',
  },
  {
    id: 'e4' as const,
    tag: 'Era 4 · 2025–2026',
    title: 'Ambient TPOT Shorthand, Meetups & Typing AI',
    accentBorder: 'border-l-[#B87B14] dark:border-l-[#E5B04D]',
    tagClass: 'bg-amber-600/10 text-amber-800 dark:text-amber-300',
    voices: '@liquidprismata · @myhandle · @qorprate · @aliceisplaying · @karpathy',
    summary:
      'By 2025, the Enneagram was ambient vocabulary: prolific voices like @liquidprismata ran typology deep dives and IRL meetups, @myhandle posted the archive’s biggest Enneagram banger on how men measure while women classify, and writers like @qorprate framed “systems of the soul” as containers for understanding otherness. Over the past year, a new twist appeared—people typing Claude as a 5, asking Grok for their number, and Andrej Karpathy joking about Type 5s getting one-shotted into AI psychosis.',
  },
]

function rolling3(arr: number[]): number[] {
  return arr.map((_, i) => {
    let s = 0
    let c = 0
    for (let j = Math.max(0, i - 1); j <= Math.min(arr.length - 1, i + 1); j++) {
      s += arr[j]
      c++
    }
    return s / c
  })
}

export default function EnneagramTrendsReport() {
  const { resolvedTheme } = useTheme()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const isDark = mounted && resolvedTheme === 'dark'

  const [chartMode, setChartMode] = useState<'rate' | 'raw'>('rate')
  const [exclSuper, setExclSuper] = useState(false)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const M = DATA.monthly
  const idxOf = (ym: string) => M.findIndex((r) => r.m === ym)

  const series = useMemo(() => {
    const caRaw = M.map((r) => (exclSuper ? r.ca_no_lp_ppm : r.ca_ppm))
    const outRaw = M.map((r) => (exclSuper ? r.out_no_hp_ppm : r.out_ppm))
    return {
      caRaw,
      outRaw,
      caSm: rolling3(caRaw),
      outSm: rolling3(outRaw),
    }
  }, [M, exclSuper])

  const benchmarksOrdered = useMemo(() => {
    const map = new Map(DATA.benchmarks.map((b) => [b.key, b]))
    return BENCH_ORDER.map((k) => map.get(k)).filter(
      (x): x is BenchmarkRow => Boolean(x),
    )
  }, [])

  // Chart geometry
  const W = 960
  const H = 370
  const ml = 46
  const mr = 16
  const mt = 82
  const mb = 32
  const pw = W - ml - mr
  const ph = H - mt - mb
  const xOf = (i: number) => ml + (i / Math.max(1, M.length - 1)) * pw

  const maxY = chartMode === 'raw' ? 100 : exclSuper ? 180 : 220
  const yTicks =
    chartMode === 'raw'
      ? [0, 25, 50, 75, 100]
      : exclSuper
        ? [0, 45, 90, 135, 180]
        : [0, 55, 110, 165, 220]

  const cTpot = isDark ? '#3EC3B1' : '#0D8A7D'
  const cOuter = isDark ? '#EC7A54' : '#C95B34'
  const cGrid = isDark ? '#27272c' : '#EAE6DD'
  const cRule = isDark ? '#323238' : '#DFDBD2'
  const cMuted = isDark ? '#98a1ad' : '#5F6874'
  const cInk = isDark ? '#eceff4' : '#14181D'
  const cSurf = isDark ? '#1b1b1e' : '#FFFFFF'

  const ptsCa = series.caSm
    .map((v, i) => `${xOf(i)},${mt + ph - (Math.min(maxY, v) / maxY) * ph}`)
    .join(' ')
  const ptsOut = series.outSm
    .map((v, i) => `${xOf(i)},${mt + ph - (Math.min(maxY, v) / maxY) * ph}`)
    .join(' ')

  const hovered = hoverIdx !== null ? M[hoverIdx] : null

  return (
    <article className="mt-5 space-y-7">
      {/* Header & Qualitative Takeaways */}
      <header className="space-y-4">
        <div className="space-y-2">
          <div className={`font-mono text-[11px] uppercase tracking-[0.08em] ${MUTED}`}>
            Community Archive · One-Hop Lineage Note · 2018 – Aug 2026
          </div>
          <h1
            className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50 sm:text-[40px] sm:leading-[1.12]"
            style={SERIF}
          >
            The Enneagram in TPOT: Volume, Eras &amp; Key Voices
          </h1>
          <p className={`max-w-[74ch] text-[16.5px] leading-relaxed ${BODY}`}>
            Outside TPOT, the Enneagram was a pandemic-era personality fad that
            quietly faded. Inside the Community Archive, it caught a second
            wind—sticking around like meditation or therapy tech rather than a
            passing quiz, and mutating across four distinct eras.
          </p>
        </div>

        {/* 3 Clean Light-Mode Takeaway Cards */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div
            className={`${CARD} flex flex-col gap-1.5 border-t-[3px] border-t-[#0D8A7D] p-4 dark:border-t-[#3EC3B1]`}
          >
            <div className={`font-mono text-[10.5px] uppercase tracking-wider ${MUTED}`}>
              1 · Two Different Arcs
            </div>
            <div className="text-[17px] font-bold leading-snug text-zinc-900 dark:text-zinc-50">
              Faded outside, came back inside
            </div>
            <p className={`text-[13px] leading-relaxed ${BODY}`}>
              In the wider network around us, Enneagram chatter peaked during
              lockdown and steadily cooled. Inside Community Archive, it dipped
              after 2020, surged back in 2023–25, and only recently began to
              mellow.
            </p>
          </div>

          <div
            className={`${CARD} flex flex-col gap-1.5 border-t-[3px] border-t-[#C95B34] p-4 dark:border-t-[#EC7A54]`}
          >
            <div className={`font-mono text-[10.5px] uppercase tracking-wider ${MUTED}`}>
              2 · Treated Like Inner Tech
            </div>
            <div className="text-[17px] font-bold leading-snug text-zinc-900 dark:text-zinc-50">
              Roughly 8× denser in CA
            </div>
            <p className={`text-[13px] leading-relaxed ${BODY}`}>
              It’s the only personality typology that clusters with{' '}
              <strong>IFS</strong> and <strong>Jhanas</strong> instead of MBTI
              or astrology—beating Myers-Briggs inside CA, with nearly half of
              all mentions coming from Meditation and Vibecamp.
            </p>
          </div>

          <div
            className={`${CARD} flex flex-col gap-1.5 border-t-[3px] border-t-[#B87B14] p-4 dark:border-t-[#E5B04D]`}
          >
            <div className={`font-mono text-[10.5px] uppercase tracking-wider ${MUTED}`}>
              3 · Relay, Not One Viral Post
            </div>
            <div className="text-[17px] font-bold leading-snug text-zinc-900 dark:text-zinc-50">
              Four eras of reframing
            </div>
            <p className={`text-[13px] leading-relaxed ${BODY}`}>
              Typology writers brought it in, skeptics roasted it, essayists
              like Cate Hall and practitioners like Morphenius rehabilitated it
              as a map of ego-glitches—and lately it’s turned into casual
              shorthand for people and AI alike.
            </p>
          </div>
        </div>
      </header>

      {/* Centerpiece Volume & Eras Diagram */}
      <section className={`${CARD} space-y-3 p-5`}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className={`font-mono text-[11px] uppercase tracking-[0.07em] ${MUTED}`}>
              Figure 1 · Volume &amp; Phase Shifts
            </div>
            <h2 className="mt-0.5 text-xl font-bold text-zinc-900 dark:text-zinc-50">
              How Enneagram chatter diverged inside vs. outside Community Archive
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-100/90 p-0.5 text-xs dark:border-zinc-700 dark:bg-zinc-800/80">
              <button
                type="button"
                onClick={() => setChartMode('rate')}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  chartMode === 'rate'
                    ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-50'
                    : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                Share of tweets
              </button>
              <button
                type="button"
                onClick={() => setChartMode('raw')}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  chartMode === 'raw'
                    ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-50'
                    : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                Raw monthly volume
              </button>
            </div>

            <label className="inline-flex cursor-pointer select-none items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-100/80 px-2.5 py-1 font-mono text-[11.5px] text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={exclSuper}
                onChange={(e) => setExclSuper(e.target.checked)}
                className="accent-[#0D8A7D]"
              />
              <span>Exclude top 2 super-posters</span>
            </label>
          </div>
        </div>

        {/* Legend + Hover Readout */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className={`flex flex-wrap items-center gap-4 ${BODY}`}>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm"
                style={{ backgroundColor: cTpot }}
              />
              Community Archive{exclSuper ? ' (excl. @liquidprismata)' : ''}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm"
                style={{
                  backgroundColor: chartMode === 'raw' ? '#94A3B8' : cOuter,
                }}
              />
              Wider 1-hop network{exclSuper ? ' (excl. @HeidiPriebe1)' : ''}
            </span>
          </div>
          <div className={`font-mono text-[11.5px] ${MUTED}`}>
            {hovered && hoverIdx !== null
              ? chartMode === 'raw'
                ? `${hovered.m}: ${exclSuper ? hovered.ca_no_lp_n : hovered.ca_n} CA · ${exclSuper ? hovered.out_no_hp_n : hovered.out_n} wider network`
                : `${hovered.m}: CA ${series.caRaw[hoverIdx].toFixed(0)}/M · Wider ${series.outRaw[hoverIdx].toFixed(0)}/M`
              : 'Hover chart for monthly detail'}
          </div>
        </div>

        {/* Main SVG */}
        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="block h-auto w-full min-w-[640px]"
            role="img"
            aria-label="Enneagram volume and four eras chart"
            onMouseLeave={() => setHoverIdx(null)}
          >
            {/* Shaded Era Bands */}
            {ERA_BANDS.map((b) => {
              const i0 = Math.max(0, idxOf(b.m0))
              const i1 = Math.max(i0, idxOf(b.m1))
              const x0 = xOf(i0)
              const x1 = xOf(i1)
              return (
                <g key={b.label}>
                  <rect
                    x={x0}
                    y={mt}
                    width={Math.max(4, x1 - x0)}
                    height={ph}
                    fill={isDark ? b.darkFill : b.lightFill}
                  />
                  <line
                    x1={x0}
                    x2={x0}
                    y1={12}
                    y2={mt + ph}
                    stroke={cRule}
                    strokeDasharray="3,3"
                  />
                  <text
                    x={(x0 + x1) / 2}
                    y={20}
                    textAnchor="middle"
                    fill={isDark ? b.darkCol : b.lightCol}
                    fontSize={10.5}
                    fontFamily="var(--font-mono), ui-monospace, monospace"
                    fontWeight={600}
                    letterSpacing="0.04em"
                  >
                    {b.label}
                  </text>
                </g>
              )
            })}

            {/* Horizontal Gridlines */}
            {yTicks.map((yv) => {
              const y = mt + ph - (yv / maxY) * ph
              return (
                <g key={yv}>
                  <line
                    x1={ml}
                    x2={W - mr}
                    y1={y}
                    y2={y}
                    stroke={cGrid}
                    strokeWidth={1}
                  />
                  <text
                    x={ml - 7}
                    y={y + 4}
                    textAnchor="end"
                    fill={cMuted}
                    fontSize={10.5}
                    fontFamily="var(--font-mono), ui-monospace, monospace"
                  >
                    {yv}
                  </text>
                </g>
              )
            })}

            {/* Year Labels */}
            {M.map((r, i) =>
              r.m.endsWith('-01') ? (
                <text
                  key={r.m}
                  x={xOf(i) + 3}
                  y={H - 9}
                  fill={cMuted}
                  fontSize={11}
                  fontFamily="var(--font-mono), ui-monospace, monospace"
                >
                  {r.m.slice(0, 4)}
                </text>
              ) : null,
            )}

            {/* Chart Body */}
            {chartMode === 'raw' ? (
              M.map((r, i) => {
                const ca = exclSuper ? r.ca_no_lp_n : r.ca_n
                const out = exclSuper ? r.out_no_hp_n : r.out_n
                const bw = Math.max(4, pw / M.length - 1.6)
                const x = xOf(i) - bw / 2
                const hCa = (ca / maxY) * ph
                const hOut = (out / maxY) * ph
                return (
                  <g
                    key={r.m}
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setHoverIdx(i)}
                  >
                    <rect
                      x={x}
                      y={mt + ph - hCa - hOut}
                      width={bw}
                      height={Math.max(0, hOut)}
                      fill="#94A3B8"
                      opacity={0.62}
                      rx={1}
                    />
                    <rect
                      x={x}
                      y={mt + ph - hCa}
                      width={bw}
                      height={Math.max(0, hCa)}
                      fill={cTpot}
                      rx={1}
                    />
                  </g>
                )
              })
            ) : (
              <>
                <polygon
                  points={`${ml},${mt + ph} ${ptsCa} ${xOf(M.length - 1)},${mt + ph}`}
                  fill={cTpot}
                  opacity={0.11}
                />
                <polyline
                  fill="none"
                  stroke={cTpot}
                  strokeWidth={2.8}
                  points={ptsCa}
                  strokeLinejoin="round"
                />
                <polyline
                  fill="none"
                  stroke={cOuter}
                  strokeWidth={2.1}
                  points={ptsOut}
                  strokeLinejoin="round"
                />

                {/* Non-overlapping Phase-Shift Pins */}
                {PINS.map((p) => {
                  const mi = idxOf(p.m)
                  if (mi < 0) return null
                  const x = xOf(mi)
                  const y =
                    mt + ph - (Math.min(maxY, series.caSm[mi]) / maxY) * ph
                  const tx =
                    p.anchor === 'end'
                      ? Math.min(W - mr, x + 8)
                      : p.anchor === 'start'
                        ? Math.max(ml, x - 6)
                        : x
                  return (
                    <g key={p.m}>
                      <line
                        x1={x}
                        x2={x}
                        y1={y - 5}
                        y2={p.ly + 4}
                        stroke={cMuted}
                        strokeWidth={0.9}
                        strokeDasharray="2,2"
                        opacity={0.75}
                      />
                      <circle
                        cx={x}
                        cy={y}
                        r={3.8}
                        fill={cTpot}
                        stroke={cSurf}
                        strokeWidth={1.5}
                      />
                      <text
                        x={tx}
                        y={p.ly}
                        textAnchor={p.anchor}
                        fill={cInk}
                        fontSize={10.5}
                        fontFamily="var(--font-mono), ui-monospace, monospace"
                        fontWeight={500}
                      >
                        {p.label}
                      </text>
                    </g>
                  )
                })}

                {/* Hover vertical indicator & hit strips */}
                {hoverIdx !== null && (
                  <line
                    x1={xOf(hoverIdx)}
                    x2={xOf(hoverIdx)}
                    y1={mt}
                    y2={mt + ph}
                    stroke={cMuted}
                    strokeWidth={1}
                    opacity={0.45}
                  />
                )}
                {M.map((r, i) => (
                  <rect
                    key={r.m}
                    x={xOf(i) - 4}
                    y={mt}
                    width={9}
                    height={ph}
                    fill="transparent"
                    style={{ cursor: 'crosshair' }}
                    onMouseEnter={() => setHoverIdx(i)}
                  />
                ))}
              </>
            )}
          </svg>
        </div>

        <p className={`text-[12.5px] leading-relaxed ${MUTED}`}>
          {chartMode === 'raw'
            ? 'Raw monthly tweets climb over time largely because total database volume grew roughly tenfold from 2019 to 2026. Switch to “Share of tweets” to see the real divergence.'
            : exclSuper
              ? 'Even after removing the two most prolific posters (@liquidprismata and @HeidiPriebe1), Community Archive still shows two clear waves—2020 and 2023–25—while the wider network fades.'
              : 'Smoothed 3-month share of all tweets (per million). Outside TPOT, the Enneagram faded after 2020; inside Community Archive, it surged back in 2023–25 and remains far more common in 2026.'}
        </p>

        {/* Compact Context Strip: Over-indexing + Qualitative Type Census */}
        <div className="grid grid-cols-1 items-center gap-4 border-t border-zinc-200/80 pt-3.5 dark:border-zinc-800 md:grid-cols-[1.45fr_1fr]">
          <div>
            <div className={`mb-2 font-mono text-[10.5px] uppercase tracking-wider ${MUTED}`}>
              How strongly each framework over-indexes in Community Archive
            </div>
            <div className="space-y-1.5">
              {benchmarksOrdered.map((b) => {
                const isEnn = b.key === 'enneagram'
                const col =
                  b.overidx >= 8
                    ? cTpot
                    : b.overidx >= 4
                      ? '#1D7FC2'
                      : '#94A3B8'
                return (
                  <div
                    key={b.key}
                    className={`grid grid-cols-[142px_1fr_44px] items-center gap-2 text-xs ${
                      isEnn
                        ? '-mx-1.5 rounded-md bg-teal-600/10 px-1.5 py-0.5 font-semibold text-zinc-900 dark:bg-teal-400/15 dark:text-zinc-50'
                        : BODY
                    }`}
                  >
                    <span className="truncate">
                      {b.label}
                      {isEnn ? ' ★' : ''}
                    </span>
                    <div className="h-2 overflow-hidden rounded bg-zinc-200/80 dark:bg-zinc-800">
                      <div
                        className="h-full rounded"
                        style={{
                          width: `${Math.min(100, (b.overidx / 16.5) * 100)}%`,
                          backgroundColor: col,
                        }}
                      />
                    </div>
                    <span className="text-right font-mono text-[11.5px] font-medium">
                      ~{Math.round(b.overidx)}×
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="rounded-lg border border-zinc-200/90 bg-[#F7F5F0] p-3.5 text-[13px] leading-relaxed dark:border-zinc-800 dark:bg-zinc-900/60">
            <div className={`mb-1 font-mono text-[10.5px] uppercase tracking-wider ${MUTED}`}>
              What type is TPOT?
            </div>
            <p className={BODY}>
              Among self-identified Community Archive members,{' '}
              <strong>almost half are Types 4 and 5</strong> (with{' '}
              <code className="font-mono text-xs">5w4</code> and{' '}
              <code className="font-mono text-xs">4w5</code> tied as the most
              common wings), followed by 1s and 9s.
            </p>
            <p className={`mt-1.5 ${MUTED}`}>
              <strong>Not a single archive member identified as a Type 2</strong>
              , whereas the wider network leans much more toward 8s, 7s, and 3s.
            </p>
          </div>
        </div>
      </section>

      {/* Four Eras + Native Community Archive Tweets */}
      <section className="space-y-4">
        <div>
          <div className={`font-mono text-[11px] uppercase tracking-[0.07em] ${MUTED}`}>
            The Four Eras · Voices &amp; Archive Tweets
          </div>
          <h2 className="mt-0.5 text-2xl font-bold text-zinc-900 dark:text-zinc-50" style={SERIF}>
            How TPOT’s understanding of the Enneagram evolved
          </h2>
        </div>

        <div className="space-y-4">
          {ERAS.map((era) => {
            const items = DATA.featuredTweets.filter((t) => t.era === era.id)
            return (
              <div
                key={era.id}
                className={`${CARD} space-y-3 border-l-4 p-4 sm:p-5 ${era.accentBorder}`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide ${era.tagClass}`}
                    >
                      {era.tag}
                    </span>
                    <h3 className="text-[17px] font-bold text-zinc-900 dark:text-zinc-50">
                      {era.title}
                    </h3>
                  </div>
                  <div className={`font-mono text-[11.5px] ${MUTED}`}>
                    Key voices: <span className="text-zinc-800 dark:text-zinc-200">{era.voices}</span>
                  </div>
                </div>

                <p className={`max-w-[82ch] text-[13.5px] leading-relaxed ${BODY}`}>
                  {era.summary}
                </p>

                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                  {items.map((item) => (
                    <div key={item.tweet.id} className="flex flex-col gap-1.5">
                      <div className={`${CARD} overflow-hidden`}>
                        <TweetRow
                          tweet={item.tweet}
                          showEngagement
                          showDate
                          showExternalLink
                          noClamp
                        />
                      </div>
                      <p className={`px-1 text-[12px] ${MUTED}`}>
                        {item.caption}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {/* Collapsible Method & Numbers Section */}
      <details className={`${CARD} group p-4`}>
        <summary className="flex cursor-pointer list-none items-center justify-between font-mono text-xs font-medium text-zinc-800 dark:text-zinc-200">
          <span>Method, exact figures &amp; limitations</span>
          <ChevronDown
            className="h-4 w-4 text-zinc-500 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className={`mt-3 space-y-2.5 text-[13px] leading-relaxed ${BODY}`}>
          <p>
            <strong>Dataset &amp; precision:</strong> Aggregate trends come from
            the local one-hop lineage database (230.1M tweets across 155,616
            accounts through August 24, 2026: opted-in Community Archive members
            plus mutual 2022–2026 neighbors). Matching{' '}
            <code className="font-mono text-xs">enneagram(s)</code> /{' '}
            <code className="font-mono text-xs">enneatype(s)</code> yields{' '}
            <strong>2,823 non-retweet tweets</strong> from{' '}
            <strong>1,107 accounts</strong> (921 tweets by 181 CA members).
            Auditing for non-personality geometric uses found just 3 false
            positives (99.9% precision). All rendered tweet cards above are
            exclusively opted-in Community Archive members.
          </p>
          <p>
            <strong>Key underlying rates:</strong> Wider 1-hop mentions peaked
            at 32.2 tweets/million in 2020 and fell 78% to 7.1/M in 2026. CA
            members jumped to 105.1/M in 2020, dropped to ~45/M in 2021–22,
            rebounded to 108.6/M in 2023 and 137.9/M in 2025, and cooled to
            73.1/M through August 2026 (still ~20× higher than far 1-hop
            neighbors). Two regions—<em>Meditation &amp; psychedelics</em>{' '}
            (233.5/M) and <em>TPOT vibecamp</em> (114.0/M)—account for 46.8% of
            all mentions.
          </p>
          <p>
            <strong>Super-poster sensitivity:</strong> Two accounts wrote 14% of
            the corpus: @HeidiPriebe1 (204 tweets, mostly 2019–21) and CA member
            @liquidprismata (190 tweets, mostly 2025–26). Toggling them off in
            Figure 1 confirms the broader community pattern: twin peaks in 2020
            (105/M) and 2023 (108/M), a sustained 2024–25 plateau (70–84/M), and
            a 2026 cooldown (39/M).
          </p>
          <p>
            <strong>Type census &amp; off-Twitter limits:</strong> The Type
            Census covers 168 unique self-identified accounts (52 CA members:
            23% Type 5, 21% Type 4, 13.5% each Types 1 &amp; 9, 0% Type 2).
            Because this only observes Twitter posts inside the one-hop network,
            major off-Twitter catalysts—podcasts like <em>Art of Accomplishment</em>,
            Substacks, therapy, and vibecamps—show up only when cited.
          </p>
        </div>
      </details>
    </article>
  )
}
