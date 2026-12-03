// Adapted from inertiaui/notifications (js/push.ts), MIT, © Protone Media B.V.
//
// Where it departs from the reference, on purpose:
// - the page never subscribes a device by itself: only `enable()` (a click)
//   and the rotated VAPID key of a device the server knows do. A browser
//   that lost its subscription shows off (the reference subscribes it again);
// - each page re-saves any subscription the browser holds with
//   `refresh: true`, and releases it (`POST /push/release`, then the
//   browser's `unsubscribe()`) only when THAT answer says the server does
//   not know it as this user's (decision 13 of Stage 5): never on the shared
//   prop alone, which a page rendered before a subscribe committed, or read
//   from a lagging replica, can get wrong;
// - every subscribe, refresh, unsubscribe and release runs under one
//   cross-tab Web Lock (`PUSH_LOCK`), held until the server answered, so two
//   tabs never interleave them;
// - pushes close by the item's id in their data, through the thread's tag
//   (decision 12: one tag per thread, so another item of the thread may
//   show under it);
// - a clicked push opens through the inbox when it knows the item (the
//   same visit as `open(item)`, right for a link to another site), else
//   through its link (the package's `open` route) with Inertia;
// - with no `push` in the shared prop nothing is read, registered, locked
//   or listened to.
import { pushTagOf } from '../../push/tag.js'
import { isSafeUrl } from '../../url_rule.js'
import { PUSH_KEY_CHANGED } from '../../wire.js'
import type {
  InboxItem,
  InboxPushSettings,
  PushDevice,
  PushSubscribeRequest,
  RealtimeMessage,
} from '../../wire.js'
import { InboxHttpError, type InboxHttp } from './http.js'
import { fetchInboxItem, listedItem, onInboxReset, type InboxApi } from './inbox_store.js'
import type { InertiaBindings } from './inertia.js'

/** The Web Lock every write of this browser's subscription runs under, in every tab. */
export const PUSH_LOCK = 'adonis-inertia-notifications:push'

/** What the push worker posts to a window of the app to visit a link, answered on the port. */
export const PUSH_VISIT_MESSAGE = 'adonis-inertia-notifications:visit'

/** What the push worker posts to every window of the app once a push shows: its `tag` and item `id`. */
export const PUSH_SHOWN_MESSAGE = 'adonis-inertia-notifications:shown'

/** Why push cannot turn on in this browser, or why the last request failed. */
export type PushReason =
  /** Not served over HTTPS (or `localhost`): the browser offers no service workers. */
  | 'insecure'
  /** The browser has no web push. */
  | 'unsupported'
  /** iPhone and iPad only offer push to a site added to the Home Screen and opened from there. */
  | 'home-screen'
  /** The user blocked notifications for the site. */
  | 'blocked'
  /** Brave could not subscribe: its "Use Google services for push messaging" setting is off. */
  | 'brave'
  /** Registering the worker, subscribing, or saving the subscription failed. */
  | 'failed'

/** The request that turns push on or off for this device, while it runs or after it failed. */
export interface PushRequestState {
  action: 'subscribe' | 'unsubscribe'
  status: 'pending' | 'brave' | 'failed'
}

export interface PushState {
  /** The app sends pushes: the shared prop has `push`. */
  available: boolean
  /** This browser can receive pushes. */
  supported: boolean
  /** The browser's permission for notifications. */
  permission: NotificationPermission
  /** This device receives the signed-in user's pushes. */
  subscribed: boolean
  /** Turning push on or off for this device is in progress. */
  busy: boolean
  /** Why push cannot turn on here, or why the last request failed; `null` when nothing is in the way. */
  reason: PushReason | null
  /** The request that runs, or the last one when it failed (its retry runs the same action); `null` once it succeeded. */
  request: PushRequestState | null
  /**
   * The user's devices, the most recently active first, once `loadDevices()`
   * loaded them; `null` before. One `removeDevice()` removes leaves at once.
   */
  devices: readonly PushDevice[] | null
}

/** The state before anything is known, and while the app sends no pushes (and on the server). */
export const INITIAL_PUSH: PushState = Object.freeze({
  available: false,
  supported: false,
  permission: 'default',
  subscribed: false,
  busy: false,
  reason: null,
  request: null,
  devices: null,
})

/** The parts of a `PushSubscription` the store uses. */
export interface PushSubscriptionLike {
  readonly endpoint: string
  readonly options?: { readonly applicationServerKey?: ArrayBuffer | null }
  toJSON(): {
    endpoint?: string
    expirationTime?: number | null
    keys?: Record<string, string>
  }
  unsubscribe(): Promise<boolean>
}

/** A notification on screen, as `registration.getNotifications()` gives it. */
export interface PushShownNotification {
  readonly tag: string
  readonly data?: unknown
  close(): void
}

interface PushWorkerLike {
  readonly state?: string
  addEventListener(type: 'statechange', listener: () => void): void
  removeEventListener(type: 'statechange', listener: () => void): void
}

