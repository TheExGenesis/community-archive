import type { AuthorProfile } from '@/lib/forecastTrackRecord/report'

/** The stored avatar (a data: URI), or the author's initial. */
export default function Avatar({
  author,
  profile,
  large = false,
}: {
  author: string
  profile?: AuthorProfile
  large?: boolean
}) {
  const size = large ? 'h-16 w-16 text-xl' : 'h-[22px] w-[22px] text-[11px]'
  const shared = `${size} flex-none rounded-full bg-zinc-200 dark:bg-[#33333a]`
  return profile?.av?.startsWith('data:image/') ? (
    // eslint-disable-next-line @next/next/no-img-element -- an embedded data: URI
    <img src={profile.av} alt="" className={`${shared} object-cover`} />
  ) : (
    <span
      aria-hidden="true"
      className={`${shared} inline-flex items-center justify-center`}
    >
      {(author[0] ?? '?').toUpperCase()}
    </span>
  )
}
