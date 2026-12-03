// Adapted from inertiaui/notifications (js/browserAlerts.test.ts), MIT, © Protone Media B.V.
import * as workerThreads from 'node:worker_threads'

import { test } from '@japa/runner'

import {
  ALERTS_LOCK,
  connectBrowserAlerts,
  electTab,
  requestNotificationPermission,
  type AlertsDocument,
  type AlertsEnvironment,
  type AlertsOptions,
} from '../../src/client/core/browser_alerts.ts'
import { DEFAULT_TRANSLATIONS, setTranslations } from '../../src/client/ui/translations.ts'
import type { InboxItem } from '../../src/wire.ts'
import { FakeLockManager } from './fake_locks.ts'
import { BASE, counts, inboxWith, item, ok, prop, tick } from './inbox_setup.ts'

/** Lets the fake locks hand the lock over (they settle on microtasks). */
const settle = async () => {
  for (let i = 0; i < 5; i++) await tick()
}

/** A tab's document: its title and whether it is in front, switched by the test. */
function fakePage(visibility: DocumentVisibilityState = 'visible') {
  const target = new EventTarget()
  const page = Object.assign(target, {
    title: 'Dashboard',
    head: null,
    visibilityState: visibility,
    show() {
      page.visibilityState = 'visible'
      target.dispatchEvent(new Event('visibilitychange'))
    },
    hide() {
      page.visibilityState = 'hidden'
      target.dispatchEvent(new Event('visibilitychange'))
    },
  })
  return page as typeof page & AlertsDocument
}

/**
 * One browser: its locks, its system notifications, its audio and the
 * app's icon, shared by the tabs a test opens in it, recording what they
 * show and play.
 */
function browser() {
  const played: string[] = []
  const shown: Array<{
    title: string
    options: NotificationOptions
    closed: boolean
    click(): void
  }> = []
  const badges: number[] = []
  const focused: string[] = []
  const created = { audio: 0, chime: 0, observers: 0 }
  const world = {
    locks: new FakeLockManager(),
    played,
    shown,
    badges,
    focused,
    created,
    time: 0,
    permission: 'granted' as NotificationPermission,
    notificationsThrow: false,
    refuseBadge: false,
    refuseSound: false,
    hasBeenActive: true as boolean | undefined,
  }

  class FakeNotification extends EventTarget {
    static get permission() {
      return world.permission
    }
    closed = false
    constructor(
      readonly title: string,
      readonly options: NotificationOptions = {}
    ) {
      super()
      // Android: only a service worker may show one.
      if (world.notificationsThrow) throw new TypeError('Illegal constructor.')
      const self = this
      shown.push({
        title,
        options,
        get closed() {
          return self.closed
        },
        click: () => self.dispatchEvent(new Event('click')),
      })
    }
    close() {
      this.closed = true
      this.dispatchEvent(new Event('close'))
    }
  }

  class FakeAudio {
    currentTime = 0
    constructor(readonly src: string) {
      created.audio++
    }
    play() {
      played.push(`${this.src} from ${this.currentTime}`)
      this.currentTime = 1
      return world.refuseSound
        ? Promise.reject(new DOMException('No gesture yet.', 'NotAllowedError'))
        : Promise.resolve()
    }
  }

  class FakeChime {
    currentTime = 0
    destination = {}
    constructor() {
      created.chime++
    }
    createOscillator() {
      const oscillator = {
        frequency: { value: 0 },
        connect: (node: unknown) => node,
        start: () => played.push(`chime ${oscillator.frequency.value}`),
        stop: () => {},
      }
      return oscillator
    }
    createGain() {
      return {
        gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
        connect: (node: unknown) => node,
      }
    }
  }

  const badge = (count: number) => {
    badges.push(count)
    return world.refuseBadge
      ? Promise.reject(new DOMException('Not installed.', 'NotAllowedError'))
      : Promise.resolve()
  }

  const navigator = {
    get locks() {
      return world.locks
    },
    get userActivation() {
      return world.hasBeenActive === undefined ? undefined : { hasBeenActive: world.hasBeenActive }
    },
    setAppBadge: (count?: number) => badge(count ?? 0),
    clearAppBadge: () => badge(0),
  }

  /** A tab of the app in this browser: its own inbox, document and alerts. */
  function tab(
    alerts: AlertsOptions = {},
    opts: { visibility?: DocumentVisibilityState; env?: AlertsEnvironment; name?: string } = {}
  ) {
    const ctx = inboxWith({
      [`post ${BASE}/read`]: ok({ change: { action: 'read', ids: [] }, counts: counts(0, 0, 99) }),
    })
    ctx.api.hydrate(prop({ counts: counts(0, 0) }))
    const page = fakePage(opts.visibility ?? 'visible')
    const name = opts.name ?? `tab ${world.time}`
    const env: AlertsEnvironment = {
      document: page,
      navigator,
      Notification: FakeNotification,
      AudioContext: FakeChime,
      Audio: FakeAudio,
      MutationObserver: null,
      focus: () => void focused.push(name),
      now: () => world.time,
      ...opts.env,
    }
    const controller = connectBrowserAlerts(ctx.api, alerts, env)
    let stamp = 1
    let unread = 0
    /** A notification arriving in real time, as Transmit delivers it to this tab. */
    async function arrive(id: string, over: Partial<InboxItem> = {}, quiet = false) {
      unread++
      ctx.table[`get ${BASE}/${id}`] = ok({ item: item(id, { url: `/invoices/${id}`, ...over }) })
      ctx.table[`post ${BASE}/${id}/read`] = ok({
        change: { action: 'read', ids: [id] },
        counts: counts(unread - 1, 0, ++stamp),
      })
      await ctx.api.receive(
        {
          event: 'arrived',
          id,
          counts: counts(unread, unread, ++stamp),
          ...(quiet ? { quiet } : {}),
        },
        'realtime'
      )
      await tick()
    }
    return { ...ctx, page, alerts: controller, arrive, close: () => controller.destroy() }
  }

  return Object.assign(world, { tab, Notification: FakeNotification, navigator })
}

