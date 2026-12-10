'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTheme } from 'next-themes'
import { Bookmark, ChevronDown } from 'lucide-react'
import { TweetRow } from '@/components/portal/TweetRow'
import { BODY, CARD, MUTED, SERIF } from '@/components/portal/styles'
import type { PortalTweet } from '@/lib/portal/types'
import rawData from './data.json'

type ArchetypeCode = 'wellspring' | 'oracle' | 'comet' | 'grinder'
type QuadCode = 'wellspring' | 'oracle' | 'grinder' | 'casual'
type GalleryFilter = 'all' | ArchetypeCode

interface ScatterPoint {
  h: string
  ca: number
  q: QuadCode
  f: number
  pw: number
  wks: number
  gap: number
  geo: number
  caq: number
  bm: number
  ex: number
  in: number
  g2y: number | null
}

interface ExemplarCard {
  handle: string
  region: string
  followers: number
  posts_per_wk: number
  rep_per_wk: number
  active_wks: number
  max_gap_d: number
  burstiness: number
  cons_pois: number
  geomean: number
  ca_quoters: number
  bm_per_like: number
  like_per_view_pct: number
  growth_2y_pct: number | null
  weeks: number[]
}

interface ExampleTweetItem {
  archetype: ArchetypeCode
  badge: string
  caption: string
  bookmarks: number
  views: number
  savesPer100Likes: number
  tweet: PortalTweet
}

const ORIGINAL_QUESTION_TWEET: PortalTweet = {
  id: '2130086606526894158',
  accountId: '1792212621665435649',
  username: 'sh__len',
  name: 'shailen',
  avatar:
    'https://pbs.twimg.com/profile_images/2105762316893773824/pdCmkS93_normal.jpg',
  text: "@exgenesis @comm_archive not sure how to measure but i'm curious about *consistency* of poasting and how that correlates to engagement and follower-count. to what extent is tpot influence a function of raw exposure versus channelling wellsprings of insight",
  observedAt: '2026-12-10T17:49:00Z',
  createdAt: '2026-12-07T23:46:36Z',
  likes: 2,
  rts: 0,
  communityAuthored: true,
}

const DATA = rawData as unknown as {
  region_with_tail: Array<{
    region: string
    n: number
    r2_full: number
    exp_share: number
    cons_share: number
    ins_share: number
  }>
  prosp_vol_fixed: Array<{
    bin: string
    sub: string
    n: number
    cons_pct: number
    burst_pct: number
    hi_ins_pct: number
    lo_ins_pct: number
  }>
  cadence_curve: Array<{
    bin: string
    n: number
    med_growth_pct: number
    mean_growth_pct: number
    med_geomean: number
  }>
  hiatus: {
    All: Array<{
      bin: string
      n: number
      d0_14_pct: number
      d0_30_pct: number
      d30_90_pct: number
      d90_180_pct: number | null
      views_30_90_pct: number | null
    }>
    'Core TPOT': Array<{
      bin: string
      n: number
      d0_14_pct: number
      d0_30_pct: number
      d30_90_pct: number
      d90_180_pct: number | null
      views_30_90_pct: number | null
    }>
    'Total Silence vs Reply-Lurking': Array<{
      label: string
      n: number
      d0_30_pct: number
      d30_90_pct: number
      views_30_90_pct: number | null
    }>
  }
  hiatus_het: {
    by_size: Array<{
      tier: string
      n: number
      d0_30: number
      d30_90: number
      dv30_90: number
    }>
    by_bm_tier: Array<{
      tier: string
      n: number
      d0_30: number
      d30_90: number
      dv30_90: number
    }>
  }
  matrix_2x2: Array<{
    quadrant: string
    n: number
    med_followers: number
    med_geomean: number
    med_ca_quoters: number
    share_of_10k_pct: number
    share_of_top10_infl_pct: number
  }>
  prosp_2x2: {
    pure_notail: Array<{
      quadrant: string
      n: number
      med_df_pct: number
      grew_2x_pct: number
    }>
  }
  exemplar_cards: Record<ArchetypeCode, ExemplarCard[]>
  example_tweets: ExampleTweetItem[]
  scatter: ScatterPoint[]
}

const C_EXP = '#3B7EA1'
const C_CONS = '#D9822B'
const C_INS = '#1D8A6E'
const C_CORAL = '#D45555'
const C_PURPLE = '#7E57C2'

const TPOT_REGS = new Set([
  'TPOT vibecamp',
  'TPOT rat-adjacent',
  'Meditation & psychedelics',
  'Rationalists & EA',
])

// Aligned with the 2x2 quadrants above: "comet" accounts sit inside the
// Rare Sniper quadrant (low exposure + high quality, posting in bursts around
// long breaks), so they share the Rare Sniper color family and explicit label.
const STYLE_META: Record<
  ArchetypeCode,
  {
    label: string
    color: string
    pillCls: string
  }
