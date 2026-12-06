import type { HttpContext } from '@adonisjs/core/http'
// `ctx.session`: the augmentation lives with the session middleware (a peer dependency).
import type {} from '@adonisjs/session/session_middleware'
import type { NextFn } from '@adonisjs/core/types/http'

import { TOASTS_HEADER, type ToastData } from '../wire.js'
import { translatorOf } from '../i18n.js'
import { previousToasts, toastFlashKey } from './flash.js'

// Re-exported for apps that import it from the middleware.
export { TOASTS_HEADER }

/**
 * The largest header value the middleware sends: proxies commonly refuse a
 * header block over 8 KB, which would lose far more than the toasts.
 */
export const MAX_TOASTS_HEADER_BYTES = 8192

const encode = (toasts: ToastData[]) =>
  Buffer.from(JSON.stringify(toasts), 'utf8').toString('base64')

/**
 * The newest toasts whose encoded list fits in the header, and the older
 * ones that did not.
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
 * server (fetch, `useHttp`, the inbox). A navigation, an `EventSource` or a
 * subresource never looks at them, so their toasts are kept for the next
 * page. In order:
 *
 * 1. `Accept: text/event-stream` never reads them.
 * 2. With `Sec-Fetch-Dest`: only `empty` (fetch and XHR) reads them.
 * 3. With only `Sec-Fetch-Mode`: `cors` and `same-origin` read them.
 * 4. Without either (plain http on a LAN, older browsers): `X-Requested-With`,
 *    then an `Accept` that prefers JSON to HTML.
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
 * middleware, so the flash is committed with the session.
 *
 * - A redirect has no page to show them, so they ride the session flash to
 *   the next request (`flashToasts` picks them up), together with toasts
 *   flashed by the previous request and not rendered yet.
 * - A non-Inertia request whose caller never reads headers, or whose headers
 *   were already sent, flashes them the same way.
 * - The answer to a non-Inertia request from code that reads headers gets
 *   them base64-encoded in a header, up to `MAX_TOASTS_HEADER_BYTES`: the
 *   newest fit, the older are flashed (dropped with a warning without a
 *   session). They are not flashed as well, so a toast never shows twice.
 * - An Inertia response that is not a page drops them, rather than showing
 *   them on some unrelated later page.
 * - An error that escapes the handler keeps them in the flash and is
 *   rethrown as is.
 */
export default class ToastMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    try {
      await next()
    } catch (error) {
      // An error that escapes the exception handler would lose the queued
      // toasts: keep them in the flash and rethrow.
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
    // Translated here, in this request's locale; the next one only passes them on.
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
      // Nobody would read the header, or it can no longer be set.
      if (!readsHeaders(request) || response.response.headersSent) return this.#flash(ctx)

      // Whatever the body, this caller reads headers.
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

    // Often an Inertia page rendered without `flashToasts` in `flash()`.
    ctx.logger.debug('adonis-inertia-notifications: toasts discarded, nothing could deliver them')
    queue.drain()
  }
}
