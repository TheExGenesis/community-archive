import {
  activeStartMonth,
  applyHeatCooldown,
  realZ,
  standardise,
  winSum,
} from './stats'

describe('spread explorer stats', () => {
  it('sums a centred window', () => {
    expect(winSum([1, 2, 3, 4], 1)).toEqual([3, 6, 9, 7])
    expect(winSum([5], 1)).toEqual([5])
  })

  it('standardises only usable cells', () => {
    const z = standardise(
      [
        [1, 3],
        [2, 100],
      ],
      (h, t) => !(h === 1 && t === 1),
    )
    expect(z[1][1]).toBeNull()
    expect(z[0][0]).toBeCloseTo(-1.2247, 3)
    expect(z[0][1]).toBeCloseTo(1.2247, 3)
    expect(z[1][0]).toBeCloseTo(0, 6)
  })

  it('returns null for a word nobody used', () => {
    expect(realZ([[0, 0]], [[500, 500]])).toBeNull()
  })

  it('colours a hex above average where the word is denser', () => {
    const tweets = [
      [1000, 1000, 1000],
      [1000, 1000, 1000],
    ]
    const uses = [
      [50, 60, 55],
      [1, 0, 2],
    ]
    const out = realZ(uses, tweets)!
    expect(out.z[0][1]!).toBeGreaterThan(0)
    expect(out.z[1][1]!).toBeLessThan(0)
    expect(out.used[1][1]).toBe(true) // the window around month 1 has uses in months 0 and 2
    expect(out.heat[0][1]!).toBeGreaterThan(out.heat[1][1]!)
  })

  it('marks hexes with too few tweets as unusable', () => {
    const out = realZ(
      [
        [5, 5],
        [0, 1],
        [0, 0],
      ],
      [
        [10, 10],
        [1000, 1000],
        [1000, 1000],
      ],
    )!
    expect(out.z[0][0]).toBeNull()
    expect(out.heat[0][0]).toBeNull()
    expect(out.z[1][0]).not.toBeNull()
    expect(out.heat[1][0]!).toBeGreaterThan(0)
    expect(out.heat[2][0]).toBe(0)
  })

  it('applies fast-attack slow-decay cooldown to sequential heat', () => {
    const cooled = applyHeatCooldown([[0, 0.8, 0, 0, 0.9, 0]], 0.5)
    expect(cooled[0]).toEqual([0, 0.8, 0.4, 0.2, 0.9, 0.45])
  })

  it('skips long empty lead-ins and starts 3 months before real activity', () => {
    // 1 stray mention early, then real burst at month 20 (peak 3000)
    const total = new Array<number>(30).fill(0)
    total[2] = 1
    total[20] = 600
    total[21] = 3000
    expect(activeStartMonth(total, 3)).toBe(17)
    // Already active at month 0 -> stays at 0
    expect(activeStartMonth([50, 100, 80], 3)).toBe(0)
    // All zeros -> 0
    expect(activeStartMonth([0, 0, 0], 3)).toBe(0)
  })
})
