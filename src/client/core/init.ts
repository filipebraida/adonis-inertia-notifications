import type { InboxSharedProp } from '../../wire.js'
import { connectArrivalToasts, type ArrivalToastsOption } from './arrival_toasts.js'
import {
  connectActionErrorToasts,
  preferencesFailureToast,
  pushFailureToast,
} from './action_error_toasts.js'
import {
  checkAlertsOptions,
  connectBrowserAlerts,
  genericTitleOf,
  type AlertsOptions,
  type BrowserAlerts,
} from './browser_alerts.js'
import { connectCrossTab } from './cross_tab.js'
import { connectErrorToasts, type ErrorToastsOption } from './error_toasts.js'
import { DEFAULT_REQUEST_TIMEOUT, InboxHttp } from './http.js'
import { createInboxApi, onInboxReset, type InboxApi } from './inbox_store.js'
import type { InertiaBindings } from './inertia.js'
import { createPreferencesStore, type PreferencesStore } from './preferences_store.js'
import { createPushStore, type PushStore } from './push_store.js'
import { connectRealtime, startPolling, type RealtimeAdapter } from './realtime.js'
import type { ExternalStore } from './store.js'
import {
  connectToastSources,
  createToastApi,
  type ToastApi,
  type ToastSettings,
} from './toast_store.js'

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
   * `realtime`. Off when 0, false, null or unset (the default).
   */
  poll?: number | false | null
  /**
   * Counts refresh interval in ms while `realtime` reports its connection
   * down, so the bell keeps moving through an outage the transport does not
   * recover from. Defaults to 30000; `false` turns it off. Not used when
   * `poll` is already on.
   */
  fallbackPoll?: number | false | null
  /** Relays this tab's actions to the other tabs. Defaults to true. */
  crossTab?: boolean
  /** Maximum visible toasts per toaster. Defaults to 5. Alias of `toasts.limit`, which wins. */
  maxToasts?: number
  /** Toast durations, limit and queue; see `ToastSettings`. */
  toasts?: Partial<ToastSettings>
  /**
   * A toast when a request through Inertia's http client fails (403, 419,
   * 429, 5xx, no answer): visits, where it replaces Inertia's error dialog,
   * `useHttp` and the `http` helpers. Off by default (in development the
   * dialog shows the AdonisJS error page); `true` turns it on with the
   * `error_toast_` translations, an object turns it on with a string per
   * status replacing its text or `false` leaving it to Inertia. `default`
   * covers the server errors without a key of their own. 422 never toasts,
   * nor do the inbox's own requests: the store has `error`.
   */
  errorToasts?: ErrorToastsOption
  /**
   * Which notifications arriving in real time show a toast: `'requested'`
   * (the default) only those whose message called `.toast(type)`, `'all'`
   * every unread one (a `default` toast when none was asked for), `'none'`
   * none. The toast's id is the notification's id, so a toast the server
   * flashed for it with that id is not shown twice. While the notification
   * center's panel is open, none shows, and opening it closes them.
   */
  arrivalToasts?: ArrivalToastsOption
  /**
   * How long an inbox request may wait for its answer, in ms (default
   * 30000). Past it the request is aborted and fails: an action rolls back
   * and sets `actionError` (its item's `pendingActions` lock is released),
   * a load ends in the list's `error`, which a retry loads again.
   */
  requestTimeout?: number
  /**
   * Browser alerts for a user who is not looking at the page: the unread
   * count in the tab's title (`titleCount`) and on the installed app's icon
   * (`appBadge`), and, in one tab of the browser, a sound (`sound`: `true`
   * for the built-in chime or the URL of a file, at most one per
   * `soundInterval` ms, default 2000) and a system notification while no tab
   * is visible (`desktopNotifications`, after `requestNotificationPermission()`
   * from a click). All off by default; `configure({ alerts })` changes them.
   * Sound and system notifications need `realtime`.
   */
  alerts?: AlertsOptions
}

/** Options that can change while the client runs. */
export interface RuntimeOptions {
  /** See `InitOptions.errorToasts`; `undefined` leaves the current setting. */
  errorToasts?: ErrorToastsOption
  /** See `InitOptions.arrivalToasts`; `undefined` leaves the current setting. */
  arrivalToasts?: ArrivalToastsOption
  /** See `InitOptions.alerts`; an option left out keeps its value. */
  alerts?: AlertsOptions
}

