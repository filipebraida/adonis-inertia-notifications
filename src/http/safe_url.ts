/**
 * The url of an item or action is written by app code, but it may carry
 * user input (a link someone pasted into a comment, for example). Following
 * it blindly would turn the inbox into a script runner, so only same-site
 * paths and plain http(s) urls are accepted.
 *
 * External http(s) urls are allowed on purpose: notifications legitimately
 * link to other sites (a payment provider, a shared document). So this is
 * not an open-redirect guard for external hosts; an app that must keep
 * users on its own domain has to check the host itself before `.url()`.
 */
export function isSafeUrl(url: string | null | undefined): url is string {
  if (!url) return false

  // Browsers drop tabs and newlines inside urls, which can turn "/\t/x"
  // into "//x". Any whitespace or control character is refused outright.
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(url)) return false

  if (url.startsWith('/')) {
    // "//host" and "/\host" are both read as another host by browsers.
    return url[1] !== '/' && url[1] !== '\\'
  }

  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * The url itself when it is safe, `null` otherwise. Used when serializing
 * items, actions and toasts, so the client never receives a link it would
 * have to vet on its own.
 */
export function sanitizeUrl(url: string | null | undefined): string | null {
  return isSafeUrl(url) ? url : null
}

/** For redirects (`GET /:id/open`): an unsafe or missing url goes home. */
export function safeUrl(url: string | null): string {
  return isSafeUrl(url) ? url : '/'
}
