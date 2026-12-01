import { http, router } from '@inertiajs/react'

import type { ActionData } from '../../wire.js'
import {
  createInertiaBindings,
  getNotificationsClient,
  initNotifications as initCore,
  runAction as runActionWith,
  type InitOptions,
  type NotificationsClient,
  type ToastApi,
} from '../core/index.js'

export { transmitAdapter, getNotificationsClient } from '../core/index.js'
export type {
  InboxFilter,
  InboxState,
  InitOptions,
  NotificationsClient,
  RealtimeAdapter,
  ToastApi,
} from '../core/index.js'
export type { ToastOptions } from '../core/toast_store.js'
export type { ActionData, InboxCounts, InboxItem, ToastData } from '../../wire.js'
export { useNotifications } from './use_notifications.js'
export type { InboxActions } from './use_notifications.js'
export { useToasts } from './use_toasts.js'
export type { ToastActions } from './use_toasts.js'

/**
 * Starts the notifications client on Inertia's own router and http client
 * (re-exported by @inertiajs/react, so the app needs no extra package).
 * Call it before `createInertiaApp`, or the first page's props are missed.
 */
export function initNotifications(opts?: InitOptions): NotificationsClient {
  return initCore(createInertiaBindings(router, http), opts)
}

let warnedToast = false
let warnedAction = false

/** Calls `fn` on the active client, or warns once and returns `fallback`. */
function viaClient<T>(fn: (api: ToastApi) => T, fallback: T): T {
  const client = getNotificationsClient()
  if (client) return fn(client.toast)
  if (!warnedToast) {
    warnedToast = true
    console.warn('[adonis-inertia-notifications] toast called before initNotifications(); ignored')
  }
  return fallback
}

/**
 * Runs a notification or toast action (Inertia visit, external link or DOM
 * event) through the active client, for code outside components. Before
 * `initNotifications` there is no router to visit with, so the call is
 * dropped with one warning.
 */
export function runAction(action: ActionData): void {
  const client = getNotificationsClient()
  if (client) return runActionWith(action, client.bindings)
  if (!warnedAction) {
    warnedAction = true
    console.warn(
      '[adonis-inertia-notifications] runAction called before initNotifications(); ignored'
    )
  }
}

/**
 * Shows toasts from anywhere (event handlers, plain modules) through the
 * active client. Before `initNotifications` there is nowhere to show them,
 * so calls are dropped and the ids returned are empty.
 */
export const toast: Pick<ToastApi, 'show' | 'success' | 'info' | 'warning' | 'error' | 'dismiss'> =
  {
    show: (t) => viaClient((api) => api.show(t), ''),
    success: (title, opts) => viaClient((api) => api.success(title, opts), ''),
    info: (title, opts) => viaClient((api) => api.info(title, opts), ''),
    warning: (title, opts) => viaClient((api) => api.warning(title, opts), ''),
    error: (title, opts) => viaClient((api) => api.error(title, opts), ''),
    dismiss: (id) => viaClient((api) => api.dismiss(id), undefined),
  }
