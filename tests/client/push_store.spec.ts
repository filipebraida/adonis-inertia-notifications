// Adapted from inertiaui/notifications (js/push.test.ts, js/pushArrivals.test.ts), MIT, © Protone Media B.V.
//
// Where it departs from it, on purpose: the page never subscribes a device by itself
// (only `enable()` and a rotated key of a device the server knows do), it
// re-saves any subscription the browser holds with `refresh: true`, and it
// releases one only when THAT answer says the server does not know it as
// this user's. Every subscribe, refresh, unsubscribe and release runs under
// one cross-tab Web Lock, held until the server's answer arrives.
import { test } from '@japa/runner'

import { InboxHttp } from '../../src/client/core/http.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { createInboxApi, type InboxApi } from '../../src/client/core/inbox_store.ts'
import { getNotificationsClient, initNotifications } from '../../src/client/core/init.ts'
import type { InitOptions } from '../../src/client/core/init.ts'
import {
  INITIAL_PUSH,
  PUSH_LOCK,
  PUSH_SHOWN_MESSAGE,
  PUSH_VISIT_MESSAGE,
  base64UrlBytes,
  createPushStore,
  type PushState,
  type PushStore,
  setPushEnvironment,
} from '../../src/client/core/push_store.ts'
import { pushDeviceView } from '../../src/client/ui/push_device.ts'
import type { InboxPushSettings, PushDevice } from '../../src/wire.ts'
import { fakeAdapter } from './fake_adapter.ts'
import {
  IPAD,
  IPHONE,
  KEY,
  encode,
  PREVIOUS_KEY,
  SCOPE,
  SCRIPT,
  Shown,
  browser,
  failed,
  settings,
  settle,
  subscribed,
  type Answer,
  type Browser,
  type FakeRegistration,
} from './fake_push.ts'
import { fakeBindings, type FakeBindings, type RecordedRequest } from './helpers.ts'
import { BASE, counts, item, ok, prop } from './inbox_setup.ts'

/**
 * A tab with a push store, on a page whose shared prop has `push`, for the
 * signed-in user `user:1`. Push routes answer like the package's (a device
 * the server knows: `refresh` answers true), unless `answer` says otherwise.
 */
function tab(
  b: Browser,
  push: InboxPushSettings | null = settings(),
  answer?: Answer,
  extra: {
    seesToast?: (id: string) => boolean
    bindings?: FakeBindings
    inboxRoutes?: Record<string, HttpResponseLike>
    activationTimeout?: number
  } = {}
) {
  const bindings = extra.bindings ?? fakeBindings()
  const requests: RecordedRequest[] = []
  bindings.respond((req) => {
    if (req.url.startsWith(`${BASE}/push/`)) {
      requests.push(req)
      b.log.push(`${req.method} ${req.url.slice(BASE.length)}`)
      if (answer) return answer(req)
      if (req.url.endsWith('/push/devices')) return ok({ devices: [] })
      return subscribed(req.url.endsWith('/push/subscribe'))
    }
    return extra.inboxRoutes?.[`${req.method} ${req.url}`] ?? { status: 404, headers: {}, data: {} }
  })
  let api: InboxApi
  const http = new InboxHttp(bindings, {
    baseUrl: () => api.store.getSnapshot().url,
    uid: () => null,
  })
  api = createInboxApi(http, { bindings })
  api.hydrate(prop({ identity: 'user:1', counts: counts(1, 1, 1) }))
  const failures: unknown[] = []
  // Its own requests, as `initNotifications` gives it: the inbox's switch
  // aborts the inbox's, not the person's device's.
  const pushHttp = new InboxHttp(bindings, {
    baseUrl: () => api.store.getSnapshot().url,
    uid: () => null,
  })
  const store = createPushStore({
    http: pushHttp,
    inbox: api,
    bindings,
    env: b.env,
    seesToast: extra.seesToast,
    onFailure: (error) => failures.push(error),
    activationTimeout: extra.activationTimeout,
  })
  store.hydrate(push)
  /** The next page of the app, as `initNotifications` hands it over: the inbox first. */
  const show = (next: InboxPushSettings | null | undefined, identity = 'user:1', at = 2) => {
    api.hydrate(prop({ identity, counts: counts(1, 1, at) }))
    store.hydrate(next)
  }
  const signOut = () => {
    api.hydrate(null)
    store.hydrate(undefined)
  }
  return {
    store,
    api,
    bindings,
    requests,
    failures,
    show,
    signOut,
    state: (): PushState => store.getSnapshot(),
    urls: () => requests.map((r) => `${r.method} ${r.url.slice(BASE.length)}`),
  }
}

/** Clicks the device control's button, as the component does. */
const press = (store: PushStore) =>
  pushDeviceView(store.getSnapshot())?.button?.action === 'subscribe'
    ? store.enable()
    : store.disable()

test.group('push store | push off', () => {
  test('without the push key nothing is read, registered, locked or listened to', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const t = tab(b, null)
    await settle()
    t.show(undefined)
    await settle()

    assert.deepInclude(t.state(), { available: false, subscribed: false, reason: null })
    assert.isNull(pushDeviceView(t.state()))
    assert.equal(b.calls.getRegistration, 0)
    assert.deepEqual(b.calls.register, [])
    assert.equal(b.calls.start, 0)
    assert.deepEqual(b.lockRequests, [])
    assert.deepEqual(b.listeners, { message: 0, visibility: 0, permission: 0 })
    assert.equal(b.queries(), 0)
    assert.deepEqual(t.requests, [])
  })

  test('push turned off on a later page lets go of every listener', async ({ assert }) => {
    const b = browser()
    const t = tab(b)
    await settle()
    assert.deepEqual(b.listeners, { message: 1, visibility: 1, permission: 1 })
    t.show(undefined)
    await settle()
    assert.deepEqual(b.listeners, { message: 0, visibility: 0, permission: 0 })
    assert.isFalse(t.state().available)
  })
})

test.group('push store | the state of push on this device', () => {
  test('is off until the user turns it on', ({ assert }) => {
    const b = browser()
    const t = tab(b)
    assert.deepEqual(t.state(), {
      available: true,
      supported: true,
      permission: 'default',
      subscribed: false,
      busy: false,
      reason: null,
      request: null,
      devices: null,
    })
    assert.equal(pushDeviceView(t.state())?.state, 'off')
  })

  test('is on while the server knows the subscription this browser holds', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const t = tab(b, settings(true))
    await settle()
    assert.deepInclude(t.state(), { subscribed: true, reason: null })
    assert.equal(pushDeviceView(t.state())?.state, 'on')
  })

  test('tells that push needs a secure connection', ({ assert }) => {
    const t = tab(browser({ secure: false, serviceWorker: false, pushManager: false }))
    assert.deepInclude(t.state(), { supported: false, reason: 'insecure' })
    assert.equal(pushDeviceView(t.state())?.state, 'insecure')
  })

  test('hides in a browser without web push', ({ assert }) => {
    assert.isNull(pushDeviceView(tab(browser({ pushManager: false })).state()))
    assert.equal(tab(browser({ serviceWorker: false })).state().reason, 'unsupported')
    assert.equal(tab(browser({ notification: false })).state().reason, 'unsupported')
    // Safari before 16 on a Mac, which a touch screen does not make an iPad.
    assert.equal(
      tab(browser({ userAgent: IPAD, pushManager: false, notification: false })).state().reason,
      'unsupported'
    )
  })

  test('asks iPhone and iPad users to open the site from the Home Screen', ({ assert }) => {
    const iphone = tab(browser({ userAgent: IPHONE, pushManager: false, notification: false }))
    assert.equal(pushDeviceView(iphone.state())?.state, 'home-screen')
    // An iPad asks for desktop pages: only its touch screen tells it from a Mac.
    assert.equal(
      tab(
        browser({ userAgent: IPAD, maxTouchPoints: 5, pushManager: false, notification: false })
      ).state().reason,
      'home-screen'
    )
    // Opened from the Home Screen, on an iOS with web push.
    assert.deepInclude(tab(browser({ userAgent: IPHONE, standalone: true })).state(), {
      supported: true,
      reason: null,
    })
    // Opened from the Home Screen, on an iOS without it.
    assert.equal(
      tab(
        browser({ userAgent: IPHONE, standalone: true, pushManager: false, notification: false })
      ).state().reason,
      'unsupported'
    )
  })

  // Without a manifest, the Home Screen opens a
  // Safari tab again, so the instruction could never succeed.
  test('without a web app manifest, an iPhone or iPad is told push is not available', ({
    assert,
  }) => {
    const iphone = tab(
      browser({ userAgent: IPHONE, pushManager: false, notification: false, manifest: false })
    )
    assert.equal(iphone.state().reason, 'unsupported')
    assert.isNull(pushDeviceView(iphone.state()))
    assert.equal(
      tab(
        browser({
          userAgent: IPAD,
          maxTouchPoints: 5,
          pushManager: false,
          notification: false,
          manifest: false,
        })
      ).state().reason,
      'unsupported'
    )
  })

  test('tells how to allow notifications the user blocked, also for a device the server knows', ({
    assert,
  }) => {
    const t = tab(browser({ permission: 'denied' }), settings(true))
    assert.deepInclude(t.state(), { permission: 'denied', subscribed: false, reason: 'blocked' })
    assert.equal(pushDeviceView(t.state())?.state, 'blocked')
  })

  test('follows the permission the user changes in the site settings', async ({ assert }) => {
    const b = browser({ permission: 'denied' })
    const t = tab(b)
    await settle()

    b.Notification.permission = 'default'
    b.page.dispatchEvent(new Event('visibilitychange'))
    assert.deepInclude(t.state(), { permission: 'default', reason: null })

    // Where the Permissions API tells it while the page stays visible.
    b.Notification.permission = 'denied'
    b.status.dispatchEvent(new Event('change'))
    assert.deepInclude(t.state(), { permission: 'denied', reason: 'blocked' })
  })

  test('tells Brave users to turn on Google services for push messaging', async ({ assert }) => {
    const b = browser({ brave: true })
    const t = tab(b)
    b.installed().subscribeError = new DOMException('Registration failed', 'AbortError')
    await t.store.enable()
    assert.deepInclude(t.state(), { subscribed: false, busy: false, reason: 'brave' })
    assert.deepInclude(pushDeviceView(t.state()), { state: 'brave' })
  })

  test('shows a request that failed with a button that tries again', async ({ assert }) => {
    const b = browser()
    let failing = true
    const t = tab(b, settings(), () => (failing ? failed : subscribed(true)))
    await t.store.enable()
    assert.equal(pushDeviceView(t.state())?.state, 'failed')
    assert.equal(pushDeviceView(t.state())?.button?.action, 'subscribe')

    failing = false
    await press(t.store)
    assert.deepInclude(t.state(), { subscribed: true, reason: null, request: null })
  })

  test('is busy while push turns on, and ignores another click meanwhile', async ({ assert }) => {
    const b = browser()
    let answer!: (res: HttpResponseLike) => void
    const t = tab(b, settings(), () => new Promise((resolve) => (answer = resolve)))
    const enabling = t.store.enable()
    void t.store.enable()
    assert.deepInclude(pushDeviceView(t.state()), { state: 'busy' })
    assert.equal(pushDeviceView(t.state())?.button?.action, 'subscribe')
    assert.equal(b.Notification.requests, 1)

    await settle()
    answer(subscribed(true))
    await enabling
    assert.deepInclude(t.state(), { busy: false, subscribed: true })
  })

  test('is busy while push turns off', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    let answer!: (res: HttpResponseLike) => void
    const t = tab(b, settings(true), (req) =>
      req.url.endsWith('/unsubscribe')
        ? new Promise((resolve) => (answer = resolve))
        : subscribed(true)
    )
    await settle()
    const disabling = t.store.disable()
    assert.deepInclude(pushDeviceView(t.state()), { state: 'busy' })
    assert.equal(pushDeviceView(t.state())?.button?.action, 'unsubscribe')
    await settle()
    answer(subscribed(false))
    await disabling
    assert.deepInclude(t.state(), { busy: false, subscribed: false })
  })

  test('keeps the action of a request while the permission changes', async ({ assert }) => {
    const b = browser()
    let answer!: (res: HttpResponseLike) => void
    const t = tab(b, settings(), () => new Promise((resolve) => (answer = resolve)))
    const enabling = t.store.enable()
    await settle()
    // Allowing notifications in the prompt tells the page the permission changed.
    b.page.dispatchEvent(new Event('visibilitychange'))
    assert.deepInclude(t.state(), {
      permission: 'granted',
      busy: true,
      request: { action: 'subscribe', status: 'pending' },
    })
    answer(subscribed(true))
    await enabling
    assert.deepInclude(t.state(), { subscribed: true, busy: false, reason: null, request: null })
  })

  test('turning off fails, then the user resets the permission: the retry turns off', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const subscription = b.installed().subscribed()
    let failing = true
    const t = tab(b, settings(true), (req) =>
      req.url.endsWith('/unsubscribe') ? (failing ? failed : subscribed(false)) : subscribed(true)
    )
    await settle()
    await t.store.disable()
    b.Notification.permission = 'default'
    b.page.dispatchEvent(new Event('visibilitychange'))
    assert.deepInclude(t.state(), {
      reason: 'failed',
      request: { action: 'unsubscribe', status: 'failed' },
    })
    assert.equal(pushDeviceView(t.state())?.button?.action, 'unsubscribe')

    failing = false
    await press(t.store)
    assert.deepEqual(t.requests.at(-1)?.data, { endpoint: subscription.endpoint, current: true })
    assert.deepInclude(t.state(), { subscribed: false, reason: null, request: null })
  })
})

