// Adapted from inertiaui/notifications (js/push.test.ts: the fake browser), MIT, © Protone Media B.V.
//
// A browser with service workers, the Push API, notifications, Web Locks
// and a permission, as far as the options leave them in, for the push
// store's tests and the components'.
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { base64UrlBytes, type PushEnvironment } from '../../src/client/core/push_store.ts'
import type { InboxPushSettings } from '../../src/wire.ts'
import { FakeLockManager } from './fake_locks.ts'
import type { RecordedRequest } from './helpers.ts'
import { BASE, ok, tick } from './inbox_setup.ts'

export const encode = (bytes: number[]): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')

/** The app's public VAPID key, and the key it had before it rotated them. */
export const KEY = encode(Array.from({ length: 65 }, (_, index) => (index * 7 + 4) % 256))
export const PREVIOUS_KEY = encode(Array.from({ length: 65 }, (_, index) => (index * 11 + 4) % 256))

export const WORKER = `${BASE}/push/worker.js?v=2f1c`
export const SCRIPT = `https://app.test${WORKER}`
export const SCOPE = `https://app.test${BASE}/push/`

export const DESKTOP =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
export const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
export const IPAD =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15'

/** The `push` key of the shared prop, of the person `owner` (the server's opaque key). */
export const settings = (
  subscribed = false,
  publicKey = KEY,
  owner = 'person-1'
): InboxPushSettings => ({
  publicKey,
  worker: WORKER,
  subscribed,
  owner,
})

/** Lets the store's requests, the locks and the browser's promises settle. */
export const settle = async () => {
  for (let i = 0; i < 4; i++) await tick()
}

let endpoints = 0

export class FakeSubscription {
  endpoint = `https://fcm.googleapis.com/fcm/send/device-${++endpoints}`
  options: { userVisibleOnly: boolean; applicationServerKey: ArrayBuffer }
  unsubscribed = 0
  constructor(
    private registration: FakeRegistration,
    key: Uint8Array,
    private log: string[]
  ) {
    this.options = { userVisibleOnly: true, applicationServerKey: new Uint8Array(key).buffer }
  }
  async unsubscribe() {
    this.unsubscribed++
    this.log.push(`browser unsubscribe ${this.endpoint}`)
    if (this.registration.subscription === this) this.registration.subscription = null
    return true
  }
  toJSON() {
    return {
      endpoint: this.endpoint,
      expirationTime: null,
      keys: { p256dh: 'BPublicKeyOfTheBrowser', auth: 'AuthSecret' },
    }
  }
}

/** A notification the worker (or the alerts) showed through the registration. */
export class Shown {
  closed = false
  constructor(
    public tag: string,
    public data: { id?: string; navigate?: string } = {}
  ) {}
  close() {
    this.closed = true
  }
}

export class FakeRegistration {
  active: { scriptURL: string } | null = null
  installing: unknown = null
  waiting = null
  subscription: FakeSubscription | null = null
  shown: Shown[] = []
  subscribeError: unknown
  subscribeCalls: Array<{ userVisibleOnly: boolean; applicationServerKey: Uint8Array }> = []
  tagQueries: Array<string | undefined> = []
  pushManager = {
    getSubscription: async () => this.subscription,
    subscribe: async (options: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) => {
      this.subscribeCalls.push(options)
      this.log.push('browser subscribe')
      if (this.subscribeError) {
        const error = this.subscribeError
        if (this.failOnce) this.subscribeError = undefined
        throw error
      }
      this.subscription = new FakeSubscription(this, options.applicationServerKey, this.log)
      return this.subscription
    },
  }
  failOnce = false
  constructor(
    public scope: string,
    private log: string[]
  ) {}
  async getNotifications(filter: { tag?: string } = {}) {
    this.tagQueries.push(filter.tag)
    return this.shown.filter((n) => !n.closed && (filter.tag === undefined || n.tag === filter.tag))
  }
  async showNotification(title: string, options: NotificationOptions = {}) {
    this.shown.push(new Shown(options.tag ?? title, options.data as Shown['data']))
  }
  /** Subscribes the registration, as if push was turned on before this page. */
  subscribed(key = KEY) {
    this.subscription = new FakeSubscription(this, base64UrlBytes(key), this.log)
    return this.subscription
  }
}

export interface BrowserOptions {
  secure?: boolean
  serviceWorker?: boolean
  pushManager?: boolean
  notification?: boolean
  permission?: NotificationPermission
  /** What the user answers to the permission prompt. */
  prompt?: NotificationPermission
  userAgent?: string
  maxTouchPoints?: number
  /** Opened from the Home Screen (`display-mode: standalone`). */
  standalone?: boolean
  brave?: boolean
  /** Web Locks (a secure origin has them). */
  locks?: boolean
  /** `navigator.permissions` (Safari before 16 has none for notifications). */
  permissions?: boolean
  /** The page links a web app manifest (`<link rel="manifest">`); on by default. */
  manifest?: boolean
}

/**
 * One browser: its registrations, its permission, its locks and the log of
 * what the page did in it, shared by the tabs (stores) a test opens in it.
 */
