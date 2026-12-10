// Internal social-graph community mapping (kept in comments for reproducibility):
// Core TPOT = graph_group 85 (9,830 accounts)
// Rationalist & Progress = graph_group 221 (3,345 accounts)
// AI / Cyborgism Rim = graph_group 916 (1,862 accounts)
// AI Labs & Builders = graph_group IN (175, 698) (5,498 accounts)
// Startups & VC = graph_group IN (414, 483, 642) (7,461 accounts)
// Broader Twitter = all other mapped graph_groups (130,395 accounts)

export type SourceLink = {
  label: string
  href: string
}

export type LedgerCategory = 'core_new' | 'flagship' | 'rim' | 'excluded'

export interface LedgerEntry {
  category: LedgerCategory
  name: string
  who: string
  early: string
  out: string
  links: SourceLink[]
}

export type ExportCategory =
  | 'book'
  | 'substack'
  | 'protocol'
  | 'concept'
  | 'busted'

export interface ExportEntry {
  category: ExportCategory
  name: string
  earlyVsBase: string
  tpotVsRat: string
  desc: string
  links: SourceLink[]
}

export interface TransferBarItem {
  stream: Exclude<ExportCategory, 'busted'>
  label: string
  mult: number
  colorClass: string
  tag: string
  highlight?: boolean
}

export interface CommunityCohortRow {
  name: string
  accounts: string
  description: string
}

export const COMMUNITY_COHORTS: CommunityCohortRow[] = [
  {
    name: 'Core TPOT',
    accounts: '9,830',
    description:
      'The main post-rationalist, meditation, and indie-scene core: @visakanv, @eigenrobot, @nosilverv, @exgenesis, @eshear, @__drewface, @QiaochuYuan, @deepfates, @gptbrooke, @m_ashcroft, @phokarlsson.',
  },
  {
    name: 'Rationalist & Progress',
    accounts: '3,345',
    description:
      'Rationalist, EA, economics, and Progress Studies neighbors (people TPOT listens to): @NathanpmYoung, @ESYudkowsky, @slatestarcodex, @TheZvi, @patio11, @robinhanson (attended Vibecamp), @jasoncrawford, @krishnanrohit, @dwarkesh_sp.',
  },
  {
    name: 'AI / Cyborgism Rim',
    accounts: '1,862',
    description:
      'The softer rim around rationality and LLM phenomenology (budded directly off Core TPOT + Rationalist): @repligate (Janus), @AndyAyrey, @SkyeSharkie. Kept peripheral, not center.',
  },
  {
    name: 'AI Labs & Builders',
    accounts: '5,498',
    description:
      'Frontier AI labs, ML researchers, and AI engineers (@sama, @ylecun, @OpenAI, @karpathy, @fchollet, @swyx).',
  },
  {
    name: 'Startups & VC',
    accounts: '7,461',
    description:
      'Silicon Valley startups, YC, VC, and design-tech (@pmarca, @garrytan, @patrickc, @andy_matuschak, @danshipper).',
  },
  {
    name: 'Broader Twitter',
    accounts: '130,395',
    description:
      'The rest of the 1-hop social graph (165.7M original tweets). Used as our baseline to compare how much more often Core TPOT discussed an idea early on.',
  },
]

