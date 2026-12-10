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
    promptContext: 'Prompted by @sh__len on posting consistency vs. wellsprings of insight',
    tags: ['TPOT', 'engagement', 'consistency', 'interactive'],
  },
]

export function getUnlistedPost(slug: string): UnlistedPost | undefined {
  return UNLISTED_POSTS.find((p) => p.slug === slug)
}
