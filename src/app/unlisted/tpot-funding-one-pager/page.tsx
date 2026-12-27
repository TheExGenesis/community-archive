import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { getUnlistedPost } from '@/lib/unlistedPosts'
import { EpistemicStatusBanner } from '@/components/unlisted/EpistemicStatusBanner'
import { BODY, CARD, MUTED, SERIF } from '@/components/portal/styles'
import {
  CASE_TIERS,
  FLOW_UPSTREAM_TPOT,
  OUTREACH_DB,
  PROJECTS_DB,
  type CaseGroup,
  type CaseTier,
} from '../tpot-funding-case/data'

export const dynamic = 'force-static'

const POST = getUnlistedPost('tpot-funding-one-pager')!
const DETAIL = '/unlisted/tpot-funding-case'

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

interface Featured {
  name: string
  href: string
  line: string
}

interface Category {
  title: string
  tier: CaseTier
  group?: CaseGroup
  blurb?: string
  featured: Featured[]
}

const CORE: Category[] = [
  {
    title: 'Events & camps',
    tier: 'core',
    group: 'Events & camps',
    featured: [
      {
        name: 'Vibecamp',
        href: 'https://vibe.camp/',
        line: 'the ~2,500-person flagship festival',
      },
      {
        name: 'JessCamp',
        href: 'https://x.com/frideswyth/status/2042651756979470369',
        line: 'seeded the European camp network',
      },
      {
        name: 'Office Hours',
        href: 'https://www.officehours.lol',
        line: 'zero-budget meetups in 20+ cities',
      },
    ],
  },
  {
    title: 'Community hubs',
    tier: 'core',
    group: 'Community hubs',
    featured: [
      {
        name: 'Fractal',
        href: 'https://x.com/TylerAlterman/status/1935510431709430051',
        line: 'NYC campus, peer university and bootcamp',
      },
      {
        name: 'The Commons',
        href: 'https://www.thesfcommons.com/',
        line: 'SF third space, 800+ events in 4 years',
      },
      {
        name: 'The Neighborhood',
        href: 'https://x.com/jasoncbenn/status/1596156770459607040',
        line: '100+ residents across 30+ SF homes',
      },
    ],
  },
  {
    title: 'Digital infra',
    tier: 'core',
    group: 'Digital infra',
    featured: [
      {
        name: 'Community Archive',
        href: 'https://www.community-archive.org/',
        line: '40M+ opt-in tweets as open data',
      },
      {
        name: 'Cuties',
        href: 'https://x.com/christineist/status/2028843848974160053',
        line: 'matchmaking with an 11% IRL meet rate',
      },
      {
        name: 'DirectorySF',
        href: 'https://directorysf.com',
        line: 'the SF scene’s people directory',
      },
    ],
  },
  {
    title: 'Podcasts & salons',
    tier: 'core',
    group: 'Podcasts & salons',
    featured: [
      {
        name: 'Interintellect',
        href: 'https://interintellect.com/',
        line: 'global salon platform',
      },
      {
        name: 'The Metagame',
        href: 'https://themetagame.substack.com',
        line: 'systems-thinking interviews',
      },
      {
        name: 'Seeing Clearly',
        href: 'https://cxgonzalez.substack.com',
        line: 'contemplative and psychology interviews',
      },
    ],
  },
]

const DOWNSTREAM: Category[] = [
  {
    title: 'High-profile projects on the edge',
    tier: 'peripheral',
    blurb:
      'Started by people who interact heavily with the scene. It was plausibly their early adopters, inspiration and support.',
    featured: [
      {
        name: 'Jhourney',
        href: 'https://jhourney.io/',
        line: 'jhana retreats; 1,450+ participants, 100+ from frontier AI labs',
      },
      {
        name: 'Softmax',
        href: 'https://softmax.com/',
        line: 'a16z-backed organic-alignment lab',
      },
      {
        name: 'Chroma',
        href: 'https://github.com/chroma-core/chroma',
        line: '$18M seed; core AI retrieval infrastructure',
      },
    ],
  },
  {
    title: 'Lower-profile projects from the core',
    tier: 'lower',
    blurb: 'Less famous outside the scene, clearly of it. Mostly bootstrapped.',
    featured: [
      {
        name: 'Nervous System Mastery',
        href: 'https://www.nsmastery.com/',
        line: '1,500+ alumni, $1M+ revenue, no grants',
      },
      {
        name: 'The Pathless Path',
        href: 'https://pathlesspath.com',
        line: '93,000+ copies, self-published',
      },
      {
        name: 'PsychCrisis',
        href: 'https://psychcrisis.org/',
        line: 'non-coercive crisis-care reform',
      },
    ],
  },
]

