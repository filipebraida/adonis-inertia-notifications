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
  /** Realtime transport; without one the inbox follows page visits (and `poll`). */
  realtime?: RealtimeAdapter | null | false
  /** Counts refresh interval in ms, also usable next to `realtime`. Off by default (0, false, null). */
  poll?: number | false | null
  /**
   * Counts refresh interval in ms while `realtime` reports its connection
   * down. Defaults to 30000; `false` turns it off. Not used when `poll` is on.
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
   * 429, 5xx, no answer), replacing Inertia's error dialog for visits. Off
   * by default (in development the dialog shows the AdonisJS error page);
   * `true` uses the `error_toast_` translations, an object replaces the text
   * per status (or `false` leaves it to Inertia), with `default` for other
   * server errors. 422 and the inbox's own requests never toast.
   */
  errorToasts?: ErrorToastsOption
  /**
   * Which real-time arrivals show a toast: `'requested'` (the default) only
   * those that called `.toast(type)`, `'all'` every unread one, `'none'`
   * none. The toast's id is the notification's id, so a server toast with
   * that id is not shown twice. None shows while the notification center's
   * panel is open.
   */
  arrivalToasts?: ArrivalToastsOption
  /**
   * How long an inbox request may wait for its answer, in ms (default
   * 30000). Past it the request is aborted: an action rolls back and sets
   * `actionError`, a load ends in the list's `error`.
   */
  requestTimeout?: number
  /**
   * Browser alerts for a user who is not looking at the page: the unread
   * count in the tab title (`titleCount`) and app icon (`appBadge`), and,
   * in one tab, a sound (`sound`: `true` for the built-in chime or a file
   * URL, at most one per `soundInterval` ms, default 2000) and a system
   * notification while no tab is visible (`desktopNotifications`, after
   * `requestNotificationPermission()` from a click). All off by default;
   * sound and system notifications need `realtime`. `configure({ alerts })`
   * changes them.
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
  /** The user's preferences table (404 while the app has no `preferences`). Reset when the inbox changes hands. */
  preferences: PreferencesStore
  /** Web push on this device (`usePush()` in React); idle while the inbox prop has no `push`. Reset when the inbox changes hands. */
  push: PushStore
  /** Changes options without re-creating the client. Ignored after `destroy()`. */
  configure(opts: RuntimeOptions): void
  /**
   * The Inertia bindings the client runs on, used by the bound `runAction`.
   * @internal
   */
  bindings: InertiaBindings
  destroy(): void
}

const LOG_PREFIX = '[adonis-inertia-notifications]'

/** One client per page: a second set of Inertia listeners would show each toast twice. */
let active: { client: NotificationsClient; opts: InitOptions; warned: boolean } | null = null

/** Listeners of `activeClient`. */
const clientListeners = new Set<() => void>()

