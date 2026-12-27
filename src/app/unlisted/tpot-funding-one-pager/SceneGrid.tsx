'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { createBrowserClient } from '@/utils/supabase'
import { userProfileHref } from '@/lib/navigation'

interface SceneAccount {
  id: string
  handle: string
}

/**
 * Avatar grid of Community Archive members at the centre of the scene.
 * Avatars come from the public profile table in one query; an account with
 * no public profile (for example after an opt-out) is dropped from the grid.
 */
export default function SceneGrid({ accounts }: { accounts: SceneAccount[] }) {
  // null = not loaded yet: show everyone with initials until we know more.
  const [avatars, setAvatars] = useState<Map<string, string | null> | null>(
    null,
  )

  useEffect(() => {
    let cancelled = false
    const supabase = createBrowserClient()
    supabase
      .schema('public')
      .from('all_profile')
      .select('account_id, avatar_media_url')
      .in(
        'account_id',
        accounts.map((a) => a.id),
      )
      .then(({ data, error }) => {
        if (cancelled || error || !data) return
        const map = new Map<string, string | null>()
        for (const row of data) {
          if (!row.account_id) continue
          if (!map.get(row.account_id)) {
            map.set(row.account_id, row.avatar_media_url ?? null)
          }
        }
        // An empty result means a database without these profiles (local
        // or staging), not 100 opt-outs: keep the initials grid there.
        if (map.size > 0) setAvatars(map)
      })
    return () => {
      cancelled = true
    }
  }, [accounts])

  const shown = avatars ? accounts.filter((a) => avatars.has(a.id)) : accounts

  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-2">
      {shown.map((a) => {
        const url = avatars?.get(a.id)
        return (
          <li key={a.id}>
            <Link
              href={userProfileHref(a.handle, a.id)}
              title={`@${a.handle}`}
              aria-label={`@${a.handle}`}
              className="relative flex aspect-square items-center justify-center overflow-hidden rounded-full bg-zinc-200 text-[11px] font-medium uppercase text-zinc-600 ring-1 ring-zinc-200 transition hover:ring-2 hover:ring-brand dark:bg-[#26262a] dark:text-[#a7a7b4] dark:ring-[#2a2a30]"
            >
              {a.handle.replace(/^_+/, '').slice(0, 2)}
              {url ? (
                // Plain img: avatars are remote Twitter CDN files of unknown
                // size, and a broken one should fall back to the initials.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={url}
                  alt=""
                  loading="lazy"
                  className="absolute inset-0 h-full w-full object-cover"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none'
                  }}
                />
              ) : null}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
