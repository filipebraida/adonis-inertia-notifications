import type { InboxSharedProp } from '../../wire.js'
import { connectCrossTab } from './cross_tab.js'
import { InboxHttp } from './http.js'
import { createInboxApi, type InboxApi } from './inbox_store.js'
import type { InertiaBindings } from './inertia.js'
import { connectRealtime, startPolling, type RealtimeAdapter } from './realtime.js'
import { connectToastSources, createToastApi, type ToastApi } from './toast_store.js'

export interface InitOptions {
  /** Flash key the server puts toasts under. Defaults to 'notifications'. */
  flashKey?: string
  /** Name of the inbox shared prop. Defaults to 'inbox'. */
  sharedProp?: string
  /**
   * Realtime transport; without one (null, false or unset) the inbox
   * follows page visits (and `poll`).
   */
  realtime?: RealtimeAdapter | null | false
  /**
   * Counts refresh interval in ms, also usable as a fallback next to
   * `realtime`. Off when 0, false or unset (the default).
   */
  poll?: number | false
  /** Relays this tab's actions to the other tabs. Defaults to true. */
  crossTab?: boolean
  /** Maximum visible toasts. Defaults to 5. */
  maxToasts?: number
}

export interface NotificationsClient {
  inbox: InboxApi
  toast: ToastApi
  /**
   * The Inertia bindings the client runs on, used by the bound `runAction`.
   * @internal
   */
  bindings: InertiaBindings
  destroy(): void
}

const LOG_PREFIX = '[adonis-inertia-notifications]'

/**
 * One client per page: the stores are what every hook reads, and a second
 * set of Inertia listeners would show each toast twice.
 */
let active: { client: NotificationsClient; opts: InitOptions; warned: boolean } | null = null

const OPTION_KEYS: Array<keyof InitOptions> = [
  'flashKey',
  'sharedProp',
  'realtime',
  'poll',
  'crossTab',
  'maxToasts',
]

function sameOptions(a: InitOptions, b: InitOptions) {
  return OPTION_KEYS.every((key) => a[key] === b[key])
}

/**
 * Anything other than an object with a url is left alone rather than fed
 * to the store: a missing prop (a page that does not share it) carries no
 * information, while `null` is a logged-out page and clears the inbox.
 */
function readProp(
  props: Record<string, unknown>,
  name: string
): InboxSharedProp | null | undefined {
  const value = props?.[name]
  if (value === null) return null
  if (typeof value !== 'object' || typeof (value as { url?: unknown }).url !== 'string') {
    return undefined
  }
  return value as InboxSharedProp
}

/**
 * Wires the stores to Inertia, the realtime transport, other tabs and
 * polling. Must run before `createInertiaApp`: Inertia 3 has no getter for
 * the current page, so the first page props only reach listeners that are
 * already subscribed when the initial `navigate` event fires.
 *
 * Repeated calls return the existing client (options of later calls are
 * ignored), until `destroy()` clears it.
 */
export function initNotifications(
  bindings: InertiaBindings,
  opts: InitOptions = {}
): NotificationsClient {
  if (active) {
    if (!active.warned && !sameOptions(active.opts, opts)) {
      active.warned = true
      console.warn(`${LOG_PREFIX} initNotifications() already ran; ignoring the new options`)
    }
    return active.client
  }

  const flashKey = opts.flashKey ?? 'notifications'
  const sharedProp = opts.sharedProp ?? 'inbox'
  // `false` is normalized too: `adapter?.uid()` would otherwise call `false.uid`.
  const adapter = opts.realtime || null
  const poll = opts.poll
  const crossTab = opts.crossTab ?? true

  const toast = createToastApi({ max: opts.maxToasts ?? 5 })
  // The base url is read lazily from the store, which gets it from the
  // shared prop, so `inbox` is only dereferenced once a request is made.
  const http = new InboxHttp(bindings, {
    baseUrl: () => inbox.store.getSnapshot().url,
    uid: () => adapter?.uid() ?? null,
  })
  const inbox = createInboxApi(http)

  const disposers: Array<() => void> = []
  // A setup step that throws (an invalid poll interval, a broken adapter)
  // must not leave the earlier listeners attached to Inertia.
  try {
    disposers.push(connectToastSources(toast, bindings, flashKey))
    disposers.push(
      bindings.onPage((props) => {
        const prop = readProp(props, sharedProp)
        if (prop !== undefined) inbox.hydrate(prop)
      })
    )

    if (adapter) {
      disposers.push(connectRealtime(inbox, adapter))
      // The shared prop was rendered before the subscription existed: a
      // message published in between is lost, so the counts are fetched once
      // the first channel is live. Registered after connectRealtime so the
      // subscription is already in place when the refresh goes out.
      let caughtUp = false
      const catchUp = () => {
        if (caughtUp || inbox.store.getSnapshot().channel === null) return
        caughtUp = true
        offCatchUp()
        void inbox.refresh({ list: false })
      }
      const offCatchUp = inbox.store.subscribe(catchUp)
      disposers.push(offCatchUp)
    }

    // Any falsy value means off, so `poll: condition && 5000` reads naturally.
    // NaN is falsy too but is a broken computation, not a choice: it still
    // reaches startPolling and throws, like a negative interval.
    if (poll !== undefined && poll !== false && poll !== 0) {
      disposers.push(startPolling(inbox, poll))
    }

    // A BroadcastChannel also exists in Node; a server render must not open one.
    if (crossTab && typeof window !== 'undefined') disposers.push(connectCrossTab(inbox))
  } catch (error) {
    for (const dispose of disposers.splice(0)) dispose()
    throw error
  }

  let destroyed = false
  const client: NotificationsClient = {
    inbox,
    toast,
    bindings,
    destroy() {
      if (destroyed) return
      destroyed = true
      for (const dispose of disposers.splice(0)) dispose()
      // Clears the toasts and their pending timers. Mounted hooks hold on to
      // this client (see the React client resolver), so the change they get
      // here re-renders them against these stores rather than a missing one.
      toast.dismiss()
      if (active?.client === client) active = null
    },
  }
  active = { client, opts: { ...opts }, warned: false }
  return client
}

/** The client `initNotifications` created, or null before it ran (or after `destroy()`). */
export function getNotificationsClient(): NotificationsClient | null {
  return active?.client ?? null
}