test.group('browser alerts | off by default', () => {
  // Review focus 6: an app that does not opt in is exactly as before.
  test('without options nothing is attached, created or written', async ({ assert }) => {
    const b = browser()
    const ctx = inboxWith()
    let subscribed = 0
    let arrivals = 0
    const subscribe = ctx.api.store.subscribe
    ctx.api.store.subscribe = (fn) => (subscribed++, subscribe(fn))
    const onArrival = ctx.api.onArrival
    ctx.api.onArrival = (fn) => (arrivals++, onArrival(fn))
    const page = fakePage()
    const listened: string[] = []
    page.addEventListener = (type: string) => void listened.push(type)
    let observers = 0
    class Observer {
      constructor() {
        observers++
      }
    }
    const alerts = connectBrowserAlerts(
      ctx.api,
      {},
      {
        document: page,
        navigator: b.navigator,
        Notification: b.Notification,
        MutationObserver: Observer as unknown as typeof MutationObserver,
        now: () => 0,
      }
    )
    ctx.api.hydrate(prop({ counts: counts(3, 3) }))
    alerts.configure({ titleCount: false, sound: false, desktopNotifications: false })
    await settle()

    assert.equal(page.title, 'Dashboard')
    assert.deepEqual(b.badges, [])
    assert.deepEqual(listened, [])
    assert.equal(observers, 0)
    assert.equal(subscribed, 0)
    assert.equal(arrivals, 0)
    assert.deepEqual(await b.locks.query(), { held: [], pending: [] })
    assert.deepEqual(b.created, { audio: 0, chime: 0, observers: 0 })
    alerts.destroy()
  })

  test('on a server render (no document) it does nothing, whatever is on', async ({ assert }) => {
    const b = browser()
    const t = b.tab(
      { titleCount: true, appBadge: true, sound: true, desktopNotifications: true },
      { env: { document: null } }
    )
    t.api.hydrate(prop({ counts: counts(3, 3, 5) }))
    await t.arrive('n1')
    await settle()

    assert.deepEqual(b.badges, [])
    assert.deepEqual(b.played, [])
    assert.deepEqual(await b.locks.query(), { held: [], pending: [] })
  })

  test('an invalid soundInterval throws', ({ assert }) => {
    const b = browser()
    assert.throws(() => b.tab({ soundInterval: -1 }), /soundInterval/)
    assert.throws(() => b.tab({ soundInterval: Number.NaN }), /soundInterval/)
    const t = b.tab()
    assert.throws(() => t.alerts.configure({ soundInterval: Infinity }), /soundInterval/)
  })
})