test.group('push store | turning push on and off', () => {
  test('asks for permission, registers the worker in its own scope, subscribes and saves', async ({
    assert,
  }) => {
    const b = browser()
    const t = tab(b)
    await t.store.enable()
    const registration = b.registration()!
    assert.equal(b.Notification.requests, 1)
    assert.deepEqual(b.calls.register, [[SCRIPT, { scope: SCOPE }]])
    assert.deepEqual(registration.subscribeCalls, [
      { userVisibleOnly: true, applicationServerKey: base64UrlBytes(KEY) },
    ])
    assert.deepEqual(
      t.requests.map((r) => [r.method, r.url, r.data]),
      [
        [
          'post',
          `${BASE}/push/subscribe`,
          {
            endpoint: registration.subscription!.endpoint,
            expirationTime: null,
            keys: { p256dh: 'BPublicKeyOfTheBrowser', auth: 'AuthSecret' },
            applicationServerKey: KEY,
          },
        ],
      ]
    )
    assert.deepInclude(t.state(), {
      permission: 'granted',
      subscribed: true,
      busy: false,
      reason: null,
    })
  })

  test('asks for permission first, synchronously, while the click counts as a gesture', async ({
    assert,
  }) => {
    const b = browser()
    const t = tab(b)
    const enabling = t.store.enable()
    assert.equal(b.Notification.requests, 1)
    assert.equal(b.calls.getRegistration, 0)
    assert.deepEqual(b.lockRequests, [])
    await enabling
    assert.equal(b.log[0], 'ask permission')
  })

  test('nothing asks for the permission while the page loads and checks', async ({ assert }) => {
    const b = browser()
    b.installed().subscribed()
    const t = tab(b, settings(true))
    await settle()
    t.show(settings(true))
    await settle()
    assert.equal(b.Notification.requests, 0)
  })

  test('stops when the user blocks notifications in the prompt, or closes it', async ({
    assert,
  }) => {
    const denied = browser({ prompt: 'denied' })
    const t = tab(denied)
    await t.store.enable()
    assert.deepEqual(denied.calls.register, [])
    assert.deepEqual(t.requests, [])
    assert.deepInclude(t.state(), { permission: 'denied', busy: false, reason: 'blocked' })

    const closed = browser({ prompt: 'default' })
    const u = tab(closed)
    await u.store.enable()
    assert.deepEqual(closed.calls.register, [])
    assert.deepInclude(u.state(), { permission: 'default', busy: false, reason: null })
    assert.equal(pushDeviceView(u.state())?.state, 'off')
  })

  test('keeps the subscription the browser has for the key', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const subscription = b.installed().subscribed()
    const t = tab(b, settings(true))
    await settle()
    await t.store.disable()
    b.installed()
    const again = b.registration()!.subscribed()
    await t.store.enable()
    assert.equal(again.unsubscribed, 0)
    assert.equal(t.requests.at(-1)?.data?.endpoint, again.endpoint)
    assert.notEqual(subscription.endpoint, again.endpoint)
  })

  test('undoes the subscription it made when saving fails', async ({ assert }) => {
    const b = browser()
    const t = tab(b, settings(), () => failed)
    await t.store.enable()
    const registration = b.registration()!
    assert.lengthOf(registration.subscribeCalls, 1)
    assert.isNull(registration.subscription)
    assert.deepInclude(t.state(), { subscribed: false, busy: false, reason: 'failed' })
  })

  test('reports a service worker that does not install', async ({ assert }) => {
    const b = browser()
    const t = tab(b)
    b.container.registerError = new TypeError('A bad HTTP response code (404) was received.')
    await t.store.enable()
    assert.deepInclude(t.state(), { subscribed: false, reason: 'failed' })
    assert.deepEqual(t.requests, [])
  })

  test('turns off on the server first, then in the browser', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const subscription = b.installed().subscribed()
    const t = tab(b, settings(true))
    await settle()
    b.log.length = 0
    await t.store.disable()
    assert.deepEqual(b.log, [
      'post /push/unsubscribe',
      `browser unsubscribe ${subscription.endpoint}`,
    ])
    // the browser's own subscription, so the server also
    // removes the device its cookie names (an endpoint renewed since).
    assert.deepEqual(t.requests.at(-1)?.data, { endpoint: subscription.endpoint, current: true })
    assert.deepInclude(t.state(), { subscribed: false, busy: false, reason: null })
  })

  test('stays on when the server fails to turn it off', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const subscription = b.installed().subscribed()
    const t = tab(b, settings(true), (req) =>
      req.url.endsWith('/unsubscribe') ? failed : subscribed(true)
    )
    await settle()
    await t.store.disable()
    assert.equal(subscription.unsubscribed, 0)
    assert.deepInclude(t.state(), { subscribed: true, reason: 'failed' })
    assert.deepInclude(pushDeviceView(t.state()), { state: 'failed' })
    assert.equal(pushDeviceView(t.state())?.button?.action, 'unsubscribe')
  })
})

