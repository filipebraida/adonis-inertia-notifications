import {
  createInboxApi,
  createToastApi,
  getNotificationsClient,
  InboxHttp,
  type InboxApi,
  type InertiaBindings,
  type ToastApi,
} from '../core/index.js'

const MISSING_INIT =
  '[adonis-inertia-notifications] call initNotifications() before createInertiaApp'

/** Stands in during a server render without a client; nothing is ever sent through it. */
const detachedBindings: InertiaBindings = {
  onFlash: () => () => {},
  onPage: () => () => {},
  onHttpResponse: () => () => {},
  visit: () => {},
  request: () => Promise.reject(new Error(MISSING_INIT)),
}

let detached: { inbox: InboxApi; toast: ToastApi } | null = null

/**
 * The client the hooks read. In the browser a missing client is a setup
 * mistake worth failing loudly on. On the server, where the app may render
 * without ever calling `initNotifications`, the hooks fall back to inert
 * stores whose server snapshots are the same frozen empty states.
 */
export function useClientStores(): { inbox: InboxApi; toast: ToastApi } {
  const client = getNotificationsClient()
  if (client) return client
  if (typeof window !== 'undefined') throw new Error(MISSING_INIT)
  detached ??= {
    inbox: createInboxApi(new InboxHttp(detachedBindings, { baseUrl: () => '', uid: () => null })),
    toast: createToastApi(),
  }
  return detached
}
