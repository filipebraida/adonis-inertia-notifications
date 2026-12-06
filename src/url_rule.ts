/**
 * The rule for urls that end up in an `href` or a navigation, shared by the
 * server and the browser client. Pure and import-free, so both can bundle it.
 *
 * A url may carry user input, so only rooted paths and a few plain schemes
 * are accepted. External http(s) urls are allowed on purpose, so this is not
 * an open-redirect guard: an app that must keep users on its own domain has
 * to check the host itself before `.url()`.
 */

const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:'])
const REDIRECT_PROTOCOLS = new Set(['http:', 'https:'])

function check(url: string | null | undefined, protocols: Set<string>): url is string {
  if (!url) return false

  // Browsers drop tabs and newlines inside urls, which can turn "/\t/x"
  // into "//x".
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(url)) return false

  if (url.startsWith('/')) {
    // "//host" and "/\host" are both read as another host by browsers.
    return url[1] !== '/' && url[1] !== '\\'
  }

  // A bare "invoices/1" or "?x" would resolve against the open page.
  try {
    return protocols.has(new URL(url).protocol)
  } catch {
    return false
  }
}

/** Rooted paths, http(s), mailto: and tel: — what a link may point to. */
export function isSafeUrl(url: string | null | undefined): url is string {
  return check(url, LINK_PROTOCOLS)
}

/** Stricter, for server redirects: only rooted paths and http(s). */
export function isRedirectUrl(url: string | null | undefined): url is string {
  return check(url, REDIRECT_PROTOCOLS)
}

/** For image sources (a toast's `image`): rooted paths and http(s); `data:` is refused. */
export function isImageUrl(url: string | null | undefined): url is string {
  return check(url, REDIRECT_PROTOCOLS)
}