/** The parts of a `ServiceWorkerRegistration` the store (and the alerts) use. */
export interface PushRegistration {
  readonly scope: string
  readonly active: { readonly scriptURL: string } | null
  readonly installing?: PushWorkerLike | null
  readonly waiting?: PushWorkerLike | null
  readonly pushManager: {
    getSubscription(): Promise<PushSubscriptionLike | null>
    subscribe(options: {
      userVisibleOnly: boolean
      applicationServerKey: Uint8Array<ArrayBuffer>
    }): Promise<PushSubscriptionLike>
  }
  getNotifications(filter?: { tag?: string }): Promise<readonly PushShownNotification[]>
  showNotification(title: string, options?: NotificationOptions): Promise<void>
}

interface PushContainer {
  register(script: string, options: { scope: string }): Promise<PushRegistration>
  getRegistration(url: string): Promise<PushRegistration | undefined>
  startMessages?(): void
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void
}

interface PushLocks {
  request(name: string, options: object, callback: () => unknown): Promise<unknown>
}

interface PermissionStatusLike {
  addEventListener(type: 'change', listener: () => void): void
  removeEventListener(type: 'change', listener: () => void): void
}

interface PushNavigator {
  readonly userAgent?: string
  readonly maxTouchPoints?: number
  /** Safari's "opened from the Home Screen". */
  readonly standalone?: boolean
  readonly serviceWorker?: PushContainer
  readonly locks?: PushLocks
  readonly permissions?: { query(descriptor: { name: string }): Promise<PermissionStatusLike> }
  /** Present in Brave only. */
  readonly brave?: unknown
}

interface PushWindow {
  readonly isSecureContext?: boolean
  readonly location?: { readonly href: string; assign?(url: string): void }
  matchMedia?(query: string): { matches: boolean }
}

interface PushNotificationApi {
  readonly permission: NotificationPermission
  requestPermission?(
    callback?: (permission: NotificationPermission) => void
  ): Promise<NotificationPermission> | void
}

interface PushDocument {
  readonly visibilityState: DocumentVisibilityState
  querySelector?(selectors: string): unknown
  addEventListener(type: 'visibilitychange', listener: () => void): void
  removeEventListener(type: 'visibilitychange', listener: () => void): void
}

/**
 * The browser the store runs in. Each entry defaults to the global of the
 * same name; `null` is "not available". For tests.
 * @internal
 */
export interface PushEnvironment {
  window?: PushWindow | null
  navigator?: PushNavigator | null
  Notification?: PushNotificationApi | null
  document?: PushDocument | null
}

/** Web push on this device, shared by every component. */
export interface PushStore {
  subscribe(listener: () => void): () => void
  /** The same object until something changes. */
  getSnapshot(): PushState
  /** What a server render (and the hydration) shows: `INITIAL_PUSH`. */
  getServerSnapshot(): PushState
  /**
   * Turns push on for this device: asks for the permission (first, while
   * the click still counts as a user gesture), registers the worker in its
   * own scope, subscribes with the app's key and saves the subscription,
   * undoing it when saving fails. Call it from a click handler.
   */
  enable(): Promise<void>
  /** Turns push off for this device: the server first, then the browser, so a failure leaves it on. */
  disable(): Promise<void>
  /** Loads the user's devices into `devices` (when a list of them shows). */
  loadDevices(): Promise<void>
  /**
   * Removes another device of the user, which leaves `devices` at once and
   * comes back (with the store's `onFailure`) when the server refuses. Use
   * `disable()` for this device.
   */
  removeDevice(id: string): Promise<void>
  /** Forgets everything, and every answer on its way: the user changed. */
  reset(): void
  /**
   * The shared prop's `push` of a new page, after the inbox took the prop.
   * @internal
   */
  hydrate(settings: InboxPushSettings | null | undefined, opts?: { stale?: boolean }): void
  /**
   * The registration of the push worker when it is active, for the alerts
   * to show their system notifications through (decision 6 of Stage 5).
   * @internal
   */
  registration(): Promise<PushRegistration | undefined>
  /** @internal */
  destroy(): void
}

export interface PushStoreOptions {
  http: Pick<
    InboxHttp,
    'pushSubscribe' | 'pushUnsubscribe' | 'pushRelease' | 'pushDevices' | 'removePushDevice'
  >
  inbox: InboxApi
  /** What a clicked push visits through. */
  bindings?: InertiaBindings | null
  /** Whether the toast of this item is open: in a tab in front, its push closes. */
  seesToast?: (id: string) => boolean
  /** A device could not be removed (and came back): the error toast. */
  onFailure?: (error: unknown) => void
  env?: PushEnvironment
  /** See `PUSH_ACTIVATION_TIMEOUT`; tests pass a shorter one. @internal */
  activationTimeout?: number
}

/** Changes after which a push has nothing left to say (as the browser alerts). */
const CLOSING_ACTIONS = new Set(['read', 'archive', 'delete', 'retract', 'snooze', 'complete'])

/** The bytes of a base64url string, such as a VAPID key. */
export function base64UrlBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/')
  const binary = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '='))
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** The shared prop's `push`, or `null` when it is missing or not one. */
function readSettings(value: unknown): HeldSettings | null {
  if (!isRecord(value)) return null
  const publicKey = stringOf(value.publicKey)
  const worker = stringOf(value.worker)
  if (publicKey === undefined || worker === undefined) return null
  const owner = stringOf(value.owner)
  return { publicKey, worker, subscribed: value.subscribed === true, ...(owner ? { owner } : {}) }
}

