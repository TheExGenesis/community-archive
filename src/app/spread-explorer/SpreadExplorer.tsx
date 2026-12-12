'use client'

// The TPOT spread explorer's real-usage map, ported from the explorer's
// static/app.js: one full-width hex map coloured on a dark-to-hot thermal
// continuum with ember fade-out and smooth playback interpolation, a month
// slider with play, named regions, highlighted accounts by username, hover
// details and a side panel for a clicked hex. The model map, posts and account
// lists of the local explorer are not part of this hosted version: the data is
// a static export of aggregate counts.
// Unlisted and dark only (src/providers/ThemeProvider.tsx forces the theme).

import { useEffect, useRef } from 'react'
import {
  activeStartMonth,
  applyHeatCooldown,
  LOW_TWEETS,
  realZ,
  WINDOW_HALF,
} from '@/lib/spreadExplorer/stats'
import { SPREAD_SUGGESTIONS } from '@/lib/spreadExplorer/suggestions'
import type {
  SpreadAnchor,
  SpreadMeta,
  SpreadVocab,
  SpreadWord,
} from '@/lib/spreadExplorer/types'

const API = '/api/spread-explorer'
const UNUSED = '#1c1c20'
const LOW_DATA = '#151518'

type RGB = [number, number, number]

const hexToRgb = (h: string): RGB => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
]

// Monotonically warming and brightening out of neutral dark charcoal so low
// usage and cooling embers light up continuously from the unlit map.
const THERMAL_STOPS: [number, RGB][] = [
  [0.0, hexToRgb('#1c1c20')],
  [0.1, hexToRgb('#2e1f23')],
  [0.22, hexToRgb('#4c2125')],
  [0.38, hexToRgb('#7f2124')],
  [0.54, hexToRgb('#bc2d22')],
  [0.7, hexToRgb('#eb631e')],
  [0.86, hexToRgb('#ffc145')],
  [1.0, hexToRgb('#fff8e1')],
]
const THERMAL_GRADIENT =
  'linear-gradient(90deg,#1c1c20 0%,#2e1f23 10%,#4c2125 22%,#7f2124 38%,#bc2d22 54%,#eb631e 70%,#ffc145 86%,#fff8e1 100%)'

const ATLAS = [
  '#6f9aa8',
  '#c9a66b',
  '#8d86b5',
  '#86a878',
  '#c98572',
  '#5f86b3',
  '#b58aa5',
  '#a9b46d',
  '#d1a08a',
  '#6aa596',
]
const FONT = '-apple-system, "Segoe UI", Helvetica, Arial, sans-serif'
// Space kept under the map so the uses-per-month chart stays on screen.
const BELOW_MAP = 140
const COOLDOWN_DECAY = 0.55
const PLAY_MONTHS_PER_SEC = 3.3
const VIDEO_SIZE = 720
const VIDEO_FPS = 30
const VIDEO_MIME_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
]

type Geometry = {
  W: number
  H: number
  r: number
  px: (x: number) => number
  py: (y: number) => number
}

type State = {
  meta: SpreadMeta | null
  vocab: SpreadVocab
  word: string
  t: number
  tf: number
  sel: number[]
  anchors: SpreadAnchor[]
  anchorText: string
  real: SpreadWord | null
  z: (number | null)[][] | null
  used: boolean[][] | null
  dispHeat: (number | null)[][] | null
  playing: boolean
  regionMode: number
  view: { z: number; x: number; y: number }
  playRaf: number
  playLastMs: number
  frame: { x0: number; x1: number; y0: number; y1: number } | null
  borders: number[][] | null
  regionColors: string[] | null
  geo: Geometry | null
  timelineGeo: { left: number; bw: number } | null
  loading: number
}

const esc = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string,
  )

function sampleStops(stops: [number, RGB][], t: number): RGB {
  const u = Math.max(0, Math.min(1, t))
  for (let i = 0; i < stops.length - 1; i++) {
    const [p0, c0] = stops[i]
    const [p1, c1] = stops[i + 1]
    if (u <= p1 || i === stops.length - 2) {
      const f = p1 > p0 ? (u - p0) / (p1 - p0) : 0
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f),
      ]
    }
  }
  return stops[stops.length - 1][1]
}

const rgbCss = (c: RGB) => `rgb(${c[0]},${c[1]},${c[2]})`

function thermalColor(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return LOW_DATA
  if (v <= 0) return UNUSED
  return rgbCss(sampleStops(THERMAL_STOPS, v))
}

const monthName = (m: string) =>
  new Date(m + '-15').toLocaleString('en', { month: 'short', year: 'numeric' })

async function api<T>(path: string): Promise<T> {
  const r = await fetch(API + path, { credentials: 'same-origin' })
  const body = (await r.json().catch(() => ({}))) as { error?: string }
  if (!r.ok) throw new Error(body.error || r.statusText)
  return body as T
}

function hexPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
) {
  ctx.beginPath()
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (30 + 60 * i)
    ctx[i ? 'lineTo' : 'moveTo'](cx + r * Math.cos(a), cy + r * Math.sin(a))
  }
  ctx.closePath()
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

