'use client'

import { useState } from 'react'
import { Check, Copy, Compass } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface OpenInSafariNoticeProps {
  className?: string
  url?: string
}

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to execCommand fallback for restricted iOS WebViews.
    }
  }

  if (typeof document === 'undefined') return false

  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    const copied = document.execCommand('copy')
    document.body.removeChild(textarea)
    return copied
  } catch {
    return false
  }
}

export default function OpenInSafariNotice({
  className = '',
  url,
}: OpenInSafariNoticeProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>(
    'idle',
  )

  const handleCopy = async () => {
    const targetUrl =
      url || (typeof window !== 'undefined' ? window.location.href : '')
    if (!targetUrl) {
      setCopyState('failed')
      return
    }
    const ok = await copyText(targetUrl)
    setCopyState(ok ? 'copied' : 'failed')
  }

  return (
    <div
      role="status"
      className={`rounded-lg border border-amber-300 bg-amber-50 p-4 text-left text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100 ${className}`}
    >
      <div className="flex items-start gap-2.5">
        <Compass
          className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300"
          aria-hidden="true"
        />
        <div className="space-y-2">
          <p className="font-semibold">Open in Safari to sign in with X</p>
          <p className="text-amber-900/90 dark:text-amber-200/90">
            X&apos;s in-app browser often gets stuck during sign-in. Tap the{' '}
            <strong>Safari</strong> icon (or <strong>••• → Open in Safari</strong>
            ), or copy this link and paste it into Safari.
          </p>
          <div className="pt-1">
            <Button
              type="button"
              size="sm"
              onClick={() => void handleCopy()}
              className="bg-brand text-brand-foreground hover:bg-brand/90"
            >
              {copyState === 'copied' ? (
                <>
                  <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Link copied — paste in Safari
                </>
              ) : (
                <>
                  <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Copy link for Safari
                </>
              )}
            </Button>
            {copyState === 'failed' && (
              <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">
                Could not copy automatically — copy the address from X&apos;s
                toolbar and open it in Safari.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