/** The shared prop's `push` as read: `owner` is missing from a server older than it. */
type HeldSettings = Omit<InboxPushSettings, 'owner'> & { owner?: string }

/** The devices of an answer, keeping only those it fully describes; `undefined` when it is not one. */
function readDevices(value: unknown): PushDevice[] | undefined {
  if (!isRecord(value) || !Array.isArray(value.devices)) return undefined
  return value.devices.flatMap((device: unknown) =>
    isRecord(device) && typeof device.id === 'string' && typeof device.activeAt === 'string'
      ? [
          {
            id: device.id,
            browser: stringOf(device.browser) ?? null,
            platform: stringOf(device.platform) ?? null,
            activeAt: device.activeAt,
            current: device.current === true,
          },
        ]
      : []
  )
}

/** Whether the subscription was made with the key. A browser that does not tell keeps it. */
function madeWith(subscription: PushSubscriptionLike, key: Uint8Array): boolean {
  const used = subscription.options?.applicationServerKey
  if (!used) return true
  const bytes = new Uint8Array(used)
  return bytes.length === key.length && bytes.every((byte, index) => byte === key[index])
}

/** URL-safe base64 of bytes, without padding. */
function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

/**
 * What `POST /push/subscribe` takes, from the browser's subscription: with
 * the key it was made with when the browser tells it, so the server stores
 * that key (and answers a key it no longer signs with by a 409).
 */
function subscriptionBody(subscription: PushSubscriptionLike): PushSubscribeRequest {
  const json = subscription.toJSON()
  const used = subscription.options?.applicationServerKey
  return {
    endpoint: json.endpoint ?? subscription.endpoint,
    expirationTime: json.expirationTime ?? null,
    keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
    ...(used ? { applicationServerKey: base64Url(new Uint8Array(used)) } : {}),
  }
}

/**
 * The server's current key when it refused a subscription made with an
 * older one (409 `vapid-key-changed`), else `undefined`: any other error,
 * a 409 of a proxy, a body without a usable key.
 */
function changedKeyOf(error: unknown): string | undefined {
  if (!(error instanceof InboxHttpError) || error.status !== 409) return undefined
  const body = error.body
  if (!isRecord(body) || body.reason !== PUSH_KEY_CHANGED) return undefined
  const key = stringOf(body.publicKey)
  try {
    return key !== undefined && base64UrlBytes(key).length === 65 ? key : undefined
  } catch {
    return undefined
  }
}

/**
 * How long a newly registered worker may take to become active, in ms,
 * before turning push on fails (with its retry): it waits inside the
 * cross-tab lock, which a worker stuck in `installing` would otherwise hold
 * for good.
 */
export const PUSH_ACTIVATION_TIMEOUT = 10_000

/** Resolves once the registration has an active worker, which subscribing needs; rejects after `timeout` ms. */
function activated(registration: PushRegistration, timeout: number): Promise<PushRegistration> {
  const worker = registration.installing ?? registration.waiting
  if (registration.active || !worker) {
    return registration.active
      ? Promise.resolve(registration)
      : Promise.reject(new Error('The service worker did not install.'))
  }
  return new Promise((resolve, reject) => {
    const done = (): void => {
      clearTimeout(timer)
      worker.removeEventListener('statechange', onStateChange)
    }
    const onStateChange = (): void => {
      if (!registration.active && worker.state !== 'redundant') return
      done()
      if (registration.active) resolve(registration)
      else reject(new Error('The service worker did not install.'))
    }
    const timer = setTimeout(() => {
      done()
      reject(new Error('The service worker did not activate in time.'))
    }, timeout)
    worker.addEventListener('statechange', onStateChange)
  })
}

/**
 * The `subscribed` of a well-formed answer of the push routes, or
 * `undefined` for anything else: a body that is not JSON (a login page a
 * redirect led to, a proxy's page), an empty one (204), a missing or
 * non-boolean field. Only a boolean decides anything destructive.
 */
function subscribedOf(answer: unknown): boolean | undefined {
  return isRecord(answer) && typeof answer.subscribed === 'boolean' ? answer.subscribed : undefined
}

/** A request of a user who is no longer the one signed in. */
const STALE = new Error('Another user signed in.')

function globalOf<T>(name: string): T | undefined {
  return (globalThis as Record<string, unknown>)[name] as T | undefined
}

function pick<T>(given: T | null | undefined, name: string): T | undefined {
  if (given === null) return undefined
  return given ?? globalOf<T>(name)
}

/** The browser `initNotifications` gives its push store; tests set their own. */
let defaultEnvironment: PushEnvironment | null = null

/**
 * Makes the push stores created from now on (`initNotifications`) run in
 * this browser instead of the globals; `null` goes back to the globals.
 * @internal For tests: not exported from the entries.
 */
export function setPushEnvironment(env: PushEnvironment | null): void {
  defaultEnvironment = env
}