export default function SpreadExplorer() {
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = root.current
    if (!el) return
    const $ = <T extends HTMLElement>(sel: string) => el.querySelector(sel) as T
    const S: State = {
      meta: null,
      vocab: [],
      word: 'vibe',
      t: 0,
      tf: 0,
      sel: [],
      anchors: [],
      anchorText: '',
      real: null,
      z: null,
      used: null,
      dispHeat: null,
      playing: false,
      regionMode: 1,
      view: { z: 1, x: 0, y: 0 },
      playRaf: 0,
      playLastMs: 0,
      frame: null,
      borders: null,
      regionColors: null,
      geo: null,
      timelineGeo: null,
      loading: 0,
    }
    const cleanups: (() => void)[] = []
    const on = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement | Window,
      type: K | string,
      fn: (ev: any) => void,
      opts?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, fn as EventListener, opts)
      cleanups.push(() =>
        target.removeEventListener(type, fn as EventListener, opts),
      )
    }

    // ---- geometry
    function frame() {
      if (S.frame) return S.frame
      const hx = S.meta!.hex
      const q = (v: number[], p: number) => {
        const o = v
          .map((x, i) => [x, hx.accounts[i]])
          .sort((a, b) => a[0] - b[0])
        const total = o.reduce((s, x) => s + x[1], 0)
        let run = 0
        for (const [x, w] of o) {
          run += w
          if (run >= p * total) return x
        }
        return o[o.length - 1][0]
      }
      const m = 3 * hx.size
      return (S.frame = {
        x0: q(hx.x, 0.01) - m,
        x1: q(hx.x, 0.99) + m,
        y0: q(hx.y, 0.01) - m,
        y1: q(hx.y, 0.99) + m,
      })
    }
    function geometry(cv: HTMLCanvasElement): Geometry {
      const hx = S.meta!.hex,
        f = frame(),
        pad = 10,
        W = cv.clientWidth,
        aspect = (f.y1 - f.y0) / (f.x1 - f.x0)
      // as tall as the viewport allows with the month chart still in view
      const top = cv.getBoundingClientRect().top + window.scrollY
      const H = Math.round(
        Math.max(
          260,
          Math.min(W * aspect, window.innerHeight - top - BELOW_MAP),
        ),
      )
      const k = Math.min(
        (W - 2 * pad) / (f.x1 - f.x0),
        (H - 2 * pad) / (f.y1 - f.y0),
      )
      const ox = (W - k * (f.x1 - f.x0)) / 2,
        oy = (H - k * (f.y1 - f.y0)) / 2
      const v = S.view
      const zx = (sx: number) => (sx - W / 2) * v.z + W / 2 + v.x * W
      const zy = (sy: number) => (sy - H / 2) * v.z + H / 2 + v.y * H
      return {
        W,
        H,
        r: hx.size * k * v.z,
        px: (x) => zx(ox + (x - f.x0) * k),
        py: (y) => zy(H - oy - (y - f.y0) * k),
      }
    }
    let viewFrame = 0
    function setView(z: number, x: number, y: number) {
      z = Math.max(0.35, Math.min(12, z))
      const lim = Math.max(0, z - 1) / 2 + 0.3
      S.view = {
        z,
        x: Math.max(-lim, Math.min(lim, x)),
        y: Math.max(-lim, Math.min(lim, y)),
      }
      cancelAnimationFrame(viewFrame)
      viewFrame = requestAnimationFrame(() => render())
    }

    // ---- regions
    function regionColor(r: number): string {
      const regions = S.meta!.regions
      const own = regions[r]?.colour_dark || regions[r]?.colour
      if (own) return own
      if (!S.regionColors) {
        // fallback: greedy atlas palette, touching regions differ
        const hx = S.meta!.hex,
          reg = S.meta!.hex_region,
          n = regions.length,
          reach = (1.8 * hx.size) ** 2
        const touch: Set<number>[] = Array.from({ length: n }, () => new Set())
        for (let a = 0; a < reg.length; a++)
          for (let b = a + 1; b < reg.length; b++)
            if (
              reg[a] !== reg[b] &&
              (hx.x[a] - hx.x[b]) ** 2 + (hx.y[a] - hx.y[b]) ** 2 < reach
            ) {
              touch[reg[a]].add(reg[b])
              touch[reg[b]].add(reg[a])
            }
        const pick = new Array<number>(n).fill(-1),
          used = new Array<number>(ATLAS.length).fill(0)
        Array.from({ length: n }, (_, i) => i)
          .sort((a, b) => touch[b].size - touch[a].size)
          .forEach((i) => {
            const taken = new Set(Array.from(touch[i]).map((j) => pick[j]))
            let best = -1
            ATLAS.forEach((_, c) => {
              if (!taken.has(c) && (best < 0 || used[c] < used[best])) best = c
            })
            pick[i] = best < 0 ? i % ATLAS.length : best
            used[pick[i]]++
          })
        S.regionColors = pick.map((c) => ATLAS[c])
      }
      return S.regionColors[r]
    }
    function regionBorders(): number[][] {
      if (S.borders) return S.borders
      const hx = S.meta!.hex,
        reg = S.meta!.hex_region,
        reach = (1.8 * hx.size) ** 2,
        out: number[][] = []
      const cell = new Map<string, number[]>()
      const key = (x: number, y: number) =>
        Math.round(x / (2 * hx.size)) + ':' + Math.round(y / (2 * hx.size))
      hx.x.forEach((x, h) => {
        const k = key(x, hx.y[h])
        if (!cell.has(k)) cell.set(k, [])
        cell.get(k)!.push(h)
      })
      hx.x.forEach((x, h) => {
        const cx = Math.round(x / (2 * hx.size)),
          cy = Math.round(hx.y[h] / (2 * hx.size))
        for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 1; j++)
            for (const n of cell.get(cx + i + ':' + (cy + j)) || []) {
              if (n <= h || reg[n] === reg[h]) continue
              const dx = hx.x[n] - x,
                dy = hx.y[n] - hx.y[h],
                d2 = dx * dx + dy * dy
              if (d2 > reach) continue
              const d = Math.sqrt(d2),
                mx = x + dx / 2,
                my = hx.y[h] + dy / 2
              const ux = ((-dy / d) * hx.size) / 2,
                uy = ((dx / d) * hx.size) / 2
              out.push([mx - ux, my - uy, mx + ux, my + uy])
            }
      })
      return (S.borders = out)
    }
    function drawRegions(
      ctx: CanvasRenderingContext2D,
      g: Geometry,
      political: boolean,
      zoom = S.view.z,
      originX = 0,
      originY = 0,
    ) {
      ctx.beginPath()
      for (const [x1, y1, x2, y2] of regionBorders()) {
        ctx.moveTo(g.px(x1), g.py(y1))
        ctx.lineTo(g.px(x2), g.py(y2))
      }
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.strokeStyle = political ? '#111113' : '#0e0e10b8'
      ctx.lineWidth = political
        ? Math.min(3.5, 1.8 + zoom * 0.25)
        : Math.min(3, 1.4 + zoom * 0.2)
      ctx.stroke()
      // names: biggest regions first; a label that would overlap one already placed waits until you zoom in
      const size = Math.min(14, 10.5 + (zoom - 1) * 0.9),
        placed: { x: number; y: number; w: number; h: number }[] = []
      ctx.font = `600 ${size}px ${FONT}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ;(
        ctx as CanvasRenderingContext2D & { letterSpacing?: string }
      ).letterSpacing = '0.7px'
      const byAccounts = S.meta!.regions.slice().sort(
        (a, b) => b.accounts - a.accounts,
      )
      for (const r of byAccounts) {
        const text = (r.short || r.name).toUpperCase(),
          lines = ['']
        for (const w of text.split(' ')) {
          const last = lines[lines.length - 1]
          if ((last + ' ' + w).length > 14 && last) lines.push(w)
          else lines[lines.length - 1] = (last + ' ' + w).trim()
        }
        const x = g.px(r.x),
          y = g.py(r.y)
        const w =
            Math.max(...lines.map((l) => ctx.measureText(l).width)) +
            size * 0.12 * 14 +
            10,
          h = lines.length * (size + 3) + 6
        if (
          x < originX - w ||
          x > originX + g.W + w ||
          y < originY - h ||
          y > originY + g.H + h
        )
          continue
        if (
          placed.some(
            (b) =>
              Math.abs(b.x - x) < (b.w + w) / 2 &&
              Math.abs(b.y - y) < (b.h + h) / 2,
          )
        )
          continue
        placed.push({ x, y, w, h })
        lines.forEach((line, i) => {
          const ly = y + (i - (lines.length - 1) / 2) * (size + 3)
          ctx.strokeStyle = '#0e0e10e0'
          ctx.lineWidth = 3.5
          ctx.strokeText(line, x, ly)
          ctx.fillStyle = '#ffffffee'
          ctx.fillText(line, x, ly)
        })
      }
      ctx.textAlign = 'start'
      ctx.textBaseline = 'alphabetic'
      ;(
        ctx as CanvasRenderingContext2D & { letterSpacing?: string }
      ).letterSpacing = '0px'
    }
    function drawAnchors(
      ctx: CanvasRenderingContext2D,
      g: Geometry,
      originX = 0,
      originY = 0,
    ) {
      const placed = S.anchors.filter((a) => !a.missing && a.hex >= 0)
      if (!placed.length) return
      const cx = originX + g.W / 2,
        cy = originY + g.H / 2
      ctx.font = `600 12px ${FONT}`
      const boxes: { x: number; y: number; w: number }[] = []
      placed.forEach((a) => {
        const x = g.px(a.x),
          y = g.py(a.y),
          label = '@' + a.handle,
          w = ctx.measureText(label).width + 12
        let dx = x - cx,
          dy = y - cy
        const d = Math.hypot(dx, dy) || 1
        dx /= d
        dy /= d
        let lx = x + dx * 90 - w / 2,
          ly = y + dy * 70
        lx = Math.max(originX + 4, Math.min(originX + g.W - w - 4, lx))
        ly = Math.max(originY + 14, Math.min(originY + g.H - 8, ly))
        for (
          let tries = 0;
          tries < 12 &&
          boxes.some(
            (b) => Math.abs(b.y - ly) < 20 && lx < b.x + b.w && b.x < lx + w,
          );
          tries++
        )
          ly += 20
        boxes.push({ x: lx, y: ly, w })
        ctx.strokeStyle = '#f2c14e'
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.lineTo(lx + w / 2, ly - 5)
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(x, y, 5, 0, 7)
        ctx.fillStyle = '#0e0e10'
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = '#111113ee'
        ctx.fillRect(lx, ly - 14, w, 19)
        ctx.strokeRect(lx, ly - 14, w, 19)
        ctx.fillStyle = '#f2c14e'
        ctx.fillText(label, lx + 6, ly)
      })
    }

    // ---- the map
    function hexFillColor(h: number, t0: number, t1: number, frac: number): string {
      const dh = S.dispHeat
      const v0 = dh![h][t0]
      if (frac <= 0.001 || t0 === t1) return thermalColor(v0)
      const v1 = dh![h][t1]
      if (v0 == null && v1 == null) return LOW_DATA
      const a = v0 ?? v1 ?? 0
      const b = v1 ?? v0 ?? 0
      return thermalColor(a + (b - a) * frac)
    }

    function drawMap() {
      const cv = $<HTMLCanvasElement>('canvas.spx-map')
      if (!cv.clientWidth || !S.meta) return
      const g = geometry(cv),
        dpr = window.devicePixelRatio || 1,
        hx = S.meta.hex
      cv.width = g.W * dpr
      cv.height = g.H * dpr
      cv.style.height = g.H + 'px'
      const ctx = cv.getContext('2d')!
      ctx.scale(dpr, dpr)
      S.geo = g
      const political = S.regionMode === 2
      const z = S.z
      if (!z && !political) return
      const T = S.meta.months.length
      const t0 = Math.max(0, Math.min(T - 1, Math.floor(S.tf)))
      const t1 = Math.min(T - 1, t0 + 1)
      const frac = Math.max(0, Math.min(1, S.tf - t0))
      for (let h = 0; h < hx.x.length; h++) {
        const c = political
          ? regionColor(S.meta.hex_region[h])
          : hexFillColor(h, t0, t1, frac)
        hexPath(ctx, g.px(hx.x[h]), g.py(hx.y[h]), g.r)
        ctx.fillStyle = c
        ctx.fill()
        ctx.strokeStyle = c
        ctx.lineWidth = 0.7
        ctx.stroke()
      }
      for (const h of S.sel) {
        hexPath(ctx, g.px(hx.x[h]), g.py(hx.y[h]), g.r * 0.94)
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = 2
        ctx.stroke()
      }
      if (S.regionMode) drawRegions(ctx, g, political)
      drawAnchors(ctx, g)
    }
    function hexAt(ev: MouseEvent): number {
      const cv = $<HTMLCanvasElement>('canvas.spx-map'),
        g = S.geo,
        hx = S.meta!.hex,
        b = cv.getBoundingClientRect()
      if (!g) return -1
      const x = ev.clientX - b.left,
        y = ev.clientY - b.top
      let best = -1,
        bd = g.r * g.r
      for (let h = 0; h < hx.x.length; h++) {
        const d = (g.px(hx.x[h]) - x) ** 2 + (g.py(hx.y[h]) - y) ** 2
        if (d < bd) {
          bd = d
          best = h
        }
      }
      return best
    }
    function drawTimeline() {
      const cv = $<HTMLCanvasElement>('canvas.spx-timeline'),
        dpr = window.devicePixelRatio || 1,
        W = cv.clientWidth,
        H = cv.clientHeight
      cv.width = W * dpr
      cv.height = H * dpr
      const ctx = cv.getContext('2d')!
      ctx.scale(dpr, dpr)
      const months = S.meta!.months,
        T = months.length,
        left = 46,
        bottom = 20,
        top = 10
      const total = S.real ? S.real.total : [],
        max = Math.max(1, ...total),
        bw = (W - left - 8) / T
      ctx.font = `11px ${FONT}`
      ctx.fillStyle = '#9a9aa3'
      ctx.fillText('uses / month', 4, 12)
      ctx.fillText(String(max), 4, top + 14)
      const gap = bw > 4 ? 2 : 0.5
      months.forEach((m, t) => {
        const x = left + t * bw,
          h = ((H - bottom - top) * (total[t] || 0)) / max
        if (t === S.t) {
          ctx.fillStyle = '#ffffff26'
          ctx.fillRect(x, top, Math.max(bw - gap, 2), H - bottom - top)
        }
        ctx.fillStyle = t === S.t ? '#ffc145' : '#d9633c'
        ctx.fillRect(x, H - bottom - h, bw - gap, h)
        if (m.endsWith('-01') || m.endsWith('-07')) {
          ctx.fillStyle = '#9a9aa3'
          ctx.fillText(monthName(m), x, H - 5)
        }
      })
      // Smooth fractional playhead line during glide playback
      const px = left + (S.tf + 0.5) * bw - gap / 2
      ctx.strokeStyle = '#fff8e1cc'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(px, top)
      ctx.lineTo(px, H - bottom)
      ctx.stroke()
      S.timelineGeo = { left, bw }
    }
    function drawCellChart() {
      const cv = $<HTMLCanvasElement>('canvas.spx-cellchart'),
        dpr = window.devicePixelRatio || 1,
        W = cv.clientWidth,
        H = cv.clientHeight
      if (!W) return
      cv.width = W * dpr
      cv.height = H * dpr
      const ctx = cv.getContext('2d')!
      ctx.scale(dpr, dpr)
      const T = S.meta!.months.length
      const y = (v: number) =>
          H / 2 - (Math.max(-3, Math.min(3, v)) / 3) * (H / 2 - 6),
        x = (t: number) => 6 + (t * (W - 12)) / (T - 1)
      ctx.strokeStyle = '#2a2a30'
      ctx.beginPath()
      ctx.moveTo(0, H / 2)
      ctx.lineTo(W, H / 2)
      ctx.stroke()
      ctx.fillStyle = '#ffffff22'
      ctx.fillRect(x(S.tf) - 2, 0, 4, H)
      if (S.z && S.sel.length) {
        ctx.beginPath()
        ctx.strokeStyle = '#e8875f'
        ctx.lineWidth = 1.8
        let pen = false
        for (let t = 0; t < T; t++) {
          const vs = S.sel
            .map((h) => S.z![h][t])
            .filter((v): v is number => v != null)
          if (!vs.length) {
            pen = false
            continue
          }
          const v = vs.reduce((a, b) => a + b, 0) / vs.length
          ctx[pen ? 'lineTo' : 'moveTo'](x(t), y(v))
          pen = true
        }
        ctx.stroke()
      }
      ctx.font = `10px ${FONT}`
      ctx.fillStyle = '#9a9aa3'
      ctx.fillText(
        "sd above or below this word's average, selected hexes",
        6,
        11,
      )
    }

    // ---- rendering
    let lastHashT = -1
    function render(opts?: { skipHash?: boolean }) {
      if (!S.meta) return
      const m = S.meta,
        now = monthName(m.months[S.t])
      $('.spx-month').textContent = now
      const slider = $<HTMLInputElement>('.spx-slider')
      slider.max = String(m.months.length - 1)
      slider.value = String(S.t)
      const uses = S.real ? S.real.total.reduce((a, b) => a + b, 0) : 0
      $('.spx-title').textContent = `How “${S.word}” spread · ${now}`
      $('.spx-sub').textContent = S.real
        ? `${uses.toLocaleString()} uses, ${monthName(m.months[0])} – ${monthName(m.months[m.months.length - 1])} · each hex is a cluster of accounts that talk to each other · dark charcoal = unused, warming through dark red to hot yellow/white as usage intensifies (3 months around ${now}, with ember fade-out)`
        : ''
      drawMap()
      drawTimeline()
      if (S.sel.length) drawCellChart()
      const caveats = m.caveats
        .map((c) => c.replace(/; one word at a time\b/i, '; 1–3 word phrases'))
        .join(' · ')
      $('.spx-foot').textContent =
        `${m.accounts.on_map.toLocaleString()} accounts on the map of ${m.accounts.listed.toLocaleString()} · scroll to zoom, drag to pan, double-click to reset · Space = play/pause, ←/→ = step · dark = unused or fewer than ${LOW_TWEETS} tweets · ${caveats} · export ${m.version}`
      if (!opts?.skipHash || S.t !== lastHashT) {
        lastHashT = S.t
        writeHash()
      }
    }
    async function loadWord() {
      $('.spx-err').textContent = ''
      const token = ++S.loading
      try {
        const real = await api<SpreadWord>(
          '/word?w=' + encodeURIComponent(S.word),
        )
        if (token !== S.loading) return // a newer word is on its way
        S.real = real
        const out = realZ(real.uses, S.meta!.tweets)
        S.z = out ? out.z : null
        S.used = out ? out.used : null
        S.dispHeat = out ? applyHeatCooldown(out.heat, COOLDOWN_DECAY) : null
        if (!real.known)
          $('.spx-err').textContent =
            `“${S.word}” wasn’t found in the index (1–3 words; multi-word phrases need enough total uses to be indexed).`
        else if (!out)
          $('.spx-err').textContent = `No uses of “${S.word}” in the window.`
      } catch (e) {
        $('.spx-err').textContent = String((e as Error).message || e)
        S.real = null
        S.z = null
        S.used = null
        S.dispHeat = null
      }
      render()
      if (S.sel.length) showPanel()
    }
    async function loadAnchors() {
      const t = S.anchorText.trim()
      try {
        S.anchors = t
          ? (
              await api<{ anchors: SpreadAnchor[] }>(
                '/anchors?handles=' + encodeURIComponent(t),
              )
            ).anchors
          : []
      } catch (e) {
        $('.spx-err').textContent = String((e as Error).message || e)
        return
      }
      const missing = S.anchors
        .filter((a) => a.missing)
        .map((a) => '@' + a.handle)
      const off = S.anchors
        .filter((a) => !a.missing && a.hex < 0)
        .map((a) => '@' + a.handle)
      $('.spx-err').textContent = [
        missing.length ? 'Not found: ' + missing.join(', ') : '',
        off.length ? 'Not on the map: ' + off.join(', ') : '',
      ]
        .filter(Boolean)
        .join(' · ')
      render()
    }

    // ---- hover
    function regionTip(h: number): string {
      const r = S.meta!.regions[S.meta!.hex_region[h]]
      if (!r) return ''
      return (
        `<br><span class="d">region:</span> <b>${esc(r.name)}</b> <span class="d">· ${r.accounts.toLocaleString()} accounts</span>` +
        `<br><span class="d">${r.reps
          .slice(0, 5)
          .map((x) => '@' + esc(x))
          .join(
            ', ',
          )}</span><br><span class="d">region's words: ${esc(r.terms.slice(0, 8).join(', '))}</span>`
      )
    }
    function tip(ev: MouseEvent) {
      const h = hexAt(ev),
        tipEl = $('.spx-tip')
      if (h < 0 || !S.meta) {
        tipEl.style.display = 'none'
        return
      }
      const m = S.meta,
        hx = m.hex,
        lo = Math.max(0, S.t - WINDOW_HALF),
        hi = Math.min(m.months.length - 1, S.t + WINDOW_HALF)
      let uses = 0,
        tweets = 0
      for (let t = lo; t <= hi; t++) {
        uses += S.real ? S.real.uses[h][t] : 0
        tweets += m.tweets[h][t]
      }
      const z = S.z && S.z[h][S.t]
      const dh = S.dispHeat && S.dispHeat[h][S.t]
      const cooling = !uses && dh != null && dh > 0.02
      const sd = z != null ? (z >= 0 ? '+' : '') + z.toFixed(1) + ' sd' : '—'
      const reps = hx.reps[h]
        .slice(0, 5)
        .map(
          (r) =>
            `<span class="${r.ca ? 'ca' : 'acc'}">@${esc(r.handle)}</span>`,
        )
        .join(', ')
      tipEl.innerHTML =
        `<b>${hx.accounts[h]} accounts</b> <span class="d">· ${hx.ca[h]} in the Community Archive</span><br>` +
        `<span class="d">this window:</span> ${uses} uses in ${tweets.toLocaleString()} tweets<br>` +
        `<span class="d">intensity:</span> ${uses ? sd : cooling ? `cooling down (afterglow ${Math.round(dh! * 100)}%)` : 'not used'}` +
        (reps ? `<br><span class="d">central accounts:</span> ${reps}` : '') +
        (m.hex_terms[h] && m.hex_terms[h].length
          ? `<br><span class="d">this cell's words:</span> ${esc(m.hex_terms[h].join(', '))}`
          : '') +
        regionTip(h)
      tipEl.style.display = 'block'
      tipEl.style.left =
        Math.min(window.innerWidth - 320, ev.clientX + 14) + 'px'
      tipEl.style.top = ev.clientY + 14 + 'px'
    }

    // ---- side panel for the selected hexes (aggregate data only: no posts in the hosted version)
    function showPanel() {
      root.current?.classList.toggle('drawer', S.sel.length > 0)
      if (!S.sel.length) {
        render()
        return
      }
      const m = S.meta!,
        hx = m.hex,
        n = S.sel.reduce((a, h) => a + hx.accounts[h], 0),
        ca = S.sel.reduce((a, h) => a + hx.ca[h], 0)
      $('.spx-celltitle').textContent =
        S.sel.length === 1
          ? `Cell ${S.sel[0]} · ${n} accounts`
          : `${S.sel.length} cells · ${n} accounts`
      const total = S.real
        ? S.sel.reduce(
            (a, h) => a + S.real!.uses[h].reduce((x, y) => x + y, 0),
            0,
          )
        : 0
      $('.spx-cellsub').textContent =
        `${ca} in the Community Archive · ${total.toLocaleString()} uses of “${S.word}” over all months`
      const regions = Array.from(new Set(S.sel.map((h) => m.hex_region[h])))
        .map((r) => m.regions[r])
        .filter(Boolean)
      $('.spx-list').innerHTML =
        `<h4>Central accounts</h4>` +
        S.sel
          .map(
            (h) =>
              `<div class="row"><span class="d">cell ${h}</span><span>${hx.reps[h].map((r) => `<a target="_blank" rel="noopener" href="https://x.com/${esc(r.handle)}">@${esc(r.handle)}</a>${r.ca ? '<span class="ca">CA</span>' : ''}`).join(', ') || '<span class="d">none</span>'}</span></div>`,
          )
          .join('') +
        `<h4>Words of these cells</h4><div class="row"><span>${esc(S.sel.flatMap((h) => m.hex_terms[h] || []).join(', ')) || '<span class="d">none</span>'}</span></div>` +
        (regions.length
          ? `<h4>Region${regions.length > 1 ? 's' : ''}</h4>` +
            regions
              .map(
                (r) =>
                  `<div class="row"><span><b>${esc(r.name)}</b>${r.note ? ` <span class="d">· ${esc(r.note)}</span>` : ''}<br><span class="d">${r.reps
                    .slice(0, 6)
                    .map((x) => '@' + esc(x))
                    .join(', ')}</span></span></div>`,
              )
              .join('')
          : '') +
        `<p class="d note">This page shows counts only: no posts and no per-account lists.</p>`
      render()
    }

    // ---- word picker: suggestions from the vocabulary as you type
    function showPicker(filter: string) {
      const f = filter.trim().toLowerCase().replace(/\s+/g, ' '),
        picker = $('.spx-picker')
      const row = (w: string, n: number | undefined) =>
        `<div class="w${w === S.word ? ' cur' : ''}" data-w="${esc(w)}"><span>${esc(w)}</span><span>${n == null ? '' : n.toLocaleString()}</span></div>`
      const cols =
        '<div class="cols"><span>word or phrase</span><span>uses since 2024</span></div>'
      if (!f) {
        // nothing typed yet: the curated words and phrases, not the most used ones ("the", "to", …)
        const count = new Map(S.vocab)
        picker.innerHTML =
          '<div class="hint">Type any word or 2–3 word phrase, or try one of these</div>' +
          cols +
          SPREAD_SUGGESTIONS.map(
            (g) =>
              `<div class="group">${esc(g.group)}</div>` +
              g.words.map((w) => row(w, count.get(w))).join(''),
          ).join('')
        picker.scrollTop = 0
        picker.style.display = 'block'
        return
      }
      const words = S.vocab.filter((w) => w[0].startsWith(f)).slice(0, 20)
      picker.innerHTML =
        (!words.some((w) => w[0] === f)
          ? `<div class="any" data-w="${esc(f)}">Search “${esc(f)}” <span>Enter</span></div>`
          : '') +
        (words.length ? cols : '') +
        words.map((w) => row(w[0], w[1])).join('')
      picker.style.display = picker.innerHTML ? 'block' : 'none'
    }

    // ---- URL state
    function writeHash() {
      const p = new URLSearchParams({ w: S.word, t: String(S.t) })
      if (S.sel.length) p.set('c', S.sel.join('.'))
      if (S.anchorText.trim()) p.set('a', S.anchorText.replace(/\s+/g, ''))
      if (S.regionMode !== 1) p.set('r', String(S.regionMode))
      history.replaceState(null, '', '#' + p)
    }
    function readHash() {
      const p = new URLSearchParams(location.hash.slice(1)),
        n = S.meta!.months.length
      if (p.get('w')) S.word = p.get('w')!
      if (p.get('t')) {
        S.t = Math.max(0, Math.min(n - 1, +p.get('t')! || 0))
        S.tf = S.t
      }
      S.sel = (p.get('c') || '')
        .split('.')
        .filter(Boolean)
        .map(Number)
        .filter((h) => h >= 0 && h < S.meta!.hex.x.length)
      S.anchorText = p.get('a') || ''
      if (p.get('r') != null)
        S.regionMode = Math.max(0, Math.min(2, +p.get('r')! || 0))
    }
    function setT(t: number) {
      const n = S.meta!.months.length
      S.t = (t + n) % n
      S.tf = S.t
      render()
    }
    function stopPlayback() {
      if (S.playRaf) {
        cancelAnimationFrame(S.playRaf)
        S.playRaf = 0
      }
    }
    function play(onOff: boolean) {
      stopPlayback()
      S.playing = onOff
      $('.spx-play').textContent = onOff ? '❚❚' : '▶'
      $('.spx-play').classList.toggle('on', onOff)
      if (!onOff || !S.meta) return
      const n = S.meta.months.length
      const startT = S.real ? activeStartMonth(S.real.total, 3) : 0
      const loopSpan = Math.max(1, n - 1 - startT)
      if (S.tf >= n - 1) S.tf = startT
      S.playLastMs = performance.now()
      const tick = (now: number) => {
        if (!S.playing || !S.meta) return
        const dt = Math.min(0.1, (now - S.playLastMs) / 1000)
        S.playLastMs = now
        S.tf += dt * PLAY_MONTHS_PER_SEC
        if (S.tf >= n - 1) S.tf = startT + ((S.tf - startT) % loopSpan)
        S.t = Math.min(n - 1, Math.floor(S.tf))
        render({ skipHash: true })
        S.playRaf = requestAnimationFrame(tick)
      }
      S.playRaf = requestAnimationFrame(tick)
    }

    // ---- square WebM video exporter (title + map + histogram)
    let exportingVideo = false
    let cancelVideo: (() => void) | null = null
    async function exportSquareVideo() {
      if (exportingVideo) {
        cancelVideo?.()
        return
      }
      if (!S.meta || !S.real || !S.dispHeat) return
      const btn = $<HTMLButtonElement>('.spx-video')
      if (
        typeof MediaRecorder === 'undefined' ||
        typeof HTMLCanvasElement.prototype.captureStream !== 'function'
      ) {
        $('.spx-err').textContent =
          'Video export is not supported in this browser.'
        return
      }
      const mimeType =
        VIDEO_MIME_CANDIDATES.find((t) => MediaRecorder.isTypeSupported(t)) ||
        ''
      exportingVideo = true
      btn.classList.add('on')
      btn.textContent = 'WebM 0%'
      $('.spx-err').textContent = ''
      let stream: MediaStream | null = null
      let aborted = false
      try {
        const m = S.meta
        const hx = m.hex
        const T = m.months.length
        const political = S.regionMode === 2
        const usesTotal = S.real.total.reduce((a, b) => a + b, 0)
        const rangeLabel = `${monthName(m.months[0])} – ${monthName(m.months[T - 1])}`

        const SIZE = VIDEO_SIZE
        const cv = document.createElement('canvas')
        cv.width = SIZE
        cv.height = SIZE
        const ctx = cv.getContext('2d')!

        const padOuter = 14
        const mapX = padOuter
        const mapY = 62
        const mapW = SIZE - padOuter * 2
        const mapH = 532
        const histX = padOuter
        const histY = mapY + mapH + 10
        const histW = mapW
        const histH = 92

        // Fit map cleanly inside the square card
        const f = frame()
        const mapPad = 12
        const k = Math.min(
          (mapW - 2 * mapPad) / (f.x1 - f.x0),
          (mapH - 2 * mapPad) / (f.y1 - f.y0),
        )
        const ox = mapX + (mapW - k * (f.x1 - f.x0)) / 2
        const oy = mapY + (mapH - k * (f.y1 - f.y0)) / 2
        const g: Geometry = {
          W: mapW,
          H: mapH,
          r: hx.size * k,
          px: (x) => ox + (x - f.x0) * k,
          py: (y) => mapY + mapH - (oy - mapY) - (y - f.y0) * k,
        }

        const legW = 112
        const legH = 9
        const legGrad = ctx.createLinearGradient(0, 0, legW, 0)
        for (const [stop, c] of THERMAL_STOPS) {
          legGrad.addColorStop(stop, rgbCss(c))
        }

        const totalArr = S.real.total
        const maxUses = Math.max(1, ...totalArr)
        const startT = activeStartMonth(totalArr, 3)
        const spanMonths = Math.max(1, T - 1 - startT)
        const animMs =
          Math.max(5.5, Math.min(14, spanMonths / PLAY_MONTHS_PER_SEC)) * 1000
        const holdMs = 1200
        const totalMs = animMs + holdMs

        const drawFrame = (tf: number) => {
          const t0 = Math.min(T - 1, Math.floor(tf))
          const t1 = Math.min(T - 1, t0 + 1)
          const frac = tf - t0
          const nowLabel = monthName(m.months[t0])

          // Canvas backdrop
          ctx.fillStyle = '#0e0e10'
          ctx.fillRect(0, 0, SIZE, SIZE)

          // Title + subtitle
          ctx.fillStyle = '#e8e8ea'
          ctx.font = `700 21px ${FONT}`
          ctx.fillText(`How “${S.word}” spread · ${nowLabel}`, padOuter + 2, 30)
          ctx.fillStyle = '#9a9aa3'
          ctx.font = `12px ${FONT}`
          ctx.fillText(
            `${usesTotal.toLocaleString()} uses · ${rangeLabel}`,
            padOuter + 2,
            49,
          )

          // Map card background + border
          roundRectPath(ctx, mapX, mapY, mapW, mapH, 10)
          ctx.fillStyle = '#111113'
          ctx.fill()
          ctx.strokeStyle = '#1c1c21'
          ctx.lineWidth = 1
          ctx.stroke()

          // Clipped hex map
          ctx.save()
          roundRectPath(ctx, mapX + 1, mapY + 1, mapW - 2, mapH - 2, 9)
          ctx.clip()
          for (let h = 0; h < hx.x.length; h++) {
            const c = political
              ? regionColor(m.hex_region[h])
              : hexFillColor(h, t0, t1, frac)
            hexPath(ctx, g.px(hx.x[h]), g.py(hx.y[h]), g.r)
            ctx.fillStyle = c
            ctx.fill()
            ctx.strokeStyle = c
            ctx.lineWidth = 0.7
            ctx.stroke()
          }
          if (S.regionMode) drawRegions(ctx, g, political, 1, mapX, mapY)
          drawAnchors(ctx, g, mapX, mapY)

          // Thermal legend pill inside top-right of map card
          if (!political) {
            const pillW = 216
            const pillH = 22
            const pillX = mapX + mapW - pillW - 10
            const pillY = mapY + 10
            roundRectPath(ctx, pillX, pillY, pillW, pillH, 6)
            ctx.fillStyle = '#0e0e10d8'
            ctx.fill()
            ctx.fillStyle = '#9a9aa3'
            ctx.font = `11px ${FONT}`
            ctx.textBaseline = 'middle'
            ctx.fillText('0 / quiet', pillX + 8, pillY + pillH / 2)
            ctx.save()
            ctx.translate(pillX + 56, pillY + (pillH - legH) / 2)
            roundRectPath(ctx, 0, 0, legW, legH, 3)
            ctx.fillStyle = legGrad
            ctx.fill()
            ctx.restore()
            ctx.fillStyle = '#9a9aa3'
            ctx.fillText('intense', pillX + 56 + legW + 6, pillY + pillH / 2)
            ctx.textBaseline = 'alphabetic'
          }
          ctx.restore()

          // Histogram card
          roundRectPath(ctx, histX, histY, histW, histH, 10)
          ctx.fillStyle = '#111113'
          ctx.fill()
          ctx.strokeStyle = '#1c1c21'
          ctx.lineWidth = 1
          ctx.stroke()

          const hLeft = histX + 50
          const hTop = histY + 18
          const hBottom = histY + histH - 20
          const hPlotH = hBottom - hTop
          const bw = (histW - 60) / T
          const gap = bw > 4 ? 2 : 0.5
          ctx.font = `10.5px ${FONT}`
          ctx.fillStyle = '#9a9aa3'
          ctx.fillText('uses / month', histX + 8, histY + 14)
          ctx.fillText(maxUses.toLocaleString(), histX + 8, hTop + 12)
          for (let t = 0; t < T; t++) {
            const x = hLeft + t * bw
            const bh = (hPlotH * (totalArr[t] || 0)) / maxUses
            if (t === t0) {
              ctx.fillStyle = '#ffffff26'
              ctx.fillRect(x, hTop, Math.max(bw - gap, 2), hPlotH)
            }
            ctx.fillStyle = t === t0 ? '#ffc145' : '#d9633c'
            ctx.fillRect(x, hBottom - bh, Math.max(bw - gap, 1), bh)
            const mo = m.months[t]
            if (
              (mo.endsWith('-01') || mo.endsWith('-07')) &&
              x + 42 <= histX + histW - 6
            ) {
              ctx.fillStyle = '#9a9aa3'
              ctx.fillText(monthName(mo), x, histY + histH - 6)
            }
          }
          const playX = hLeft + (tf + 0.5) * bw - gap / 2
          ctx.strokeStyle = '#fff8e1cc'
          ctx.lineWidth = 1.5
          ctx.beginPath()
          ctx.moveTo(playX, hTop)
          ctx.lineTo(playX, hBottom)
          ctx.stroke()

          // Footer credit line
          ctx.font = `10.5px ${FONT}`
          ctx.fillStyle = '#70707a'
          ctx.fillText(
            `${m.accounts.on_map.toLocaleString()} accounts · 3-month window with ember fade-out`,
            padOuter + 2,
            SIZE - 7,
          )
          ctx.textAlign = 'right'
          ctx.fillText(
            'community-archive.org/spread-explorer',
            SIZE - padOuter - 2,
            SIZE - 7,
          )
          ctx.textAlign = 'start'
        }

        // Paint initial frame before starting captureStream so frame 0 is never blank
        drawFrame(startT)
        stream = cv.captureStream(VIDEO_FPS)
        const chunks: Blob[] = []
        const recorder = new MediaRecorder(stream, {
          ...(mimeType ? { mimeType } : {}),
          videoBitsPerSecond: 4_500_000,
        })
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data)
        }
        const stopped = new Promise<void>((resolve, reject) => {
          recorder.onstop = () => resolve()
          recorder.onerror = (ev) =>
            reject(
              (ev as unknown as { error?: Error }).error ||
                new Error('MediaRecorder error'),
            )
        })

        let rafId = 0
        cancelVideo = () => {
          aborted = true
          cancelAnimationFrame(rafId)
          if (recorder.state !== 'inactive') recorder.stop()
        }

        recorder.start(250)
        const startMs = performance.now()
        let lastPct = -1
        await new Promise<void>((resolve) => {
          const step = (now: number) => {
            if (cancelled || aborted) {
              resolve()
              return
            }
            const elapsed = now - startMs
            const progress = Math.min(1, elapsed / animMs)
            const tf = Math.min(T - 1, startT + progress * spanMonths)
            drawFrame(tf)
            const pct = Math.min(99, Math.round((elapsed / totalMs) * 100))
            if (pct !== lastPct) {
              lastPct = pct
              btn.textContent = `WebM ${pct}%`
            }
            if (elapsed >= totalMs) {
              resolve()
              return
            }
            rafId = requestAnimationFrame(step)
          }
          rafId = requestAnimationFrame(step)
        })

        if (recorder.state !== 'inactive') recorder.stop()
        await stopped
        if (cancelled || aborted) return

        const actualType = recorder.mimeType || mimeType || 'video/webm'
        const ext = actualType.includes('mp4') ? 'mp4' : 'webm'
        const blob = new Blob(chunks, { type: actualType })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `spread-${S.word.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'map'}.${ext}`
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 10_000)
      } catch (e) {
        if (!aborted)
          $('.spx-err').textContent =
            'Video export failed: ' + String((e as Error).message || e)
      } finally {
        stream?.getTracks().forEach((tr) => tr.stop())
        cancelVideo = null
        exportingVideo = false
        btn.classList.remove('on')
        btn.textContent = 'Export WebM'
      }
    }

    let cancelled = false
    ;(async function init() {
      try {
        S.meta = await api<SpreadMeta>('/meta')
      } catch (e) {
        $('.spx-err').textContent = String((e as Error).message || e)
        return
      }
      if (cancelled) return
      const wordInput = $<HTMLInputElement>('.spx-word'),
        anchorsInput = $<HTMLInputElement>('.spx-anchors'),
        picker = $('.spx-picker')
      const mergeVocab = (extra: SpreadVocab) => {
        if (cancelled || !extra.length) return
        S.vocab = S.vocab.concat(extra).sort((a, b) => b[1] - a[1])
        if (picker.style.display === 'block') showPicker(wordInput.value)
      }
      // Load 1-word vocab first so autocomplete is ready immediately, then
      // stream in 2–3 word phrase suggestions in the background without
      // blocking initial map load.
      void api<SpreadVocab>('/vocab')
        .then((words) => {
          mergeVocab(words)
          return api<SpreadVocab>('/phrases-vocab').catch(
            () => [] as SpreadVocab,
          )
        })
        .then(mergeVocab)
        .catch(() => {})
      S.t = S.meta.months.length - 1
      S.tf = S.t
      readHash()
      wordInput.value = S.word
      anchorsInput.value = S.anchorText
      const pick = (w: string) => {
        w = w.trim().toLowerCase().replace(/\s+/g, ' ')
        picker.style.display = 'none'
        wordInput.blur()
        if (w) {
          S.word = w
          wordInput.value = w
          loadWord()
        } else wordInput.value = S.word
      }
      on(wordInput, 'focus', () => {
        wordInput.select()
        showPicker('')
      })
      on(wordInput, 'input', () => showPicker(wordInput.value))
      on(wordInput, 'keydown', (ev: KeyboardEvent) => {
        if (ev.key === 'Enter') pick(wordInput.value)
        if (ev.key === 'Escape') pick('')
      })
      on(wordInput, 'blur', () =>
        setTimeout(() => {
          picker.style.display = 'none'
          wordInput.value = S.word
        }, 150),
      )
      on(picker, 'mousedown', (ev: MouseEvent) => {
        const row = (ev.target as HTMLElement).closest(
          '[data-w]',
        ) as HTMLElement | null
        if (row) {
          ev.preventDefault()
          pick(row.dataset.w || '')
        }
      })
      on(anchorsInput, 'change', () => {
        S.anchorText = anchorsInput.value
        loadAnchors()
      })
      on($('.spx-slider'), 'input', (e: Event) => {
        play(false)
        setT(+(e.target as HTMLInputElement).value)
      })
      on($('.spx-play'), 'click', () => play(!S.playing))
      on($('.spx-video'), 'click', () => {
        play(false)
        void exportSquareVideo()
      })
      on(window, 'keydown', (ev: KeyboardEvent) => {
        const tag = (ev.target as HTMLElement | null)?.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA') return
        if (ev.code === 'Space') {
          ev.preventDefault()
          play(!S.playing)
        } else if (ev.key === 'ArrowRight') {
          ev.preventDefault()
          play(false)
          setT(S.t + 1)
        } else if (ev.key === 'ArrowLeft') {
          ev.preventDefault()
          play(false)
          setT(S.t - 1)
        }
      })
      const regionButtons = Array.from(
        el.querySelectorAll<HTMLButtonElement>('.spx-regions button'),
      )
      const showRegionMode = () => {
        regionButtons.forEach((b) => {
          const active = +b.dataset.mode! === S.regionMode
          b.classList.toggle('on', active)
          b.setAttribute('aria-pressed', String(active))
        })
        // the word's colour scale means nothing while regions are filled
        $('.spx-legend').style.visibility =
          S.regionMode === 2 ? 'hidden' : 'visible'
      }
      showRegionMode()
      regionButtons.forEach((b) =>
        on(b, 'click', () => {
          S.regionMode = +b.dataset.mode!
          showRegionMode()
          render()
        }),
      )
      on(anchorsInput, 'keydown', (ev: KeyboardEvent) => {
        if (ev.key === 'Enter') anchorsInput.blur()
      })
      on($('.spx-close'), 'click', () => {
        S.sel = []
        showPanel()
      })
      const cv = $<HTMLCanvasElement>('canvas.spx-map')
      let drag: { x: number; y: number; vx: number; vy: number } | null = null,
        moved = false
      on(
        cv,
        'wheel',
        (ev: WheelEvent) => {
          ev.preventDefault()
          const b = cv.getBoundingClientRect(),
            v = S.view,
            z = Math.max(
              0.35,
              Math.min(12, v.z * Math.exp(-ev.deltaY * 0.0015)),
            )
          const mx = ev.clientX - b.left - b.width / 2,
            my = ev.clientY - b.top - b.height / 2,
            f = z / v.z
          setView(
            z,
            (mx - (mx - v.x * b.width) * f) / b.width,
            (my - (my - v.y * b.height) * f) / b.height,
          )
        },
        { passive: false },
      )
      on(cv, 'mousedown', (ev: MouseEvent) => {
        drag = { x: ev.clientX, y: ev.clientY, vx: S.view.x, vy: S.view.y }
        moved = false
      })
      on(window, 'mouseup', () => {
        drag = null
      })
      on(cv, 'dblclick', () => setView(1, 0, 0))
      on(cv, 'mousemove', (ev: MouseEvent) => {
        if (
          drag &&
          (moved || Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) > 4)
        ) {
          moved = true
          $('.spx-tip').style.display = 'none'
          const b = cv.getBoundingClientRect()
          setView(
            S.view.z,
            drag.vx + (ev.clientX - drag.x) / b.width,
            drag.vy + (ev.clientY - drag.y) / b.height,
          )
        } else tip(ev)
      })
      on(cv, 'mouseleave', () => {
        $('.spx-tip').style.display = 'none'
      })
      on(cv, 'click', (ev: MouseEvent) => {
        if (moved) {
          moved = false
          return
        }
        const h = hexAt(ev)
        if (h < 0) return
        if (ev.shiftKey)
          S.sel = S.sel.includes(h)
            ? S.sel.filter((x) => x !== h)
            : S.sel.concat(h)
        else S.sel = S.sel.length === 1 && S.sel[0] === h ? [] : [h]
        play(false)
        showPanel()
      })
      on($('.spx-timeline'), 'click', (ev: MouseEvent) => {
        const g = S.timelineGeo,
          b = (ev.target as HTMLElement).getBoundingClientRect()
        if (!g) return
        play(false)
        setT(
          Math.max(
            0,
            Math.min(
              S.meta!.months.length - 1,
              Math.floor((ev.clientX - b.left - g.left) / g.bw),
            ),
          ),
        )
      })
      on(window, 'resize', () => render())
      on(window, 'hashchange', () => {
        const w = S.word,
          a = S.anchorText
        readHash()
        wordInput.value = S.word
        anchorsInput.value = S.anchorText
        showRegionMode()
        if (S.word !== w) loadWord()
        else if (S.anchorText !== a) loadAnchors()
        else showPanel()
      })
      if (S.anchorText) await loadAnchors()
      root.current?.classList.toggle('drawer', S.sel.length > 0)
      await loadWord()
    })()

    return () => {
      cancelled = true
      cancelVideo?.()
      stopPlayback()
      cancelAnimationFrame(viewFrame)
      cleanups.forEach((fn) => fn())
    }
  }, [])

  return (
    <div className="spx" ref={root}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <header>
        <span className="wordbox">
          <label htmlFor="spx-word">Word / phrase</label>
          <input
            id="spx-word"
            className="spx-word"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="word or 2–3 word phrase"
          />
          <div className="spx-picker" />
        </span>
        <button type="button" className="spx-play" title="Play / pause">
          ▶
        </button>
        <input
          className="spx-slider"
          type="range"
          min={0}
          max={0}
          defaultValue={0}
          aria-label="Month"
        />
        <span className="spx-month" />
        <span title="Pin accounts on the map to see where they sit. Type X usernames separated by commas, then press Enter.">
          <label htmlFor="spx-anchors">Find accounts</label>
          <input
            id="spx-anchors"
            className="spx-anchors"
            type="text"
            placeholder="X usernames, e.g. @alice, @bob"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </span>
        <span className="regions">
          <label id="spx-regions-label">Regions</label>
          <span
            className="spx-regions"
            role="group"
            aria-labelledby="spx-regions-label"
          >
            <button
              type="button"
              data-mode="0"
              title="No region outlines or names"
            >
              Off
            </button>
            <button
              type="button"
              data-mode="1"
              title="Outline and name the map’s regions, over the word’s colours"
            >
              Borders
            </button>
            <button
              type="button"
              data-mode="2"
              title="Fill each region with its own colour, like countries on a map (hides the word’s colours)"
            >
              Countries
            </button>
          </span>
        </span>
        <button
          type="button"
          className="spx-video"
          title="Record and download a square 30fps WebM video with the title, map, and histogram (click again to cancel)"
        >
          Export WebM
        </button>
      </header>
      <main>
        <h1 className="spx-title" />
        <div className="spx-sub" />
        <div className="map">
          <span
            className="spx-legend"
            title="Dark charcoal = unused, warming through dark red to hot yellow/white as usage intensifies"
          >
            0 / quiet <i /> intense
          </span>
          <canvas className="spx-map" />
        </div>
        <canvas className="spx-timeline" />
        <div className="spx-foot" />
        <div className="spx-err" />
      </main>
      <aside>
        <button type="button" className="spx-close" title="Close">
          ✕
        </button>
        <div className="head">
          <h3 className="spx-celltitle" />
          <div className="d spx-cellsub" />
          <canvas className="spx-cellchart" />
        </div>
        <div className="spx-list" />
      </aside>
      <div className="spx-tip" />
    </div>
  )
}

