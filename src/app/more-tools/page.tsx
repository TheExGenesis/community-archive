import Link from 'next/link'
import { AdminTools } from '@/components/more-tools/AdminTools'
import { ToolList } from '@/components/more-tools/ToolList'
import { getMoreTools } from '@/lib/navigation'

export const metadata = {
  title: 'More tools · Community Archive',
  description:
    'More ways to explore Community Archive: Bangers, Strands, the Conversation Map and the Social Graph.',
}

// Static: the list comes from the navigation definition. Admin tools render
// client-side, only for admins.
export default function MoreToolsPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-20 pt-8 sm:px-6">
      <h1 className="text-3xl font-semibold tracking-tight">More tools</h1>
      <p className="mt-2 max-w-2xl text-muted-foreground">
        Other ways to explore the archive, beyond the ones in the Tools menu.
        Projects built by the community are in the{' '}
        <Link href="/community" className="underline underline-offset-2">
          Community gallery
        </Link>
        .
      </p>
      <ToolList tools={getMoreTools()} />
      <AdminTools />
    </main>
  )
}