/**
 * Money lines. Sums of the disclosed figures in each project's
 * `funding_summary` / `impact_rationale` (projects.json), vetted tiers only.
 *
 * coreGrants: Vibecamp $313.5k + Vibegala $7.5k + Commons $60k + Nameless
 *   Mountain $35k + Community Archive $250k–$500k + Cuties $0.85k
 *   = $0.67M–$0.92M. Excludes Interintellect's VC round and undisclosed
 *   amounts (Vibecamp EV grant, Alembic donations).
 * edgeRaised: Chroma $18M + Honcho $13.9M + Roam $10.6M + TwoCents $3M +
 *   Anima $2.14M + QRI $1.28M + ClusterFree $0.4M + Softmax SFF $0.09M
 *   = $49.4M. Excludes undisclosed rounds (Softmax a16z, WebSim).
 * earned: NSM $1M+ + Pathless Path $300k+ + Applied Presence $110k+ +
 *   Friendly Ambitious Nerd $100k+ = $1.5M+.
 */
const MONEY = [
  {
    figure: 'Under $1M',
    label: 'in grants and crowdfunding has ever gone into the core scene',
  },
  {
    figure: '$49M+',
    label: 'raised by the high-profile projects on its edge',
  },
  {
    figure: '$1.5M+',
    label: 'earned by the lower-profile projects, with almost no grants',
  },
] as const

function countIn(tier: CaseTier, group?: CaseGroup): number {
  return PROJECTS_DB.filter((p) => {
    const info = CASE_TIERS[p.id]
    return info?.tier === tier && (group ? info.group === group : true)
  }).length
}

const A =
  'font-medium text-zinc-900 underline decoration-zinc-300 underline-offset-[3px] hover:decoration-brand dark:text-zinc-100 dark:decoration-[#3a3a42]'
const EYEBROW =
  'font-mono text-[11px] uppercase tracking-[0.14em] text-zinc-500 dark:text-[#8d8d99]'

