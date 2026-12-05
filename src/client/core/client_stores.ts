import { InboxHttp } from './http.js'
import { createInboxApi } from './inbox_store.js'
import type { InertiaBindings } from './inertia.js'
import { getNotificationsClient, type NotificationsClient } from './init.js'
import { createPreferencesStore } from './preferences_store.js'
import { createPushStore } from './push_store.js'
import { createToastApi } from './toast_store.js'

/** What a component reading the stores throws in a browser before `initNotifications`. */
export const MISSING_INIT =
  '[adonis-inertia-notifications] call initNotifications() before createInertiaApp'

/** What a hook needs from a client: its stores and the bindings `runAction` visits through. */
export type ClientStores = Pick<
  NotificationsClient,
  'inbox' | 'toast' | 'bindings' | 'preferences' | 'push'
>

/** Stands in during a server render without a client; nothing is ever sent through it. */
const detachedBindings: InertiaBindings = {
  onFlash: () => () => {},
  onPage: () => () => {},
  onHttpResponse: () => () => {},
  onHttpException: () => () => {},
  onRequestFailure: () => () => {},
  visit: () => {},
  request: () => Promise.reject(new Error(MISSING_INIT)),
}

let detached: ClientStores | null = null

/**
 * The stores a hook reads. Not a hook itself: the caller keeps the result
 * in a ref and passes it back as `held`.
 *
 * The active client wins. Once a hook has resolved a client it keeps it
 * when that client is destroyed, so a component still mounted at
 * `destroy()` (HMR, tests, teardown) renders the last state instead of
 * throwing. A hook that never had a client fails loudly in the browser,
 * since that is a setup mistake. On the server, where the app may render
 * without ever calling `initNotifications`, it falls back to inert stores
 * whose server snapshots are the same frozen empty states.
 */
export function resolveClientStores(held: ClientStores | null): ClientStores {
  const client = getNotificationsClient()
  if (client) return client
  if (held) return held
  if (typeof window !== 'undefined') throw new Error(MISSING_INIT)
  if (!detached) {
    const http = new InboxHttp(detachedBindings, { baseUrl: () => '', uid: () => null })
    const inbox = createInboxApi(http)
    detached = {
      inbox,
      toast: createToastApi(),
      bindings: detachedBindings,
      preferences: createPreferencesStore(http, { url: () => '' }),
      // Never given a page: it stays idle.
      push: createPushStore({ http, inbox }),
    }
  }
  return detached
}
