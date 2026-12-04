/**
 * Detects X/Twitter's iOS in-app WKWebView browser, where Twitter OAuth 1.0a
 * (`api.twitter.com/oauth/authenticate`) routinely stalls before returning to
 * `/auth/v1/callback`.
 *
 * Standalone iOS Safari and `TwitterAndroid` complete OAuth normally and return
 * false here.
 */
export function isTwitterIosInAppBrowser(
  userAgent: string = typeof navigator !== 'undefined'
    ? navigator.userAgent
    : '',
): boolean {
  return (
    /Twitter for (?:iPhone|iPad)/i.test(userAgent) ||
    (/\b(?:iPhone|iPad|iPod)\b/i.test(userAgent) &&
      /\bTwitter\b/i.test(userAgent))
  )
}
