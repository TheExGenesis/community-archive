// The explorer's colour recipe: for each word, log2(rate / the word's overall
// rate), standardised over all usable hexes x months. The rate is
// (uses + 1) / (tweets + 1/overall rate) in a centred 3-month window, so a
// quiet hex with few tweets sits near average instead of far above it.
//
// Sequential `heat` in [0, 1] maps usage continuously out of the unlit dark
// base (0) through muted dark reds into hot yellow/white, with optional
// exponential cooldown ("afterglow") so hexes fade smoothly as usage subsides.

export const LOW_TWEETS = 100
export const WINDOW_HALF = 1

/** Sum of row[t-k..t+k] for every t. */
export function winSum(row: number[], k: number): number[] {
  return row.map((_, t) => {
    let s = 0
    for (let i = t - k; i <= t + k; i++) s += row[i] || 0
    return s
  })
}

export function standardise(
  values: number[][],
  usable: (h: number, t: number) => boolean,
): (number | null)[][] {
  let n = 0
  let sum = 0
  let sq = 0
  values.forEach((row, h) =>
    row.forEach((v, t) => {
      if (usable(h, t)) {
        n++
        sum += v
        sq += v * v
      }
    }),
  )
  if (!n) return values.map((row) => row.map(() => null))
  const mean = sum / n
  const sd = Math.sqrt(Math.max(sq / n - mean * mean, 1e-12))
  return values.map((row, h) =>
    row.map((v, t) => (usable(h, t) ? (v - mean) / sd : null)),
  )
}

function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return 0
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor(sorted.length * p)),
  )
  return sorted[idx]
}

export type RealZ = {
  /** standard deviations per hex per month; null where there is too little data */
  z: (number | null)[][]
  /** continuous sequential heat in [0, 1] (0 = unused); null where low tweets */
  heat: (number | null)[][]
  /** whether the word was used at all in the window around each month */
  used: boolean[][]
}

/** Standardised real usage and continuous thermal heat, or null if never used. */
export function realZ(uses: number[][], tweets: number[][]): RealZ | null {
  const N = tweets.map((r) => winSum(r, WINDOW_HALF))
  const U = uses.map((r) => winSum(r, WINDOW_HALF))
  const used = U.map((row) => row.map((u) => u > 0))
  const allU = uses.flat().reduce((a, b) => a + b, 0)
  const allN = tweets.flat().reduce((a, b) => a + b, 0)
  if (!allU || !allN) return null
  const p = allU / allN
  const L = U.map((row, h) =>
    row.map((u, t) => Math.log2((u + 1) / (N[h][t] + 1 / p) / p)),
  )
  const z = standardise(L, (h, t) => N[h][t] >= LOW_TWEETS)

  // Anchor the bottom of the heat continuum right at the unlit (u = 0) baseline
  // and ease in with a gentle power curve so low counts warm smoothly out of
  // charcoal instead of jumping abruptly to bright red, while keeping full
  // dynamic range up to each word's peak hotspots.
  const activeZ: number[] = []
  const unusedZ: number[] = []
  for (let h = 0; h < z.length; h++) {
    for (let t = 0; t < z[h].length; t++) {
      const v = z[h][t]
      if (v == null) continue
      if (used[h][t]) activeZ.push(v)
      else unusedZ.push(v)
    }
  }
  activeZ.sort((a, b) => a - b)
  unusedZ.sort((a, b) => a - b)

  const zFloor = unusedZ.length
    ? quantile(unusedZ, 0.5)
    : quantile(activeZ, 0.05)
  const zCeil = Math.max(2.5, quantile(activeZ, 0.985))
  const span = Math.max(1e-6, zCeil - zFloor)

  const heat: (number | null)[][] = z.map((row, h) =>
    row.map((v, t) => {
      if (v == null) return null
      if (!used[h][t]) return 0
      const lin = Math.max(0, Math.min(1, (v - zFloor) / span))
      // Gentle ease-in curve: 1 stray use barely warms out of gray, while
      // sustained surges climb smoothly through crimson -> orange -> yellow-white.
      return Math.max(0.03, Math.pow(lin, 1.55))
    }),
  )

  return { z, heat, used }
}

/**
 * First month index to start playback / GIF export from: 3 months before the
 * word first reaches meaningful activity (>= max(3, 1.5% of peak month)),
 * skipping multi-year dead zones while still showing a brief quiet lead-in.
 */
export function activeStartMonth(total: number[], leadIn = 3): number {
  if (!total.length) return 0
  let peak = 0
  for (let i = 0; i < total.length; i++) {
    if (total[i] > peak) peak = total[i]
  }
  if (peak <= 0) return 0
  const threshold = Math.min(peak, Math.max(3, Math.floor(peak * 0.015)))
  let first = total.findIndex((v) => v >= threshold)
  if (first < 0) first = total.findIndex((v) => v > 0)
  return first <= 0 ? 0 : Math.max(0, first - leadIn)
}

/**
 * Asymmetric temporal cooldown ("afterglow") for sequential heat in [0, 1].
 * Fast attack when usage rises; exponential decay when usage subsides.
 */
export function applyHeatCooldown(
  heat: (number | null)[][],
  decay: number,
): (number | null)[][] {
  if (decay <= 0) return heat
  const d = Math.max(0, Math.min(0.95, decay))
  return heat.map((row) => {
    let prev = 0
    return row.map((v) => {
      if (v == null) {
        prev *= d
        return null
      }
      const next = Math.max(v, prev * d)
      prev = next
      return next < 0.01 ? 0 : next
    })
  })
}
