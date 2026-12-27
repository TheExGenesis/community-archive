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

// ---------------------------------------------------------------------------
// Funding-case tiers (hand-vetted by Francisco, Dec 2026).
// core       = would obviously not exist without the scene (events, hubs,
//              digital infra, podcasts & salons).
// peripheral = high-profile projects whose founders interact heavily with the
//              scene (early adopters, inspiration, support).
// lower      = lower-profile core projects, or weaker connection.
// Anything not listed here is unvetted "long tail".
// ---------------------------------------------------------------------------
export type CaseTier = 'core' | 'peripheral' | 'lower'
export type CaseGroup =
  | 'Events & camps'
  | 'Community hubs'
  | 'Digital infra'
  | 'Podcasts & salons'

export const CASE_TIER_LABEL: Record<CaseTier, string> = {
  core: 'Core scene',
  peripheral: 'High-profile peripheral',
  lower: 'Lower-profile',
}

export const CASE_TIER_RANK: Record<CaseTier, number> = {
  core: 0,
  peripheral: 1,
  lower: 2,
}

const CASE_GROUP_RANK: Record<CaseGroup, number> = {
  'Events & camps': 0,
  'Community hubs': 1,
  'Digital infra': 2,
  'Podcasts & salons': 3,
}

const CORE_GROUPS: Record<CaseGroup, string[]> = {
  // Vibecamp, JessCamp, Treeweek, Office Hours, Vibegala, CascadeCamp,
  // Caulicamp, SEAcamp
  'Events & camps': ['037', '029', '036', '091', '038', '023', '024', '032'],
  // Fractal NYC / Tech / U / Boston, The Commons, Avalon, The Neighborhood,
  // Nameless Mountain, Berkeley Alembic, Vivarium, Casa Tilo
  'Community hubs': [
    '027',
    '042',
    '043',
    '025',
    '034',
    '033',
    '035',
    '017',
    '013',
    '039',
    '022',
  ],
  // Community Archive, Cuties, DirectorySF
  'Digital infra': ['065', '085', '086'],
  // Interintellect, The Metagame, Seeing Clearly
  'Podcasts & salons': ['028', '078', '075'],
}

// Jhourney, Softmax, Art of Accomplishment, Anima Labs, Truth Terminal,
// TwoCents, SMTM, Evolving Ground, Act I, Chroma, WebSim, Antimemetics, QRI,
// ClusterFree, Honcho, Roam, Speculative Technologies, Heidi Priebe
const PERIPHERAL_IDS = [
  '016',
  '007',
  '083',
  '094',
  '098',
  '061',
  '011',
  '015',
  '001',
  '049',
  '122',
  '123',
  '108',
  '112',
  '118',
  '121',
  '110',
  '069',
]

// Applied Presence, Nervous System Mastery, Pathless Path, FAN, Unraveling the
// Dream, Debug Your Pain, PsychCrisis, Escaping Flatland, Open EEG, Constellation
// Bio, Conceptual Boundaries (Chris Lakin), ChinaRxiv, Open Dharma,
// Ultraspeaking, A Capella Science
const LOWER_IDS = [
  '012',
  '018',
  '080',
  '068',
  '081',
  '014',
  '020',
  '067',
  '010',
  '008',
  '002',
  '048',
  '019',
  '062',
  '064',
]

export interface CaseTierInfo {
  tier: CaseTier
  group?: CaseGroup
}

export const CASE_TIERS: Record<string, CaseTierInfo> = (() => {
  const out: Record<string, CaseTierInfo> = {}
  for (const [group, ids] of Object.entries(CORE_GROUPS)) {
    for (const id of ids) {
      out[`TPOT-${id}`] = { tier: 'core', group: group as CaseGroup }
    }
  }
  for (const id of PERIPHERAL_IDS) out[`TPOT-${id}`] = { tier: 'peripheral' }
  for (const id of LOWER_IDS) out[`TPOT-${id}`] = { tier: 'lower' }
  return out
})()

/** Sort key: core (by group) → peripheral → lower → long tail. */
export function caseTierSortKey(id: string): number {
  const info = CASE_TIERS[id]
  if (!info) return 99
  return (
    CASE_TIER_RANK[info.tier] * 10 +
    (info.group ? CASE_GROUP_RANK[info.group] : 0)
  )
}

export const OUTREACH_DB: OutreachEntry[] = rawOutreach as OutreachEntry[]

