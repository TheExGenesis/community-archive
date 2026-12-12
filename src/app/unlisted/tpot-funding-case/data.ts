// Internal social-graph community mapping (kept in comments for reproducibility):
// Core TPOT = graph_group 85 (9,830 accounts)
// Rationalist & Progress = graph_group 221 (3,345 accounts)
// AI / Cyborgism Rim = graph_group 916 (1,862 accounts)
// AI Labs & Builders = graph_group IN (175, 698) (5,498 accounts)
// Startups & VC = graph_group IN (414, 483, 642) (7,461 accounts)
// Broader Twitter = all other mapped graph_groups (130,395 accounts)

import rawProjects from './projects.json'
import rawOutreach from './outreach.json'

export type SourceLink = {
  label: string
  href: string
}

export type EcosystemZone = 'Core TPOT' | 'Softer Rim' | 'Excluded'
export type EaRelevance = 'High' | 'Medium' | 'Cultural'

export interface ProjectEntry {
  id: string
  project_name: string
  ecosystem_zone: 'Core TPOT' | 'Softer Rim'
  category: string
  founders: string
  early_tpot_tie_pct: string
  what_it_is: string
  impact_case: string
  evidence_and_attribution: string
  funding_summary: string
  primary_urls: string[]
  impact_score: number
  impact_tier: string
  ea_relevance: EaRelevance
  impact_rationale: string
  tpot_credit_pct: number
  weighted_impact: number
}

export interface ExcludedProjectEntry {
  id: string
  project_name: string
  ecosystem_zone: 'Excluded'
  category: string
  founders: string
  early_tpot_tie_pct: string
  what_it_is: string
  impact_case: string
  evidence_and_attribution: string
  funding_summary: string
  primary_urls: string[]
}

export type OutreachListType = 'outreach_target' | 'referrer'
export type OutreachPriorityTier =
  | 'P1_Immediate'
  | 'P2_High_Value'
  | 'P3_Targeted_Backfill'

export interface OutreachEntry {
  key: string
  list_type: OutreachListType
  priority_tier: OutreachPriorityTier
  discovery_heuristic: string
  name: string
  handle: string
  role_affiliation: string
  legibility_category: string
  venues_connected: string
  evidence_summary: string
  evidence_tweet_url: string
  warm_intro_path: string
  suggested_ask: string
}

export type ExportCategory =
  | 'book'
  | 'substack'
  | 'protocol'
  | 'concept'
  | 'busted'

export interface ExportEntry {
  key: string
  category: ExportCategory
  name: string
  earlyVsBase: string
  tpotVsRat: string
  desc: string
  links: SourceLink[]
}

export interface FlowConceptRow {
  key: string
  concept: string
  note?: string
  headStart: string
  downstream: string
}

export interface TransferBarItem {
  stream: Exclude<ExportCategory, 'busted'>
  label: string
  mult: number
  colorClass: string
  tag: string
  highlight?: boolean
}

export const PROJECTS_DB: ProjectEntry[] = rawProjects as ProjectEntry[]

export const OUTREACH_DB: OutreachEntry[] = rawOutreach as OutreachEntry[]