test.group('browser alerts | title count', (group) => {
  group.each.teardown(() =>
    setTranslations({ inbox_title_count: DEFAULT_TRANSLATIONS.inbox_title_count })
  )

  test('shows the unread count, capped at 99+, until nothing is unread', ({ assert }) => {
    const b = browser()
    const t = b.tab({ titleCount: true })
    t.api.hydrate(prop({ counts: counts(3, 3, 1) }))
    assert.equal(t.page.title, '(3) Dashboard')

    t.api.hydrate(prop({ counts: counts(120, 120, 2) }))
    assert.equal(t.page.title, '(99+) Dashboard')

    t.api.hydrate(prop({ counts: counts(0, 0, 3) }))
    assert.equal(t.page.title, 'Dashboard')
  })

  test('keeps the count when the page changes its title, and removes it when turned off', ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ titleCount: true })
    t.api.hydrate(prop({ counts: counts(2, 2, 1) }))
    // A later call without the option keeps it.
    t.alerts.configure({})

    t.page.title = 'Settings'
    t.api.hydrate(prop({ counts: counts(4, 4, 2) }))
    assert.equal(t.page.title, '(4) Settings')

    t.alerts.configure({ titleCount: false })
    assert.equal(t.page.title, 'Settings')
  })

  test('formats the title with the inbox_title_count translation', ({ assert }) => {
    setTranslations({ inbox_title_count: ({ number, title }) => `${title} [${number} ongelezen]` })
    const b = browser()
    const t = b.tab({})
    t.api.hydrate(prop({ counts: counts(120, 120, 1) }))
    t.alerts.configure({ titleCount: true })
    assert.equal(t.page.title, 'Dashboard [120 ongelezen]')
  })

  // Review focus 5: fails if the observer and the write call each other.
  test('writes a title once: its own write, seen by the observer, writes nothing', async ({
    assert,
  }) => {
    const b = browser()
    let writes = 0
    let value = 'Dashboard'
    let observed: (() => void) | undefined
    class Observer {
      constructor(fn: () => void) {
        observed = fn
      }
      observe() {}
      disconnect() {
        observed = undefined
      }
    }
    const page = Object.assign(fakePage(), { head: {} as Node })
    Object.defineProperty(page, 'title', {
      get: () => value,
      set: (next: string) => {
        writes++
        value = next
        // The <head> changed: the observer runs after the write, as a browser's would.
        queueMicrotask(() => observed?.())
      },
    })
    const t = b.tab(
      { titleCount: true },
      { env: { document: page, MutationObserver: Observer as unknown as typeof MutationObserver } }
    )
    t.api.hydrate(prop({ counts: counts(3, 3, 1) }))
    await settle()
    assert.equal(value, '(3) Dashboard')
    assert.equal(writes, 1)

    // Mutations of the <head> that are not the title (a meta tag) write nothing.
    observed?.()
    observed?.()
    await settle()
    assert.equal(writes, 1)
    t.close()
    assert.equal(value, 'Dashboard')
    assert.isUndefined(observed)
  })

  // Review focus 5: Inertia's head manager replaces the <title> element on a visit.
  test('re-applies the count after a visit replaces the <title>, in a real document', async ({
    assert,
  }) => {
    const b = browser()
    for (const old of document.head.querySelectorAll('title')) old.remove()
    const inertiaTitle = (text: string) => {
      for (const old of document.head.querySelectorAll('title')) old.remove()
      const title = document.createElement('title')
      title.setAttribute('data-inertia', '')
      title.textContent = text
      document.head.appendChild(title)
    }
    inertiaTitle('Dashboard - App')
    const t = b.tab(
      { titleCount: true },
      { env: { document, MutationObserver: globalThis.MutationObserver } }
    )
    try {
      t.api.hydrate(prop({ counts: counts(3, 3, 1) }))
      assert.equal(document.title, '(3) Dashboard - App')

      inertiaTitle('Settings - App')
      await settle()
      assert.equal(document.title, '(3) Settings - App')
      assert.lengthOf(document.head.querySelectorAll('title'), 1)

      // Read here or elsewhere: the count leaves.
      t.api.hydrate(prop({ counts: counts(0, 0, 2) }))
      assert.equal(document.title, 'Settings - App')
    } finally {
      t.close()
      for (const old of document.head.querySelectorAll('title')) old.remove()
    }
  })

  test('follows the counts another tab relays (a read made there)', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ titleCount: true })
    t.api.hydrate(prop({ counts: counts(2, 2, 1) }))
    await t.api.receive(
      { event: 'changed', change: { action: 'read', ids: ['x'] }, counts: counts(1, 1, 5) },
      'tab'
    )
    assert.equal(t.page.title, '(1) Dashboard')
  })

  test('follows the next user on a switch, and leaves on logout', ({ assert }) => {
    const b = browser()
    const t = b.tab({ titleCount: true })
    t.api.hydrate(prop({ counts: counts(5, 5, 1), identity: 'user:1' }))
    assert.equal(t.page.title, '(5) Dashboard')

    t.api.hydrate(prop({ counts: counts(2, 2, 1), identity: 'user:2' }))
    assert.equal(t.page.title, '(2) Dashboard')

    t.api.hydrate(null)
    assert.equal(t.page.title, 'Dashboard')
  })
})