test.group('push store | the check of each page', () => {
  test('re-saves the subscription the browser holds once per page, with refresh, without asking', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const subscription = b.installed().subscribed()
    const t = tab(b, settings(true))
    await settle()
    // The next Inertia page: same page load, no new check.
    t.show(settings(true))
    await settle()
    assert.deepEqual(
      t.requests.map((r) => [r.url, r.data]),
      [
        [
          `${BASE}/push/subscribe`,
          { ...subscription.toJSON(), applicationServerKey: KEY, refresh: true },
        ],
      ]
    )
    assert.equal(b.Notification.requests, 0)
    assert.lengthOf(b.registration()!.subscribeCalls, 0)
    assert.isTrue(t.state().subscribed)
  })

  test('releases a subscription the server does not know as this user’s: release, then the browser', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const subscription = b.installed().subscribed()
    const t = tab(b, settings(false), (req) => subscribed(!req.url.endsWith('/push/subscribe')))
    await settle()
    assert.deepEqual(b.log, [
      'post /push/subscribe',
      'post /push/release',
      `browser unsubscribe ${subscription.endpoint}`,
    ])
    assert.deepEqual(t.requests[1].data, { endpoint: subscription.endpoint })
    assert.lengthOf(b.registration()!.subscribeCalls, 0)
    assert.deepInclude(t.state(), { subscribed: false, reason: null })
  })

  test('a device removed from another device: the refresh refuses it and the page lets it go', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const subscription = b.installed().subscribed()
    const t = tab(b, settings(true), (req) => subscribed(!req.url.endsWith('/push/subscribe')))
    await settle()
    assert.deepEqual(t.urls(), ['post /push/subscribe', 'post /push/release'])
    assert.equal(subscription.unsubscribed, 1)
    assert.deepInclude(t.state(), { subscribed: false, reason: null })
  })

  test('never releases on the prop alone: a lagging page says false, the refresh says true', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const subscription = b.installed().subscribed()
    const t = tab(b, settings(false))
    await settle()
    assert.deepEqual(t.urls(), ['post /push/subscribe'])
    assert.equal(subscription.unsubscribed, 0)
    assert.isTrue(t.state().subscribed)
    // A later page rendered from the same lagging read changes nothing.
    t.show(settings(false))
    await settle()
    assert.isTrue(t.state().subscribed)
  })

  test('a refresh that fails releases nothing and keeps the device as the prop says', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const subscription = b.installed().subscribed()
    const t = tab(b, settings(true), () => failed)
    await settle()
    assert.deepEqual(t.urls(), ['post /push/subscribe'])
    assert.equal(subscription.unsubscribed, 0)
    assert.deepInclude(t.state(), { subscribed: true, reason: null })
  })

  test('never subscribes by itself: a browser that lost its subscription shows off', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed()
    const t = tab(b, settings(true))
    await settle()
    assert.lengthOf(b.registration()!.subscribeCalls, 0)
    assert.deepEqual(t.requests, [])
    assert.deepInclude(t.state(), { subscribed: false, reason: null })
    assert.equal(pushDeviceView(t.state())?.state, 'off')
  })

  test('never registers a worker in a browser that never turned push on', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const t = tab(b, settings(false))
    await settle()
    assert.deepEqual(b.calls.register, [])
    assert.deepEqual(t.requests, [])
    assert.deepEqual(b.lockRequests, [])
    assert.isFalse(t.state().subscribed)
  })

  test('replaces the subscription of a rotated key on a device the server knows', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const previous = b.installed().subscribed(PREVIOUS_KEY)
    const t = tab(b, settings(true))
    await settle()
    const current = b.registration()!.subscription!
    // No `/push/unsubscribe` first. The server keeps the
    // old device (and the cookie) until the new subscription is saved,
    // which replaces it through the cookie.
    assert.deepEqual(b.log, [
      'post /push/subscribe',
      `browser unsubscribe ${previous.endpoint}`,
      'browser subscribe',
      'post /push/subscribe',
      // Saved: the old endpoint's row goes.
      'post /push/unsubscribe',
    ])
    assert.equal(t.requests[0].data?.refresh, true)
    assert.equal(t.requests[0].data?.applicationServerKey, PREVIOUS_KEY)
    assert.deepEqual(new Uint8Array(current.options.applicationServerKey), base64UrlBytes(KEY))
    assert.deepEqual(t.requests[1].data, { ...current.toJSON(), applicationServerKey: KEY })
    // The replaced endpoint only: the cookie names the new device, which stays.
    assert.deepEqual(t.requests[2].data, { endpoint: previous.endpoint })
    assert.isTrue(t.state().subscribed)
  })

  test('a rotated key on a device the server does not know is released, never subscribed', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const previous = b.installed().subscribed(PREVIOUS_KEY)
    const t = tab(b, settings(false), (req) => subscribed(!req.url.endsWith('/push/subscribe')))
    await settle()
    assert.deepEqual(t.urls(), ['post /push/subscribe', 'post /push/release'])
    assert.equal(previous.unsubscribed, 1)
    assert.lengthOf(b.registration()!.subscribeCalls, 0)
    assert.isFalse(t.state().subscribed)
  })

  test('a rotated key that cannot subscribe again shows failed, with a retry', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed(PREVIOUS_KEY)
    registration.subscribeError = new DOMException('Registration failed', 'AbortError')
    registration.failOnce = true
    const t = tab(b, settings(true))
    await settle()
    assert.deepInclude(t.state(), {
      subscribed: false,
      reason: 'failed',
      request: { action: 'subscribe', status: 'failed' },
    })
    // A later page rendered with the same answer keeps what this page found.
    t.show(settings(true))
    assert.deepInclude(t.state(), { subscribed: false, reason: 'failed' })

    await press(t.store)
    assert.isTrue(t.state().subscribed)
    assert.isNull(t.state().request)
  })

  test('leaves the device alone until the user allowed notifications', async ({ assert }) => {
    const b = browser({ permission: 'default' })
    b.installed().subscribed()
    const t = tab(b, settings(true))
    await settle()
    assert.equal(b.calls.getRegistration, 0)
    assert.deepEqual(t.requests, [])
  })

  test('checks once the user allows notifications while the page shows', async ({ assert }) => {
    const b = browser({ permission: 'default' })
    b.installed().subscribed()
    const t = tab(b, settings(true))
    await settle()
    b.Notification.permission = 'granted'
    b.status.dispatchEvent(new Event('change'))
    await settle()
    assert.deepEqual(t.urls(), ['post /push/subscribe'])
  })

  test("leaves the app's own service worker alone", async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const own = b.installed('https://app.test/', 'https://app.test/sw.js').subscribed(PREVIOUS_KEY)
    const t = tab(b, settings(false))
    await settle()
    assert.equal(own.unsubscribed, 0)
    assert.deepEqual(b.calls.register, [])
    assert.deepEqual(t.requests, [])
  })

  test('installs the version of the worker the page links', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    b.installed(SCOPE, `https://app.test${BASE}/push/worker.js?v=old`).subscribed()
    tab(b, settings(true))
    await settle()
    assert.deepEqual(b.calls.register, [[SCRIPT, { scope: SCOPE }]])
  })
})

test.group('push store | one lock for every write', () => {
  test('each subscribe, refresh, unsubscribe and release is sent while the lock is held', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed(PREVIOUS_KEY)
    const held: string[] = []
    const t = tab(b, settings(false), (req) => {
      held.push(`${req.url.slice(BASE.length)} ${b.locks.count(PUSH_LOCK).held}`)
      return subscribed(req.url.endsWith('/push/subscribe'))
    })
    await settle()
    await t.store.disable()
    await t.store.enable()
    assert.isTrue(held.length >= 4)
    assert.deepEqual(
      held.filter((line) => !line.endsWith(' 1')),
      []
    )
    assert.notEqual(PUSH_LOCK, 'adonis-inertia-notifications')
  })

  test('two tabs never interleave: the second waits for the first one’s answer', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const first = tab(b, settings(true), async (req) => {
      await gate
      return subscribed(req.url.endsWith('/push/subscribe'))
    })
    await settle()
    const second = tab(b, settings(true))
    const disabling = second.store.disable()
    await settle()
    // The first tab's refresh still waits: the second sent nothing yet.
    assert.deepEqual(first.urls(), ['post /push/subscribe'])
    assert.deepEqual(second.requests, [])
    release()
    await disabling
    assert.deepEqual(b.log.slice(0, 2), ['post /push/subscribe', 'post /push/unsubscribe'])
  })

  test('without Web Locks (an insecure origin has none) it runs all the same', async ({
    assert,
  }) => {
    const b = browser({ locks: false })
    const t = tab(b)
    await t.store.enable()
    assert.isTrue(t.state().subscribed)
  })
})

test.group('push store | devices', () => {
  const phone: PushDevice = {
    id: '1',
    browser: 'Safari',
    platform: 'iOS',
    activeAt: '2026-11-20T09:00:00.000Z',
    current: false,
  }
  const laptop: PushDevice = {
    id: '2',
    browser: 'Chrome',
    platform: 'macOS',
    activeAt: '2026-11-22T09:00:00.000Z',
    current: true,
  }
  const tablet: PushDevice = {
    id: '3',
    browser: null,
    platform: null,
    activeAt: '2026-11-01T09:00:00.000Z',
    current: false,
  }

  /** Answers like the routes, with the devices; holds the requests whose url ends with `held`. */
  const routes = (devices: PushDevice[], options: { held?: string; fail?: string } = {}) => {
    const releases: Array<() => void> = []
    const answer: Answer = async (req) => {
      if (options.held !== undefined && req.url.endsWith(options.held)) {
        await new Promise<void>((resolve) => releases.push(resolve))
      }
      if (options.fail !== undefined && req.url.includes(options.fail)) return failed
      if (req.method === 'delete') {
        const id = req.url.split('/').at(-1)
        devices = devices.filter((device) => device.id !== id)
        return ok({ devices })
      }
      if (req.url.endsWith('/push/devices')) return ok({ devices })
      return subscribed(req.url.endsWith('/push/subscribe'))
    }
    return { answer, release: () => releases.splice(0).forEach((fn) => fn()) }
  }

  test('no list until it loads, and only the devices the answer describes', async ({ assert }) => {
    const t = tab(browser(), settings(), () =>
      ok({
        devices: [
          laptop,
          { ...phone, browser: '', platform: 7 },
          { id: 4, activeAt: '2026-11-22T09:00:00Z' },
          { id: '5' },
          'tablet',
        ],
      })
    )
    assert.isNull(t.state().devices)
    await t.store.loadDevices()
    assert.deepEqual(t.state().devices, [laptop, { ...phone, browser: null, platform: null }])
    assert.deepEqual(t.urls(), ['get /push/devices'])
  })

  test('removes another device at once, and keeps it out once the server removed it', async ({
    assert,
  }) => {
    const { answer, release } = routes([laptop, phone, tablet], { held: '/1' })
    const t = tab(browser(), settings(), answer)
    await t.store.loadDevices()
    const removing = t.store.removeDevice(phone.id)
    assert.deepEqual(t.state().devices, [laptop, tablet])
    assert.deepEqual(
      [t.requests.at(-1)?.method, t.requests.at(-1)?.url],
      ['delete', `${BASE}/push/devices/1`]
    )
    release()
    await removing
    assert.deepEqual(t.state().devices, [laptop, tablet])
    assert.deepEqual(t.failures, [])
  })

  test('puts a device back in its place and reports the failure when removing it fails', async ({
    assert,
  }) => {
    const { answer } = routes([laptop, phone, tablet], { fail: '/push/devices/' })
    const t = tab(browser(), settings(), answer)
    await t.store.loadDevices()
    await t.store.removeDevice(phone.id)
    assert.deepEqual(t.state().devices, [laptop, phone, tablet])
    assert.lengthOf(t.failures, 1)
  })

  test('keeps a removed device out of a list that loaded before the server removed it', async ({
    assert,
  }) => {
    const { answer, release } = routes([laptop, phone], { held: '/push/devices' })
    const t = tab(browser(), settings(), answer)
    const first = t.store.loadDevices()
    release()
    await first
    const loading = t.store.loadDevices()
    await t.store.removeDevice(phone.id)
    release()
    await loading
    assert.deepEqual(t.state().devices, [laptop])
  })

  test('loads the list again once this device turns push on or off, while the list shows', async ({
    assert,
  }) => {
    const { answer } = routes([laptop])
    const t = tab(browser({ permission: 'granted' }), settings(), answer)
    const lists = () => t.requests.filter((r) => r.url.endsWith('/push/devices'))
    await t.store.enable()
    assert.lengthOf(lists(), 0)
    await t.store.loadDevices()
    await t.store.disable()
    await settle()
    await t.store.enable()
    await settle()
    assert.lengthOf(lists(), 3)
  })

  test('forgets the devices of the previous user', async ({ assert }) => {
    const t = tab(browser(), settings(), routes([laptop, phone]).answer)
    await t.store.loadDevices()
    t.show(settings(false, KEY, 'person-2'), 'user:2')
    assert.isNull(t.state().devices)
  })
})