export const LEDGER_ENTRIES: LedgerEntry[] = [
  // NET-NEW CORE TPOT (22)
  {
    category: 'core_new',
    name: 'Softmax',
    who: '@eshear',
    early: '57%',
    out: 'a16z-backed + $90k SFF-2026 "organic alignment" multi-agent AI lab (collaborating with Michael Levin). Pre-2023 replies prove Core TPOT roots predated his OpenAI interim CEO stint. (Est. TPOT credit: ~60%)',
    links: [
      {
        label: 'Launch',
        href: 'https://x.com/eshear/status/1905715502695256301',
      },
      { label: 'Site', href: 'https://softmax.com/' },
      {
        label: 'SFF',
        href: 'https://survivalandflourishing.fund/recommendations',
      },
    ],
  },
  {
    category: 'core_new',
    name: 'PsychCrisis',
    who: '@utotranslucence',
    early: '81%',
    out: 'Emergent Ventures grant (Mar 2022) reforming psychiatric crisis response; briefing police/ambulance dispatch, a hospital ER & two psych programs on non-coercive de-escalation. (Est. credit: ~75%)',
    links: [
      {
        label: 'EV Tweet',
        href: 'https://x.com/utotranslucence/status/1502379682620051459',
      },
      {
        label: 'Traction',
        href: 'https://x.com/utotranslucence/status/1796018927417385118',
      },
      { label: 'Site', href: 'https://psychcrisis.org/' },
    ],
  },
  {
    category: 'core_new',
    name: 'Chroma (trychroma)',
    who: '@atroyn',
    early: '38%',
    out: 'Open-source AI embedding database: 29,854 GitHub stars, $18M seed ($75M valuation), millions of downloads. Bridge between Core TPOT and AI builders. (Est. credit: ~25%)',
    links: [
      {
        label: 'Launch',
        href: 'https://x.com/atroyn/status/1625568377766035456',
      },
      { label: 'GitHub', href: 'https://github.com/chroma-core/chroma' },
    ],
  },
  {
    category: 'core_new',
    name: 'The Commons SF & Neighborhood SF',
    who: '@patriciamou_ / @adimelamed_0 / @jasoncbenn',
    early: '34–74%',
    out: '$60k GoFundMe → 4+ years self-sustaining Hayes Valley third space (800+ member events) + 100+ residents moved into 30+ walkable homes. Blueprint for Fractal & 15+ campuses. (Est. credit: ~75%)',
    links: [
      {
        label: 'Launch',
        href: 'https://x.com/patriciamou_/status/1532173991770591232',
      },
      {
        label: '800 Events',
        href: 'https://x.com/patriciamou_/status/1815222600479731994',
      },
      {
        label: 'Neighborhood',
        href: 'https://x.com/jasoncbenn/status/1596156770459607040',
      },
    ],
  },
  {
    category: 'core_new',
    name: 'Nervous System Mastery',
    who: '@jonnym1ller',
    early: '58%',
    out: 'Self-funded somatic & nervous-system course: 1,500+ alumni, crossed $1,000,000+ revenue (Apr 2025) on $0 philanthropy. (Est. credit: ~70%)',
    links: [
      {
        label: '$1M Tweet',
        href: 'https://x.com/jonnym1ller/status/1908562157597573451',
      },
      { label: 'Site', href: 'https://www.nsmastery.com/' },
    ],
  },
  {
    category: 'core_new',
    name: 'Interintellect',
    who: '@TheAnnaGat',
    early: '43%',
    out: 'Emergent Ventures + >$1M raised (Bloomberg Beta, Draper, Balaji, Emmett Shear, Nat Friedman) for global intellectual salons & Public Minds Fellowship. (Est. credit: ~50%)',
    links: [
      {
        label: 'EV Tweet',
        href: 'https://x.com/TheAnnaGat/status/1213063724770177025',
      },
      {
        label: '$1M+ Tweet',
        href: 'https://x.com/TheAnnaGat/status/1848500228657451384',
      },
      { label: 'Site', href: 'https://interintellect.com/' },
    ],
  },
  {
    category: 'core_new',
    name: 'The Pathless Path',
    who: '@p_millerd',
    early: '47%',
    out: "Indie self-published book: 93,000+ copies sold globally, >$300k royalties (declined Penguin's $70k advance). Built via indie Twitter community loops. (Est. credit: ~50%)",
    links: [
      {
        label: '40k Tweet',
        href: 'https://x.com/p_millerd/status/1722361883213066418',
      },
      {
        label: '$300k Tweet',
        href: 'https://x.com/p_millerd/status/1950796718846652423',
      },
      { label: 'Site', href: 'https://pathlesspath.com' },
    ],
  },
  {
    category: 'core_new',
    name: 'TwoCents',
    who: '@Nexuist',
    early: '66%',
    out: 'Viral Plaid-verified net-worth social finance app; $3M seed from Dragonfly & Starting Line. Core TPOT founder & launch loop. (Est. credit: ~65%)',
    links: [
      {
        label: 'Seed Tweet',
        href: 'https://x.com/twocents/status/1997712709899714874',
      },
      {
        label: 'Traction',
        href: 'https://x.com/Nexuist/status/1867452074554012138',
      },
      { label: 'Site', href: 'https://www.twocents.com/' },
    ],
  },
  {
    category: 'core_new',
    name: 'Meaning Alignment Institute',
    who: '@edelwax / @klingefjord',
    early: '53%',
    out: '$100k OpenAI Democratic Inputs Grant + $36k+ Manifund; built the first Moral Graph & Democratic Fine-Tuning paper. (Est. credit: ~55%)',
    links: [
      {
        label: 'Paper Tweet',
        href: 'https://x.com/edelwax/status/1773621129200234573',
      },
      {
        label: 'Paper',
        href: 'https://www.meaningalignment.org/values-and-alignment-paper',
      },
      { label: 'Manifund', href: 'https://manifund.org/projects/pax-machina' },
    ],
  },
  {
    category: 'core_new',
    name: 'Open EEG Replication (ACX)',
    who: '@42irrationalist',
    early: '85%',
    out: '$32,500 ACX/Manifund grant; independently replicated & refuted a 2023 Cambridge EEG brain-entrainment study; full audit published on ACX (Jun 2026). (Est. credit: ~80%)',
    links: [
      {
        label: 'Tweet',
        href: 'https://x.com/42irrationalist/status/2067062880810180913',
      },
      {
        label: 'ACX Audit',
        href: 'https://www.astralcodexten.com/p/never-cross-a-river-four-feet-deep',
      },
    ],
  },
  {
    category: 'core_new',
    name: 'Slime Mold Time Mold (SMTM)',
    who: '@mold_time',
    early: '44%',
    out: 'Citizen-science lab: 200+ participant open Potato Diet Trial (10.6 lb avg loss) & A Chemical Hunger (millions of reads, academic citations). (Est. credit: ~65%)',
    links: [
      {
        label: 'Results',
        href: 'https://x.com/mold_time/status/1546966917210165249',
      },
      { label: 'Site', href: 'https://slimemoldtimemold.com/' },
    ],
  },
  {
    category: 'core_new',
    name: 'Knowingless / 1M+ Survey Dataset',
    who: '@Aella_Girl',
    early: '53%',
    out: "1,000,000+ respondents — world's largest crowdsourced human sexuality dataset, anonymized & released openly via Zenodo. (Est. credit: ~75%)",
    links: [
      {
        label: 'Dataset',
        href: 'https://x.com/Aella_Girl/status/2025735781646832117',
      },
      { label: 'Site', href: 'https://knowingless.com/' },
    ],
  },
  {
    category: 'core_new',
    name: 'Applied Presence (Alexander Tech.)',
    who: '@m_ashcroft',
    early: '84%',
    out: 'First online Alexander Technique course; $110k+ in first 15 months (~500 yr-1 students); sparked the TPOT somatics wave. (Est. credit: ~90%)',
    links: [
      {
        label: 'Viral Thread',
        href: 'https://x.com/m_ashcroft/status/1224814117791436801',
      },
      {
        label: '$110k Tweet',
        href: 'https://x.com/m_ashcroft/status/1475526515983110144',
      },
    ],
  },
  {
    category: 'core_new',
    name: 'Unraveling the Dream (Waking Up Film)',
    who: '@JakeOrthwein',
    early: '78%',
    out: '61-min documentary executive-produced by Sam Harris (feat. Anil Seth & Robin Carhart-Harris); premiered at Psychedelic Science 2025. (Est. credit: ~65%)',
    links: [
      {
        label: 'Premiere',
        href: 'https://x.com/JakeOrthwein/status/1934295076097970185',
      },
      {
        label: 'Wikipedia',
        href: 'https://en.wikipedia.org/wiki/Unraveling_the_Dream',
      },
    ],
  },
  {
    category: 'core_new',
    name: 'Mentat / Wolverine / Rawdog',
    who: '@biobootloader',
    early: '47%',
    out: '5,049-star Wolverine, 1,800-star Rawdog, pioneering GPT-4 CLI coding agent Mentat (18 mo before Claude Code); founder joined Google Labs. (Est. credit: ~30%)',
    links: [
      {
        label: 'Launch',
        href: 'https://x.com/biobootloader/status/1683906735248125955',
      },
      { label: 'GitHub', href: 'https://github.com/biobootloader/wolverine' },
    ],
  },
  {
    category: 'core_new',
    name: 'Project Apicula & TAWC (Open Source)',
    who: '@pepijndevos & @xsphi',
    early: '62–86%',
    out: 'YosysHQ/apicula (730-star open-source Gowin FPGA toolchain) & wmww/tawc (316-star native Wayland Linux GUI on stock Android). (Est. credit: 25–45%)',
    links: [
      { label: 'Apicula', href: 'https://github.com/YosysHQ/apicula' },
      {
        label: 'TAWC Tweet',
        href: 'https://x.com/xsphi/status/2087181380937752856',
      },
      { label: 'TAWC GitHub', href: 'https://github.com/wmww/tawc' },
    ],
  },
  {
    category: 'core_new',
    name: 'Intend (formerly Complice)',
    who: '@Malcolm_Ocean',
    early: '78%',
    out: '10+ yr profitable bootstrapped goal-tracking SaaS + Non-Naive Trust Dance norms; inspired Roam features. (Est. credit: ~40%)',
    links: [
      {
        label: 'Tweet',
        href: 'https://x.com/Malcolm_Ocean/status/1255939821857579009',
      },
      { label: 'Site', href: 'https://intend.do/' },
    ],
  },
  {
    category: 'core_new',
    name: 'Conceptual Boundaries Workshop',
    who: '@chrislakin',
    early: '69%',
    out: '$40,000 ACX Grants 2024 / Manifund seed fund for boundaries-based empirical AI safety workshops (with Evan Miyazono). (Est. credit: ~70%)',
    links: [
      {
        label: 'Manifund',
        href: 'https://manifund.org/projects/seed-fund-for-bo',
      },
      {
        label: 'ACX 2024',
        href: 'https://www.astralcodexten.com/p/acx-grants-results-2024',
      },
    ],
  },
  {
    category: 'core_new',
    name: 'Scenes from Japan & New Modality',
    who: '@kendrictonn & @lydialaurenson',
    early: '47–81%',
    out: '$91,239 across 3 Kickstarters (640 backers) for watercolor travel trilogy; $35k+ Kickstarter for The New Modality print magazine. (Est. credit: ~70%)',
    links: [
      {
        label: 'Japan Vol III',
        href: 'https://x.com/kendrictonn/status/2070116382327345663',
      },
      {
        label: 'New Modality',
        href: 'https://x.com/lydialaurenson/status/2050607115660841470',
      },
    ],
  },
  {
    category: 'core_new',
    name: 'Act I (501c3) & Nameless Mountain',
    who: '@amplifiedamp & @vividvoid',
    early: '53–88%',
    out: 'Act I: multi-human/multi-AI research 501(c)(3) (resisted $500M memecoin hijack). Nameless Mountain: $35k crowdfunded Boulder meditation center. (Est. credit: ~85%)',
    links: [
      {
        label: 'Act I',
        href: 'https://x.com/amplifiedamp/status/1870103280292135133',
      },
      {
        label: 'Nameless Mtn',
        href: 'https://x.com/vividvoid/status/2051326069400314041',
      },
    ],
  },
  {
    category: 'core_new',
    name: 'Caulicamp, Treeweek & 20-Camp Network',
    who: '@cauliflwr_human & @simon_ohler',
    early: '93–96%',
    out: '3 annual Sydney camps (break-even), 3 Berlin Treeweeks, 20 documented TPOT-spawned global camps + cool4school SF. (Est. credit: ~95%)',
    links: [
      {
        label: '20-Camp List',
        href: 'https://x.com/cauliflwr_human/status/1948485887756542342',
      },
      {
        label: 'Treeweek',
        href: 'https://x.com/simon_ohler/status/1761183848077852938',
      },
    ],
  },
  {
    category: 'core_new',
    name: 'Gallformers, Seeds of Science & CEP',
    who: '@adam_kranz, @science_seeds, @tracewoodgrains',
    early: '32–63%',
    out: 'Gallformers (new plant-gall species in Zootaxa), Seeds of Science ($6k ACX, 30 DOI articles), Center for Educational Progress + Reed Hastings Bloom 2-Sigma study. (Est. credit: 20–50%)',
    links: [
      {
        label: 'Seeds of Sci',
        href: 'https://x.com/science_seeds/status/1478057446660792321',
      },
      { label: 'Site', href: 'https://www.theseedsofscience.org/' },
    ],
  },

  // KNOWN FLAGSHIPS (6)
  {
    category: 'flagship',
    name: 'Jhourney & Jhana Revival',
    who: '@nickcammarata / @jhanatech',
    early: 'Core TPOT',
    out: '1,450+ participants, 60% reach jhana in 1 wk, 73% call it life-changing; 100+ engineers from OpenAI, Anthropic, Google, DeepMind; Atlantic/TIME/Vox. $0 philanthropy. (Est. credit: 70–85%)',
    links: [
      { label: 'jhourney.io', href: 'https://jhourney.io/' },
      {
        label: 'Atlantic',
        href: 'https://www.theatlantic.com/technology/archive/2024/03/jhana-bliss-helmet-startup/677614/',
      },
    ],
  },
  {
    category: 'flagship',
    name: 'Fractal NYC / Tech / FractalU',
    who: '@__drewface & @Prigoose',
    early: '75%',
    out: '~100 engineers trained ($135k–$200k offers, acquired AI startup), 60+ core residents, ~100 classes/mo at zero admin cost, 15 global neighborhood campuses launching. $0 philanthropy. (Est. credit: 75–90%)',
    links: [
      {
        label: '15 Campuses',
        href: 'https://x.com/TylerAlterman/status/1935510431709430051',
      },
      {
        label: 'Acquired Startup',
        href: 'https://x.com/__drewface/status/1983942128829968580',
      },
    ],
  },
  {
    category: 'flagship',
    name: 'Community Archive / Epistemic Garden',
    who: '@exgenesis',
    early: '85%',
    out: '40M+ opt-in tweets (2.8k members) + 40B private research corpus, 23 community apps, Oct 2026 arXiv paper, MOSAIC. ~$250k–$500k+ philanthropy. (Est. credit: 85–95%)',
    links: [
      { label: 'epistemic.garden', href: 'https://epistemic.garden/' },
      {
        label: 'Hackathon',
        href: 'https://x.com/exgenesis/status/1893045923913073140',
      },
    ],
  },
  {
    category: 'flagship',
    name: 'Vibecamp, JessCamp & Casa Tilo',
    who: '@gptbrooke, @frideswyth, @RichDecibels',
    early: 'Core TPOT',
    out: 'Vibecamp (~2,200–2,500 seats, 5+ marriages, $313.5k raised); JessCamp (3 marriages, $0 funding → shut down Apr 2026); Casa Tilo (3× $5k gifts yet €60k in red). (Est. credit: 75–100%)',
    links: [
      {
        label: '5+ Marriages',
        href: 'https://x.com/gptbrooke/status/2053128188675715265',
      },
      {
        label: 'Last JessCamp',
        href: 'https://x.com/frideswyth/status/2042651756979470369',
      },
    ],
  },
  {
    category: 'flagship',
    name: 'Visakan Veerasamy & Cuties',
    who: '@visakanv & @christineist',
    early: 'Core TPOT',
    out: 'Visa: 249k followers, $100k+ ebooks, 1,414 accounts crediting life-change in our corpus. Cuties: 11% meet IRL, 1 marriage + 1 engagement + 1 baby on $850 Manifund. (Est. credit: 85–95%)',
    links: [
      {
        label: 'Cuties Tweet',
        href: 'https://x.com/christineist/status/2028843848974160053',
      },
      {
        label: 'Roam Credit',
        href: 'https://x.com/Conaw/status/1316197982966956032',
      },
    ],
  },
  {
    category: 'flagship',
    name: 'Maximum New York & Roam Research',
    who: '@danielgolliher & @Conaw',
    early: 'Hybrid',
    out: 'Max NY: 13+ cohorts, 3k+ subscribers, early NYC gov placements (credited Visa on post #100). Roam: $9M seed at $200M valuation (#RoamCult viral crucible). (Est. credit: 35–50%)',
    links: [
      {
        label: 'Max NY→Visa',
        href: 'https://x.com/danielgolliher/status/1765809013072023970',
      },
      {
        label: 'Roam→Visa',
        href: 'https://x.com/Conaw/status/1316197982966956032',
      },
    ],
  },

  // SOFTER RIM / PERIPHERAL (6)
  {
    category: 'rim',
    name: 'Anima Labs (501c3 AI Minds)',
    who: '@repligate & @tessera_antra (AI Rim)',
    early: '39% (TPOT+Rim)',
    out: '$2,142,857 in Lightcone Commons Round 1 (Nov 2026) — incl. $300k evaluated by Nathan Young! Softer rim spinout (AI/Cyborgism rim budded directly off Core TPOT + Rationalist). (Est. hybrid credit: 50–70%)',
    links: [
      { label: 'Site', href: 'https://animalabs.ai/' },
      {
        label: 'WIRED',
        href: 'https://www.wired.com/story/claude-3-sonnet-funeral-san-francisco/',
      },
    ],
  },
  {
    category: 'rim',
    name: 'ClusterFree & QRI',
    who: '@algekalipso & @johnsonmxe',
    early: '56%',
    out: '$260 per lifetime suffering-unit averted ($1.75/attack-hour); 22k visitors (8 languages), 1,510 helped, 447 undiagnosed; June 2026 Neurology paper. Softer rim (shared with Stanford EA & Clusterbusters). (Est. credit: 35–50%)',
    links: [
      { label: 'Impact Ledger', href: 'https://clusterfree.org/impact' },
      { label: 'QRI', href: 'https://qri.org/' },
    ],
  },
  {
    category: 'rim',
    name: 'New Science (501c3)',
    who: '@alexeyguzey',
    early: '28%',
    out: 'Emergent Ventures B4; backed by Vitalik Buterin & Jaan Tallinn; funded young basic-biology fellows outside academia; co-catalyzed Fast Grants ($50M+ COVID science). (Est. credit: ~20%)',
    links: [
      {
        label: 'Launch',
        href: 'https://x.com/alexeyguzey/status/1392890087944380420',
      },
      { label: 'Site', href: 'https://newscience.org/' },
    ],
  },
  {
    category: 'rim',
    name: 'Nintil → Retro Biosciences',
    who: '@ArtirKel',
    early: '21%→52%',
    out: "Emergent Ventures B4; built Nintil; became Head of Theory at Sam Altman's $180M+ Retro Biosciences, launching a 2026 small-molecule rejuvenation program. (Est. credit: ~25%)",
    links: [
      {
        label: 'Retro Tweet',
        href: 'https://x.com/ArtirKel/status/2090127070823432582',
      },
      {
        label: 'EV B4',
        href: 'https://marginalrevolution.com/marginalrevolution/2019/05/emergent-ventures-fourth-cohort-of-award-recipients.html',
      },
    ],
  },
  {
    category: 'rim',
    name: 'Advanced Meditation Neuroscience',
    who: '@RubenLaukkonen & @MatthewSacchet',
    early: '29%→50%+',
    out: 'Peer-reviewed Progress in Brain Research, Neuropsychologia & Harvard/MGH 7T fMRI cessation papers (shared with Pragmatic Dharma / EPRC $1.97M). (Est. credit: 20–30%)',
    links: [
      {
        label: 'Laukkonen',
        href: 'https://x.com/RubenLaukkonen/status/1651030653226586112',
      },
      { label: 'DOI', href: 'https://doi.org/10.1016/bs.pbr.2022.12.007' },
    ],
  },
  {
    category: 'rim',
    name: 'Extropic / e/acc & roon',
    who: '@beffjezos & @tszzl',
    early: '29% / 37%',
    out: 'Both listed in the 2022 TPOT directory; @BasedBeff was in Core TPOT on Day 1 of e/acc (Jun 1, 2022) before Extropic ($14.1M seed). Shared with physics/AI Twitter. (Est. credit: 20–30%)',
    links: [
      {
        label: 'Day 1 e/acc',
        href: 'https://x.com/BasedBeff/status/1531940057325703168',
      },
      { label: 'TPOT Dir', href: 'https://strangestloop.io/a-tpot-directory' },
    ],
  },

  // EXPLICITLY EXCLUDED (9)
  {
    category: 'excluded',
    name: 'Dwarkesh Patel (Excluded)',
    who: '@dwarkesh_sp (Rat/Prog)',
    early: '19% vs 33% Rat',
    out: 'Explicitly excluded to avoid overclaiming — while noting genuine 2020–22 interactions with Core TPOT (@mold_time, @ArtirKel, @astridwilde1, Visa) alongside Progress Studies & Econ.',
    links: [{ label: 'dwarkesh.com', href: 'https://www.dwarkesh.com/' }],
  },
  {
    category: 'excluded',
    name: 'Mentava (Excluded)',
    who: '@NielsHoven (Late bridge)',
    early: '11% → 31%',
    out: 'Late-joining adjacent: despite later becoming active around Core TPOT, 2019–22 replies were overwhelmingly YC/Startup Twitter (@patio11, @Austen, @garrytan, @paulg). Explicitly excluded.',
    links: [{ label: 'mentava.com', href: 'https://www.mentava.com/' }],
  },
  {
    category: 'excluded',
    name: 'Manifold / Manifund / Mox',
    who: '@akrolsmir, @jahooma, @saulmunn',
    early: '13%–21%',
    out: '36%–63% early Rationalist/Progress ties: pure Rationalist / EA ecosystem (SFF $1.24M, Manifund $787k Mox), NOT TPOT.',
    links: [{ label: 'Manifund', href: 'https://manifund.org/' }],
  },
  {
    category: 'excluded',
    name: 'Sentinel / Metaforecast & Timaeus',
    who: '@NunoSempere & @danielmurfet',
    early: '5% / 13%',
    out: 'Sentinel is 86% early Rationalist/Progress; Timaeus ($685k+ SFF) is academic math & Rationalist AI safety.',
    links: [],
  },
  {
    category: 'excluded',
    name: 'Praxis Society, Readwise & Bluesky',
    who: '@drydenwtbrown, @homsiT, @arcalinea',
    early: '8%–16%',
    out: 'Listed in the 2022 TPOT Directory, but early-tie audit proves they grew outside TPOT (crypto/vitalism, indie SaaS, decentralized web).',
    links: [],
  },
  {
    category: 'excluded',
    name: 'Positron AI ($230M) & Unison ($9.75M)',
    who: '@kmett & @runarorama',
    early: '50% / 27%',
    out: 'Founders hang out in Core TPOT, but TPOT did not cause their companies (~5% credit; functional-programming / hardware lineages). Kept out of wins ledger.',
    links: [],
  },
  {
    category: 'excluded',
    name: 'ACX, Gwern, Works in Progress, Palladium',
    who: 'Rationalist / Progress',
    early: '3×–25× Rat',
    out: 'Much more concentrated in Rationalist & Progress than Core TPOT. People TPOT listens to, NOT TPOT exports.',
    links: [],
  },
  {
    category: 'excluded',
    name: 'Cursor, Claude Code, Are.na, Partiful',
    who: 'AI Builders / Design-Tech',
    early: '0.0–0.8×',
    out: 'Disconfirmed as Core TPOT exports; Partiful had zero early Core TPOT mentions before going mainstream (TPOT adopted late).',
    links: [],
  },
  {
    category: 'excluded',
    name: 'Panoplia Labs (Name-Collision Catch)',
    who: 'Dr. Brian Wang ≠ @brianmwang',
    early: 'Audit catch',
    out: 'Automated grant matching flagged @brianmwang (executive coach in Core TPOT) — manual audit caught he is NOT MIT/ARIA biosecurity researcher Dr. Brian Wang.',
    links: [],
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
    category: 'substack',
    name: 'Sasha Chapin & Simon Sarris',
    earlyVsBase: '62× / 8.6×',
    tpotVsRat: '3.3× / 2.0×',
    desc: 'Chapin reached 5× baseline in Startups & VC; Sarris grew 1.6× in broader Twitter (craft, aesthetics & building).',
    links: [{ label: 'simonsarris.com', href: 'https://simonsarris.com/' }],
  },
  {
    category: 'substack',
    name: 'Ribbonfarm & Meaningness',
    earlyVsBase: '37× / 32×',
    tpotVsRat: '4.8× / 1.2×',
    desc: 'Foundational pre-2021 Core TPOT exports into tech strategy (Gervais Principle) and developmental psychology.',
    links: [{ label: 'meaningness.com', href: 'https://meaningness.com/' }],
  },

  // PROTOCOLS & TOOLS (8)
  {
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
    category: 'busted',
    name: 'subagents (Meaning Shift Caught)',
    earlyVsBase: '116× → 1.6×',
    tpotVsRat: 'Caught!',
    desc: 'Tweet audit caught a domain jump: 2020–23 Core TPOT meant IFS mental subagents; 2025–26 broader Twitter meant Claude Code coding-agent subagents.',
    links: [],
  },
  {
    category: 'busted',
    name: 'kairos (Homonym Trap Caught)',
    earlyVsBase: '3.7 yrs early',
    tpotVsRat: 'Removed!',
    desc: "Tweet audit caught a homonym collision: Greek 'kairos' time in Core TPOT vs. Google's Kairos Power nuclear reactor & Japan's Kairos rocket outside.",
    links: [],
  },
  {
    category: 'busted',
    name: 'Lumenators / Bright Light',
    earlyVsBase: '1.0×',
    tpotVsRat: '0.30× (Rat led!)',
    desc: 'Originated in Rationalist/EA (@benkuhn, @jimrandomh, 10 mo head start); Core TPOT only co-amplified.',
    links: [],
  },
  {
    category: 'busted',
    name: 'multi-agent / cooperative AI safety',
    earlyVsBase: '0.3×–0.5×',
    tpotVsRat: 'Academic',
    desc: 'Under-indexes in Core TPOT; formal multi-agent safety comes from academic ML, FHI, and Cooperative AI Foundation.',
    links: [],
  },
  {
    category: 'busted',
    name: 'founder mode / vibecoding / slop',
    earlyVsBase: '0.0×–1.1×',
    tpotVsRat: 'Negative ctrl',
    desc: 'Clean negative controls: none originated in Core TPOT.',
    links: [],
  },
  {
    category: 'busted',
    name: 'zone 2 / vo2 max / seed oils / Huberman',
    earlyVsBase: '0.3×–0.5×',
    tpotVsRat: 'External',
    desc: 'Mainstream biohacking & longevity Twitter, NOT Core TPOT.',
    links: [],
  },
  {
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
    name: 'Venue & Host Rent Relief (requires 2+ yrs unpaid track record)',
    pct: 35,
    dotClass: 'bg-teal-600 dark:bg-teal-400',
    barClass: 'bg-teal-600',
  },
  {
    name: 'No-Application Retroactive Awards (for already-shipped public goods)',
    pct: 25,
    dotClass: 'bg-sky-600 dark:bg-sky-400',
    barClass: 'bg-sky-600',
  },
  {
    name: 'Independent Host Micro-Grants (8 trusted hosts, no committee veto)',
    pct: 20,
    dotClass: 'bg-violet-600 dark:bg-violet-400',
    barClass: 'bg-violet-600',
  },
  {
    name: 'Grassroots Hangout Stipends (Stanford $10/head small-gathering rule)',
    pct: 10,
    dotClass: 'bg-amber-600 dark:bg-amber-400',
    barClass: 'bg-amber-600',
  },
  {
    name: '1:1 Community-Matched Pool (weighted by unique donors, not whales)',
    pct: 10,
    dotClass: 'bg-rose-600 dark:bg-rose-400',
    barClass: 'bg-rose-600',
  },
] as const