test.group('browser alerts | app badge', () => {
  test('leaves the badge alone by default', ({ assert }) => {
    const b = browser()
    const t = b.tab()
    t.api.hydrate(prop({ counts: counts(3, 3, 1) }))
    assert.deepEqual(b.badges, [])
  })

  test('shows the unread count, clears it at zero, and sets it only when it changes', ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab()
    t.api.hydrate(prop({ counts: counts(3, 3, 1) }))
    t.alerts.configure({ appBadge: true })
    t.api.hydrate(prop({ counts: counts(120, 120, 2) }))
    t.api.hydrate(prop({ counts: counts(120, 120, 3) }))
    t.api.hydrate(prop({ counts: counts(0, 0, 4) }))
    assert.deepEqual(b.badges, [3, 120, 0])
  })

  test('a quiet arrival raises it (a pause counts, without a sound)', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ appBadge: true, titleCount: true, sound: true })
    await settle()
    await t.arrive('q1', {}, true)
    // 0 first: the tab's page had nothing unread, which clears a stale badge.
    assert.deepEqual(b.badges, [0, 1])
    assert.equal(t.page.title, '(1) Dashboard')
    assert.deepEqual(b.played, [])
  })

  test('clears the badge when turned off, and on logout', ({ assert }) => {
    const b = browser()
    const t = b.tab()
    t.api.hydrate(prop({ counts: counts(2, 2, 1) }))
    t.alerts.configure({ appBadge: true })
    t.alerts.configure({ appBadge: false })
    t.api.hydrate(prop({ counts: counts(4, 4, 2) }))
    assert.deepEqual(b.badges, [2, 0])

    t.alerts.configure({ appBadge: true })
    t.api.hydrate(null)
    assert.deepEqual(b.badges, [2, 0, 4, 0])
  })

  test('before the first page, the previous session’s badge stays', ({ assert }) => {
    const b = browser()
    const ctx = inboxWith()
    connectBrowserAlerts(
      ctx.api,
      { appBadge: true },
      { document: fakePage(), navigator: b.navigator }
    )
    assert.deepEqual(b.badges, [])
    ctx.api.hydrate(prop({ counts: counts(1, 1, 1) }))
    assert.deepEqual(b.badges, [1])
  })

  test('ignores a browser that refuses the badge', async ({ assert }) => {
    const b = browser()
    b.refuseBadge = true
    const t = b.tab()
    t.api.hydrate(prop({ counts: counts(1, 1, 1) }))
    t.alerts.configure({ appBadge: true })
    await settle()
    assert.deepEqual(b.badges, [1])
  })
})