export const EXCLUDED_PROJECTS: ExcludedProjectEntry[] = [
  {
    id: 'EX-01',
    project_name: 'Dwarkesh Patel',
    ecosystem_zone: 'Excluded',
    category: 'Media, Books & Datasets',
    founders: '@dwarkesh_sp',
    early_tpot_tie_pct: '19% vs 33% Rat',
    what_it_is: 'Flagship tech/AI/history podcast.',
    impact_case: 'Explicitly excluded to avoid overclaiming.',
    evidence_and_attribution:
      'Progress Studies & Rationalist primary (33% early Rat ties vs 19% Core TPOT), while noting genuine 2020–22 interactions with Core TPOT.',
    funding_summary: 'Emergent Ventures / commercial',
    primary_urls: ['https://www.dwarkesh.com/'],
  },
  {
    id: 'EX-02',
    project_name: 'Mentava',
    ecosystem_zone: 'Excluded',
    category: 'Civic & Education',
    founders: 'Niels Hoven (@NielsHoven)',
    early_tpot_tie_pct: '11% → 31%',
    what_it_is: 'Early-literacy reading software.',
    impact_case: 'Explicitly excluded (late-joining adjacent).',
    evidence_and_attribution:
      '2019–22 replies were overwhelmingly YC/Startup Twitter (@patio11, @garrytan, @paulg).',
    funding_summary: '$3M VC seed',
    primary_urls: ['https://www.mentava.com/'],
  },
  {
    id: 'EX-03',
    project_name: 'Math Academy & PhysicsGraph',
    ecosystem_zone: 'Excluded',
    category: 'Civic & Education',
    founders: '@justinskycak, @exojason, @JeffreyBiles',
    early_tpot_tie_pct: '3.6%–10.3% Core targets',
    what_it_is: 'Mastery-based math & physics learning platforms.',
    impact_case: 'Caught by Core TPOT tie-density audit.',
    evidence_and_attribution:
      'Isolated EdTech sub-pocket inside the broader graph cluster with only 1–10 archive ties; not TPOT-incubated.',
    funding_summary: 'Bootstrapped',
    primary_urls: [],
  },
  {
    id: 'EX-04',
    project_name: 'Sora Schools, Prenda, Odyssey, Synthesis & Alpha School',
    ecosystem_zone: 'Excluded',
    category: 'Civic & Education',
    founders: 'EdTech / microschool founders',
    early_tpot_tie_pct: '1–9 CA ties',
    what_it_is: 'Alternative education & microschool startups.',
    impact_case: 'Caught by Core TPOT tie-density audit.',
    evidence_and_attribution:
      'Isolated EdTech cluster; only @mbateman (Montessorium, 205 CA ties) is genuinely Core TPOT.',
    funding_summary: 'VC-backed',
    primary_urls: [],
  },
  {
    id: 'EX-05',
    project_name: 'Goodfire',
    ecosystem_zone: 'Excluded',
    category: 'AI Safety & Alignment',
    founders: 'Eric Ho, Dan Balsam, Tom McGrath',
    early_tpot_tie_pct: '2%–3% early ties',
    what_it_is: 'Mechanistic interpretability startup.',
    impact_case: 'Excluded — official co-founders are not Core TPOT.',
    evidence_and_attribution:
      '@nickcammarata is an early researcher, not co-founder; co-founders have 2–3% early TPOT ties.',
    funding_summary: 'VC-backed',
    primary_urls: [],
  },
  {
    id: 'EX-06',
    project_name: 'Manifold, Manifund, Mox, Sentinel & Timaeus',
    ecosystem_zone: 'Excluded',
    category: 'AI Safety & Alignment',
    founders: 'Rationalist / EA founders',
    early_tpot_tie_pct: '5%–21% vs 36%–86% Rat',
    what_it_is: 'Prediction markets, grantmaking, forecasting & SLT research.',
    impact_case: 'Pure Rationalist / EA ecosystem, NOT TPOT.',
    evidence_and_attribution:
      'Early ties overwhelmingly in Rationalist/EA (36%–86%).',
    funding_summary: 'SFF / EA / Manifund',
    primary_urls: ['https://manifund.org/'],
  },
  {
    id: 'EX-07',
    project_name: 'Verci, Edge City / Edge Esmeralda, Inkhaven & TDF',
    ecosystem_zone: 'Excluded',
    category: 'Venues, Hubs & Camps',
    founders: 'External venue organizers',
    early_tpot_tie_pct: '0%–13% early ties',
    what_it_is:
      'NYC club, pop-up cities, Lightcone writing residency, Web3 village.',
    impact_case: 'Excluded after early-tie audit (<15%).',
    evidence_and_attribution:
      'Inkhaven is 77% Rationalist/Lightcone; Verci, Edge City, and TDF incubated outside Core TPOT.',
    funding_summary: 'Commercial / Web3 / Lightcone',
    primary_urls: [],
  },
  {
    id: 'EX-08',
    project_name: 'Praxis, Readwise, Bluesky, Keeper & DateMe.directory',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'External founders',
    early_tpot_tie_pct: '6%–16% early ties',
    what_it_is: 'Network state, PKM SaaS, social network, matchmaking.',
    impact_case: 'Excluded despite directory/audience overlap.',
    evidence_and_attribution:
      'Early reply graphs prove incubation outside Core TPOT.',
    funding_summary: 'VC / commercial',
    primary_urls: [],
  },
  {
    id: 'EX-09',
    project_name:
      'Nous Research, Elicit, Val Town, Daylight, Kinopio & Sublime',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'External tech/AI founders',
    early_tpot_tie_pct: '1%–10% early ties',
    what_it_is: 'Open-weights AI, research assistant, dev tools, hardware.',
    impact_case: 'Rejected after early-tie audit.',
    evidence_and_attribution: 'All failed the >=20% early Core TPOT threshold.',
    funding_summary: 'VC / grants',
    primary_urls: [],
  },
  {
    id: 'EX-10',
    project_name: 'Convergent Research (FROs), Until Labs & Polis',
    ecosystem_zone: 'Excluded',
    category: 'Science & Replications',
    founders: '@AdamMarblestone, @LauraDeming, @colinmegill',
    early_tpot_tie_pct: '11–17 CA ties',
    what_it_is: 'Metascience FROs, biostasis longevity, civic deliberation.',
    impact_case: 'Excluded as Progress/Thiel/Civic-Tech primary.',
    evidence_and_attribution:
      'Pre-TPOT or adjacent institutional lineages; kept out to prevent padding.',
    funding_summary: 'Philanthropic / VC',
    primary_urls: [],
  },
  {
    id: 'EX-11',
    project_name: 'Positron AI ($230M) & Unison ($9.75M)',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: '@kmett & @runarorama',
    early_tpot_tie_pct: '27%–50% ties (5% CF)',
    what_it_is: 'AI inference hardware & functional programming language.',
    impact_case: 'Founders hang out in TPOT, but TPOT did not cause them.',
    evidence_and_attribution:
      'Functional-programming & hardware lineages (~5% counterfactual credit); excluded from wins.',
    funding_summary: 'VC-backed',
    primary_urls: [],
  },
  {
    id: 'EX-12',
    project_name: 'Panoplia Labs (Name-Collision Catch)',
    ecosystem_zone: 'Excluded',
    category: 'Science & Replications',
    founders: 'Dr. Brian Wang ≠ @brianmwang',
    early_tpot_tie_pct: 'Audit catch',
    what_it_is: 'MIT/ARIA biosecurity nonprofit.',
    impact_case: 'Caught name collision during grant matching.',
    evidence_and_attribution:
      '@brianmwang in Core TPOT is an executive coach, NOT biosecurity researcher Dr. Brian Wang.',
    funding_summary: 'N/A',
    primary_urls: [],
  },
]

export const FLOW_UPSTREAM_TPOT: FlowConceptRow[] = [
  {
    key: 'flow:tpot:hyperstition',
    concept: 'hyperstition',
    headStart: '~2 yrs earlier',
    downstream: '36× in Rat/Prog',
  },
  {
    key: 'flow:tpot:load-bearing',
    concept: 'load-bearing',
    headStart: '16 mo earlier',
    downstream: '6.8× in Rat/Prog',
  },
  {
    key: 'flow:tpot:you-can-just-do-things',
    concept: 'you can just do things',
    headStart: '4 mo earlier',
    downstream: '221× in Rat/Prog',
  },
  {
    key: 'flow:tpot:selfhood-interiority',
    concept: 'selfhood / interiority',
    headStart: '12 mo earlier',
    downstream: '3.1×–4.5×',
  },
  {
    key: 'flow:tpot:fascia',
    concept: 'fascia',
    note: '(somatic)',
    headStart: '12 mo earlier',
    downstream: '5.2× in Rat/Prog',
  },
  {
    key: 'flow:tpot:jhana-jhanas',
    concept: 'jhana / jhanas',
    headStart: '10 mo earlier',
    downstream: '2024 peak in Rat',
  },
  {
    key: 'flow:tpot:attachment-styles',
    concept: 'anxious / avoidant attachment',
    headStart: '8 mo earlier',
    downstream: '3.7× broader',
  },
  {
    key: 'flow:tpot:e-acc',
    concept: 'e/acc',
    note: "(99 Core TPOT authors '22)",
    headStart: '4 mo earlier',
    downstream: '3.8× in Rat/Prog',
  },
]

