'use client'

import Link from 'next/link'
import { useState } from 'react'
import {
  PiArrowsClockwise,
  PiBookmarkSimple,
  PiCheck,
  PiCopy,
  PiHeart,
  PiTrash,
} from 'react-icons/pi'
import type {
  SavedConnectionAction,
  SavedDeleteTarget,
  SavedKind,
  SavedSourceStatus,
  SavedStatusAuthorizedResponse,
} from '@/lib/saved/contract'
import { formatSyncTimestamp, isValidInstallationId } from './state'

export interface IssuedPairing {
  kind: SavedKind
  installationId: string
  credential: string
}

function statusLabel(source: SavedSourceStatus): string {
  if (!source.enabled) return 'Off'
  if (source.paused) return 'Paused'
  const activeCount = source.activeDeviceCount ?? 0
  if (activeCount === 0) return 'Awaiting extension sync'
  const prefix = `Connected (${activeCount} active)`
  switch (source.backfillStatus) {
    case 'in_progress':
      return `${prefix} · Importing`
    case 'partial':
      return `${prefix} · Partial`
    case 'complete':
      return `${prefix} · Synced`
    case 'paused':
      return 'Paused'
    default:
      return prefix
  }
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard may be blocked in restricted browser contexts.
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-card px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
    >
      {copied ? (
        <>
          <PiCheck className="h-3 w-3 text-brand" aria-hidden="true" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <PiCopy className="h-3 w-3" aria-hidden="true" />
          <span>Copy</span>
        </>
      )}
    </button>
  )
}