test.group('push store | another user', () => {
  test('forgets the state of the previous user, and checks again for the next', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const t = tab(b, settings(true))
    await settle()
    assert.isTrue(t.state().subscribed)

    t.signOut()
    assert.deepInclude(t.state(), { available: false, subscribed: false })

    // Another user signs in on the same computer: the server does not know it as theirs.
    const answer = (req: RecordedRequest) => subscribed(!req.url.endsWith('/push/subscribe'))
    t.bindings.respond((req) => {
      t.requests.push(req)
      return answer(req)
    })
    t.show(settings(false, KEY, 'person-2'), 'user:2')
    await settle()
    assert.deepInclude(t.state(), { available: true, subscribed: false })
    assert.deepEqual(t.urls(), [
      'post /push/subscribe',
      'post /push/subscribe',
      'post /push/release',
    ])
  })

  test('drops the late answers of the previous user, and sends nothing for them', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    let answer!: (res: HttpResponseLike) => void
    const t = tab(b, settings(true), (req) =>
      req.url.endsWith('/push/subscribe') && req.data?.refresh
        ? new Promise((resolve) => (answer = resolve))
        : subscribed(false)
    )
    await settle()
    // The refresh of user 1 is on its way when user 2 signs in.
    t.show(undefined, 'user:2')
    answer(subscribed(false))
    await settle()
    assert.deepEqual(t.urls(), ['post /push/subscribe'])
    assert.equal(b.registration()!.subscription!.unsubscribed, 0)
    assert.isFalse(t.state().available)
  })

  test('reset() forgets everything at once', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const t = tab(b, settings(true))
    await settle()
    await t.store.loadDevices()
    t.store.reset()
    assert.deepInclude(t.state(), { available: false, subscribed: false, devices: null })
  })
})

test.group('push store | the page and the worker', () => {
  /** A message from our worker (its `source`), unless another `source` is given. */
  const visitMessage = (data: unknown, source: unknown = { scriptURL: SCRIPT }) => {
    const answered: unknown[] = []
    const port = { postMessage: (value: unknown) => void answered.push(value) }
    return {
      // A worker's message carries its origin (the page's).
      event: Object.assign(new Event('message'), {
        data,
        ports: [port],
        source,
        origin: 'https://app.test',
      }),
      answered,
    }
  }

  const ID = '0192f1c0-7a3b-7c1e-9d4f-3b2a1c0d9e8f'
  const OPEN = `https://app.test${BASE}/${ID}/open`

  test('starts the messages the worker posted while the page loaded', ({ assert }) => {
    const b = browser()
    tab(b)
    assert.equal(b.calls.start, 1)
  })

  test('visits a clicked push with Inertia through the item, and answers the worker', async ({
    assert,
  }) => {
    const b = browser()
    const t = tab(b, settings(), undefined, {
      inboxRoutes: {
        [`get ${BASE}/${ID}`]: ok({ item: item(ID, { url: '/invoices/7' }) }),
        [`post ${BASE}/${ID}/read`]: ok({
          change: { action: 'read', ids: [ID] },
          counts: counts(0, 0, 9),
        }),
      },
    })
    const { event, answered } = visitMessage({ type: PUSH_VISIT_MESSAGE, url: OPEN, id: ID })
    b.container.dispatchEvent(event)
    assert.deepEqual(answered, [true])
    await settle()
    assert.deepEqual(
      t.bindings.visits.map(({ url }) => url),
      ['/invoices/7']
    )
    assert.include(
      t.bindings.requests.map((r) => `${r.method} ${r.url}`),
      `post ${BASE}/${ID}/read`
    )
  })

  test('an item of another site leaves the page, as the inbox opens it', async ({ assert }) => {
    const b = browser()
    const t = tab(b, settings(), undefined, {
      inboxRoutes: {
        [`get ${BASE}/${ID}`]: ok({ item: item(ID, { url: 'https://status.example.com/' }) }),
      },
    })
    const original = globalThis.window.location.assign
    const assigned: string[] = []
    Object.defineProperty(globalThis.window.location, 'assign', {
      value: (url: string) => void assigned.push(url),
      configurable: true,
    })
    try {
      b.container.dispatchEvent(visitMessage({ type: PUSH_VISIT_MESSAGE, url: OPEN, id: ID }).event)
      await settle()
    } finally {
      Object.defineProperty(globalThis.window.location, 'assign', {
        value: original,
        configurable: true,
      })
    }
    assert.deepEqual(t.bindings.visits, [])
    assert.deepEqual(assigned, ['https://status.example.com/'])
  })

  test('an item the inbox cannot find is opened through its link, with Inertia', async ({
    assert,
  }) => {
    const b = browser()
    const t = tab(b)
    b.container.dispatchEvent(visitMessage({ type: PUSH_VISIT_MESSAGE, url: OPEN, id: ID }).event)
    await settle()
    assert.deepEqual(
      t.bindings.visits.map(({ url }) => url),
      [OPEN]
    )
  })

  test('ignores an unsafe link and other messages', async ({ assert }) => {
    const b = browser()
    const t = tab(b)
    const unsafe = visitMessage({ type: PUSH_VISIT_MESSAGE, url: 'javascript:alert(1)' })
    b.container.dispatchEvent(unsafe.event)
    b.container.dispatchEvent(visitMessage({ type: 'cache-updated', url: '/' }).event)
    await settle()
    assert.deepEqual(unsafe.answered, [])
    assert.deepEqual(t.bindings.visits, [])
  })

  /** A device that shows the pushes of the given items, with a page that checked it. */
  async function showing(
    shown: Shown[],
    extra: Parameters<typeof tab>[3] = {}
  ): Promise<ReturnType<typeof tab> & { registration: FakeRegistration; b: Browser }> {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    registration.shown.push(...shown)
    const t = tab(b, settings(true), undefined, extra)
    await settle()
    return { ...t, registration, b }
  }

  test('closes the push of an item read, archived, deleted or completed, here or elsewhere', async ({
    assert,
  }) => {
    const pushes = ['n1', 'n2', 'n3', 'n4', 'n5'].map((id) => new Shown(`k:${id}`, { id }))
    const t = await showing(pushes)
    await t.api.receive(
      { event: 'changed', change: { action: 'read', ids: ['n1'] }, counts: counts(4, 4, 5) },
      'tab'
    )
    await t.api.receive(
      { event: 'changed', change: { action: 'archive', ids: ['n2'] }, counts: counts(3, 3, 6) },
      'realtime'
    )
    await t.api.receive(
      { event: 'changed', change: { action: 'unread', ids: ['n3'] }, counts: counts(3, 3, 7) },
      'realtime'
    )
    await t.api.receive(
      { event: 'changed', change: { action: 'delete', ids: ['n4'] }, counts: counts(2, 2, 8) },
      'realtime'
    )
    await t.api.receive(
      { event: 'changed', change: { action: 'complete', ids: ['n5'] }, counts: counts(1, 1, 9) },
      'realtime'
    )
    await settle()
    assert.deepEqual(
      pushes.map(({ closed }) => closed),
      [true, true, false, true, true]
    )
  })

  test('closes the push of an item read in this tab', async ({ assert }) => {
    const push = new Shown('k:n1', { id: 'n1' })
    const other = new Shown('k:n1', { id: 'older' })
    const t = await showing([push, other], {
      inboxRoutes: {
        [`post ${BASE}/n1/read`]: ok({
          change: { action: 'read', ids: ['n1'] },
          counts: counts(0, 0, 9),
        }),
      },
    })
    await t.api.read('n1')
    await settle()
    // Only that item's: another push of the thread is not this item.
    assert.deepEqual([push.closed, other.closed], [true, false])
  })

  test('closes the push of an arrival whose toast the user sees', async ({ assert }) => {
    const push = new Shown('k:a1', { id: 'a1' })
    const t = await showing([push], {
      seesToast: (id) => id === 'a1',
      inboxRoutes: { [`get ${BASE}/a1`]: ok({ item: item('a1', { tag: 'k:a1' }) }) },
    })
    await t.api.receive({ event: 'arrived', id: 'a1', counts: counts(2, 2, 9) }, 'realtime')
    await settle()
    assert.isTrue(push.closed)
    assert.include(t.registration.tagQueries, 'k:a1')
  })

  test('closes a push that shows after the toast the user sees, and keeps one whose toast is gone', async ({
    assert,
  }) => {
    let seen = new Set(['s1'])
    const t = await showing([], { seesToast: (id) => seen.has(id) })
    const first = new Shown('k:s1', { id: 's1' })
    t.registration.shown.push(first)
    t.b.container.dispatchEvent(
      Object.assign(new Event('message'), {
        data: { type: PUSH_SHOWN_MESSAGE, tag: 'k:s1', id: 's1' },
        ports: [],
        source: { scriptURL: SCRIPT },
        origin: 'https://app.test',
      })
    )
    await settle()
    assert.isTrue(first.closed)

    seen = new Set()
    const second = new Shown('k:s2', { id: 's2' })
    t.registration.shown.push(second)
    t.b.container.dispatchEvent(
      Object.assign(new Event('message'), {
        data: { type: PUSH_SHOWN_MESSAGE, tag: 'k:s2', id: 's2' },
        ports: [],
        source: { scriptURL: SCRIPT },
        origin: 'https://app.test',
      })
    )
    await settle()
    assert.isFalse(second.closed)
  })

  test('hands the alerts the registration of the worker, once one is active', async ({
    assert,
  }) => {
    const none = tab(browser({ permission: 'granted' }))
    assert.isUndefined(await none.store.registration())

    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    const t = tab(b)
    assert.strictEqual(await t.store.registration(), registration)
    t.show(undefined)
    assert.isUndefined(await t.store.registration())
  })
})

