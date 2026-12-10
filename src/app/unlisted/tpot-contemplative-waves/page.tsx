import type { Metadata } from 'next'
import {
  Bricolage_Grotesque,
  IBM_Plex_Mono,
  Instrument_Sans,
} from 'next/font/google'
import { getUnlistedPost } from '@/lib/unlistedPosts'
import { EpistemicStatusBanner } from '@/components/unlisted/EpistemicStatusBanner'
import ArticleScript from './ArticleScript'
import { ARTICLE_HTML } from './content'
import './article.css'

export const dynamic = 'force-static'

const POST = getUnlistedPost('tpot-contemplative-waves')!

const display = Bricolage_Grotesque({
  subsets: ['latin'],
  weight: ['500', '700'],
  variable: '--font-tpotcw-display',
  display: 'swap',
})
const body = Instrument_Sans({
  subsets: ['latin'],
  variable: '--font-tpotcw-body',
  display: 'swap',
})
const mono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-tpotcw-mono',
  display: 'swap',
})

const IMAGE = {
  url: '/images/unlisted/tpot-contemplative-waves-light.png',
  width: 1200,
  height: 630,
}

export const metadata: Metadata = {
  title: `${POST.title} · Community Archive`,
  description: POST.summary,
  robots: { index: false, follow: false },
  openGraph: {
    title: POST.title,
    description: POST.summary,
    type: 'article',
    siteName: 'Community Archive',
    images: [IMAGE],
  },
  twitter: {
    card: 'summary_large_image',
    title: POST.title,
    description: POST.summary,
    images: [IMAGE.url],
  },
}

export default function TpotContemplativeWavesUnlistedPage() {
  return (
    <div className="min-h-screen bg-[#f6f4ef] dark:bg-[#0f1216]">
      <div className="mx-auto w-full max-w-[1012px] px-4 pt-6 sm:px-4">
        <EpistemicStatusBanner
          label={POST.epistemicLabel}
          note={POST.epistemicNote}
          createdAt={POST.createdAt}
          dataNote="Based on Community Archive & local OneHop data"
        />
      </div>
      <main
        className={`tpotcw ${display.variable} ${body.variable} ${mono.variable}`}
        dangerouslySetInnerHTML={{ __html: ARTICLE_HTML }}
      />
      <ArticleScript />
    </div>
  )
}
