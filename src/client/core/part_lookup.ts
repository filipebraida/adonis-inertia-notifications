// How a component finds the part it reads. Framework-free: the React hooks
// and Vue's `useClient` both go through it.
import { getNotificationsClient } from './active_client.js'
import type { InboxCountsApi } from './inbox_counts.js'
import type { InboxItemsApi } from './inbox_items.js'
import type { InboxApi } from './inbox_store.js'
import type { InertiaBindings } from './inertia.js'
import {
  askedFor,
  entryOf,
  type NotificationsClient,
  type NotificationsPart,
  type PartName,
} from './parts.js'
import type { PreferencesStore } from './preferences_store.js'
import type { PushStore } from './push_store.js'
import type { ToastApi } from './toast_store.js'

const LOG_PREFIX = '[adonis-inertia-notifications]'

/** What a component reading a part throws in a browser before `initNotifications`. */
export const MISSING_INIT = `${LOG_PREFIX} call initNotifications() before createInertiaApp`

/** The parts a component can read, as the client exposes them. */
export interface ClientParts {
  toasts: ToastApi
  counts: InboxCountsApi
  item: InboxItemsApi
  inbox: InboxApi
  preferences: PreferencesStore
  push: PushStore
}

export type ClientPartName = keyof ClientParts

const FIELDS: { [K in ClientPartName]: keyof NotificationsClient } = {
  toasts: 'toast',
  counts: 'counts',
  item: 'item',
  inbox: 'inbox',
  preferences: 'preferences',
  push: 'push',
}

/** What a component throws when the client lacks the part it reads. */
export function missingPart(component: string, name: PartName): string {
  return `${LOG_PREFIX} ${component} needs the "${name}" part: add ${name}() from '${entryOf(name)}'`
}

/** Stands in during a server render without a client; nothing is ever sent through it. */
export const detachedBindings: InertiaBindings = {
  onFlash: () => () => {},
  onPage: () => () => {},
  onHttpResponse: () => () => {},
  onHttpException: () => () => {},
  onRequestFailure: () => () => {},
  visit: () => {},
  request: () => Promise.reject(new Error(MISSING_INIT)),
}

/**
 * The `name` part of the active client. The caller keeps the result and
 * passes it back as `held`, so a component still mounted when its client is
 * destroyed keeps the last part instead of throwing.
 *
 * A client made without the part starts it with `start`, when the caller
 * brings one: the components of the lists and of the preferences do, so a
 * page that shows them needs no part of its own.
 *
 * In the browser it throws: before `initNotifications`, or when the client
 * lacks the part and there is no `start`. On the server it returns
 * `inert()`, a copy of that part alone that never sends anything: the
 * caller brings it, so this module pulls in no store.
 */
export function usePart<K extends ClientPartName>(
  name: K,
  held: ClientParts[K] | null,
  component: string = 'A component',
  inert?: () => ClientParts[K],
  start?: () => NotificationsPart
): ClientParts[K] {
  const client = getNotificationsClient()
  if (client) askedFor(client, name)
  const own = (client && start ? started(client, name, start) : client?.[FIELDS[name]]) as
    ClientParts[K] | undefined
  if (own) return own
  if (held) return held
  if (typeof window === 'undefined' && inert) return inert()
  throw new Error(client ? missingPart(component, name) : MISSING_INIT)
}

/** The client's `name` part, started with `start` when the client lacks it. */
function started(
  client: NotificationsClient,
  name: ClientPartName,
  start: () => NotificationsPart
) {
  if (!client[FIELDS[name]]) client.use(start())
  return client[FIELDS[name]]
}

/** The bindings `runAction` visits through, held as `usePart` holds a part. */
export function useBindings(held: InertiaBindings | null): InertiaBindings {
  const client = getNotificationsClient()
  if (client) return client.bindings
  if (held) return held
  if (typeof window === 'undefined') return detachedBindings
  throw new Error(MISSING_INIT)
}

/**
 * Like `usePart`, for a component that can do without the part (the
 * preferences screen without push): a client that lacks it, and a server
 * render, get `absent()`, which should build nothing.
 */
export function useOptionalPart<K extends ClientPartName>(
  name: K,
  held: ClientParts[K] | null,
  absent: () => ClientParts[K]
): ClientParts[K] {
  const client = getNotificationsClient()
  if (client) askedFor(client, name)
  const own = client?.[FIELDS[name]] as ClientParts[K] | undefined
  if (own) return own
  if (held) return held
  if (client || typeof window === 'undefined') return absent()
  throw new Error(MISSING_INIT)
}