test.group('push store | initNotifications', (group) => {
  group.each.teardown(() => {
    getNotificationsClient()?.destroy()
    setPushEnvironment(null)
  })

  const CHANNEL = 'inbox/user-1'

  /** A client on a page of user 1, with the browser `b` and the push routes answering as the package's. */
  async function boot(b: Browser, push: InboxPushSettings | null, opts: InitOptions = {}) {
    setPushEnvironment(b.env)
    const bindings = fakeBindings()
    const pushRequests: RecordedRequest[] = []
    let answer: Answer | undefined
    bindings.respond((req) => {
      if (req.url.startsWith(`${BASE}/push/`)) {
        pushRequests.push(req)
        if (answer) return answer(req)
        if (req.url.endsWith('/push/devices')) return ok({ devices: [] })
        return subscribed(req.url.endsWith('/push/subscribe'))
      }
      if (req.method === 'get' && req.url === `${BASE}/a1`) {
        return ok({ item: item('a1', { tag: 'k:a1', toast: 'info' }) })
      }
      return { status: 404, headers: {}, data: {} }
    })
    const adapter = fakeAdapter()
    const client = initNotifications(bindings, { realtime: adapter, crossTab: false, ...opts })
    const page = (next: InboxPushSettings | null | undefined, identity = 'user:1', at = 1) =>
      bindings.emitPage({
        inbox: prop({
          identity,
          channel: CHANNEL,
          counts: counts(1, 1, at),
          ...(next === undefined || next === null ? {} : { push: next }),
        }),
      })
    page(push)
    await settle()
    return {
      client,
      bindings,
      adapter,
      page,
      pushRequests,
      respond: (fn: Answer) => (answer = fn),
    }
  }

  test('a page without push: the client’s push is idle and touches nothing', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { client, pushRequests } = await boot(b, null, {
      alerts: { desktopNotifications: true, sound: true },
    })
    assert.deepEqual(client.push.getSnapshot(), INITIAL_PUSH)
    assert.equal(b.calls.getRegistration, 0)
    assert.deepEqual(b.lockRequests, [])
    assert.deepEqual(b.listeners, { message: 0, visibility: 0, permission: 0 })
    assert.deepEqual(pushRequests, [])
  })

  test('a page with push: the store follows it, and the check of the page runs', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const subscription = b.installed().subscribed()
    const { client, pushRequests } = await boot(b, settings(true))
    assert.deepInclude(client.push.getSnapshot(), { available: true, subscribed: true })
    assert.deepEqual(
      pushRequests.map((r) => r.data),
      [{ ...subscription.toJSON(), applicationServerKey: KEY, refresh: true }]
    )
  })

  test('another user signs in: the store resets before it reads the new page', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { client, page, pushRequests, respond } = await boot(b, settings(true))
    respond((req) => subscribed(!req.url.endsWith('/push/subscribe')))
    page(settings(false, KEY, 'person-2'), 'user:2', 2)
    await settle()
    assert.deepEqual(
      pushRequests.map((r) => r.url.slice(BASE.length)),
      ['/push/subscribe', '/push/subscribe', '/push/release']
    )
    assert.deepInclude(client.push.getSnapshot(), { available: true, subscribed: false })
  })

  test('a page from history does not move the device’s mark', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { client, bindings } = await boot(b, settings(true))
    bindings.emitPage(
      { inbox: prop({ identity: 'user:1', channel: CHANNEL, push: settings(false) }) },
      'history'
    )
    await settle()
    assert.isTrue(client.push.getSnapshot().subscribed)
  })

  test('a device that cannot be removed comes back with the error toast', async ({ assert }) => {
    const b = browser()
    const device: PushDevice = {
      id: '7',
      browser: 'Firefox',
      platform: 'Linux',
      activeAt: '2026-11-20T09:00:00.000Z',
      current: false,
    }
    const { client, respond } = await boot(b, settings())
    respond((req) => (req.method === 'delete' ? failed : ok({ devices: [device] })))
    await client.push.loadDevices()
    await client.push.removeDevice('7')
    assert.deepEqual(client.push.getSnapshot().devices, [device])
    assert.deepInclude(
      client.toast.store.getSnapshot().toasts.map((t) => [t.id, t.title]),
      ['inbox:push-remove-failed', 'The device could not be removed.']
    )
  })

  test('a removal answered 401 signs the inbox out, with no toast', async ({ assert }) => {
    const b = browser()
    const device: PushDevice = {
      id: '7',
      browser: 'Firefox',
      platform: 'Linux',
      activeAt: '2026-11-20T09:00:00.000Z',
      current: false,
    }
    const { client, respond } = await boot(b, settings())
    respond((req) =>
      req.method === 'delete' ? { status: 401, headers: {}, data: {} } : ok({ devices: [device] })
    )
    await client.push.loadDevices()
    await client.push.removeDevice('7')
    assert.isTrue(client.inbox.store.getSnapshot().signedOut)
    assert.deepEqual(client.toast.store.getSnapshot().toasts, [])
  })

  test('the push of an arrival whose toast the user sees closes; in a hidden tab it stays', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    const { adapter } = await boot(b, settings(true), { arrivalToasts: 'all' })
    const push = new Shown('k:a1', { id: 'a1' })
    registration.shown.push(push)
    adapter.emit(CHANNEL, { event: 'arrived', id: 'a1', counts: counts(2, 2, 5) })
    await settle()
    assert.isTrue(push.closed)
  })

  test('a hidden tab keeps the push of an arrival', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    const { adapter } = await boot(b, settings(true), { arrivalToasts: 'all' })
    const push = new Shown('k:a1', { id: 'a1' })
    registration.shown.push(push)
    b.page.visibilityState = 'hidden'
    adapter.emit(CHANNEL, { event: 'arrived', id: 'a1', counts: counts(2, 2, 5) })
    await settle()
    assert.isFalse(push.closed)
  })
})

