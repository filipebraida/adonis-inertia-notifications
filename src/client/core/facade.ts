// The `toast` function and the one-argument `runAction` every framework
// entry exports: a facade over the active client (`getNotificationsClient`)
// for code outside components. One module, so an app that loads two entries
// gets one object and one "before initNotifications" warning per process.
import type { ActionData } from '../../wire.js'
import { runAction as runActionWith } from './actions.js'
import { getNotificationsClient } from './init.js'
import type {
  ActionClick,
  PromiseMessages,
  PromiseToast,
  ToastApi,
  ToastCloseReason,
  ToastOptions,
  ToastUpdate,
  TrackMessages,
  TrackVisitOptions,
  VisitCallbacks,
} from './toast_store.js'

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
 * dropped with one warning. The one-argument form of `runAction`: the
 * framework entries export it under that name.
 */
export function runActiveAction(action: ActionData): void {
  const client = getNotificationsClient()
  if (client) {
    runActionWith(action, client.bindings)
    return
  }
  if (!warnedAction) {
    warnedAction = true
    console.warn(
      '[adonis-inertia-notifications] runAction called before initNotifications(); ignored'
    )
  }
}

/** The `toast` function: `toast(title, opts?)` shows an info toast; the methods are the client's. */
export type ToastFunction = ((title: string, opts?: ToastOptions) => string) &
  Omit<ToastApi, 'store' | 'clear' | 'destroy' | 'configure'>

const noop = () => {}

/**
 * Shows toasts from anywhere (event handlers, plain modules) through the
 * active client. Before `initNotifications` there is nowhere to show them,
 * so calls are dropped (with one warning) and the ids returned are empty;
 * `promise` and `track` still run the work and the visit's own callbacks.
 */
export const toast: ToastFunction = Object.assign(
  (title: string, opts?: ToastOptions) => viaClient((api) => api.show(title, opts), ''),
  {
    show: (title: string, opts?: ToastOptions) => viaClient((api) => api.show(title, opts), ''),
    default: (title: string, opts?: Omit<ToastOptions, 'type'>) =>
      viaClient((api) => api.default(title, opts), ''),
    info: (title: string, opts?: Omit<ToastOptions, 'type'>) =>
      viaClient((api) => api.info(title, opts), ''),
    success: (title: string, opts?: Omit<ToastOptions, 'type'>) =>
      viaClient((api) => api.success(title, opts), ''),
    warning: (title: string, opts?: Omit<ToastOptions, 'type'>) =>
      viaClient((api) => api.warning(title, opts), ''),
    error: (title: string, opts?: Omit<ToastOptions, 'type'>) =>
      viaClient((api) => api.error(title, opts), ''),
    loading: (title: string, opts?: Omit<ToastOptions, 'type'>) =>
      viaClient((api) => api.loading(title, opts), ''),
    update: (id: string, patch: ToastUpdate) =>
      viaClient((api) => api.update(id, patch), undefined),
    dismiss: (id?: string, reason?: ToastCloseReason) =>
      viaClient((api) => api.dismiss(id, reason), undefined),
    promise<T>(p: Promise<T> | (() => Promise<T>), msgs: PromiseMessages<T>): PromiseToast<T> {
      const client = getNotificationsClient()
      if (client) return client.toast.promise(p, msgs)
      viaClient(noop, undefined)
      let result: Promise<T>
      try {
        result = Promise.resolve(typeof p === 'function' ? p() : p)
      } catch (reason) {
        result = Promise.reject(reason)
      }
      result.catch(() => {})
      return { id: '', unwrap: () => result }
    },
    track<V extends TrackVisitOptions = Record<never, never>>(
      msgs: TrackMessages,
      visit?: V
    ): V & VisitCallbacks {
      const client = getNotificationsClient()
      if (client) return client.toast.track(msgs, visit)
      viaClient(noop, undefined)
      const own = (visit ?? {}) as Partial<VisitCallbacks>
      return {
        ...(visit as V),
        onStart: (e: unknown) => own.onStart?.(e),
        onProgress: (e: unknown) => own.onProgress?.(e),
        onSuccess: (e: unknown) => own.onSuccess?.(e),
        onError: (e: unknown) => own.onError?.(e),
        onFinish: (e: unknown) => own.onFinish?.(e),
      }
    },
    fromHeaders: (headers: Headers | Record<string, string>) =>
      viaClient((api) => api.fromHeaders(headers), undefined),
    pause: (id?: string, reason?: string) => viaClient((api) => api.pause(id, reason), undefined),
    resume: (id?: string, reason?: string) => viaClient((api) => api.resume(id, reason), undefined),
    timer: (id: string) => viaClient((api) => api.timer(id), null),
    runAction: (id: string, index: number, event?: ActionClick) =>
      viaClient((api) => api.runAction(id, index, event), undefined),
  }
)
