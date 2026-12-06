import type { HttpContext } from '@adonisjs/core/http'
// `ctx.session`: the augmentation lives with the session middleware (a peer dependency).
import type {} from '@adonisjs/session/session_middleware'

import { translatorOf } from '../i18n.js'
import { activeConfig } from '../registry.js'
import type { ToastData } from './toast.js'

/**
 * Same synchronous lookup as `shareInbox`: the key comes from the registered
 * config, falling back to the default.
 */
export function toastFlashKey(): string {
  return activeConfig().flashKey
}

/**
 * Requests whose flashed toasts were already handed to a page, so a redirect
 * issued after that render does not carry them again.
 */
const consumed = new WeakSet<HttpContext>()

/**
 * Toasts flashed by the previous request that no page has shown yet. Read
 * loosely: an early error page has no session.
 */
export function previousToasts(ctx: HttpContext): ToastData[] {
  if (consumed.has(ctx)) return []
  const previous: unknown = (ctx as Partial<HttpContext>).session?.flashMessages.get(
    toastFlashKey()
  )
  return Array.isArray(previous) ? (previous as ToastData[]) : []
}

/**
 * Toasts for the page being rendered, for the app's InertiaMiddleware:
 *
 *   flash(ctx) { return { ...flashToasts(ctx) } }
 *
 * Merges the toasts flashed by the previous request (already translated)
 * and the ones queued in this one (translated with `ctx.i18n`). Draining the
 * queue here keeps the middleware from flashing them again, so a toast
 * shows once.
 *
 * Typed like `shareInbox`: `flashToasts<'alerts'>(ctx)` for a custom
 * `flashKey`.
 */
export function flashToasts<Key extends string = 'notifications'>(
  ctx: HttpContext
): { [K in Key]?: { toasts: ToastData[] } } {
  const key = toastFlashKey()
  const toasts: ToastData[] = [
    ...previousToasts(ctx),
    ...((ctx as Partial<HttpContext>).toast?.drain(translatorOf(ctx)) ?? []),
  ]
  consumed.add(ctx)
  return (toasts.length > 0 ? { [key]: { toasts } } : {}) as {
    [K in Key]?: { toasts: ToastData[] }
  }
}
