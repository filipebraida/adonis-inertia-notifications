import type { InboxSharedProp } from '../../wire.js'
import { setActiveClient } from './active_client.js'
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
import { readInboxProp } from './inbox_snapshot.js'
import { createInboxApi, onInboxReset, type InboxApi } from './inbox_store.js'
import type { InertiaBindings } from './inertia.js'
import {
  createPartsClient,
  type InitOptions,
  type NotificationsClient,
  type NotificationsPart,
  type PartsClient,
} from './parts.js'
import { createPreferencesStore, type PreferencesStore } from './preferences_store.js'
import { createPushStore, type PushStore } from './push_store.js'
import { connectRealtime, startPolling, type RealtimeAdapter } from './realtime.js'
import { connectToastSources, createToastApi, type ToastSettings } from './toast_store.js'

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

/** The 0.5 options, which `legacyParts` turns into parts. `flashKey` goes to `InitOptions`. */
export interface LegacyOptions {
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

/** A client from `legacyParts`: every store is there. */
export type LegacyClient = NotificationsClient &
  Required<Pick<NotificationsClient, 'toast' | 'inbox' | 'preferences' | 'push'>>

/**
 * The whole 0.5 client as parts: `toasts`, then `inbox` with every store and
 * connection in the order the 0.5 init made them, and `arrivalToasts`,
 * `alerts`, `preferences` and `push` standing for what `inbox` already holds.
 *
 * @internal Only the tests use it, until each store is a part of its own.
 */
export function legacyParts(opts: LegacyOptions = {}): NotificationsPart[] {
  // What the `inbox` part made, for the parts that stand for a piece of it.
  let shared: {
    preferences: PreferencesStore
    push: PushStore
    setArrivalToasts(mode: ArrivalToastsOption): void
    configureAlerts(changes: AlertsOptions): void
  } | null = null
  const entry = 'adonis-inertia-notifications/client'

  const toasts: NotificationsPart<'toasts'> = {
    name: 'toasts',
    requires: [],
    entry: `${entry}/toasts`,
    options: { maxToasts: opts.maxToasts, toasts: opts.toasts, errorToasts: opts.errorToasts },
    setup({ bindings, flashKey }) {
      const toast = createToastApi({
        settings: { ...opts.toasts, limit: opts.toasts?.limit ?? opts.maxToasts },
        bindings,
      })
      const disposers: Array<() => void> = []
      let offErrorToasts: () => void = () => {}
      try {
        disposers.push(connectToastSources(toast, bindings, flashKey))
        offErrorToasts = connectErrorToasts(toast, bindings, opts.errorToasts)
        // Read at dispose time: `configure()` may have swapped it.
        disposers.push(() => offErrorToasts())
      } catch (error) {
        for (const dispose of disposers.splice(0)) dispose()
        throw error
      }
      return {
        api: toast,
        configure(changes) {
          if (changes.errorToasts === undefined) return
          offErrorToasts()
          offErrorToasts = connectErrorToasts(toast, bindings, changes.errorToasts)
        },
        destroy() {
          for (const dispose of disposers.splice(0)) dispose()
          // Clears toasts and every pending timer; nothing may fire after destroy.
          toast.destroy()
        },
      }
    },
  }

  const inbox: NotificationsPart<'inbox'> = {
    name: 'inbox',
    requires: ['toasts'],
    entry: `${entry}/inbox`,
    options: {
      sharedProp: opts.sharedProp,
      realtime: opts.realtime,
      poll: opts.poll,
      fallbackPoll: opts.fallbackPoll,
      crossTab: opts.crossTab,
      requestTimeout: opts.requestTimeout,
    },
    setup(ctx) {
      const { bindings } = ctx
      const toast = ctx.get('toasts')
      const sharedProp = opts.sharedProp ?? 'inbox'
      // Normalizes `false` too, so `adapter?.uid()` stays safe.
      const adapter = opts.realtime || null
      const poll = opts.poll
      const crossTab = opts.crossTab ?? true
      const requestTimeout = opts.requestTimeout ?? DEFAULT_REQUEST_TIMEOUT
      // `setTimeout` fires at once past 2^31 − 1 ms (24.8 days).
      if (
        !(requestTimeout > 0) ||
        !Number.isFinite(requestTimeout) ||
        requestTimeout > 2 ** 31 - 1
      ) {
        throw new RangeError(
          `${LOG_PREFIX} requestTimeout must be a positive number of ms, at most 2147483647`
        )
      }

      let destroyed = false
      // A 401 means the session expired: the inbox is shown signed out, as on a
      // page without the prop, until a page brings it back.
      const signOut = () => {
        if (!api.store.getSnapshot().signedOut) api.hydrate(null)
      }
      // The url is read lazily, so `api` is only used once a request is made.
      const http = new InboxHttp(bindings, {
        baseUrl: () => api.store.getSnapshot().url,
        uid: () => adapter?.uid() ?? null,
        timeout: requestTimeout,
        onUnauthorized: signOut,
      })
      const api: InboxApi = createInboxApi(http, { bindings })
      const preferences = createPreferencesStore(http, {
        // No url once destroyed, so a table still on screen loads nothing.
        url: () => (destroyed ? '' : api.store.getSnapshot().url),
        onFailure: preferencesFailureToast(toast),
      })
      // Its own http: the inbox aborts its requests when it changes hands (a
      // tenant switch), but the device belongs to the person.
      const pushHttp = new InboxHttp(bindings, {
        baseUrl: () => api.store.getSnapshot().url,
        uid: () => adapter?.uid() ?? null,
        timeout: requestTimeout,
        onUnauthorized: signOut,
      })
      const push = createPushStore({
        http: pushHttp,
        inbox: api,
        bindings,
        seesToast: (id) =>
          toast.store.getSnapshot().toasts.some((t) => t.id === id && t.state !== 'closing'),
        onFailure: pushFailureToast(toast),
      })

      let lastProp: InboxSharedProp | null = null
      const disposers: Array<() => void> = []
      let arrivalToasts: ArrivalToastsOption = opts.arrivalToasts ?? 'requested'
      // Created when an option first turns on; does nothing without a document.
      checkAlertsOptions(opts.alerts)
      let alerts: BrowserAlerts | null = null
      const configureAlerts = (changes: AlertsOptions) => {
        if (alerts) return alerts.configure(changes)
        // Through the push worker's registration when active, so a click goes the way of a push.
        alerts = connectBrowserAlerts(api, changes, {
          registration: push.registration,
          // `push.preview: 'generic'` covers the page's own notification too.
          genericTitle: () => genericTitleOf(lastProp?.push),
        })
      }
      // A failing setup step must not leave earlier listeners attached to Inertia.
      try {
        disposers.push(connectArrivalToasts(api, toast, () => arrivalToasts))
        disposers.push(connectActionErrorToasts(api, toast))
        // Another user, tenant or a logout: the table and pending answers are stale.
        disposers.push(onInboxReset(api, () => preferences.reset()))
        disposers.push(
          bindings.onPage((props, source) => {
            const prop = readInboxProp(props, sharedProp)
            // A page without the key: nothing to hydrate, but a waiting load ends.
            if (prop === undefined) return api.hydrate(undefined)
            // `router.push()` reuses the props in memory and announces them like
            // a server visit. A server answer is always a new object, so seeing
            // the same one again must not hydrate: it would undo confirmed counts.
            if (prop !== null && prop === lastProp) return
            lastProp = prop
            api.hydrate(prop, { source })
            // After the inbox, whose reset (another user) the push store hears first.
            push.hydrate(prop?.push, { stale: source === 'history' || source === 'cached' })
          })
        )

        if (adapter) {
          // The prop was rendered before the subscription existed, so a message
          // in between is lost: refetch the counts once each subscription is confirmed.
          disposers.push(
            connectRealtime(api, adapter, { onLive: () => void api.refresh({ list: false }) })
          )
        }

        // 0, false, null and unset mean off, so `poll: condition && 5000` works.
        // NaN is not among them: it reaches startPolling and throws.
        const polling = poll !== undefined && poll !== null && poll !== false && poll !== 0
        if (polling) disposers.push(startPolling(api, poll))

        // Same rules as `poll`, validated here so it does not fail mid-outage.
        const fallback = opts.fallbackPoll === undefined ? 30000 : opts.fallbackPoll
        const fallbackOn = fallback !== null && fallback !== false && fallback !== 0
        if (fallbackOn && !(fallback > 0)) {
          throw new RangeError(`${LOG_PREFIX} fallbackPoll must be a positive number`)
        }
        if (adapter?.onStatus && !polling && fallbackOn) {
          let stop: (() => void) | null = null
          disposers.push(
            adapter.onStatus((up) => {
              stop?.()
              stop = up ? null : startPolling(api, fallback)
            })
          )
          disposers.push(() => stop?.())
        }

        // Node also has a BroadcastChannel; a server render must not open one.
        if (crossTab && typeof window !== 'undefined') disposers.push(connectCrossTab(api))

        if (opts.alerts) configureAlerts(opts.alerts)
        disposers.push(() => alerts?.destroy())
      } catch (error) {
        for (const dispose of disposers.splice(0)) dispose()
        throw error
      }

      shared = {
        preferences,
        push,
        setArrivalToasts: (mode) => (arrivalToasts = mode),
        configureAlerts,
      }
      return {
        api,
        destroy() {
          destroyed = true
          for (const dispose of disposers.splice(0)) dispose()
          // Before the inbox, whose destroy runs reset listeners: this is no sign-out.
          push.destroy()
          api.destroy()
          preferences.reset()
        },
      }
    },
  }

  const noop = () => {}
  return [
    toasts,
    inbox,
    {
      name: 'arrivalToasts',
      requires: ['toasts', 'inbox'],
      entry: `${entry}/arrival-toasts`,
      options: { arrivalToasts: opts.arrivalToasts },
      setup: () => ({
        configure(changes) {
          if (changes.arrivalToasts !== undefined) shared?.setArrivalToasts(changes.arrivalToasts)
        },
        destroy: noop,
      }),
    },
    {
      name: 'alerts',
      requires: ['inbox'],
      entry: `${entry}/alerts`,
      options: { alerts: opts.alerts },
      setup: () => ({
        configure(changes) {
          if (changes.alerts !== undefined) shared?.configureAlerts(changes.alerts)
        },
        destroy: noop,
      }),
    },
    {
      name: 'preferences',
      requires: ['inbox'],
      entry: `${entry}/preferences`,
      setup: () => ({ api: shared!.preferences, destroy: noop }),
    } satisfies NotificationsPart<'preferences'>,
    {
      name: 'push',
      requires: ['inbox'],
      entry: `${entry}/push`,
      setup: () => ({ api: shared!.push, destroy: noop }),
    } satisfies NotificationsPart<'push'>,
  ]
}

const NO_PARTS = `${LOG_PREFIX} initNotifications() needs its parts since 0.6: see the migration guide (docs/migration.md)`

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