export const FLOW_UPSTREAM_RAT: FlowConceptRow[] = [
  {
    key: 'flow:rat:prediction-markets',
    concept: 'prediction markets / polymarket',
    headStart: '5–17 mo earlier',
    downstream: '45× in TPOT',
  },
  {
    key: 'flow:rat:mech-interp',
    concept: 'mech interp',
    headStart: '7 mo earlier',
    downstream: '7.0× in TPOT',
  },
  {
    key: 'flow:rat:sycophancy',
    concept: 'sycophancy',
    note: '(AI)',
    headStart: '4 mo earlier',
    downstream: '50× in TPOT',
  },
  {
    key: 'flow:rat:evals',
    concept: 'evals',
    note: '(AI)',
    headStart: '2 mo earlier',
    downstream: '12× in TPOT',
  },
  {
    key: 'flow:rat:anthropic-claude-dario',
    concept: 'Anthropic / Claude / Dario',
    headStart: 'Rat/Prog first',
    downstream: '22×–113×',
  },
  {
    key: 'flow:rat:high-trust-low-trust',
    concept: 'high trust / low trust',
    headStart: '11–13 mo earlier',
    downstream: 'Adopted later',
  },
  {
    key: 'flow:rat:lumenator-manifund',
    concept: 'lumenator / manifund',
    headStart: '3–10 mo earlier',
    downstream: 'Adopted later',
  },
  {
    key: 'flow:rat:waymo-fertility',
    concept: 'Waymo / fertility (TFR)',
    headStart: '6 mo earlier',
    downstream: '32× in TPOT',
  },
]

export const TRANSFER_BAR_ITEMS: TransferBarItem[] = [
  {
    stream: 'book',
    label: 'Rob Burbea (Seeing That Frees)',
    mult: 188,
    colorClass: 'bg-teal-600 dark:bg-teal-400',
    tag: '188× early · 3× broader jump → jhana wave',
    highlight: true,
  },
  {
    stream: 'substack',
    label: 'Nintil (José Luis Ricón)',
    mult: 125,
    colorClass: 'bg-sky-600 dark:bg-sky-400',
    tag: '125× early → Head of Theory, Retro Bio ($180M)',
    highlight: true,
  },
  {
    stream: 'protocol',
    label: 'Jhanas / Pragmatic Dharma',
    mult: 114,
    colorClass: 'bg-violet-600 dark:bg-violet-400',
    tag: '114× early · 10 mo ahead of Rat → Jhourney',
    highlight: true,
  },
  {
    stream: 'book',
    label: 'Eugene Gendlin (Focusing)',
    mult: 95,
    colorClass: 'bg-teal-600 dark:bg-teal-400',
    tag: '95× early · 7× over Rat → coaching & media',
    highlight: true,
  },
  {
    stream: 'protocol',
    label: 'Alexander Technique',
    mult: 81,
    colorClass: 'bg-violet-600 dark:bg-violet-400',
    tag: '81× early · 20× over Rat → $110k+ course',
  },
  {
    stream: 'book',
    label: 'Robert Kegan (Dev. Stages)',
    mult: 62,
    colorClass: 'bg-teal-600 dark:bg-teal-400',
    tag: '62× early → VC & founder coaching (D. Gross)',
  },
  {
    stream: 'substack',
    label: 'Sasha Chapin',
    mult: 62,
    colorClass: 'bg-sky-600 dark:bg-sky-400',
    tag: '62× early → 5× baseline in Startups & VC',
  },
  {
    stream: 'protocol',
    label: 'IFS / Parts Work',
    mult: 61,
    colorClass: 'bg-violet-600 dark:bg-violet-400',
    tag: '61× early → Tim Ferriss, Huberman, NYT/Vox',
    highlight: true,
  },
  {
    stream: 'protocol',
    label: 'TRE (Neurogenic Tremoring)',
    mult: 41,
    colorClass: 'bg-violet-600 dark:bg-violet-400',
    tag: '41× · broke out to 1M-follower fitness accts',
  },
  {
    stream: 'book',
    label: 'Iain McGilchrist',
    mult: 39,
    colorClass: 'bg-teal-600 dark:bg-teal-400',
    tag: '39× early · peaked 4 yrs before broader Twitter',
    highlight: true,
  },
  {
    stream: 'substack',
    label: 'Aella (Knowingless)',
    mult: 33,
    colorClass: 'bg-sky-600 dark:bg-sky-400',
    tag: '33× early · 7.4× broader jump, 1M+ dataset',
  },
  {
    stream: 'book',
    label: 'Sarah Schulman (Conflict...)',
    mult: 32,
    colorClass: 'bg-teal-600 dark:bg-teal-400',
    tag: '32× → 1.2× full mainstream compression',
  },
  {
    stream: 'concept',
    label: 'anxious / avoidant attachment',
    mult: 25,
    colorClass: 'bg-amber-600 dark:bg-amber-400',
    tag: '25× early · 22 mo ahead of broader Twitter',
  },
  {
    stream: 'concept',
    label: 'e/acc (effective accel.)',
    mult: 20,
    colorClass: 'bg-amber-600 dark:bg-amber-400',
    tag: '20× early · 99 Core TPOT authors in 2022',
  },
  {
    stream: 'book',
    label: 'Christopher Alexander',
    mult: 13,
    colorClass: 'bg-teal-600 dark:bg-teal-400',
    tag: '13× (Nature of Order) → Patrick Collison, 48k♥',
    highlight: true,
  },
  {
    stream: 'concept',
    label: 'selfhood & interiority',
    mult: 11.4,
    colorClass: 'bg-amber-600 dark:bg-amber-400',
    tag: '11× early → Anthropic mech-interp discourse',
  },
  {
    stream: 'protocol',
    label: 'John Sarno / TMS (Chronic Pain)',
    mult: 11.2,
    colorClass: 'bg-violet-600 dark:bg-violet-400',
    tag: '11× · Patrick Collison & mind-body pain wave',
  },
  {
    stream: 'concept',
    label: 'you can just do things',
    mult: 11,
    colorClass: 'bg-amber-600 dark:bg-amber-400',
    tag: '11× early → 422× broader jump (179k♥)',
    highlight: true,
  },
  {
    stream: 'concept',
    label: 'load-bearing (epistemic idiom)',
    mult: 10,
    colorClass: 'bg-amber-600 dark:bg-amber-400',
    tag: '10× early · 16 mo ahead of Rat (117k♥)',
    highlight: true,
  },
  {
    stream: 'substack',
    label: 'Tracing Woodgrains',
    mult: 9,
    colorClass: 'bg-sky-600 dark:bg-sky-400',
    tag: '9× early → 399× broader jump (FAA/Wiki)',
    highlight: true,
  },
  {
    stream: 'concept',
    label: 'hyperstition',
    mult: 8.3,
    colorClass: 'bg-amber-600 dark:bg-amber-400',
    tag: '8.3× early · ~2 yrs ahead of Rat (36× surge)',
    highlight: true,
  },
  {
    stream: 'substack',
    label: 'Henrik Karlsson (Flatland)',
    mult: 8.2,
    colorClass: 'bg-sky-600 dark:bg-sky-400',
    tag: '8.2× early → explosive Startups/VC breakout',
    highlight: true,
  },
]