test.group('browser alerts | tab election', () => {
  test('elects the tab the user looks at; one that is looked at later takes over', async ({
    assert,
  }) => {
    const locks = new FakeLockManager()
    const first = fakePage('visible')
    const one = electTab('election', first, locks)
    await settle()
    assert.isTrue(one.elected())

    // A tab that opens in the background waits.
    const second = fakePage('hidden')
    const two = electTab('election', second, locks)
    await settle()
    assert.deepEqual([one.elected(), two.elected()], [true, false])

    first.hide()
    second.show()
    await settle()
    assert.deepEqual([one.elected(), two.elected()], [false, true])

    first.show()
    await settle()
    assert.deepEqual([one.elected(), two.elected()], [true, false])
    one.stop()
    two.stop()
    await settle()
    assert.deepEqual(locks.count('election'), { held: 0, pending: 0 })
  })

  test('hands the election to a waiting tab once the elected one closes', async ({ assert }) => {
    const locks = new FakeLockManager()
    const one = electTab('election', fakePage('visible'), locks)
    const two = electTab('election', fakePage('hidden'), locks)
    await settle()
    assert.isTrue(one.elected())

    one.stop()
    await settle()
    assert.deepEqual([one.elected(), two.elected()], [false, true])
    two.stop()
    await settle()
    assert.deepEqual(locks.count('election'), { held: 0, pending: 0 })
  })

  test('without Web Locks the visible tab is elected', ({ assert }) => {
    const visible = fakePage('visible')
    const hidden = fakePage('hidden')
    const a = electTab('election', visible)
    const b = electTab('election', hidden)
    assert.deepEqual([a.elected(), b.elected()], [true, false])
    hidden.show()
    assert.isTrue(b.elected())
  })

  // The fake locks stand for the browser's: the same steps on the runtime's own
  // Web Locks (Node ships them) must end the same way.
  test('the fake locks behave as the runtime’s own on a steal and a close', async ({ assert }) => {
    // happy-dom's navigator has none; Node's LockManager is the one of `navigator.locks`.
    const real = (workerThreads as unknown as { locks?: FakeLockManager }).locks
    assert.isFunction(real?.request)
    for (const locks of [new FakeLockManager(), real!]) {
      const name = `contract-${Math.random()}`
      const first = fakePage('visible')
      const second = fakePage('hidden')
      const one = electTab(name, first, locks)
      const two = electTab(name, second, locks)
      await settle()
      const steps = [[one.elected(), two.elected()]]
      first.hide()
      second.show()
      await settle()
      steps.push([one.elected(), two.elected()])
      two.stop()
      await settle()
      steps.push([one.elected(), two.elected()])
      one.stop()
      assert.deepEqual(steps, [
        [true, false],
        [false, true],
        [true, false],
      ])
    }
  })

  test('a tab takes part only while sound or system notifications are on', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ titleCount: true, appBadge: true })
    await settle()
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 0, pending: 0 })

    t.alerts.configure({ sound: true })
    await settle()
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 1, pending: 0 })

    t.alerts.configure({ sound: false })
    await settle()
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 0, pending: 0 })
  })

  test('the lock is named after the package', ({ assert }) => {
    assert.equal(ALERTS_LOCK, 'adonis-inertia-notifications')
  })
})