function SourceControlCard({
  kind,
  title,
  description,
  source,
  busy,
  onAction,
  onDelete,
}: {
  kind: SavedKind
  title: string
  description: string
  source: SavedSourceStatus
  busy: boolean
  onAction: (
    kind: SavedKind,
    action: SavedConnectionAction,
    installationId?: string,
  ) => void
  onDelete: (target: SavedDeleteTarget) => void
}) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [customInstallationId, setCustomInstallationId] = useState('')
  const [pairingInputError, setPairingInputError] = useState<string | null>(null)
  const Icon = kind === 'like' ? PiHeart : PiBookmarkSimple
  const label = kind === 'like' ? 'likes' : 'bookmarks'
  const activeCount = source.activeDeviceCount ?? 0

  const handleConnect = () => {
    const trimmed = customInstallationId.trim()
    if (trimmed && !isValidInstallationId(trimmed)) {
      setPairingInputError(
        'Installation ID must be 8-128 letters, numbers, dots, underscores, colons, or hyphens.',
      )
      return
    }
    setPairingInputError(null)
    onAction(kind, 'connect', trimmed || undefined)
  }

  return (
    <div
      data-testid={`saved-source-${kind}`}
      className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-background p-3.5"
    >
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Icon className="h-4 w-4 text-brand" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              source.enabled && !source.paused && activeCount > 0
                ? 'bg-brand/10 text-brand'
                : 'bg-muted text-muted-foreground'
            }`}
          >
            {statusLabel(source)}
          </span>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {description}
        </p>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1 text-[11.5px]">
          <div>
            <dt className="text-muted-foreground">Last successful sync</dt>
            <dd className="font-medium text-foreground" suppressHydrationWarning>
              {formatSyncTimestamp(source.lastSyncAt)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Last observed on X</dt>
            <dd className="font-medium text-foreground" suppressHydrationWarning>
              {formatSyncTimestamp(source.lastObservedAt)}
            </dd>
          </div>
        </dl>
        {source.purgeStatus === 'pending' ? (
          <p className="text-[11px] font-medium text-brand">
            Private deletion cleanup is still propagating to the projection.
          </p>
        ) : null}
        {source.enabled && !source.paused && activeCount === 0 ? (
          <p className="text-[11px] text-muted-foreground">
            No extension installation is paired yet. Pair Stream with an
            installation ID and one-time credential below to begin syncing{' '}
            {label}.
          </p>
        ) : source.enabled && source.backfillStatus !== 'complete' ? (
          <p className="text-[11px] text-muted-foreground">
            Earlier {label} may be missing until you finish scrolling through
            your X {label} timeline with Stream installed. Imported likes and
            bookmarks may have different start dates.
          </p>
        ) : null}

        {!source.enabled || source.paused || activeCount === 0 ? (
          <div className="space-y-1 pt-1">
            <label
              htmlFor={`saved-installation-${kind}`}
              className="block text-[11px] font-medium text-muted-foreground"
            >
              Optional Stream installation ID (leave blank to generate one)
            </label>
            <input
              id={`saved-installation-${kind}`}
              type="text"
              value={customInstallationId}
              disabled={busy}
              placeholder="e.g. stream-chrome-01"
              onChange={(event) => {
                setCustomInstallationId(event.target.value)
                if (pairingInputError) setPairingInputError(null)
              }}
              className="h-8 w-full rounded-md border border-border bg-card px-2 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            />
            {pairingInputError ? (
              <p role="alert" className="text-[11px] text-destructive">
                {pairingInputError}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-2.5">
        {!source.enabled || source.paused ? (
          <button
            type="button"
            disabled={busy}
            onClick={handleConnect}
            className="rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            {source.paused ? `Resume ${label} sync` : `Sync my ${label}`}
          </button>
        ) : (
          <>
            {activeCount === 0 ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleConnect}
                className="rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                Pair extension
              </button>
            ) : null}
            <button
              type="button"
              disabled={busy}
              onClick={() => onAction(kind, 'pause')}
              className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              Pause sync
            </button>
          </>
        )}

        {source.enabled ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAction(kind, 'disconnect')}
            className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            Disconnect
          </button>
        ) : null}

        {confirmDelete ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmDelete(false)
                onDelete(kind)
              }}
              className="rounded-md bg-destructive px-2.5 py-1.5 text-xs font-semibold text-destructive-foreground hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive"
            >
              Confirm delete
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmDelete(false)}
              className="rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmDelete(true)}
            className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-destructive disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <PiTrash className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Delete synced {label}</span>
          </button>
        )}
      </div>
    </div>
  )
}

export function SavedSyncControls({
  status,
  busy,
  errorMessage,
  issuedPairing,
  onAction,
  onDelete,
  onRetryStatus,
  onDismissPairing,
}: {
  status: SavedStatusAuthorizedResponse | null
  busy: boolean
  errorMessage: string | null
  issuedPairing: IssuedPairing | null
  onAction: (
    kind: SavedKind,
    action: SavedConnectionAction,
    installationId?: string,
  ) => void
  onDelete: (target: SavedDeleteTarget) => void
  onRetryStatus: () => void
  onDismissPairing: () => void
}) {
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false)

  return (
    <section
      aria-label="Sync and privacy controls"
      className="space-y-3 rounded-lg border border-border bg-card p-3.5 sm:p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-foreground">
            Sync &amp; private data controls
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Private sync is optional and separate from your public archive.
            Controls here do not change your X account, and public archive
            uploads remain managed separately in{' '}
            <Link
              href="/settings"
              className="font-medium text-brand hover:underline"
            >
              Settings
            </Link>
            .
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onRetryStatus}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <PiArrowsClockwise className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh status</span>
        </button>
      </div>

      {status?.projectionError || status?.projectionStatus === 'unavailable' ? (
        <div
          role="alert"
          data-testid="saved-projection-error"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground"
        >
          The Saved projection service is currently unavailable. Status counts
          and sync progress may be incomplete until it recovers.
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground"
        >
          {errorMessage}
        </div>
      ) : null}

      {issuedPairing ? (
        <div
          role="status"
          data-testid="saved-pairing-credential"
          className="space-y-2 rounded-md border border-brand/40 bg-brand/5 px-3 py-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-foreground">
              Pair Stream for {issuedPairing.kind === 'like' ? 'likes' : 'bookmarks'}
            </span>
            <button
              type="button"
              onClick={onDismissPairing}
              className="font-medium text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              Dismiss
            </button>
          </div>
          <p className="text-muted-foreground">
            Open the Stream extension, paste both values below, then visit your
            X {issuedPairing.kind === 'like' ? 'Likes' : 'Bookmarks'} timeline.
            The one-time credential will not be shown again.
          </p>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 rounded bg-background px-2.5 py-1.5">
              <div className="min-w-0">
                <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                  Installation ID
                </div>
                <code className="block break-all font-mono text-[11px] text-foreground">
                  {issuedPairing.installationId}
                </code>
              </div>
              <CopyButton
                value={issuedPairing.installationId}
                label="installation ID"
              />
            </div>
            <div className="flex items-center justify-between gap-2 rounded bg-background px-2.5 py-1.5">
              <div className="min-w-0">
                <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                  One-time credential
                </div>
                <code className="block break-all font-mono text-[11px] text-foreground">
                  {issuedPairing.credential}
                </code>
              </div>
              <CopyButton
                value={issuedPairing.credential}
                label="one-time credential"
              />
            </div>
          </div>
        </div>
      ) : null}

      {status ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <SourceControlCard
            kind="like"
            title="Sync my likes"
            description="Add private like updates and removals from Stream on top of any public archive likes. Starts off."
            source={status.sources.like}
            busy={busy}
            onAction={onAction}
            onDelete={onDelete}
          />
          <SourceControlCard
            kind="bookmark"
            title="Sync my bookmarks"
            description="Keep your X bookmarks private to your signed-in account. Works without uploading a public archive. Starts off."
            source={status.sources.bookmark}
            busy={busy}
            onAction={onAction}
            onDelete={onDelete}
          />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Connection status is unavailable right now. Use Refresh status to try
          again.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
        <p className="text-[11.5px] text-muted-foreground">
          Deleting private overrides removes synced likes and bookmarks and
          disconnects active devices. Previously uploaded public archive likes
          may appear again until removed from your archive.
        </p>
        {confirmDeleteAll ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmDeleteAll(false)
                onDelete('all')
              }}
              className="rounded-md bg-destructive px-3 py-1.5 text-xs font-semibold text-destructive-foreground hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive"
            >
              Confirm delete all private data
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmDeleteAll(false)}
              className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmDeleteAll(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-semibold text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive"
          >
            <PiTrash className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Delete all private data</span>
          </button>
        )}
      </div>
    </section>
  )
}
