'use client'

import { useState } from 'react'
import { PiMagnifyingGlass, PiSlidersHorizontal, PiX } from 'react-icons/pi'
import type { SavedFilters as SavedFiltersValue, SavedMode, SavedSort } from '@/lib/saved/contract'
import { hasActiveSavedFilters } from './state'

export function SavedFilters({
  mode,
  query,
  sort,
  filters,
  semanticAvailable,
  hasDatedItems,
  disabled,
  onModeChange,
  onQueryChange,
  onSubmitSearch,
  onSortChange,
  onFiltersChange,
  onClearAll,
}: {
  mode: SavedMode
  query: string
  sort: SavedSort
  filters: SavedFiltersValue
  semanticAvailable: boolean
  hasDatedItems: boolean
  disabled?: boolean
  onModeChange: (mode: SavedMode) => void
  onQueryChange: (query: string) => void
  onSubmitSearch: () => void
  onSortChange: (sort: SavedSort) => void
  onFiltersChange: (next: SavedFiltersValue) => void
  onClearAll: () => void
}) {
  const [filtersOpen, setFiltersOpen] = useState(
    () => hasActiveSavedFilters(filters),
  )
  const activeFilters = hasActiveSavedFilters(filters)
  const showSavedDateRange =
    hasDatedItems || Boolean(filters.savedDateFrom || filters.savedDateTo)

  const modeButtonClass = (active: boolean) =>
    `rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
      active
        ? 'bg-foreground text-background'
        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
    }`

  return (
    <section
      aria-label="Search and filter saved items"
      className="space-y-3 rounded-lg border border-border bg-card p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Search mode"
          className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/40 p-1"
        >
          <button
            type="button"
            aria-pressed={mode === 'browse'}
            disabled={disabled}
            onClick={() => onModeChange('browse')}
            className={modeButtonClass(mode === 'browse')}
          >
            Browse
          </button>
          <button
            type="button"
            aria-pressed={mode === 'keyword'}
            disabled={disabled}
            onClick={() => onModeChange('keyword')}
            className={modeButtonClass(mode === 'keyword')}
          >
            Keyword
          </button>
          <button
            type="button"
            aria-pressed={mode === 'semantic'}
            disabled={disabled}
            onClick={() => onModeChange('semantic')}
            className={modeButtonClass(mode === 'semantic')}
          >
            Meaning
            {!semanticAvailable ? (
              <span className="ml-1.5 rounded bg-muted px-1 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                v2
              </span>
            ) : null}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="saved-sort" className="text-xs text-muted-foreground">
            Sort
          </label>
          <select
            id="saved-sort"
            value={sort}
            disabled={disabled}
            onChange={(event) => onSortChange(event.target.value as SavedSort)}
            className="h-8 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <option value="newest">Newest tweets</option>
            <option value="recently_saved">Recently saved</option>
            {semanticAvailable && mode === 'semantic' ? (
              <option value="relevance">Relevance</option>
            ) : null}
          </select>

          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-controls="saved-filter-controls"
            onClick={() => setFiltersOpen((open) => !open)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <PiSlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Filters</span>
            {activeFilters ? (
              <span className="rounded-full bg-brand px-1.5 text-[10px] font-semibold text-white">
                Active
              </span>
            ) : null}
          </button>
        </div>
      </div>

      {mode !== 'browse' ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            onSubmitSearch()
          }}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <div className="relative flex-1">
            <label htmlFor="saved-search-input" className="sr-only">
              {mode === 'semantic'
                ? 'Search saved tweets by meaning'
                : 'Search saved tweets by keyword'}
            </label>
            <PiMagnifyingGlass
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="saved-search-input"
              type="search"
              value={query}
              maxLength={500}
              disabled={disabled}
              placeholder={
                mode === 'semantic'
                  ? 'Describe an idea to search by meaning…'
                  : 'Search words or "exact phrase"…'
              }
              onChange={(event) => onQueryChange(event.target.value)}
              className="h-10 w-full rounded-md border border-border bg-background pl-9 pr-9 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search query"
                onClick={() => onQueryChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <PiX className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <button
            type="submit"
            disabled={disabled || (mode === 'semantic' && !semanticAvailable)}
            className="h-10 rounded-md bg-brand px-4 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            Search
          </button>
        </form>
      ) : null}

      {filtersOpen ? (
        <div
          id="saved-filter-controls"
          className="grid grid-cols-1 gap-3 border-t border-border pt-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          <div className="space-y-1">
            <label
              htmlFor="saved-filter-author"
              className="text-xs font-medium text-muted-foreground"
            >
              Author handle
            </label>
            <input
              id="saved-filter-author"
              type="text"
              value={filters.author ?? ''}
              placeholder="@handle"
              disabled={disabled}
              onChange={(event) =>
                onFiltersChange({
                  ...filters,
                  author: event.target.value || undefined,
                })
              }
              className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="saved-filter-tweet-from"
              className="text-xs font-medium text-muted-foreground"
            >
              Tweet date from
            </label>
            <input
              id="saved-filter-tweet-from"
              type="date"
              value={filters.tweetDateFrom ?? ''}
              disabled={disabled}
              onChange={(event) =>
                onFiltersChange({
                  ...filters,
                  tweetDateFrom: event.target.value || undefined,
                })
              }
              className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="saved-filter-tweet-to"
              className="text-xs font-medium text-muted-foreground"
            >
              Tweet date to
            </label>
            <input
              id="saved-filter-tweet-to"
              type="date"
              value={filters.tweetDateTo ?? ''}
              disabled={disabled}
              onChange={(event) =>
                onFiltersChange({
                  ...filters,
                  tweetDateTo: event.target.value || undefined,
                })
              }
              className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            />
          </div>

          {showSavedDateRange ? (
            <>
              <div className="space-y-1">
                <label
                  htmlFor="saved-filter-saved-from"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Saved date from (dated items)
                </label>
                <input
                  id="saved-filter-saved-from"
                  type="date"
                  value={filters.savedDateFrom ?? ''}
                  disabled={disabled}
                  onChange={(event) =>
                    onFiltersChange({
                      ...filters,
                      savedDateFrom: event.target.value || undefined,
                    })
                  }
                  className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="saved-filter-saved-to"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Saved date to (dated items)
                </label>
                <input
                  id="saved-filter-saved-to"
                  type="date"
                  value={filters.savedDateTo ?? ''}
                  disabled={disabled}
                  onChange={(event) =>
                    onFiltersChange({
                      ...filters,
                      savedDateTo: event.target.value || undefined,
                    })
                  }
                  className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                />
              </div>
            </>
          ) : null}

          <div className="space-y-1">
            <label
              htmlFor="saved-filter-media"
              className="text-xs font-medium text-muted-foreground"
            >
              Media
            </label>
            <select
              id="saved-filter-media"
              value={
                filters.hasMedia === undefined
                  ? 'any'
                  : filters.hasMedia
                    ? 'yes'
                    : 'no'
              }
              disabled={disabled}
              onChange={(event) =>
                onFiltersChange({
                  ...filters,
                  hasMedia:
                    event.target.value === 'any'
                      ? undefined
                      : event.target.value === 'yes',
                })
              }
              className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <option value="any">Any</option>
              <option value="yes">With media</option>
              <option value="no">Without media</option>
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="saved-filter-reply"
              className="text-xs font-medium text-muted-foreground"
            >
              Replies
            </label>
            <select
              id="saved-filter-reply"
              value={
                filters.isReply === undefined
                  ? 'any'
                  : filters.isReply
                    ? 'yes'
                    : 'no'
              }
              disabled={disabled}
              onChange={(event) =>
                onFiltersChange({
                  ...filters,
                  isReply:
                    event.target.value === 'any'
                      ? undefined
                      : event.target.value === 'yes',
                })
              }
              className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <option value="any">Any</option>
              <option value="yes">Replies only</option>
              <option value="no">Original posts only</option>
            </select>
          </div>

          {activeFilters || query ? (
            <div className="flex items-end">
              <button
                type="button"
                onClick={onClearAll}
                className="h-9 rounded-md border border-border px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                Clear search and filters
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
