import { setActiveClient } from './active_client.js'
import type { InertiaBindings } from './inertia.js'
import {
  createPartsClient,
  type InitOptions,
  type NotificationsClient,
  type PartsClient,
} from './parts.js'

export { activeClient, getNotificationsClient } from './active_client.js'
export type {
  InitOptions,
  NotificationsClient,
  NotificationsPart,
  PartContext,
  PartName,
  RuntimeOptions,
} from './parts.js'

const LOG_PREFIX = '[adonis-inertia-notifications]'

const NO_PARTS = `${LOG_PREFIX} initNotifications() needs its parts since 0.6: see the migration guide (https://filipe.braida.com.br/adonis-inertia-notifications/operate/upgrading)`

/** The running client, and how to tell whether a repeated init asks for the same one. */
let active: (PartsClient & { warned: boolean }) | null = null

/**
 * Starts the parts `opts` lists, each after the ones it requires. Must run
 * before `createInertiaApp`: the first page props only reach listeners
 * subscribed before the initial `navigate` event.
 *
 * Repeated calls return the existing client, ignoring later parts and
 * options, until `destroy()`.
 */
export function initNotifications(
  bindings: InertiaBindings,
  opts: InitOptions
): NotificationsClient {
  if (!opts || !Array.isArray(opts.parts)) throw new Error(NO_PARTS)
  if (active) {
    if (!active.warned && !active.matches(opts)) {
      active.warned = true
      console.warn(`${LOG_PREFIX} initNotifications() already ran; ignoring the new options`)
    }
    return active.client
  }
  const made = createPartsClient(bindings, opts, (client) => {
    if (active?.client !== client) return
    active = null
    setActiveClient(null)
  })
  active = { ...made, warned: false }
  setActiveClient(made.client)
  return made.client
}
