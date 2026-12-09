import type { NotificationsClient } from './parts.js'
import type { ExternalStore } from './store.js'

/** One client per page: a second set of Inertia listeners would show each toast twice. */
let active: NotificationsClient | null = null

/** Listeners of `activeClient`. */
const clientListeners = new Set<() => void>()

/** @internal Set by `initNotifications` and cleared by the client's `destroy()`. */
export function setActiveClient(next: NotificationsClient | null): void {
  active = next
  for (const listener of [...clientListeners]) listener()
}

/**
 * The client `initNotifications` created (`null` before it ran and after
 * `destroy()`), with a change signal so a component layer that resolves its
 * stores once (Vue's `setup`) follows a client replaced on hot reload. The
 * server snapshot is always `null`.
 *
 * @internal For the library's framework layers; not exported from
 * `./client`, so its shape may change.
 */
export const activeClient: ExternalStore<NotificationsClient | null> = {
  subscribe(listener) {
    clientListeners.add(listener)
    return () => {
      clientListeners.delete(listener)
    }
  },
  getSnapshot: () => active,
  getServerSnapshot: () => null,
}

/** The client `initNotifications` created, or null before it ran (or after `destroy()`). */
export function getNotificationsClient(): NotificationsClient | null {
  return active
}
