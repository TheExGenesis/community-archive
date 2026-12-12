// Minimal, zero-dependency GIF89a animated encoder tuned for the Spread
// Explorer's dark thermal palette. Uses a fixed 255-color palette (index 255
// reserved for inter-frame transparency) + an O(1) RGB555 lookup table +
// dirty-rect delta encoding so 100+ 720x720 frames encode in ~1-2s in the
// browser with zero dithering flicker and compact file size.

export type RGB = [number, number, number]

const TRANSPARENT_INDEX = 255

function lerpRgb(a: RGB, b: RGB, t: number): RGB {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ]
}

function sampleStops(stops: [number, RGB][], t: number): RGB {
  const u = Math.max(0, Math.min(1, t))
  for (let i = 0; i < stops.length - 1; i++) {
    const [p0, c0] = stops[i]
    const [p1, c1] = stops[i + 1]
    if (u <= p1 || i === stops.length - 2) {
      const f = p1 > p0 ? (u - p0) / (p1 - p0) : 0
      return lerpRgb(c0, c1, f)
    }
  }
  return stops[stops.length - 1][1]
}

/**
 * Build a 256-entry RGB palette (768 bytes) tailored for the dark thermal map,
 * crisp white/gray text anti-aliasing, orange/gold histogram bars, and region
 * fills. Index 255 is reserved for inter-frame transparency.
 */
export function buildThermalGifPalette(thermalStops: [number, RGB][]): Uint8Array {
  const colors: RGB[] = []

  // 0..119: 120 smooth thermal ramp samples
  for (let i = 0; i < 120; i++) {
    colors.push(sampleStops(thermalStops, i / 119))
  }

  // 120..151: 32 crisp UI & text anti-aliasing grays (#0e0e10 .. #ffffff)
  const exactUi: RGB[] = [
    [14, 14, 16], // #0e0e10
    [17, 17, 19], // #111113
    [21, 21, 24], // #151518
    [28, 28, 32], // #1c1c20
    [42, 42, 48], // #2a2a30
    [112, 112, 122], // #70707a
    [154, 154, 163], // #9a9aa3
    [232, 232, 234], // #e8e8ea
    [255, 255, 255], // #ffffff
  ]
  for (const c of exactUi) colors.push(c)
  for (let i = 0; i < 23; i++) {
    const v = Math.round(18 + ((250 - 18) * i) / 22)
    colors.push([v, v, Math.min(255, v + 2)])
  }

  // 152..183: 32 histogram / anchor orange-gold & highlight blends over #111113
  const bg: RGB = [17, 17, 19]
  const barOrange: RGB = [217, 99, 60] // #d9633c
  const barGold: RGB = [255, 193, 69] // #ffc145
  const anchorGold: RGB = [242, 193, 78] // #f2c14e
  for (let i = 1; i <= 10; i++) colors.push(lerpRgb(bg, barOrange, i / 10))
  for (let i = 1; i <= 10; i++) colors.push(lerpRgb(bg, barGold, i / 10))
  for (let i = 1; i <= 6; i++) colors.push(lerpRgb(bg, anchorGold, i / 6))
  for (let i = 1; i <= 6; i++) colors.push(lerpRgb(barOrange, barGold, i / 6))

  // 184..247: 4x4x4 = 64 general RGB cube entries (handles Countries mode too)
  const levels = [24, 96, 168, 240]
  for (const r of levels) {
    for (const g of levels) {
      for (const b of levels) {
        colors.push([r, g, b])
      }
    }
  }

  // 248..254: 7 muted atlas accents
  const atlas: RGB[] = [
    [111, 154, 168],
    [201, 166, 107],
    [141, 134, 181],
    [134, 168, 120],
    [201, 133, 114],
    [95, 134, 179],
    [106, 165, 150],
  ]
  for (const c of atlas) colors.push(c)

  // 255: transparent placeholder
  colors.push([0, 0, 0])

  const pal = new Uint8Array(256 * 3)
  for (let i = 0; i < 256; i++) {
    pal[i * 3] = colors[i][0]
    pal[i * 3 + 1] = colors[i][1]
    pal[i * 3 + 2] = colors[i][2]
  }
  return pal
}