export interface NotificationsClient {
  inbox: InboxApi
  toast: ToastApi
  /**
   * The user's preferences table, loaded from the inbox's routes (which
   * answer 404 while the app has no `preferences`). Forgotten when the
   * inbox becomes someone else's.
   */
  preferences: PreferencesStore
  /**
   * Web push on this device (`usePush()` in React): idle while the page's
   * inbox prop has no `push`. Forgotten when the inbox becomes someone
   * else's.
   */
  push: PushStore
  /**
   * Changes options without re-creating the client (a Storybook story
   * switching error toasts on, say). The previous listeners are removed
   * first, so nothing is registered twice. Ignored after `destroy()`.
   */
  configure(opts: RuntimeOptions): void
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

/** Who hears that the active client changed (`activeClient`); only mounted components subscribe. */
const clientListeners = new Set<() => void>()

function setActive(next: typeof active) {
  active = next
  for (const listener of [...clientListeners]) listener()
}

/**
 * The client `initNotifications` created (`null` before it ran and after
 * `destroy()`), with a signal when that changes: a component layer that
 * resolves its stores once (Vue's `setup`) follows a client replaced by
 * `destroy()` and a new `initNotifications()` (hot reload). Only browser
 * code subscribes (a mounted component); the server snapshot is always
 * `null`, so a server render never sees a client through it.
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
  getSnapshot: () => active?.client ?? null,
  getServerSnapshot: () => null,
}

const OPTION_KEYS: Array<keyof InitOptions> = [
  'flashKey',
  'sharedProp',
  'realtime',
  'poll',
  'fallbackPoll',
  'crossTab',
  'maxToasts',
  'toasts',
  'errorToasts',
  'arrivalToasts',
  'requestTimeout',
  'alerts',
]

/** `toasts` is usually an inline object: compared by its entries, not by reference. */
function sameValue(a: unknown, b: unknown) {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  return (
    ka.length === kb.length &&
    ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k])
  )
}

function sameOptions(a: InitOptions, b: InitOptions) {
  return OPTION_KEYS.every((key) => sameValue(a[key], b[key]))
}

/**
 * The prop as the client store reads it: an object with a url, or `null`
 * (logged out). Anything else is left alone rather than fed to the store: a
 * missing prop (a page that does not share it) carries no information,
 * while `null` is a logged-out page and clears the inbox.
 */
