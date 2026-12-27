import type { Metadata } from 'next'
import { ChevronDown } from 'lucide-react'
import { getUnlistedPost } from '@/lib/unlistedPosts'
import { EpistemicStatusBanner } from '@/components/unlisted/EpistemicStatusBanner'
import { BODY, CARD, MUTED, SERIF } from '@/components/portal/styles'
import content from './content.json'
import SceneGrid from './SceneGrid'

export const dynamic = 'force-static'

const POST = getUnlistedPost('tpot-funding-one-pager')!

export const metadata: Metadata = {
  title: `${POST.title} · Community Archive`,
  description: POST.summary,
  robots: { index: false, follow: false },
  openGraph: {
    title: POST.title,
    description: POST.summary,
    type: 'article',
    siteName: 'Community Archive',
  },
  twitter: {
    card: 'summary_large_image',
    title: POST.title,
    description: POST.summary,
  },
}

interface Item {
  name: string
  href?: string
  line?: string
}

interface Place {
  verb: string
  intro: string
  items: Item[]
  more: Item[]
}

// Names, links and one-line explainers live in content.json so the page and
// its copy-paste export stay in sync.
const PROJECTS: Item[] = content.projects
const MORE_PROJECTS: Item[] = content.moreProjects
const PLACES: Place[] = content.places

/**
 * Scene density, from replies and quotes since 2020 among Community Archive
 * members and their mutual neighbours. "The scene" = the 2,757 accounts that
 * exchanged 25+ replies/quotes with nine seed accounts (Vibecamp, Berkeley
 * Alembic, Fractal, The Commons and their hosts). Figures are the median
 * share of an account's replies/quotes that go to scene accounts.
 */
const SCENE_BARS = [
  { label: 'A typical account in the scene', pct: 55 },
  { label: 'A typical account outside it', pct: 9 },
] as const

/**
 * Napkin math. Inputs are 90% intervals treated as lognormal (5th/95th
 * percentiles) and multiplied through with 2M Monte Carlo draws; outputs are
 * the 5th / 50th / 95th percentiles of the result.
 *
 *   researchers/yr  ~ LN(2, 12)        years regained ~ LN(1, 5)
 *   value per researcher-year ~ LN($0.5M, $20M) GiveWell-equivalent
 *   researcher-years = researchers × years        → 3.3 / 11 / 37
 *   cost per researcher-year = $1M / researcher-years → $27k / $91k / $305k
 *   P(cost < $100k) = 55%
 *   GiveWell multiple = researcher-years × value / $1M → 3.8× / 35× / 314×
 */
const MATH_INPUTS = [
  {
    label:
      'AI researchers per year who avoid or recover from burnout because of these spaces',
    range: '2 to 12',
  },
  { label: 'Productive years each of them regains', range: '1 to 5' },
  {
    label:
      'What one AI-safety researcher-year is worth in GiveWell-equivalent dollars',
    range: '$0.5M to $20M',
  },
] as const

const MATH_OUTPUTS = [
  {
    figure: '~$91k',
    mid: '90% interval $27k–$305k',
    label:
      'per AI-researcher year regained. Funders already pay roughly $100k per researcher-year for AI-safety field-building, so this is about even with that bar.',
  },
  {
    figure: '~35×',
    mid: '90% interval 4×–310×',
    label:
      'the cost-effectiveness of GiveWell’s top charities, if you accept the value of a researcher-year below. That input carries most of the uncertainty.',
  },
] as const

const A =
  'font-medium text-zinc-900 underline decoration-zinc-300 underline-offset-[3px] hover:decoration-brand dark:text-zinc-100 dark:decoration-[#3a3a42]'
const EYEBROW =
  'font-mono text-[11px] uppercase tracking-[0.14em] text-zinc-500 dark:text-[#8d8d99]'
const H2 = 'mt-1 text-2xl font-semibold tracking-tight'

