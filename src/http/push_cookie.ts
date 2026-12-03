import type { HttpContext } from '@adonisjs/core/http'

import { clearDeviceCookie, deviceCookieOf, PUSH_DEVICE_COOKIE } from '../push/push_manager.js'

/**
 * The endpoint hash this browser's device cookie holds, or `null`: a
 * cookie the app did not sign, or that holds anything but a hash, counts
 * as none.
 */
export const deviceHashOf: (ctx: HttpContext) => string | null = deviceCookieOf

/** Forgets this browser's subscription. */
export const forgetDevice: (ctx: HttpContext) => void = clearDeviceCookie

/** One year, in seconds. */
const ONE_YEAR = 365 * 24 * 60 * 60

/** Remembers this browser's subscription: a signed, `httpOnly`, `sameSite: lax` cookie for a year. */
export function rememberDevice(ctx: HttpContext, hash: string): void {
  ctx.response.cookie(PUSH_DEVICE_COOKIE, hash, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: ONE_YEAR,
  })
}

/**
 * The origin the browser is on, for the absolute link of its pushes: the
 * `Origin` header a browser sends with a `fetch` POST, else the request's
 * own protocol and host.
 */
export function originOf(ctx: HttpContext): string {
  const header = ctx.request.header('origin')
  if (typeof header === 'string' && /^https?:\/\//.test(header) && URL.canParse(header)) {
    const origin = new URL(header).origin
    if (origin !== 'null') return origin
  }
  return `${ctx.request.protocol()}://${ctx.request.host()}`
}