export function createPushStore(opts: PushStoreOptions): PushStore {
  const { http, inbox } = opts
  const env = opts.env ?? defaultEnvironment ?? {}
  const win = () => pick(env.window, 'window')
  const nav = () => pick(env.navigator, 'navigator')
  const page = () => pick(env.document, 'document')
  const notifications = () => pick(env.Notification, 'Notification')

  // Moves when the user changes (or push goes off), so answers for the
  // previous one change nothing and send nothing more.
  let generation = 0
  let settings: HeldSettings | null = null
  // The last person's settings, kept across pages without push (a page
  // from history, a sign-out): the next person's page compares with it.
  let lastKnown: HeldSettings | null = null
  // The current key the server told this page (a 409 `vapid-key-changed`),
  // over the prop's key it replaced: used instead of it until a page brings
  // another key (the next page after the deploy brings the told one).
  let told409: { over: string; key: string } | null = null
  // The inbox switched (another identity) since the last page: with a
  // server too old to send the person's key, that is all there is to go by.
  let inboxSwitched = false
  let environment: PushReason | null = null
  let permission: NotificationPermission = 'default'
  // Whether this device receives pushes. A page's prop changes it only when
  // the server's answer changes (`told`), so what this page found out is not
  // undone by a page rendered before it.
  let subscribed = false
  let told: boolean | undefined
  let request: PushRequestState | null = null
  // This page checked the subscription for the signed-in user.
  let checked = false
  // Without Web Locks, the writes of this tab still run one at a time.
  let queue: Promise<unknown> = Promise.resolve()
  // The devices as the server listed them, those being removed, and the
  // list without them; each load and removal counts up, so an older list
  // never replaces a newer one.
  let devices: readonly PushDevice[] | null = null
  const removing = new Set<string>()
  let shownDevices: readonly PushDevice[] | null = null
  let devicesVersion = 0
  let snapshot: PushState = INITIAL_PUSH
  const listeners = new Set<() => void>()
  // What `attach` hooked up, undone by `detach`.
  let attached = false
  let detachers: Array<() => void> = []
  let destroyed = false

  const pending = () => request?.status === 'pending'

  const emit = (): void => {
    const available = settings !== null
    const next: PushState = available
      ? {
          available,
          supported: environment === null,
          permission,
          subscribed: environment === null && permission === 'granted' && subscribed,
          busy: pending(),
          reason:
            environment ??
            (permission === 'denied'
              ? 'blocked'
              : request === null || request.status === 'pending'
                ? null
                : request.status),
          request,
          devices: shownDevices,
        }
      : INITIAL_PUSH
    const keys = Object.keys(next) as Array<keyof PushState>
    if (keys.every((key) => next[key] === snapshot[key])) return
    snapshot = next
    for (const listener of [...listeners]) listener()
  }

  const readPermission = (): NotificationPermission => notifications()?.permission ?? 'default'

  /** Why this browser cannot receive pushes, or `null` when it can. */
  const environmentReason = (): PushReason | null => {
    const w = win()
    const n = nav()
    if (!w?.isSecureContext) return 'insecure'
    if (n?.serviceWorker && 'PushManager' in w && typeof notifications() === 'function') {
      return null
    }
    const agent = n?.userAgent ?? ''
    // An iPad asks for desktop pages: only its touch screen tells it from a Mac.
    const ios =
      /iPad|iPhone|iPod/.test(agent) ||
      (agent.includes('Macintosh') && (n?.maxTouchPoints ?? 0) > 1)
    const standalone =
      n?.standalone === true || w.matchMedia?.('(display-mode: standalone)').matches === true
    // Adding to the Home Screen gives push only to a web app (a manifest):
    // without one, the icon opens a Safari tab again, so do not ask for it.
    const found = page()?.querySelector?.('link[rel~="manifest"]')
    const manifest = found !== null && found !== undefined
    return ios && !standalone && manifest ? 'home-screen' : 'unsupported'
  }

  const container = () => nav()?.serviceWorker
  const href = () => win()?.location?.href ?? 'http://localhost/'
  const scriptOf = (target: HeldSettings) => new URL(target.worker, href()).href
  /** The worker's scope: the folder of its script, which no page of the app is in. */
  const scopeOf = (target: HeldSettings) => new URL('./', scriptOf(target)).href

  /** The registration of the push worker, without registering it; another scope's (the app's own) does not count. */
  const registrationOf = async (target: HeldSettings): Promise<PushRegistration | undefined> => {
    const scope = scopeOf(target)
    const registration = await container()?.getRegistration(scope)
    return registration?.scope === scope ? registration : undefined
  }

  /** Registers the worker (or the version the page links) and waits until it is active. */
  const install = async (target: HeldSettings): Promise<PushRegistration> => {
    const script = scriptOf(target)
    const existing = await registrationOf(target)
    const timeout = opts.activationTimeout ?? PUSH_ACTIVATION_TIMEOUT
    if (existing?.active?.scriptURL === script) return activated(existing, timeout)
    const sw = container()
    if (!sw) throw new Error('No service workers.')
    return activated(await sw.register(script, { scope: scopeOf(target) }), timeout)
  }

  /** Runs a write of the subscription under the cross-tab lock, held until it settled. */
  const locked = <T>(task: () => Promise<T>): Promise<T> => {
    const locks = nav()?.locks
    if (locks && typeof locks.request === 'function') {
      return locks.request(PUSH_LOCK, {}, task) as Promise<T>
    }
    const result = queue.then(task)
    queue = result.catch(() => {})
    return result
  }

  /** The key to subscribe with: the one the server told this page, else the prop's. */
  const keyOf = (target: HeldSettings): Uint8Array<ArrayBuffer> =>
    base64UrlBytes(
      told409 !== null && told409.over === target.publicKey ? told409.key : target.publicKey
    )

  /** Remembers the current key the server answered with, for this page. */
  const learnKey = (target: HeldSettings, key: string): void => {
    told409 = { over: target.publicKey, key }
  }

  const failureOf = (error: unknown): 'brave' | 'failed' =>
    isRecord(error) && error.brave === true ? 'brave' : 'failed'

  /** Subscribes the registration with the key; Brave's refusal is told apart. */
  const subscribeBrowser = async (
    registration: PushRegistration,
    key: Uint8Array<ArrayBuffer>
  ): Promise<PushSubscriptionLike> => {
    try {
      return await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      })
    } catch (error) {
      // Brave only subscribes once "Use Google services for push messaging" is on.
      if (nav()?.brave !== undefined) {
        throw Object.assign(new Error('Brave could not subscribe.'), { brave: true, cause: error })
      }
      throw error
    }
  }

  /** Saves the subscription as a device of the user (no refresh); throws unless the server took it. */
  const save = async (current: number, subscription: PushSubscriptionLike): Promise<void> => {
    if (current !== generation) throw STALE
    const answer = await http.pushSubscribe(subscriptionBody(subscription))
    if (subscribedOf(answer) !== true) throw new Error('The push subscription was not saved.')
  }

  /**
   * Removes the server's row of an endpoint a key replacement left behind,
   * once the new subscription is saved; a failure is ignored.
   */
  const removeReplaced = async (endpoint: string | null): Promise<void> => {
    if (endpoint === null) return
    await http.pushUnsubscribe(endpoint).catch(() => {})
  }

  const showDevices = (): void => {
    shownDevices = devices?.filter(({ id }) => !removing.has(id)) ?? null
    emit()
  }

  const loadDevices = async (): Promise<void> => {
    if (settings === null) return
    const current = generation
    const version = ++devicesVersion
    try {
      const loaded = readDevices(await http.pushDevices())
      if (current === generation && version === devicesVersion && loaded) {
        devices = loaded
        showDevices()
      }
    } catch {
      // The list stays as it was.
    }
  }

  // Loads the list again after this device turned push on or off, while it shows.
  const reloadDevices = (): void => {
    if (devices !== null) void loadDevices()
  }

  /**
   * The check of each page, once the user allowed notifications: the
   * subscription the browser holds is re-saved with `refresh`. The server
   * answers whether it knows it as this user's device; only that answer
   * releases it (another user's, or one whose cookie was lost, or a device
   * removed from elsewhere). A device the server knows whose subscription
   * has an older key gets a new one. Nothing is ever subscribed otherwise.
   */
  const check = (): void => {
    if (checked || settings === null || environment !== null || permission !== 'granted') return
    checked = true
    const current = generation
    const target = settings
    const key = keyOf(target)
    void (async () => {
      const registration = await registrationOf(target).catch(() => undefined)
      if (current !== generation) return
      // A browser that never turned push on has no worker, and gets none.
      if (!registration) {
        if (subscribed) {
          subscribed = false
          emit()
        }
        return
      }
      // A newer version of the worker reaches the device; its subscription stays.
      const script = scriptOf(target)
      if (registration.active && registration.active.scriptURL !== script) {
        void container()
          ?.register(script, { scope: scopeOf(target) })
          .catch(() => {})
      }
      await locked(async () => {
        if (current !== generation) return
        const subscription = await registration.pushManager.getSubscription().catch(() => null)
        if (current !== generation) return
        if (!subscription) {
          // The device the server may know has no subscription that works.
          subscribed = false
          emit()
          return
        }
        let known: boolean | undefined
        // The key to subscribe with again: the page's, or the server's when
        // it refused a key it no longer signs with (a page rendered before
        // the keys changed has the old one in its prop).
        let replaceWith = key
        try {
          known = subscribedOf(
            await http.pushSubscribe({ ...subscriptionBody(subscription), refresh: true })
          )
        } catch (error) {
          // No answer, or an error status: not knowing is not "unknown".
          const changed = changedKeyOf(error)
          if (changed === undefined) return
          // A device the server knows (it releases one it does not first),
          // made with a key from before the rotation.
          known = true
          if (current !== generation) return
          learnKey(target, changed)
          replaceWith = base64UrlBytes(changed)
        }
        // Only a well-formed answer decides: anything else (a login page a
        // redirect led to, an empty body) leaves the device as the prop says.
        if (known === undefined || current !== generation) return
        if (!known) {
          await http.pushRelease(subscription.endpoint).catch(() => {})
          await subscription.unsubscribe().catch(() => {})
          // What shows on screen came from a subscription that is not this
          // user's (the previous user of a shared computer): it all goes.
          await closeAll(target)
          if (current === generation) {
            subscribed = false
            emit()
            reloadDevices()
          }
          return
        }
        if (replaceWith === key && madeWith(subscription, key)) {
          subscribed = true
          emit()
          return
        }
        // The app rotated its keys: this device, which the server knows,
        // gets a subscription of the new key without asking. The server's
        // device and the cookie stay until the new one is saved (which
        // replaces the old row through the cookie), so a save that fails
        // turns nothing off: it shows failed, and its retry saves the
        // subscription the browser now holds, without asking again. The
        // old subscription cannot be restored once replaced: a browser
        // holds one subscription per worker, and a new key needs a new one.
        try {
          await subscription.unsubscribe()
          await save(current, await subscribeBrowser(registration, replaceWith))
          if (current !== generation) return
          // The old endpoint's row goes once the new one is saved (without
          // a device cookie nothing else replaces it); a failure is left to
          // the sender, which skips it as "another VAPID key".
          await removeReplaced(subscription.endpoint)
          subscribed = true
        } catch (error) {
          if (current !== generation) return
          subscribed = false
          // Unless a click is running: its request tells what happened.
          request ??= { action: 'subscribe', status: failureOf(error) }
        }
        emit()
        reloadDevices()
      }).catch(() => {})
    })()
  }

  const refreshPermission = (): void => {
    if (settings === null) return
    permission = readPermission()
    emit()
    check()
  }

  /** Closes the shown pushes of these items: by their thread's tag when the inbox lists them, else among all. */
  const closeItems = async (ids: readonly string[]): Promise<void> => {
    if (ids.length === 0 || settings === null || environment !== null) return
    try {
      const registration = await registrationOf(settings)
      if (!registration) return
      const wanted = new Set(ids)
      const tags = new Set<string>()
      for (const id of ids) {
        const listed = listedItem(inbox, id)
        if (!listed) {
          tags.clear()
          break
        }
        tags.add(pushTagOf(listed))
      }
      const lists = await Promise.all(
        tags.size > 0
          ? [...tags].map((tag) => registration.getNotifications({ tag }))
          : [registration.getNotifications()]
      )
      const shown = lists.flat()
      for (const notification of shown) {
        const id = isRecord(notification.data) ? notification.data.id : undefined
        if (typeof id === 'string' && wanted.has(id)) notification.close()
      }
    } catch {
      // The pushes stay until the user closes them.
    }
  }

  /** Closes every notification of the registration: one without an item (the test push) too. */
  const closeAll = async (target: HeldSettings | null): Promise<void> => {
    if (target === null || environment !== null) return
    try {
      const registration = await registrationOf(target)
      for (const notification of (await registration?.getNotifications()) ?? []) {
        notification.close()
      }
    } catch {
      // They stay until the user closes them.
    }
  }

  /** Closes the push of one item shown under its thread's tag. */
  const closeTag = async (tag: string, id: string): Promise<void> => {
    if (settings === null || environment !== null) return
    try {
      const registration = await registrationOf(settings)
      for (const notification of (await registration?.getNotifications({ tag })) ?? []) {
        const shownId = isRecord(notification.data) ? notification.data.id : undefined
        if (shownId === id) notification.close()
      }
    } catch {
      // The push stays until the user closes it.
    }
  }

  /** A change here or elsewhere: the pushes of the items it settles close. */
  const follow = (msg: RealtimeMessage): void => {
    if (msg.event === 'arrived') {
      // Moved to the top under a new id: the old one's push says nothing more.
      if (msg.replaces !== undefined) void closeItems([msg.replaces])
      return
    }
    if (CLOSING_ACTIONS.has(msg.change.action)) void closeItems(msg.change.ids)
  }

  /** Whether the user sees the item's toast: it is open, in a tab in front. */
  const seesToast = (id: string): boolean =>
    page()?.visibilityState !== 'hidden' && opts.seesToast?.(id) === true

  /** An arrival whose toast the user sees now: its push (already on screen) closes. */
  const arrived = (item: InboxItem): void => {
    if (seesToast(item.id)) void closeTag(pushTagOf(item), item.id)
  }

  /** A link of the page's origin, without a user name or password in it. */
  const sameOrigin = (url: string): boolean => {
    try {
      const parsed = new URL(url, href())
      if (parsed.username !== '' || parsed.password !== '') return false
      return parsed.origin === new URL(href()).origin
    } catch {
      return false
    }
  }

  /** Opens a clicked push: through the inbox when it knows the item, else through its link. */
  const openPush = async (link: string, id: string | undefined): Promise<void> => {
    const current = generation
    let known: InboxItem | null | undefined = id === undefined ? null : listedItem(inbox, id)
    if (id !== undefined && !known) known = await fetchInboxItem(inbox, id).catch(() => null)
    if (current !== generation) known = null
    if (known) return inbox.open(known)
    // The `open` route; it answers a visit to another origin with a 409
    // and `X-Inertia-Location`, which Inertia follows.
    if (opts.bindings) opts.bindings.visit(link, {})
    else win()?.location?.assign?.(link)
  }

  // The worker's messages: a push it showed (closed when its toast is seen)
  // and a click it asks this window to open.
  /**
   * Whether a message comes from our worker: its `source` is a service
   * worker whose script is the page's `worker` url, ignoring the `?v=`
   * version (an older or newer copy of ours is still ours). The app's own
   * worker, or a message without a source, is not.
   */
  const fromOurWorker = (source: unknown): boolean => {
    if (settings === null || !isRecord(source) || typeof source.scriptURL !== 'string') return false
    try {
      const strip = (url: string) => {
        const parsed = new URL(url, href())
        parsed.search = ''
        parsed.hash = ''
        return parsed.href
      }
      return strip(source.scriptURL) === strip(scriptOf(settings))
    } catch {
      return false
    }
  }

  /** Whether the message's origin is the page's: a worker's message carries its own, which ours shares. */
  const ofThisOrigin = (event: MessageEvent): boolean => {
    try {
      return event.origin === new URL(href()).origin
    } catch {
      return false
    }
  }

  // Who may send what. Whether browsers fill `source` for a message of a
  // worker that does not control the page (ours controls none: its scope
  // holds no page) is unverified in real browsers. So:
  // - `shown` can only close a push of our registration whose toast the
  //   user sees: it is taken from our worker, and also without a source;
  //   one from another worker (the app's own) is not;
  // - `visit` navigates: only from our worker, of this origin. When a
  //   browser leaves `source` null nobody answers, and the worker opens its
  //   own window after its wait: clicks still work.
  const onMessage = (event: MessageEvent): void => {
    const data: unknown = event.data
    if (!isRecord(data)) return
    const source = (event as { source?: unknown }).source
    if (data.type === PUSH_SHOWN_MESSAGE) {
      const sourceless = source === null || source === undefined
      if (settings === null || (!sourceless && !fromOurWorker(source))) return
      const tag = stringOf(data.tag)
      const id = stringOf(data.id)
      if (tag !== undefined && id !== undefined && seesToast(id)) void closeTag(tag, id)
      return
    }
    if (data.type !== PUSH_VISIT_MESSAGE || !fromOurWorker(source) || !ofThisOrigin(event)) return
    // Only a link of this origin: the worker opens its fallback itself
    // when nobody answers.
    const link =
      typeof data.url === 'string' && isSafeUrl(data.url) && sameOrigin(data.url)
        ? data.url
        : undefined
    if (link === undefined) return
    event.ports?.[0]?.postMessage(true)
    void openPush(link, stringOf(data.id))
  }

  const reset = (): void => {
    if (destroyed) return
    // Another person (or none): the previous one's notifications leave the screen.
    if (settings !== null) void closeAll(settings)
    generation++
    settings = null
    subscribed = false
    told = undefined
    request = null
    checked = false
    queue = Promise.resolve()
    devices = shownDevices = null
    removing.clear()
    devicesVersion++
    emit()
  }

  /**
   * The inbox changed hands: another identity, which is per owner AND
   * tenant, or a sign-out. Devices and pushes are the person's (decision 10
   * of Stage 5), so a tenant switch of the same person changes nothing
   * here: the next page's `push.owner` (the person's opaque key) tells, in
   * `hydrate`. A server too old to send it leaves only the identity to go
   * by: everything resets now, as before.
   */
  const onInboxSwitch = (): void => {
    inboxSwitched = true
    if (settings !== null && settings.owner === undefined) reset()
  }

  /** Hooks up what push needs, once the app sends pushes. */
  const attach = (): void => {
    if (attached) return
    attached = true
    environment = environmentReason()
    detachers.push(
      onInboxReset(inbox, onInboxSwitch),
      inbox.onChange(follow),
      inbox.onReceive(follow),
      inbox.onArrival(arrived)
    )
    if (environment !== null) return
    const sw = container()!
    sw.addEventListener('message', onMessage)
    detachers.push(() => sw.removeEventListener('message', onMessage))
    // Messages posted while the page loaded wait for this.
    sw.startMessages?.()
    // The user may allow notifications in the site settings while the page shows.
    let gone = false
    detachers.push(() => (gone = true))
    nav()
      ?.permissions?.query({ name: 'notifications' })
      .then((status) => {
        if (gone) return
        status.addEventListener('change', refreshPermission)
        detachers.push(() => status.removeEventListener('change', refreshPermission))
      })
      .catch(() => {})
    const doc = page()
    if (doc) {
      doc.addEventListener('visibilitychange', refreshPermission)
      detachers.push(() => doc.removeEventListener('visibilitychange', refreshPermission))
    }
  }

  const detach = (): void => {
    if (!attached) return
    attached = false
    for (const off of detachers.splice(0)) off()
  }

  const store: PushStore = {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => INITIAL_PUSH,

    async enable() {
      if (pending() || settings === null || environment !== null) return
      const current = generation
      const target = settings
      const key = keyOf(target)
      // Turning push on checks the subscription: the page does not again.
      checked = true
      request = { action: 'subscribe', status: 'pending' }
      emit()
      // Before anything else, while the click still counts as a user gesture.
      const api = notifications()
      permission =
        api?.permission === 'default' && typeof api.requestPermission === 'function'
          ? await new Promise<NotificationPermission>((resolve, reject) => {
              // Older Safari takes a callback and returns nothing.
              const answer = api.requestPermission!(resolve)
              if (answer) answer.then(resolve, reject)
            }).catch(readPermission)
          : readPermission()
      if (current !== generation) return
      if (permission !== 'granted') {
        request = null
        emit()
        return
      }
      try {
        await locked(async () => {
          if (current !== generation) throw STALE
          const registration = await install(target)
          let subscription = await registration.pushManager.getSubscription()
          // The endpoint of a subscription of this user replaced by this click.
          let replaced: string | null = null
          if (subscription && !madeWith(subscription, key)) {
            // A subscription of an older key is replaced in the browser
            // only: the server's device goes when the new one is saved
            // (through the device cookie), never on a retry's guess.
            if (current !== generation) throw STALE
            replaced = subscription.endpoint
            await subscription.unsubscribe()
            subscription = null
          }
          let made: PushSubscriptionLike | undefined
          subscription ??= made = await subscribeBrowser(registration, key)
          try {
            try {
              await save(current, subscription)
            } catch (error) {
              // A page rendered before the app rotated its keys subscribed
              // with the old one: the server's 409 carries the current key,
              // used as the check of each page uses it. Once: a second
              // failure is the click's failure.
              const changed = changedKeyOf(error)
              if (changed === undefined) throw error
              if (current !== generation) throw STALE
              learnKey(target, changed)
              if (subscription !== made) replaced = subscription.endpoint
              await subscription.unsubscribe()
              subscription = made = await subscribeBrowser(registration, base64UrlBytes(changed))
              await save(current, subscription)
            }
          } catch (error) {
            // The browser and the server agree: what this click made goes.
            await made?.unsubscribe().catch(() => {})
            throw error
          }
          // Saved: the replaced subscription's row goes (see `check`).
          if (current === generation && replaced !== subscription.endpoint) {
            await removeReplaced(replaced)
          }
        })
        if (current !== generation) return
        subscribed = true
        request = null
        reloadDevices()
      } catch (error) {
        if (current !== generation) return
        subscribed = false
        request = { action: 'subscribe', status: failureOf(error) }
      }
      emit()
    },

    async disable() {
      if (pending() || settings === null) return
      const current = generation
      const target = settings
      request = { action: 'unsubscribe', status: 'pending' }
      emit()
      try {
        await locked(async () => {
          if (current !== generation) throw STALE
          const registration = environment === null ? await registrationOf(target) : undefined
          const subscription = (await registration?.pushManager.getSubscription()) ?? null
          if (!subscription) return
          if (current !== generation) throw STALE
          // The server forgets it first: a request that fails, or any answer
          // but `{ subscribed: false }`, leaves the device on.
          if (
            subscribedOf(await http.pushUnsubscribe(subscription.endpoint, { current: true })) !==
            false
          ) {
            throw new Error('The push subscription was not removed.')
          }
          await subscription.unsubscribe().catch(() => {})
        })
        if (current !== generation) return
        subscribed = false
        request = null
        reloadDevices()
      } catch {
        if (current !== generation) return
        request = { action: 'unsubscribe', status: 'failed' }
      }
      emit()
    },

    loadDevices,

    async removeDevice(id) {
      if (removing.has(id) || !devices?.some((device) => device.id === id)) return
      const current = generation
      removing.add(id)
      showDevices()
      try {
        const answer = readDevices(await http.removePushDevice(id))
        if (current !== generation) return
        devices = answer ?? devices?.filter((device) => device.id !== id) ?? null
        devicesVersion++
      } catch (error) {
        if (current !== generation) return
        opts.onFailure?.(error)
      }
      removing.delete(id)
      showDevices()
    },

    reset,

    hydrate(value, hydrateOpts) {
      if (destroyed) return
      const next = readSettings(value)
      const switched = inboxSwitched
      inboxSwitched = false
      if (next === null) {
        if (settings !== null || attached) {
          // Push left the prop (a sign-out): the person's pushes on screen
          // leave it too. A page from history is no word of the server's.
          if (settings !== null && !hydrateOpts?.stale) void closeAll(settings)
          // Push went off: what runs for it changes nothing any more.
          generation++
          settings = null
          subscribed = false
          told = undefined
          request = null
          checked = false
          devices = shownDevices = null
          removing.clear()
          detach()
        }
        emit()
        return
      }
      // Another person: the previous one's state, answers and pushes go.
      // Both keys known decide; with one missing (a server upgraded or
      // downgraded between two pages), whether the inbox switched does.
      if (settings !== null) {
        const other =
          settings.owner !== undefined && next.owner !== undefined
            ? settings.owner !== next.owner
            : switched
        if (other) reset()
      } else if (
        lastKnown?.owner !== undefined &&
        next.owner !== undefined &&
        lastKnown.owner !== next.owner
      ) {
        // The last person was seen before pages without push (from
        // history, say): their pushes leave the screen now.
        void closeAll(lastKnown)
        reset()
      }
      if (lastKnown?.owner !== next.owner) told409 = null
      settings = lastKnown = next
      attach()
      // A page from history (or a prefetch) was rendered some time ago: its
      // mark is older than what this page found out.
      if (!hydrateOpts?.stale && next.subscribed !== told) subscribed = told = next.subscribed
      permission = readPermission()
      emit()
      check()
    },

    async registration() {
      if (settings === null || environment !== null) return undefined
      try {
        const registration = await registrationOf(settings)
        return registration?.active ? registration : undefined
      } catch {
        return undefined
      }
    },

    destroy() {
      if (destroyed) return
      destroyed = true
      generation++
      detach()
      settings = null
      emit()
    },
  }

  return store
}
