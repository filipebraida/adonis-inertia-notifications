import { InboxHttp } from './http.js'
import { createInboxApi } from './inbox_store.js'
import type { InertiaBindings } from './inertia.js'
import { getNotificationsClient } from './active_client.js'
import type { NotificationsClient } from './parts.js'
import { createPreferencesStore } from './preferences_store.js'
import { createPushStore } from './push_store.js'
import { createToastApi } from './toast_store.js'

/** What a component reading the stores throws in a browser before `initNotifications`. */
export const MISSING_INIT =
  '[adonis-inertia-notifications] call initNotifications() before createInertiaApp'

/** What a hook needs from a client: its stores and the bindings `runAction` visits through. */
export type ClientStores = Required<
  Pick<NotificationsClient, 'inbox' | 'toast' | 'bindings' | 'preferences' | 'push'>
>

/** Whether the client has every store a hook reads. */
function hasStores(client: NotificationsClient): client is NotificationsClient & ClientStores {
  return !!(client.inbox && client.toast && client.preferences && client.push)
}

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
 * The stores a hook reads. The caller keeps the result in a ref and passes
 * it back as `held`, so a component still mounted when its client is
 * destroyed keeps the last state instead of throwing. With no client at
 * all it throws in the browser (a setup mistake) and falls back to inert
 * stores on the server.
 */
export function resolveClientStores(held: ClientStores | null): ClientStores {
  const client = getNotificationsClient()
  if (client && hasStores(client)) return client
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
      push: createPushStore({ http, inbox }),
    }
  }
  return detached
}
