import { notFound, redirect } from 'next/navigation'
import { checkIsAdmin } from '@/app/admin/data'

export const dynamic = 'force-dynamic'

/**
 * Visitors who trim `/unlisted/<slug>` to `/unlisted` cannot discover the
 * directory: non-admins get 404, while admins are redirected to `/admin/unlisted`.
 */
export default async function UnlistedIndexGuardPage() {
  if (await checkIsAdmin()) {
    redirect('/admin/unlisted')
  }
  notFound()
}
