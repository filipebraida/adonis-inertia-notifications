import type { HttpContext } from '@adonisjs/core/http'

import { asEndpointHash, PUSH_DEVICE_COOKIE } from '../push/push_manager.js'

/** One year, in seconds. */
const ONE_YEAR = 365 * 24 * 60 * 60

/**
 * The endpoint hash this browser's device cookie holds, or `null`: a
 * cookie the app did not sign, or that holds anything but a hash, counts
 * as none.
 */
export function deviceHashOf(ctx: HttpContext): string | null {
  try {
    return asEndpointHash(ctx.request.cookie(PUSH_DEVICE_COOKIE))
  } catch {
    // A partial context (an error page) may have no cookie parser.
    return null
  }
}

/** Remembers this browser's subscription: a signed, `httpOnly`, `sameSite: lax` cookie for a year. */
export function rememberDevice(ctx: HttpContext, hash: string): void {
  ctx.response.cookie(PUSH_DEVICE_COOKIE, hash, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: ONE_YEAR,
  })
}

/** Forgets this browser's subscription. */
export function forgetDevice(ctx: HttpContext): void {
  ctx.response.clearCookie(PUSH_DEVICE_COOKIE, { httpOnly: true, sameSite: 'lax' })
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
