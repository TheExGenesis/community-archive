import { CARD, MUTED, SERIF } from '@/components/portal/styles'
import { percent, type ConfidenceWord } from '@/lib/forecastTrackRecord/report'

const LEFT = 150
const TOP = 52
const STEP = 36
const AMPLITUDE = 42
const WIDTH = 760
const PLOT = WIDTH - LEFT - 20
const XS = Array.from({ length: 201 }, (_, i) => i / 200)

const x = (value: number) => LEFT + value * PLOT
const point = (value: number, y: number) =>
  `${x(value).toFixed(1)},${y.toFixed(1)}`

/** Posterior Beta(1 + hits, 1 + misses), scaled to a peak of 1. */
function betaCurve(hits: number, n: number): number[] {
  const logs = XS.map((v) =>
    v <= 0 || v >= 1
      ? -Infinity
      : hits * Math.log(v) + (n - hits) * Math.log(1 - v),
  )
  const peak = Math.max(...logs)
  return logs.map((v) => Math.exp(v - peak))
}

/** Gaussian density of the survey answers, scaled to a peak of 1. */
function density(values: number[]): number[] {
  const ys = XS.map((v) =>
    values.reduce(
      (total, value) => total + Math.exp(-0.5 * ((v - value) / 0.045) ** 2),
      0,
    ),
  )
  const peak = Math.max(...ys)
  return ys.map((y) => y / peak)
}

function filled(ys: number[], base: number) {
  const line = XS.map(
    (v, i) => `${i ? 'L' : 'M'}${point(v, base - ys[i] * AMPLITUDE)}`,
  ).join('')
  return `${line}L${x(1)},${base}L${x(0)},${base}Z`
}

/** The curve only where it is high enough to see. */
function outline(ys: number[], base: number) {
  let drawing = false
  return XS.map((v, i) => {
    if (ys[i] < 0.08) {
      drawing = false
      return ''
    }
    const command = drawing ? 'L' : 'M'
    drawing = true
    return `${command}${point(v, base - ys[i] * AMPLITUDE * 0.9)}`
  }).join('')
}

/** Ridgeline: how often each word came true, against how people read it. */
export default function ConfidenceWords({
  words,
}: {
  words: ConfidenceWord[]
}) {
  const rows = words.filter((row) => row.n >= 3 && row.word !== 'stated %')
  if (rows.length === 0) return null
  const height = TOP + STEP * (rows.length - 1) + 40
  const base = (index: number) => TOP + index * STEP
  return (
    <section aria-labelledby="words-heading" className="mt-8">
      <h2
        id="words-heading"
        className="mb-2 text-[19px] font-semibold"
        style={SERIF}
      >
        What confidence words delivered
      </h2>
      <div className={`${CARD} overflow-x-auto px-1.5 py-2`}>
        <svg
          role="img"
          aria-label={`How often claims with each confidence word came true: ${rows
            .map((row) => `${row.word} ${percent(row.rate)} of ${row.n}`)
            .join(', ')}`}
          viewBox={`0 0 ${WIDTH} ${height}`}
          className="block h-auto w-full min-w-[520px] fill-current text-xs"
        >
          {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
            <g key={tick}>
              <line
                x1={x(tick)}
                x2={x(tick)}
                y1={TOP - AMPLITUDE}
                y2={height - 24}
                className="stroke-zinc-200 dark:stroke-[#33333a]"
              />
              <text
                x={x(tick)}
                y={height - 8}
                textAnchor="middle"
                className="fill-zinc-500 text-[11px] dark:fill-[#a7a7b4]"
              >
                {tick * 100}%
              </text>
            </g>
          ))}
          {rows.map((row, i) => {
            const hue = Math.round(
              275 - i * (275 / Math.max(rows.length - 1, 1)),
            )
            return (
              <g key={row.word}>
                <path
                  d={filled(betaCurve(row.came_true, row.n), base(i))}
                  fill={`hsl(${hue} 72% 56%)`}
                  fillOpacity={0.82}
                  strokeWidth={1.2}
                  className="stroke-white dark:stroke-[#1b1b1e]"
                />
                <text x={LEFT - 10} y={base(i) - 4} textAnchor="end">
                  {row.word}
                </text>
                <text
                  x={LEFT - 10}
                  y={base(i) + 9}
                  textAnchor="end"
                  className="fill-zinc-500 text-[11px] dark:fill-[#a7a7b4]"
                >
                  {percent(row.rate)} of {row.n}
                </text>
              </g>
            )
          })}
          {/* Survey readings are drawn last so no ridge hides them. */}
          {rows.map((row, i) =>
            row.survey?.length ? (
              <path
                key={row.word}
                d={outline(density(row.survey), base(i))}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.4}
                strokeDasharray="4 3"
                opacity={0.75}
              />
            ) : null,
          )}
        </svg>
      </div>
      <p className={`mt-2 text-[13px] ${MUTED}`}>
        Each filled curve is where the true rate plausibly lies for scored
        claims whose tweet used that word (a Beta posterior); its label gives
        the share that came true. Dashed curves show how 46 people read the same
        phrase in Zonination&apos;s{' '}
        <a
          href="https://github.com/zonination/perceptions"
          target="_blank"
          rel="noopener noreferrer"
          className="text-brand hover:underline"
        >
          Perceptions of Probability
        </a>{' '}
        survey (MIT License); “doubt / unlikely” and “probably not” are flipped,
        because claims are phrased in the direction the author bets. Words with
        fewer than 3 scored claims, and stated percentages, are not shown.
      </p>
    </section>
  )
}
