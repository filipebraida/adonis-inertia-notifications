import type { HttpContext } from '@adonisjs/core/http'
// `ctx.session`: the augmentation lives with the session middleware (a peer dependency).
import type {} from '@adonisjs/session/session_middleware'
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
 * they were queued, and the older ones that did not fit.
 */
function fitHeader(toasts: ToastData[]): { value: string; rest: ToastData[] } {
  const kept: ToastData[] = []
  let value = encode(kept)
  let index = toasts.length - 1
  for (; index >= 0; index--) {
    const next = encode([toasts[index], ...kept])
    if (next.length > MAX_TOASTS_HEADER_BYTES) break
    kept.unshift(toasts[index])
    value = next
  }
  return { value, rest: toasts.slice(0, index + 1) }
}

/** One toast per id, the later one winning (a toast with an explicit id replaces the earlier). */
function uniqueById(toasts: ToastData[]): ToastData[] {
  const byId = new Map<string, ToastData>()
  for (const toast of toasts) {
    byId.delete(toast.id)
    byId.set(toast.id, toast)
  }
  return [...byId.values()]
}

/**
 * Whether the caller can read the response's headers: code that called the
 * server (fetch, `useHttp`, the inbox) and handles the answer. A navigation
 * (a link, a form, the address bar, a download), an `EventSource` (the
 * Transmit stream) and a subresource (an image, a script, a font…) never
 * look at them, so their toasts are kept for the next page. In order:
 *
 * 1. `Accept: text/event-stream` (an `EventSource`) never reads them.
 * 2. With `Sec-Fetch-Dest` (every current browser, on https and
 *    localhost): only `empty`, the destination of fetch and XHR, reads them.
 * 3. With only `Sec-Fetch-Mode`: `cors` and `same-origin` read them;
 *    `navigate` and `no-cors` (subresources) do not.
 * 4. Without them (plain http on a LAN address, older browsers, other
 *    clients): `X-Requested-With` (Inertia's clients, jQuery) reads them,
 *    then an `Accept` that prefers JSON to HTML. Anything else, no `Accept`
 *    and a bare `* / *` included, does not.
 */
export function readsHeaders(request: HttpContext['request']): boolean {
  const accept = request.header('accept')
  if (accept?.includes('text/event-stream')) return false
  const dest = request.header('sec-fetch-dest')
  if (dest) return dest === 'empty'
  const mode = request.header('sec-fetch-mode')
  if (mode) return mode === 'cors' || mode === 'same-origin'
  if (request.header('x-requested-with')) return true
  if (!accept) return false
  return request.accepts(['html', 'json']) === 'json'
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
 * - A non-Inertia request whose caller never reads the headers (a
 *   navigation to a download or a plain page, an `EventSource`, an image or
 *   another subresource; see `readsHeaders`) cannot show them either: they
 *   are flashed like a redirect's, for the next Inertia page. So are they
 *   when the response's headers were already sent (a stream).
 * - The answer to a non-Inertia request from code that reads the headers (a
 *   fetch or `useHttp` call answered with JSON, a 204, text, a file…) gets
 *   them in a header, base64
 *   so any UTF-8 title survives as a header value, together with the ones
 *   the previous request flashed and no page showed yet (a poll landing
 *   right after a redirect). They are not flashed as well, so a toast never
 *   shows twice. The header is kept under `MAX_TOASTS_HEADER_BYTES`: the
 *   newest toasts that fit are sent, and the older ones are flashed for the
 *   next page (dropped, with a warning, only without a session).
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
    this.#flashList(
      ctx,
      uniqueById([...previousToasts(ctx), ...ctx.toast.drain(translatorOf(ctx))])
    )
  }

  #flashList(ctx: HttpContext, toasts: ToastData[]) {
    if (toasts.length === 0) return
    const session = (ctx as Partial<HttpContext>).session
    if (!session) {
      ctx.logger.warn(
        `adonis-inertia-notifications: no session, ${toasts.length} toast(s) could not be kept for the next page`
      )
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

    if (!request.header('X-Inertia')) {
      // Nobody would read the header (a navigation, a stream, a subresource),
      // or it can no longer be set: keep them for the next page.
      if (!readsHeaders(request) || response.response.headersSent) return this.#flash(ctx)

      // Whatever the body (JSON, none, text, a file), the caller reads
      // headers: `fromHeaders()` for a fetch, the http client on its own.
      const toasts = uniqueById([...previousToasts(ctx), ...queue.drain(translatorOf(ctx))])
      if (toasts.length === 0) return
      const { value, rest } = fitHeader(toasts)
      if (rest.length > 0) {
        ctx.logger.debug(
          `adonis-inertia-notifications: ${rest.length} toast(s) over the ${MAX_TOASTS_HEADER_BYTES}-byte header kept for the next page`
        )
        this.#flashList(ctx, rest)
      }
      if (rest.length < toasts.length) response.header(TOASTS_HEADER, value)
      return
    }

    if (queue.isEmpty()) return

    // Usually an Inertia page rendered without `flashToasts` in the
    // middleware's `flash()`, which is worth spotting when debugging.
    ctx.logger.debug('adonis-inertia-notifications: toasts discarded, nothing could deliver them')
    queue.drain()
  }
}