> = {
  wellspring: {
    label: 'Consistent Wellspring',
    color: C_INS,
    pillCls:
      'bg-emerald-500/12 text-emerald-700 border-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  },
  oracle: {
    label: 'Rare Sniper',
    color: C_PURPLE,
    pillCls:
      'bg-purple-500/12 text-purple-700 border-purple-500/25 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/30',
  },
  comet: {
    label: 'Rare Sniper · Bursty',
    color: C_PURPLE,
    pillCls:
      'bg-purple-500/12 text-purple-700 border-purple-500/25 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/30',
  },
  grinder: {
    label: 'Volume Grinder',
    color: C_CONS,
    pillCls:
      'bg-amber-500/12 text-amber-800 border-amber-500/25 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  },
}

const fmtInt = (n: number | null | undefined) =>
  n == null ? '—' : Math.round(n).toLocaleString()
const fmtPct = (v: number | null | undefined, digits = 0) =>
  v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`

function PillGroup<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>
  value: T
  onChange: (v: T) => void
}) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-full border border-zinc-200 bg-zinc-100 p-1 dark:border-[#2a2a30] dark:bg-[#141417]">
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
              active
                ? 'bg-emerald-600 text-white shadow-sm dark:bg-emerald-600'
                : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
            }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

/** Tiny 104-week barcode used inside the Figure 1 summary slide. */
function MiniBarcode({
  weeks,
  color,
  isDark,
}: {
  weeks: number[]
  color: string
  isDark: boolean
}) {
  const maxW = Math.max(1, ...weeks)
  return (
    <svg
      viewBox="0 0 208 24"
      className="block h-6 w-full rounded bg-zinc-100/80 dark:bg-zinc-900/90"
      aria-hidden="true"
    >
      {weeks.map((cnt, i) => {
        const h =
          cnt > 0 ? Math.max(2.5, (Math.sqrt(cnt) / Math.sqrt(maxW)) * 20) : 1
        return (
          <rect
            key={i}
            x={i * 2}
            y={23 - h}
            width={1.45}
            height={h}
            fill={cnt > 0 ? color : isDark ? '#27272A' : '#E4E4E7'}
            opacity={cnt > 0 ? 0.92 : 0.65}
          />
        )
      })}
    </svg>
  )
}

/**
 * Clean 2-bar-per-volume-bucket chart with semantic colors (good habit vs.
 * harmful habit), explicit "Grew ↑ / Shrank ↓" cue, and clean vertical bucket
 * dividers so the takeaway reads in a single glance.
 */
function VolumeFixedComparisonChart({
  title,
  subtitle,
  goodLabel,
  badLabel,
  goodColor,
  badColor,
  rows,
  isDark,
}: {
  title: string
  subtitle: string
  goodLabel: string
  badLabel: string
  goodColor: string
  badColor: string
  rows: Array<{ bin: string; n: number; good: number; bad: number }>
  isDark: boolean
}) {
  const yS = (v: number) => 38 + (192 * (42 - v)) / 92
  const y0 = yS(0)
  const plotL = 50
  const plotR = 524
  const gw = (plotR - plotL) / rows.length

  return (
    <div className={`${CARD} p-5 sm:p-6`}>
      <h3 className="text-base font-semibold sm:text-lg">{title}</h3>
      <p className={`mt-1 text-xs leading-relaxed sm:text-sm ${MUTED}`}>
        {subtitle}
      </p>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
        <div className="flex flex-wrap gap-4 text-zinc-700 dark:text-zinc-300">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-3 w-3 rounded-sm"
              style={{ backgroundColor: goodColor }}
            />
            {goodLabel}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-3 w-3 rounded-sm"
              style={{ backgroundColor: badColor }}
            />
            {badLabel}
          </span>
        </div>
        <span className={`text-[11px] ${MUTED}`}>
          Above 0% = grew · Below 0% = shrank
        </span>
      </div>

      <svg viewBox="0 0 540 282" className="mt-3 block h-auto w-full">
        {/* Subtle grew / shrank zone cues */}
        <text
          x={plotL + 6}
          y={yS(36)}
          fontSize="10"
          fontWeight={600}
          fill={isDark ? '#52525B' : '#A1A1AA'}
        >
          GREW ↑
        </text>
        <text
          x={plotL + 6}
          y={yS(-36)}
          fontSize="10"
          fontWeight={600}
          fill={isDark ? '#52525B' : '#A1A1AA'}
        >
          SHRANK ↓
        </text>

        {/* Horizontal gridlines */}
        {[-40, -20, 0, 20, 40].map((g) => {
          const yy = yS(g)
          return (
            <g key={g}>
              <line
                x1={plotL}
                x2={plotR}
                y1={yy}
                y2={yy}
                stroke={
                  g === 0
                    ? isDark
                      ? '#A1A1AA'
                      : '#27272A'
                    : isDark
                      ? '#27272A'
                      : '#E4E4E7'
                }
                strokeWidth={g === 0 ? 1.5 : 0.75}
              />
              <text
                x={plotL - 7}
                y={yy + 4}
                textAnchor="end"
                fontSize="10.5"
                fontWeight={g === 0 ? 700 : 400}
                fill={
                  g === 0
                    ? isDark
                      ? '#E4E4E7'
                      : '#18181B'
                    : isDark
                      ? '#A1A1AA'
                      : '#52525B'
                }
              >
                {g > 0 ? `+${g}%` : `${g}%`}
              </text>
            </g>
          )
        })}

        {/* Cleanly delineated volume buckets */}
        {rows.map((r, idx) => {
          const xStart = plotL + idx * gw
          const cx = xStart + gw / 2
          const bw = Math.min(34, gw * 0.28)
          const gap = 8
          const bars = [
            { v: r.good, fill: goodColor, x: cx - bw - gap / 2 },
            { v: r.bad, fill: badColor, x: cx + gap / 2 },
          ]
          return (
            <g key={r.bin}>
              {idx % 2 === 1 ? (
                <rect
                  x={xStart + 2}
                  y={22}
                  width={gw - 4}
                  height={220}
                  rx={6}
                  fill={
                    isDark ? 'rgba(255,255,255,0.025)' : 'rgba(24,24,27,0.025)'
                  }
                />
              ) : null}
              {idx > 0 ? (
                <line
                  x1={xStart}
                  x2={xStart}
                  y1={22}
                  y2={242}
                  stroke={isDark ? '#27272A' : '#E4E4E7'}
                  strokeDasharray="3,3"
                  strokeWidth={1}
                />
              ) : null}

              {bars.map((b, j) => {
                const yTop = b.v >= 0 ? yS(b.v) : y0
                const bh = Math.max(2, Math.abs(yS(b.v) - y0))
                const ty = b.v >= 0 ? yTop - 6 : yTop + bh + 13
                return (
                  <g key={j}>
                    <rect
                      x={b.x}
                      y={yTop}
                      width={bw}
                      height={bh}
                      rx={3}
                      fill={b.fill}
                      opacity={0.92}
                    />
                    <text
                      x={b.x + bw / 2}
                      y={ty}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight={700}
                      fill={b.fill}
                    >
                      {b.v > 0 ? `+${Math.round(b.v)}%` : `${Math.round(b.v)}%`}
                    </text>
                  </g>
                )
              })}

              <text
                x={cx}
                y={260}
                textAnchor="middle"
                fontSize="11.5"
                fontWeight={700}
                fill={isDark ? '#FAFAFA' : '#18181B'}
              >
                {r.bin}
              </text>
              <text
                x={cx}
                y={274}
                textAnchor="middle"
                fontSize="10"
                fill={isDark ? '#A1A1AA' : '#71717A'}
              >
                {r.n} accounts
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export default function PostingConsistencyReport() {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme !== 'light'

  // Scatter plot interactive state
  const [activeQuad, setActiveQuad] = useState<QuadCode | null>(null)
  const [activeAxis, setActiveAxis] = useState<'pw_geo' | 'ex_in' | 'bm_geo'>('pw_geo')
  const [caOnly, setCaOnly] = useState(false)
  const [selectedPt, setSelectedPt] = useState<ScatterPoint | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const screenPtsRef = useRef<Array<{ p: ScatterPoint; x: number; y: number }>>([])

  // Example gallery filter (defaults to mixed view of all styles)
  const [galleryFilter, setGalleryFilter] = useState<GalleryFilter>('all')

  // Community comparison sorted by tweet quality share
  const sortedRegions = useMemo(
    () => [...DATA.region_with_tail].sort((a, b) => b.ins_share - a.ins_share),
    [],
  )

  // Compact subset of communities for Figure 1 summary slide
  const slideRegions = useMemo(() => {
    const keep = new Set([
      'TPOT vibecamp',
      'Meditation & psychedelics',
      'Rationalists & EA',
      'Startups & VC',
      'Ethereum',
      'Indie hackers',
    ])
    return sortedRegions.filter((r) => keep.has(r.region))
  }, [sortedRegions])

  // Representative 104-week barcodes for the Figure 1 summary slide
  const slideBarcodes = useMemo(
    () => ({
      wellspring:
        DATA.exemplar_cards.wellspring.find((c) => c.handle === 'vividvoid')
          ?.weeks ?? DATA.exemplar_cards.wellspring[0]?.weeks ?? [],
      oracle:
        DATA.exemplar_cards.oracle.find((c) => c.handle === 'sdand')?.weeks ??
        DATA.exemplar_cards.oracle[0]?.weeks ??
        [],
      grinder:
        DATA.exemplar_cards.grinder.find((c) => c.handle === 'krishnanrohit')
          ?.weeks ?? DATA.exemplar_cards.grinder[0]?.weeks ?? [],
    }),
    [],
  )

  // 2x2 Quadrant metadata
  const quadMeta = useMemo(() => {
    const qMap = Object.fromEntries(DATA.matrix_2x2.map((r) => [r.quadrant, r]))
    const pMap = Object.fromEntries(
      DATA.prosp_2x2.pure_notail.map((r) => [r.quadrant, r]),
    )
    return [
      {
        code: 'oracle' as QuadCode,
        title: 'Rare Snipers',
        sub: 'Low volume · High quality (incl. bursty returners)',
        shortSub: 'Sparse or bursty · High quality',
        col: C_PURPLE,
        boxCls:
          'border-purple-300/80 bg-purple-50/70 dark:border-purple-500/35 dark:bg-purple-950/25',
        stat: qMap['Oracle / Sniper (Lo Exposure + Hi Insight)'],
        prosp: pMap['Oracle / Sniper (Lo Exp + Hi Ins)'],
      },
      {
        code: 'wellspring' as QuadCode,
        title: 'Consistent Wellsprings',
        sub: 'Steady volume · High quality',
        shortSub: 'Steady volume · High quality',
        col: C_INS,
        boxCls:
          'border-emerald-300/80 bg-emerald-50/70 dark:border-emerald-500/35 dark:bg-emerald-950/25',
        stat: qMap['Consistent Wellspring (Hi Exposure + Hi Insight)'],
        prosp: pMap['Consistent Wellspring (Hi Exp + Hi Ins)'],
      },
      {
        code: 'casual' as QuadCode,
        title: 'Quiet / Casual',
        sub: 'Low volume · Low signal',
        shortSub: 'Low volume · Low signal',
        col: '#71717A',
        boxCls:
          'border-zinc-300/80 bg-zinc-100/80 dark:border-zinc-700/70 dark:bg-zinc-900/50',
        stat: qMap['Casual / Quiet (Lo Exposure + Lo Insight)'],
        prosp: pMap['Casual / Quiet (Lo Exp + Lo Ins)'],
      },
      {
        code: 'grinder' as QuadCode,
        title: 'Volume Grinders',
        sub: 'High volume · Low signal',
        shortSub: 'High volume · Low signal',
        col: C_CONS,
        boxCls:
          'border-amber-300/80 bg-amber-50/70 dark:border-amber-500/35 dark:bg-amber-950/25',
        stat: qMap['Relentless Grinder (Hi Exposure + Lo Insight)'],
        prosp: pMap['Relentless Grinder (Hi Exp + Lo Ins)'],
      },
    ]
  }, [])

  // Theme-aware Canvas Scatter Plot
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const draw = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      const W = rect.width || 500
      const H = 390
      canvas.width = W * dpr
      canvas.height = H * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      const bg = isDark ? '#141417' : '#FAFAFA'
      const gridCol = isDark ? '#27272A' : '#E4E4E7'
      const txtCol = isDark ? '#A1A1AA' : '#52525B'
      const lblCol = isDark ? '#D4D4D8' : '#27272A'
      const qCol: Record<QuadCode, string> = {
        wellspring: C_INS,
        oracle: C_PURPLE,
        grinder: C_CONS,
        casual: '#71717A',
      }

      const axes = {
        pw_geo: {
          xl: 'Main-feed tweets per week',
          yl: 'Typical likes per tweet',
          getX: (p: ScatterPoint) => Math.log10(Math.max(p.pw, 0.18)),
          getY: (p: ScatterPoint) => Math.log10(Math.max(p.geo, 0.25)),
          xDom: [-0.75, 2.45],
          yDom: [-0.6, 3.6],
          xTicks: [0.2, 1, 5, 20, 100].map(
            (v) => [Math.log10(v), `${v}/wk`] as const,
          ),
          yTicks: [0.5, 2, 10, 50, 250, 1000].map(
            (v) => [Math.log10(v), v >= 1000 ? '1k' : String(v)] as const,
          ),
          crosshair: false,
        },
        ex_in: {
          xl: 'How much & steadily they post (0–100)',
          yl: 'How save-worthy & banger their posts are (0–100)',
          getX: (p: ScatterPoint) => p.ex,
          getY: (p: ScatterPoint) => p.in,
          xDom: [0, 100],
          yDom: [0, 100],
          xTicks: [0, 25, 50, 75, 100].map((v) => [v, `${v}%`] as const),
          yTicks: [0, 25, 50, 75, 100].map((v) => [v, `${v}%`] as const),
          crosshair: true,
        },
        bm_geo: {
          xl: 'Bookmarks per 100 likes',
          yl: 'Typical likes per tweet',
          getX: (p: ScatterPoint) => Math.min(45, p.bm * 100),
          getY: (p: ScatterPoint) => Math.log10(Math.max(p.geo, 0.25)),
          xDom: [-1, 45],
          yDom: [-0.6, 3.6],
          xTicks: [0, 10, 20, 30, 40].map((v) => [v, String(v)] as const),
          yTicks: [0.5, 2, 10, 50, 250, 1000].map(
            (v) => [Math.log10(v), v >= 1000 ? '1k' : String(v)] as const,
          ),
          crosshair: false,
        },
      }[activeAxis]

      const padL = 46
      const padR = 16
      const padT = 16
      const padB = 36
      const cw = W - padL - padR
      const ch = H - padT - padB
      const xMap = (v: number) =>
        padL + ((v - axes.xDom[0]) / (axes.xDom[1] - axes.xDom[0])) * cw
      const yMap = (v: number) =>
        padT + ((axes.yDom[1] - v) / (axes.yDom[1] - axes.yDom[0])) * ch

      ctx.fillStyle = bg
      ctx.fillRect(0, 0, W, H)

      ctx.strokeStyle = gridCol
      ctx.lineWidth = 1
      ctx.font = '11px system-ui, -apple-system, sans-serif'
      ctx.fillStyle = txtCol

      axes.xTicks.forEach(([v, lbl]) => {
        const x = xMap(v)
        ctx.beginPath()
        ctx.moveTo(x, padT)
        ctx.lineTo(x, H - padB)
        ctx.stroke()
        ctx.textAlign = 'center'
        ctx.fillText(lbl, x, H - padB + 15)
      })
      axes.yTicks.forEach(([v, lbl]) => {
        const y = yMap(v)
        ctx.beginPath()
        ctx.moveTo(padL, y)
        ctx.lineTo(W - padR, y)
        ctx.stroke()
        ctx.textAlign = 'right'
        ctx.fillText(lbl, padL - 7, y + 3.5)
      })

      if (axes.crosshair) {
        ctx.save()
        ctx.strokeStyle = txtCol
        ctx.setLineDash([4, 4])
        ctx.beginPath()
        ctx.moveTo(xMap(50), padT)
        ctx.lineTo(xMap(50), H - padB)
        ctx.stroke()
        ctx.beginPath()
        ctx.moveTo(padL, yMap(50))
        ctx.lineTo(W - padR, yMap(50))
        ctx.stroke()
        ctx.restore()
      }

      ctx.font = '600 11.5px system-ui, -apple-system, sans-serif'
      ctx.fillStyle = lblCol
      ctx.textAlign = 'center'
      ctx.fillText(axes.xl, padL + cw / 2, H - 6)
      ctx.save()
      ctx.translate(13, padT + ch / 2)
      ctx.rotate(-Math.PI / 2)
      ctx.fillText(axes.yl, 0, 0)
      ctx.restore()

      const pts: Array<{ p: ScatterPoint; x: number; y: number }> = []
      let selScreen: { p: ScatterPoint; x: number; y: number } | null = null

      for (const p of DATA.scatter) {
        if (caOnly && p.ca !== 1) continue
        const x = xMap(axes.getX(p))
        const y = yMap(axes.getY(p))
        if (
          x < padL - 2 ||
          x > W - padR + 2 ||
          y < padT - 2 ||
          y > H - padB + 2
        )
          continue
        const matchQ = !activeQuad || p.q === activeQuad
        const isSel =
          selectedPt &&
          selectedPt.h === p.h &&
          selectedPt.f === p.f &&
          selectedPt.pw === p.pw
        const r = isSel ? 7 : p.ca === 1 ? 5 : 2.6

        ctx.beginPath()
        ctx.arc(x, y, r, 0, Math.PI * 2)
        ctx.fillStyle = qCol[p.q]
        ctx.globalAlpha = isSel
          ? 1
          : matchQ
            ? p.ca === 1
              ? 0.95
              : 0.42
            : 0.08
        ctx.fill()

        if (p.ca === 1 && matchQ) {
          ctx.lineWidth = 1.4
          ctx.strokeStyle = isDark ? '#18181B' : '#FFFFFF'
          ctx.stroke()
        }
        if (matchQ || isSel) pts.push({ p, x, y })
        if (isSel) selScreen = { p, x, y }
      }
      ctx.globalAlpha = 1
      screenPtsRef.current = pts

      if (selScreen) {
        const { p, x, y } = selScreen
        ctx.beginPath()
        ctx.arc(x, y, 7.5, 0, Math.PI * 2)
        ctx.fillStyle = qCol[p.q]
        ctx.fill()
        ctx.lineWidth = 2.2
        ctx.strokeStyle = isDark ? '#FAFAFA' : '#18181B'
        ctx.stroke()
        if (p.ca === 1 && p.h) {
          ctx.font = '700 12px system-ui, -apple-system, sans-serif'
          const txt = `@${p.h}`
          const tw = ctx.measureText(txt).width + 12
          const lx = x + tw + 14 > W ? x - tw - 10 : x + 10
          const ly = Math.max(padT + 14, y - 10)
          ctx.fillStyle = isDark ? '#FAFAFA' : '#18181B'
          ctx.beginPath()
          ctx.roundRect(lx, ly - 13, tw, 20, 5)
          ctx.fill()
          ctx.fillStyle = isDark ? '#18181B' : '#FAFAFA'
          ctx.textAlign = 'left'
          ctx.fillText(txt, lx + 6, ly + 1)
        }
      }
    }

    draw()
    window.addEventListener('resize', draw)
    return () => window.removeEventListener('resize', draw)
  }, [activeAxis, activeQuad, caOnly, isDark, selectedPt])

  const handleCanvasInteract = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    let best: ScatterPoint | null = null
    let bestD = 18 * 18
    for (const s of screenPtsRef.current) {
      const d = (s.x - mx) ** 2 + (s.y - my) ** 2
      const adj = s.p.ca === 1 ? d * 0.55 : d
      if (adj < bestD) {
        bestD = adj
        best = s.p
      }
    }
    if (best) setSelectedPt(best)
  }

  // Mixed gallery showing all styles aligned with the 2x2 quadrants
  const visibleSchedules = useMemo(() => {
    if (galleryFilter !== 'all') {
      return (DATA.exemplar_cards[galleryFilter] ?? []).map((card) => ({
        archetype: galleryFilter,
        card,
      }))
    }
    const picks: Array<{ archetype: ArchetypeCode; handle: string }> = [
      { archetype: 'wellspring', handle: 'vividvoid' },
      { archetype: 'wellspring', handle: 'LinkofSunshine' },
      { archetype: 'oracle', handle: 'DavidDuvenaud' },
      { archetype: 'oracle', handle: 'sdand' },
      { archetype: 'comet', handle: 'yoltartar' },
      { archetype: 'comet', handle: 'RachelZader' },
      { archetype: 'grinder', handle: 'MattZeitlin' },
      { archetype: 'grinder', handle: 'krishnanrohit' },
    ]
    const out: Array<{ archetype: ArchetypeCode; card: ExemplarCard }> = []
    for (const pick of picks) {
      const found = DATA.exemplar_cards[pick.archetype]?.find(
        (c) => c.handle === pick.handle,
      )
      if (found) out.push({ archetype: pick.archetype, card: found })
    }
    return out
  }, [galleryFilter])

  const visibleTweets = useMemo(() => {
    if (galleryFilter === 'all') return DATA.example_tweets
    return DATA.example_tweets.filter((t) => t.archetype === galleryFilter)
  }, [galleryFilter])

  const topVolRow = DATA.prosp_vol_fixed[DATA.prosp_vol_fixed.length - 1]

  return (
    <div className="space-y-16 pb-20">
      {/* HERO: TITLE + ORIGINAL QUESTION + COMPACT SHORT ANSWER */}
      <header className="space-y-7">
        <div className="space-y-3.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
            Community Archive Data Exploration · 195 Million Tweets · 7,323 TPOT Accounts
          </p>
          <h1
            className="max-w-4xl text-3xl font-semibold leading-tight tracking-tight sm:text-5xl"
            style={SERIF}
          >
            Does Posting Consistently Actually Build Influence on TPOT—or Do You
            Just Need Good Tweets?
          </h1>
          <p className={`max-w-3xl text-base leading-relaxed sm:text-lg ${BODY}`}>
            <strong>Volume really matters, but it isn&apos;t sufficient</strong>
            —and tweet quality explains growth on TPOT far more than in other
            corners of Twitter.
          </p>
        </div>

        {/* Original question rendered as an archive tweet */}
        <div className="max-w-2xl space-y-1.5">
          <p className={`text-[11px] font-semibold uppercase tracking-wider ${MUTED}`}>
            The original question
          </p>
          <div className={`${CARD} overflow-hidden`}>
            <TweetRow
              tweet={ORIGINAL_QUESTION_TWEET}
              showEngagement
              showDate
              showExternalLink
              noClamp
            />
          </div>
        </div>

        {/* Compact, ~1-sentence Short Answers with numbers */}
        <ul className={`max-w-3xl space-y-2 border-l-2 border-emerald-600/80 pl-4 text-sm leading-relaxed sm:text-[15px] ${BODY}`}>
          <li>
            <strong>Volume matters, but isn&apos;t enough:</strong> Typical TPOT
            growth turns positive above <strong>~3–5 posts/week</strong> and
            climbs to <strong>+22%</strong> at 50+/wk—yet high-volume low-signal
            posters shrink <strong>−42%</strong>.
          </li>
          <li>
            <strong>Quality matters more on TPOT than elsewhere:</strong> Tweet
            quality explains up to <strong>60%</strong> of predictable follower
            count in TPOT subcultures, vs. <strong>30%</strong> in Indie Hackers
            (where steadiness leads at 43%) and <strong>31%</strong> in Ethereum
            (volume leads at 37%).
          </li>
          <li>
            <strong>Reaching the top takes both:</strong>{' '}
            <strong>73%</strong> of 10k+ TPOT accounts and{' '}
            <strong>80%</strong> of the most-quoted voices combine steady
            volume with save-worthy posts—and high-bookmark accounts lose{' '}
            <strong>0%</strong> reach after 2+ months off (vs.{' '}
            <strong>−13.5%</strong> for low-bookmark accounts).
          </li>
        </ul>

        {/* FIGURE 1: SINGLE SHAREABLE SUMMARY SLIDE */}
        <figure
          aria-label="Figure 1: Summary slide of posting frequency, pacing and quality, TPOT posting styles, and community comparison"
          className="overflow-hidden rounded-2xl border border-zinc-300/90 bg-white shadow-sm dark:border-[#2e2e36] dark:bg-[#141417]"
        >
          {/* Slide Header */}
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-zinc-200 px-5 py-4 dark:border-[#26262a] sm:px-6">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest text-emerald-700 dark:text-emerald-400">
                Figure 1 · Overview
              </p>
              <h2
                className="mt-0.5 text-xl font-semibold tracking-tight sm:text-2xl"
                style={SERIF}
              >
                Volume Opens the Door—Quality &amp; Pacing Decide Who Grows on TPOT
              </h2>
            </div>
            <span className={`text-[11px] ${MUTED}`}>
              195M tweets · 7,323 TPOT accounts · 2023–2026
            </span>
          </div>

          {/* Slide 2x2 Body */}
          <div className="grid grid-cols-1 divide-y divide-zinc-200 dark:divide-[#26262a] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
            {/* LEFT COLUMN: Top-Left (Frequency) + Bottom-Left (Same Volume) */}
            <div className="divide-y divide-zinc-200 dark:divide-[#26262a]">
              {/* Panel A: Frequency vs Growth */}
              <div className="p-5 sm:p-6">
                <div className="mb-2 flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-bold">
                    1. Posting more connects strongly to growth
                  </h3>
                  <span className={`text-[11px] ${MUTED}`}>
                    Median 6-mo change
                  </span>
                </div>
                <svg viewBox="0 0 420 155" className="block h-auto w-full">
                  {[-15, 0, 15, 25].map((g) => {
                    const yy = 18 + (108 * (27 - g)) / 46
                    return (
                      <g key={g}>
                        <line
                          x1={32}
                          x2={410}
                          y1={yy}
                          y2={yy}
                          stroke={
                            g === 0
                              ? isDark
                                ? '#A1A1AA'
                                : '#3F3F46'
                              : isDark
                                ? '#27272A'
                                : '#E4E4E7'
                          }
                          strokeWidth={g === 0 ? 1.2 : 0.7}
                        />
                        <text
                          x={27}
                          y={yy + 3.5}
                          textAnchor="end"
                          fontSize="9.5"
                          fill={isDark ? '#A1A1AA' : '#52525B'}
                        >
                          {g > 0 ? `+${g}%` : `${g}%`}
                        </text>
                      </g>
                    )
                  })}
                  <line
                    x1={32 + ((410 - 32) * 3) / 8}
                    x2={32 + ((410 - 32) * 3) / 8}
                    y1={16}
                    y2={126}
                    stroke={C_CONS}
                    strokeDasharray="3,3"
                    strokeWidth={1.2}
                  />
                  <text
                    x={37 + ((410 - 32) * 3) / 8}
                    y={27}
                    fontSize="9.5"
                    fontWeight={700}
                    fill={isDark ? '#FBBF24' : '#B45309'}
                  >
                    Flips positive ~3/wk
                  </text>
                  {DATA.cadence_curve.map((r, idx) => {
                    const gw = (410 - 32) / DATA.cadence_curve.length
                    const bw = gw * 0.62
                    const cx = 32 + gw * (idx + 0.5)
                    const yS = (v: number) => 18 + (108 * (27 - v)) / 46
                    const y0 = yS(0)
                    const v = r.med_growth_pct
                    const yTop = v >= 0 ? yS(v) : y0
                    const bh = Math.max(2, Math.abs(yS(v) - y0))
                    const ty = v >= 0 ? yTop - 4 : yTop + bh + 10
                    const lbls = ['<1', '~1', '1.5–3', '3–6', '6–12', '12–25', '25–50', '50+']
                    return (
                      <g key={r.bin}>
                        <rect
                          x={cx - bw / 2}
                          y={yTop}
                          width={bw}
                          height={bh}
                          rx={2.5}
                          fill={v >= 0 ? C_INS : C_CORAL}
                          opacity={0.92}
                        />
                        <text
                          x={cx}
                          y={ty}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontWeight={700}
                          fill={isDark ? '#E4E4E7' : '#18181B'}
                        >
                          {v > 0 ? `+${Math.round(v)}%` : `${Math.round(v)}%`}
                        </text>
                        <text
                          x={cx}
                          y={146}
                          textAnchor="middle"
                          fontSize="9.5"
                          fill={isDark ? '#A1A1AA' : '#52525B'}
                        >
                          {lbls[idx]}
                        </text>
                      </g>
                    )
                  })}
                </svg>
                <p className={`mt-1 text-[11.5px] ${MUTED}`}>
                  5 posts/wk is already positive (+4%); growth keeps climbing
                  through 25–50/wk (+20%) and 50+/wk (+22%).
                </p>
              </div>

              {/* Panel B: Same Volume (10+/wk), Opposite Fates */}
              <div className="p-5 sm:p-6">
                <div className="mb-3 flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-bold">
                    2. …but volume alone fails without pacing &amp; quality
                  </h3>
                  <span className={`text-[11px] ${MUTED}`}>
                    At 10+ tweets/wk (2-yr growth)
                  </span>
                </div>
                <div className="space-y-3 text-xs">
                  {[
                    {
                      label: 'Steady pacing (top 25%)',
                      val: topVolRow.cons_pct,
                      col: C_INS,
                    },
                    {
                      label: 'Bursty binges (bottom 25%)',
                      val: topVolRow.burst_pct,
                      col: C_CORAL,
                    },
                    {
                      label: 'Save-worthy posts (top 25%)',
                      val: topVolRow.hi_ins_pct,
                      col: C_INS,
                    },
                    {
                      label: 'Low-signal filler (bottom 25%)',
                      val: topVolRow.lo_ins_pct,
                      col: C_CORAL,
                    },
                  ].map((row) => {
                    // Diverging bar centered at 50% (range -50% to +50%)
                    const pct = Math.min(48, (Math.abs(row.val) / 50) * 48)
                    const isPos = row.val >= 0
                    return (
                      <div
                        key={row.label}
                        className="grid grid-cols-[165px_1fr_44px] items-center gap-2.5"
                      >
                        <span className="truncate font-medium text-zinc-700 dark:text-zinc-300">
                          {row.label}
                        </span>
                        <div className="relative h-4 rounded bg-zinc-100 dark:bg-zinc-900">
                          <div className="absolute bottom-0 left-1/2 top-0 w-px bg-zinc-400 dark:bg-zinc-600" />
                          <div
                            className="absolute bottom-0.5 top-0.5 rounded-sm"
                            style={{
                              backgroundColor: row.col,
                              left: isPos ? '50%' : `${50 - pct}%`,
                              width: `${Math.max(2, pct)}%`,
                            }}
                          />
                        </div>
                        <span
                          className="text-right font-bold tabular-nums"
                          style={{ color: row.col }}
                        >
                          {row.val > 0
                            ? `+${Math.round(row.val)}%`
                            : `${Math.round(row.val)}%`}
                        </span>
                      </div>
                    )
                  })}
                </div>
                <p className={`mt-3 text-[11.5px] ${MUTED}`}>
                  Among heavy posters (10+/wk), steady beats bursty by 52 points
                  and low-signal grinding actively shrinks your reach (−42%).
                </p>
              </div>
            </div>

            {/* RIGHT COLUMN: Top-Right (2x2 + Mini Barcodes) + Bottom-Right (TPOT vs Other Corners) */}
            <div className="divide-y divide-zinc-200 dark:divide-[#26262a]">
              {/* Panel C: 2x2 + Mini Posting Styles */}
              <div className="p-5 sm:p-6">
                <div className="mb-2.5 flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-bold">
                    3. The 4 TPOT posting styles (2×2 &amp; 2-yr rhythms)
                  </h3>
                  <span className={`text-[11px] ${MUTED}`}>
                    Share of 10k+ · 2.5-yr growth
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {/* Top-Left: Rare Snipers */}
                  <div className="rounded-lg border border-purple-300/70 bg-purple-50/50 p-2.5 dark:border-purple-500/30 dark:bg-purple-950/20">
                    <div className="flex items-baseline justify-between gap-1">
                      <span
                        className="text-xs font-bold"
                        style={{ color: C_PURPLE }}
                      >
                        Rare Snipers
                      </span>
                      <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                        +4%
                      </span>
                    </div>
                    <div className={`mb-1.5 text-[10.5px] ${MUTED}`}>
                      11% of 10k+ · Low vol, high qual
                    </div>
                    <MiniBarcode
                      weeks={slideBarcodes.oracle}
                      color={C_PURPLE}
                      isDark={isDark}
                    />
                  </div>

                  {/* Top-Right: Consistent Wellsprings */}
                  <div className="rounded-lg border border-emerald-300/80 bg-emerald-50/60 p-2.5 dark:border-emerald-500/35 dark:bg-emerald-950/25">
                    <div className="flex items-baseline justify-between gap-1">
                      <span
                        className="text-xs font-bold"
                        style={{ color: C_INS }}
                      >
                        Consistent Wellsprings
                      </span>
                      <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                        +7%
                      </span>
                    </div>
                    <div className={`mb-1.5 text-[10.5px] ${MUTED}`}>
                      <strong>73% of 10k+</strong> · Steady + high qual
                    </div>
                    <MiniBarcode
                      weeks={slideBarcodes.wellspring}
                      color={C_INS}
                      isDark={isDark}
                    />
                  </div>

                  {/* Bottom-Left: Quiet / Casual */}
                  <div className="rounded-lg border border-zinc-300/70 bg-zinc-100/60 p-2.5 dark:border-zinc-700/60 dark:bg-zinc-900/40">
                    <div className="flex items-baseline justify-between gap-1">
                      <span className="text-xs font-bold text-zinc-600 dark:text-zinc-400">
                        Quiet / Casual
                      </span>
                      <span className="text-[11px] font-bold text-rose-500">
                        −15%
                      </span>
                    </div>
                    <div className={`text-[10.5px] ${MUTED}`}>
                      2% of 10k+ · Low vol, low signal
                    </div>
                  </div>

                  {/* Bottom-Right: Volume Grinders */}
                  <div className="rounded-lg border border-amber-300/70 bg-amber-50/50 p-2.5 dark:border-amber-500/30 dark:bg-amber-950/20">
                    <div className="flex items-baseline justify-between gap-1">
                      <span
                        className="text-xs font-bold"
                        style={{ color: C_CONS }}
                      >
                        Volume Grinders
                      </span>
                      <span className="text-[11px] font-bold text-rose-500">
                        −18%
                      </span>
                    </div>
                    <div className={`mb-1.5 text-[10.5px] ${MUTED}`}>
                      15% of 10k+ · High vol, low signal
                    </div>
                    <MiniBarcode
                      weeks={slideBarcodes.grinder}
                      color={C_CONS}
                      isDark={isDark}
                    />
                  </div>
                </div>
              </div>

              {/* Panel D: TPOT vs Other Corners of Twitter */}
              <div className="p-5 sm:p-6">
                <div className="mb-2.5 flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-bold">
                    4. TPOT rewards tweet quality more than other corners of X
                  </h3>
                  <span className={`text-[11px] ${MUTED}`}>
                    Share predicting followers
                  </span>
                </div>
                <div className="space-y-2 text-xs">
                  {slideRegions.map((r) => {
                    const isT = TPOT_REGS.has(r.region)
                    const otherWinner =
                      !isT && r.cons_share > r.ins_share
                        ? `steadiness ${Math.round(r.cons_share)}%`
                        : !isT && r.exp_share > r.ins_share
                          ? `volume ${Math.round(r.exp_share)}%`
                          : null
                    return (
                      <div
                        key={r.region}
                        className="grid grid-cols-[140px_1fr_36px] items-center gap-2"
                      >
                        <span
                          className={`truncate ${
                            isT
                              ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                              : 'text-zinc-600 dark:text-zinc-400'
                          }`}
                        >
                          {isT ? '★ ' : ''}
                          {r.region}
                        </span>
                        <div className="flex items-center gap-2">
                          <div className="h-3 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-900">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${(r.ins_share / 65) * 100}%`,
                                backgroundColor: isT
                                  ? C_INS
                                  : isDark
                                    ? '#52525B'
                                    : '#A1A1AA',
                              }}
                            />
                          </div>
                          {otherWinner ? (
                            <span
                              className={`hidden whitespace-nowrap text-[10px] sm:inline ${MUTED}`}
                            >
                              ({otherWinner})
                            </span>
                          ) : null}
                        </div>
                        <span
                          className={`text-right font-bold tabular-nums ${
                            isT
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {Math.round(r.ins_share)}%
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Slide Footer */}
          <figcaption className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50/80 px-5 py-2.5 text-[11px] text-zinc-500 dark:border-[#26262a] dark:bg-[#111114] dark:text-[#8f8f9d] sm:px-6">
            <span>
              community-archive.org/unlisted/posting-consistency · Unvetted
              AI-assisted draft from Community Archive data
            </span>
            <span>Scroll below for full charts, break recovery &amp; real examples ↓</span>
          </figcaption>
        </figure>
      </header>

      {/* PART 1: HOW OFTEN DO YOU NEED TO POST TO GROW? (CLEAREST FIRST DEEP-DIVE) */}
      <section className="space-y-5">
        <div className="space-y-2">
          <p className={`text-xs font-bold uppercase tracking-wider ${MUTED}`}>
            Part 1 · Posting Frequency
          </p>
          <h2 className="text-2xl font-semibold sm:text-3xl" style={SERIF}>
            How Often Do You Need to Post to Grow?
          </h2>
          <p className={`max-w-3xl text-sm leading-relaxed sm:text-[15px] ${BODY}`}>
            Start with the simplest question: does posting more actually track
            with growing your audience on TPOT? Yes—quite strongly. Using each
            account&apos;s typical likes per tweet as a proxy for historical
            audience size across 36,780 half-year periods on TPOT, median growth
            rises steadily across every frequency tier.
          </p>
        </div>

        <div className={`${CARD} p-5 sm:p-6`}>
          <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-[1.35fr_0.9fr]">
            <div>
              <p className={`mb-3 text-xs sm:text-sm ${MUTED}`}>
                Median 6-month audience change on TPOT by main-feed tweets per
                week.
              </p>
              <svg viewBox="0 0 540 278" className="block h-auto w-full">
                {[-15, -10, -5, 0, 5, 10, 15, 20, 25].map((g) => {
                  const yy = 22 + (210 * (27 - g)) / 46
                  return (
                    <g key={g}>
                      <line
                        x1={46}
                        x2={528}
                        y1={yy}
                        y2={yy}
                        stroke={
                          g === 0
                            ? isDark
                              ? '#71717A'
                              : '#3F3F46'
                            : isDark
                              ? '#27272A'
                              : '#E4E4E7'
                        }
                        strokeWidth={g === 0 ? 1.3 : 0.7}
                      />
                      {(g % 10 === 0 || g === -15 || g === 25) && (
                        <text
                          x={40}
                          y={yy + 4}
                          textAnchor="end"
                          fontSize="10.5"
                          fill={isDark ? '#A1A1AA' : '#52525B'}
                        >
                          {g > 0 ? `+${g}%` : `${g}%`}
                        </text>
                      )}
                    </g>
                  )
                })}
                <line
                  x1={46 + ((528 - 46) * 3) / 8}
                  x2={46 + ((528 - 46) * 3) / 8}
                  y1={22}
                  y2={232}
                  stroke={C_CONS}
                  strokeDasharray="4,3"
                  strokeWidth={1.4}
                />
                <text
                  x={52 + ((528 - 46) * 3) / 8}
                  y={36}
                  fontSize="11"
                  fontWeight={700}
                  fill={isDark ? '#FBBF24' : '#B45309'}
                >
                  Turns positive: ~3+ posts/wk
                </text>
                {DATA.cadence_curve.map((r, idx) => {
                  const gw = (528 - 46) / DATA.cadence_curve.length
                  const bw = gw * 0.62
                  const cx = 46 + gw * (idx + 0.5)
                  const yS = (v: number) => 22 + (210 * (27 - v)) / 46
                  const y0 = yS(0)
                  const v = r.med_growth_pct
                  const yTop = v >= 0 ? yS(v) : y0
                  const bh = Math.max(2, Math.abs(yS(v) - y0))
                  const ty = v >= 0 ? yTop - 5 : yTop + bh + 12
                  const shortLbls = [
                    '<1',
                    '~1',
                    '1.5–3',
                    '3–6',
                    '6–12',
                    '12–25',
                    '25–50',
                    '50+',
                  ]
                  return (
                    <g key={r.bin}>
                      <rect
                        x={cx - bw / 2}
                        y={yTop}
                        width={bw}
                        height={bh}
                        rx={3}
                        fill={v >= 0 ? C_INS : C_CORAL}
                        opacity={0.9}
                      />
                      <text
                        x={cx}
                        y={ty}
                        textAnchor="middle"
                        fontSize="10.5"
                        fontWeight={700}
                        fill={isDark ? '#E4E4E7' : '#18181B'}
                      >
                        {v > 0 ? `+${Math.round(v)}%` : `${Math.round(v)}%`}
                      </text>
                      <text
                        x={cx}
                        y={252}
                        textAnchor="middle"
                        fontSize="10.5"
                        fill={isDark ? '#D4D4D8' : '#3F3F46'}
                      >
                        {shortLbls[idx]}
                      </text>
                    </g>
                  )
                })}
                <text
                  x={287}
                  y={270}
                  textAnchor="middle"
                  fontSize="11"
                  fill={isDark ? '#A1A1AA' : '#71717A'}
                >
                  Main-feed tweets per week
                </text>
              </svg>
            </div>

            <div className={`space-y-4 text-sm leading-relaxed ${BODY}`}>
              <p>
                <strong>Five posts a week is already a clear inflection point.</strong>{' '}
                Below ~3 main-feed tweets a week, typical accounts slowly drift
                down. Once you cross 3–6 posts/week, median 6-month growth flips
                positive (+4%).
              </p>
              <p>
                <strong>And growth keeps climbing past 25–50 and 50+ posts/week.</strong>{' '}
                25–50 tweets a week (~5 a day) is already heavy posting, yet
                median growth rises to <strong>+20%</strong>—and reaches{' '}
                <strong>+22%</strong> above 50 posts/week.
              </p>
              <p className={`text-xs sm:text-[13px] ${MUTED}`}>
                <strong>Replies help too:</strong> Being active in replies
                tracks with TPOT audience growth just as strongly as main-feed
                posts, and strongly predicts getting quoted by other TPOT
                accounts.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* PART 2: SAME NUMBER OF TWEETS, VERY DIFFERENT OUTCOMES */}
      <section className="space-y-5">
        <div className="space-y-2">
          <p className={`text-xs font-bold uppercase tracking-wider ${MUTED}`}>
            Part 2 · Why Volume Alone Isn&apos;t Enough
          </p>
          <h2 className="text-2xl font-semibold sm:text-3xl" style={SERIF}>
            Same Number of Tweets, Very Different Outcomes
          </h2>
          <p className={`max-w-3xl text-sm leading-relaxed sm:text-[15px] ${BODY}`}>
            If you only looked at Part 1, you might think &ldquo;just tweet
            more.&rdquo; But when we hold total tweets fixed over 18 months and
            track who actually grew from 2023 to 2026, two things flip the
            outcome completely: <strong>being steady beats being bursty</strong>
            , and <strong>being save-worthy grows while low-signal posts
            actively shrink your audience</strong>.
          </p>
        </div>

        {/* Concise definitions of the 4 labels */}
        <div className="grid grid-cols-1 gap-3 rounded-lg border border-zinc-200/90 bg-zinc-50/70 p-4 text-xs leading-relaxed text-zinc-700 dark:border-[#26262a] dark:bg-[#18181b]/70 dark:text-zinc-300 sm:grid-cols-2 sm:text-[13px]">
          <div>
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">
              How Steady vs. Bursty are defined:
            </span>{' '}
            Within each volume bucket, the{' '}
            <strong>steadiest 25%</strong> (even weekly posting with few gaps)
            vs. the <strong>burstiest 25%</strong> (the same tweet count
            clumped into spikes and silences).
          </div>
          <div>
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">
              How Save-worthy vs. Low-signal are defined:
            </span>{' '}
            Within each volume bucket, the <strong>top 25%</strong> vs.{' '}
            <strong>bottom 25%</strong> on a follower-size-free quality score
            combining <em>bookmarks per like</em>, <em>retweets per like</em>,{' '}
            <em>long-post share</em>, and <em>median tweet length</em>.
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <VolumeFixedComparisonChart
            title="At the same volume, steady beats bursty"
            subtitle="Median 2-year audience growth: steadiest 25% vs. burstiest 25% posting the same total tweets."
            goodLabel="Steady pacing"
            badLabel="Bursty binges"
            goodColor={C_EXP}
            badColor={C_CORAL}
            rows={DATA.prosp_vol_fixed.map((r) => ({
              bin: r.bin,
              n: r.n,
              good: r.cons_pct,
              bad: r.burst_pct,
            }))}
            isDark={isDark}
          />
          <VolumeFixedComparisonChart
            title="At the same volume, save-worthy grows—low-signal shrinks"
            subtitle="Median 2-year audience growth: top 25% vs. bottom 25% on saves, shares, and post depth."
            goodLabel="Save-worthy posts"
            badLabel="Low-signal filler"
            goodColor={C_INS}
            badColor={C_CORAL}
            rows={DATA.prosp_vol_fixed.map((r) => ({
              bin: r.bin,
              n: r.n,
              good: r.hi_ins_pct,
              bad: r.lo_ins_pct,
            }))}
            isDark={isDark}
          />
        </div>

        <p className={`max-w-3xl text-xs leading-relaxed sm:text-sm ${MUTED}`}>
          Look at the rightmost bucket (<strong>10+ tweets/week</strong>): among
          heavy posters, steady accounts grew <strong>+34%</strong> while bursty
          accounts shrank <strong>−18%</strong>—and low-signal grinders crashed{' '}
          <strong>−42%</strong>. On the flip side, even at less than 1 post a
          week, save-worthy accounts still grew <strong>+25%</strong>.
        </p>
      </section>

      {/* PART 3: THE 2x2 + SCATTER MAP + REAL 2-YEAR POSTING STYLES */}
      <section className="space-y-6">
        <div className="space-y-2">
          <p className={`text-xs font-bold uppercase tracking-wider ${MUTED}`}>
            Part 3 · The 4 TPOT Posting Styles
          </p>
          <h2 className="text-2xl font-semibold sm:text-3xl" style={SERIF}>
            Where Every TPOT Account Lands—and What Their Schedules Look Like
          </h2>
          <p className={`max-w-3xl text-sm leading-relaxed sm:text-[15px] ${BODY}`}>
            Splitting TPOT accounts by <strong>volume &amp; steadiness</strong>{' '}
            vs. <strong>tweet quality</strong> gives four clear groups.{' '}
            <strong>Consistent Wellsprings</strong> cluster near the top and
            account for <strong>73% of 10k+ TPOT accounts</strong>, while{' '}
            <strong>Rare Snipers</strong> span the entire vertical range—from
            tiny accounts all the way up to major voices.
          </p>
          <p className={`max-w-3xl text-xs leading-relaxed sm:text-[13px] ${MUTED}`}>
            <strong>Why only 24 dots show usernames:</strong> Only our 24
            featured <strong>opted-in Community Archive members</strong> (larger
            ringed dots) display handles, both to protect non-members&apos;
            privacy and to keep the full member list out of a static page. All
            other ~1,150 plotted TPOT accounts remain anonymous dots.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className={`${CARD} p-5 sm:p-6`}>
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-semibold">The 2×2 on TPOT</h3>
                <p className={`text-xs ${MUTED}`}>
                  7,028 active TPOT accounts (2024–2026) · click any box to
                  highlight it on the plot.
                </p>
              </div>
              {activeQuad ? (
                <button
                  type="button"
                  onClick={() => {
                    setActiveQuad(null)
                    setSelectedPt(null)
                  }}
                  className="rounded-full border border-zinc-200 bg-zinc-100 px-3 py-1 text-xs font-semibold dark:border-zinc-700 dark:bg-zinc-800"
                >
                  Show all
                </button>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {quadMeta.map((q) => {
                const isSel = activeQuad === q.code
                return (
                  <button
                    key={q.code}
                    type="button"
                    onClick={() => setActiveQuad(isSel ? null : q.code)}
                    className={`rounded-xl border-2 p-3.5 text-left transition-all hover:-translate-y-0.5 ${q.boxCls} ${
                      isSel ? 'ring-2 ring-zinc-900 dark:ring-white' : ''
                    }`}
                  >
                    <div className="text-sm font-bold" style={{ color: q.col }}>
                      {q.title}
                    </div>
                    <div className={`mb-2 text-[11.5px] ${MUTED}`}>
                      {q.sub} · {fmtInt(q.stat.n)} accounts
                    </div>
                    <div className="space-y-0.5 text-xs">
                      <div className="flex justify-between">
                        <span className={MUTED}>Typical followers</span>
                        <span className="font-semibold tabular-nums">
                          {fmtInt(q.stat.med_followers)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className={MUTED}>Typical likes / post</span>
                        <span className="font-semibold tabular-nums">
                          {q.stat.med_geomean.toFixed(1)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className={MUTED}>Share of 10k+ TPOT</span>
                        <span className="font-semibold tabular-nums">
                          {Math.round(q.stat.share_of_10k_pct)}%
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className={MUTED}>Share of Top-10% quoted</span>
                        <span className="font-semibold tabular-nums">
                          {Math.round(q.stat.share_of_top10_infl_pct)}%
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className={MUTED}>2.5-year growth</span>
                        <span
                          className={`font-bold tabular-nums ${
                            q.prosp.med_df_pct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {fmtPct(q.prosp.med_df_pct, 1)}
                        </span>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <div className={`${CARD} p-5 sm:p-6`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <PillGroup
                value={activeAxis}
                onChange={setActiveAxis}
                options={[
                  { value: 'pw_geo', label: 'Tweets/wk vs. Likes' },
                  { value: 'ex_in', label: 'The 2×2 Map' },
                  { value: 'bm_geo', label: 'Bookmarks vs. Likes' },
                ]}
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300">
                <input
                  type="checkbox"
                  checked={caOnly}
                  onChange={(e) => setCaOnly(e.target.checked)}
                />
                24 named CA accounts only
              </label>
            </div>

            <canvas
              ref={canvasRef}
              onClick={handleCanvasInteract}
              onMouseMove={(e) => {
                if (e.buttons === 1) handleCanvasInteract(e)
              }}
              className="block h-[390px] w-full cursor-crosshair rounded-lg border border-zinc-200 dark:border-[#26262a]"
            />

            <div className="mt-3 flex min-h-[62px] flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-[#26262a] dark:bg-[#141417]">
              {selectedPt ? (
                <>
                  <div>
                    <div className="font-semibold">
                      {selectedPt.ca === 1 ? (
                        <Link
                          href={`/user/${encodeURIComponent(selectedPt.h)}`}
                          className="text-sm text-brand hover:underline"
                        >
                          @{selectedPt.h}
                        </Link>
                      ) : (
                        <span>Anonymous TPOT account</span>
                      )}
                    </div>
                    <div className={MUTED}>
                      Active {selectedPt.wks}/104 wks · Longest break:{' '}
                      {selectedPt.gap}d
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-3.5 tabular-nums">
                    <div>
                      <div className="font-bold">{fmtInt(selectedPt.f)}</div>
                      <div className={`text-[10.5px] ${MUTED}`}>Followers</div>
                    </div>
                    <div>
                      <div className="font-bold">
                        {selectedPt.pw.toFixed(1)}/wk
                      </div>
                      <div className={`text-[10.5px] ${MUTED}`}>Tweets</div>
                    </div>
                    <div>
                      <div className="font-bold">
                        {selectedPt.geo.toFixed(1)}
                      </div>
                      <div className={`text-[10.5px] ${MUTED}`}>
                        Typical likes
                      </div>
                    </div>
                    <div>
                      <div className="font-bold">{selectedPt.caq}</div>
                      <div className={`text-[10.5px] ${MUTED}`}>CA quoters</div>
                    </div>
                    <div>
                      <div className="font-bold">
                        {Math.round(selectedPt.bm * 100)}
                      </div>
                      <div className={`text-[10.5px] ${MUTED}`}>Saves/100</div>
                    </div>
                  </div>
                </>
              ) : (
                <span className={MUTED}>
                  Click any dot on the chart to inspect its posting cadence,
                  typical likes, and bookmark rate.
                </span>
              )}
            </div>
          </div>
        </div>

        {/* 2-Year Weekly Schedules & Example Tweets — aligned with the 2x2 colors/labels */}
        <div className="space-y-4 pt-2">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold">
                Real 2-year weekly posting schedules (Aug 2024 – Aug 2026)
              </h3>
              <p className={`mt-0.5 text-xs sm:text-sm ${MUTED}`}>
                Opted-in Community Archive members from the 2×2 above, labeled
                with their posting style. (<em>Rare Sniper · Bursty</em> shows
                high-quality accounts that take 3–5 month breaks and still land
                strong when they return.)
              </p>
            </div>
            <PillGroup
              value={galleryFilter}
              onChange={setGalleryFilter}
              options={[
                { value: 'all', label: 'All styles (mixed)' },
                { value: 'wellspring', label: 'Consistent Wellsprings' },
                { value: 'oracle', label: 'Rare Snipers' },
                { value: 'comet', label: 'Rare Snipers · Bursty' },
                { value: 'grinder', label: 'Volume Grinders' },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {visibleSchedules.map(({ archetype, card: c }) => {
              const style = STYLE_META[archetype]
              const maxW = Math.max(1, ...c.weeks)
              return (
                <div key={`${archetype}-${c.handle}`} className={`${CARD} p-4`}>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${style.pillCls}`}
                    >
                      {style.label}
                    </span>
                    <span className={`text-[11px] font-medium ${MUTED}`}>
                      {fmtInt(c.followers)} flw
                    </span>
                  </div>
                  <Link
                    href={`/user/${encodeURIComponent(c.handle)}`}
                    className="text-sm font-bold hover:text-brand hover:underline"
                  >
                    @{c.handle}
                  </Link>
                  <div className={`mb-2.5 mt-0.5 text-[11px] ${MUTED}`}>
                    Active {c.active_wks}/104 wks · Max break: {c.max_gap_d}d
                  </div>
                  <svg
                    viewBox="0 0 320 44"
                    className="block h-11 w-full rounded-md border border-zinc-200 bg-zinc-50 dark:border-[#26262a] dark:bg-[#141417]"
                  >
                    {c.weeks.map((cnt, i) => {
                      const bw = 320 / 104
                      const h =
                        cnt > 0
                          ? Math.max(3, (Math.sqrt(cnt) / Math.sqrt(maxW)) * 38)
                          : 1.5
                      return (
                        <rect
                          key={i}
                          x={i * bw}
                          y={44 - h}
                          width={Math.max(1.6, bw - 0.7)}
                          height={h}
                          fill={
                            cnt > 0
                              ? style.color
                              : isDark
                                ? '#27272A'
                                : '#E4E4E7'
                          }
                          opacity={cnt > 0 ? 0.92 : 0.7}
                        >
                          <title>{`Week ${i + 1}/104: ${cnt} main-feed tweets`}</title>
                        </rect>
                      )
                    })}
                  </svg>
                  <div
                    className={`mt-1 flex justify-between text-[10px] ${MUTED}`}
                  >
                    <span>Aug 2024</span>
                    <span>Aug 2025</span>
                    <span>Aug 2026</span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-xs">
                    <div className="rounded bg-zinc-100/90 px-2 py-1.5 dark:bg-zinc-900">
                      <div className="font-bold tabular-nums">
                        {c.posts_per_wk.toFixed(1)}/wk
                      </div>
                      <div className={`text-[10px] ${MUTED}`}>Tweets</div>
                    </div>
                    <div className="rounded bg-zinc-100/90 px-2 py-1.5 dark:bg-zinc-900">
                      <div className="font-bold tabular-nums">
                        {Math.round(c.geomean)}
                      </div>
                      <div className={`text-[10px] ${MUTED}`}>Likes</div>
                    </div>
                    <div className="rounded bg-zinc-100/90 px-2 py-1.5 dark:bg-zinc-900">
                      <div className="font-bold tabular-nums">
                        {c.ca_quoters}
                      </div>
                      <div className={`text-[10px] ${MUTED}`}>Quoters</div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Native Archive Tweets */}
        <div className="space-y-3 pt-2">
          <h3 className="text-lg font-semibold">Example tweets</h3>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {visibleTweets.map((item) => {
              const style = STYLE_META[item.archetype]
              return (
                <div key={item.tweet.id} className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${style.pillCls}`}
                      >
                        {style.label}
                      </span>
                      <span className={MUTED}>{item.badge}</span>
                    </div>
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                      <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                      {fmtInt(item.bookmarks)} saves ({item.savesPer100Likes}/100
                      likes)
                    </span>
                  </div>
                  <div className={`${CARD} overflow-hidden`}>
                    <TweetRow
                      tweet={item.tweet}
                      showEngagement
                      showDate
                      showExternalLink
                      noClamp
                    />
                  </div>
                  <p className={`px-1 text-xs leading-relaxed ${MUTED}`}>
                    {item.caption}
                  </p>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* PART 4: THE DISAPPEARING TEST (FULLY EXPOSITORY) */}
      <section className="space-y-6">
        <div className="space-y-2">
          <p className={`text-xs font-bold uppercase tracking-wider ${MUTED}`}>
            Part 4 · The Disappearing Test
          </p>
          <h2 className="text-2xl font-semibold sm:text-3xl" style={SERIF}>
            What Happens If You Log Off for 2+ Months?
          </h2>
          <p className={`max-w-3xl text-sm leading-relaxed sm:text-[15px] ${BODY}`}>
            Most people who step away from Twitter feel a real drop in exposure
            when they come back—and across{' '}
            <strong>27,763 real breaks</strong> (including 2,800 on TPOT),
            recovery after a long break is slow and bigger accounts take the
            hardest hit. The surprise is <em>who</em> avoids the penalty.
          </p>
        </div>

        {/* 4A: Recovery trajectory over months */}
        <div className={`${CARD} p-5 sm:p-6`}>
          <h3 className="text-lg font-semibold">
            1. After a Long Break, Reach Takes Months to Rebuild
          </h3>
          <p className={`mb-4 mt-1 max-w-3xl text-xs leading-relaxed sm:text-sm ${MUTED}`}>
            Change in typical likes per tweet after returning from a break,
            compared against continuously active accounts over the same calendar
            months.
          </p>
          <svg
            viewBox="0 0 840 315"
            className="mx-auto block h-auto w-full max-w-[860px]"
          >
            {[-20, -15, -10, -5, 0, 5, 10].map((g) => {
              const yy = 24 + (242 * (12 - g)) / 34
              return (
                <g key={g}>
                  <line
                    x1={52}
                    x2={645}
                    y1={yy}
                    y2={yy}
                    stroke={
                      g === 0
                        ? isDark
                          ? '#71717A'
                          : '#3F3F46'
                        : isDark
                          ? '#27272A'
                          : '#E4E4E7'
                    }
                    strokeWidth={g === 0 ? 1.3 : 0.8}
                  />
                  <text
                    x={44}
                    y={yy + 4}
                    textAnchor="end"
                    fontSize="11"
                    fill={isDark ? '#A1A1AA' : '#52525B'}
                  >
                    {g > 0 ? `+${g}%` : `${g}%`}
                  </text>
                </g>
              )
            })}
            {[
              'Before break',
              'First 2 wks',
              'First month',
              'Months 2–3',
              'Months 4–6',
            ].map((lbl, i) => (
              <text
                key={lbl}
                x={52 + ((645 - 52) * i) / 4}
                y={298}
                textAnchor="middle"
                fontSize="11.5"
                fontWeight={600}
                fill={isDark ? '#D4D4D8' : '#3F3F46'}
              >
                {lbl}
              </text>
            ))}
            {[
              ...DATA.hiatus['Core TPOT'].map((r, idx) => ({
                name: `TPOT · ${r.bin.split(' (')[0]} (${fmtInt(r.n)})`,
                pts: [
                  0,
                  r.d0_14_pct,
                  r.d0_30_pct,
                  r.d30_90_pct,
                  r.d90_180_pct ?? r.d30_90_pct,
                ],
                col: [C_EXP, C_CONS, '#C96D4A', C_CORAL][idx],
                dash: '',
              })),
              (() => {
                const last = DATA.hiatus.All[DATA.hiatus.All.length - 1]
                return {
                  name: `Rest of X · 9+ mo (${fmtInt(last.n)})`,
                  pts: [
                    0,
                    last.d0_14_pct,
                    last.d0_30_pct,
                    last.d30_90_pct,
                    last.d90_180_pct ?? last.d30_90_pct,
                  ],
                  col: isDark ? '#9CA3AF' : '#52525B',
                  dash: '5,4',
                }
              })(),
            ].map((s, si) => {
              const xS = (i: number) => 52 + ((645 - 52) * i) / 4
              const yS = (v: number) => 24 + (242 * (12 - v)) / 34
              const d = s.pts
                .map((v, i) => `${i === 0 ? 'M' : 'L'}${xS(i)},${yS(v)}`)
                .join(' ')
              const ly = 44 + si * 28
              return (
                <g key={s.name}>
                  <path
                    d={d}
                    fill="none"
                    stroke={s.col}
                    strokeWidth={s.dash ? 2 : 2.6}
                    strokeDasharray={s.dash}
                  />
                  {s.pts.map((v, i) => (
                    <circle
                      key={i}
                      cx={xS(i)}
                      cy={yS(v)}
                      r={4.5}
                      fill={s.col}
                      stroke={isDark ? '#18181B' : '#FFFFFF'}
                      strokeWidth={1.3}
                    />
                  ))}
                  <line
                    x1={662}
                    x2={680}
                    y1={ly}
                    y2={ly}
                    stroke={s.col}
                    strokeWidth={2.5}
                    strokeDasharray={s.dash}
                  />
                  <text
                    x={686}
                    y={ly + 4}
                    fontSize="11"
                    fontWeight={600}
                    fill={s.col}
                  >
                    {s.name}
                  </text>
                </g>
              )
            })}
            <text
              x={52 + (645 - 52) / 4 + 10}
              y={24 + (242 * (12 - 8.4)) / 34 + 4}
              fontSize="11.5"
              fontWeight={700}
              fill={C_CORAL}
            >
              +8.4% &ldquo;welcome back!&rdquo; spike
            </text>
          </svg>
          <p className={`mt-3 text-xs leading-relaxed sm:text-sm ${MUTED}`}>
            On mainstream Twitter, disappearing for 9+ months leaves accounts
            down <strong>−18.5%</strong> even 4–6 months after coming back. TPOT
            is kinder—returning after 9+ months often gets an initial{' '}
            <strong>+8.4% &ldquo;welcome back&rdquo;</strong> bump in the first
            two weeks—yet after 3–6+ months away, accounts still sit below their
            old baseline months later.
          </p>
        </div>

        {/* 4B: Bigger accounts get hit harder + Reply-lurking */}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className={`${CARD} p-5 sm:p-6`}>
            <h3 className="text-base font-semibold">
              2. Bigger Accounts Get Hit Harder by a 2+ Month Break
            </h3>
            <p className={`mb-3 mt-1 text-xs leading-relaxed ${MUTED}`}>
              Once you have 20k+ followers, stepping away for 2+ months costs
              more than twice as much reach as it does for a small account.
            </p>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-500 dark:border-zinc-800">
                  <th className="py-2 text-left">Size before break</th>
                  <th className="py-2 text-right">Breaks</th>
                  <th className="py-2 text-right">Likes (mo 2–3)</th>
                  <th className="py-2 text-right">Views (mo 2–3)</th>
                </tr>
              </thead>
              <tbody>
                {DATA.hiatus_het.by_size.map((r, i) => (
                  <tr
                    key={r.tier}
                    className="border-b border-zinc-100 last:border-b-0 dark:border-zinc-800/60"
                  >
                    <td className="py-2.5 font-medium">
                      {['500–1.5k', '1.5k–5k', '5k–20k', '20k+'][i]}
                    </td>
                    <td className="py-2.5 text-right tabular-nums">
                      {fmtInt(r.n)}
                    </td>
                    <td
                      className={`py-2.5 text-right font-semibold tabular-nums ${
                        r.d30_90 < -10 ? 'text-rose-500' : ''
                      }`}
                    >
                      {fmtPct(r.d30_90, 1)}
                    </td>
                    <td
                      className={`py-2.5 text-right tabular-nums ${
                        r.dv30_90 < -10 ? 'font-semibold text-rose-500' : ''
                      }`}
                    >
                      {fmtPct(r.dv30_90, 1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className={`${CARD} p-5 sm:p-6`}>
            <h3 className="text-base font-semibold">
              Does Lurking in Replies Cushion the Drop?
            </h3>
            <p className={`mb-3 mt-1 text-xs leading-relaxed ${MUTED}`}>
              Comparing accounts that went completely silent vs. accounts that
              stopped posting main-feed tweets but kept replying.
            </p>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-500 dark:border-zinc-800">
                  <th className="py-2 text-left">During a 2+ month break</th>
                  <th className="py-2 text-right">Breaks</th>
                  <th className="py-2 text-right">Likes (mo 2–3)</th>
                  <th className="py-2 text-right">Views (mo 2–3)</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-zinc-100 dark:border-zinc-800/60">
                  <td className="py-2.5 font-medium">
                    Went totally dark (0 replies)
                  </td>
                  <td className="py-2.5 text-right tabular-nums">
                    {fmtInt(DATA.hiatus['Total Silence vs Reply-Lurking'][0].n)}
                  </td>
                  <td className="py-2.5 text-right font-semibold tabular-nums">
                    {fmtPct(
                      DATA.hiatus['Total Silence vs Reply-Lurking'][0].d30_90_pct,
                      1,
                    )}
                  </td>
                  <td className="py-2.5 text-right tabular-nums">
                    {fmtPct(
                      DATA.hiatus['Total Silence vs Reply-Lurking'][0]
                        .views_30_90_pct,
                      1,
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 font-medium">
                    Kept replying (10+ replies)
                  </td>
                  <td className="py-2.5 text-right tabular-nums">
                    {fmtInt(DATA.hiatus['Total Silence vs Reply-Lurking'][1].n)}
                  </td>
                  <td className="py-2.5 text-right font-semibold text-rose-500 tabular-nums">
                    {fmtPct(
                      DATA.hiatus['Total Silence vs Reply-Lurking'][1].d30_90_pct,
                      1,
                    )}
                  </td>
                  <td className="py-2.5 text-right tabular-nums">
                    {fmtPct(
                      DATA.hiatus['Total Silence vs Reply-Lurking'][1]
                        .views_30_90_pct,
                      1,
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
            <p className={`mt-3 text-xs leading-relaxed ${MUTED}`}>
              Surprisingly, no: staying active in replies while quiet on your
              main feed did not protect main-feed reach when you returned.
            </p>
          </div>
        </div>

        {/* 4C: The surprise — High-bookmark vs Low-bookmark accounts */}
        <div className={`${CARD} p-5 sm:p-6`}>
          <h3 className="text-lg font-semibold">
            3. The Surprise: High-Bookmark Accounts Lose Literally 0%
          </h3>
          <p className={`mb-4 mt-1 max-w-3xl text-xs leading-relaxed sm:text-sm ${MUTED}`}>
            Split the exact same 2+ month breaks by how often people bookmarked
            the account&apos;s posts <em>before</em> they left (top third vs.
            bottom third of bookmarks per like).
          </p>
          <svg
            viewBox="0 0 780 290"
            className="mx-auto block h-auto w-full max-w-[820px]"
          >
            {[-15, -10, -5, 0, 5].map((g) => {
              const yy = 40 + (200 * (8 - g)) / 25
              return (
                <g key={g}>
                  <line
                    x1={58}
                    x2={754}
                    y1={yy}
                    y2={yy}
                    stroke={
                      g === 0
                        ? isDark
                          ? '#71717A'
                          : '#3F3F46'
                        : isDark
                          ? '#27272A'
                          : '#E4E4E7'
                    }
                    strokeWidth={g === 0 ? 1.3 : 0.8}
                  />
                  <text
                    x={48}
                    y={yy + 4}
                    textAnchor="end"
                    fontSize="11.5"
                    fill={isDark ? '#A1A1AA' : '#52525B'}
                  >
                    {g > 0 ? `+${g}%` : `${g}%`}
                  </text>
                </g>
              )
            })}
            <rect x={58} y={10} width={13} height={13} rx={3} fill={C_INS} />
            <text
              x={77}
              y={21}
              fontSize="12.5"
              fontWeight={600}
              fill={isDark ? '#E4E4E7' : '#18181B'}
            >
              High-bookmark accounts ({fmtInt(DATA.hiatus_het.by_bm_tier[1].n)}{' '}
              breaks)
            </text>
            <rect x={390} y={10} width={13} height={13} rx={3} fill={C_CORAL} />
            <text
              x={409}
              y={21}
              fontSize="12.5"
              fontWeight={600}
              fill={isDark ? '#E4E4E7' : '#18181B'}
            >
              Low-bookmark accounts ({fmtInt(DATA.hiatus_het.by_bm_tier[0].n)}{' '}
              breaks)
            </text>
            {[
              {
                lbl: 'First Month Back',
                sub: 'Typical likes per post',
                hi: DATA.hiatus_het.by_bm_tier[1].d0_30,
                lo: DATA.hiatus_het.by_bm_tier[0].d0_30,
              },
              {
                lbl: '2–3 Months Back',
                sub: 'Typical likes per post',
                hi: DATA.hiatus_het.by_bm_tier[1].d30_90,
                lo: DATA.hiatus_het.by_bm_tier[0].d30_90,
              },
              {
                lbl: '2–3 Months Back (Views)',
                sub: 'Typical views per post',
                hi: DATA.hiatus_het.by_bm_tier[1].dv30_90,
                lo: DATA.hiatus_het.by_bm_tier[0].dv30_90,
              },
            ].map((m, i) => {
              const gw = (754 - 58) / 3
              const cx = 58 + gw * (i + 0.5)
              const bw = 62
              const yS = (v: number) => 40 + (200 * (8 - v)) / 25
              const y0 = yS(0)
              return (
                <g key={m.lbl}>
                  {[
                    { v: m.hi, col: C_INS, x: cx - bw - 6 },
                    { v: m.lo, col: C_CORAL, x: cx + 6 },
                  ].map((b, j) => {
                    const yTop = b.v >= 0 ? yS(b.v) : y0
                    const bh = Math.max(2, Math.abs(yS(b.v) - y0))
                    const ty = b.v >= 0 ? yTop - 6 : yTop + bh + 15
                    return (
                      <g key={j}>
                        <rect
                          x={b.x}
                          y={yTop}
                          width={bw}
                          height={bh}
                          rx={4}
                          fill={b.col}
                          opacity={0.92}
                        />
                        <text
                          x={b.x + bw / 2}
                          y={ty}
                          textAnchor="middle"
                          fontSize="13.5"
                          fontWeight={700}
                          fill={b.col}
                        >
                          {fmtPct(b.v, 1)}
                        </text>
                      </g>
                    )
                  })}
                  <text
                    x={cx}
                    y={266}
                    textAnchor="middle"
                    fontSize="12.5"
                    fontWeight={700}
                    fill={isDark ? '#FAFAFA' : '#18181B'}
                  >
                    {m.lbl}
                  </text>
                  <text
                    x={cx}
                    y={281}
                    textAnchor="middle"
                    fontSize="11"
                    fill={isDark ? '#A1A1AA' : '#71717A'}
                  >
                    {m.sub}
                  </text>
                </g>
              )
            })}
          </svg>
          <p className={`mt-3 text-xs leading-relaxed sm:text-sm ${MUTED}`}>
            If your engagement relies on daily timeline presence, taking 2+
            months off costs you <strong>−13.5% of your likes</strong> (and
            −9.6% of views). If people actually bookmark your posts, your
            audience remembers you when you return (<strong>0.0% drop</strong>{' '}
            in likes, <strong>+3.7%</strong> in views).
          </p>
        </div>
      </section>

      {/* PART 5: TPOT VS OTHER CORNERS OF TWITTER (ONE CLEAN RANKED CHART) */}
      <section className="space-y-5">
        <div className="space-y-2">
          <p className={`text-xs font-bold uppercase tracking-wider ${MUTED}`}>
            Part 5 · Community Comparison
          </p>
          <h2 className="text-2xl font-semibold sm:text-3xl" style={SERIF}>
            TPOT Rewards Tweet Quality More Than Other Corners of Twitter
          </h2>
          <p className={`max-w-3xl text-sm leading-relaxed sm:text-[15px] ${BODY}`}>
            Within each Twitter subculture, we tested how strongly{' '}
            <strong>tweet quality</strong> (bookmarks, retweets, likes per view,
            post depth, and hits), <strong>steadiness</strong>, and{' '}
            <strong>raw volume</strong> predict{' '}
            <strong>who has more followers</strong> among accounts of the same
            age.
          </p>
        </div>

        <div className={`${CARD} p-5 sm:p-6`}>
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-base font-semibold sm:text-lg">
              Share of predictable follower count explained by tweet quality
            </h3>
            <span className={`text-xs ${MUTED}`}>
              Shapley R² share (out of 100% explained by posting habits)
            </span>
          </div>

          <div className="space-y-3">
            {sortedRegions.map((r) => {
              const isT = TPOT_REGS.has(r.region)
              const altWinner =
                !isT && r.cons_share > r.ins_share
                  ? `Steadiness leads (${Math.round(r.cons_share)}%)`
                  : !isT && r.exp_share > r.ins_share
                    ? `Raw volume leads (${Math.round(r.exp_share)}%)`
                    : `Steadiness ${Math.round(r.cons_share)}% · Volume ${Math.round(r.exp_share)}%`
              return (
                <div
                  key={r.region}
                  className="grid grid-cols-[150px_1fr_44px] items-center gap-3 text-xs sm:grid-cols-[205px_1fr_48px_195px] sm:text-[13px]"
                >
                  <div
                    className={`truncate ${
                      isT
                        ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                        : 'text-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    {isT ? '★ ' : ''}
                    {r.region}
                  </div>
                  <div className="h-3.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-900">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${(r.ins_share / 65) * 100}%`,
                        backgroundColor: isT
                          ? C_INS
                          : isDark
                            ? '#52525B'
                            : '#A1A1AA',
                      }}
                    />
                  </div>
                  <div
                    className={`text-right font-bold tabular-nums ${
                      isT
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    {Math.round(r.ins_share)}%
                  </div>
                  <div className={`hidden truncate text-xs sm:block ${MUTED}`}>
                    {altWinner}
                  </div>
                </div>
              )
            })}
          </div>

          <p className={`mt-5 text-xs leading-relaxed sm:text-sm ${MUTED}`}>
            All four TPOT-cluster communities sit right at the top (~50%–60%
            quality share)—a strong argument that TPOT has unusually good taste.
            Compare that with <em>Indie hackers</em>, where showing up steadily
            every week is the #1 predictor of followers (43%), or{' '}
            <em>Ethereum</em>, where raw volume leads (37%). Even in a strict
            robustness check that drops viral hits completely and counts only
            bookmarks, RTs, and post depth, TPOT still weights quality far
            higher than the rest of Twitter (35% vs. 22% for followers; 51% vs.
            34% for typical likes).
          </p>
        </div>
      </section>

      {/* FOR DATA NERDS DRAWER */}
      <details className={`${CARD} group p-5 sm:p-6`}>
        <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold">
          <span>
            For data nerds: Methodology, exact regressions &amp; caveats
          </span>
          <ChevronDown
            className="h-4 w-4 text-zinc-500 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div
          className={`mt-4 grid grid-cols-1 gap-5 border-t border-zinc-200 pt-4 text-xs leading-relaxed dark:border-[#26262a] md:grid-cols-2 sm:text-[13px] ${BODY}`}
        >
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong>Sample:</strong> 194.7M tweets (2022–Aug 24, 2026) across
              86,583 active public accounts (7,323 Core TPOT, 1,544 Community
              Archive members) created before Aug 2024 with ≥20 main-feed tweets
              and ≥50 followers.
            </li>
            <li>
              <strong>Historical follower proxy:</strong> Calibrated piecewise
              log-log map from top-level geometric-mean likes to implied
              followers (cross-sectional log-log <em>r</em> = 0.724). Across
              31,474 accounts active in both 2023 and 2025–26, within-account
              changes in baseline likes track changes in 25th-percentile views
              at <strong><em>r</em> = 0.847</strong>.
            </li>
            <li>
              <strong>Zero-overlap longitudinal design:</strong> Starting tier
              in 2023 → posting habits in 2024–H1..2025–H1 (18 months) → ending
              tier in 2025–H2..2026–H1 (n = 3,059 Core TPOT).
            </li>
          </ul>
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong>Shapley R² decomposition:</strong> Averages each feature
              group&apos;s incremental R² across all 3! = 6 possible entry
              orders (controlling for account age in cross-sectional models, and
              starting tier in longitudinal models).
            </li>
            <li>
              <strong>Within-person dilution (Two-Way FE):</strong> Author +
              half-year fixed effects (5,302 TPOT authors, 33,339 half-years)
              give raw volume elasticity −0.123 (vs. −0.049 Non-TPOT), joint
              volume β = −0.345, and weekly entropy β = +0.322.
            </li>
            <li>
              <strong>Hiatus DiD &amp; coverage:</strong> 27,763 breaks ≥30d
              (2,800 Core TPOT), adjusted by subtracting the median
              calendar-time drift of continuously active accounts (≥36 active
              months). Archive coverage is ~99% for 2022–2024, 91% in 2025, and
              82% in 2026. Only opted-in Community Archive members are ever
              named.
            </li>
          </ul>
        </div>
      </details>
    </div>
  )
}