test.group('browser alerts | several tabs', () => {
  // Review focus 4: one arrival heard by three tabs, one sound and one notification.
  test('three hidden tabs, one arrival: one sound and one system notification', async ({
    assert,
  }) => {
    const b = browser()
    const on = { sound: '/ping.mp3', desktopNotifications: true }
    const tabs = [
      b.tab(on, { visibility: 'hidden', name: 'a' }),
      b.tab(on, { visibility: 'hidden', name: 'b' }),
      b.tab(on, { visibility: 'hidden', name: 'c' }),
    ]
    await settle()
    // Transmit delivers the arrival to each tab; tabs never relay it.
    for (const t of tabs) await t.arrive('n1')

    assert.deepEqual(b.played, ['/ping.mp3 from 0'])
    assert.deepEqual(
      b.shown.map(({ title, options }) => [title, options.tag]),
      [['Invoice 42 paid', 'n1']]
    )
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 1, pending: 2 })
  })

  test('the elected tab closes and another takes over', async ({ assert }) => {
    const b = browser()
    const on = { desktopNotifications: true }
    const first = b.tab(on, { visibility: 'hidden' })
    await settle()
    const second = b.tab(on, { visibility: 'hidden' })
    const third = b.tab(on, { visibility: 'hidden' })
    await settle()

    first.close()
    await settle()
    for (const t of [second, third]) await t.arrive('n2')
    assert.lengthOf(b.shown, 1)
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 1, pending: 1 })
  })

  test('a visible tab plays the sound and shows no system notification', async ({ assert }) => {
    const b = browser()
    const on = { sound: true, desktopNotifications: true }
    const hidden = b.tab(on, { visibility: 'hidden' })
    await settle()
    const visible = b.tab(on, { visibility: 'hidden' })
    visible.page.show()
    await settle()

    for (const t of [hidden, visible]) await t.arrive('n3')
    assert.deepEqual(b.played, ['chime 880', 'chime 1320'])
    assert.deepEqual(b.shown, [])
  })
})

test.group('browser alerts | system notifications', () => {
  test('a hidden elected tab shows the arrival, with the actor’s avatar and the item’s id as tag', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true })
    await settle()
    t.page.hide()
    await t.arrive('n4', { actor: { name: 'Sophie', avatar: '/avatars/sophie.png' } })

    assert.deepEqual(
      b.shown.map(({ title, options }) => [title, options]),
      [['Invoice 42 paid', { body: 'Paid by Ana', icon: '/avatars/sophie.png', tag: 'n4' }]]
    )
  })

  test('none while visible, without permission, read, archived or quiet', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true })
    await settle()
    await t.arrive('v1')
    t.page.hide()
    await t.arrive('r1', { readAt: '2026-12-01T10:00:00.000Z' })
    await t.arrive('a1', { archivedAt: '2026-12-01T10:00:00.000Z' })
    await t.arrive('q1', {}, true)
    b.permission = 'default'
    await t.arrive('p1')
    assert.deepEqual(b.shown, [])
  })

  test('a click brings the tab to the front, closes it and opens the item', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true }, { name: 'main' })
    await settle()
    t.page.hide()
    await t.arrive('c1')
    b.shown[0].click()
    await tick()

    assert.deepEqual(b.focused, ['main'])
    assert.isTrue(b.shown[0].closed)
    assert.deepEqual(
      t.bindings.visits.map(({ url }) => url),
      ['/invoices/c1']
    )
    assert.include(t.urls(), `post ${BASE}/c1/read`)
  })

  test('a browser whose Notification throws (Android) still plays the sound', async ({
    assert,
  }) => {
    const b = browser()
    b.notificationsThrow = true
    const t = b.tab({ desktopNotifications: true, sound: '/ping.mp3' })
    await settle()
    t.page.hide()
    await t.arrive('t1')
    assert.deepEqual(b.shown, [])
    assert.deepEqual(b.played, ['/ping.mp3 from 0'])
  })

  test('another user signing in closes the previous one’s notifications', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true })
    await settle()
    t.page.hide()
    await t.arrive('u1')
    t.api.hydrate(prop({ counts: counts(0, 0, 50), identity: 'user:2', url: '/other' }))
    assert.isTrue(b.shown[0].closed)

    // A click that raced the switch opens nothing of the previous user's.
    b.shown[0].click()
    assert.deepEqual(t.bindings.visits, [])
  })

  test('asks for permission, and answers denied without the API', async ({ assert }) => {
    const saved = (globalThis as { Notification?: unknown }).Notification
    let asked = 0
    try {
      // A function, as the real constructor is.
      ;(globalThis as { Notification?: unknown }).Notification = Object.assign(function () {}, {
        permission: 'default',
        requestPermission: async () => (asked++, 'granted'),
      })
      assert.equal(await requestNotificationPermission(), 'granted')
      assert.equal(asked, 1)

      // Older Safari answers through a callback.
      ;(globalThis as { Notification?: unknown }).Notification = Object.assign(function () {}, {
        permission: 'default',
        requestPermission: (done: (p: string) => void) => void done('denied'),
      })
      assert.equal(await requestNotificationPermission(), 'denied')

      // A prompt that fails (a browser refusing it outside a gesture) answers the current state.
      ;(globalThis as { Notification?: unknown }).Notification = Object.assign(function () {}, {
        permission: 'default',
        requestPermission: () => Promise.reject(new DOMException('No gesture.', 'NotAllowedError')),
      })
      assert.equal(await requestNotificationPermission(), 'default')

      delete (globalThis as { Notification?: unknown }).Notification
      assert.equal(await requestNotificationPermission(), 'denied')
    } finally {
      ;(globalThis as { Notification?: unknown }).Notification = saved
      if (saved === undefined) delete (globalThis as { Notification?: unknown }).Notification
    }
  })
})