/** Build an RGB555 -> palette index (0..254) lookup table for O(1) quantization. */
function buildRgb555Lut(palette: Uint8Array): Uint8Array {
  const lut = new Uint8Array(32768)
  for (let r5 = 0; r5 < 32; r5++) {
    const r = (r5 << 3) | (r5 >> 2)
    for (let g5 = 0; g5 < 32; g5++) {
      const g = (g5 << 3) | (g5 >> 2)
      for (let b5 = 0; b5 < 32; b5++) {
        const b = (b5 << 3) | (b5 >> 2)
        let bestIdx = 0
        let bestDist = 1e9
        for (let i = 0; i < TRANSPARENT_INDEX; i++) {
          const dr = r - palette[i * 3]
          const dg = g - palette[i * 3 + 1]
          const db = b - palette[i * 3 + 2]
          // Perceptually weighted Euclidean distance
          const d = dr * dr * 2 + dg * dg * 4 + db * db
          if (d < bestDist) {
            bestDist = d
            bestIdx = i
            if (d === 0) break
          }
        }
        lut[(r5 << 10) | (g5 << 5) | b5] = bestIdx
      }
    }
  }
  return lut
}

/** Variable-width GIF LZW encoder for 8-bit colour indices. */
function lzwEncode(indices: Uint8Array, out: number[]): void {
  const minCodeSize = 8
  const clearCode = 1 << minCodeSize // 256
  const eoiCode = clearCode + 1 // 257
  out.push(minCodeSize)

  // Open-addressed hash table for (prefix << 8) | suffix -> code
  const HASH_SIZE = 8192
  const keys = new Int32Array(HASH_SIZE)
  const vals = new Int16Array(HASH_SIZE)
  keys.fill(-1)

  let nextCode = eoiCode + 1
  let codeSize = minCodeSize + 1
  let codeLimit = 1 << codeSize

  // Sub-block buffer (max 255 bytes per GIF data sub-block)
  const block = new Uint8Array(255)
  let blockLen = 0
  let bitBuf = 0
  let bitCount = 0

  const flushBlock = () => {
    if (!blockLen) return
    out.push(blockLen)
    for (let i = 0; i < blockLen; i++) out.push(block[i])
    blockLen = 0
  }

  const writeCode = (code: number) => {
    bitBuf |= code << bitCount
    bitCount += codeSize
    while (bitCount >= 8) {
      block[blockLen++] = bitBuf & 0xff
      if (blockLen === 255) flushBlock()
      bitBuf >>>= 8
      bitCount -= 8
    }
  }

  const resetTable = () => {
    keys.fill(-1)
    nextCode = eoiCode + 1
    codeSize = minCodeSize + 1
    codeLimit = 1 << codeSize
  }

  writeCode(clearCode)
  if (indices.length > 0) {
    let prefix = indices[0]
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i]
      const key = (prefix << 8) | k
      let h = ((prefix << 5) ^ k ^ (prefix >> 3)) & (HASH_SIZE - 1)
      let found = -1
      while (keys[h] !== -1) {
        if (keys[h] === key) {
          found = vals[h]
          break
        }
        h = (h + 1) & (HASH_SIZE - 1)
      }
      if (found !== -1) {
        prefix = found
      } else {
        writeCode(prefix)
        if (nextCode < 4096) {
          keys[h] = key
          vals[h] = nextCode++
          if (nextCode > codeLimit && codeSize < 12) {
            codeSize++
            codeLimit = 1 << codeSize
          }
        } else {
          writeCode(clearCode)
          resetTable()
        }
        prefix = k
      }
    }
    writeCode(prefix)
  }

  writeCode(eoiCode)
  if (bitCount > 0) {
    block[blockLen++] = bitBuf & 0xff
  }
  flushBlock()
  out.push(0) // block terminator
}

function pushU16(out: number[], v: number) {
  out.push(v & 0xff, (v >> 8) & 0xff)
}

