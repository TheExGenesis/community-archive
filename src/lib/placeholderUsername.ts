// Handles the read adapters fill in when a row has no author profile.
const PLACEHOLDER_USERNAMES = new Set(['unknown', 'unknown_user'])

/**
 * True when a handle does not identify anyone: it is empty or an adapter's
 * placeholder. Many different authors share these values, so never use one as
 * an identity or cache key.
 */
export const isPlaceholderUsername = (username?: string | null): boolean =>
  !username || PLACEHOLDER_USERNAMES.has(username.toLowerCase())
