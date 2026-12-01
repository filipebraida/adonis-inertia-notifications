/**
 * The url of an item is written by app code, but it may carry user input
 * (a link someone pasted into a comment, for example). Redirecting to it
 * blindly would turn the inbox into an open redirect or a script runner, so
 * only same-site paths and plain http(s) urls are followed.
 */
export function safeUrl(url: string | null): string {
  if (!url) return '/'

  // Browsers drop tabs and newlines inside urls, which can turn "/\t/x"
  // into "//x". Any whitespace or control character is refused outright.
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(url)) return '/'

  if (url.startsWith('/')) {
    // "//host" and "/\host" are both read as another host by browsers.
    return url[1] === '/' || url[1] === '\\' ? '/' : url
  }

  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:' ? url : '/'
  } catch {
    return '/'
  }
}
