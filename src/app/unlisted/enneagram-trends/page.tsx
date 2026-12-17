import type { Metadata } from 'next'
import { getUnlistedPost } from '@/lib/unlistedPosts'
import { EpistemicStatusBanner } from '@/components/unlisted/EpistemicStatusBanner'
import EnneagramTrendsReport from './EnneagramTrendsReport'

export const dynamic = 'force-static'

const POST = getUnlistedPost('enneagram-trends')!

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

export default function EnneagramTrendsUnlistedPage() {
  return (
    <main className="min-h-screen bg-[#F7F5F0] text-zinc-900 dark:bg-transparent dark:text-zinc-100">
      <div className="mx-auto w-full max-w-[1000px] px-4 py-7 sm:px-6">
        <EpistemicStatusBanner
          label={POST.epistemicLabel}
          note={POST.epistemicNote}
          createdAt={POST.createdAt}
          dataNote="Aggregates from local one-hop corpus · Tweets from opted-in Community Archive members"
        />
        <EnneagramTrendsReport />
      </div>
    </main>
  )
}
