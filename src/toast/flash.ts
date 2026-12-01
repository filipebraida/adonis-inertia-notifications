import type { HttpContext } from '@adonisjs/core/http'

import { sharedManager } from '../http/shared_props.js'
import type { ToastData } from './toast.js'

/**
 * Same synchronous lookup as `shareInbox`: Inertia's `flash(ctx)` and the
 * middleware cannot await the container, so the key comes from the manager
 * the provider registered, falling back to the default.
 */
export function toastFlashKey(): string {
  return sharedManager()?.config.flashKey ?? 'notifications'
}

/**
 * Toasts for the page being rendered, for the app's InertiaMiddleware:
 *
 *   flash(ctx) { return { ...flashToasts(ctx) } }
 *
 * Merges, in this order, the toasts flashed by the previous request (a
 * redirect) and the ones queued in this one. Draining the queue here is
 * what keeps the middleware from flashing them again after the render, so
 * a toast shows exactly once.
 */
export function flashToasts(ctx: HttpContext): Record<string, { toasts: ToastData[] }> | {} {
  const key = toastFlashKey()
  // Read loosely: a page rendered outside the session middleware (an early
  // error page) has neither a session nor, in theory, the toast queue.
  const session = (ctx as Partial<HttpContext>).session
  const previous: unknown = session?.flashMessages.get(key)
  const toasts: ToastData[] = [
    ...(Array.isArray(previous) ? (previous as ToastData[]) : []),
    ...((ctx as Partial<HttpContext>).toast?.drain() ?? []),
  ]
  return toasts.length > 0 ? { [key]: { toasts } } : {}
}