test.group('push store | key rotation and releasing', () => {
  // only a well-formed `{ subscribed: false }` releases.
  const ambiguous: Array<[string, HttpResponseLike | (() => never)]> = [
    ['a 200 HTML page', { status: 200, headers: {}, data: '<!doctype html><title>Log in</title>' }],
    [
      'a redirect followed to a login page',
      {
        status: 200,
        headers: { 'content-type': 'text/html' },
        data: '<form action="/login"></form>',
      },
    ],
    ['an empty object', ok({})],
    ['a 204', { status: 204, headers: {}, data: '' }],
    ['a string "false"', ok({ subscribed: 'false' })],
    ['null', ok(null)],
    ['a 401', { status: 401, headers: {}, data: {} }],
    ['a 404', { status: 404, headers: {}, data: {} }],
    ['a 419', { status: 419, headers: {}, data: {} }],
    [
      'a network error',
      () => {
        throw new TypeError('Failed to fetch')
      },
    ],
  ]
  for (const [name, answer] of ambiguous) {
    test(`a refresh answered with ${name} releases nothing and keeps the subscription`, async ({
      assert,
    }) => {
      const b = browser({ permission: 'granted' })
      const subscription = b.installed().subscribed()
      const t = tab(b, settings(true), (req) =>
        req.url.endsWith('/push/subscribe')
          ? typeof answer === 'function'
            ? answer()
            : answer
          : subscribed(false)
      )
      await settle()
      assert.deepEqual(t.urls(), ['post /push/subscribe'])
      assert.equal(subscription.unsubscribed, 0)
      assert.isTrue(t.state().subscribed)
    })
  }

  test('a rotated key is replaced only after a well-formed { subscribed: true }', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const previous = b.installed().subscribed(PREVIOUS_KEY)
    const t = tab(b, settings(true), (req) =>
      req.url.endsWith('/push/subscribe') ? ok({ subscribed: 'true' }) : subscribed(false)
    )
    await settle()
    assert.deepEqual(t.urls(), ['post /push/subscribe'])
    assert.equal(previous.unsubscribed, 0)
    assert.lengthOf(b.registration()!.subscribeCalls, 0)
  })

  test('turning off leaves the browser on unless the server answered { subscribed: false }', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const subscription = b.installed().subscribed()
    let off: HttpResponseLike = { status: 200, headers: {}, data: '<html>login</html>' }
    const t = tab(b, settings(true), (req) =>
      req.url.endsWith('/push/unsubscribe') ? off : subscribed(true)
    )
    await settle()
    await t.store.disable()
    assert.equal(subscription.unsubscribed, 0)
    assert.deepInclude(t.state(), { subscribed: true, reason: 'failed' })

    off = subscribed(false)
    await t.store.disable()
    assert.equal(subscription.unsubscribed, 1)
    assert.deepInclude(t.state(), { subscribed: false, reason: null })
  })

  // the previous user's pushes on screen close.
  test('a release closes every notification of the registration, the previous user’s', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    const pushes = [
      new Shown('k:a', { id: 'a1' }),
      new Shown('k:b', { id: 'a2' }),
      new Shown('test'),
    ]
    registration.shown.push(...pushes)
    tab(b, settings(false), (req) => subscribed(!req.url.endsWith('/push/subscribe')))
    await settle()
    assert.deepEqual(
      pushes.map((push) => push.closed),
      [true, true, true]
    )
  })

  test('a user switch closes every notification of the registration', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    const t = tab(b, settings(true))
    await settle()
    const pushes = [new Shown('k:a', { id: 'a1' }), new Shown('test')]
    registration.shown.push(...pushes)
    t.show(settings(false, KEY, 'person-2'), 'user:2', 5)
    await settle()
    assert.deepEqual(
      pushes.map((push) => push.closed),
      [true, true]
    )
  })

  test('a known device, a next page or a sign-in of the same user closes nothing', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    const pushes = [new Shown('k:a', { id: 'a1' }), new Shown('test')]
    registration.shown.push(...pushes)
    const t = tab(b, settings(true))
    await settle()
    t.show(settings(true), 'user:1', 5)
    await settle()
    assert.deepEqual(
      pushes.map((push) => push.closed),
      [false, false]
    )
  })

  // by the item, never by the thread's tag alone; a push without an id stays.
  test('reading an older item of a thread closes neither the newer one nor the test push', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    const newer = new Shown('g:thread', { id: 'n2' })
    const testPush = new Shown('test-push', {})
    registration.shown.push(newer, testPush)
    const t = tab(b, settings(true), undefined, {
      inboxRoutes: {
        [`post ${BASE}/n1/read`]: ok({
          change: { action: 'read', ids: ['n1'] },
          counts: counts(1, 1, 9),
        }),
      },
    })
    await settle()
    await t.api.read('n1')
    await settle()
    assert.deepEqual([newer.closed, testPush.closed], [false, false])
  })

  // only our worker, and only links of this origin.
  const message = (data: unknown, source: unknown) => {
    const answered: unknown[] = []
    const port = { postMessage: (value: unknown) => void answered.push(value) }
    return {
      event: Object.assign(new Event('message'), {
        data,
        source,
        ports: [port],
        origin: 'https://app.test',
      }),
      answered,
    }
  }
  const OPEN = `https://app.test${BASE}/x/open`

  test('a visit message from another service worker, or from none, is ignored', async ({
    assert,
  }) => {
    const b = browser()
    const t = tab(b)
    const sources = [
      { scriptURL: 'https://app.test/sw.js' },
      { scriptURL: `https://evil.test${BASE}/push/worker.js?v=2f1c` },
      null,
      undefined,
      {},
    ]
    const answers: unknown[] = []
    for (const source of sources) {
      const m = message({ type: PUSH_VISIT_MESSAGE, url: OPEN }, source)
      b.container.dispatchEvent(m.event)
      answers.push(...m.answered)
    }
    await settle()
    assert.deepEqual(answers, [])
    assert.deepEqual(t.bindings.visits, [])
  })

  test('our worker of another version is ours (the ?v= is ignored)', async ({ assert }) => {
    const b = browser()
    const t = tab(b)
    const m = message(
      { type: PUSH_VISIT_MESSAGE, url: OPEN },
      { scriptURL: `https://app.test${BASE}/push/worker.js?v=old` }
    )
    b.container.dispatchEvent(m.event)
    await settle()
    assert.deepEqual(m.answered, [true])
    assert.deepEqual(
      t.bindings.visits.map(({ url }) => url),
      [OPEN]
    )
  })

  test('a link of another origin is ignored, and the worker opens its own fallback', async ({
    assert,
  }) => {
    const b = browser()
    const t = tab(b)
    const m = message(
      { type: PUSH_VISIT_MESSAGE, url: 'https://evil.test/phish' },
      { scriptURL: SCRIPT }
    )
    b.container.dispatchEvent(m.event)
    await settle()
    assert.deepEqual(m.answered, [])
    assert.deepEqual(t.bindings.visits, [])
    assert.deepEqual(b.assigned, [])
  })

  test('a shown message from another service worker closes nothing', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    tab(b, settings(true), undefined, { seesToast: () => true })
    await settle()
    const push = new Shown('k:s', { id: 's' })
    registration.shown.push(push)
    b.container.dispatchEvent(
      message(
        { type: PUSH_SHOWN_MESSAGE, tag: 'k:s', id: 's' },
        { scriptURL: 'https://app.test/sw.js' }
      ).event
    )
    await settle()
    assert.isFalse(push.closed)
  })

  // a worker that never activates does not hold the lock for good.
  test('a worker that never activates: failed with a retry, and the lock is free again', async ({
    assert,
  }) => {
    const b = browser()
    b.container.stuck = true
    const t = tab(b, settings(), undefined, { activationTimeout: 30 })
    await t.store.enable()
    assert.deepInclude(t.state(), { busy: false, subscribed: false, reason: 'failed' })
    assert.equal(pushDeviceView(t.state())?.button?.label, 'Try again')
    assert.deepEqual(b.locks.count(PUSH_LOCK), { held: 0, pending: 0 })

    b.container.stuck = false
    await press(t.store)
    assert.isTrue(t.state().subscribed)
  })
})

test.group('push store | worker origin and tenant switch', () => {
  const ID = '0192f1c0-7a3b-7c1e-9d4f-3b2a1c0d9e8f'
  const OPEN = `https://app.test${BASE}/${ID}/open`
  const message = (data: unknown, fields: { source?: unknown; origin?: string }) => {
    const answered: unknown[] = []
    const port = { postMessage: (value: unknown) => void answered.push(value) }
    return {
      event: Object.assign(new Event('message'), { data, ports: [port], ...fields }),
      answered,
    }
  }

  // A visit needs our worker AND the page's origin.
  test('a visit from our worker’s script but another origin, or none, is ignored', async ({
    assert,
  }) => {
    const b = browser()
    const t = tab(b)
    const answers: unknown[] = []
    for (const origin of ['https://evil.test', '', undefined]) {
      const m = message(
        { type: PUSH_VISIT_MESSAGE, url: OPEN, id: ID },
        { source: { scriptURL: SCRIPT }, origin }
      )
      b.container.dispatchEvent(m.event)
      answers.push(...m.answered)
    }
    await settle()
    assert.deepEqual(answers, [])
    assert.deepEqual(t.bindings.visits, [])
  })

  // `shown` can only close a push: a missing source is accepted, another worker is not.
  test('a shown message without a source closes the push whose toast shows; another worker’s does not', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    tab(b, settings(true), undefined, { seesToast: () => true })
    await settle()
    const first = new Shown('k:s', { id: 's' })
    const second = new Shown('k:t', { id: 't' })
    registration.shown.push(first, second)
    b.container.dispatchEvent(
      message({ type: PUSH_SHOWN_MESSAGE, tag: 'k:s', id: 's' }, { source: null }).event
    )
    b.container.dispatchEvent(
      message(
        { type: PUSH_SHOWN_MESSAGE, tag: 'k:t', id: 't' },
        { source: { scriptURL: 'https://app.test/sw.js' }, origin: 'https://app.test' }
      ).event
    )
    await settle()
    assert.deepEqual([first.closed, second.closed], [true, false])
  })

  // A link of this origin carrying credentials is refused.
  test('a link of this origin with a user name or a password is ignored', async ({ assert }) => {
    const b = browser()
    const t = tab(b)
    const answers: unknown[] = []
    for (const url of [
      `https://user:pass@app.test${BASE}/${ID}/open`,
      `https://user@app.test${BASE}/${ID}/open`,
      `https://:pass@app.test${BASE}/${ID}/open`,
    ]) {
      const m = message(
        { type: PUSH_VISIT_MESSAGE, url, id: ID },
        { source: { scriptURL: SCRIPT }, origin: 'https://app.test' }
      )
      b.container.dispatchEvent(m.event)
      answers.push(...m.answered)
    }
    await settle()
    assert.deepEqual(answers, [])
    assert.deepEqual(t.bindings.visits, [])
    assert.deepEqual(b.assigned, [])
  })

  // Devices and pushes are the person's; the inbox's identity is per tenant.
  test('a tenant switch of the same person closes nothing and keeps the device as it was', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    const subscription = registration.subscribed()
    const device: PushDevice = {
      id: '2',
      browser: 'Chrome',
      platform: 'macOS',
      activeAt: '2026-11-22T09:00:00.000Z',
      current: true,
    }
    const t = tab(b, settings(true), (req) =>
      req.url.endsWith('/push/devices')
        ? ok({ devices: [device] })
        : subscribed(req.url.endsWith('/push/subscribe'))
    )
    await settle()
    await t.store.loadDevices()
    const pushes = [new Shown('k:a', { id: 'a1' }), new Shown('test')]
    registration.shown.push(...pushes)
    const before = t.state()

    // The same person in another tenant: another identity, the same owner key.
    t.show(settings(true), 'user:1@tenant-2', 5)
    await settle()
    assert.deepEqual(
      pushes.map((push) => push.closed),
      [false, false]
    )
    assert.strictEqual(t.state(), before)
    assert.deepEqual(t.urls(), ['post /push/subscribe', 'get /push/devices'])
    assert.equal(subscription.unsubscribed, 0)
  })

  test('a tenant switch keeps the answer on its way: it still lands', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    let answer!: (res: HttpResponseLike) => void
    const t = tab(b, settings(false), (req) =>
      req.url.endsWith('/push/subscribe') && req.data?.refresh
        ? new Promise((resolve) => (answer = resolve))
        : subscribed(false)
    )
    await settle()
    t.show(settings(false), 'user:1@tenant-2', 5)
    answer(subscribed(true))
    await settle()
    assert.isTrue(t.state().subscribed)
  })

  test('another person (another owner key) closes every push and starts over', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    const t = tab(b, settings(true))
    await settle()
    const pushes = [new Shown('k:a', { id: 'a1' }), new Shown('test')]
    registration.shown.push(...pushes)
    // Even when the inbox's identity happens to stay (an impersonation the
    // identity does not tell apart), the person's key decides.
    t.show(settings(true, KEY, 'person-2'), 'user:1', 5)
    await settle()
    assert.deepEqual(
      pushes.map((push) => push.closed),
      [true, true]
    )
    assert.deepEqual(t.urls(), ['post /push/subscribe', 'post /push/subscribe'])
  })

  test('a sign-out (push leaves the prop) closes every push', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    const t = tab(b, settings(true))
    await settle()
    const pushes = [new Shown('k:a', { id: 'a1' })]
    registration.shown.push(...pushes)
    t.signOut()
    await settle()
    assert.isTrue(pushes[0].closed)
    assert.isFalse(t.state().available)
  })

  test('an older server without the owner key: a tenant switch resets as before', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    const legacy = (mark: boolean) => {
      const rest: Partial<InboxPushSettings> = { ...settings(mark) }
      delete rest.owner
      return rest as InboxPushSettings
    }
    const t = tab(b, legacy(true))
    await settle()
    const pushes = [new Shown('k:a', { id: 'a1' })]
    registration.shown.push(...pushes)
    t.show(legacy(true), 'user:1@tenant-2', 5)
    await settle()
    assert.isTrue(pushes[0].closed)
    assert.deepEqual(t.urls(), ['post /push/subscribe', 'post /push/subscribe'])

    // The same identity again: nothing more.
    t.show(legacy(true), 'user:1@tenant-2', 6)
    await settle()
    assert.lengthOf(t.urls(), 2)
  })
})