export const EXPORT_ENTRIES: ExportEntry[] = [
  // BOOKS (8)
  {
    key: 'export:book:iain-mcgilchrist',
    category: 'book',
    name: 'Iain McGilchrist (Master & His Emissary)',
    earlyVsBase: '39× → 7.8×',
    tpotVsRat: '10.8×',
    desc: 'Peaked in Core TPOT in 2019 → broader Twitter peaked 4 years later in 2023; now cited in AI-consciousness debates (1.2k♥), John Cleese, & Jordan Peterson.',
    links: [
      {
        label: "@Malcolm_Ocean '20",
        href: 'https://x.com/Malcolm_Ocean/status/1258906911874977793',
      },
      {
        label: 'AI Debate',
        href: 'https://x.com/atmoio/status/2050500232035684644',
      },
      {
        label: 'John Cleese',
        href: 'https://x.com/JohnCleese/status/1897411827501556190',
      },
    ],
  },
  {
    key: 'export:book:christopher-alexander',
    category: 'book',
    name: 'Christopher Alexander (Pattern Lang. / Nature of Order)',
    earlyVsBase: '6.3× / 13×',
    tpotVsRat: '3.9× / 3.6×',
    desc: '2016–26 cultural revival led by Core TPOT → spread heavily into Startups & VC (6.6× baseline), Patrick Collison (1.6k♥), Paul Skallas (48k♥), & Claude 4 prompts.',
    links: [
      {
        label: "@visakanv '17",
        href: 'https://x.com/visakanv/status/823464140324814849',
      },
      {
        label: "@patrickc '25",
        href: 'https://x.com/patrickc/status/1891597923919516017',
      },
      {
        label: '48k♥ Viral',
        href: 'https://x.com/PaulSkallas/status/1997407347271245845',
      },
    ],
  },
  {
    key: 'export:book:eugene-gendlin',
    category: 'book',
    name: 'Eugene Gendlin (Focusing / "felt sense")',
    earlyVsBase: '95× → 67×',
    tpotVsRat: '7.1×',
    desc: 'Peaked in Core TPOT in 2020 → broader Twitter in 2023; spread into Rationalist coaching & mainstream journalism (@jayrosen_nyu 2.9k♥).',
    links: [
      {
        label: "@Malcolm_Ocean '19",
        href: 'https://x.com/Malcolm_Ocean/status/1104072724744454144',
      },
      {
        label: '@jayrosen_nyu',
        href: 'https://x.com/jayrosen_nyu/status/1499079943560601605',
      },
    ],
  },
  {
    key: 'export:book:robert-kegan',
    category: 'book',
    name: 'Robert Kegan (In Over Our Heads / Stages)',
    earlyVsBase: '62×',
    tpotVsRat: '3.2×',
    desc: '@Meaningness kicked off Kegan Stage 4→5 vocabulary on Twitter in 2016 → exported to Silicon Valley founder & VC coaching (Daniel Gross).',
    links: [
      {
        label: "@Meaningness '16",
        href: 'https://x.com/Meaningness/status/757261472623845376',
      },
      {
        label: 'Daniel Gross/VC',
        href: 'https://x.com/tzhongg/status/1380328120880824322',
      },
    ],
  },
  {
    key: 'export:book:rob-burbea-ingram',
    category: 'book',
    name: 'Rob Burbea (Seeing That Frees) & D. Ingram (MCTB)',
    earlyVsBase: '188× / 157×',
    tpotVsRat: '8.0× / 9.6×',
    desc: 'Broader mentions grew 3× / 2×; sparked the secular jhana YouTube archive & meditation startup wave.',
    links: [
      {
        label: "@Meaningness '19",
        href: 'https://x.com/Meaningness/status/1146526155920404480',
      },
      {
        label: 'Burbea YT Wave',
        href: 'https://x.com/bayeslord/status/1633351014454804482',
      },
    ],
  },
  {
    key: 'export:book:sarah-schulman',
    category: 'book',
    name: 'Sarah Schulman (Conflict Is Not Abuse)',
    earlyVsBase: '32× → 1.2×',
    tpotVsRat: '4.6×',
    desc: 'Discovered blind from Archive reading patterns: compressed from 32× down to 1.2× as broader discussion grew 2.5× into startups & media.',
    links: [
      {
        label: "@DRMacIver '20",
        href: 'https://x.com/DRMacIver/status/1334470343772286977',
      },
      {
        label: 'Startup Pickup',
        href: 'https://x.com/gucaslelfond/status/1938246942037028931',
      },
    ],
  },
  {
    key: 'export:book:james-carse',
    category: 'book',
    name: 'James P. Carse (Finite & Infinite Games)',
    earlyVsBase: '11× → 7.5×',
    tpotVsRat: '2.7×',
    desc: 'Early Core TPOT canon (@vgr 2017) → Derek Thompson (The Atlantic, 2.5k♥) & Patrick Collison (2.4k♥).',
    links: [
      {
        label: "@vgr '17",
        href: 'https://x.com/vgr/status/834911140735922176',
      },
      {
        label: "@patrickc '24",
        href: 'https://x.com/patrickc/status/1825618450837885036',
      },
      {
        label: '@DKThomp',
        href: 'https://x.com/DKThomp/status/1586728177782620160',
      },
    ],
  },
  {
    key: 'export:book:ra-wilson-tift',
    category: 'book',
    name: 'R.A. Wilson (Prometheus Rising) & B. Tift',
    earlyVsBase: '37× / 5.6×',
    tpotVsRat: '5.5× / 3.5×',
    desc: 'Prometheus Rising spread outward (37× → 6.2×, 9.8k♥ viral tweets); Already Free & Emotionally Immature Parents grew 2.4×–3.4× outside TPOT.',
    links: [
      {
        label: "@_jordan_bates '19",
        href: 'https://x.com/_jordan_bates/status/1089611034149769216',
      },
      {
        label: '9.8k♥ Outer',
        href: 'https://x.com/JasonBassler1/status/2010185143718154722',
      },
    ],
  },

  // SUBSTACKS (6)
  {
    key: 'export:substack:henrik-karlsson',
    category: 'substack',
    name: 'Henrik Karlsson (Escaping Flatland)',
    earlyVsBase: '8.2× → 9.8×',
    tpotVsRat: 'Core author',
    desc: '@phokarlsson sits in Core TPOT → exploded across Startups & VC (8× baseline; Shopify VP Eng 5.8k♥, ML Twitter, major podcasts).',
    links: [
      {
        label: '@fnthawar 5.8k♥',
        href: 'https://x.com/fnthawar/status/2086036536500355475',
      },
      {
        label: '@david_perell',
        href: 'https://x.com/david_perell/status/1955640051536142730',
      },
      { label: 'Site', href: 'https://www.henrikkarlsson.xyz/' },
    ],
  },
  {
    key: 'export:substack:tracing-woodgrains',
    category: 'substack',
    name: 'Tracing Woodgrains',
    earlyVsBase: '8.7× → 6.8×',
    tpotVsRat: 'Core author',
    desc: 'Broader mentions grew 399×; FAA hiring & Wikipedia investigations boosted directly by Elon Musk (4.2k♥) & national media.',
    links: [
      {
        label: 'Elon Boost',
        href: 'https://x.com/tracewoodgrains/status/1849886771137413198',
      },
      {
        label: 'Elon Reply',
        href: 'https://x.com/elonmusk/status/1853900482336411990',
      },
      { label: 'Site', href: 'https://www.tracingwoodgrains.com/' },
    ],
  },
  {
    key: 'export:substack:aella-knowingless',
    category: 'substack',
    name: 'Aella (Knowingless)',
    earlyVsBase: '33× → 10×',
    tpotVsRat: 'Core author',
    desc: 'Broader mentions grew 7.4×; Lex Fridman #358, New York Times, 1M+ open survey dataset.',
    links: [
      {
        label: "@Aella_Girl '22",
        href: 'https://x.com/Aella_Girl/status/1488971271899652110',
      },
      { label: 'Substack', href: 'https://aella.substack.com/' },
    ],
  },
  {
    key: 'export:substack:nintil',
    category: 'substack',
    name: 'Nintil (José Luis Ricón / @ArtirKel)',
    earlyVsBase: '125× (name)',
    tpotVsRat: '8.1× (name)',
    desc: "Core TPOT writer → heavily read in Startups & VC → became Head of Theory at Sam Altman's $180M Retro Biosciences.",
    links: [
      {
        label: "Nintil '19",
        href: 'https://x.com/ArtirKel/status/1097944826493001729',
      },
      {
        label: 'Retro Prog',
        href: 'https://x.com/ArtirKel/status/2090127070823432582',
      },
    ],
  },
  {
    key: 'export:substack:sasha-chapin-simon-sarris',
    category: 'substack',
    name: 'Sasha Chapin & Simon Sarris',
    earlyVsBase: '62× / 8.6×',
    tpotVsRat: '3.3× / 2.0×',
    desc: 'Chapin reached 5× baseline in Startups & VC; Sarris grew 1.6× in broader Twitter (craft, aesthetics & building).',
    links: [{ label: 'simonsarris.com', href: 'https://simonsarris.com/' }],
  },
  {
    key: 'export:substack:ribbonfarm-meaningness',
    category: 'substack',
    name: 'Ribbonfarm & Meaningness',
    earlyVsBase: '37× / 32×',
    tpotVsRat: '4.8× / 1.2×',
    desc: 'Foundational pre-2021 Core TPOT exports into tech strategy (Gervais Principle) and developmental psychology.',
    links: [{ label: 'meaningness.com', href: 'https://meaningness.com/' }],
  },

  // PROTOCOLS & TOOLS (8)
  {
    key: 'export:protocol:ifs-parts-work',
    category: 'protocol',
    name: 'IFS / Parts Work',
    earlyVsBase: '38×–61×',
    tpotVsRat: '3.7×–8.6×',
    desc: 'Peaked in Core TPOT in 2022 → broader Twitter in 2023 → Tim Ferriss, Huberman (3.5k♥), NYT/Vox & Silicon Valley executive coaching.',
    links: [
      {
        label: "@QiaochuYuan '19",
        href: 'https://x.com/QiaochuYuan/status/1113562139258548224',
      },
      {
        label: "@hubermanlab '25",
        href: 'https://x.com/hubermanlab/status/1897376178270577004',
      },
    ],
  },
  {
    key: 'export:protocol:alexander-technique',
    category: 'protocol',
    name: 'Alexander Technique',
    earlyVsBase: '81× → 55×',
    tpotVsRat: '19.6×',
    desc: '@m_ashcroft translated Alexander Technique into secular high-agency somatics ($110k+ course, viral threads).',
    links: [
      {
        label: "@m_ashcroft '20",
        href: 'https://x.com/m_ashcroft/status/1224814117791436801',
      },
    ],
  },
  {
    key: 'export:protocol:john-sarno-tms',
    category: 'protocol',
    name: 'John Sarno / TMS (Chronic Pain)',
    earlyVsBase: '4.1× → 11×',
    tpotVsRat: '4.1×',
    desc: 'Broader mentions grew 1.8×; Patrick Collison credited Sarno for curing RSI + 2024–26 mind-body chronic pain wave.',
    links: [
      {
        label: "@patrickc '22",
        href: 'https://x.com/patrickc/status/1559737765566173185',
      },
      {
        label: "@marinwaves '25",
        href: 'https://x.com/marinwaves/status/1876725217390625067',
      },
    ],
  },
  {
    key: 'export:protocol:tre-tremoring',
    category: 'protocol',
    name: 'TRE (Neurogenic Tremoring)',
    earlyVsBase: '14× → 41×',
    tpotVsRat: '984×',
    desc: 'Broader mentions grew 2.1× → broke out to 1M-follower fitness & somatic accounts (5.6k♥).',
    links: [
      {
        label: '@Helios_Movement 5.6k♥',
        href: 'https://x.com/Helios_Movement/status/2032534111449952495',
      },
    ],
  },
  {
    key: 'export:protocol:microschools-alpha',
    category: 'protocol',
    name: 'Microschools / Alpha School',
    earlyVsBase: '2.8× → 16×',
    tpotVsRat: '4.2×',
    desc: "@Alphaschool & @mbateman sit in Core TPOT → spread heavily into Startups & VC, Patrick O'Shaughnessy, NYT & Axios.",
    links: [
      {
        label: "@patrick_oshag '25",
        href: 'https://x.com/patrick_oshag/status/1960311266762703054',
      },
    ],
  },
  {
    key: 'export:protocol:second-brain-obsidian',
    category: 'protocol',
    name: 'Second Brain / Obsidian PKM',
    earlyVsBase: '6.0× / 2.4×',
    tpotVsRat: 'TPOT early',
    desc: 'Obsidian grew 3.1× outside TPOT, leading into TPOT Obsidian+LLM experiments & Andrej Karpathy\'s 61k♥ "LLM Knowledge Bases."',
    links: [
      {
        label: '@karpathy 61k♥',
        href: 'https://x.com/karpathy/status/2039805659525644595',
      },
    ],
  },
  {
    key: 'export:protocol:malleable-software',
    category: 'protocol',
    name: 'Malleable Software',
    earlyVsBase: '2.5× → 1.1×',
    tpotVsRat: '11.9×',
    desc: 'Broader mentions grew 3.5× → mainstreamed by Karpathy (7.2k♥) in the personal-software wave.',
    links: [
      {
        label: '@karpathy 7.2k♥',
        href: 'https://x.com/karpathy/status/2021633574089416993',
      },
    ],
  },
  {
    key: 'export:protocol:spaced-repetition-anki',
    category: 'protocol',
    name: 'Spaced Repetition / Anki',
    earlyVsBase: '2.5× → 10×',
    tpotVsRat: '1.1×',
    desc: '@michael_nielsen (Core TPOT, 2018 essay) → Garry Tan (YC CEO), Sahil Bloom, & early-literacy edtech.',
    links: [
      {
        label: '@michael_nielsen',
        href: 'https://x.com/michael_nielsen/status/1208886399488839680',
      },
    ],
  },

  // CONCEPTS (10)
  {
    key: 'export:concept:load-bearing',
    category: 'concept',
    name: 'load-bearing (metaphorical)',
    earlyVsBase: '9.9× → 4.3×',
    tpotVsRat: '2.0× → 0.8×',
    desc: '6.7× broader growth (6,181 tweets), adopted ~2.4 yrs ahead of broader Twitter & 16 mo ahead of Rat/Prog; now mainstream idiom (117k♥ tweets).',
    links: [
      {
        label: "@visakanv '18",
        href: 'https://x.com/visakanv/status/1037257624255836161',
      },
      {
        label: "@ultimape '21",
        href: 'https://x.com/ultimape/status/1406800746272772098',
      },
      {
        label: '@catehall Rat/Prog',
        href: 'https://x.com/catehall/status/1928250876092703039',
      },
      {
        label: '117k♥ Viral',
        href: 'https://x.com/madison_tayt/status/1939901889845633072',
      },
    ],
  },
  {
    key: 'export:concept:hyperstition',
    category: 'concept',
    name: 'hyperstition',
    earlyVsBase: '8.3× → 4.6×',
    tpotVsRat: '10.0× → 1.1×',
    desc: 'Cleanest Core TPOT → Rationalist export: Rat/Prog usage jumped 36× (~2 yr head start); 6.9× broader growth (2,436 tweets).',
    links: [
      {
        label: "@allgebrah '18",
        href: 'https://x.com/allgebrah/status/1004321615084126209',
      },
      {
        label: "@eigenrobot '21",
        href: 'https://x.com/eigenrobot/status/1392725659252785153',
      },
      {
        label: '@RichardMCNgo',
        href: 'https://x.com/RichardMCNgo/status/2067689092985630737',
      },
      {
        label: '41k♥ Viral',
        href: 'https://x.com/aaronjmars/status/2047017251270734309',
      },
    ],
  },
  {
    key: 'export:concept:you-can-just-do-things',
    category: 'concept',
    name: 'you can just do things',
    earlyVsBase: '11× → 2.6×',
    tpotVsRat: '2.9× → 1.3×',
    desc: "422× broader explosion (8,171 tweets), 64× Core TPOT concentration in 2023; reached El Salvador's president (179k♥) & policy Twitter.",
    links: [
      {
        label: "@nosilverv '20",
        href: 'https://x.com/nosilverv/status/1311947451264311296',
      },
      {
        label: "@MasterTimBlais '21",
        href: 'https://x.com/MasterTimBlais/status/1435770411636207620',
      },
      {
        label: '@nayibbukele 179k♥',
        href: 'https://x.com/nayibbukele/status/1975756279013376059',
      },
    ],
  },
  {
    key: 'export:concept:e-acc',
    category: 'concept',
    name: 'e/acc (effective accelerationism)',
    earlyVsBase: '20× → 3.3×',
    tpotVsRat: "3.2× authors ('22)",
    desc: 'Surprise finding: @BasedBeff sat in Core TPOT (333 tweets / 99 authors in 2022 vs only 11 tweets in VC Twitter!) before exploding to VC & the Paris AI Summit.',
    links: [
      {
        label: 'Day 1 @BasedBeff',
        href: 'https://x.com/BasedBeff/status/1531940057325703168',
      },
      {
        label: 'Manifesto',
        href: 'https://x.com/BasedBeff/status/1545998728913469441',
      },
      {
        label: 'Vance Summit',
        href: 'https://x.com/beffjezos/status/1889341527349948432',
      },
    ],
  },
  {
    key: 'export:concept:attachment-styles',
    category: 'concept',
    name: 'anxious / avoidant attachment',
    earlyVsBase: '25× → 10×',
    tpotVsRat: '8.7×',
    desc: '3.7× broader growth, adopted ~22 mo ahead of broader Twitter & 8 mo ahead of Rat/Prog; mainstream dating & nervous-system language.',
    links: [
      {
        label: "@visakanv '18",
        href: 'https://x.com/visakanv/status/1051064188964036608',
      },
      {
        label: "@kemimarie '20 (11.9k♥)",
        href: 'https://x.com/kemimarie/status/1315894556898947072',
      },
      {
        label: '62k♥ Viral',
        href: 'https://x.com/AfsaRosette/status/1908960975048372369',
      },
    ],
  },
  {
    key: 'export:concept:fascia-nervous-system',
    category: 'concept',
    name: 'fascia & nervous system (somatic)',
    earlyVsBase: '5.7× / 8.1×',
    tpotVsRat: '28× / 4.6×',
    desc: 'Fascia: 4.6× broader growth (17 mo ahead); Nervous system: 3.1× broader growth to 11,884 late tweets (126k–248k♥ viral waves).',
    links: [
      {
        label: "@vividvoid '22",
        href: 'https://x.com/vividvoid/status/1477337197288189954',
      },
      {
        label: "@withlovesole '22",
        href: 'https://x.com/withlovesole/status/1546539916246515715',
      },
      {
        label: '53k♥ Viral',
        href: 'https://x.com/BottleBell/status/1986912463808282955',
      },
    ],
  },
  {
    key: 'export:concept:interiority-selfhood',
    category: 'concept',
    name: 'interiority & selfhood',
    earlyVsBase: '7.7× / 11×',
    tpotVsRat: '3.3× / 2.6×→0.8×',
    desc: "Discovered blind: human phenomenology exported into Rationalist & AI-mind discussions (used by Anthropic's @Jack_W_Lindsey & @robertwiblin).",
    links: [
      {
        label: "@visakanv '19",
        href: 'https://x.com/visakanv/status/1102824854300966913',
      },
      {
        label: "@ctrlcreep '20",
        href: 'https://x.com/ctrlcreep/status/1324219393849630720',
      },
      {
        label: 'Anthropic Interp',
        href: 'https://x.com/Jack_W_Lindsey/status/2059120679015096602',
      },
    ],
  },
  {
    key: 'export:concept:egregore-tulpa',
    category: 'concept',
    name: 'egregore & tulpa',
    earlyVsBase: '29× / 23×',
    tpotVsRat: '4.0× / 4.7×',
    desc: 'Tulpa led by nearly 3 years (2018 prophetic "tulpas transplanted onto silicon") before 2025 AI-parasocial debates; egregore used in DeepMind policy.',
    links: [
      {
        label: "@allgebrah '18",
        href: 'https://x.com/allgebrah/status/951244108898689025',
      },
      {
        label: "@eigenrobot '18",
        href: 'https://x.com/eigenrobot/status/953471871466405888',
      },
      {
        label: '@sebkrier',
        href: 'https://x.com/sebkrier/status/2045699667892072957',
      },
    ],
  },
  {
    key: 'export:concept:discernment-metacognition',
    category: 'concept',
    name: 'discernment & metacognition',
    earlyVsBase: '4.4× / 6.8×',
    tpotVsRat: '2.2× / 1.9×',
    desc: 'Discernment: 4.0× broader growth (7,852 tweets, 14 mo ahead); Metacognition: 3.3× Rat/Prog surge (6 mo ahead).',
    links: [
      {
        label: "@visakanv '19",
        href: 'https://x.com/visakanv/status/1152973320595230720',
      },
      {
        label: "@m_ashcroft '20",
        href: 'https://x.com/m_ashcroft/status/1220309884144693249',
      },
      {
        label: '103k♥ Viral',
        href: 'https://x.com/BobbyBorkIII/status/1919859689468162298',
      },
    ],
  },
  {
    key: 'export:concept:poast-mutuals-reply-guy',
    category: 'concept',
    name: 'poast / mutuals / reply guy',
    earlyVsBase: '18× / 6.4×',
    tpotVsRat: '6.7×',
    desc: 'Twitter-native social-graph craft: mutuals/moots (~3 yrs ahead, 53k late tweets), poast (~2.3 yrs ahead of broader Twitter, 12 mo ahead of Rat/Prog).',
    links: [
      {
        label: "@eigenrobot '18",
        href: 'https://x.com/eigenrobot/status/991009582154579968',
      },
      {
        label: "@visakanv '19",
        href: 'https://x.com/visakanv/status/1099007436680122368',
      },
    ],
  },

  // MYTHS BUSTED / DROPPED (9)
  {
    key: 'export:busted:agentic',
    category: 'busted',
    name: '"agentic" (AI buzzword — Dropped!)',
    earlyVsBase: 'Overclaimed',
    tpotVsRat: "Rat led 2–5× ('22–23)",
    desc: 'Stress-test rejected claiming "agentic" AI for TPOT: originated in psychology (Bandura) & MIRI/LessWrong AI safety (2016–22); 94–96% of 2020–21 Core TPOT usage was human agency; Rat/Prog led 2.3×–4.7× in 2022–23; Andrew Ng + OpenAI drove 2024 enterprise adoption.',
    links: [
      {
        label: "@lukeprog '16 (MIRI)",
        href: 'https://x.com/lukeprog/status/726449918362054657',
      },
      {
        label: "@nosilverv '21 (human)",
        href: 'https://x.com/nosilverv/status/1387413944873197572',
      },
      {
        label: "@OpenAI Dec '23",
        href: 'https://x.com/OpenAI/status/1735390088929202673',
      },
    ],
  },
  {
    key: 'export:busted:subagents',
    category: 'busted',
    name: 'subagents (Meaning Shift Caught)',
    earlyVsBase: '116× → 1.6×',
    tpotVsRat: 'Caught!',
    desc: 'Tweet audit caught a domain jump: 2020–23 Core TPOT meant IFS mental subagents; 2025–26 broader Twitter meant Claude Code coding-agent subagents.',
    links: [],
  },
  {
    key: 'export:busted:kairos',
    category: 'busted',
    name: 'kairos (Homonym Trap Caught)',
    earlyVsBase: '3.7 yrs early',
    tpotVsRat: 'Removed!',
    desc: "Tweet audit caught a homonym collision: Greek 'kairos' time in Core TPOT vs. Google's Kairos Power nuclear reactor & Japan's Kairos rocket outside.",
    links: [],
  },
  {
    key: 'export:busted:lumenators',
    category: 'busted',
    name: 'Lumenators / Bright Light',
    earlyVsBase: '1.0×',
    tpotVsRat: '0.30× (Rat led!)',
    desc: 'Originated in Rationalist/EA (@benkuhn, @jimrandomh, 10 mo head start); Core TPOT only co-amplified.',
    links: [],
  },
  {
    key: 'export:busted:multi-agent-safety',
    category: 'busted',
    name: 'multi-agent / cooperative AI safety',
    earlyVsBase: '0.3×–0.5×',
    tpotVsRat: 'Academic',
    desc: 'Under-indexes in Core TPOT; formal multi-agent safety comes from academic ML, FHI, and Cooperative AI Foundation.',
    links: [],
  },
  {
    key: 'export:busted:founder-mode-vibecoding',
    category: 'busted',
    name: 'founder mode / vibecoding / slop',
    earlyVsBase: '0.0×–1.1×',
    tpotVsRat: 'Negative ctrl',
    desc: 'Clean negative controls: none originated in Core TPOT.',
    links: [],
  },
  {
    key: 'export:busted:zone2-huberman',
    category: 'busted',
    name: 'zone 2 / vo2 max / seed oils / Huberman',
    earlyVsBase: '0.3×–0.5×',
    tpotVsRat: 'External',
    desc: 'Mainstream biohacking & longevity Twitter, NOT Core TPOT.',
    links: [],
  },
  {
    key: 'export:busted:adam-mastroianni',
    category: 'busted',
    name: 'Adam Mastroianni (Experimental History)',
    earlyVsBase: '0.8× early',
    tpotVsRat: 'External → Rat',
    desc: 'Originated outside Core TPOT; Core TPOT gave a 3.5× mid-stage boost before settling mainly in Rationalist & Progress.',
    links: [
      {
        label: 'Mid-stage boost',
        href: 'https://x.com/katrinadlc/status/1795199639009772026',
      },
    ],
  },
  {
    key: 'export:busted:cursor-partiful-arena',
    category: 'busted',
    name: 'Cursor, Claude Code, Partiful, Are.na',
    earlyVsBase: '0.0×–0.9×',
    tpotVsRat: 'AI / Design',
    desc: 'AI-builder and design-tech native; Partiful had zero early Core TPOT mentions before going mainstream.',
    links: [],
  },
]

