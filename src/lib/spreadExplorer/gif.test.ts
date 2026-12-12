import { buildThermalGifPalette, GifEncoder, type RGB } from './gif'

const STOPS: [number, RGB][] = [
  [0, [28, 28, 32]],
  [0.5, [188, 45, 34]],
  [1, [255, 248, 225]],
]

describe('spread explorer gif encoder', () => {
  it('encodes a multi-frame looping GIF89a with dirty-rect deltas', () => {
    const palette = buildThermalGifPalette(STOPS)
    expect(palette.length).toBe(256 * 3)

    const W = 16,
      H = 16
    const enc = new GifEncoder(W, H, palette)
    const f1 = new Uint8ClampedArray(W * H * 4)
    for (let i = 0; i < W * H; i++) {
      f1[i * 4] = 28
      f1[i * 4 + 1] = 28
      f1[i * 4 + 2] = 32
      f1[i * 4 + 3] = 255
    }
    const f2 = new Uint8ClampedArray(f1)
    // Change a 4x4 hot patch in the middle
    for (let y = 6; y < 10; y++) {
      for (let x = 6; x < 10; x++) {
        const p = (y * W + x) * 4
        f2[p] = 255
        f2[p + 1] = 193
        f2[p + 2] = 69
      }
    }

    enc.addFrame(f1, 8)
    enc.addFrame(f2, 12)
    enc.addFrame(f2, 20) // identical frame exercises 1x1 no-op delta
    const out = enc.finish()

    // GIF89a header + trailer
    expect(Buffer.from(out.slice(0, 6)).toString('ascii')).toBe('GIF89a')
    expect(out[out.length - 1]).toBe(0x3b)
    // Width/height little-endian
    expect(out[6] | (out[7] << 8)).toBe(W)
    expect(out[8] | (out[9] << 8)).toBe(H)
    // NETSCAPE2.0 looping block present
    expect(Buffer.from(out).includes(Buffer.from('NETSCAPE2.0'))).toBe(true)
  })
})