test.group('push store | the client across a tenant switch', (group) => {
  group.each.teardown(() => {
    getNotificationsClient()?.destroy()
    setPushEnvironment(null)
  })

  async function boot(b: Browser, answer?: Answer, subscribedMark = true) {
    setPushEnvironment(b.env)
    const bindings = fakeBindings()
    bindings.respond((req) => {
      if (req.url.startsWith(`${BASE}/push/`)) {
        if (answer) return answer(req)
        return subscribed(req.url.endsWith('/push/subscribe'))
      }
      return { status: 404, headers: {}, data: {} }
    })
    const client = initNotifications(bindings, { crossTab: false })
    const page = (identity: string, owner = 'person-1', at = 1) =>
      bindings.emitPage({
        inbox: prop({
          identity,
          counts: counts(1, 1, at),
          push: settings(subscribedMark, KEY, owner),
        }),
      })
    page('user:1')
    await settle()
    return { client, page }
  }

  // The inbox's switch aborts the inbox's requests, never the device's.
  test('a tenant switch while the page’s check is on its way: its answer still lands', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    let release!: (res: HttpResponseLike) => void
    const { client, page } = await boot(
      b,
      (req) =>
        req.url.endsWith('/push/subscribe')
          ? new Promise((resolve) => (release = resolve))
          : subscribed(false),
      false
    )
    page('user:1@tenant-2', 'person-1', 2)
    release(subscribed(true))
    await settle()
    assert.isTrue(client.push.getSnapshot().subscribed)
  })

  // The inbox resets on a tenant switch, push does not.
  test('a tenant switch with a push on screen: the push stays', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    const { client, page } = await boot(b)
    const push = new Shown('k:a', { id: 'a1' })
    registration.shown.push(push)
    page('user:1@tenant-2', 'person-1', 2)
    await settle()
    assert.isFalse(push.closed)
    assert.isTrue(client.push.getSnapshot().subscribed)

    page('user:2', 'person-2', 3)
    await settle()
    assert.isTrue(push.closed)
  })

  // Destroying the client is no sign-out.
  test('destroying the client closes no push', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const registration = b.installed()
    registration.subscribed()
    const { client } = await boot(b)
    const pushes = [new Shown('k:a', { id: 'a1' }), new Shown('test')]
    registration.shown.push(...pushes)
    client.destroy()
    await settle()
    assert.deepEqual(
      pushes.map((push) => push.closed),
      [false, false]
    )
  })
})

test.group('push store | the key a subscription was made with', () => {
  const NEW_KEY = encode(Array.from({ length: 65 }, (_, index) => (index * 13 + 4) % 256))
  const keyChanged = (publicKey = NEW_KEY): HttpResponseLike => ({
    status: 409,
    headers: { 'content-type': 'application/json' },
    data: { message: 'another key', reason: 'vapid-key-changed', publicKey },
  })

  // The server stores the key the browser subscribed with.
  test('a subscribe carries the key its subscription was made with', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const held = b.installed().subscribed()
    const t = tab(b, settings(true))
    await settle()
    assert.deepEqual(t.requests[0].data, {
      ...held.toJSON(),
      applicationServerKey: KEY,
      refresh: true,
    })

    // A browser that does not tell its key: nothing is sent for it.
    const quiet = browser({ permission: 'granted' })
    const unknown = quiet.installed().subscribed()
    ;(unknown as { options?: unknown }).options = undefined
    const other = tab(quiet, settings(true))
    await settle()
    assert.deepEqual(other.requests[0].data, { ...unknown.toJSON(), refresh: true })

    // Turned on with a click: the key it subscribed with.
    const fresh = browser()
    const clicked = tab(fresh, settings())
    await clicked.store.enable()
    assert.equal(clicked.requests.at(-1)?.data?.applicationServerKey, KEY)
  })

  // The server's 409 replaces the subscription with ITS key.
  test('a refresh answered "vapid-key-changed" replaces the subscription with the server’s key', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    // The page was rendered before the keys changed: its prop has the old one.
    const previous = b.installed().subscribed()
    const t = tab(b, settings(true), (req) =>
      req.url.endsWith('/push/subscribe') && req.data?.refresh ? keyChanged() : subscribed(true)
    )
    await settle()
    const current = b.registration()!.subscription!
    assert.deepEqual(b.log, [
      'post /push/subscribe',
      `browser unsubscribe ${previous.endpoint}`,
      'browser subscribe',
      'post /push/subscribe',
      // Saved: the old endpoint's row goes.
      'post /push/unsubscribe',
    ])
    assert.deepEqual(new Uint8Array(current.options.applicationServerKey), base64UrlBytes(NEW_KEY))
    assert.equal(t.requests[1].data?.applicationServerKey, NEW_KEY)
    assert.isTrue(t.state().subscribed)
    assert.isNull(t.state().request)
  })

  test('a 409 without the reason (a proxy’s) changes nothing', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const held = b.installed().subscribed()
    const t = tab(b, settings(true), (req) =>
      req.url.endsWith('/push/subscribe')
        ? { status: 409, headers: {}, data: '<html>conflict</html>' }
        : subscribed(false)
    )
    await settle()
    assert.deepEqual(t.urls(), ['post /push/subscribe'])
    assert.equal(held.unsubscribed, 0)
    assert.lengthOf(b.registration()!.subscribeCalls, 0)
    assert.isTrue(t.state().subscribed)
  })

  // A failed save during a rotation never turns push off by itself.
  for (const [name, answer] of [
    ['fails', failed],
    ['answers ambiguously', { status: 200, headers: {}, data: '<html>login</html>' }],
  ] as Array<[string, HttpResponseLike]>) {
    test(`a rotation whose save ${name}: failed with a retry that re-saves what the browser holds`, async ({
      assert,
    }) => {
      const b = browser({ permission: 'granted' })
      b.installed().subscribed(PREVIOUS_KEY)
      let saving: HttpResponseLike = answer
      const t = tab(b, settings(true), (req) =>
        req.url.endsWith('/push/subscribe') && !req.data?.refresh ? saving : subscribed(true)
      )
      await settle()
      const made = b.registration()!.subscription!
      assert.isNotNull(made)
      // The server keeps the old device and its cookie: nothing was removed.
      assert.notInclude(t.urls(), 'post /push/unsubscribe')
      assert.equal(made.unsubscribed, 0)
      assert.deepInclude(t.state(), {
        subscribed: false,
        reason: 'failed',
        request: { action: 'subscribe', status: 'failed' },
      })
      assert.equal(pushDeviceView(t.state())?.button?.label, 'Try again')

      saving = subscribed(true)
      await press(t.store)
      assert.equal(b.Notification.requests, 0)
      assert.lengthOf(b.registration()!.subscribeCalls, 1)
      assert.deepEqual(t.requests.at(-1)?.data, { ...made.toJSON(), applicationServerKey: KEY })
      assert.isTrue(t.state().subscribed)
      assert.isNull(t.state().request)
    })
  }
})

// A page loaded before a key rotation whose user
// turns push on: the save's 409 `vapid-key-changed` is handled as the check
// of each page handles it, with the key the answer carries.
test.group('push store | turning push on after a key rotation', () => {
  const NEW_KEY = encode(Array.from({ length: 65 }, (_, index) => (index * 7 + 9) % 256))
  const keyChanged = (publicKey = NEW_KEY): HttpResponseLike => ({
    status: 409,
    headers: { 'content-type': 'application/json' },
    data: { message: 'another key', reason: 'vapid-key-changed', publicKey },
  })

  test('the click subscribes again with the key of the 409 and saves once more', async ({
    assert,
  }) => {
    const b = browser()
    let answers = 0
    const t = tab(b, settings(), (req) => {
      if (!req.url.endsWith('/push/subscribe')) return subscribed(true)
      return answers++ === 0 ? keyChanged() : subscribed(true)
    })
    await t.store.enable()
    const registration = b.registration()!
    assert.deepEqual(
      registration.subscribeCalls.map((call) => Array.from(call.applicationServerKey)),
      [Array.from(base64UrlBytes(KEY)), Array.from(base64UrlBytes(NEW_KEY))]
    )
    assert.deepEqual(t.urls(), ['post /push/subscribe', 'post /push/subscribe'])
    assert.equal(t.requests[0].data?.applicationServerKey, KEY)
    assert.equal(t.requests[1].data?.applicationServerKey, NEW_KEY)
    const held = registration.subscription!
    assert.deepEqual(new Uint8Array(held.options.applicationServerKey), base64UrlBytes(NEW_KEY))
    assert.equal(held.unsubscribed, 0)
    assert.equal(b.Notification.requests, 1)
    assert.deepInclude(t.state(), { subscribed: true, busy: false, request: null })
  })

  for (const [name, second] of [
    ['answers 409 again', keyChanged()],
    ['fails', failed],
  ] as Array<[string, HttpResponseLike]>) {
    test(`a second save that ${name} ends in failed, and replaces nothing more`, async ({
      assert,
    }) => {
      const b = browser()
      let answers = 0
      const t = tab(b, settings(), (req) => {
        if (!req.url.endsWith('/push/subscribe')) return subscribed(true)
        return answers++ === 0 ? keyChanged() : second
      })
      await t.store.enable()
      const registration = b.registration()!
      assert.lengthOf(registration.subscribeCalls, 2)
      assert.deepEqual(t.urls(), ['post /push/subscribe', 'post /push/subscribe'])
      // What this click made goes, as for any failed save of a click.
      assert.isNull(registration.subscription)
      assert.deepInclude(t.state(), {
        subscribed: false,
        reason: 'failed',
        request: { action: 'subscribe', status: 'failed' },
      })
    })
  }

  test('a 409 without the reason (a proxy’s) is a failure, as before', async ({ assert }) => {
    const b = browser()
    const t = tab(b, settings(), (req) =>
      req.url.endsWith('/push/subscribe')
        ? { status: 409, headers: {}, data: '<html>conflict</html>' }
        : subscribed(true)
    )
    await t.store.enable()
    assert.lengthOf(b.registration()!.subscribeCalls, 1)
    assert.deepEqual(t.urls(), ['post /push/subscribe'])
    assert.deepInclude(t.state(), { subscribed: false, reason: 'failed' })
  })
})

