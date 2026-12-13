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
  if (document.cookie.split('; ').includes(`${TIME_ZONE_COOKIE}=${value}`)) return
  const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; secure' : ''
  document.cookie = `${TIME_ZONE_COOKIE}=${value}; path=/; max-age=${ONE_YEAR}; samesite=lax${secure}`
}