export function browser(options: BrowserOptions = {}) {
  const log: string[] = []
  const registrations = new Map<string, FakeRegistration>()
  const calls = { register: [] as Array<[string, { scope: string }]>, getRegistration: 0, start: 0 }
  const listeners = { message: 0, visibility: 0, permission: 0 }
  const container = Object.assign(new EventTarget(), {
    async register(script: string, opts: { scope: string }) {
      calls.register.push([script, opts])
      log.push('register')
      if (container.registerError) {
        const error = container.registerError
        container.registerError = undefined
        throw error
      }
      const registration = registrations.get(opts.scope) ?? new FakeRegistration(opts.scope, log)
      if (container.stuck) {
        // A worker that stays `installing` for good (its script hangs).
        registration.active = null
        registration.installing = Object.assign(new EventTarget(), { state: 'installing' }) as never
        registrations.set(opts.scope, registration)
        return registration
      }
      registration.installing = null
      registration.active = { scriptURL: script }
      registrations.set(opts.scope, registration)
      return registration
    },
    registerError: undefined as unknown,
    stuck: false,
    // Like a browser: the registration with the longest scope the url starts with.
    async getRegistration(url: string) {
      calls.getRegistration++
      return [...registrations.values()]
        .filter(({ scope }) => url.startsWith(scope))
        .sort((a, b) => b.scope.length - a.scope.length)[0]
    },
    startMessages() {
      calls.start++
    },
  })
  const addMessage = container.addEventListener.bind(container)
  const removeMessage = container.removeEventListener.bind(container)
  container.addEventListener = ((type: string, listener: EventListener) => {
    if (type === 'message') listeners.message++
    addMessage(type, listener)
  }) as typeof container.addEventListener
  container.removeEventListener = ((type: string, listener: EventListener) => {
    if (type === 'message') listeners.message--
    removeMessage(type, listener)
  }) as typeof container.removeEventListener

  class Permission {
    static permission: NotificationPermission = options.permission ?? 'default'
    static requests = 0
    static async requestPermission() {
      Permission.requests++
      log.push('ask permission')
      return (Permission.permission = options.prompt ?? 'granted')
    }
  }

  const page = Object.assign(new EventTarget(), {
    visibilityState: 'visible' as DocumentVisibilityState,
    querySelector: (selector: string) =>
      selector === 'link[rel~="manifest"]' && options.manifest !== false ? {} : null,
  })
  const addPage = page.addEventListener.bind(page)
  const removePage = page.removeEventListener.bind(page)
  page.addEventListener = ((type: string, listener: EventListener) => {
    if (type === 'visibilitychange') listeners.visibility++
    addPage(type, listener)
  }) as typeof page.addEventListener
  page.removeEventListener = ((type: string, listener: EventListener) => {
    if (type === 'visibilitychange') listeners.visibility--
    removePage(type, listener)
  }) as typeof page.removeEventListener

  const status = Object.assign(new EventTarget(), { state: 'prompt' })
  const addStatus = status.addEventListener.bind(status)
  const removeStatus = status.removeEventListener.bind(status)
  status.addEventListener = ((type: string, listener: EventListener) => {
    if (type === 'change') listeners.permission++
    addStatus(type, listener)
  }) as typeof status.addEventListener
  status.removeEventListener = ((type: string, listener: EventListener) => {
    if (type === 'change') listeners.permission--
    removeStatus(type, listener)
  }) as typeof status.removeEventListener
  let queries = 0

  const locks = new FakeLockManager()
  const lockRequests: string[] = []
  const lockApi = {
    request(name: string, opts: object, callback: () => unknown) {
      lockRequests.push(name)
      return locks.request(name, opts, callback)
    },
  }
  const assigned: string[] = []

  const env: PushEnvironment = {
    window: {
      isSecureContext: options.secure ?? true,
      location: {
        href: 'https://app.test/settings/notifications',
        assign: (url: string) => void assigned.push(url),
      },
      matchMedia: (query: string) => ({
        matches: query === '(display-mode: standalone)' && options.standalone === true,
      }),
      ...(options.pushManager === false ? {} : { PushManager: class {} }),
    },
    navigator: {
      userAgent: options.userAgent ?? DESKTOP,
      maxTouchPoints: options.maxTouchPoints ?? 0,
      ...(options.serviceWorker === false ? {} : { serviceWorker: container as never }),
      ...(options.brave ? { brave: {} } : {}),
      ...(options.locks === false ? {} : { locks: lockApi }),
      ...(options.permissions === false
        ? {}
        : {
            permissions: {
              query: async () => {
                queries++
                return status
              },
            },
          }),
    },
    Notification: options.notification === false ? null : Permission,
    document: page,
  }

  /** A registration of the package's worker from an earlier page, or of another scope (the app's own). */
  const installed = (scope = SCOPE, script = SCRIPT) => {
    const registration = new FakeRegistration(scope, log)
    registration.active = { scriptURL: script }
    registrations.set(scope, registration)
    return registration
  }

  return {
    env,
    log,
    calls,
    listeners,
    container,
    page,
    status,
    locks,
    lockRequests,
    assigned,
    Notification: Permission,
    installed,
    queries: () => queries,
    registration: () => registrations.get(SCOPE),
  }
}

export type Browser = ReturnType<typeof browser>

/** How the push routes answer, unless a test says otherwise. */
export type Answer = (req: RecordedRequest) => HttpResponseLike | Promise<HttpResponseLike>

export const subscribed = (value: boolean) => ok({ subscribed: value })
export const failed: HttpResponseLike = { status: 500, headers: {}, data: {} }