function CategoryCard({ cat }: { cat: Category }) {
  const more = countIn(cat.tier, cat.group) - cat.featured.length
  return (
    <div className={`${CARD} flex flex-col gap-2.5 p-4`}>
      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
        {cat.title}
      </h3>
      {cat.blurb ? (
        <p className={`-mt-1 text-[13px] leading-snug ${MUTED}`}>{cat.blurb}</p>
      ) : null}
      <ul className="flex flex-col gap-1.5">
        {cat.featured.map((f) => (
          <li key={f.name} className={`text-[13.5px] leading-snug ${BODY}`}>
            <a href={f.href} target="_blank" rel="noreferrer" className={A}>
              {f.name}
            </a>
            <span className={MUTED}> · {f.line}</span>
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <Link
          href={`${DETAIL}#database`}
          className="mt-auto inline-flex items-center gap-1 pt-1 text-[13px] font-medium text-brand hover:underline"
        >
          and {more} more
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      ) : null}
    </div>
  )
}

export default function TpotFundingOnePagerPage() {
  return (
    <main className="min-h-screen bg-zinc-100/80 text-zinc-900 dark:bg-transparent dark:text-zinc-100">
      <article className="mx-auto flex w-full max-w-[860px] flex-col gap-12 px-5 py-12 sm:px-6 sm:py-16">
        {/* 1 · The scene */}
        <header className="flex flex-col gap-5">
          <span className={EYEBROW}>The case in one page</span>
          <h1
            className="text-4xl font-semibold leading-[1.08] tracking-tight sm:text-[52px]"
            style={SERIF}
          >
            If you like these projects, fund the hosts.
          </h1>
          <p className={`max-w-[640px] text-[17px] leading-relaxed ${BODY}`}>
            There’s a scene called TPOT. It overlaps with rationality and EA but
            isn’t the same: similar epistemics, plus real care for fuzzier
            things like meditation, emotions, embodiment and community building.
            Here is what comes out of it.
          </p>
        </header>

        {/* 2 · What the scene built */}
        <section className="flex flex-col gap-4">
          <div>
            <span className={EYEBROW}>The core</span>
            <h2
              className="mt-1 text-2xl font-semibold tracking-tight"
              style={SERIF}
            >
              Things that obviously wouldn’t exist without the scene
            </h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {CORE.map((c) => (
              <CategoryCard key={c.title} cat={c} />
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <div>
            <span className={EYEBROW}>What grew from it</span>
            <h2
              className="mt-1 text-2xl font-semibold tracking-tight"
              style={SERIF}
            >
              Projects the scene incubated
            </h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {DOWNSTREAM.map((c) => (
              <CategoryCard key={c.title} cat={c} />
            ))}
          </div>
        </section>

        {/* 3 · Money */}
        <section className="grid gap-px overflow-hidden rounded-lg border border-zinc-200 bg-zinc-200 dark:border-[#26262a] dark:bg-[#26262a] sm:grid-cols-3">
          {MONEY.map((m) => (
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
              <span className={`text-[13px] leading-snug ${MUTED}`}>
                {m.label}
              </span>
            </div>
          ))}
        </section>

        {/* 4 · The argument */}
        <section className="flex flex-col gap-4">
          <div>
            <span className={EYEBROW}>The argument</span>
            <h2
              className="mt-1 text-2xl font-semibold tracking-tight"
              style={SERIF}
            >
              Support the ground they spring from
            </h2>
          </div>
          <div
            className={`flex max-w-[680px] flex-col gap-3.5 text-[15.5px] leading-relaxed ${BODY}`}
          >
            <p>
              My best heuristic for doing that is to{' '}
              <strong className="text-zinc-900 dark:text-zinc-100">
                fund hosts
              </strong>
              . Hosts cohere the scene, offline and online. Ties get stronger
              and more numerous, including the weak ties where luck comes from.
              New people get onboarded into a creative scene and unblocked in
              the ways this scene is good at unblocking.
            </p>
            <p>
              You could fund projects directly, but that’s what people already
              do. Scenes incubate projects before they’re legible enough to be
              funded on their own merits. Funding hosts is an intervention
              further up the pipeline.
            </p>
          </div>
        </section>

        {/* 5 · Cultural exports */}
        <section className="flex flex-col gap-3">
          <div>
            <span className={EYEBROW}>Cultural exports</span>
            <h2
              className="mt-1 text-2xl font-semibold tracking-tight"
              style={SERIF}
            >
              Ideas travel outward too
            </h2>
          </div>
          <p className={`max-w-[680px] text-[15.5px] leading-relaxed ${BODY}`}>
            Concepts that took off in TPOT months before they spread among
            rationalists and AI researchers:
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {FLOW_UPSTREAM_TPOT.map((c) => (
              <li
                key={c.key}
                className="rounded-full border border-zinc-200 bg-white px-3 py-1 text-[13px] dark:border-[#2a2a30] dark:bg-[#1b1b1e]"
              >
                <span className="font-medium text-zinc-900 dark:text-zinc-100">
                  {c.concept}
                </span>
                <span className={MUTED}> · {c.headStart}</span>
              </li>
            ))}
          </ul>
          <Link
            href={`${DETAIL}#flows`}
            className="inline-flex items-center gap-1 text-[13px] font-medium text-brand hover:underline"
          >
            Books, Substacks, practices and the receipts
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </section>

        {/* 6 · The ask */}
        <section className="rounded-lg bg-zinc-900 p-6 text-zinc-100 dark:bg-[#f4f4f5] dark:text-zinc-900 sm:p-8">
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] opacity-60">
            The ask
          </span>
          <p
            className="mt-2 text-2xl font-semibold leading-snug tracking-tight sm:text-[28px]"
            style={SERIF}
          >
            Fund the hosts directly, or fund me to fund them.
          </p>
          <p className="mt-3 max-w-[620px] text-[15px] leading-relaxed opacity-80">
            I don’t love forcing this into QALY math, but I’ve done it: an AI
            researcher burns out, then recovers at a camp or through the
            contemplative and therapeutic practices this scene carries.{' '}
            <Link
              href={`${DETAIL}#fermi`}
              className="font-medium underline underline-offset-[3px]"
            >
              Here is the estimate
            </Link>
            . And there are {OUTREACH_DB.length} AI-safety and EA-adjacent
            people who can likely speak to these events and hosts first-hand;{' '}
            <Link
              href={`${DETAIL}#outreach`}
              className="font-medium underline underline-offset-[3px]"
            >
              here is the list
            </Link>
            .
          </p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <Link
              href={DETAIL}
              className="inline-flex items-center gap-1.5 rounded-md bg-white px-3.5 py-2 text-sm font-medium text-zinc-900 hover:bg-zinc-100 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
            >
              See the full case
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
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
