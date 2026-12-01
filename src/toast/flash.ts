import type { HttpContext } from '@adonisjs/core/http'

import type { Translator } from '../inbox/serializer.js'
import { activeConfig } from '../registry.js'
import type { ToastData } from './toast.js'

/**
 * Same synchronous lookup as `shareInbox`: Inertia's `flash(ctx)` and the
 * middleware cannot await the container, so the key comes from the config
 * the provider registered, falling back to the default. Read through the
 * registry so the toast middleware never loads the inbox routes.
 */
export function toastFlashKey(): string {
  return activeConfig().flashKey
}

/**
 * The request's `ctx.i18n`, which only exists when the app installed
 * @adonisjs/i18n, so it is read loosely like the inbox does.
 */
export function toastTranslator(ctx: HttpContext): Translator {
  return (ctx as { i18n?: Translator }).i18n ?? null
}

/**
 * Requests whose flashed toasts were already handed to a page. A redirect
 * issued after that render must not carry them a second time.
 */
const consumed = new WeakSet<HttpContext>()

/**
 * Toasts flashed by the previous request that no page has shown yet. Read
 * loosely: a page rendered outside the session middleware (an early error
 * page) has no session.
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
 * Merges, in this order, the toasts flashed by the previous request (a
 * redirect, already translated when they were flashed) and the ones queued
 * in this one, translated now with `ctx.i18n`. Draining the queue here is
 * what keeps the middleware from flashing them again after the render, so
 * a toast shows exactly once.
 *
 * Typed like `shareInbox`: an app that sets `flashKey` names it,
 * `flashToasts<'alerts'>(ctx)`.
 */
export function flashToasts<Key extends string = 'notifications'>(
  ctx: HttpContext
): { [K in Key]?: { toasts: ToastData[] } } {
  const key = toastFlashKey()
  const toasts: ToastData[] = [
    ...previousToasts(ctx),
    ...((ctx as Partial<HttpContext>).toast?.drain(toastTranslator(ctx)) ?? []),
  ]
  consumed.add(ctx)
  return (toasts.length > 0 ? { [key]: { toasts } } : {}) as {
    [K in Key]?: { toasts: ToastData[] }
  }
}