function Name({ item }: { item: Item }) {
  return item.href ? (
    <a href={item.href} target="_blank" rel="noreferrer" className={A}>
      {item.name}
    </a>
  ) : (
    <span className="font-medium text-zinc-900 dark:text-zinc-100">
      {item.name}
    </span>
  )
}

/** One item per line: linked name plus a half-sentence explainer. */
function LineList({ items }: { items: Item[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map((it) => (
        <li key={it.name} className="text-[14px] leading-snug">
          <Name item={it} />
          {it.line ? <span className={MUTED}> · {it.line}</span> : null}
        </li>
      ))}
    </ul>
  )
}

/** "and N more" toggle that expands in place; works without JavaScript. */
function More({ items }: { items: Item[] }) {
  if (items.length === 0) return null
  return (
    <details className="group">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[13px] font-medium text-brand hover:underline [&::-webkit-details-marker]:hidden">
        and {items.length} more
        <ChevronDown
          className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="mt-2">
        <LineList items={items} />
      </div>
    </details>
  )
}

export default function TpotFundingOnePagerPage() {
  return (
    <main className="min-h-screen bg-zinc-100/80 text-zinc-900 dark:bg-transparent dark:text-zinc-100">
      <article className="mx-auto flex w-full max-w-[860px] flex-col gap-12 px-5 py-12 sm:px-6 sm:py-16">
        <header className="flex flex-col gap-5">
          <span className={EYEBROW}>The case in one page</span>
          <h1
            className="text-4xl font-semibold leading-[1.08] tracking-tight sm:text-[52px]"
            style={SERIF}
          >
            If you like these projects, fund the hosts.
          </h1>
          <p className={`max-w-[660px] text-[17px] leading-relaxed ${BODY}`}>
            You can argue there’s a scene around Vibecamp, the Berkeley Alembic,
            Fractal NYC and the SF Commons. The interaction patterns back it up:
            these accounts talk to each other far more than to anyone outside.
          </p>
        </header>

        {/* The scene */}
        <section className="flex flex-col gap-5">
          <div className="flex flex-col gap-2.5">
            {SCENE_BARS.map((b, i) => (
              <div key={b.label} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-3 text-[14px]">
                  <span className={BODY}>{b.label}</span>
                  <span className="font-mono text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                    {b.pct}%
                  </span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-[#26262a]">
                  <div
                    className={
                      i === 0
                        ? 'h-full rounded-full bg-brand'
                        : 'h-full rounded-full bg-zinc-400 dark:bg-[#6d6d78]'
                    }
                    style={{ width: `${b.pct}%` }}
                  />
                </div>
              </div>
            ))}
            <p className={`text-[13px] leading-snug ${MUTED}`}>
              Share of each account’s replies and quotes that go to people in
              the scene. Replies and quotes since 2020; the scene is the 2,757
              accounts that regularly interact with those venues and their
              hosts.
            </p>
          </div>
          <div className="flex flex-col gap-2.5">
            <p className={`text-[14px] ${BODY}`}>
              The {content.scene.length} Community Archive members the scene
              talks to most:
            </p>
            <SceneGrid accounts={content.scene} />
          </div>
        </section>

        {/* Projects */}
        <section className="flex flex-col gap-4">
          <div>
            <span className={EYEBROW}>What came out of it</span>
            <h2 className={H2} style={SERIF}>
              Projects you may already like
            </h2>
            <p
              className={`mt-2 max-w-[660px] text-[15.5px] leading-relaxed ${BODY}`}
            >
              Left-field projects with clear impact arguments tend to incubate
              here. Some sprout from its intellectual environment; others find
              their first users in it.
            </p>
          </div>
          <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
            {PROJECTS.map((p) => (
              <li key={p.name} className={`text-[14.5px] leading-snug ${BODY}`}>
                <Name item={p} />
                <span className={`block ${MUTED}`}>{p.line}</span>
              </li>
            ))}
          </ul>
          <More items={MORE_PROJECTS} />
        </section>

        {/* Places */}
        <section className="flex flex-col gap-4">
          <div>
            <span className={EYEBROW}>Where it lives</span>
            <h2 className={H2} style={SERIF}>
              Where to find it
            </h2>
          </div>
          <div
            className={`${CARD} divide-y divide-zinc-200 dark:divide-[#26262a]`}
          >
            {PLACES.map((pl) => (
              <div
                key={pl.verb}
                className="grid gap-x-5 gap-y-1.5 p-4 sm:grid-cols-[110px_1fr]"
              >
                <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {pl.verb}
                </span>
                <div className="flex flex-col gap-1.5">
                  <p className={`text-[13.5px] leading-snug ${MUTED}`}>
                    {pl.intro}
                  </p>
                  <LineList items={pl.items} />
                  <More items={pl.more} />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* The ask */}
        <section className="rounded-lg bg-zinc-900 p-6 text-zinc-100 dark:bg-[#f4f4f5] dark:text-zinc-900 sm:p-8">
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] opacity-60">
            The ask
          </span>
          <p
            className="mt-2 text-2xl font-semibold leading-snug tracking-tight sm:text-[28px]"
            style={SERIF}
          >
            Fund the hosts who care for the soil and the collision spaces.
          </p>
          <p className="mt-3 max-w-[620px] text-[15.5px] leading-relaxed opacity-80">
            Not only because of these projects, but because you want the
            generator function to keep producing more of them.
          </p>
        </section>

        {/* Napkin math */}
        <section className="flex flex-col gap-4">
          <div>
            <span className={EYEBROW}>Napkin math · 90% intervals</span>
            <h2 className={H2} style={SERIF}>
              What $1M a year to hosts buys
            </h2>
          </div>
          <p className={`max-w-[680px] text-[15.5px] leading-relaxed ${BODY}`}>
            The narrowest version of the case: an AI researcher burns out, then
            recovers at a camp or through the contemplative and therapeutic
            practices this scene carries. The bottom line:
          </p>
          <div className="grid gap-px overflow-hidden rounded-lg border border-zinc-200 bg-zinc-200 dark:border-[#26262a] dark:bg-[#26262a] sm:grid-cols-2">
            {MATH_OUTPUTS.map((m) => (
              <div
                key={m.figure}
                className="flex flex-col gap-1 bg-white p-5 dark:bg-[#1b1b1e]"
              >
                <span
                  className="text-3xl font-semibold tracking-tight"
                  style={SERIF}
                >
                  {m.figure}
                </span>
                <span className="font-mono text-[12px] text-zinc-500 dark:text-[#8d8d99]">
                  {m.mid}
                </span>
                <span className={`mt-1 text-[13px] leading-snug ${MUTED}`}>
                  {m.label}
                </span>
              </div>
            ))}
          </div>
          <p className={`max-w-[680px] text-[15.5px] leading-relaxed ${BODY}`}>
            That comes from multiplying three guesses, each a 90% interval:
          </p>
          <ul
            className={`${CARD} divide-y divide-zinc-200 dark:divide-[#26262a]`}
          >
            {MATH_INPUTS.map((m) => (
              <li
                key={m.label}
                className="flex items-baseline justify-between gap-4 px-4 py-2.5 text-[14px]"
              >
                <span className={BODY}>{m.label}</span>
                <span className="shrink-0 font-mono text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                  {m.range}
                </span>
              </li>
            ))}
          </ul>
          <p className={`max-w-[680px] text-[13px] leading-relaxed ${MUTED}`}>
            This counts only burnout recovery among AI researchers. It leaves
            out the projects above and everyone else the scene helps.
          </p>
        </section>

        <EpistemicStatusBanner
          label={POST.epistemicLabel}
          note={POST.epistemicNote}
          createdAt={POST.createdAt}
          dataNote="Based on Community Archive data + grant registries"
        />
      </article>
    </main>
  )
}