export class GifEncoder {
  private readonly width: number
  private readonly height: number
  private readonly lut: Uint8Array
  private readonly bytes: number[] = []
  private prev: Uint8Array | null = null

  constructor(width: number, height: number, palette: Uint8Array) {
    this.width = width
    this.height = height
    this.lut = buildRgb555Lut(palette)

    const out = this.bytes
    // Header: GIF89a
    out.push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61)
    // Logical Screen Descriptor: global color table flag + 256 colors (size=7)
    pushU16(out, width)
    pushU16(out, height)
    out.push(0xf7, 0x00, 0x00)
    // Global Color Table (768 bytes)
    for (let i = 0; i < 768; i++) out.push(palette[i])
    // NETSCAPE2.0 looping application extension (infinite loop)
    out.push(
      0x21,
      0xff,
      0x0b,
      0x4e,
      0x45,
      0x54,
      0x53,
      0x43,
      0x41,
      0x50,
      0x45,
      0x32,
      0x2e,
      0x30,
      0x03,
      0x01,
      0x00,
      0x00,
      0x00,
    )
  }

  /** Add one RGBA ImageData frame with delay in centiseconds (1/100 s). */
  addFrame(rgba: Uint8ClampedArray, delayCs: number): void {
    const W = this.width
    const H = this.height
    const n = W * H
    const lut = this.lut
    const cur = new Uint8Array(n)
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      cur[i] =
        lut[((rgba[p] & 0xf8) << 7) | ((rgba[p + 1] & 0xf8) << 2) | (rgba[p + 2] >> 3)]
    }

    const out = this.bytes
    const prev = this.prev
    if (!prev) {
      // First frame: full canvas, disposal = 1 (leave in place), no transparency
      out.push(0x21, 0xf9, 0x04, 0x04)
      pushU16(out, Math.max(2, Math.round(delayCs)))
      out.push(0x00, 0x00)
      out.push(0x2c)
      pushU16(out, 0)
      pushU16(out, 0)
      pushU16(out, W)
      pushU16(out, H)
      out.push(0x00)
      lzwEncode(cur, out)
      this.prev = cur
      return
    }

    // Subsequent frames: find minimal changed bounding box and encode unchanged
    // pixels as TRANSPARENT_INDEX (255) for massive LZW compression wins.
    let minX = W,
      minY = H,
      maxX = -1,
      maxY = -1
    for (let y = 0; y < H; y++) {
      const row = y * W
      for (let x = 0; x < W; x++) {
        if (cur[row + x] !== prev[row + x]) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
    }

    let left = 0,
      top = 0,
      bw = 1,
      bh = 1
    let patch: Uint8Array
    if (maxX < minX) {
      // Identical frame: emit 1x1 transparent pixel with delay
      patch = new Uint8Array([TRANSPARENT_INDEX])
    } else {
      left = minX
      top = minY
      bw = maxX - minX + 1
      bh = maxY - minY + 1
      patch = new Uint8Array(bw * bh)
      for (let y = 0; y < bh; y++) {
        const srcRow = (top + y) * W + left
        const dstRow = y * bw
        for (let x = 0; x < bw; x++) {
          const c = cur[srcRow + x]
          patch[dstRow + x] = c === prev[srcRow + x] ? TRANSPARENT_INDEX : c
        }
      }
    }

    // Graphic Control Extension: disposal = 1, transparent flag = 1 (0x05)
    out.push(0x21, 0xf9, 0x04, 0x05)
    pushU16(out, Math.max(2, Math.round(delayCs)))
    out.push(TRANSPARENT_INDEX, 0x00)
    // Image Descriptor
    out.push(0x2c)
    pushU16(out, left)
    pushU16(out, top)
    pushU16(out, bw)
    pushU16(out, bh)
    out.push(0x00)
    lzwEncode(patch, out)
    this.prev = cur
  }

  finish(): Uint8Array {
    this.bytes.push(0x3b) // GIF trailer
    return new Uint8Array(this.bytes)
  }
}
