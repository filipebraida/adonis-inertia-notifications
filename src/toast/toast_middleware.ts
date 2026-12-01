import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'

import { toastFlashKey } from './flash.js'

export const TOASTS_HEADER = 'X-Notifications-Toasts'

/**
 * Delivers the toasts nobody rendered. Register it after the session
 * middleware, so the flash below is committed with the session.
 *
 * - A redirect (or Inertia's 409 external redirect) has no page to show
 *   them, so they ride the session flash to the next request, where
 *   `flashToasts` picks them up.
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
    if (queue.isEmpty()) return

    const { request, response } = ctx
    const status = response.getStatus()
    const redirect =
      (status >= 300 && status < 400) ||
      (status === 409 && response.getHeader('X-Inertia-Location') !== undefined)

    if (redirect) {
      const session = (ctx as Partial<HttpContext>).session
      if (!session) {
        ctx.logger.debug('adonis-inertia-notifications: no session, toasts not flashed')
        queue.drain()
        return
      }
      session.flash(toastFlashKey(), queue.drain())
      return
    }

    if (!request.header('X-Inertia') && this.#isJson(ctx)) {
      const json = JSON.stringify(queue.drain())
      response.header(TOASTS_HEADER, Buffer.from(json, 'utf8').toString('base64'))
      return
    }

    queue.drain()
  }

  #isJson(ctx: HttpContext): boolean {
    const type = ctx.response.getHeader('Content-Type')
    if (typeof type === 'string' && type.includes('application/json')) return true

    // The content type of a returned object is only set when the body is
    // written, after this middleware, so the body itself is checked.
    const body = ctx.response.content?.[0]
    if (Array.isArray(body)) return true
    if (body === null || typeof body !== 'object') return false
    const proto = Object.getPrototypeOf(body)
    return proto === Object.prototype || proto === null
  }
}
