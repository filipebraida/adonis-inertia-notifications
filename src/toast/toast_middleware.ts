import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'

import { TOASTS_HEADER, type ToastData } from '../wire.js'
import { translatorOf } from '../i18n.js'
import { previousToasts, toastFlashKey } from './flash.js'

// Kept here too, where it was first exported.
export { TOASTS_HEADER }

/**
 * The largest header value the middleware sends. Servers and proxies
 * commonly refuse a header block over 8 KB (nginx and Node's defaults are
 * 8 or 16 KB for all headers together), and a response refused there loses
 * far more than its toasts.
 */
export const MAX_TOASTS_HEADER_BYTES = 8192

const encode = (toasts: ToastData[]) =>
  Buffer.from(JSON.stringify(toasts), 'utf8').toString('base64')

/**
 * The newest toasts whose encoded list fits in the header, in the order
 * they were queued, and how many were left out.
 */
function fitHeader(toasts: ToastData[]): { value: string; dropped: number } {
  const kept: ToastData[] = []
  let value = encode(kept)
  for (let index = toasts.length - 1; index >= 0; index--) {
    const next = encode([toasts[index], ...kept])
    if (next.length > MAX_TOASTS_HEADER_BYTES) break
    kept.unshift(toasts[index])
    value = next
  }
  return { value, dropped: toasts.length - kept.length }
}

/**
 * Delivers the toasts nobody rendered. Register it after the session
 * middleware, so the flash below is committed with the session.
 *
 * - A redirect (or Inertia's 409 external redirect) has no page to show
 *   them, so they ride the session flash to the next request, where
 *   `flashToasts` picks them up. Toasts flashed by the previous request and
 *   not rendered yet go along, since flash messages only last one request
 *   and a redirect chain would otherwise lose them.
 * - Any other response to a non-Inertia request (a fetch or `useHttp` call
 *   answered with JSON, a 204, text, a file…) gets them in a header, base64
 *   so any UTF-8 title survives as a header value. They are not flashed as
 *   well, so a toast never shows twice. The header is kept under
 *   `MAX_TOASTS_HEADER_BYTES`: the newest toasts that fit are sent, and the
 *   rest are dropped with a warning in the log.
 * - An Inertia response that is not a page has no way to show them, and
 *   they are dropped rather than resurfacing on some unrelated later page.
 * - An error that escapes the handler keeps them in the flash, like a
 *   redirect, and is rethrown as is.
 */
export default class ToastMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    try {
      await next()
    } catch (error) {
      // AdonisJS usually turns a handler's error into a response before it
      // reaches here, but an error that escapes (a failing exception
      // handler, a middleware outside the router's error handling) would
      // otherwise lose the toasts flashed by the previous request and those
      // queued in this one. They are kept in the flash in case the session
      // is still committed, and the original error goes on untouched.
      this.#safely(ctx, () => this.#flash(ctx))
      throw error
    }

    this.#safely(ctx, () => this.#deliver(ctx))
  }

  /** Never let the toasts break the response (or hide the error) they decorate. */
  #safely(ctx: HttpContext, deliver: () => void) {
    try {
      deliver()
    } catch (error) {
      ctx.logger.error({ err: error }, 'adonis-inertia-notifications: failed to deliver toasts')
    }
  }

  /** Carries the undelivered toasts to the next request through the session flash. */
  #flash(ctx: HttpContext) {
    // Translated now, in this request's locale: the next request only
    // passes the flashed data along.
    const toasts = [...previousToasts(ctx), ...ctx.toast.drain(translatorOf(ctx))]
    if (toasts.length === 0) return
    const session = (ctx as Partial<HttpContext>).session
    if (!session) {
      ctx.logger.debug('adonis-inertia-notifications: no session, toasts not flashed')
      return
    }
    session.flash(toastFlashKey(), toasts)
  }

  #deliver(ctx: HttpContext) {
    const queue = ctx.toast
    const { request, response } = ctx
    const status = response.getStatus()
    const redirect =
      (status >= 300 && status < 400) ||
      (status === 409 && response.getHeader('X-Inertia-Location') !== undefined)

    if (redirect) return this.#flash(ctx)

    if (queue.isEmpty()) return

    if (!request.header('X-Inertia')) {
      // Whatever the body (JSON, none, text, a file), the caller reads
      // headers: `fromHeaders()` for a fetch, the http client on its own.
      const { value, dropped } = fitHeader(queue.drain(translatorOf(ctx)))
      if (dropped > 0) {
        ctx.logger.warn(
          `adonis-inertia-notifications: ${dropped} toast(s) dropped, the header would exceed ${MAX_TOASTS_HEADER_BYTES} bytes`
        )
      }
      response.header(TOASTS_HEADER, value)
      return
    }

    // Usually an Inertia page rendered without `flashToasts` in the
    // middleware's `flash()`, which is worth spotting when debugging.
    ctx.logger.debug('adonis-inertia-notifications: toasts discarded, nothing could deliver them')
    queue.drain()
  }
}
