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
  xs_shapley: Record<
    string,
    Record<
      string,
      {
        n: number
        r2_full: number
        shapley_share_pct: Record<string, number>
      }
    >
  >
  long_shapley: {
    scale_free_insight: Record<
      string,
      Record<
        string,
        {
          n: number
          r2_incremental_total: number
          shapley_share_pct: Record<string, number>
        }
      >
    >
  }
  check1_notail: Record<
    string,
    Record<string, { n: number; r2_full: number; shares: Record<string, number> }>
  >
  check1_long_notail: Record<
    string,
    { n: number; r2_inc: number; shares: Record<string, number> }
  >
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

const fmtInt = (n: number | null | undefined) =>
  n == null ? '—' : Math.round(n).toLocaleString()
const fmtPct = (v: number | null | undefined, digits = 0) =>
  v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`

function seededRand(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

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

function StackedRow({
  label,
  highlight,
  exp,
  cons,
  ins,
  dim = false,
}: {
  label: string
  highlight?: boolean
  exp: number
  cons: number
  ins: number
  dim?: boolean
}) {
  return (
    <div className="grid grid-cols-[135px_1fr] items-center gap-3 text-xs sm:grid-cols-[170px_1fr] sm:text-[13px]">
      <div
        className={`text-right leading-tight ${
          highlight
            ? 'font-semibold text-emerald-700 dark:text-emerald-400'
            : 'text-zinc-600 dark:text-[#b5b5c0]'
        }`}
      >
        {label}
      </div>
      <div className="flex h-7 overflow-hidden rounded-md bg-zinc-100 dark:bg-zinc-900">
        <div
          style={{ width: `${exp}%`, backgroundColor: C_EXP, opacity: dim ? 0.72 : 1 }}
          title={`Just posting more: ${Math.round(exp)}%`}
          className="flex items-center justify-center text-[11px] font-bold text-white transition-all duration-300"
        >
          {exp >= 11 ? `${Math.round(exp)}%` : ''}
        </div>
        <div
          style={{ width: `${cons}%`, backgroundColor: C_CONS, opacity: dim ? 0.72 : 1 }}
          title={`Posting steadily: ${Math.round(cons)}%`}
          className="flex items-center justify-center text-[11px] font-bold text-white transition-all duration-300"
        >
          {cons >= 11 ? `${Math.round(cons)}%` : ''}
        </div>
        <div
          style={{ width: `${ins}%`, backgroundColor: C_INS, opacity: dim ? 0.72 : 1 }}
          title={`Posting good stuff: ${Math.round(ins)}%`}
          className="flex items-center justify-center text-[11px] font-bold text-white transition-all duration-300"
        >
          {ins >= 11 ? `${Math.round(ins)}%` : ''}
        </div>
      </div>
    </div>
  )
}

export default function PostingConsistencyReport() {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme !== 'light'

  // Section 1 state
  const [shapSpec, setShapSpec] = useState<'tail' | 'pure'>('tail')
  const [commSort, setCommSort] = useState<'ins' | 'cons' | 'exp'>('ins')

  // Section 2 simulator state
  const [simCohort, setSimCohort] = useState<'tpot' | 'nontpot'>('tpot')
  const [simPw, setSimPw] = useState(5)
  const [simReg, setSimReg] = useState(70)
  const [simRep, setSimRep] = useState(15)
  const [simIns, setSimIns] = useState(75)

  // Section 3 hiatus state
  const [hiatusView, setHiatusView] = useState<'smoking' | 'traj' | 'het'>('smoking')

  // Section 4 scatter state
  const [activeQuad, setActiveQuad] = useState<QuadCode | null>(null)
  const [activeAxis, setActiveAxis] = useState<'pw_geo' | 'ex_in' | 'bm_geo'>('pw_geo')
  const [caOnly, setCaOnly] = useState(false)
  const [selectedPt, setSelectedPt] = useState<ScatterPoint | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const screenPtsRef = useRef<Array<{ p: ScatterPoint; x: number; y: number }>>([])

  // Section 5 archetype gallery state
  const [exTab, setExTab] = useState<ArchetypeCode>('wellspring')

  // Derived Section 1 rows
  const shapRows = useMemo(() => {
    const extract = (sh: Record<string, number>) => {
      const ks = Object.keys(sh)
      return { exp: sh[ks[0]], cons: sh[ks[1]], ins: sh[ks[2]] }
    }
    if (shapSpec === 'tail') {
      return [
        {
          label: 'Follower count (TPOT)',
          highlight: true,
          ...extract(DATA.xs_shapley['Core TPOT'].log_f.shapley_share_pct),
        },
        {
          label: 'Follower count (Rest of X)',
          highlight: false,
          ...extract(DATA.xs_shapley['Non-TPOT 1-hop'].log_f.shapley_share_pct),
        },
        {
          label: 'Likes per tweet (TPOT)',
          highlight: true,
          ...extract(DATA.xs_shapley['Core TPOT'].log_geo.shapley_share_pct),
        },
        {
          label: 'Quoted by TPOT (CA)',
          highlight: true,
          ...extract(DATA.xs_shapley['Core TPOT'].log_quoters_ca.shapley_share_pct),
        },
        {
          label: '2.5-yr likes growth (TPOT)',
          highlight: true,
          ...extract(
            DATA.long_shapley.scale_free_insight['Core TPOT'].d_log_imp_f
              .shapley_share_pct,
          ),
        },
        {
          label: '2.5-yr views growth (TPOT)',
          highlight: true,
          ...extract(
            DATA.long_shapley.scale_free_insight['Core TPOT'].d_log_vp25
              .shapley_share_pct,
          ),
        },
      ]
    }
    return [
      {
        label: 'Followers (Est. TPOT)',
        highlight: true,
        ...extract(DATA.check1_notail['Core TPOT (p50>=5, est.)'].no_tail_log_f.shares),
      },
      {
        label: 'Followers (Rest of X)',
        highlight: false,
        ...extract(DATA.check1_notail['Non-TPOT (p50>=5, est.)'].no_tail_log_f.shares),
      },
      {
        label: 'Likes/tweet (Est. TPOT)',
        highlight: true,
        ...extract(DATA.check1_notail['Core TPOT (p50>=5, est.)'].no_tail_log_geo.shares),
      },
      {
        label: 'Likes/tweet (Rest of X)',
        highlight: false,
        ...extract(DATA.check1_notail['Non-TPOT (p50>=5, est.)'].no_tail_log_geo.shares),
      },
      {
        label: '2.5-yr growth (TPOT)',
        highlight: true,
        ...extract(DATA.check1_long_notail.d_log_imp_f.shares),
      },
    ]
  }, [shapSpec])

  const sortedRegions = useMemo(() => {
    const key = commSort === 'ins' ? 'ins_share' : commSort === 'cons' ? 'cons_share' : 'exp_share'
    return [...DATA.region_with_tail].sort((a, b) => b[key] - a[key])
  }, [commSort])

  // Derived Simulator output
  const simOut = useMemo(() => {
    const N = Math.max(10, Math.round(simPw * 52))
    const W = 52
    const rng = seededRand(1337)
    const weeks = new Array<number>(W).fill(0)
    if (simReg >= 92) {
      const base = Math.floor(N / W)
      const rem = N - base * W
      for (let i = 0; i < W; i++) weeks[i] = base
      for (let i = 0; i < rem; i++) weeks[Math.floor((i * W) / rem)]++
    } else {
      const weights = new Array<number>(W).fill(0)
      const nBursts = 3 + Math.floor((simReg / 100) * 6)
      const centers = Array.from({ length: nBursts }, () => rng() * W)
      const sigma = 1.2 + (simReg / 100) * 7.5
      const floor = Math.pow(simReg / 100, 2.8) * 1.6
      for (let w = 0; w < W; w++) {
        let val = floor
        for (const c of centers) {
          const d = Math.min(Math.abs(w - c), W - Math.abs(w - c))
          val += Math.exp(-0.5 * (d / sigma) ** 2)
        }
        weights[w] = val * (0.6 + 0.8 * rng())
      }
      const wsum = weights.reduce((a, b) => a + b, 0)
      const cdf: number[] = []
      let acc = 0
      for (let w = 0; w < W; w++) {
        acc += weights[w] / wsum
        cdf.push(acc)
      }
      for (let k = 0; k < N; k++) {
        const u = rng()
        let idx = cdf.findIndex((c) => c >= u)
        if (idx < 0) idx = W - 1
        weeks[idx]++
      }
    }
    const activeWks = weeks.filter((x) => x > 0).length
    const expPois = W * (1 - Math.pow(1 - 1 / W, Math.min(N, 5000)))
    const consPois = activeWks / Math.max(expPois, 1e-6)
    let H = 0
    for (const c of weeks) {
      if (c > 0) {
        const p = c / N
        H -= p * Math.log(p)
      }
    }
    const entropy = H / Math.log(W)
    let maxZero = 0
    let cur = 0
    for (const c of weeks) {
      if (c === 0) {
        cur++
        if (cur > maxZero) maxZero = cur
      } else {
        cur = 0
      }
    }
    const isT = simCohort === 'tpot'
    const cadBase = -11.5 + 16.5 * Math.min(1.8, Math.max(-0.3, Math.log10(simPw) + 0.15))
    const pacingEff = (entropy - 0.72) * (isT ? 42 : 34) + (consPois - 0.85) * 18
    const repEff = (Math.log10(simRep + 1) - 1.0) * (isT ? 7.5 : 5.5)
    const insEff = ((simIns - 50) / 50) * (isT ? 28 : 17)
    const netGrowth = Math.max(-55, Math.min(85, cadBase + pacingEff + repEff + insEff))
    const netPerTweet =
      (Math.log10(simPw / 5.0) * (isT ? -0.345 : -0.155) +
        (entropy - 0.78) * (isT ? 0.322 : 0.145)) *
      100

    const hiExp = (simPw >= 4 && entropy >= 0.62) || simPw >= 10
    const hiIns = simIns >= 50
    let quadLabel = 'Quiet / Casual'
    let verdict =
      'Below the growth floor: posting rarely without breakout hits usually drifts down slowly. Raise the bar per post or show up more steadily in posts and replies.'
    if (hiExp && hiIns) {
      quadLabel = 'Consistent Wellspring'
      verdict =
        'Sweet spot: steady pacing keeps your feed fresh without fatiguing followers, and high-signal posts compound over time.'
    } else if (!hiExp && hiIns) {
      quadLabel = 'Rare Sniper / Oracle'
      verdict =
        "High respect, slower climb: people love your tweets and won't forget you during breaks—posting a bit more steadily is the fastest lever to widen your reach."
    } else if (hiExp && !hiIns) {
      quadLabel = 'Volume Grinder'
      verdict =
        'Watch out for feed fatigue: lots of low-signal posts tend to shrink likes per tweet—especially on TPOT. Posting less and raising the bar usually beats grinding.'
    }
    if (simReg < 35 && simPw >= 6) {
      verdict = `Heavy binge penalty: dumping ${N} tweets in manic bursts floods followers' feeds and drops likes per tweet sharply. Spreading those exact same tweets evenly across the year cancels the penalty.`
    }
    return {
      weeks,
      maxC: Math.max(1, ...weeks),
      activeWks,
      maxZero,
      netGrowth,
      netPerTweet,
      quadLabel,
      verdict,
    }
  }, [simCohort, simPw, simReg, simRep, simIns])

  // 2x2 Quadrant metadata
  const quadMeta = useMemo(() => {
    const qMap = Object.fromEntries(DATA.matrix_2x2.map((r) => [r.quadrant, r]))
    const pMap = Object.fromEntries(
      DATA.prosp_2x2.pure_notail.map((r) => [r.quadrant, r]),
    )
    return [
      {
        code: 'oracle' as QuadCode,
        title: 'Rare Snipers / Oracles',
        sub: 'Posts rarely · Hits hard',
        col: C_PURPLE,
        boxCls:
          'border-purple-300/80 bg-purple-50/70 dark:border-purple-500/35 dark:bg-purple-950/25',
        stat: qMap['Oracle / Sniper (Lo Exposure + Hi Insight)'],
        prosp: pMap['Oracle / Sniper (Lo Exp + Hi Ins)'],
      },
      {
        code: 'wellspring' as QuadCode,
        title: 'Consistent Wellsprings',
        sub: 'Posts steadily · Hits hard',
        col: C_INS,
        boxCls:
          'border-emerald-300/80 bg-emerald-50/70 dark:border-emerald-500/35 dark:bg-emerald-950/25',
        stat: qMap['Consistent Wellspring (Hi Exposure + Hi Insight)'],
        prosp: pMap['Consistent Wellspring (Hi Exp + Hi Ins)'],
      },
      {
        code: 'casual' as QuadCode,
        title: 'Quiet / Casual',
        sub: 'Posts rarely · Low signal',
        col: '#71717A',
        boxCls:
          'border-zinc-300/80 bg-zinc-100/80 dark:border-zinc-700/70 dark:bg-zinc-900/50',
        stat: qMap['Casual / Quiet (Lo Exposure + Lo Insight)'],
        prosp: pMap['Casual / Quiet (Lo Exp + Lo Ins)'],
      },
      {
        code: 'grinder' as QuadCode,
        title: 'Volume Grinders',
        sub: 'Posts constantly · Low signal',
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
          xTicks: [0.2, 1, 5, 20, 100].map((v) => [Math.log10(v), `${v}/wk`] as const),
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
      const xMap = (v: number) => padL + ((v - axes.xDom[0]) / (axes.xDom[1] - axes.xDom[0])) * cw
      const yMap = (v: number) => padT + ((axes.yDom[1] - v) / (axes.yDom[1] - axes.yDom[0])) * ch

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
        if (x < padL - 2 || x > W - padR + 2 || y < padT - 2 || y > H - padB + 2) continue
        const matchQ = !activeQuad || p.q === activeQuad
        const isSel = selectedPt && selectedPt.h === p.h && selectedPt.f === p.f && selectedPt.pw === p.pw
        const r = isSel ? 7 : p.ca === 1 ? 5 : 2.6

        ctx.beginPath()
        ctx.arc(x, y, r, 0, Math.PI * 2)
        ctx.fillStyle = qCol[p.q]
        ctx.globalAlpha = isSel ? 1 : matchQ ? (p.ca === 1 ? 0.95 : 0.42) : 0.08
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

  const featuredTweetsForTab = useMemo(
    () => DATA.example_tweets.filter((t) => t.archetype === exTab),
    [exTab],
  )
  const featuredCardsForTab = DATA.exemplar_cards[exTab] ?? []

  return (
    <div className="space-y-12 pb-16">
      {/* HERO */}
      <header className="space-y-6 border-b border-zinc-200 pb-9 dark:border-[#26262a]">
        <div className="space-y-3">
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
            We tested how much influence on TPOT comes from{' '}
            <strong>just posting a lot</strong>,{' '}
            <strong>posting steadily every week</strong>, or{' '}
            <strong>posting things people actually want to save and share</strong>.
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

        {/* Short Answer */}
        <div className={`${CARD} border-l-4 border-l-emerald-600 p-5 sm:p-6`}>
          <p className="mb-2.5 text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
            The Short Answer
          </p>
          <ol className={`list-decimal space-y-2.5 pl-5 text-[15px] leading-relaxed ${BODY}`}>
            <li>
              <strong className="text-zinc-900 dark:text-zinc-100">
                Good tweets are the engine; posting steadily just keeps you from
                drowning yourself out.
              </strong>{' '}
              People who post great stuff rarely still grow (+4% to +10% over 2.5
              years). People who grind out mid tweets constantly actually{' '}
              <em>lose</em> reach (−18% overall, and −42% at 10+ tweets/week).
            </li>
            <li>
              <strong className="text-zinc-900 dark:text-zinc-100">
                To become a major voice on TPOT, you almost always need both.
              </strong>{' '}
              Nearly 3 in 4 TPOT accounts above 10k followers—and 4 in 5 of the
              most-quoted voices—both show up steadily <em>and</em> post
              save-worthy or banger tweets.
            </li>
            <li>
              <strong className="text-zinc-900 dark:text-zinc-100">
                TPOT cares way more about insight—and way less about daily
                grinding—than the rest of Twitter.
              </strong>{' '}
              Compare TPOT (where insight leads) with Indie Hackers (&ldquo;build
              in public&rdquo;), where showing up every week matters most.
            </li>
            <li>
              <strong className="text-zinc-900 dark:text-zinc-100">
                The clearest proof: taking 2+ months off doesn&apos;t hurt if your
                posts are good.
              </strong>{' '}
              Across 27,763 real breaks, low-bookmark posters lost{' '}
              <strong>13.5%</strong> of their reach when they came back.
              High-bookmark posters lost <strong>literally 0%</strong>.
            </li>
          </ol>
        </div>

        {/* 4 KPI cards */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className={`${CARD} border-t-4 border-t-emerald-600 p-4`}>
            <div className="text-3xl font-bold text-emerald-600 dark:text-emerald-400" style={SERIF}>
              4 in 5
            </div>
            <div className="mt-1 text-sm font-semibold">Top TPOT voices do both</div>
            <p className={`mt-1 text-xs leading-relaxed ${MUTED}`}>
              80% of the most-quoted TPOT accounts (and 73% of 10k+ accounts)
              combine steady posting with high-signal tweets.
            </p>
          </div>
          <div className={`${CARD} border-t-4 border-t-rose-500 p-4`}>
            <div className="text-3xl font-bold text-rose-600 dark:text-rose-400" style={SERIF}>
              0% vs −13.5%
            </div>
            <div className="mt-1 text-sm font-semibold">After a 2+ month break</div>
            <p className={`mt-1 text-xs leading-relaxed ${MUTED}`}>
              Accounts people bookmark a lot lose <strong>0%</strong> reach when
              they return. Accounts people don&apos;t bookmark lose{' '}
              <strong>13.5%</strong>.
            </p>
          </div>
          <div className={`${CARD} border-t-4 border-t-amber-500 p-4`}>
            <div className="text-3xl font-bold text-amber-600 dark:text-amber-400" style={SERIF}>
              2.5× harsher
            </div>
            <div className="mt-1 text-sm font-semibold">Spam penalty on TPOT</div>
            <p className={`mt-1 text-xs leading-relaxed ${MUTED}`}>
              Flooding the feed in a manic burst drops likes per tweet 2.5×
              harder on TPOT than on the rest of Twitter.
            </p>
          </div>
          <div className={`${CARD} border-t-4 border-t-sky-600 p-4`}>
            <div className="text-3xl font-bold text-sky-600 dark:text-sky-400" style={SERIF}>
              3+ / week
            </div>
            <div className="mt-1 text-sm font-semibold">The growth floor</div>
            <p className={`mt-1 text-xs leading-relaxed ${MUTED}`}>
              Below ~3 main-feed posts a week, typical accounts slowly drift
              down. Above 3/week, median audience growth flips positive.
            </p>
          </div>
        </div>
      </header>

      {/* PART 1: WHAT MATTERS MOST */}
      <section className="space-y-4">
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${MUTED}`}>
            Part 1 · The Big Split
          </p>
          <h2 className="mt-1 text-2xl font-semibold sm:text-3xl" style={SERIF}>
            What Actually Explains Influence: Volume, Consistency, or Good Ideas?
          </h2>
          <p className={`mt-1.5 max-w-3xl text-sm sm:text-[15px] ${BODY}`}>
            To avoid confusing &ldquo;posts every week&rdquo; with &ldquo;posts 50
            times a week,&rdquo; we split posting habits into three clean buckets:{' '}
            <strong>Just Posting More</strong> (total tweets &amp; replies),{' '}
            <strong>Posting Steadily</strong> (spacing them evenly across weeks),
            and <strong>Posting Good Stuff</strong> (bookmarks, retweets, shares,
            and breakout hits).
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className={`${CARD} p-5`}>
            <h3 className="text-lg font-semibold">How Much Each Bucket Matters</h3>
            <p className={`mb-4 text-xs sm:text-sm ${MUTED}`}>
              Out of everything posting habits can explain, here is how credit
              splits across the three buckets.
            </p>

            <div className="mb-4">
              <PillGroup
                value={shapSpec}
                onChange={setShapSpec}
                options={[
                  { value: 'tail', label: 'Overall Picture' },
                  { value: 'pure', label: 'Strict Check (Bookmarks & RTs Only)' },
                ]}
              />
            </div>

            <div className="mb-3.5 flex flex-wrap gap-4 text-xs font-medium text-zinc-600 dark:text-zinc-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: C_EXP }} />
                Just Posting More
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: C_CONS }} />
                Posting Steadily
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: C_INS }} />
                Posting Good Stuff
              </span>
            </div>

            <div className="space-y-2.5">
              {shapRows.map((row) => (
                <StackedRow key={row.label} {...row} />
              ))}
            </div>

            <div className="mt-4 rounded-md border-l-4 border-l-emerald-600 bg-zinc-100/80 px-3.5 py-3 text-xs leading-relaxed text-zinc-700 dark:bg-zinc-900/70 dark:text-zinc-300 sm:text-[13px]">
              {shapSpec === 'tail' ? (
                <>
                  <strong>Takeaway:</strong> Getting quoted and building followers
                  on TPOT takes all three—but <strong>likes per post (72%)</strong>{' '}
                  and <strong>growing over the next 2.5 years (53%–60%)</strong>{' '}
                  come mostly from how hard your best tweets land.
                </>
              ) : (
                <>
                  <strong>Strict check (ignoring viral spikes completely):</strong>{' '}
                  Even counting only bookmarks, RTs, quotes, likes-per-view, and
                  post length among established accounts, TPOT still weights
                  quality much higher than the rest of Twitter (
                  <strong>35% vs 22%</strong> for followers;{' '}
                  <strong>51% vs 34%</strong> for typical likes).
                </>
              )}
            </div>
          </div>

          <div className={`${CARD} p-5`}>
            <h3 className="text-lg font-semibold">TPOT vs. Other Corners of Twitter</h3>
            <p className={`mb-4 text-xs sm:text-sm ${MUTED}`}>
              Every subculture rewards different habits. Click to sort by what
              each corner rewards most.
            </p>

            <div className="mb-4">
              <PillGroup
                value={commSort}
                onChange={setCommSort}
                options={[
                  { value: 'ins', label: 'Sort: Good Stuff' },
                  { value: 'cons', label: 'Steadiness' },
                  { value: 'exp', label: 'Raw Volume' },
                ]}
              />
            </div>

            <div className="space-y-2">
              {sortedRegions.map((r) => {
                const isT = TPOT_REGS.has(r.region)
                return (
                  <StackedRow
                    key={r.region}
                    label={`${isT ? '★ ' : ''}${r.region}`}
                    highlight={isT}
                    exp={r.exp_share}
                    cons={r.cons_share}
                    ins={r.ins_share}
                    dim={!isT}
                  />
                )
              })}
            </div>

            <div className="mt-4 rounded-md border-l-4 border-l-amber-500 bg-amber-50/70 px-3.5 py-3 text-xs leading-relaxed text-amber-950 dark:bg-amber-950/25 dark:text-amber-100/90 sm:text-[13px]">
              <strong>TPOT is at the extreme end of Twitter:</strong>{' '}
              <em>TPOT vibecamp</em>, <em>Meditation &amp; psychedelics</em>, and{' '}
              <em>Rationalists</em> rank at the very top for insight—and dead last
              for clockwork grinding. Compare that to <em>Indie hackers</em>{' '}
              (43% steadiness) or <em>Ethereum</em> (37% raw volume).
            </div>
          </div>
        </div>
      </section>

      {/* PART 2: HOW CONSISTENCY WORKS + SIMULATOR */}
      <section className="space-y-5">
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${MUTED}`}>
            Part 2 · Why Consistency Helps
          </p>
          <h2 className="mt-1 text-2xl font-semibold sm:text-3xl" style={SERIF}>
            Pacing Stops You From Flooding Your Own Audience
          </h2>
          <p className={`mt-1.5 max-w-3xl text-sm sm:text-[15px] ${BODY}`}>
            Because Twitter doesn&apos;t store historical follower counts, we track
            an account&apos;s <strong>typical likes per tweet</strong> over time (a
            tight proxy for real audience size and views). Looking at how someone
            posted in 2024–25 and checking whether their audience grew by 2026
            lets us compare people who posted the exact same total volume.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Same Volume, Different Results */}
          <div className={`${CARD} p-5`}>
            <h3 className="text-lg font-semibold">
              Same Number of Tweets, Different Results
            </h3>
            <p className={`mb-3 text-xs sm:text-sm ${MUTED}`}>
              TPOT accounts that posted the same total volume over 18 months—who
              grew by 2026, and who shrank?
            </p>
            <svg viewBox="0 0 540 285" className="block h-auto w-full">
              {[-40, -20, 0, 20, 40].map((g) => {
                const yy = 34 + (205 * (44 - g)) / 92
                return (
                  <g key={g}>
                    <line
                      x1={46}
                      x2={528}
                      y1={yy}
                      y2={yy}
                      stroke={g === 0 ? (isDark ? '#71717A' : '#3F3F46') : isDark ? '#27272A' : '#E4E4E7'}
                      strokeWidth={g === 0 ? 1.2 : 0.8}
                    />
                    <text
                      x={40}
                      y={yy + 4}
                      textAnchor="end"
                      fontSize="10.5"
                      fill={isDark ? '#A1A1AA' : '#52525B'}
                    >
                      {g > 0 ? `+${g}%` : `${g}%`}
                    </text>
                  </g>
                )
              })}
              {[
                { x: 48, c: C_CONS, st: 'none', t: 'Steady' },
                { x: 118, c: '#F5CDA3', st: C_CONS, t: 'Bursty' },
                { x: 188, c: C_INS, st: 'none', t: 'Save-worthy posts' },
                { x: 320, c: '#B2DFD3', st: C_INS, t: 'Low-signal posts' },
              ].map((l) => (
                <g key={l.t}>
                  <rect
                    x={l.x}
                    y={8}
                    width={10}
                    height={10}
                    rx={2}
                    fill={l.c}
                    stroke={l.st}
                    strokeWidth={1}
                  />
                  <text x={l.x + 14} y={17} fontSize="11" fill={isDark ? '#D4D4D8' : '#3F3F46'}>
                    {l.t}
                  </text>
                </g>
              ))}
              {DATA.prosp_vol_fixed.map((r, idx) => {
                const gw = (528 - 46) / DATA.prosp_vol_fixed.length
                const bw = gw * 0.19
                const cx = 46 + gw * (idx + 0.5)
                const yS = (v: number) => 34 + (205 * (44 - v)) / 92
                const y0 = yS(0)
                const bars = [
                  { v: r.cons_pct, c: C_CONS, st: 'none' },
                  { v: r.burst_pct, c: '#F5CDA3', st: C_CONS },
                  { v: r.hi_ins_pct, c: C_INS, st: 'none' },
                  { v: r.lo_ins_pct, c: '#B2DFD3', st: C_INS },
                ]
                return (
                  <g key={r.bin}>
                    {bars.map((b, j) => {
                      const bx = cx + (j - 2) * (bw + 2) + 1
                      const yTop = b.v >= 0 ? yS(b.v) : y0
                      const bh = Math.max(2, Math.abs(yS(b.v) - y0))
                      const ty = b.v >= 0 ? yTop - 4 : yTop + bh + 12
                      return (
                        <g key={j}>
                          <rect
                            x={bx}
                            y={yTop}
                            width={bw}
                            height={bh}
                            rx={2.5}
                            fill={b.c}
                            stroke={b.st}
                            strokeWidth={1}
                          />
                          <text
                            x={bx + bw / 2}
                            y={ty}
                            textAnchor="middle"
                            fontSize="9.8"
                            fontWeight={700}
                            fill={isDark ? '#E4E4E7' : '#18181B'}
                          >
                            {b.v >= 0 ? `+${Math.round(b.v)}%` : `${Math.round(b.v)}%`}
                          </text>
                        </g>
                      )
                    })}
                    <text
                      x={cx}
                      y={263}
                      textAnchor="middle"
                      fontSize="11.5"
                      fontWeight={700}
                      fill={isDark ? '#FAFAFA' : '#18181B'}
                    >
                      {r.bin}
                    </text>
                    <text
                      x={cx}
                      y={277}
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
            <div className="mt-3 rounded-md border-l-4 border-l-emerald-600 bg-zinc-100/80 px-3.5 py-2.5 text-xs leading-relaxed text-zinc-700 dark:bg-zinc-900/70 dark:text-zinc-300 sm:text-[13px]">
              <strong>Look at 10+ tweets/week on the right:</strong> Steady
              posters grew <strong>+34%</strong>, bursty binge-posters shrank{' '}
              <strong>−18%</strong>, and high-volume low-signal grinders crashed{' '}
              <strong>−42%</strong>.
            </div>
          </div>

          {/* Growth Floor */}
          <div className={`${CARD} p-5`}>
            <h3 className="text-lg font-semibold">
              How Often Do You Need to Post to Grow?
            </h3>
            <p className={`mb-3 text-xs sm:text-sm ${MUTED}`}>
              Typical 6-month audience change on TPOT based on main-feed tweets
              per week (36,780 half-year periods).
            </p>
            <svg viewBox="0 0 540 285" className="block h-auto w-full">
              {[-15, -10, -5, 0, 5, 10, 15, 20, 25].map((g) => {
                const yy = 22 + (216 * (27 - g)) / 46
                return (
                  <g key={g}>
                    <line
                      x1={46}
                      x2={528}
                      y1={yy}
                      y2={yy}
                      stroke={g === 0 ? (isDark ? '#71717A' : '#3F3F46') : isDark ? '#27272A' : '#E4E4E7'}
                      strokeWidth={g === 0 ? 1.2 : 0.7}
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
                y2={238}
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
                Break-even: ~3 posts/wk
              </text>
              {DATA.cadence_curve.map((r, idx) => {
                const gw = (528 - 46) / DATA.cadence_curve.length
                const bw = gw * 0.62
                const cx = 46 + gw * (idx + 0.5)
                const yS = (v: number) => 22 + (216 * (27 - v)) / 46
                const y0 = yS(0)
                const v = r.med_growth_pct
                const yTop = v >= 0 ? yS(v) : y0
                const bh = Math.max(2, Math.abs(yS(v) - y0))
                const ty = v >= 0 ? yTop - 5 : yTop + bh + 12
                const shortLbls = ['<1', '~1', '1.5–3', '3–6', '6–12', '12–25', '25–50', '50+']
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
                      y={258}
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
                y={276}
                textAnchor="middle"
                fontSize="11"
                fill={isDark ? '#A1A1AA' : '#71717A'}
              >
                Main-feed tweets per week
              </text>
            </svg>
            <div className="mt-3 rounded-md border-l-4 border-l-amber-500 bg-amber-50/70 px-3.5 py-2.5 text-xs leading-relaxed text-amber-950 dark:bg-amber-950/25 dark:text-amber-100/90 sm:text-[13px]">
              <strong>Don&apos;t forget replies:</strong> Being active in replies
              grows your TPOT audience <em>just as much</em> as main-feed posts—and
              strongly predicts getting quoted by other TPOT accounts.
            </div>
          </div>
        </div>

        {/* Interactive Pacing Lab */}
        <div className={`${CARD} p-5`}>
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold">
                Try It Yourself: Binge-Posting vs. Steady Pacing
              </h3>
              <p className={`text-xs sm:text-sm ${MUTED}`}>
                Slide &ldquo;How evenly you pace them&rdquo; left and right while
                keeping tweets/week fixed to see how manic bursts dilute likes on
                TPOT.
              </p>
            </div>
            <PillGroup
              value={simCohort}
              onChange={setSimCohort}
              options={[
                { value: 'tpot', label: 'On TPOT' },
                { value: 'nontpot', label: 'Rest of Twitter' },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[0.92fr_1.08fr]">
            <div className="space-y-4">
              <div>
                <div className="mb-1 flex justify-between text-sm">
                  <span>Main-feed tweets per week</span>
                  <span className="font-semibold">{simPw.toFixed(1)} /wk</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={40}
                  step={0.5}
                  value={simPw}
                  onChange={(e) => setSimPw(parseFloat(e.target.value))}
                  className="w-full accent-emerald-600"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-sm">
                  <span>How evenly you pace them</span>
                  <span className="font-semibold">
                    {simReg >= 82
                      ? 'Clockwork steady'
                      : simReg >= 55
                        ? 'Fairly steady'
                        : simReg >= 30
                          ? 'Streaky'
                          : 'Manic bursts + droughts'}
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={100}
                  step={1}
                  value={simReg}
                  onChange={(e) => setSimReg(parseFloat(e.target.value))}
                  className="w-full accent-emerald-600"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-sm">
                  <span>Replies per week</span>
                  <span className="font-semibold">{simRep} /wk</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={simRep}
                  onChange={(e) => setSimRep(parseFloat(e.target.value))}
                  className="w-full accent-emerald-600"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-sm">
                  <span>How save-worthy / banger your posts are</span>
                  <span className="font-semibold">
                    {simIns >= 80
                      ? 'Banger / high-save'
                      : simIns >= 55
                        ? 'Above average'
                        : simIns >= 35
                          ? 'Average'
                          : 'Low-signal / filler'}{' '}
                    ({simIns}th %ile)
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={98}
                  step={1}
                  value={simIns}
                  onChange={(e) => setSimIns(parseFloat(e.target.value))}
                  className="w-full accent-emerald-600"
                />
              </div>
            </div>

            <div>
              <div className={`mb-1.5 flex flex-wrap justify-between gap-2 text-xs ${MUTED}`}>
                <span className="font-semibold uppercase tracking-wide">
                  1 Year of Tweeting (Same Total Posts)
                </span>
                <span className="font-semibold text-zinc-700 dark:text-zinc-200">
                  Active {simOut.activeWks}/52 weeks · Longest break: {simOut.maxZero}{' '}
                  wk{simOut.maxZero === 1 ? '' : 's'}
                </span>
              </div>
              <svg
                viewBox="0 0 520 74"
                className="block h-auto w-full rounded-lg border border-zinc-200 bg-zinc-50 dark:border-[#26262a] dark:bg-[#141417]"
              >
                {simOut.weeks.map((cnt, w) => {
                  const barW = (520 - 16) / 52
                  const h = cnt > 0 ? Math.max(4, (cnt / simOut.maxC) * 56) : 2
                  return (
                    <rect
                      key={w}
                      x={8 + w * barW + 1}
                      y={66 - h}
                      width={Math.max(2, barW - 2.2)}
                      height={h}
                      rx={1.5}
                      fill={
                        cnt > 0
                          ? simCohort === 'tpot'
                            ? C_INS
                            : C_EXP
                          : isDark
                            ? '#27272A'
                            : '#E4E4E7'
                      }
                      opacity={cnt > 0 ? 0.9 : 0.7}
                    />
                  )
                })}
              </svg>

              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-[#26262a] dark:bg-[#141417]">
                  <div
                    className={`text-2xl font-bold ${
                      simOut.netGrowth >= 3
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : simOut.netGrowth <= -5
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-600 dark:text-amber-400'
                    }`}
                    style={SERIF}
                  >
                    {fmtPct(simOut.netGrowth)}
                  </div>
                  <div className={`text-[11.5px] ${MUTED}`}>
                    Typical 6-month audience change
                  </div>
                </div>
                <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-[#26262a] dark:bg-[#141417]">
                  <div
                    className={`text-2xl font-bold ${
                      simOut.netPerTweet >= -2
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : simOut.netPerTweet <= -15
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-600 dark:text-amber-400'
                    }`}
                    style={SERIF}
                  >
                    {fmtPct(simOut.netPerTweet)}
                  </div>
                  <div className={`text-[11.5px] ${MUTED}`}>
                    Likes-per-tweet pacing effect
                  </div>
                </div>
                <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-[#26262a] dark:bg-[#141417]">
                  <div className="pt-1 text-base font-bold">{simOut.quadLabel}</div>
                  <div className={`text-[11.5px] ${MUTED}`}>Closest TPOT type</div>
                </div>
              </div>

              <div className="mt-3 rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs leading-relaxed text-zinc-700 dark:border-[#26262a] dark:bg-[#141417] dark:text-zinc-300 sm:text-[13px]">
                {simOut.verdict}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* PART 3: THE DISAPPEARING TEST */}
      <section className="space-y-4">
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${MUTED}`}>
            Part 3 · The Disappearing Test
          </p>
          <h2 className="mt-1 text-2xl font-semibold sm:text-3xl" style={SERIF}>
            What Happens If You Log Off for 2+ Months?
          </h2>
          <p className={`mt-1.5 max-w-3xl text-sm sm:text-[15px] ${BODY}`}>
            If influence were just raw feed exposure, disappearing for months
            should tank your reach. We tracked <strong>27,763 real breaks</strong>{' '}
            (including 2,800 on TPOT) and compared returning accounts against
            people who never stopped tweeting.
          </p>
        </div>

        <div className={`${CARD} p-5`}>
          <div className="mb-5">
            <PillGroup
              value={hiatusView}
              onChange={setHiatusView}
              options={[
                { value: 'smoking', label: 'High-Insight vs. Low-Insight Accounts' },
                { value: 'traj', label: 'TPOT Breaks: 1 to 9+ Months' },
                { value: 'het', label: 'Big vs. Small Accounts & Reply-Lurking' },
              ]}
            />
          </div>

          {hiatusView === 'smoking' ? (
            <>
              <svg viewBox="0 0 780 295" className="mx-auto block h-auto w-full max-w-[820px]">
                {[-15, -10, -5, 0, 5].map((g) => {
                  const yy = 40 + (205 * (8 - g)) / 25
                  return (
                    <g key={g}>
                      <line
                        x1={58}
                        x2={754}
                        y1={yy}
                        y2={yy}
                        stroke={g === 0 ? (isDark ? '#71717A' : '#3F3F46') : isDark ? '#27272A' : '#E4E4E7'}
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
                <text x={77} y={21} fontSize="12.5" fontWeight={600} fill={isDark ? '#E4E4E7' : '#18181B'}>
                  High-bookmark accounts ({fmtInt(DATA.hiatus_het.by_bm_tier[1].n)} breaks)
                </text>
                <rect x={390} y={10} width={13} height={13} rx={3} fill={C_CORAL} />
                <text x={409} y={21} fontSize="12.5" fontWeight={600} fill={isDark ? '#E4E4E7' : '#18181B'}>
                  Low-bookmark accounts ({fmtInt(DATA.hiatus_het.by_bm_tier[0].n)} breaks)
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
                  const yS = (v: number) => 40 + (205 * (8 - v)) / 25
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
                            <rect x={b.x} y={yTop} width={bw} height={bh} rx={4} fill={b.col} opacity={0.92} />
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
                        y={270}
                        textAnchor="middle"
                        fontSize="12.5"
                        fontWeight={700}
                        fill={isDark ? '#FAFAFA' : '#18181B'}
                      >
                        {m.lbl}
                      </text>
                      <text
                        x={cx}
                        y={285}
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
              <div className="mt-4 rounded-md border-l-4 border-l-emerald-600 bg-zinc-100/80 px-4 py-3 text-xs leading-relaxed text-zinc-700 dark:bg-zinc-900/70 dark:text-zinc-300 sm:text-[13.5px]">
                <strong>The clearest proof in the whole study:</strong> If people
                only liked your tweets out of habit because you were always on
                their timeline, taking 2+ months off costs you{' '}
                <strong>13.5% of your likes</strong> (and 9.6% of views). If
                people actually bookmark your posts, taking 2+ months off costs
                you <strong>literally 0%</strong>.
              </div>
            </>
          ) : hiatusView === 'traj' ? (
            <>
              <svg viewBox="0 0 840 320" className="mx-auto block h-auto w-full max-w-[860px]">
                {[-20, -15, -10, -5, 0, 5, 10].map((g) => {
                  const yy = 24 + (246 * (12 - g)) / 34
                  return (
                    <g key={g}>
                      <line
                        x1={52}
                        x2={655}
                        y1={yy}
                        y2={yy}
                        stroke={g === 0 ? (isDark ? '#71717A' : '#3F3F46') : isDark ? '#27272A' : '#E4E4E7'}
                        strokeWidth={g === 0 ? 1.3 : 0.8}
                      />
                      <text x={44} y={yy + 4} textAnchor="end" fontSize="11" fill={isDark ? '#A1A1AA' : '#52525B'}>
                        {g > 0 ? `+${g}%` : `${g}%`}
                      </text>
                    </g>
                  )
                })}
                {['Before break', 'First 2 wks', 'First month', 'Months 2–3', 'Months 4–6'].map((lbl, i) => (
                  <text
                    key={lbl}
                    x={52 + ((655 - 52) * i) / 4}
                    y={302}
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
                    pts: [0, r.d0_14_pct, r.d0_30_pct, r.d30_90_pct, r.d90_180_pct ?? r.d30_90_pct],
                    col: [C_EXP, C_CONS, '#C96D4A', C_CORAL][idx],
                    dash: '',
                  })),
                  (() => {
                    const last = DATA.hiatus.All[DATA.hiatus.All.length - 1]
                    return {
                      name: `Rest of X · 9+ mo (${fmtInt(last.n)})`,
                      pts: [0, last.d0_14_pct, last.d0_30_pct, last.d30_90_pct, last.d90_180_pct ?? last.d30_90_pct],
                      col: isDark ? '#9CA3AF' : '#52525B',
                      dash: '5,4',
                    }
                  })(),
                ].map((s, si) => {
                  const xS = (i: number) => 52 + ((655 - 52) * i) / 4
                  const yS = (v: number) => 24 + (246 * (12 - v)) / 34
                  const d = s.pts.map((v, i) => `${i === 0 ? 'M' : 'L'}${xS(i)},${yS(v)}`).join(' ')
                  const ly = 44 + si * 28
                  return (
                    <g key={s.name}>
                      <path d={d} fill="none" stroke={s.col} strokeWidth={s.dash ? 2 : 2.6} strokeDasharray={s.dash} />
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
                      <line x1={670} x2={688} y1={ly} y2={ly} stroke={s.col} strokeWidth={2.5} strokeDasharray={s.dash} />
                      <text x={694} y={ly + 4} fontSize="11" fontWeight={600} fill={s.col}>
                        {s.name}
                      </text>
                    </g>
                  )
                })}
                <text x={52 + (655 - 52) / 4 + 10} y={24 + (246 * (12 - 8.4)) / 34 + 4} fontSize="11.5" fontWeight={700} fill={C_CORAL}>
                  +8.4% &ldquo;welcome back!&rdquo; bump
                </text>
              </svg>
              <div className="mt-4 rounded-md border-l-4 border-l-emerald-600 bg-zinc-100/80 px-4 py-3 text-xs leading-relaxed text-zinc-700 dark:bg-zinc-900/70 dark:text-zinc-300 sm:text-[13.5px]">
                <strong>TPOT has a much longer memory than mainstream Twitter:</strong>{' '}
                1–2 month breaks barely move the needle on TPOT (−2.4% likes, +2.9%
                views). People who return after 9+ months actually get an{' '}
                <strong>+8.4% welcome-back bump</strong>, while mainstream
                accounts lose <strong>−18.5%</strong>.
              </div>
            </>
          ) : (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div>
                <h4 className="mb-2 text-base font-semibold">
                  Who gets hit hardest by a 2+ month break?
                </h4>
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
                      <tr key={r.tier} className="border-b border-zinc-100 dark:border-zinc-800/60">
                        <td className="py-2 font-medium">
                          {['500–1.5k', '1.5k–5k', '5k–20k', '20k+'][i]}
                        </td>
                        <td className="py-2 text-right tabular-nums">{fmtInt(r.n)}</td>
                        <td
                          className={`py-2 text-right font-semibold tabular-nums ${
                            r.d30_90 < -10 ? 'text-rose-500' : ''
                          }`}
                        >
                          {fmtPct(r.d30_90, 1)}
                        </td>
                        <td className="py-2 text-right tabular-nums">{fmtPct(r.dv30_90, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <h4 className="mb-2 text-base font-semibold">
                  Does lurking in replies protect your reach?
                </h4>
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
                      <td className="py-2 font-medium">Went totally dark (0 replies)</td>
                      <td className="py-2 text-right tabular-nums">
                        {fmtInt(DATA.hiatus['Total Silence vs Reply-Lurking'][0].n)}
                      </td>
                      <td className="py-2 text-right font-semibold tabular-nums">
                        {fmtPct(DATA.hiatus['Total Silence vs Reply-Lurking'][0].d30_90_pct, 1)}
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {fmtPct(DATA.hiatus['Total Silence vs Reply-Lurking'][0].views_30_90_pct, 1)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 font-medium">Kept replying (10+ replies)</td>
                      <td className="py-2 text-right tabular-nums">
                        {fmtInt(DATA.hiatus['Total Silence vs Reply-Lurking'][1].n)}
                      </td>
                      <td className="py-2 text-right font-semibold text-rose-500 tabular-nums">
                        {fmtPct(DATA.hiatus['Total Silence vs Reply-Lurking'][1].d30_90_pct, 1)}
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {fmtPct(DATA.hiatus['Total Silence vs Reply-Lurking'][1].views_30_90_pct, 1)}
                      </td>
                    </tr>
                  </tbody>
                </table>
                <p className={`mt-2.5 text-xs ${MUTED}`}>
                  Nope—reply-lurking while quiet on your main feed did not cushion
                  the dip at all.
                </p>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* PART 4: THE 4 TYPES + SCATTER MAP */}
      <section className="space-y-4">
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${MUTED}`}>
            Part 4 · The 4 TPOT Archetypes
          </p>
          <h2 className="mt-1 text-2xl font-semibold sm:text-3xl" style={SERIF}>
            Where Every TPOT Account Lands
          </h2>
          <p className={`mt-1.5 max-w-3xl text-sm sm:text-[15px] ${BODY}`}>
            Click any box to filter the map. Larger ringed dots are our 24
            featured opted-in Community Archive accounts; smaller dots are
            anonymous TPOT accounts. Click any dot to inspect its numbers.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className={`${CARD} p-5`}>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-semibold">Click a Box to Filter</h3>
                <p className={`text-xs ${MUTED}`}>
                  7,028 active TPOT accounts (2024–2026) + 2.5-year growth.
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

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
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
                        <span className="font-semibold tabular-nums">{fmtInt(q.stat.med_followers)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className={MUTED}>Typical likes / post</span>
                        <span className="font-semibold tabular-nums">{q.stat.med_geomean.toFixed(1)}</span>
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

          <div className={`${CARD} p-5`}>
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
                Featured CA only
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
                      Active {selectedPt.wks}/104 wks · Longest break: {selectedPt.gap}d
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-3.5 tabular-nums">
                    <div>
                      <div className="font-bold">{fmtInt(selectedPt.f)}</div>
                      <div className={`text-[10.5px] ${MUTED}`}>Followers</div>
                    </div>
                    <div>
                      <div className="font-bold">{selectedPt.pw.toFixed(1)}/wk</div>
                      <div className={`text-[10.5px] ${MUTED}`}>Tweets</div>
                    </div>
                    <div>
                      <div className="font-bold">{selectedPt.geo.toFixed(1)}</div>
                      <div className={`text-[10.5px] ${MUTED}`}>Typical likes</div>
                    </div>
                    <div>
                      <div className="font-bold">{selectedPt.caq}</div>
                      <div className={`text-[10.5px] ${MUTED}`}>CA quoters</div>
                    </div>
                    <div>
                      <div className="font-bold">{Math.round(selectedPt.bm * 100)}</div>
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
      </section>

      {/* PART 5: EXAMPLE TWEETS (NATIVE ARCHIVE TWEETROW) + 2-YEAR SCHEDULES */}
      <section className="space-y-5">
        <div>
          <p className={`text-xs font-bold uppercase tracking-wider ${MUTED}`}>
            Part 5 · Real Examples From the Archive
          </p>
          <h2 className="mt-1 text-2xl font-semibold sm:text-3xl" style={SERIF}>
            Example Tweets &amp; Real 2-Year Schedules
          </h2>
          <p className={`mt-1.5 max-w-3xl text-sm sm:text-[15px] ${BODY}`}>
            Every example below is a real opted-in Community Archive member.
            Switch archetypes to see both their actual tweets (rendered straight
            from the archive) and their week-by-week posting barcode from Aug
            2024 to Aug 2026.
          </p>
        </div>

        <PillGroup
          value={exTab}
          onChange={setExTab}
          options={[
            { value: 'wellspring', label: 'Consistent Wellsprings' },
            { value: 'oracle', label: 'Rare Snipers / Oracles' },
            { value: 'comet', label: 'Bursty Comets' },
            { value: 'grinder', label: 'Volume Grinders' },
          ]}
        />

        {/* Native Archive Tweets */}
        <div className="space-y-3">
          <h3 className="text-base font-semibold">Example tweets</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {featuredTweetsForTab.map((item) => (
              <div key={item.tweet.id} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="rounded-full bg-zinc-200/80 px-2.5 py-0.5 font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                    {item.badge}
                  </span>
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                    <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                    {fmtInt(item.bookmarks)} bookmarks ({item.savesPer100Likes} per
                    100 likes)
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
            ))}
          </div>
        </div>

        {/* 104-Week Posting Barcodes */}
        <div className="space-y-3 pt-2">
          <h3 className="text-base font-semibold">
            2-year weekly posting schedules (Aug 2024 – Aug 2026)
          </h3>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {featuredCardsForTab.map((c) => {
              const maxW = Math.max(1, ...c.weeks)
              const barColor =
                exTab === 'wellspring'
                  ? C_INS
                  : exTab === 'oracle'
                    ? C_PURPLE
                    : exTab === 'comet'
                      ? C_EXP
                      : C_CONS
              return (
                <div key={c.handle} className={`${CARD} p-4`}>
                  <div className="flex items-baseline justify-between gap-2">
                    <Link
                      href={`/user/${encodeURIComponent(c.handle)}`}
                      className="text-sm font-bold hover:text-brand hover:underline"
                    >
                      @{c.handle}
                    </Link>
                    <span className={`text-xs font-medium ${MUTED}`}>
                      {fmtInt(c.followers)} followers
                    </span>
                  </div>
                  <div className={`mb-2.5 mt-0.5 text-[11.5px] ${MUTED}`}>
                    Active {c.active_wks}/104 wks · Longest break: {c.max_gap_d}d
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
                          fill={cnt > 0 ? barColor : isDark ? '#27272A' : '#E4E4E7'}
                          opacity={cnt > 0 ? 0.92 : 0.7}
                        >
                          <title>{`Week ${i + 1}/104: ${cnt} main-feed tweets`}</title>
                        </rect>
                      )
                    })}
                  </svg>
                  <div className={`mt-1 flex justify-between text-[10px] ${MUTED}`}>
                    <span>Aug 2024</span>
                    <span>Aug 2025</span>
                    <span>Aug 2026</span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-xs">
                    <div className="rounded bg-zinc-100/90 px-2 py-1.5 dark:bg-zinc-900">
                      <div className="font-bold tabular-nums">{c.posts_per_wk.toFixed(1)}/wk</div>
                      <div className={`text-[10.5px] ${MUTED}`}>Tweets</div>
                    </div>
                    <div className="rounded bg-zinc-100/90 px-2 py-1.5 dark:bg-zinc-900">
                      <div className="font-bold tabular-nums">{Math.round(c.geomean)}</div>
                      <div className={`text-[10.5px] ${MUTED}`}>Typical likes</div>
                    </div>
                    <div className="rounded bg-zinc-100/90 px-2 py-1.5 dark:bg-zinc-900">
                      <div className="font-bold tabular-nums">{c.ca_quoters}</div>
                      <div className={`text-[10.5px] ${MUTED}`}>CA quoters</div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* FOR DATA NERDS DRAWER */}
      <details className={`${CARD} group p-5`}>
        <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold">
          <span>For data nerds: Methodology, exact regressions &amp; caveats</span>
          <ChevronDown
            className="h-4 w-4 text-zinc-500 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className={`mt-4 grid grid-cols-1 gap-5 border-t border-zinc-200 pt-4 text-xs leading-relaxed dark:border-[#26262a] md:grid-cols-2 sm:text-[13px] ${BODY}`}>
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
              changes in baseline likes track changes in 25th-percentile views at{' '}
              <strong><em>r</em> = 0.847</strong>.
            </li>
            <li>
              <strong>Zero-overlap longitudinal design:</strong> Starting tier in
              2023 → posting habits in 2024–H1..2025–H1 (18 months) → ending tier
              in 2025–H2..2026–H1 (n = 3,059 Core TPOT).
            </li>
          </ul>
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong>Within-person dilution (Two-Way FE):</strong> Author +
              half-year fixed effects (5,302 TPOT authors, 33,339 half-years)
              give raw volume elasticity −0.123 (vs. −0.049 Non-TPOT), joint
              volume β = −0.345, and weekly entropy β = +0.322.
            </li>
            <li>
              <strong>Hiatus DiD:</strong> 27,763 breaks ≥30d (2,800 Core TPOT),
              adjusted by subtracting the median calendar-time drift of
              continuously active accounts (≥36 active months).
            </li>
            <li>
              <strong>Coverage &amp; privacy:</strong> Archive coverage is ~99%
              for 2022–2024, 91% in 2025, and 82% in 2026 (core correlations
              replicated on the 99%-coverage 2023–2024 window). Only opted-in
              Community Archive members are ever named.
            </li>
          </ul>
        </div>
      </details>
    </div>
  )
}
