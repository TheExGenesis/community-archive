'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Check, Copy, ExternalLink, Sparkles } from 'lucide-react'
import type { UnlistedPost } from '@/lib/unlistedPosts'
import { CARD, MUTED, SERIF } from '@/components/portal/styles'

export function UnlistedDirectoryClient({ posts }: { posts: UnlistedPost[] }) {
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null)

  const copyLink = async (post: UnlistedPost) => {
    const url = `${window.location.origin}${post.href}`
    try {
      await navigator.clipboard.writeText(url)
      setCopiedSlug(post.slug)
      window.setTimeout(() => {
        setCopiedSlug((prev) => (prev === post.slug ? null : prev))
      }, 2000)
    } catch {
      // Fallback if clipboard API is unavailable
      window.prompt('Copy unlisted link:', url)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {posts.map((post) => {
        const isCopied = copiedSlug === post.slug
        return (
          <article key={post.slug} className={`${CARD} p-5`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/80 bg-amber-50 px-2.5 py-0.5 font-medium text-amber-900 dark:border-amber-500/35 dark:bg-amber-950/40 dark:text-amber-200">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    {post.epistemicLabel}
                  </span>
                  <span className={MUTED}>{post.createdAt}</span>
                  <span className={MUTED}>· Model: {post.modelLabel}</span>
                </div>

                <h2
                  className="text-xl font-semibold leading-snug text-zinc-900 dark:text-zinc-100"
                  style={SERIF}
                >
                  <Link href={post.href} className="hover:text-brand">
                    {post.title}
                  </Link>
                </h2>

                <p className={`mt-2 text-sm leading-relaxed ${MUTED}`}>
                  {post.summary}
                </p>

                {post.promptContext ? (
                  <p className="mt-2 text-xs text-zinc-500 dark:text-[#8e8e9c]">
                    {post.promptContext}
                  </p>
                ) : null}

                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <code className="rounded bg-zinc-100 px-2 py-0.5 text-xs text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                    {post.href}
                  </code>
                  {post.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-600 dark:bg-zinc-800/80 dark:text-zinc-400"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex flex-shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void copyLink(post)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 dark:border-[#2e2e34] dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  {isCopied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                      Copied link
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy share link
                    </>
                  )}
                </button>
                <Link
                  href={post.href}
                  className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                >
                  Open post
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </article>
        )
      })}
    </div>
  )
}
