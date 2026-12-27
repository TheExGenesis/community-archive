import type { Metadata } from 'next'
import { ChevronDown } from 'lucide-react'
import { getUnlistedPost } from '@/lib/unlistedPosts'
import { EpistemicStatusBanner } from '@/components/unlisted/EpistemicStatusBanner'
import { BODY, CARD, MUTED, SERIF } from '@/components/portal/styles'
import {
  CASE_TIERS,
  PROJECTS_DB,
  type CaseGroup,
  type CaseTier,
} from '../tpot-funding-case/data'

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

/** Project rows by id suffix, used for names/links in the expandable lists. */
const BY_ID = new Map(PROJECTS_DB.map((p) => [p.id, p]))

function projectLink(id: string): Item {
  const p = BY_ID.get(id)!
  const href =
    p.primary_urls.find((u) => !/\/\/(x|twitter)\.com\//.test(u)) ??
    p.primary_urls[0]
  // Drop parenthetical qualifiers so the inline list stays compact.
  return { name: p.project_name.replace(/\s*\(.*?\)\s*/g, ' ').trim(), href }
}

/** Everything in the given tiers/groups except the featured ids. */
function rest(
  match: (tier: CaseTier, group?: CaseGroup) => boolean,
  featuredIds: string[],
): Item[] {
  const skip = new Set(featuredIds.map((i) => `TPOT-${i}`))
  return PROJECTS_DB.filter((p) => {
    const info = CASE_TIERS[p.id]
    return info && !skip.has(p.id) && match(info.tier, info.group)
  }).map((p) => projectLink(p.id))
}

const PROJECTS: Item[] = [
  {
    name: 'Jhourney',
    href: 'https://jhourney.io/',
    line: 'Jhana retreats. 1,450+ participants, 100+ of them frontier AI lab engineers.',
  },
  {
    name: 'Anima Labs',
    href: 'https://animalabs.ai/',
    line: 'Model behaviour and welfare research. $2.1M from Lightcone Commons.',
  },
  {
    name: 'Art of Accomplishment',
    href: 'https://www.artofaccomplishment.com/',
    line: 'Emotional-mastery and leadership school with tens of thousands of students.',
  },
  {
    name: 'Softmax',
    href: 'https://softmax.com/',
    line: 'Emmett Shear’s a16z-backed organic-alignment lab.',
  },
  {
    name: 'Chroma',
    href: 'https://github.com/chroma-core/chroma',
    line: 'Core AI retrieval infrastructure. $18M seed.',
  },
  {
    name: 'ClusterFree',
    href: 'https://clusterfree.org/impact',
    line: 'Relief for cluster headaches at about $1.75 per attack-hour.',
  },
  {
    name: 'Roam Research',
    href: 'https://roamresearch.com/',
    line: 'Launched the modern tools-for-thought wave. $9M seed.',
  },
  {
    name: 'Chris Lakin',
    href: 'https://manifund.org/projects/seed-fund-for-bo',
    line: 'Convened alignment researchers around conceptual boundaries on a $40k grant.',
  },
]
const MORE_PROJECTS = rest(
  (tier) => tier === 'peripheral' || tier === 'lower',
  ['016', '094', '083', '007', '049', '112', '121', '002'],
)

const PEOPLE: Item[] = [
  { name: 'roon', href: 'https://x.com/tszzl' },
  { name: 'Emmett Shear', href: 'https://x.com/eshear' },
  { name: 'patio11', href: 'https://x.com/patio11' },
  { name: 'Nick Cammarata', href: 'https://x.com/nickcammarata' },
  { name: 'Romeo Stevens', href: 'https://x.com/RomeoStevens76' },
  { name: 'Michael Smith' },
  { name: 'QC', href: 'https://x.com/QiaochuYuan' },
  { name: 'Rich Decibels', href: 'https://x.com/RichDecibels' },
  { name: 'Guy', href: 'https://x.com/nosilverv' },
  { name: 'Janus', href: 'https://x.com/repligate' },
  { name: 'deepfates', href: 'https://x.com/deepfates' },
]

interface Place {
  verb: string
  intro: string
  items: Item[]
  more: Item[]
}

const PLACES: Place[] = [
  {
    verb: 'Listen',
    intro: 'You can get a sense of it from these podcasts and salons.',
    items: [
      { name: 'The Metagame', href: 'https://themetagame.substack.com' },
      { name: 'The Students' },
      { name: 'The Stoa', href: 'https://www.thestoa.ca/' },
      { name: 'Interintellect', href: 'https://interintellect.com/' },
    ],
    more: rest(
      (t, g) => t === 'core' && g === 'Podcasts & salons',
      ['078', '028'],
    ),
  },
  {
    verb: 'Gather',
    intro: 'The scene meets at these events and venues.',
    items: [
      { name: 'Vibecamp', href: 'https://vibe.camp/' },
      { name: 'Casa Tilo', href: 'https://eltilo.casa/' },
      { name: 'Berkeley Alembic', href: 'https://berkeleyalembic.org' },
      {
        name: 'Fractal',
        href: 'https://x.com/TylerAlterman/status/1935510431709430051',
      },
    ],
    more: rest(
      (t, g) =>
        t === 'core' && (g === 'Events & camps' || g === 'Community hubs'),
      ['037', '022', '013', '027'],
    ),
  },
  {
    verb: 'Coordinate',
    intro: 'It even has its own digital coordination infrastructure.',
    items: [
      { name: 'Cuties', href: 'https://cuties.app' },
      { name: 'Community Archive', href: 'https://www.community-archive.org/' },
      { name: 'DirectorySF', href: 'https://directorysf.com' },
    ],
    more: [],
  },
]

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
    figure: '$27k–$305k',
    mid: 'median $91k',
    label:
      'per researcher-year regained. Funders already pay roughly $100k per researcher-year for AI-safety field-building; this beats that about 55% of the time.',
  },
  {
    figure: '4×–310×',
    mid: 'median 35×',
    label:
      'the cost-effectiveness of GiveWell’s top charities, if you accept the value of a researcher-year above. That input carries most of the uncertainty.',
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

function InlineList({ items }: { items: Item[] }) {
  return (
    <>
      {items.map((it, i) => (
        <span key={it.name}>
          {i > 0 ? <span className={MUTED}> · </span> : null}
          <Name item={it} />
        </span>
      ))}
    </>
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
      <p className="mt-2 text-[13.5px] leading-relaxed">
        <InlineList items={items} />
      </p>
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
            There’s a scene where left-field projects with clear impact
            arguments tend to incubate. Some sprout from its intellectual
            environment; others find their first users there.
          </p>
        </header>

        {/* Projects */}
        <section className="flex flex-col gap-4">
          <div>
            <span className={EYEBROW}>What came out of it</span>
            <h2 className={H2} style={SERIF}>
              Projects you may already like
            </h2>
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

        {/* People */}
        <section className="flex flex-col gap-3">
          <div>
            <span className={EYEBROW}>Who is in it</span>
            <h2 className={H2} style={SERIF}>
              People you might know
            </h2>
          </div>
          <ul className="flex flex-wrap gap-1.5">
            {PEOPLE.map((p) => (
              <li
                key={p.name}
                className="rounded-full border border-zinc-200 bg-white px-3 py-1 text-[13.5px] dark:border-[#2a2a30] dark:bg-[#1b1b1e]"
              >
                {p.href ? (
                  <a
                    href={p.href}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-zinc-900 hover:text-brand dark:text-zinc-100"
                  >
                    {p.name}
                  </a>
                ) : (
                  <span className="font-medium">{p.name}</span>
                )}
              </li>
            ))}
            <li className={`px-1 py-1 text-[13.5px] ${MUTED}`}>and more</li>
          </ul>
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
                  <p className="text-[14.5px] leading-relaxed">
                    <InlineList items={pl.items} />
                  </p>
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
            practices this scene carries. My guesses, as 90% intervals:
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
