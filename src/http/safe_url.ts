import { isRedirectUrl, isSafeUrl } from '../url_rule.js'

/** The url rule lives in `src/url_rule.ts`, shared with the browser client. */
export { isSafeUrl }

/**
 * The url itself when it is safe, `null` otherwise. Used when serializing
 * items, actions and toasts, so the client never receives a link it would
 * have to vet on its own.
 */
export function sanitizeUrl(url: string | null | undefined): string | null {
  return isSafeUrl(url) ? url : null
}

/**
 * For redirects (`GET /:id/open`): an unsafe or missing url goes home, and
 * so do mailto: and tel:, which are fine as links but not as redirects.
 */
export function safeUrl(url: string | null): string {
  return isRedirectUrl(url) ? url : '/'
}
