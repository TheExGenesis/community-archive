'use client'

import { useNavigationAudience } from '@/components/NavigationAudience'
import { ToolList } from '@/components/more-tools/ToolList'
import { getAdminTools } from '@/lib/navigation'

/** Admin research tools. /more-tools stays a static public page; this section
 *  appears once the navigation audience check says the viewer is an admin. */
export function AdminTools() {
  const { isAdmin, localPreview } = useNavigationAudience()
  if (!isAdmin && localPreview !== 'admin') return null
  return (
    <section className="mt-10" aria-labelledby="admin-tools-heading">
      <h2
        id="admin-tools-heading"
        className="text-xl font-semibold tracking-tight"
      >
        Admin tools
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Research prototypes visible only to admins.
      </p>
      <ToolList tools={getAdminTools()} />
    </section>
  )
}
