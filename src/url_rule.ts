/**
 * The one rule for urls that end up in an `href` or a navigation, shared by
 * the server (which vets urls when it serializes items, actions and toasts)
 * and the browser client (which vets them again before running an action,
 * since toasts can also be created on the client). Pure and import-free, so
 * both sides can bundle it.
 *
 * The url of an item or action is written by app code, but it may carry user
 * input (a link someone pasted into a comment, for example). Following it
 * blindly would turn the inbox into a script runner, so only rooted
 * same-site paths and a few plain schemes are accepted.
 *
 * External http(s) urls are allowed on purpose: notifications legitimately
 * link to other sites (a payment provider, a shared document). So this is
 * not an open-redirect guard for external hosts; an app that must keep users
 * on its own domain has to check the host itself before `.url()`.
 */

const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:'])
const REDIRECT_PROTOCOLS = new Set(['http:', 'https:'])

function check(url: string | null | undefined, protocols: Set<string>): url is string {
  if (!url) return false

  // Browsers drop tabs and newlines inside urls, which can turn "/\t/x"
  // into "//x". Any whitespace or control character is refused outright.
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(url)) return false

  if (url.startsWith('/')) {
    // "//host" and "/\host" are both read as another host by browsers.
    return url[1] !== '/' && url[1] !== '\\'
  }

  // Anything else must be absolute: a bare "invoices/1" or "?x" would
  // resolve against whatever page happens to be open.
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

/**
 * Stricter, for server redirects: only rooted paths and http(s). A redirect
 * to mailto: or tel: would hand the browser an external handler and leave
 * it on an empty response.
 */
export function isRedirectUrl(url: string | null | undefined): url is string {
  return check(url, REDIRECT_PROTOCOLS)
}

/**
 * For image sources (a toast's `image`): only rooted paths and http(s), the
 * same as redirects. `data:` is refused too, since an app may put user input
 * there and an image source has no business carrying a payload.
 */
export function isImageUrl(url: string | null | undefined): url is string {
  return check(url, REDIRECT_PROTOCOLS)
}
