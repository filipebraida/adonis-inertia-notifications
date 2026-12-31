import { TIME_ZONE_COOKIE } from '../../wire.js'

/** One year, in seconds. */
const ONE_YEAR = 365 * 24 * 60 * 60

/**
 * Writes the browser's time zone to the cookie the server reads, when it is
 * not there already, so the next server render shows the times as here.
 */
export function rememberTimeZone(): void {
  if (typeof document === 'undefined') return
  let zone: string | undefined
  try {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return
  }
  if (!zone) return
  const value = encodeURIComponent(zone)
  const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; secure' : ''
  try {
    if (document.cookie.split('; ').includes(`${TIME_ZONE_COOKIE}=${value}`)) return
    document.cookie = `${TIME_ZONE_COOKIE}=${value}; path=/; max-age=${ONE_YEAR}; samesite=lax${secure}`
  } catch {
    // A sandboxed iframe refuses cookies: the server renders as on a first visit.
  }
}
