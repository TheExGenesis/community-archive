import type {
  SavedFilters,
  SavedRevisionState,
  SavedScope,
} from './contract'

/**
 * v2 Semantic Search provider boundary for Saved.
 * v1 ships with the disabled stub below so `/api/me/saved/v1/query` returns an
 * explicit non-cacheable 501 (`semantic_not_enabled`) rather than silently
 * falling back to keyword or global search.
 */

export interface SavedSemanticCandidateScope {
  ownerAccountId: string
  scope: Exclude<SavedScope, 'unavailable'>
  filters?: SavedFilters
  revision: SavedRevisionState
  /** Optional pre-resolved eligible tweet IDs for exact/prefiltered search. */
  candidateIds?: string[]
}

export interface SavedSemanticSearchParams {
  scope: SavedSemanticCandidateScope
  query: string
  limit: number
  cursor?: string | null
}

export interface SavedSemanticSearchHit {
  tweetId: string
  score: number
}

export interface SavedSemanticSearchResult {
  hits: SavedSemanticSearchHit[]
  indexedCount: number | null
  nextCursor: string | null
}

export interface SavedSemanticSearchProvider {
  isAvailable(): boolean
  search(params: SavedSemanticSearchParams): Promise<SavedSemanticSearchResult>
  getIndexedCount?(scope: SavedSemanticCandidateScope): Promise<number | null>
}

export class SavedSemanticNotEnabledError extends Error {
  readonly status = 501 as const
  readonly code = 'semantic_not_enabled' as const
  readonly semanticAvailable = false as const

  constructor(
    message = 'Search by meaning is not enabled yet. Use Browse or Keyword search.',
  ) {
    super(message)
  }
}

export const disabledSavedSemanticSearchProvider: SavedSemanticSearchProvider =
  {
    isAvailable: () => false,
    async search() {
      throw new SavedSemanticNotEnabledError()
    },
    async getIndexedCount() {
      return null
    },
  }

let activeProvider: SavedSemanticSearchProvider =
  disabledSavedSemanticSearchProvider

export function getSavedSemanticSearchProvider(): SavedSemanticSearchProvider {
  return activeProvider
}

/** Testing / v2 bootstrap hook to plug in an active semantic search provider. */
export function setSavedSemanticSearchProvider(
  provider: SavedSemanticSearchProvider | null,
): void {
  activeProvider = provider ?? disabledSavedSemanticSearchProvider
}
