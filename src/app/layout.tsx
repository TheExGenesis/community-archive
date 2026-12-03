import { CommunityOptInProvider } from '@/components/CommunityOptIn'
import {
  PreviewSessionProvider,
  PreviewAccount,
} from '@/components/PreviewSession'
import { Petrona, Manrope } from 'next/font/google'
import ThemeProvider from '@/providers/ThemeProvider'
import NextTopLoader from 'nextjs-toploader'
import './globals.css'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import ReactQueryProvider from '@/providers/ReactQueryProvider'
import PostHogProvider from '@/providers/PostHogProvider'
import Image from 'next/image'
import ThemeToggle from '@/components/ThemeToggle'
import DynamicSignIn from '@/components/DynamicSignIn'
import HeaderSearch from '@/components/HeaderSearch'
import { ArchiveSearchProvider } from '@/components/ArchiveSearchProvider'
import MobileMenu from '@/components/MobileMenu'
import Footer from '@/components/Footer'
import HashScrollHandler from '@/components/HashScrollHandler'
import PostHogPageView from '@/components/PostHogPageView'
import PagePerformance from '@/components/PagePerformance'
import VercelAnalytics from '@/components/VercelAnalytics'
import PostHogLink from '@/components/PostHogLink'
import {
  AdminNavigationLink,
  NavigationAudienceProvider,
} from '@/components/NavigationAudience'
import HeaderNavigation from '@/components/HeaderNavigation'
import { NotificationsBell } from '@/components/searchAlerts/NotificationsBell'
import MobileNavigation from '@/components/MobileNavigation'
import CiteDialog from '@/components/CiteDialog'
import { getMobileNav, getPrimaryNav, getUtilityNav } from '@/lib/navigation'

// Headings use Petrona (serif); body uses Manrope (sans).
const petrona = Petrona({
  subsets: ['latin'],
  variable: '--font-petrona',
  display: 'swap',
})
const manrope = Manrope({
  subsets: ['latin'],
  variable: '--font-manrope',
  display: 'swap',
})

const defaultUrl =
  process.env.VERCEL_ENV === 'production'
    ? 'https://www.community-archive.org'
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : 'http://localhost:3000'

export const metadata = {
  metadataBase: new URL(defaultUrl),
  title: 'Community Archive',
  description:
    'An open, searchable archive of tweets that members of the community have chosen to make public. Browse profiles, search conversations, and build on the data.',
  openGraph: { siteName: 'Community Archive' },
  // Machine-readable pointer to the agent guide on every page: the docs,
  // API v1 routes and where a person creates the key an agent needs.
  alternates: {
    types: {
      'text/plain': [{ url: '/llms.txt', title: 'Agent and API guide' }],
    },
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html
      lang="en"
      className={`${manrope.className} ${petrona.variable} antialiased`}
      suppressHydrationWarning={true}
    >
      <body className="bg-background text-foreground transition-colors duration-300">
        <NextTopLoader showSpinner={false} height={3} color="#2acf80" />
        <VercelAnalytics />
        <PostHogProvider>
          <PostHogPageView />
          <PagePerformance />
          <ThemeProvider
            attribute="class"
            defaultTheme="dark"
            enableSystem
            disableTransitionOnChange
          >
            <ReactQueryProvider>
              <ArchiveSearchProvider>
                <PreviewSessionProvider
                  enabled={
                    process.env.VERCEL_ENV === 'preview' ||
                    (!process.env.VERCEL_ENV &&
                      process.env.NODE_ENV === 'development')
                  }
                >
                  <CommunityOptInProvider>
                    <HashScrollHandler />
                    <NavigationAudienceProvider>
                      <header className="sticky top-0 z-50 w-full border-b border-border bg-background/90 backdrop-blur-md">
                        <div className="flex h-14 items-center justify-between px-4 sm:px-6 xl:px-8">
                          <div className="flex min-w-0 items-center gap-3 lg:gap-2 xl:gap-3">
                            <MobileNavigation entries={getMobileNav()} />
                            <PostHogLink
                              href="/"
                              eventName="navigation_item_clicked"
                              eventProperties={{
                                destination: 'home',
                                surface: 'brand',
                                already_active: false,
                              }}
                              className="flex flex-shrink-0 items-center space-x-2"
                            >
                              <Image
                                src="/images/logo.png"
                                alt="Community Archive logo"
                                width={28}
                                height={28}
                                className="h-7 w-7 flex-shrink-0"
                                priority
                              />
                              <span
                                className="hidden whitespace-nowrap text-lg font-bold text-foreground sm:inline"
                                style={{
                                  fontFamily:
                                    'var(--font-petrona), Georgia, "Times New Roman", serif',
                                }}
                              >
                                Community Archive
                              </span>
                            </PostHogLink>
                            <HeaderNavigation
                              entries={getPrimaryNav()}
                              label="Main"
                            />
                          </div>
                          <div className="flex flex-shrink-0 items-center space-x-2 2xl:space-x-3">
                            <HeaderNavigation
                              entries={getUtilityNav()}
                              label="Utility"
                            />
                            <CiteDialog />
                            <HeaderSearch />
                            <div className="text-sm">
                              <PreviewAccount>
                                <DynamicSignIn />
                              </PreviewAccount>
                            </div>
                            <ThemeToggle side="bottom" />
                            <NotificationsBell />
                            <AdminNavigationLink />
                            <MobileMenu />
                          </div>
                        </div>
                      </header>
                      {/* Pages read the audience too: the homepage and /search
                          boxes show Ask AI from it. */}
                      <div className="flex min-h-[calc(100vh-3.5rem)] flex-col">
                        {children}
                        <Footer />
                      </div>
                    </NavigationAudienceProvider>
                    <div className="hidden min-[980px]:block">
                      <ReactQueryDevtools initialIsOpen={false} />
                    </div>
                  </CommunityOptInProvider>
                </PreviewSessionProvider>
              </ArchiveSearchProvider>
            </ReactQueryProvider>
          </ThemeProvider>
        </PostHogProvider>
      </body>
    </html>
  )
}
