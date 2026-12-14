import rawExports from './exports.json'
import {
  EXCLUDED_PROJECTS,
  PROJECTS_DB,
  type EaRelevance,
  type ExcludedProjectEntry,
  type ProjectEntry,
  type SourceLink,
} from '../tpot-funding-case/data'

export {
  EXCLUDED_PROJECTS,
  PROJECTS_DB,
  type EaRelevance,
  type ExcludedProjectEntry,
  type ProjectEntry,
  type SourceLink,
}

export type ExportCategory =
  | 'book'
  | 'substack'
  | 'protocol'
  | 'concept'
  | 'busted'

export interface RankedExportEntry {
  key: string
  category: ExportCategory
  name: string
  importance_score: number | null
  early_vs_base_num: number | null
  early_vs_base_label: string
  tpot_vs_rat_num: number | null
  tpot_vs_rat_label: string
  early_window: string
  tpot_tweets_early: number | null
  outer_tweets_late: number | null
  desc: string
  links: SourceLink[]
}

export interface CreditReceipt {
  id: string
  context: string
  year: string
  title: string
  body: string
  links: SourceLink[]
}

export const EXPORTS_DB: RankedExportEntry[] = rawExports as RankedExportEntry[]

export const OUTWARD_RECEIPTS: CreditReceipt[] = [
  {
    id: 'matuschak',
    context: 'Independent Researcher · Tools for Thought',
    year: '2020',
    title: 'Andy Matuschak (ex-Apple, Khan Academy)',
    body: '“Unsettling: basically *all* my significant life improvements from the past few years are attributable to Twitter. It’s responsible (directly/indirectly) for all my important new relationships... all my current projects, my income...”',
    links: [
      {
        label: 'Tweet (to @nickcammarata)',
        href: 'https://x.com/andy_matuschak/status/1321684952119828480',
      },
      {
        label: 'On @Meaningness',
        href: 'https://x.com/andy_matuschak/status/1282542882780360706',
      },
    ],
  },
  {
    id: 'jhourney-receipts',
    context: 'Media, Tech & Contemplative Crossover',
    year: '2024–25',
    title:
      'Dan Shipper (Every CEO) & Christine Peterson (Foresight Co-founder)',
    body: 'Dan Shipper: “The New York Times did a profile on me and @every a couple weeks ago, and this [Jhourney retreat] felt better.” Christine Peterson: “Agree it’s life-changing. I was able to get into jhana 4 repeatedly.”',
    links: [
      {
        label: 'Dan Shipper',
        href: 'https://x.com/danshipper/status/1933990021767352462',
      },
      {
        label: 'Christine Peterson',
        href: 'https://x.com/lifeext/status/1765086018217365720',
      },
      {
        label: 'Nora Belrose',
        href: 'https://x.com/norabelrose/status/1802378489129259273',
      },
      {
        label: 'Robert Long',
        href: 'https://x.com/rgblong/status/1585769612540518401',
      },
    ],
  },
  {
    id: 'ai-labs-chalmers',
    context: 'Frontier AI Labs & Philosophy of Mind',
    year: '2024–26',
    title: 'Anthropic, Microsoft Research & David Chalmers',
    body: 'Dimitris Papailiopoulos (Microsoft Research): “related to the view of them as simulators in superposition [citing @repligate].” David Chalmers (NYU) added 8 pages on “the simulators framework, the persona selection hypothesis.”',
    links: [
      {
        label: 'MSR Paper Tweet',
        href: 'https://x.com/DimitrisPapail/status/1844463075442950229',
      },
      {
        label: 'David Chalmers',
        href: 'https://x.com/davidchalmers42/status/2044097665743335508',
      },
      {
        label: 'Anthropic PSM',
        href: 'https://alignment.anthropic.com/2026/psm/',
      },
    ],
  },
  {
    id: 'roam-fractal',
    context: 'Founders & Neighborhood Campuses',
    year: '2020–26',
    title: 'Roam Research, Fractal Tech & 15 Global Campuses',
    body: 'Conor White-Sullivan (Roam): “@visakanv... is the guy who taught me how to twitter.” Tyler Alterman documented 15 neighborhood campuses launching worldwide off the Commons SF / Fractal NYC playbook, alongside Fractal Tech’s ~100 trained engineers and acquired AI startup.',
    links: [
      {
        label: 'Roam → Visa',
        href: 'https://x.com/Conaw/status/1316197982966956032',
      },
      {
        label: 'Fractal Exit',
        href: 'https://x.com/__drewface/status/1983942128829968580',
      },
      {
        label: '15 Campuses',
        href: 'https://x.com/TylerAlterman/status/1935510431709430051',
      },
    ],
  },
  {
    id: 'outsider-builders',
    context: 'Builders & Civic Projects',
    year: '2023–26',
    title: 'Founders & Outsiders Crediting Key Nodes',
    body: '@GarshytHoel credited a single @nickcammarata thread with turning around years of low baseline happiness; @yacineMTB traced his path from TPOT to Dingboard, X/xAI, and hardware; @danielgolliher credited @visakanv on Maximum New York’s 100th post.',
    links: [
      {
        label: '@GarshytHoel',
        href: 'https://x.com/GarshytHoel/status/1677083348873936896',
      },
      {
        label: '@yacineMTB',
        href: 'https://x.com/yacineMTB/status/2024127881199124839',
      },
      {
        label: 'Max NY → Visa',
        href: 'https://x.com/danielgolliher/status/1765809013072023970',
      },
    ],
  },
  {
    id: 'host-bottleneck',
    context: 'The Unpriced Infrastructure Reality',
    year: '2025–26',
    title: 'Casa Tilo & JessCamp on Why Hosts Burn Out',
    body: '@RichDecibels (Casa Tilo) received three spontaneous $5,000 gifts from guests yet remained €60,000 in the red: “these are all private stories that I can’t easily turn into marketing material.” @frideswyth closed JessCamp in April 2026 over venue costs.',
    links: [
      {
        label: 'Casa Tilo (€60k)',
        href: 'https://x.com/RichDecibels/status/1929849542612013115',
      },
      {
        label: '3× $5k Gifts',
        href: 'https://x.com/RichDecibels/status/1944852707740889105',
      },
      {
        label: 'Last JessCamp',
        href: 'https://x.com/frideswyth/status/2042651756979470369',
      },
    ],
  },
]