export const PILOT_BUCKETS = [
  {
    name: 'Core Venue & Host Lease Relief (Vibecamp, JessCamp, Casa Tilo, Fractal, Commons SF + regional)',
    pct: 45,
    dotClass: 'bg-teal-600 dark:bg-teal-400',
    barClass: 'bg-teal-600',
  },
  {
    name: 'No-Application Retroactive Awards (already-shipped public goods)',
    pct: 20,
    dotClass: 'bg-sky-600 dark:bg-sky-400',
    barClass: 'bg-sky-600',
  },
  {
    name: 'Independent Host Micro-Grants (8 trusted hosts, no committee veto)',
    pct: 15,
    dotClass: 'bg-violet-600 dark:bg-violet-400',
    barClass: 'bg-violet-600',
  },
  {
    name: 'Low-Income Ticket Subsidies & Grassroots Meetups ($10/head rule)',
    pct: 10,
    dotClass: 'bg-amber-600 dark:bg-amber-400',
    barClass: 'bg-amber-600',
  },
  {
    name: '1:1 Community-Matched Discovery Pool (weighted by unique backers)',
    pct: 10,
    dotClass: 'bg-rose-600 dark:bg-rose-400',
    barClass: 'bg-rose-600',
  },
] as const

export const SURVEY_QUESTIONS = [
  {
    title: 'Name / handle & current role or field',
    body: 'e.g., AI safety researcher, ML engineer at frontier lab, founder — Project X.',
  },
  {
    title:
      'Which venues, events, or communities have you spent meaningful time in?',
    body: 'Vibecamp / Vibeclipse · JessCamp · Casa Tilo · Fractal NYC · Other smaller camps/hubs (The Commons SF, Caulicamp, Treeweek, local meetups) · Broader online Twitter/DM community · None.',
  },
  {
    title:
      'Did any of those spaces meaningfully improve your mental health, resilience, or ability to do your work?',
    body: 'Burnout/isolation recovery · Mental health/equanimity/clarity · Key collaborators/co-founders/mentors · Sparked a research direction/project/career move · Grounded social home outside work/EA bubbles · Nice socially, minimal work impact · Net negative/none.',
  },
  {
    title: 'Rough productivity / retention estimate (conservative)',
    body: '(a) If these spaces helped you avoid burnout or recover capacity, roughly how many extra productive months over 2–3 years would you attribute to them? (0 / 1–3 mo / 3–6 mo / 6–12 mo / 12+ mo) · (b) If they enabled a specific project/paper/org, roughly what % (0–100%) would not have happened without them?',
  },
  {
    title: 'Concrete story (2–4 sentences)',
    body: 'What specifically happened, and which venue(s)/host(s) mattered most?',
  },
  {
    title: 'Privacy preference',
    body: 'Publicly quotable with name · Private to 1–2 evaluating funders only (not posted online) · Anonymous quote + aggregate stats · Aggregate stats only.',
  },
  {
    title: 'Who else should we ask? (Optional)',
    body: '1–3 AI researchers, EAs, or builders who got real value from these venues.',
  },
] as const
