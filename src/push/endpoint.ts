// The checks follow inertiaui/notifications, MIT, © Protone Media B.V.
// (`Push::allowsEndpoint`, `Push::hostPattern` in `src/Push.php`, and
// `src/Http/Requests/SubscribePushRequest.php`).
import { decodeBase64Url, isP256Point } from './keys.js'

/** The longest endpoint stored (the reference's limit). */
export const MAX_ENDPOINT_LENGTH = 2048

/**
 * The latest expiration time stored, in milliseconds: the end of
 * 9999-12-30 in UTC, which a DATETIME column still holds in every zone.
 */
export const MAX_EXPIRATION_TIME = 253402214399999

/** Whether a host matches an entry of `push.hosts` (lowercase): exact, or `*.` for any subdomain. */
function matchesHost(host: string, pattern: string): boolean {
  if (!pattern.startsWith('*.')) return host === pattern
  const suffix = pattern.slice(1)
  if (!host.endsWith(suffix)) return false
  const sub = host.slice(0, -suffix.length)
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(sub)
}

/**
 * What is wrong with an endpoint, or `null`: it must be an `https` URL of
 * a push service in `hosts`, at most {@link MAX_ENDPOINT_LENGTH}
 * characters, without a user name or password, a port or a fragment, and
 * written as the URL parser writes it back (as browsers hand it), so the
 * URL stored is the very one the server calls later. The server calls no
 * other host, and only on the default port. The sender checks every stored
 * endpoint again with this before it calls it.
 */
export function endpointProblem(endpoint: unknown, hosts: string[]): string | null {
  if (typeof endpoint !== 'string' || endpoint === '') return 'the endpoint must be an https:// URL'
  if (endpoint.length > MAX_ENDPOINT_LENGTH) {
    return `the endpoint must be at most ${MAX_ENDPOINT_LENGTH} characters`
  }
  const url = URL.canParse(endpoint) ? new URL(endpoint) : null
  if (url === null || url.protocol !== 'https:') return 'the endpoint must be an https:// URL'
  if (url.username !== '' || url.password !== '') {
    return 'the endpoint must not carry a user name or a password'
  }
  if (url.href !== endpoint) return 'the endpoint must be a URL as the browser writes it'
  // A fragment gives a second row for one push resource (which `release`
  // misses); a port lets the server call an allowed host on any port.
  if (url.port !== '') return 'the endpoint must not name a port'
  if (endpoint.includes('#')) return 'the endpoint must not carry a fragment'
  if (!hosts.some((pattern) => matchesHost(url.hostname, pattern))) {
    return `the push service "${url.hostname}" is not in "push.hosts"`
  }
  return null
}

/** The browser's `p256dh` key as stored (URL-safe base64), or `null` when it is not a P-256 point. */
export function normalizedP256dh(value: unknown): string | null {
  const bytes = typeof value === 'string' ? decodeBase64Url(value) : null
  return bytes !== null && isP256Point(bytes) ? bytes.toString('base64url') : null
}

/** The browser's `auth` secret as stored (URL-safe base64), or `null` when it is not 16 bytes. */
export function normalizedAuth(value: unknown): string | null {
  const bytes = typeof value === 'string' ? decodeBase64Url(value) : null
  return bytes !== null && bytes.length === 16 ? bytes.toString('base64url') : null
}

/** Whether an expiration time is `null` or whole milliseconds a DATETIME column holds. */
export function isExpirationTime(value: unknown): value is number | null {
  return (
    value === null ||
    (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_EXPIRATION_TIME)
  )
}
