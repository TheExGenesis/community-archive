import { notFound, redirect } from 'next/navigation'
import { checkIsAdmin } from '@/app/admin/data'
import { getLocalAdminPreview } from '@/lib/localAdminPreview'

export const dynamic = 'force-dynamic'

/**
 * Visitors who trim `/unlisted/<slug>` to `/unlisted` cannot discover the
 * directory: non-admins get 404, while admins are redirected to `/admin/unlisted`.
 */
export default async function UnlistedIndexGuardPage() {
  if ((await getLocalAdminPreview()) === 'admin' || (await checkIsAdmin())) {
    redirect('/admin/unlisted')
  }
  notFound()
}