// Once the server told this page its current
// key (a 409 `vapid-key-changed`), the store uses it, not the prop's, for
// the rest of the page; a retry never posts `/push/unsubscribe` for the
// subscription the browser now holds: it saves it again.
test.group('push store | the key the server told this page', () => {
  const NEW_KEY = encode(Array.from({ length: 65 }, (_, index) => (index * 11 + 3) % 256))
  const keyChanged = (publicKey = NEW_KEY): HttpResponseLike => ({
    status: 409,
    headers: { 'content-type': 'application/json' },
    data: { message: 'another key', reason: 'vapid-key-changed', publicKey },
  })

  test('rotation found by the check, a save that failed but went through, then retry: the device stays on', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    // The page was rendered before the deploy: the prop and the browser have KEY.
    const old = b.installed().subscribed()
    // The server: one row per endpoint, the old device first.
    const rows = new Set<string>([old.endpoint])
    let saves = 0
    const t = tab(b, settings(true), (req) => {
      if (req.url.endsWith('/push/unsubscribe')) {
        rows.delete(req.data?.endpoint as string)
        return subscribed(false)
      }
      if (!req.url.endsWith('/push/subscribe')) return subscribed(true)
      if (req.data?.applicationServerKey !== NEW_KEY) return keyChanged()
      // Stored, replacing the cookie's device; the first answer is lost.
      rows.clear()
      rows.add(req.data.endpoint as string)
      return saves++ === 0 ? failed : subscribed(true)
    })
    await settle()
    const held = b.registration()!.subscription!
    assert.deepInclude(t.state(), { subscribed: false, reason: 'failed' })
    assert.equal(pushDeviceView(t.state())?.button?.label, 'Try again')

    await press(t.store)
    assert.notInclude(t.urls(), 'post /push/unsubscribe')
    // The subscription the browser holds is saved again, not replaced.
    assert.strictEqual(b.registration()!.subscription, held)
    assert.equal(held.unsubscribed, 0)
    assert.lengthOf(b.registration()!.subscribeCalls, 1)
    assert.deepEqual(t.requests.at(-1)?.data, { ...held.toJSON(), applicationServerKey: NEW_KEY })
    assert.deepEqual([...rows], [held.endpoint])
    assert.deepInclude(t.state(), { subscribed: true, request: null })
  })

  test('turning on in a page loaded before the rotation ends on; a later turn-on uses the told key at once', async ({
    assert,
  }) => {
    const b = browser()
    const t = tab(b, settings(), (req) =>
      req.url.endsWith('/push/subscribe') && req.data?.applicationServerKey !== NEW_KEY
        ? keyChanged()
        : subscribed(req.url.endsWith('/push/subscribe'))
    )
    await t.store.enable()
    assert.isTrue(t.state().subscribed)
    assert.lengthOf(b.registration()!.subscribeCalls, 2)

    await t.store.disable()
    assert.isFalse(t.state().subscribed)
    await t.store.enable()
    assert.isTrue(t.state().subscribed)
    // One more subscribe, with the told key: no 409 again.
    assert.lengthOf(b.registration()!.subscribeCalls, 3)
    assert.deepEqual(
      Array.from(b.registration()!.subscribeCalls[2].applicationServerKey),
      Array.from(base64UrlBytes(NEW_KEY))
    )
    assert.equal(t.requests.at(-1)?.data?.applicationServerKey, NEW_KEY)
  })

  test('a server that keeps answering 409: one replacement per press, then failed', async ({
    assert,
  }) => {
    const b = browser()
    const OTHER = encode(Array.from({ length: 65 }, (_, index) => (index * 5 + 1) % 256))
    let turn = 0
    // Two nodes with two keys: each answer names the key the other node has.
    const t = tab(b, settings(), (req) =>
      req.url.endsWith('/push/subscribe')
        ? keyChanged(turn++ % 2 === 0 ? NEW_KEY : OTHER)
        : subscribed(true)
    )
    await t.store.enable()
    assert.lengthOf(b.registration()!.subscribeCalls, 2)
    assert.lengthOf(t.urls(), 2)
    assert.deepInclude(t.state(), { subscribed: false, reason: 'failed' })

    await press(t.store)
    assert.lengthOf(b.registration()!.subscribeCalls, 4)
    assert.lengthOf(t.urls(), 4)
    assert.notInclude(t.urls(), 'post /push/unsubscribe')
    assert.deepInclude(t.state(), { subscribed: false, reason: 'failed' })
  })
})

// The last known person is remembered across
// pages without the prop, so the next person's page still compares.
test.group('push store | the person across pages without push', () => {
  for (const [name, owner, closed] of [
    ['another person', 'person-2', true],
    ['the same person', 'person-1', false],
  ] as Array<[string, string, boolean]>) {
    test(`a page from history without push, then ${name}`, async ({ assert }) => {
      const b = browser({ permission: 'granted' })
      const registration = b.installed()
      registration.subscribed()
      const t = tab(b, settings(true))
      await settle()
      const pushes = [new Shown('k:a', { id: 'a1' })]
      registration.shown.push(...pushes)
      // A page from history whose prop has no push: no word of the server's.
      t.store.hydrate(undefined, { stale: true })
      await settle()
      assert.isFalse(pushes[0].closed)

      t.store.hydrate(settings(true, KEY, owner))
      await settle()
      assert.equal(pushes[0].closed, closed)
      assert.isTrue(t.state().available)
    })
  }
})

// after a `vapid-key-changed` replacement, the old
// endpoint's row goes once the new subscription is saved (without a device
// cookie nothing else replaces it): never before, never the new one, and a
// failure of that cleanup changes nothing.
test.group('push store | the old endpoint after a key replacement', () => {
  const NEW_KEY = encode(Array.from({ length: 65 }, (_, index) => (index * 3 + 17) % 256))
  const keyChanged = (): HttpResponseLike => ({
    status: 409,
    headers: { 'content-type': 'application/json' },
    data: { message: 'another key', reason: 'vapid-key-changed', publicKey: NEW_KEY },
  })

  /** A server without the device cookie: one row per endpoint, nothing replaced by `previous`. */
  const server =
    (rows: Set<string>, cleanup: HttpResponseLike | null = null) =>
    (req: any) => {
      if (req.url.endsWith('/push/unsubscribe')) {
        if (cleanup) return cleanup
        rows.delete(req.data?.endpoint as string)
        return subscribed(false)
      }
      if (!req.url.endsWith('/push/subscribe')) return subscribed(true)
      if (req.data?.applicationServerKey !== NEW_KEY) return keyChanged()
      rows.add(req.data.endpoint as string)
      return subscribed(true)
    }

  test('the check: the owner keeps exactly one row, the new one', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const old = b.installed().subscribed()
    const rows = new Set<string>([old.endpoint])
    const t = tab(b, settings(true), server(rows))
    await settle()
    const held = b.registration()!.subscription!
    assert.notEqual(held.endpoint, old.endpoint)
    assert.deepEqual([...rows], [held.endpoint])
    assert.deepEqual(t.urls(), [
      'post /push/subscribe',
      'post /push/subscribe',
      'post /push/unsubscribe',
    ])
    assert.deepEqual(t.requests[2].data, { endpoint: old.endpoint })
    assert.isTrue(t.state().subscribed)
  })

  test('turning on after a rotation: one row, the new one', async ({ assert }) => {
    // The browser holds the old key's subscription the server knows; the
    // page has not checked it (notifications not allowed yet).
    const b = browser({ permission: 'default', prompt: 'granted' })
    const old = b.installed().subscribed()
    const rows = new Set<string>([old.endpoint])
    const t = tab(b, settings(true), server(rows))
    await settle()
    assert.deepEqual(t.urls(), [])
    await t.store.enable()
    const held = b.registration()!.subscription!
    assert.deepEqual([...rows], [held.endpoint])
    assert.deepEqual(t.urls(), [
      'post /push/subscribe',
      'post /push/subscribe',
      'post /push/unsubscribe',
    ])
    assert.deepEqual(t.requests[2].data, { endpoint: old.endpoint })
    assert.isTrue(t.state().subscribed)
  })

  test('a cleanup that fails is ignored: push is on', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    const old = b.installed().subscribed()
    const rows = new Set<string>([old.endpoint])
    const t = tab(b, settings(true), server(rows, failed))
    await settle()
    assert.include(t.urls(), 'post /push/unsubscribe')
    assert.isTrue(t.state().subscribed)
    assert.isNull(t.state().request)
  })
})
