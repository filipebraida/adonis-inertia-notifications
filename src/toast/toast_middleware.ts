import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'

import { previousToasts, toastFlashKey } from './flash.js'

export const TOASTS_HEADER = 'X-Notifications-Toasts'

/**
 * Delivers the toasts nobody rendered. Register it after the session
 * middleware, so the flash below is committed with the session.
 *
 * - A redirect (or Inertia's 409 external redirect) has no page to show
 *   them, so they ride the session flash to the next request, where
 *   `flashToasts` picks them up. Toasts flashed by the previous request and
 *   not rendered yet go along, since flash messages only last one request
 *   and a redirect chain would otherwise lose them.
 * - A JSON response to a non-Inertia request (a fetch from the client) gets
 *   them in a header, base64 so any UTF-8 title survives as a header value.
 * - Anything else has no way to show them, and they are dropped rather than
 *   resurfacing on some unrelated later page.
 */
export default class ToastMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    await next()

    // Never let the toasts break the response they decorate.
    try {
      this.#deliver(ctx)
    } catch (error) {
      ctx.logger.error({ err: error }, 'adonis-inertia-notifications: failed to deliver toasts')
    }
  }

  #deliver(ctx: HttpContext) {
    const queue = ctx.toast
    const { request, response } = ctx
    const status = response.getStatus()
    const redirect =
      (status >= 300 && status < 400) ||
      (status === 409 && response.getHeader('X-Inertia-Location') !== undefined)

    if (redirect) {
      const toasts = [...previousToasts(ctx), ...queue.drain()]
      if (toasts.length === 0) return
      const session = (ctx as Partial<HttpContext>).session
      if (!session) {
        ctx.logger.debug('adonis-inertia-notifications: no session, toasts not flashed')
        return
      }
      session.flash(toastFlashKey(), toasts)
      return
    }

    if (queue.isEmpty()) return

    if (!request.header('X-Inertia') && this.#isJson(ctx)) {
      const json = JSON.stringify(queue.drain())
      response.header(TOASTS_HEADER, Buffer.from(json, 'utf8').toString('base64'))
      return
    }

    // Usually an Inertia page rendered without `flashToasts` in the
    // middleware's `flash()`, which is worth spotting when debugging.
    ctx.logger.debug('adonis-inertia-notifications: toasts discarded, nothing could deliver them')
    queue.drain()
  }

  #isJson(ctx: HttpContext): boolean {
    const type = ctx.response.getHeader('Content-Type')
    if (typeof type === 'string' && type.includes('application/json')) return true

    // The content type of a returned value is only set when the body is
    // written, after this middleware, so the body is checked with the same
    // rule the response serializer uses: any object except bytes, RegExp
    // and Date goes out as JSON (models, paginators and DTOs included).
    const body: unknown = ctx.response.content?.[0]
    return (
      body !== null &&
      typeof body === 'object' &&
      !(body instanceof Uint8Array) &&
      !(body instanceof RegExp) &&
      !(body instanceof Date)
    )
  }
}