export const SURVEY_QUESTIONS = [
  {
    title: 'Life Satisfaction & Attribution',
    body: 'On a 0–10 life satisfaction scale, what was your average in the 6 months before engaging with TPOT or this hub, and what is it now? What % (0–100%) of that change (positive or negative) would not have happened without it?',
  },
  {
    title: 'Severe Relief & Harms Check',
    body: 'In the past 12 months, has TPOT or its practices (a) significantly eased a severe chronic condition (depression, chronic/cluster pain, severe isolation), OR (b) contributed to a significant adverse event (mania/psychosis, burnout, interpersonal/financial harm)? [Severity 1–5 + brief context].',
  },
  {
    title: 'AI Safety vs. Capabilities Flow',
    body: 'Do you work in (or move toward) AI safety/governance, frontier AI capabilities, biosecurity, or scientific R&D? Specify which, and estimate extra productive months over the next 3 years specifically due to burnout recovery, collaborators, or redirection here.',
  },
  {
    title: 'Concrete Public Outputs',
    body: 'List up to 3 external artifacts (papers, tools, companies, nonprofits, frameworks, medical/civic projects) created or materially improved via TPOT collaborations, and how much donor funding they received.',
  },
  {
    title: 'Host Bottleneck & Crowd-Out Test',
    body: "If donor funding were $0 tomorrow, would you still participate via tickets or dues? What is the single highest-leverage use of $50k–$250k that tickets and tuition cannot cover (or 'none — keep donor money out')?",
  },
] as const