const CSS = `
.spx { --bg:#0e0e10; --panel:#17171a; --line:#2a2a30; --text:#e8e8ea; --dim:#9a9aa3; --accent:#f2c14e;
  background:var(--bg); color:var(--text); font:14px/1.4 ${FONT}; min-height:calc(100vh - 3.5rem); position:relative; }
.spx * { box-sizing:border-box; }
.spx header { display:flex; flex-wrap:wrap; gap:8px 16px; align-items:center; padding:8px 16px; border-bottom:1px solid var(--line); }
.spx header label { color:var(--dim); font-size:12px; margin-right:4px; }
.spx input[type=text] { background:var(--panel); color:var(--text); border:1px solid var(--line); border-radius:6px; padding:6px 8px; font:inherit; }
.spx .spx-word { width:215px; font-weight:600; }
.spx .wordbox { position:relative; }
.spx .spx-picker { display:none; position:absolute; top:36px; left:0; width:330px; max-height:70vh; overflow:auto; background:#1d1d22; border:1px solid var(--line);
  border-radius:8px; z-index:30; box-shadow:0 10px 30px #000a; font-size:13px; }
.spx .spx-picker .w, .spx .spx-picker .cols { display:grid; grid-template-columns:1fr 110px; gap:6px; padding:4px 10px; }
.spx .spx-picker .cols { color:var(--dim); font-size:11px; }
.spx .spx-picker .cols span + span, .spx .spx-picker .w span + span { text-align:right; color:var(--dim); font-variant-numeric:tabular-nums; }
.spx .spx-picker .w { cursor:pointer; } .spx .spx-picker .w:hover, .spx .spx-picker .any:hover { background:#2e2e36; }
.spx .spx-picker .w.cur span:first-child { color:var(--accent); }
.spx .spx-picker .any { padding:7px 10px; cursor:pointer; border-bottom:1px solid var(--line); } .spx .spx-picker .any span { color:var(--dim); font-size:11px; }
.spx .spx-picker .hint { padding:8px 10px 2px; color:var(--dim); font-size:12px; }
.spx .spx-picker .group { padding:10px 10px 3px; color:var(--accent); font-size:11px; font-weight:600; letter-spacing:.05em; text-transform:uppercase; }
.spx .spx-anchors { width:250px; }
.spx .regions { display:inline-flex; align-items:center; }
.spx .spx-regions { display:inline-flex; border:1px solid var(--line); border-radius:6px; overflow:hidden; }
.spx .spx-regions button { border:none; border-radius:0; padding:6px 10px; color:var(--dim); }
.spx .spx-regions button + button { border-left:1px solid var(--line); }
.spx .spx-regions button.on { background:#f2c14e22; color:var(--accent); }
.spx button { background:var(--panel); color:var(--text); border:1px solid var(--line); border-radius:6px; padding:6px 10px; font:inherit; cursor:pointer; }
.spx button.on { border-color:var(--accent); color:var(--accent); }
.spx button:disabled { opacity:.6; cursor:wait; }
.spx .spx-video { font-size:12px; padding:6px 11px; color:#ffc145; border-color:#ffc14555; }
.spx .spx-video:hover { background:#ffc14518; border-color:#ffc145aa; }
.spx .spx-slider { width:200px; accent-color:#ec5e1e; }
.spx .spx-month { font-weight:700; min-width:76px; display:inline-block; }
.spx .spx-legend { position:absolute; top:10px; right:12px; z-index:2; display:flex; align-items:center; gap:6px; color:var(--dim); font-size:12px;
  background:#0e0e10cc; border-radius:6px; padding:4px 9px; }
.spx .spx-legend i { display:block; width:120px; height:10px; border-radius:3px;
  background:${THERMAL_GRADIENT}; }
.spx main { padding:10px 20px 20px; transition:margin-right .15s; }
.spx.drawer main { margin-right:400px; }
.spx h1 { font-size:20px; margin:0 0 2px; letter-spacing:-.01em; font-weight:700; }
.spx .spx-sub { color:var(--dim); font-size:12px; margin-bottom:8px; min-height:16px; }
.spx .map { background:#111113; border:1px solid #1c1c21; border-radius:12px; position:relative; overflow:hidden; }
.spx .map canvas { display:block; width:100%; cursor:crosshair; }
.spx .spx-timeline { display:block; width:100%; height:104px; margin-top:12px; background:#111113; border:1px solid #1c1c21; border-radius:12px; cursor:pointer; }
.spx .spx-foot { color:var(--dim); font-size:11px; margin-top:8px; }
.spx .spx-err { color:#ff8f8f; font-size:12px; min-height:16px; }
.spx .spx-tip { position:fixed; pointer-events:none; background:#1d1d22; border:1px solid var(--line); border-radius:8px; padding:8px 10px;
  font-size:12px; max-width:300px; display:none; z-index:20; box-shadow:0 6px 20px #0008; }
.spx .spx-tip b { color:var(--text); } .spx .d { color:var(--dim); }
.spx .acc { color:#cfd8ff; } .spx .ca { color:var(--accent); font-size:11px; margin-left:3px; }
.spx aside { position:absolute; top:0; right:0; bottom:0; width:400px; background:var(--panel); border-left:1px solid var(--line);
  display:none; flex-direction:column; z-index:10; }   /* inside the page, so the site's header never covers it */
.spx.drawer aside { display:flex; }
.spx aside .head { padding:12px 14px 8px; border-bottom:1px solid var(--line); }
.spx aside .head h3 { margin:0 0 2px; font-size:15px; font-weight:600; }
.spx aside .head .d { font-size:12px; }
.spx .spx-close { position:absolute; top:8px; right:10px; border:none; background:none; font-size:18px; color:var(--dim); }
.spx .spx-cellchart { display:block; width:100%; height:90px; margin-top:6px; }
.spx .spx-list { overflow:auto; flex:1; padding:4px 14px 20px; }
.spx .spx-list h4 { margin:12px 0 4px; font-size:12px; color:var(--dim); text-transform:uppercase; letter-spacing:.04em; }
.spx .row { display:flex; justify-content:space-between; gap:8px; padding:5px 0; border-bottom:1px solid var(--line); font-size:13px; }
.spx .row a { color:#9db8ff; text-decoration:none; }
.spx .note { font-size:12px; margin-top:14px; }
@media (max-width: 1100px) { .spx.drawer main { margin-right:0; } .spx aside { width:100%; } }
`
