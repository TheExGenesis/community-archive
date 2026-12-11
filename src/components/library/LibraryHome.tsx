'use client'

import Image from 'next/image'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, ChevronDown, LayoutGrid, List, Search } from 'lucide-react'
import {
  CHARACTERISTIC_MIN_MEMBERS,
  countByKind,
  filtersFromParams,
  LIBRARY_DATA_URL,
  LIBRARY_KINDS,
  LIBRARY_SORTS,
  selectWorks,
  yearSpan,
  type LibraryData,
  type LibraryFilters,
  type LibrarySort,
  type LibraryWork,
} from '@/lib/library'
import { libraryCoverSrc } from '@/lib/libraryCover'
import { captureProductAction } from '@/lib/productAnalytics'
import NavIcon from '@/components/NavIcon'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  distributeMasonryColumns,
  libraryQueryString,
  masonryColumnCount,
  PORTRAIT_KINDS,
  SQUARE_KINDS,
  viewFromParams,
  type LibraryView,
} from './masonry'
import {
  CARD_SURFACE,
  Cover,
  KIND_LABEL,
  LibraryTweets,
  libraryWorkHref,
  MemberAvatars,
  useLibraryDetail,
} from './shared'

const PAGE = 60

export function LibraryHome() {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const filters = useMemo(() => filtersFromParams(params), [params])
  const view = useMemo(() => viewFromParams(params), [params])
  const [data, setData] = useState<LibraryData | null>(null)
  const [failed, setFailed] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [openId, setOpenId] = useState<string | null>(null)
  const [query, setQuery] = useState(filters.q)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const [gridWidth, setGridWidth] = useState<number>(1200)

  useEffect(() => {
    fetch(LIBRARY_DATA_URL)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${r.status}`))))
      .then(setData)
      .catch(() => setFailed(true))
  }, [])

  useEffect(() => {
    const el = gridRef.current
    if (!el) return
    const update = () => {
      const w = el.getBoundingClientRect().width
      if (w > 0) setGridWidth(w)
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [view])

  useEffect(() => {
    setLimit(PAGE)
    setOpenId(null)
  }, [filters.kind, filters.q, filters.sort])
  useEffect(() => setQuery(filters.q), [filters.q])

  const set = (patch: Partial<LibraryFilters>) =>
    router.push(
      `${pathname}${libraryQueryString({ ...filters, ...patch }, view)}`,
      { scroll: false },
    )

  const setView = (next: LibraryView) => {
    if (next === view) return
    captureProductAction('library', 'filter_changed')
    setOpenId(null)
    router.push(`${pathname}${libraryQueryString(filters, next)}`, {
      scroll: false,
    })
  }

  const counts = useMemo(() => countByKind(data?.works ?? []), [data])
  const works = useMemo(
    () => (data ? selectWorks(data.works, filters) : []),
    [data, filters],
  )
  const visibleWorks = useMemo(() => works.slice(0, limit), [works, limit])
  const colCount = masonryColumnCount(gridWidth)
  const gapPx = gridWidth < 640 ? 10 : 12
  const colWidth = Math.max(140, (gridWidth - gapPx * (colCount - 1)) / colCount)
  const columns = useMemo(
    () => distributeMasonryColumns(visibleWorks, colCount, colWidth, gapPx),
    [visibleWorks, colCount, colWidth, gapPx],
  )
  const activeWork = useMemo(
    () => (openId ? works.find((w) => w.id === openId) ?? null : null),
    [works, openId],
  )

  return (
    <div className="mx-auto w-full max-w-7xl px-3 pb-20 pt-6 sm:px-6">
      <header className="mb-4 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-semibold tracking-tight">CA Library</h1>
          <p className="mt-1 text-sm text-muted-foreground sm:text-base">
            What the archive keeps passing around: essays, books, films, videos
            and papers that at least {data?.minMembers ?? 3} members tweeted
            about.
          </p>
        </div>
        <Link
          href="/tube"
          onClick={() => captureProductAction('library', 'related_opened')}
          className="group flex shrink-0 items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-2 transition-colors hover:border-brand/40 hover:bg-brand/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 md:max-w-[17rem]"
        >
          <NavIcon name="tube" />
          <span className="min-w-0">
            <span className="block text-sm font-semibold leading-tight">
              Watch in CA Tube{' '}
              <span aria-hidden="true" className="text-brand">&rarr;</span>
            </span>
            <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
              The YouTube videos members share, as one watchable feed.
            </span>
          </span>
        </Link>
      </header>

      <div className="mb-3 flex flex-wrap gap-1.5">
        <Tab
          on={!filters.kind}
          onClick={() => {
            captureProductAction('library', 'filter_changed')
            set({ kind: '' })
          }}
        >
          Everything
          {data && <Count>{data.works.length}</Count>}
        </Tab>
        {LIBRARY_KINDS.filter(([k]) => !data || counts.get(k)).map(([k, label]) => (
          <Tab
            key={k}
            on={filters.kind === k}
            onClick={() => {
              captureProductAction('library', 'filter_changed')
              set({ kind: filters.kind === k ? '' : k })
            }}
          >
            {label}
            {data && <Count>{counts.get(k)}</Count>}
          </Tab>
        ))}
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-2.5">
        <form
          className="relative min-w-0 flex-1 basis-56"
          onSubmit={(e) => {
            e.preventDefault()
            if (query.trim()) captureProductAction('library', 'searched')
            set({ q: query.trim() })
          }}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search titles, authors and sites"
            aria-label="Search the library"
            className="w-full rounded-lg border border-border bg-background py-1.5 pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </form>
        <select
          value={filters.sort}
          onChange={(e) => {
            captureProductAction('library', 'filter_changed')
            set({ sort: e.target.value as LibrarySort })
          }}
          aria-label="Sort"
          className="rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
        >
          {LIBRARY_SORTS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <div
          role="group"
          aria-label="View layout"
          className="inline-flex items-center rounded-lg border border-border bg-muted/60 p-0.5"
        >
          <ViewButton
            active={view === 'masonry'}
            onClick={() => setView('masonry')}
            label="Masonry"
          >
            <LayoutGrid className="h-3.5 w-3.5" />
          </ViewButton>
          <ViewButton
            active={view === 'list'}
            onClick={() => setView('list')}
            label="List"
          >
            <List className="h-3.5 w-3.5" />
          </ViewButton>
        </div>
        {data && (
          <span className="ml-auto text-sm tabular-nums text-muted-foreground">
            {works.length.toLocaleString()} works
          </span>
        )}
      </div>

      {data && filters.sort === 'characteristic' && (
        <p className="mb-4 text-xs text-muted-foreground">
          Each kind is ranked on its own and the kinds are mixed. Books, films
          and ideas rank by how much more members mention them than their
          Wikipedia fame predicts (at least {CHARACTERISTIC_MIN_MEMBERS}{' '}
          members); everything else by member count.
        </p>
      )}

      {failed && (
        <p className="py-12 text-center text-muted-foreground">
          The library is temporarily unavailable. It is rebuilt every day
          and no live database query runs from this page, so it will return
          with the next snapshot.
        </p>
      )}
      {!data && !failed && (
        <p className="py-12 text-center text-muted-foreground">
          Loading the library…
        </p>
      )}
      {data && works.length === 0 && (
        <p className="py-12 text-center text-muted-foreground">
          Nothing matches. Clear the search or pick another shelf.
        </p>
      )}

      {view === 'masonry' ? (
        <div ref={gridRef} className="w-full">
          {visibleWorks.length > 0 && (
            <div className="flex items-start gap-2.5 sm:gap-3">
              {columns.map((col, colIdx) => (
                <ol
                  key={colIdx}
                  className="flex min-w-0 flex-1 flex-col gap-2.5 sm:gap-3"
                >
                  {col.map((w) => (
                    <li key={w.id}>
                      <WorkCard
                        work={w}
                        active={openId === w.id}
                        onSelect={() => {
                          if (openId !== w.id) {
                            captureProductAction('library', 'source_opened')
                          }
                          setOpenId(openId === w.id ? null : w.id)
                        }}
                      />
                    </li>
                  ))}
                </ol>
              ))}
            </div>
          )}
        </div>
      ) : (
        <ol className="divide-y divide-border border-y border-border empty:border-0">
          {visibleWorks.map((w) => (
            <li key={w.id}>
              <WorkRow
                work={w}
                open={openId === w.id}
                shards={data?.shards ?? 1}
                onToggle={() => {
                  if (openId !== w.id) {
                    captureProductAction('library', 'source_opened')
                  }
                  setOpenId(openId === w.id ? null : w.id)
                }}
              />
            </li>
          ))}
        </ol>
      )}

      {works.length > limit && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => {
              captureProductAction('library', 'load_more')
              setLimit((n) => n + PAGE * 2)
            }}
            className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium transition-colors hover:bg-muted"
          >
            Show more
          </button>
          <span className="text-xs tabular-nums text-muted-foreground">
            Showing {visibleWorks.length.toLocaleString()} of{' '}
            {works.length.toLocaleString()}
          </span>
        </div>
      )}

      <WorkDetailSheet
        work={view === 'masonry' ? activeWork : null}
        shards={data?.shards ?? 1}
        onClose={() => setOpenId(null)}
      />

      <footer className="mt-14 max-w-2xl space-y-2 border-t border-border pt-8 text-sm text-muted-foreground">
        <h2 className="font-medium text-foreground">How this is made</h2>
        {data && (
          <p>
            Rebuilt daily. Last built{' '}
            {new Date(data.generated * 1000).toISOString().slice(0, 10)}.
          </p>
        )}
        <p>
          Essays, papers, ideas, sites, code and music are found by link: a work
          is listed when at least three members tweeted the same page. Books
          and films are found by name, because members rarely link them. A
          title is found once members have written it out with its author or
          year and Open Library or Wikipedia confirms it. A short title then
          counts only beside its author or year, unless Wikipedia gives that
          title to the book itself (Impro, Neuromancer). No AI model reads the
          tweets.
        </p>
        <p>
          A title that is also a franchise or an everyday phrase is
          overcounted. Retweets and deleted tweets are left out. Videos open in{' '}
          <Link href="/tube" className="underline">CA Tube</Link>. The tweets
          behind every count are in the{' '}
          <Link href="/docs" className="underline">daily export and the API</Link>.
        </p>
      </footer>
    </div>
  )
}

function WorkCard({
  work: w,
  active,
  onSelect,
}: {
  work: LibraryWork
  active: boolean
  onSelect: () => void
}) {
  const [broken, setBroken] = useState(false)
  const hasImage = Boolean(w.im && !broken)
  const activeRing = active
    ? 'ring-2 ring-brand/70 border-brand/60'
    : ''

  if (hasImage && w.im) {
    const aspectClass = PORTRAIT_KINDS.has(w.k)
      ? 'aspect-[2/3]'
      : SQUARE_KINDS.has(w.k)
        ? 'aspect-square'
        : w.k === 'code'
          ? 'aspect-[2/1]'
          : 'aspect-video'

    return (
      <button
        type="button"
        onClick={onSelect}
        aria-expanded={active}
        className={`group block w-full overflow-hidden rounded-xl border border-border/85 bg-card text-left transition-all duration-150 hover:border-foreground/25 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${activeRing}`}
      >
        <span className={`relative block w-full overflow-hidden bg-muted ${aspectClass}`}>
          <Image
            src={libraryCoverSrc(w.id, w.im)}
            alt=""
            fill
            sizes="(max-width: 480px) 50vw, (max-width: 740px) 33vw, (max-width: 1020px) 25vw, 260px"
            className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            onError={() => setBroken(true)}
          />
        </span>
        <span className="block p-2.5">
          <span className="flex items-center gap-1.5 text-[10px] leading-tight text-muted-foreground">
            <span className="shrink-0 font-semibold uppercase tracking-wider">
              {KIND_LABEL[w.k]}
            </span>
            {w.s && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate text-[11px]">{w.s}</span>
              </>
            )}
          </span>
          <span className="mt-1 line-clamp-3 block break-words text-[13px] font-medium leading-snug text-foreground decoration-foreground/40 underline-offset-2 group-hover:underline sm:text-sm">
            {w.t}
          </span>
          <span className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11px] tabular-nums text-muted-foreground">
            <span>
              {w.n.toLocaleString()} {w.n === 1 ? 'member' : 'members'} ·{' '}
              {w.tw.toLocaleString()} tweets
            </span>
            <span className="opacity-75">{yearSpan(w)}</span>
          </span>
        </span>
      </button>
    )
  }

  const surface = CARD_SURFACE[w.k] ?? {
    card: 'bg-card border-border hover:border-foreground/25',
    kind: 'text-muted-foreground',
  }

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-expanded={active}
      className={`group block w-full rounded-xl border p-3 text-left transition-all duration-150 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${surface.card} ${activeRing}`}
    >
      <span className="flex items-center gap-1.5 text-[10px] leading-tight">
        <span className={`shrink-0 font-semibold uppercase tracking-wider ${surface.kind}`}>
          {KIND_LABEL[w.k]}
        </span>
        {w.s && (
          <>
            <span aria-hidden="true" className="text-muted-foreground">·</span>
            <span className="truncate text-[11px] text-muted-foreground">{w.s}</span>
          </>
        )}
      </span>
      <span className="mt-1.5 block break-words font-serif text-[15px] font-medium leading-snug text-foreground decoration-foreground/40 underline-offset-2 group-hover:underline sm:text-base">
        {w.t}
      </span>
      {w.d && (
        <span className="mt-1.5 line-clamp-3 block break-words text-xs leading-relaxed text-muted-foreground">
          {w.d}
        </span>
      )}
      <span className="mt-2.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 border-t border-foreground/10 pt-2 text-[11px] tabular-nums text-muted-foreground">
        <span>
          {w.n.toLocaleString()} {w.n === 1 ? 'member' : 'members'} ·{' '}
          {w.tw.toLocaleString()} tweets
        </span>
        <span className="opacity-75">{yearSpan(w)}</span>
      </span>
    </button>
  )
}

function WorkDetailSheet({
  work,
  shards,
  onClose,
}: {
  work: LibraryWork | null
  shards: number
  onClose: () => void
}) {
  const detail = useLibraryDetail(work?.id ?? null, shards)
  const internal = work?.u.startsWith('/') ?? false
  const linkClass =
    'inline-flex items-center gap-1 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted'

  return (
    <Sheet open={Boolean(work)} onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetContent
        side="right"
        className="flex w-full max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-xl md:max-w-2xl"
      >
        {work && (
          <>
            <div className="shrink-0 border-b border-border bg-background px-5 py-3.5 pr-12">
              <span className="block truncate text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {KIND_LABEL[work.k]}
                {work.s && (
                  <span className="font-normal normal-case tracking-normal">
                    {' '}· {work.s}
                  </span>
                )}
              </span>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
              <SheetHeader className="flex-row items-start gap-4 space-y-0 text-left">
                <Cover work={work} large />
                <div className="min-w-0 flex-1 space-y-2">
                  <SheetTitle className="break-words font-serif text-xl font-semibold leading-snug sm:text-2xl">
                    {work.t}
                  </SheetTitle>
                  <SheetDescription className="tabular-nums">
                    {work.n.toLocaleString()}{' '}
                    {work.n === 1 ? 'member' : 'members'} ·{' '}
                    {work.tw.toLocaleString()} tweets · {yearSpan(work)}
                  </SheetDescription>
                  {work.d && (
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {work.d}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {internal ? (
                      <Link href={work.u} className={linkClass}>
                        Watch in CA Tube
                      </Link>
                    ) : (
                      <a
                        href={work.u}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() =>
                          captureProductAction('library', 'external_opened')
                        }
                        className={linkClass}
                      >
                        {work.by === 'name'
                          ? 'About this work'
                          : 'Open the original'}
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </a>
                    )}
                    <Link href={libraryWorkHref(work.id)} className={linkClass}>
                      All tweets about it
                    </Link>
                  </div>
                </div>
              </SheetHeader>

              {detail === 'failed' && (
                <p className="text-sm text-muted-foreground">
                  The tweets could not be loaded. Close and reopen this work to
                  try again.
                </p>
              )}
              {detail === null && (
                <p className="text-sm text-muted-foreground">Loading tweets…</p>
              )}
              {detail && detail !== 'failed' && (
                <div className="space-y-4">
                  <MemberAvatars detail={detail} members={work.n} max={24} />
                  <LibraryTweets tweets={detail.top} />
                  {detail.more && detail.more.length > 0 && (
                    <div className="pt-1">
                      <Link
                        href={libraryWorkHref(work.id)}
                        className="inline-flex items-center gap-1 text-sm font-medium underline underline-offset-2"
                      >
                        Read all {work.tw.toLocaleString()} tweets &rarr;
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function WorkRow({
  work: w,
  open,
  shards,
  onToggle,
}: {
  work: LibraryWork
  open: boolean
  shards: number
  onToggle: () => void
}) {
  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="group grid w-full grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-3 px-1 py-3 text-left sm:grid-cols-[4.5rem_minmax(0,1fr)_auto] sm:gap-4"
      >
        <Cover work={w} />
        <span className="min-w-0">
          <span className="block break-words text-base font-medium leading-snug group-hover:underline sm:text-lg">
            {w.t}
          </span>
          <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wide">
              {KIND_LABEL[w.k]}
            </span>
            {w.s && <span className="break-words">{w.s}</span>}
            <span className="tabular-nums">
              {w.n.toLocaleString()} {w.n === 1 ? 'member' : 'members'} ·{' '}
              {w.tw.toLocaleString()} tweets · {yearSpan(w)}
            </span>
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 self-center text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && <WorkDetail work={w} shards={shards} />}
    </>
  )
}

function WorkDetail({ work: w, shards }: { work: LibraryWork; shards: number }) {
  const detail = useLibraryDetail(w.id, shards)
  const internal = w.u.startsWith('/')
  const linkClass =
    'inline-flex items-center gap-1 text-sm font-medium underline underline-offset-2'

  return (
    <div className="max-w-3xl space-y-3 pb-5 pl-1 pr-1 sm:pl-[5.75rem]">
      {w.d && <p className="text-sm text-muted-foreground">{w.d}</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <Link href={libraryWorkHref(w.id)} className={linkClass}>
          All tweets about it
        </Link>
        {internal ? (
          <Link href={w.u} className={linkClass}>
            Watch in CA Tube
          </Link>
        ) : (
          <a
            href={w.u}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => captureProductAction('library', 'external_opened')}
            className={linkClass}
          >
            {w.by === 'name' ? 'About this work' : 'Open the original'}
            <ArrowUpRight className="h-4 w-4" />
          </a>
        )}
      </div>
      {detail === 'failed' && (
        <p className="text-sm text-muted-foreground">
          The tweets could not be loaded. Close and reopen this work to try
          again.
        </p>
      )}
      {detail === null && (
        <p className="text-sm text-muted-foreground">Loading tweets…</p>
      )}
      {detail && detail !== 'failed' && (
        <>
          <MemberAvatars detail={detail} members={w.n} />
          <LibraryTweets tweets={detail.top} />
        </>
      )}
    </div>
  )
}

function ViewButton({
  active,
  onClick,
  label,
  children,
}: {
  active: boolean
  onClick: () => void
  label: string
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
        active
          ? 'bg-background text-foreground shadow-sm'
          : 'text-muted-foreground hover:text-foreground'
      }`}
    >
      {children}
      <span>{label}</span>
    </button>
  )
}

function Tab({
  on,
  onClick,
  children,
}: {
  on: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors sm:text-sm ${
        on
          ? 'bg-foreground text-background'
          : 'bg-muted text-foreground hover:bg-muted/70'
      }`}
    >
      {children}
    </button>
  )
}

function Count({ children }: { children: React.ReactNode }) {
  return <span className="text-[11px] tabular-nums opacity-70">{children}</span>
}
