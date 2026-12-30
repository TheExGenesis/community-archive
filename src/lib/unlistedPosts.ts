export interface UnlistedPost {
  slug: string
  href: string
  title: string
  summary: string
  createdAt: string
  epistemicLabel: string
  epistemicNote: string
  modelLabel: string
  promptContext?: string
  tags: string[]
}

/**
 * Registry of unlisted, low-human-effort exploratory posts.
 *
 * Visibility contract:
 * - Each post at `/unlisted/<slug>` is open to anyone with the direct link,
 *   marked `noindex` in metadata and middleware, and excluded from public nav.
 * - This list is rendered ONLY behind `/admin/unlisted` (server-gated via
 *   `requireAdmin`), never on public navigation or `/research`.
 */
export const UNLISTED_POSTS: UnlistedPost[] = [
  {
    slug: 'enneagram-trends',
    href: '/unlisted/enneagram-trends',
    title: 'The Enneagram in TPOT: Volume, Eras & Key Voices',
    summary:
      'A short visual look at how the Enneagram faded outside TPOT after 2020 yet caught a second wind inside Community Archive—evolving across four distinct eras from typology bridge to ego-glitch map to LLM shorthand.',
    createdAt: '2026-12-17',
    epistemicLabel: 'AI-assisted exploratory note',
    epistemicNote:
      "This is a quick exploratory report made with AI assistance from Community Archive and local one-hop data (through August 2026). It's shared by direct link as a conversation starter—treat the era framing and aggregate trends as directional rather than definitive.",
    modelLabel: 'Antigravity',
    promptContext:
      'Prompted by friends (Doro & crew) asking how popular the Enneagram has been over time in CA and who popularized it',
    tags: ['TPOT', 'enneagram', 'trends', 'interactive'],
  },
  {
    slug: 'tpot-contemplative-waves',
    href: '/unlisted/tpot-contemplative-waves',
    title: 'The Contemplative Empires of TPOT (2019–2026)',
    summary:
      'Interactive mapping of 26 meditation, somatic, and psycho-tech modalities across 230M OneHop tweets — testing the Emptiness vs. Imaginal pendulum, plotting viral flashpoints, citing Community Archive voices and books live, and zooming into the 93-hex Meditation cluster.',
    createdAt: '2026-12-10',
    epistemicLabel: 'AI-assisted exploratory draft',
    epistemicNote:
      "This is an exploratory report generated with AI assistance from Community Archive and local OneHop data (ending 2026-08-24, naturally skewed toward TPOT Core and fuller archives for uploaded members). It's shared by direct link as a conversation starter—treat numbers and classifications as exploratory.",
    modelLabel: 'Antigravity',
    promptContext:
      'Prompted by @nopranablem & @nosilverv on Emptiness vs. Imaginal and rising/falling contemplative techniques in TPOT',
    tags: ['TPOT', 'meditation', 'contemplative', 'interactive'],
  },
  {
    slug: 'tpot-outputs',
    href: '/unlisted/tpot-outputs',
    title: 'What Has TPOT Produced?',
    summary:
      'Clean, shareable evidence dossier of 127 verified single-project outputs (+36 audited exclusions), 118 ranked books, Substacks, practices, and concepts (+16 disconfirmed items), and primary outward credit receipts — with plain-English hover definitions of every social-graph metric.',
    createdAt: '2026-12-14',
    epistemicLabel: 'Sourced working inventory',
    epistemicNote:
      'Built from the Community Archive 1-hop social graph (165.7M original tweets across 158k mapped accounts), public grant registries, and primary tweet receipts. Rough counterfactual TPOT credit percentages are transparent starting hypotheses meant to be refined through direct founder outreach.',
    modelLabel: 'Antigravity',
    promptContext:
      'Clean projects, exports, and primary-receipts cut prepared for @NathanpmYoung',
    tags: ['TPOT', 'projects', 'exports', 'evidence'],
  },
  {
    slug: 'tpot-funding-case',
    href: '/unlisted/tpot-funding-case',
    title: 'The Case for Funding TPOT Infrastructure',
    summary:
      'Temporary interactive review board covering 127 verified single-project outputs, 118 AI-safety/EA outreach & referral contacts, and 57 books/Substacks/practices/concepts — with live thumbs up/down voting and per-item comments (no login required), plus the GiveWell substitution bridge and Fermi simulator.',
    createdAt: '2026-12-12',
    epistemicLabel: 'AI-assisted working draft',
    epistemicNote:
      'This is an exploratory research report built with AI assistance from Community Archive social-graph data, public grant registries, and primary tweet receipts. Shared by direct link to ground discussion—treat credit estimates and Fermi models as working hypotheses, not audited impact evaluations.',
    modelLabel: 'Antigravity',
    promptContext:
      'Prompted by discussion with @NathanpmYoung on funding TPOT vs. GiveWell',
    tags: ['TPOT', 'philanthropy', 'GiveWell', 'hosts', 'interactive'],
  },
  {
    slug: 'posting-consistency',
    href: '/unlisted/posting-consistency',
    title:
      'Does Posting Consistently Actually Build Influence on TPOT—or Do You Just Need Good Tweets?',
    summary:
      'Exploratory breakdown of raw volume vs. steady weekly pacing vs. save-worthy/banger tweets across 195M tweets and 7,323 TPOT accounts—including a 27,763-break hiatus test, interactive pacing simulator, and real Community Archive example tweets.',
    createdAt: '2026-12-10',
    epistemicLabel: 'Unvetted AI-assisted draft',
    epistemicNote:
      "This is a quick report I asked Neon to make from Community Archive data without checking it very carefully. It's shared by direct link as a conversation starter—treat numbers and interpretations as exploratory, not peer-reviewed.",
    modelLabel: 'Neon',
    promptContext:
      'Prompted by @sh__len on posting consistency vs. wellsprings of insight',
    tags: ['TPOT', 'engagement', 'consistency', 'interactive'],
  },
]

export function getUnlistedPost(slug: string): UnlistedPost | undefined {
  return UNLISTED_POSTS.find((p) => p.slug === slug)
}