// Strictly one project per row (36 audited exclusions kept out of the 127-project ledger)
export const EXCLUDED_PROJECTS: ExcludedProjectEntry[] = [
  {
    id: 'EX-01',
    project_name: 'Dwarkesh Patel (Dwarkesh Podcast)',
    ecosystem_zone: 'Excluded',
    category: 'Media, Books & Datasets',
    founders: 'Dwarkesh Patel (@dwarkesh_sp)',
    early_tpot_tie_pct: '19% Core vs 33% Rat',
    what_it_is: 'Flagship tech, AI, and history interview podcast.',
    impact_case: 'Explicitly excluded to avoid overclaiming.',
    evidence_and_attribution:
      'Progress Studies & Rationalist primary (33% early Rat ties vs 19% Core TPOT), while noting genuine 2020–22 interactions with Core TPOT (@mold_time, @ArtirKel, Visa).',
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
    what_it_is: 'Early-literacy reading software for young children.',
    impact_case: 'Explicitly excluded (late-joining adjacent).',
    evidence_and_attribution:
      '2019–22 replies were overwhelmingly YC/Startup Twitter (@patio11, @garrytan, @paulg) before later overlapping with TPOT.',
    funding_summary: '$3M VC seed',
    primary_urls: ['https://www.mentava.com/'],
  },
  {
    id: 'EX-03',
    project_name: 'Math Academy',
    ecosystem_zone: 'Excluded',
    category: 'Civic & Education',
    founders: 'Justin Skycak (@justinskycak), Jason Roberts (@exojason)',
    early_tpot_tie_pct: '3.6%–10.3% Core targets',
    what_it_is: 'Mastery-based automated math learning platform.',
    impact_case: 'Caught by Core TPOT tie-density audit.',
    evidence_and_attribution:
      'Isolated EdTech sub-pocket with only 1–10 Community Archive ties; appreciated by TPOT readers but not TPOT-incubated.',
    funding_summary: 'Bootstrapped',
    primary_urls: ['https://www.mathacademy.com/'],
  },
  {
    id: 'EX-04',
    project_name: 'PhysicsGraph',
    ecosystem_zone: 'Excluded',
    category: 'Civic & Education',
    founders: 'Jeffrey Biles (@JeffreyBiles)',
    early_tpot_tie_pct: 'Low Core tie density',
    what_it_is: 'Mastery-based interactive physics learning platform.',
    impact_case: 'Caught by Core TPOT tie-density audit.',
    evidence_and_attribution:
      'Part of the Math Academy / mastery-EdTech sub-pocket rather than the Core TPOT social graph.',
    funding_summary: 'Bootstrapped',
    primary_urls: ['https://physicsgraph.com/'],
  },
  {
    id: 'EX-05',
    project_name: 'Sora Schools',
    ecosystem_zone: 'Excluded',
    category: 'Civic & Education',
    founders: 'Garrett Smiley & co-founders',
    early_tpot_tie_pct: '1–9 CA ties',
    what_it_is: 'Project-based accredited online middle and high school.',
    impact_case: 'Caught by Core TPOT tie-density audit.',
    evidence_and_attribution:
      'Isolated alternative-education / EdTech founder network outside Core TPOT.',
    funding_summary: 'VC-backed',
    primary_urls: ['https://www.soraschools.com/'],
  },
  {
    id: 'EX-06',
    project_name: 'Prenda',
    ecosystem_zone: 'Excluded',
    category: 'Civic & Education',
    founders: 'Kelly Smith',
    early_tpot_tie_pct: '1–9 CA ties',
    what_it_is: 'Microschool platform and curriculum network.',
    impact_case: 'Caught by Core TPOT tie-density audit.',
    evidence_and_attribution:
      'Alternative-education startup incubated in EdTech/VC circles outside Core TPOT.',
    funding_summary: 'VC-backed',
    primary_urls: ['https://www.prenda.com/'],
  },
  {
    id: 'EX-07',
    project_name: 'Odyssey',
    ecosystem_zone: 'Excluded',
    category: 'Civic & Education',
    founders: 'Joseph Connor',
    early_tpot_tie_pct: '1–9 CA ties',
    what_it_is: 'Education savings account (ESA) and school-choice platform.',
    impact_case: 'Caught by Core TPOT tie-density audit.',
    evidence_and_attribution:
      'EdTech and state-policy network outside Core TPOT.',
    funding_summary: 'VC-backed',
    primary_urls: ['https://withodyssey.com/'],
  },
  {
    id: 'EX-08',
    project_name: 'Synthesis',
    ecosystem_zone: 'Excluded',
    category: 'Civic & Education',
    founders: 'Chrisman Frank, Josh Dahn',
    early_tpot_tie_pct: '1–9 CA ties',
    what_it_is: 'Collaborative problem-solving and AI math tutoring school.',
    impact_case: 'Caught by Core TPOT tie-density audit.',
    evidence_and_attribution:
      'Spun out of SpaceX Ad Astra school / Silicon Valley EdTech, not Core TPOT.',
    funding_summary: 'VC-backed',
    primary_urls: ['https://www.synthesis.com/'],
  },
  {
    id: 'EX-09',
    project_name: 'Alpha School',
    ecosystem_zone: 'Excluded',
    category: 'Civic & Education',
    founders: 'MacKenzie Price & 2 Hour Learning team',
    early_tpot_tie_pct: '1–9 CA ties',
    what_it_is: 'AI-tutor-driven 2-hour academic microschool network.',
    impact_case: 'Caught by Core TPOT tie-density audit.',
    evidence_and_attribution:
      'Isolated Austin EdTech ecosystem; only @mbateman (Montessorium, 205 CA ties) is genuinely Core TPOT.',
    funding_summary: 'Commercial / private',
    primary_urls: ['https://alpha.school/'],
  },
  {
    id: 'EX-10',
    project_name: 'Goodfire',
    ecosystem_zone: 'Excluded',
    category: 'AI Safety & Alignment',
    founders: 'Eric Ho, Dan Balsam, Tom McGrath',
    early_tpot_tie_pct: '2%–3% early ties',
    what_it_is: 'Mechanistic interpretability research company.',
    impact_case: 'Excluded — official co-founders are not Core TPOT.',
    evidence_and_attribution:
      '@nickcammarata joined as an early researcher, not co-founder; co-founders have only 2%–3% early TPOT ties.',
    funding_summary: 'VC-backed',
    primary_urls: ['https://www.goodfire.ai/'],
  },
  {
    id: 'EX-11',
    project_name: 'Manifold Markets',
    ecosystem_zone: 'Excluded',
    category: 'AI Safety & Alignment',
    founders:
      'Austin Chen (@akrolsmir), James Grugett (@jahooma), Stephen Grugett',
    early_tpot_tie_pct: '13%–21% vs 36%–63% Rat',
    what_it_is: 'Play-money social prediction market platform.',
    impact_case: 'Pure Rationalist / EA ecosystem, not TPOT.',
    evidence_and_attribution:
      'Early founder reply graphs sit overwhelmingly in Rationalist/EA rather than Core TPOT.',
    funding_summary: 'EA / SFF / VC',
    primary_urls: ['https://manifold.markets/'],
  },
  {
    id: 'EX-12',
    project_name: 'Manifund',
    ecosystem_zone: 'Excluded',
    category: 'AI Safety & Alignment',
    founders: 'Austin Chen (@akrolsmir), Rachel Weinberg & team',
    early_tpot_tie_pct: '13%–21% vs 36%–63% Rat',
    what_it_is:
      'Impact-certificate and regranting platform for EA & AI safety.',
    impact_case: 'Pure Rationalist / EA ecosystem, not TPOT.',
    evidence_and_attribution:
      'Incubated inside Manifold / EA grantmaking circles, though it funds several TPOT projects.',
    funding_summary: 'SFF / EA donors',
    primary_urls: ['https://manifund.org/'],
  },
  {
    id: 'EX-13',
    project_name: 'Mox',
    ecosystem_zone: 'Excluded',
    category: 'Venues, Hubs & Camps',
    founders: 'Saul Munn (@saulmunn) & Manifold team',
    early_tpot_tie_pct: '13%–21% vs 50%+ Rat',
    what_it_is: 'San Francisco EA, AI safety, and forecasting coworking hub.',
    impact_case: 'Pure Rationalist / EA ecosystem, not TPOT.',
    evidence_and_attribution:
      'Spun out of Manifold/Manifund with $787k+ EA/Manifund backing; Rationalist/EA native.',
    funding_summary: '$787k+ Manifund / EA',
    primary_urls: ['https://moxsf.com/'],
  },
  {
    id: 'EX-14',
    project_name: 'Sentinel / Metaforecast',
    ecosystem_zone: 'Excluded',
    category: 'AI Safety & Alignment',
    founders: 'Nuño Sempere (@NunoSempere)',
    early_tpot_tie_pct: '5% Core vs 86% Rat',
    what_it_is: 'Global-catastrophic-risk forecasting and forecast aggregator.',
    impact_case: 'Pure Rationalist / EA ecosystem, not TPOT.',
    evidence_and_attribution:
      '86% early Rationalist/Progress reply share; clear Rationalist/EA forecasting lineage.',
    funding_summary: 'EA / SFF grants',
    primary_urls: ['https://metaforecast.org/'],
  },
  {
    id: 'EX-15',
    project_name: 'Timaeus',
    ecosystem_zone: 'Excluded',
    category: 'AI Safety & Alignment',
    founders: 'Daniel Murfet (@danielmurfet), Jesse Hoogland',
    early_tpot_tie_pct: '13% early Core ties',
    what_it_is:
      'Developmental interpretability and singular learning theory AI safety lab.',
    impact_case: 'Academic math & Rationalist AI safety, not TPOT.',
    evidence_and_attribution:
      'Only 13% early Core TPOT ties; rooted in academic mathematics and LessWrong/Rationalist AI safety.',
    funding_summary: '$685k+ SFF / EA grants',
    primary_urls: ['https://timaeus.co/'],
  },
  {
    id: 'EX-16',
    project_name: 'Verci',
    ecosystem_zone: 'Excluded',
    category: 'Venues, Hubs & Camps',
    founders: 'Verci founders',
    early_tpot_tie_pct: '<15% early ties',
    what_it_is: 'Manhattan creative coworking and social club.',
    impact_case: 'Excluded after early-tie audit (<15%).',
    evidence_and_attribution:
      'NYC founder/creative social club incubated outside Core TPOT.',
    funding_summary: 'Commercial / membership',
    primary_urls: ['https://www.verci.com/'],
  },
  {
    id: 'EX-17',
    project_name: 'Edge City / Edge Esmeralda',
    ecosystem_zone: 'Excluded',
    category: 'Venues, Hubs & Camps',
    founders: 'Timour Kosters, Janine Leger & team',
    early_tpot_tie_pct: '0%–13% early ties',
    what_it_is: 'Month-long pop-up villages for tech, science, and crypto.',
    impact_case: 'Excluded after early-tie audit (<15%).',
    evidence_and_attribution:
      'Spun out of Zuzalu / Ethereum pop-up city lineage outside Core TPOT.',
    funding_summary: 'Tickets / crypto sponsors',
    primary_urls: ['https://www.edgecity.live/'],
  },
  {
    id: 'EX-18',
    project_name: 'Inkhaven',
    ecosystem_zone: 'Excluded',
    category: 'Venues, Hubs & Camps',
    founders: 'Lightcone Infrastructure team',
    early_tpot_tie_pct: '77% Rationalist/Lightcone',
    what_it_is: 'Writing residency hosted at Lighthaven in Berkeley.',
    impact_case: 'Excluded — Rationalist / Lightcone native.',
    evidence_and_attribution:
      '77% early Rationalist/Lightcone ties; built by the LessWrong/Lightcone team.',
    funding_summary: 'Lightcone Infrastructure',
    primary_urls: ['https://www.lighthaven.space/'],
  },
  {
    id: 'EX-19',
    project_name: 'Traditional Dream Factory (TDF)',
    ecosystem_zone: 'Excluded',
    category: 'Venues, Hubs & Camps',
    founders: 'Samuel Delesque & co-founders',
    early_tpot_tie_pct: '<10% early ties',
    what_it_is: 'Regenerative Web3 co-living village in Portugal.',
    impact_case: 'Excluded after early-tie audit (<15%).',
    evidence_and_attribution:
      'Incubated in European Web3/ReFi communities outside Core TPOT.',
    funding_summary: 'Web3 / token / membership',
    primary_urls: ['https://www.traditionaldreamfactory.com/'],
  },
  {
    id: 'EX-20',
    project_name: 'Praxis',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'Dryden Brown (@drydenwtbrown)',
    early_tpot_tie_pct: '8%–16% early ties',
    what_it_is: 'Network-state and new-city building venture.',
    impact_case: 'Excluded despite 2022 directory overlap.',
    evidence_and_attribution:
      'Listed in the 2022 TPOT Directory, but early reply history proves incubation in crypto/vitalism Twitter outside Core TPOT.',
    funding_summary: 'VC / crypto',
    primary_urls: ['https://www.praxisnation.com/'],
  },
  {
    id: 'EX-21',
    project_name: 'Readwise',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'Daniel Doyon, Tristan Homsi (@homsiT)',
    early_tpot_tie_pct: '8%–16% early ties',
    what_it_is: 'Read-it-later and highlight spaced-repetition SaaS.',
    impact_case: 'Excluded despite directory/audience overlap.',
    evidence_and_attribution:
      'Bootstrapped indie SaaS / PKM lineage; widely used by TPOT but grew outside Core TPOT.',
    funding_summary: 'Bootstrapped / commercial',
    primary_urls: ['https://readwise.io/'],
  },
  {
    id: 'EX-22',
    project_name: 'Bluesky',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'Jay Graber (@arcalinea) & ATProto team',
    early_tpot_tie_pct: '8%–16% early ties',
    what_it_is: 'Decentralized social network built on AT Protocol.',
    impact_case: 'Excluded despite directory overlap.',
    evidence_and_attribution:
      'Grew out of Twitter decentralization / crypto-protocol circles, not Core TPOT.',
    funding_summary: 'Twitter grant + VC',
    primary_urls: ['https://bsky.app/'],
  },
  {
    id: 'EX-23',
    project_name: 'Keeper',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'Jake Kozloski, Ishaan',
    early_tpot_tie_pct: '6%–16% early ties',
    what_it_is: 'AI-assisted marriage-oriented matchmaking service.',
    impact_case: 'Excluded despite audience overlap.',
    evidence_and_attribution:
      'Early reply graphs prove incubation outside Core TPOT.',
    funding_summary: 'VC / commercial',
    primary_urls: ['https://keeper.ai/'],
  },
  {
    id: 'EX-24',
    project_name: 'DateMe.directory',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'External rationalist/tech maintainers',
    early_tpot_tie_pct: '6%–16% early ties',
    what_it_is: 'Public directory of long-form dating docs.',
    impact_case: 'Excluded — Rationalist/tech adjacent.',
    evidence_and_attribution:
      'Shared Rationalist/Bay Area dating-doc culture rather than Core TPOT incubation.',
    funding_summary: 'Volunteer / indie',
    primary_urls: ['https://dateme.directory/'],
  },
  {
    id: 'EX-25',
    project_name: 'Nous Research',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'Karan Malhotra, Teknium & co-founders',
    early_tpot_tie_pct: '1%–10% early ties',
    what_it_is: 'Open-weights LLM research lab (Hermes models).',
    impact_case: 'Rejected after early-tie audit.',
    evidence_and_attribution:
      'Incubated in open-source ML / Discord fine-tuning circles (<10% early Core TPOT ties).',
    funding_summary: 'VC-backed',
    primary_urls: ['https://nousresearch.com/'],
  },
  {
    id: 'EX-26',
    project_name: 'Elicit',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'Andreas Stuhlmüller, Jungwon Byun',
    early_tpot_tie_pct: '1%–10% early ties',
    what_it_is: 'AI research assistant for systematic literature reviews.',
    impact_case: 'Rejected after early-tie audit.',
    evidence_and_attribution:
      'Spun out of Ought (EA/AI alignment org); Rationalist/EA lineage, not TPOT.',
    funding_summary: 'VC + philanthropy (Ought)',
    primary_urls: ['https://elicit.com/'],
  },
  {
    id: 'EX-27',
    project_name: 'Val Town',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'Steve Krouse, Tom MacWright',
    early_tpot_tie_pct: '1%–10% early ties',
    what_it_is: 'Social coding platform for lightweight serverless JS/TS.',
    impact_case: 'Rejected after early-tie audit.',
    evidence_and_attribution:
      'Future-of-Coding / dev-tools lineage outside Core TPOT (<10% early ties).',
    funding_summary: 'VC-backed',
    primary_urls: ['https://www.val.town/'],
  },
  {
    id: 'EX-28',
    project_name: 'Daylight Computer',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'Anjan Katta',
    early_tpot_tie_pct: '1%–10% early ties',
    what_it_is: 'Calm reflective-display tablet built for humane computing.',
    impact_case: 'Rejected after early-tie audit.',
    evidence_and_attribution:
      'Humane-tech / SF hardware lineage (<10% early Core TPOT ties).',
    funding_summary: 'VC-backed',
    primary_urls: ['https://daylightcomputer.com/'],
  },
  {
    id: 'EX-29',
    project_name: 'Kinopio',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'Pirijan Ketheswaran',
    early_tpot_tie_pct: '1%–10% early ties',
    what_it_is: 'Spatial thinking and visual mind-mapping web app.',
    impact_case: 'Rejected after early-tie audit.',
    evidence_and_attribution:
      'Design-tech / indie creative-tools community outside Core TPOT.',
    funding_summary: 'Bootstrapped',
    primary_urls: ['https://kinopio.club/'],
  },
  {
    id: 'EX-30',
    project_name: 'Sublime',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'Sari Azout',
    early_tpot_tie_pct: '1%–10% early ties',
    what_it_is: 'Curated knowledge-library and communal idea-curation app.',
    impact_case: 'Rejected after early-tie audit.',
    evidence_and_attribution:
      'Design/media/VC curation community outside Core TPOT.',
    funding_summary: 'VC / commercial',
    primary_urls: ['https://sublime.app/'],
  },
  {
    id: 'EX-31',
    project_name: 'Convergent Research (FROs)',
    ecosystem_zone: 'Excluded',
    category: 'Science & Replications',
    founders: 'Adam Marblestone (@AdamMarblestone), Anastasia Gamick',
    early_tpot_tie_pct: '11–17 CA ties',
    what_it_is: 'Incubator launching Focused Research Organizations (FROs).',
    impact_case: 'Excluded as Progress Studies / Schmidt Futures primary.',
    evidence_and_attribution:
      'Pre-TPOT metascience & institutional lineage; kept out to prevent padding.',
    funding_summary: 'Philanthropic (Schmidt / Speculative Tech)',
    primary_urls: ['https://www.convergentresearch.org/'],
  },
  {
    id: 'EX-32',
    project_name: 'Until Labs',
    ecosystem_zone: 'Excluded',
    category: 'Science & Replications',
    founders: 'Laura Deming (@LauraDeming), Hunter Davis',
    early_tpot_tie_pct: '11–17 CA ties',
    what_it_is: 'Reversible organ and biological biostasis R&D company.',
    impact_case: 'Excluded as Thiel / Longevity Biotech primary.',
    evidence_and_attribution:
      'Thiel Fellowship & longevity biotech lineage predating Core TPOT.',
    funding_summary: 'VC-backed',
    primary_urls: ['https://www.until.bio/'],
  },
  {
    id: 'EX-33',
    project_name: 'Polis',
    ecosystem_zone: 'Excluded',
    category: 'Civic & Education',
    founders:
      'Colin Megill (@colinmegill), Christopher Small, Michael Bjorkegren',
    early_tpot_tie_pct: '11–17 CA ties',
    what_it_is:
      'Open-source collective-deliberation and consensus mapping tool.',
    impact_case: 'Excluded as pre-TPOT Civic-Tech primary.',
    evidence_and_attribution:
      'Founded in 2012 (vTaiwan / civic-tech lineage) long before TPOT existed.',
    funding_summary: 'Philanthropic / civic grants',
    primary_urls: ['https://pol.is/'],
  },
  {
    id: 'EX-34',
    project_name: 'Positron AI',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'Edward Kmett (@kmett) & co-founders',
    early_tpot_tie_pct: '50% ties (~5% CF credit)',
    what_it_is: 'Energy-efficient FPGA/ASIC AI inference hardware company.',
    impact_case: 'Founder hangs out in TPOT, but TPOT did not cause it.',
    evidence_and_attribution:
      'Hardware and systems-engineering lineage (~5% counterfactual credit); excluded from wins ledger despite $230M+ raise.',
    funding_summary: '$230M+ VC',
    primary_urls: ['https://www.positron.ai/'],
  },
  {
    id: 'EX-35',
    project_name: 'Unison',
    ecosystem_zone: 'Excluded',
    category: 'Startups & Software',
    founders: 'Rúnar Bjarnason (@runarorama), Paul Chiusano',
    early_tpot_tie_pct: '27% ties (~5% CF credit)',
    what_it_is:
      'Content-addressed functional programming language and distributed cloud.',
    impact_case: 'Founder hangs out in TPOT, but TPOT did not cause it.',
    evidence_and_attribution:
      'Scala/Haskell functional-programming lineage (~5% counterfactual credit); excluded despite $9.75M raise.',
    funding_summary: '$9.75M VC',
    primary_urls: ['https://www.unison-lang.org/'],
  },
  {
    id: 'EX-36',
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

// Strictly one concept per row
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
    key: 'flow:tpot:selfhood',
    concept: 'selfhood',
    headStart: '12 mo earlier',
    downstream: '4.5× in Rat/Prog',
  },
  {
    key: 'flow:tpot:interiority',
    concept: 'interiority',
    headStart: '12 mo earlier',
    downstream: '3.1× in Rat/Prog',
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

// Strictly one concept per row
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
    concept: 'Anthropic / Claude',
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
    key: 'flow:rat:lumenator',
    concept: 'lumenator',
    headStart: '10 mo earlier',
    downstream: 'Adopted later',
  },
  {
    key: 'flow:rat:manifund',
    concept: 'manifund',
    headStart: '3 mo earlier',
    downstream: 'Adopted later',
  },
  {
    key: 'flow:rat:waymo',
    concept: 'Waymo',
    headStart: '6 mo earlier',
    downstream: '32× in TPOT',
  },
  {
    key: 'flow:rat:fertility-tfr',
    concept: 'fertility (TFR)',
    headStart: '6 mo earlier',
    downstream: 'Adopted later',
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
    label: 'selfhood',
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

// Strictly one item per row across all 5 export categories (58 total items)
export const EXPORT_ENTRIES: ExportEntry[] = [
  // BOOKS & THINKERS (10)
  {
    key: 'export:book:iain-mcgilchrist',
    category: 'book',
    name: 'Iain McGilchrist (The Master and His Emissary)',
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
    name: 'Christopher Alexander (A Pattern Language / Nature of Order)',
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
    name: 'Robert Kegan (In Over Our Heads / Developmental Stages)',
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
    key: 'export:book:rob-burbea',
    category: 'book',
    name: 'Rob Burbea (Seeing That Frees)',
    earlyVsBase: '188×',
    tpotVsRat: '8.0×',
    desc: 'Broader mentions grew 3×; Core TPOT popularized Burbea’s emptiness & jhana retreat talks, sparking the secular jhana YouTube archive and meditation startup wave.',
    links: [
      {
        label: 'Burbea YT Wave',
        href: 'https://x.com/bayeslord/status/1633351014454804482',
      },
    ],
  },
  {
    key: 'export:book:daniel-ingram',
    category: 'book',
    name: 'Daniel Ingram (Mastering the Core Teachings of the Buddha)',
    earlyVsBase: '157×',
    tpotVsRat: '9.6×',
    desc: 'Broader mentions grew 2×; Core TPOT turned MCTB and pragmatic dharma maps into a secular contemplative canon leading into EPRC and modern meditation research.',
    links: [
      {
        label: "@Meaningness '19",
        href: 'https://x.com/Meaningness/status/1146526155920404480',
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
    name: 'James P. Carse (Finite and Infinite Games)',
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
    key: 'export:book:robert-anton-wilson',
    category: 'book',
    name: 'Robert Anton Wilson (Prometheus Rising)',
    earlyVsBase: '37× → 6.2×',
    tpotVsRat: '5.5×',
    desc: 'Reality-tunnel epistemology incubated early in Core TPOT before spreading outward to 9.8k♥ mainstream viral threads.',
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
  {
    key: 'export:book:bruce-tift',
    category: 'book',
    name: 'Bruce Tift (Already Free)',
    earlyVsBase: '5.6×',
    tpotVsRat: '3.5×',
    desc: 'Western therapy + Vajrayana synthesis championed in Core TPOT somatic/relational circles; broader Twitter mentions grew 2.4×–3.4×.',
    links: [],
  },

  // SUBSTACKS & BLOGS (8)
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
    key: 'export:substack:sasha-chapin',
    category: 'substack',
    name: 'Sasha Chapin',
    earlyVsBase: '62×',
    tpotVsRat: '3.3×',
    desc: 'Deeply read early in Core TPOT before crossing over to 5× baseline in Startups & VC (writing, creativity, and self-knowledge).',
    links: [{ label: 'Substack', href: 'https://sashachapin.substack.com/' }],
  },
  {
    key: 'export:substack:simon-sarris',
    category: 'substack',
    name: 'Simon Sarris (The Map Is Mostly Water)',
    earlyVsBase: '8.6×',
    tpotVsRat: '2.0×',
    desc: 'Craft, aesthetics, architecture, and building essays incubated with Core TPOT; grew 1.6× in broader Twitter.',
    links: [{ label: 'simonsarris.com', href: 'https://simonsarris.com/' }],
  },
  {
    key: 'export:substack:ribbonfarm',
    category: 'substack',
    name: 'Ribbonfarm (Venkatesh Rao)',
    earlyVsBase: '37×',
    tpotVsRat: '4.8×',
    desc: 'Foundational pre-2021 Core TPOT export into tech strategy (Gervais Principle, tempo, seeing like a state).',
    links: [{ label: 'ribbonfarm.com', href: 'https://www.ribbonfarm.com/' }],
  },
  {
    key: 'export:substack:meaningness',
    category: 'substack',
    name: 'Meaningness (David Chapman)',
    earlyVsBase: '32×',
    tpotVsRat: '1.2×',
    desc: 'Foundational post-rationalist bridge connecting Kegan developmental psychology, Vajrayana, and epistemology.',
    links: [{ label: 'meaningness.com', href: 'https://meaningness.com/' }],
  },

  // PRACTICES & TOOLS (8)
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
    key: 'export:protocol:microschools',
    category: 'protocol',
    name: 'Microschools (Alternative Education)',
    earlyVsBase: '2.8× → 16×',
    tpotVsRat: '4.2×',
    desc: "Early microschool & Montessori discourse around @mbateman spread heavily into Startups & VC, Patrick O'Shaughnessy, NYT & Axios.",
    links: [
      {
        label: "@patrick_oshag '25",
        href: 'https://x.com/patrick_oshag/status/1960311266762703054',
      },
    ],
  },
  {
    key: 'export:protocol:obsidian-pkm',
    category: 'protocol',
    name: 'Obsidian / Second Brain PKM',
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

  // CONCEPTS & FRAMES (16 — strictly 1 concept per row)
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
    desc: '3.7× broader growth, adopted ~22 mo ahead of broader Twitter & 8 mo ahead of Rat/Prog; mainstream dating & relational language.',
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
    key: 'export:concept:fascia',
    category: 'concept',
    name: 'fascia (somatic release)',
    earlyVsBase: '5.7×',
    tpotVsRat: '28×',
    desc: '4.6× broader growth (~17 mo ahead of broader Twitter); somatic tension-release vocabulary incubated in Core TPOT before crossing into mainstream wellness.',
    links: [
      {
        label: "@vividvoid '22",
        href: 'https://x.com/vividvoid/status/1477337197288189954',
      },
    ],
  },
  {
    key: 'export:concept:nervous-system',
    category: 'concept',
    name: 'nervous system (somatic regulation)',
    earlyVsBase: '8.1×',
    tpotVsRat: '4.6×',
    desc: '3.1× broader growth to 11,884 late tweets (126k–248k♥ viral waves); shifted everyday stress discourse from purely cognitive to somatic regulation.',
    links: [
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
    key: 'export:concept:interiority',
    category: 'concept',
    name: 'interiority',
    earlyVsBase: '7.7×',
    tpotVsRat: '3.3×',
    desc: 'Discovered blind: human phenomenology idiom exported into Rationalist & AI-mind discussions (used by @robertwiblin & AI-welfare writers).',
    links: [
      {
        label: "@visakanv '19",
        href: 'https://x.com/visakanv/status/1102824854300966913',
      },
    ],
  },
  {
    key: 'export:concept:selfhood',
    category: 'concept',
    name: 'selfhood',
    earlyVsBase: '11×',
    tpotVsRat: '2.6× → 0.8×',
    desc: "Exported from human meditation/phenomenology into AI mechanistic interpretability and persona debates (used by Anthropic's @Jack_W_Lindsey).",
    links: [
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
    key: 'export:concept:egregore',
    category: 'concept',
    name: 'egregore',
    earlyVsBase: '29×',
    tpotVsRat: '4.0×',
    desc: 'Collective-mind/institutional-entity frame popularized early in Core TPOT and later adopted in DeepMind policy & collective-intelligence discussions.',
    links: [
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
    key: 'export:concept:tulpa',
    category: 'concept',
    name: 'tulpa',
    earlyVsBase: '23×',
    tpotVsRat: '4.7×',
    desc: 'Led broader Twitter by nearly 3 years (2018 prophetic "tulpas transplanted onto silicon") before 2025 AI-companion and parasocial-LLM debates.',
    links: [
      {
        label: "@allgebrah '18",
        href: 'https://x.com/allgebrah/status/951244108898689025',
      },
    ],
  },
  {
    key: 'export:concept:discernment',
    category: 'concept',
    name: 'discernment',
    earlyVsBase: '4.4×',
    tpotVsRat: '2.2×',
    desc: '4.0× broader growth (7,852 tweets, 14 mo ahead of broader Twitter); crossed over into 103k♥ mainstream advice & taste discourse.',
    links: [
      {
        label: "@visakanv '19",
        href: 'https://x.com/visakanv/status/1152973320595230720',
      },
      {
        label: '103k♥ Viral',
        href: 'https://x.com/BobbyBorkIII/status/1919859689468162298',
      },
    ],
  },
  {
    key: 'export:concept:metacognition',
    category: 'concept',
    name: 'metacognition',
    earlyVsBase: '6.8×',
    tpotVsRat: '1.9×',
    desc: '3.3× Rationalist/Progress surge (~6 mo head start in Core TPOT) bridging meditative self-observation and cognitive-science framing.',
    links: [
      {
        label: "@m_ashcroft '20",
        href: 'https://x.com/m_ashcroft/status/1220309884144693249',
      },
    ],
  },
  {
    key: 'export:concept:poast',
    category: 'concept',
    name: 'poast',
    earlyVsBase: '18×',
    tpotVsRat: '6.7×',
    desc: 'Twitter-native posting craft idiom adopted ~2.3 yrs ahead of broader Twitter and 12 mo ahead of Rationalist/Progress Twitter.',
    links: [
      {
        label: "@eigenrobot '18",
        href: 'https://x.com/eigenrobot/status/991009582154579968',
      },
    ],
  },
  {
    key: 'export:concept:mutuals',
    category: 'concept',
    name: 'mutuals / moots',
    earlyVsBase: '6.4×',
    tpotVsRat: 'TPOT early',
    desc: 'Adopted ~3 yrs ahead of broader Twitter before scaling to 53k+ late tweets across mainstream social-media culture.',
    links: [
      {
        label: "@visakanv '19",
        href: 'https://x.com/visakanv/status/1099007436680122368',
      },
    ],
  },
  {
    key: 'export:concept:reply-guy',
    category: 'concept',
    name: 'reply guy (constructive social-graph craft)',
    earlyVsBase: '6.4×',
    tpotVsRat: 'TPOT early',
    desc: 'Reframed early in Core TPOT as earnest high-value conversation building before becoming ubiquitous across tech Twitter.',
    links: [
      {
        label: "@visakanv '19",
        href: 'https://x.com/visakanv/status/1099007436680122368',
      },
    ],
  },

  // MYTHS BUSTED / DROPPED (16 — strictly 1 item per row)
  {
    key: 'export:busted:agentic',
    category: 'busted',
    name: '"agentic" (AI buzzword — Dropped)',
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
    key: 'export:busted:founder-mode',
    category: 'busted',
    name: 'founder mode',
    earlyVsBase: '0.0×–1.1×',
    tpotVsRat: 'Negative ctrl',
    desc: 'Clean negative control: originated from Paul Graham / Brian Chesky (YC/Startups), not Core TPOT.',
    links: [],
  },
  {
    key: 'export:busted:vibecoding',
    category: 'busted',
    name: 'vibecoding',
    earlyVsBase: '0.0×–1.1×',
    tpotVsRat: 'Negative ctrl',
    desc: 'Clean negative control: coined by Andrej Karpathy in AI Builders Twitter, not Core TPOT.',
    links: [],
  },
  {
    key: 'export:busted:slop',
    category: 'busted',
    name: 'slop (AI slop)',
    earlyVsBase: '0.0×–1.1×',
    tpotVsRat: 'Negative ctrl',
    desc: 'Clean negative control: popularized in broader web/developer Twitter (Simon Willison), not Core TPOT.',
    links: [],
  },
  {
    key: 'export:busted:zone2-vo2max',
    category: 'busted',
    name: 'zone 2 / VO2 max',
    earlyVsBase: '0.3×–0.5×',
    tpotVsRat: 'External',
    desc: 'Mainstream longevity & endurance-fitness Twitter (Peter Attia / Iñigo San Millán), not Core TPOT.',
    links: [],
  },
  {
    key: 'export:busted:seed-oils',
    category: 'busted',
    name: 'seed oils',
    earlyVsBase: '0.3×–0.5×',
    tpotVsRat: 'External',
    desc: 'Mainstream nutrition/biohacking & health Twitter, not Core TPOT.',
    links: [],
  },
  {
    key: 'export:busted:huberman',
    category: 'busted',
    name: 'Huberman Lab protocols',
    earlyVsBase: '0.3×–0.5×',
    tpotVsRat: 'External',
    desc: 'Mainstream podcast/biohacking ecosystem, not Core TPOT.',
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
    key: 'export:busted:cursor',
    category: 'busted',
    name: 'Cursor',
    earlyVsBase: '0.0×–0.9×',
    tpotVsRat: 'AI Builders',
    desc: 'Disconfirmed as a Core TPOT export; native to AI Builders & Startups Twitter.',
    links: [],
  },
  {
    key: 'export:busted:claude-code',
    category: 'busted',
    name: 'Claude Code',
    earlyVsBase: '0.0×–0.9×',
    tpotVsRat: 'AI Builders',
    desc: 'Disconfirmed as a Core TPOT export; native to AI Builders & Anthropic developer ecosystem.',
    links: [],
  },
  {
    key: 'export:busted:partiful',
    category: 'busted',
    name: 'Partiful',
    earlyVsBase: '0.0× early',
    tpotVsRat: 'External',
    desc: 'Had zero early Core TPOT mentions before going mainstream; TPOT adopted late.',
    links: [],
  },
  {
    key: 'export:busted:arena',
    category: 'busted',
    name: 'Are.na',
    earlyVsBase: '0.0×–0.9×',
    tpotVsRat: 'Design-Tech',
    desc: 'Disconfirmed as a Core TPOT export; native to Design-Tech & internet-art communities.',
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