test.group('browser alerts | sound', () => {
  test('plays the URL from the start for each unread arrival, also while visible', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ sound: '/sounds/ping.mp3', soundInterval: 0 })
    await settle()
    await t.arrive('s1')
    t.page.hide()
    await t.arrive('s2')
    await t.arrive('s3', { archivedAt: '2026-12-01T10:00:00.000Z' })
    await t.arrive('s4', { readAt: '2026-12-01T10:00:00.000Z' })
    await t.arrive('s5', {}, true)
    assert.deepEqual(b.played, ['/sounds/ping.mp3 from 0', '/sounds/ping.mp3 from 0'])
    assert.equal(b.created.audio, 1)
  })

  test('plays the built-in chime, its context made at the first sound only', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ sound: true })
    await settle()
    assert.equal(b.created.chime, 0)
    await t.arrive('s6')
    assert.deepEqual(b.played, ['chime 880', 'chime 1320'])
    assert.equal(b.created.chime, 1)
  })

  test('a burst of five within 2 s plays once; the next one after it plays', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ sound: '/ping.mp3' })
    await settle()
    for (const id of ['b1', 'b2', 'b3', 'b4', 'b5']) {
      await t.arrive(id)
      b.time += 300
    }
    assert.lengthOf(b.played, 1)
    b.time = 2000
    await t.arrive('b6')
    assert.lengthOf(b.played, 2)

    // A shorter interval, set at runtime.
    t.alerts.configure({ soundInterval: 100 })
    b.time += 100
    await t.arrive('b7')
    assert.lengthOf(b.played, 3)
  })

  test('none in a tab another tab took over from', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ sound: true })
    await settle()
    const other = b.tab({ sound: true }, { visibility: 'hidden' })
    other.page.show()
    await settle()
    await t.arrive('o1')
    assert.deepEqual(b.played, [])
  })

  test('none before the user interacted with the page; a blocked play is ignored', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ sound: '/ping.mp3', soundInterval: 0 })
    await settle()
    b.hasBeenActive = false
    await t.arrive('g1')
    assert.deepEqual(b.played, [])
    assert.equal(b.created.audio, 0)

    b.hasBeenActive = true
    b.refuseSound = true
    await t.arrive('g2')
    await settle()
    assert.deepEqual(b.played, ['/ping.mp3 from 0'])
  })

  test('configure() turns the sound on and off at runtime (the mute recipe)', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab()
    await settle()
    await t.arrive('m1')
    t.alerts.configure({ sound: '/ping.mp3' })
    await settle()
    await t.arrive('m2')
    t.alerts.configure({ sound: false })
    b.time += 5000
    await t.arrive('m3')
    assert.deepEqual(b.played, ['/ping.mp3 from 0'])
  })

  test('destroy() lets go of the lock and the arrivals', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ sound: true, desktopNotifications: true, titleCount: true })
    t.api.hydrate(prop({ counts: counts(2, 2, 1) }))
    await settle()
    assert.equal(t.page.title, '(2) Dashboard')
    t.close()
    await settle()
    assert.equal(t.page.title, 'Dashboard')
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 0, pending: 0 })
    await t.arrive('d1')
    assert.deepEqual(b.played, [])
    t.alerts.configure({ sound: true })
    await settle()
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 0, pending: 0 })
  })
})