export function readInboxProp(
  props: Record<string, unknown> | undefined,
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
  const requestTimeout = opts.requestTimeout ?? DEFAULT_REQUEST_TIMEOUT
  // `setTimeout` fires at once past 2^31 − 1 ms (24.8 days).
  if (!(requestTimeout > 0) || !Number.isFinite(requestTimeout) || requestTimeout > 2 ** 31 - 1) {
    throw new RangeError(
      `${LOG_PREFIX} requestTimeout must be a positive number of ms, at most 2147483647`
    )
  }

  const toast = createToastApi({
    settings: { ...opts.toasts, limit: opts.toasts?.limit ?? opts.maxToasts },
    bindings,
  })
  // The base url is read lazily from the store, which gets it from the
  // shared prop, so `inbox` is only dereferenced once a request is made.
  const http = new InboxHttp(bindings, {
    baseUrl: () => inbox.store.getSnapshot().url,
    uid: () => adapter?.uid() ?? null,
    timeout: requestTimeout,
  })
  const inbox = createInboxApi(http, { bindings })
  const preferences = createPreferencesStore(http, {
    // No url once destroyed: a table still on screen loads nothing more.
    url: () => (destroyed ? '' : inbox.store.getSnapshot().url),
    onFailure: preferencesFailureToast(toast),
  })
  // Idle (nothing read, registered, locked or listened to) until a page's
  // prop has `push`. Its requests are its own: the inbox aborts its own
  // when it changes hands, which a tenant switch of the same person does,
  // and the device is the person's.
  const pushHttp = new InboxHttp(bindings, {
    baseUrl: () => inbox.store.getSnapshot().url,
    uid: () => adapter?.uid() ?? null,
    timeout: requestTimeout,
  })
  const push = createPushStore({
    http: pushHttp,
    inbox,
    bindings,
    // The item's toast is open (the store adds: in a tab in front).
    seesToast: (id) =>
      toast.store.getSnapshot().toasts.some((t) => t.id === id && t.state !== 'closing'),
    onFailure: pushFailureToast(toast),
  })

  let lastProp: InboxSharedProp | null = null
  const disposers: Array<() => void> = []
  let offErrorToasts: () => void = () => {}
  let arrivalToasts: ArrivalToastsOption = opts.arrivalToasts ?? 'requested'
  // Created when an option first turns on, so an app without alerts gets
  // nothing new; on a server render (no document) the alerts do nothing.
  checkAlertsOptions(opts.alerts)
  let alerts: BrowserAlerts | null = null
  const configureAlerts = (changes: AlertsOptions) => {
    if (alerts) return alerts.configure(changes)
    // Shown through the push worker's registration when it is active
    // (decision 6 of Stage 5), so its click goes the way of a push.
    alerts = connectBrowserAlerts(inbox, changes, {
      registration: push.registration,
      // `push.preview: 'generic'` covers the page's own notification too.
      genericTitle: () => genericTitleOf(lastProp?.push),
    })
  }
  // A setup step that throws (an invalid poll interval, a broken adapter)
  // must not leave the earlier listeners attached to Inertia.
  try {
    disposers.push(connectToastSources(toast, bindings, flashKey))
    offErrorToasts = connectErrorToasts(toast, bindings, opts.errorToasts)
    // Read at dispose time: `configure()` may have swapped it.
    disposers.push(() => offErrorToasts())
    // The mode is read at each arrival, so `configure()` changes it in place.
    disposers.push(connectArrivalToasts(inbox, toast, () => arrivalToasts))
    // A failed action with no list on screen to say so (a toast's action
    // with the panel closed) is told by a toast.
    disposers.push(connectActionErrorToasts(inbox, toast))
    // Another user (or tenant), or a logout: the table and the answers on
    // their way were someone else's.
    disposers.push(onInboxReset(inbox, () => preferences.reset()))
    disposers.push(
      bindings.onPage((props, source) => {
        const prop = readInboxProp(props, sharedProp)
        // A page without the key: nothing to hydrate, but a waiting load ends.
        if (prop === undefined) return inbox.hydrate(undefined)
        // `router.push()` builds the next page from the props in memory and
        // announces it like a server visit. The same prop object seen again
        // is the tell: a server answer is always a new one. Hydrating it
        // would put back counts a confirmed change already moved. Rows a
        // page primed lose nothing: with no page event they reload anyway.
        if (prop !== null && prop === lastProp) return
        lastProp = prop
        inbox.hydrate(prop, { source })
        // After the inbox, whose reset (another user) the push store hears first.
        push.hydrate(prop?.push, { stale: source === 'history' || source === 'cached' })
      })
    )

    if (adapter) {
      // The shared prop was rendered before the subscription existed: a
      // message published in between is lost. So the counts are fetched
      // again once the server confirms each subscription (the first one,
      // another user's or tenant's, a refused one that went through), when
      // nothing published from then on can be missed.
      disposers.push(
        connectRealtime(inbox, adapter, { onLive: () => void inbox.refresh({ list: false }) })
      )
    }

    // 0, false, null and unset mean off, so `poll: condition && 5000` reads
    // naturally. NaN is not among them on purpose: it is a broken
    // computation, not a choice, so it reaches startPolling and throws, like
    // a negative interval.
    if (poll !== undefined && poll !== null && poll !== false && poll !== 0) {
      disposers.push(startPolling(inbox, poll))
    }

    const polling = poll !== undefined && poll !== null && poll !== false && poll !== 0
    // Same rules as `poll`: 0, false and null are off, and a broken value
    // fails here, at setup, not in the middle of an outage.
    const fallback = opts.fallbackPoll === undefined ? 30000 : opts.fallbackPoll
    const fallbackOn = fallback !== null && fallback !== false && fallback !== 0
    if (fallbackOn && !(fallback > 0)) {
      throw new RangeError('[adonis-inertia-notifications] fallbackPoll must be a positive number')
    }
    if (adapter?.onStatus && !polling && fallbackOn) {
      let stop: (() => void) | null = null
      disposers.push(
        adapter.onStatus((up) => {
          stop?.()
          // Coming back is covered by the reconnect refresh.
          stop = up ? null : startPolling(inbox, fallback)
        })
      )
      disposers.push(() => stop?.())
    }

    // A BroadcastChannel also exists in Node; a server render must not open one.
    if (crossTab && typeof window !== 'undefined') disposers.push(connectCrossTab(inbox))

    if (opts.alerts) configureAlerts(opts.alerts)
    disposers.push(() => alerts?.destroy())
  } catch (error) {
    for (const dispose of disposers.splice(0)) dispose()
    throw error
  }

  let destroyed = false
  const client: NotificationsClient = {
    inbox,
    toast,
    preferences,
    push,
    bindings,
    configure(changes) {
      if (destroyed) return
      if (changes.errorToasts !== undefined) {
        offErrorToasts()
        offErrorToasts = connectErrorToasts(toast, bindings, changes.errorToasts)
        // The stored options are what a repeated `initNotifications()` (HMR)
        // compares against: keeping them current avoids a spurious
        // "options ignored" warning after a runtime change.
        if (active?.client === client) active.opts.errorToasts = changes.errorToasts
      }
      if (changes.arrivalToasts !== undefined) {
        arrivalToasts = changes.arrivalToasts
        if (active?.client === client) active.opts.arrivalToasts = changes.arrivalToasts
      }
      if (changes.alerts !== undefined) {
        configureAlerts(changes.alerts)
        if (active?.client === client) {
          active.opts.alerts = { ...active.opts.alerts, ...changes.alerts }
        }
      }
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      for (const dispose of disposers.splice(0)) dispose()
      // Clears the toasts and every pending timer (exit animations included:
      // nothing may fire after destroy). Mounted hooks hold on to
      // this client (see the React client resolver), so the change they get
      // here re-renders them against these stores rather than a missing one.
      toast.destroy()
      // Before the inbox, whose destroy runs its reset listeners: tearing
      // the client down is no sign-out, so the pushes on screen stay.
      push.destroy()
      // Answers in flight land nowhere, and later inbox calls do nothing.
      inbox.destroy()
      preferences.reset()
      if (active?.client === client) setActive(null)
    },
  }
  setActive({ client, opts: { ...opts }, warned: false })
  return client
}

/** The client `initNotifications` created, or null before it ran (or after `destroy()`). */
export function getNotificationsClient(): NotificationsClient | null {
  return active?.client ?? null
}
