import Link from 'next/link'
import NavIcon from '@/components/NavIcon'
import type { NavMenuItem } from '@/lib/navigation'

/** The grid of tool cards on /more-tools. */
export function ToolList({ tools }: { tools: NavMenuItem[] }) {
  return (
    <ul className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
      {tools.map((tool) => (
        <li key={tool.href}>
          <Link
            href={tool.href}
            className="group/item flex h-full items-start gap-3.5 rounded-xl border border-border bg-card p-4 transition-colors hover:border-brand/40 hover:bg-brand/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60"
          >
            <NavIcon name={tool.icon} />
            <span className="min-w-0 pt-0.5">
              <span className="block text-[15px] font-semibold leading-tight">
                {tool.label}
              </span>
              <span className="mt-1 block text-[13px] leading-snug text-muted-foreground">
                {tool.description}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