function setActive(next: typeof active) {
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
 * (logged out, which clears the inbox). Anything else is `undefined`: a
 * page that does not share the prop carries no information.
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
 * polling. Must run before `createInertiaApp`: the first page props only
 * reach listeners subscribed before the initial `navigate` event.
 *
 * Repeated calls return the existing client, ignoring later options, until
 * `destroy()`.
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
  // Normalizes `false` too, so `adapter?.uid()` stays safe.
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
  // A 401 means the session expired: the inbox is shown signed out, as on a
  // page without the prop, until a page brings it back.
  const signOut = () => {
    if (!inbox.store.getSnapshot().signedOut) inbox.hydrate(null)
  }
  // The url is read lazily, so `inbox` is only used once a request is made.
  const http = new InboxHttp(bindings, {
    baseUrl: () => inbox.store.getSnapshot().url,
    uid: () => adapter?.uid() ?? null,
    timeout: requestTimeout,
    onUnauthorized: signOut,
  })
  const inbox = createInboxApi(http, { bindings })
  const preferences = createPreferencesStore(http, {
    // No url once destroyed, so a table still on screen loads nothing.
    url: () => (destroyed ? '' : inbox.store.getSnapshot().url),
    onFailure: preferencesFailureToast(toast),
  })
  // Its own http: the inbox aborts its requests when it changes hands (a
  // tenant switch), but the device belongs to the person.
  const pushHttp = new InboxHttp(bindings, {
    baseUrl: () => inbox.store.getSnapshot().url,
    uid: () => adapter?.uid() ?? null,
    timeout: requestTimeout,
    onUnauthorized: signOut,
  })
  const push = createPushStore({
    http: pushHttp,
    inbox,
    bindings,
    seesToast: (id) =>
      toast.store.getSnapshot().toasts.some((t) => t.id === id && t.state !== 'closing'),
    onFailure: pushFailureToast(toast),
  })

  let lastProp: InboxSharedProp | null = null
  const disposers: Array<() => void> = []
  let offErrorToasts: () => void = () => {}
  let arrivalToasts: ArrivalToastsOption = opts.arrivalToasts ?? 'requested'
  // Created when an option first turns on; does nothing without a document.
  checkAlertsOptions(opts.alerts)
  let alerts: BrowserAlerts | null = null
  const configureAlerts = (changes: AlertsOptions) => {
    if (alerts) return alerts.configure(changes)
    // Through the push worker's registration when active, so a click goes the way of a push.
    alerts = connectBrowserAlerts(inbox, changes, {
      registration: push.registration,
      // `push.preview: 'generic'` covers the page's own notification too.
      genericTitle: () => genericTitleOf(lastProp?.push),
    })
  }
  // A failing setup step must not leave earlier listeners attached to Inertia.
  try {
    disposers.push(connectToastSources(toast, bindings, flashKey))
    offErrorToasts = connectErrorToasts(toast, bindings, opts.errorToasts)
    // Read at dispose time: `configure()` may have swapped it.
    disposers.push(() => offErrorToasts())
    disposers.push(connectArrivalToasts(inbox, toast, () => arrivalToasts))
    disposers.push(connectActionErrorToasts(inbox, toast))
    // Another user, tenant or a logout: the table and pending answers are stale.
    disposers.push(onInboxReset(inbox, () => preferences.reset()))
    disposers.push(
      bindings.onPage((props, source) => {
        const prop = readInboxProp(props, sharedProp)
        // A page without the key: nothing to hydrate, but a waiting load ends.
        if (prop === undefined) return inbox.hydrate(undefined)
        // `router.push()` reuses the props in memory and announces them like
        // a server visit. A server answer is always a new object, so seeing
        // the same one again must not hydrate: it would undo confirmed counts.
        if (prop !== null && prop === lastProp) return
        lastProp = prop
        inbox.hydrate(prop, { source })
        // After the inbox, whose reset (another user) the push store hears first.
        push.hydrate(prop?.push, { stale: source === 'history' || source === 'cached' })
      })
    )

    if (adapter) {
      // The prop was rendered before the subscription existed, so a message
      // in between is lost: refetch the counts once each subscription is confirmed.
      disposers.push(
        connectRealtime(inbox, adapter, { onLive: () => void inbox.refresh({ list: false }) })
      )
    }

    // 0, false, null and unset mean off, so `poll: condition && 5000` works.
    // NaN is not among them: it reaches startPolling and throws.
    if (poll !== undefined && poll !== null && poll !== false && poll !== 0) {
      disposers.push(startPolling(inbox, poll))
    }

    const polling = poll !== undefined && poll !== null && poll !== false && poll !== 0
    // Same rules as `poll`, validated here so it does not fail mid-outage.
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
          stop = up ? null : startPolling(inbox, fallback)
        })
      )
      disposers.push(() => stop?.())
    }

    // Node also has a BroadcastChannel; a server render must not open one.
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
        // Keep the stored options current, or a repeated `initNotifications()` (HMR) warns.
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
      // Clears toasts and every pending timer; nothing may fire after destroy.
      toast.destroy()
      // Before the inbox, whose destroy runs reset listeners: this is no sign-out.
      push.destroy()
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
