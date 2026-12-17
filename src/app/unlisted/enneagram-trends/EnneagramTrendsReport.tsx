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
  ca_ppm: number
  out_ppm: number
  ca_n: number
  out_n: number
}

interface TypeRow {
  t: string
  name: string
  ca_n: number
  ca_pct: number
  tpot_n: number
  tpot_pct: number
  outer_n: number
  outer_pct: number
}

interface FeaturedTweetItem {
  era: 'e1' | 'e2' | 'e3' | 'e4'
  extra?: boolean
  caption: string
  caReplies: number
  tweet: PortalTweet
}

const DATA = rawData as unknown as {
  monthly: MonthlyRow[]
  typeCensus: {
    n_ca: number
    n_tpot: number
    n_outer: number
    types: TypeRow[]
  }
  pinAvatars: Record<string, string>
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

interface PinSpec {
  m: string
  label: string
  ly: number
  align: 'left' | 'right' | 'center'
  handles: string[]
}

// 3 generous vertical rows (ly = 42, 63, 84) so avatar + text labels never collide
const PINS: PinSpec[] = [
  {
    m: '2020-09',
    label: "Sep '20: @lisatomic5",
    ly: 42,
    align: 'right',
    handles: ['lisatomic5'],
  },
  {
    m: '2021-04',
    label: "Apr '21: @goblinodds",
    ly: 63,
    align: 'left',
    handles: ['goblinodds'],
  },
  {
    m: '2023-10',
    label: "Fall '23: Morphenius & Ashcroft",
    ly: 84,
    align: 'right',
    handles: ['morphenius', 'm_ashcroft'],
  },
  {
    m: '2024-05',
    label: "May '24: Cate Hall & @eshear",
    ly: 42,
    align: 'center',
    handles: ['catehall', 'eshear'],
  },
  {
    m: '2025-08',
    label: "Aug '25: @liquidprismata",
    ly: 84,
    align: 'center',
    handles: ['liquidprismata'],
  },
  {
    m: '2026-04',
    label: "Apr '26: @karpathy / LLMs",
    ly: 63,
    align: 'right',
    handles: ['karpathy'],
  },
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

// Clockwise Enneagram wheel order starting at 12 o'clock (Type 9 at top)
const WHEEL_ORDER = ['9', '1', '2', '3', '4', '5', '6', '7', '8']
const SHORT_NAMES: Record<string, string> = {
  '1': 'Reformer',
  '2': 'Helper',
  '3': 'Achiever',
  '4': 'Individualist',
  '5': 'Investigator',
  '6': 'Loyalist',
  '7': 'Enthusiast',
  '8': 'Challenger',
  '9': 'Peacemaker',
}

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

  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const [hoverType, setHoverType] = useState<string | null>(null)

  const M = DATA.monthly
  const idxOf = (ym: string) => M.findIndex((r) => r.m === ym)

  const series = useMemo(() => {
    const caRaw = M.map((r) => r.ca_ppm)
    const outRaw = M.map((r) => r.out_ppm)
    return {
      caRaw,
      outRaw,
      caSm: rolling3(caRaw),
      outSm: rolling3(outRaw),
    }
  }, [M])

  const typeMap = useMemo(
    () => new Map(DATA.typeCensus.types.map((t) => [t.t, t])),
    [],
  )

  // Figure 1 geometry
  const W = 960
  const H = 385
  const ml = 46
  const mr = 16
  const mt = 98
  const mb = 32
  const pw = W - ml - mr
  const ph = H - mt - mb
  const xOf = (i: number) => ml + (i / Math.max(1, M.length - 1)) * pw
  const maxY = 220
  const yTicks = [0, 55, 110, 165, 220]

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

  // Enneagram radial plot geometry (360 x 340)
  const RW = 360
  const RH = 340
  const rcx = 180
  const rcy = 172
  const maxR = 114
  const maxPct = 26 // outer ring = 26%

  const angleOf = (typeNum: string) => {
    const idx = WHEEL_ORDER.indexOf(typeNum)
    return (-Math.PI / 2) + (idx * 2 * Math.PI) / 9
  }
  const polarPt = (typeNum: string, radius: number) => {
    const a = angleOf(typeNum)
    return [rcx + radius * Math.cos(a), rcy + radius * Math.sin(a)] as const
  }

  const caPolyPts = WHEEL_ORDER.map((t) => {
    const pct = typeMap.get(t)?.ca_pct ?? 0
    const [x, y] = polarPt(t, (Math.min(maxPct, pct) / maxPct) * maxR)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')

  const outerPolyPts = WHEEL_ORDER.map((t) => {
    const pct = typeMap.get(t)?.outer_pct ?? 0
    const [x, y] = polarPt(t, (Math.min(maxPct, pct) / maxPct) * maxR)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')

  // Iconic Enneagram inner geometry: triangle (9-3-6) + hexad (1-4-2-8-5-7-1)
  const triPts = ['9', '3', '6']
    .map((t) => polarPt(t, maxR).map((n) => n.toFixed(1)).join(','))
    .join(' ')
  const hexadPts = ['1', '4', '2', '8', '5', '7', '1']
    .map((t) => polarPt(t, maxR).map((n) => n.toFixed(1)).join(','))
    .join(' ')

  const hoveredTypeRow = hoverType ? typeMap.get(hoverType) : null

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
              Over-indexed ~8× in CA
            </div>
            <p className={`text-[13px] leading-relaxed ${BODY}`}>
              Enneagram over-indexes ~8× in Community Archive—closer to Jhanas,
              IFS, and Art of Accomplishment (~15×) than to other personality
              typologies like MBTI or astrology (~2×).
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

      {/* Figure 1: Clean Single Rate-per-Million Volume & Eras Diagram with Avatars */}
      <section className={`${CARD} space-y-3 p-5`}>
        <div>
          <div className={`font-mono text-[11px] uppercase tracking-[0.07em] ${MUTED}`}>
            Figure 1 · Volume &amp; Phase Shifts (tweets per million, 3-month rolling average)
          </div>
          <h2 className="mt-0.5 text-xl font-bold text-zinc-900 dark:text-zinc-50">
            How Enneagram chatter diverged inside vs. outside Community Archive
          </h2>
        </div>

        {/* Legend + Hover Readout */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className={`flex flex-wrap items-center gap-4 ${BODY}`}>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm"
                style={{ backgroundColor: cTpot }}
              />
              Community Archive
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm"
                style={{ backgroundColor: cOuter }}
              />
              Wider 1-hop network
            </span>
          </div>
          <div className={`font-mono text-[11.5px] ${MUTED}`}>
            {hovered && hoverIdx !== null
              ? `${hovered.m}: CA ${series.caRaw[hoverIdx].toFixed(0)}/M · Wider ${series.outRaw[hoverIdx].toFixed(0)}/M`
              : 'Hover chart for monthly detail'}
          </div>
        </div>

        {/* Main SVG */}
        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="block h-auto w-full min-w-[660px]"
            role="img"
            aria-label="Enneagram rate per million and four eras chart"
            onMouseLeave={() => setHoverIdx(null)}
          >
            <defs>
              {PINS.flatMap((p) =>
                p.handles.map((h, hi) => {
                  const mi = idxOf(p.m)
                  if (mi < 0) return null
                  const x = xOf(mi)
                  const avSize = 15
                  const avStep = 13
                  const textApproxW = p.label.length * 6.3
                  const avBlockW = p.handles.length * avStep + 4
                  const totalW = avBlockW + textApproxW
                  let startX = x
                  if (p.align === 'right') startX = Math.min(W - mr, x + 8) - totalW
                  else if (p.align === 'center') startX = x - totalW / 2
                  else startX = Math.max(ml, x - 6)
                  startX = Math.max(ml, Math.min(W - mr - totalW, startX))
                  const cx = startX + hi * avStep + avSize / 2
                  const cy = p.ly - 4
                  return (
                    <clipPath key={`clip-${p.m}-${h}`} id={`clip-${p.m}-${h}`}>
                      <circle cx={cx} cy={cy} r={avSize / 2} />
                    </clipPath>
                  )
                }),
              )}
            </defs>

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

            {/* Curves */}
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

            {/* Phase-Shift Pins with Tiny Circular Avatars */}
            {PINS.map((p) => {
              const mi = idxOf(p.m)
              if (mi < 0) return null
              const x = xOf(mi)
              const y = mt + ph - (Math.min(maxY, series.caSm[mi]) / maxY) * ph
              const avSize = 15
              const avStep = 13
              const textApproxW = p.label.length * 6.3
              const avBlockW = p.handles.length * avStep + 4
              const totalW = avBlockW + textApproxW
              let startX = x
              if (p.align === 'right') startX = Math.min(W - mr, x + 8) - totalW
              else if (p.align === 'center') startX = x - totalW / 2
              else startX = Math.max(ml, x - 6)
              startX = Math.max(ml, Math.min(W - mr - totalW, startX))

              const textX = startX + avBlockW + 2
              const avCenterY = p.ly - 4

              return (
                <g key={p.m}>
                  <line
                    x1={x}
                    x2={x}
                    y1={y - 5}
                    y2={p.ly + 6}
                    stroke={cMuted}
                    strokeWidth={0.9}
                    strokeDasharray="2,2"
                    opacity={0.72}
                  />
                  <circle
                    cx={x}
                    cy={y}
                    r={3.8}
                    fill={cTpot}
                    stroke={cSurf}
                    strokeWidth={1.5}
                  />
                  {p.handles.map((h, hi) => {
                    const url = DATA.pinAvatars[h]
                    const cx = startX + hi * avStep + avSize / 2
                    return (
                      <g key={h}>
                        {url ? (
                          <image
                            href={url}
                            x={cx - avSize / 2}
                            y={avCenterY - avSize / 2}
                            width={avSize}
                            height={avSize}
                            clipPath={`url(#clip-${p.m}-${h})`}
                            preserveAspectRatio="xMidYMid slice"
                          />
                        ) : (
                          <circle
                            cx={cx}
                            cy={avCenterY}
                            r={avSize / 2}
                            fill={cTpot}
                          />
                        )}
                        <circle
                          cx={cx}
                          cy={avCenterY}
                          r={avSize / 2}
                          fill="none"
                          stroke={cSurf}
                          strokeWidth={1.2}
                        />
                      </g>
                    )
                  })}
                  <text
                    x={textX}
                    y={p.ly}
                    textAnchor="start"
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
          </svg>
        </div>

        <p className={`text-[12.5px] leading-relaxed ${MUTED}`}>
          Outside TPOT, the Enneagram faded steadily after 2020. Inside
          Community Archive, it dipped in 2021–22, revived strongly in 2023–25,
          and remains far more common than in the wider network today.
        </p>
      </section>

      {/* Figure 2: Radial Enneagram Symmetry Plot ("What Type Is TPOT?") + Single Over-Indexing Sentence */}
      <section className={`${CARD} p-5`}>
        <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-[360px_1fr]">
          {/* 9-Pointed Radial Enneagram Plot */}
          <div className="flex flex-col items-center">
            <svg
              viewBox={`0 0 ${RW} ${RH}`}
              className="block h-auto w-full max-w-[350px]"
              role="img"
              aria-label="9-pointed radial Enneagram plot comparing Community Archive types against the wider network"
            >
              {/* Concentric faint rings (10%, 20%, outer circle) */}
              {[10, 20, maxPct].map((pct) => (
                <circle
                  key={pct}
                  cx={rcx}
                  cy={rcy}
                  r={(pct / maxPct) * maxR}
                  fill="none"
                  stroke={pct === maxPct ? cRule : cGrid}
                  strokeWidth={pct === maxPct ? 1.4 : 1}
                  strokeDasharray={pct === maxPct ? undefined : '2,3'}
                />
              ))}

              {/* Subtle iconic Enneagram inner triangle (9-3-6) and hexad (1-4-2-8-5-7-1) */}
              <polygon
                points={triPts}
                fill="none"
                stroke={cMuted}
                strokeWidth={1}
                opacity={0.18}
              />
              <polyline
                points={hexadPts}
                fill="none"
                stroke={cMuted}
                strokeWidth={1}
                opacity={0.15}
              />

              {/* Radial spokes */}
              {WHEEL_ORDER.map((t) => {
                const [x, y] = polarPt(t, maxR)
                return (
                  <line
                    key={`spoke-${t}`}
                    x1={rcx}
                    y1={rcy}
                    x2={x}
                    y2={y}
                    stroke={cGrid}
                    strokeWidth={1}
                  />
                )
              })}

              {/* Wider 1-hop polygon */}
              <polygon
                points={outerPolyPts}
                fill={cOuter}
                fillOpacity={0.08}
                stroke={cOuter}
                strokeWidth={1.8}
                strokeDasharray="4,3"
                strokeLinejoin="round"
              />

              {/* Community Archive polygon */}
              <polygon
                points={caPolyPts}
                fill={cTpot}
                fillOpacity={0.2}
                stroke={cTpot}
                strokeWidth={2.4}
                strokeLinejoin="round"
              />

              {/* Vertices & outer Type 1-9 labels */}
              {WHEEL_ORDER.map((t) => {
                const row = typeMap.get(t)
                const caPct = row?.ca_pct ?? 0
                const outPct = row?.outer_pct ?? 0
                const [cx, cy] = polarPt(
                  t,
                  (Math.min(maxPct, caPct) / maxPct) * maxR,
                )
                const [ox, oy] = polarPt(
                  t,
                  (Math.min(maxPct, outPct) / maxPct) * maxR,
                )
                const [lx, ly] = polarPt(t, maxR + 24)
                const isHot = t === '4' || t === '5'
                const isActive = hoverType === t
                return (
                  <g
                    key={`node-${t}`}
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setHoverType(t)}
                    onMouseLeave={() => setHoverType(null)}
                  >
                    <circle
                      cx={ox}
                      cy={oy}
                      r={2.8}
                      fill={cSurf}
                      stroke={cOuter}
                      strokeWidth={1.5}
                    />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isActive ? 5.5 : isHot ? 4.5 : 3.6}
                      fill={cTpot}
                      stroke={cSurf}
                      strokeWidth={1.5}
                    />
                    {/* Invisible generous hover target around label */}
                    <circle cx={lx} cy={ly} r={18} fill="transparent" />
                    <text
                      x={lx}
                      y={ly - 1}
                      textAnchor="middle"
                      fill={isActive || isHot ? cTpot : cInk}
                      fontSize={isHot ? 14 : 12.5}
                      fontWeight={700}
                      fontFamily="var(--font-mono), ui-monospace, monospace"
                    >
                      {t}
                    </text>
                    <text
                      x={lx}
                      y={ly + 11}
                      textAnchor="middle"
                      fill={cMuted}
                      fontSize={9}
                      fontFamily="var(--font-body), system-ui, sans-serif"
                    >
                      {SHORT_NAMES[t]}
                    </text>
                  </g>
                )
              })}
            </svg>

            <div className="mt-1 flex flex-wrap items-center justify-center gap-4 text-xs">
              <span className={`inline-flex items-center gap-1.5 ${BODY}`}>
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: cTpot }}
                />
                Community Archive
              </span>
              <span className={`inline-flex items-center gap-1.5 ${BODY}`}>
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full border-2"
                  style={{ borderColor: cOuter }}
                />
                Wider 1-hop network
              </span>
            </div>
            <div className={`mt-1.5 min-h-[18px] text-center font-mono text-[11px] ${MUTED}`}>
              {hoveredTypeRow
                ? `Type ${hoveredTypeRow.t} (${SHORT_NAMES[hoveredTypeRow.t]}): CA ${hoveredTypeRow.ca_pct}% vs. Wider ${hoveredTypeRow.outer_pct}%`
                : 'Hover any type around the circle to compare'}
            </div>
          </div>

          {/* Qualitative Interpretation + Crisp Over-Indexing Sentence */}
          <div className="space-y-4">
            <div>
              <div className={`font-mono text-[11px] uppercase tracking-[0.07em] ${MUTED}`}>
                Figure 2 · What Type Is TPOT?
              </div>
              <h2
                className="mt-0.5 text-2xl font-bold text-zinc-900 dark:text-zinc-50"
                style={SERIF}
              >
                Heavily 4s and 5s—and not a single Type 2
              </h2>
            </div>

            <p className={`text-[14.5px] leading-relaxed ${BODY}`}>
              People in TPOT often joke that the scene’s collective personality
              is a “disembodied Enneagram 5.” Looking at self-identified accounts
              backs that up: almost half of Community Archive members identify as{' '}
              <strong>Types 5 and 4</strong> (with{' '}
              <code className="font-mono text-xs">5w4</code> and{' '}
              <code className="font-mono text-xs">4w5</code> tied as the top
              wings), followed by 1s and 9s.{' '}
              <strong>Not a single archive member identified as a Type 2</strong>
              , whereas the wider network bulges out toward 8s, 7s, and 3s.
            </p>

            <div className="rounded-lg border border-zinc-200/90 bg-[#F7F5F0] p-3.5 text-[13.5px] leading-relaxed dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className={`mb-1 font-mono text-[10.5px] uppercase tracking-wider ${MUTED}`}>
                Why it lives here
              </div>
              <p className={BODY}>
                Enneagram gets over-indexed roughly <strong>8×</strong> inside
                Community Archive—closer to contemplative and therapy tools like
                Jhanas, IFS, and Art of Accomplishment (around{' '}
                <strong>15×</strong>) than to other personality typologies like
                MBTI, Big Five, or astrology (around <strong>2×</strong>).
                Nearly half of all mentions come from just two scenes:
                Meditation and Vibecamp.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Four Eras + Native Community Archive Tweets + Optional Extra Tweets Toggle */}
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
            const primary = DATA.featuredTweets.filter(
              (t) => t.era === era.id && !t.extra,
            )
            const extras = DATA.featuredTweets.filter(
              (t) => t.era === era.id && t.extra,
            )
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
                    Key voices:{' '}
                    <span className="text-zinc-800 dark:text-zinc-200">
                      {era.voices}
                    </span>
                  </div>
                </div>

                <p className={`max-w-[82ch] text-[13.5px] leading-relaxed ${BODY}`}>
                  {era.summary}
                </p>

                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                  {primary.map((item) => (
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

                {extras.length > 0 && (
                  <details className="group pt-1">
                    <summary
                      className={`inline-flex cursor-pointer list-none items-center gap-1.5 font-mono text-[11.5px] font-medium ${MUTED} hover:text-zinc-900 dark:hover:text-zinc-100`}
                    >
                      <ChevronDown
                        className="h-3.5 w-3.5 -rotate-90 transition-transform group-open:rotate-0"
                        aria-hidden="true"
                      />
                      <span>
                        More tweets from this era ({extras.length})
                      </span>
                    </summary>
                    <div className="mt-3 grid grid-cols-1 gap-3.5 md:grid-cols-2">
                      {extras.map((item) => (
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
                  </details>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {/* Collapsible Method & Exact Figures Section */}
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
            positives (99.9% precision). All 16 rendered tweet cards above are
            exclusively opted-in Community Archive members.
          </p>
          <p>
            <strong>Key underlying rates &amp; benchmarks:</strong> Wider 1-hop
            mentions peaked at 32.2 tweets/million in 2020 and fell 78% to 7.1/M
            in 2026. CA members jumped to 105.1/M in 2020, dropped to ~45/M in
            2021–22, rebounded to 108.6/M in 2023 and 137.9/M in 2025, and
            cooled to 73.1/M through August 2026. Over-indexing multipliers (CA
            rate ÷ non-CA 1-hop rate): Art of Accomplishment 16.3×, IFS 15.9×,
            Jhanas 11.4×, <strong>Enneagram 8.0×</strong>, Attachment Style
            4.2×, MBTI 2.3×, Big Five 2.1×, Astrology 1.9×. Two regions—
            <em>Meditation &amp; psychedelics</em> (233.5/M) and{' '}
            <em>TPOT vibecamp</em> (114.0/M)—account for 46.8% of all mentions.
          </p>
          <p>
            <strong>Super-poster sensitivity:</strong> Two accounts wrote 14% of
            the corpus: @HeidiPriebe1 (204 tweets, mostly 2019–21) and CA member
            @liquidprismata (190 tweets, mostly 2025–26). Even excluding both,
            CA shows the same two-wave shape: twin peaks in 2020 (105/M) and
            2023 (108/M), a strong 2024–25 plateau (70–84/M), and a 2026
            cooldown (39/M).
          </p>
          <p>
            <strong>Type census &amp; off-Twitter limits:</strong> The radial
            Enneagram plot covers 168 unique self-identified accounts (52 CA
            members: 23% Type 5, 21% Type 4, 13.5% each Types 1 &amp; 9, 0% Type
            2; 86 outer 1-hop accounts: 23% Type 4, 15% Type 8, 14% Type 7, 13%
            each Types 3 &amp; 5). Because this only observes Twitter posts
            inside the one-hop network, major off-Twitter catalysts—podcasts
            like <em>Art of Accomplishment</em>, Substacks, therapy, and
            vibecamps—appear only when cited.
          </p>
        </div>
      </details>
    </article>
  )
}
