// Adapted from inertiaui/notifications (js/browserAlerts.test.ts), MIT, © Protone Media B.V.
import { execFile } from 'node:child_process'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import * as workerThreads from 'node:worker_threads'

import { test } from '@japa/runner'

import {
  ALERTS_HIDDEN_MESSAGE,
  ALERTS_LOCK,
  connectBrowserAlerts,
  genericTitleOf,
  electTab,
  requestNotificationPermission,
  type AlertsDocument,
  type AlertsEnvironment,
  type AlertsOptions,
} from '../../src/client/core/browser_alerts.ts'
import { setTranslations } from '../../src/client/ui/translations.ts'
import { DEFAULT_TRANSLATIONS } from '../../src/client/ui/translations/all.ts'
import type { InboxItem } from '../../src/wire.ts'
import { connectCrossTab } from '../../src/client/core/cross_tab.ts'
import { FakeBroadcastChannel } from './fake_broadcast_channel.ts'
import { FakeLockManager } from './fake_locks.ts'
import { BASE, counts, inboxWith, item, ok, prop, tick } from './inbox_setup.ts'
import { BASE_URL, scratchDir } from '../helpers.ts'

/** Lets the fake locks hand the lock over (they settle on microtasks). */
const settle = async () => {
  for (let i = 0; i < 5; i++) await tick()
}

/** A tab's document: its title and whether it is in front, switched by the test. */
function fakePage(visibility: DocumentVisibilityState = 'visible') {
  const target = new EventTarget()
  const page = Object.assign(target, {
    title: 'Dashboard',
    head: null as Node | null,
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
    /** How many times the page called `close()` on it. */
    closeCalls: number
    click(): void
    /** The user (or the system) dismissed it: only the `close` event. */
    dismiss(): void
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
    /** The wall clock (`Date.now()`); follows `time` unless a test moves it. */
    wall: undefined as number | undefined,
    /** The device's `localStorage`, shared by its tabs; `null` when blocked. */
    storage: new Map<string, string>() as Map<string, string> | null,
    requestPermissionCalls: 0,
  }
  const storage = {
    getItem(key: string) {
      if (!world.storage) throw new DOMException('Blocked.', 'SecurityError')
      return world.storage.get(key) ?? null
    },
    setItem(key: string, value: string) {
      if (!world.storage) throw new DOMException('Blocked.', 'SecurityError')
      world.storage.set(key, value)
    },
    removeItem(key: string) {
      if (!world.storage) throw new DOMException('Blocked.', 'SecurityError')
      world.storage.delete(key)
    },
  }

  class FakeNotification extends EventTarget {
    static get permission() {
      return world.permission
    }
    static requestPermission() {
      world.requestPermissionCalls++
      return Promise.resolve(world.permission)
    }
    closed = false
    closeCalls = 0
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
        get closeCalls() {
          return self.closeCalls
        },
        click: () => self.dispatchEvent(new Event('click')),
        dismiss: () => {
          self.closed = true
          self.dispatchEvent(new Event('close'))
        },
      })
    }
    close() {
      this.closeCalls++
      if (this.closed) return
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

  // The browser's BroadcastChannel, between the tabs of this browser only:
  // a message reaches every other open channel of the name, a task later.
  const channels = new Set<WorldChannel>()
  const broadcasts: unknown[] = []
  class WorldChannel {
    onmessage: ((event: { data: unknown }) => void) | null = null
    constructor(readonly name: string) {
      channels.add(this)
    }
    postMessage(data: unknown) {
      broadcasts.push(data)
      for (const other of channels) {
        if (other === this || other.name !== this.name) continue
        setTimeout(() => {
          if (channels.has(other)) other.onmessage?.({ data: structuredClone(data) })
        })
      }
    }
    close() {
      channels.delete(this)
    }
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
      window: { focus: () => void focused.push(name) },
      BroadcastChannel: WorldChannel as unknown as typeof BroadcastChannel,
      storage,
      now: () => world.time,
      wallNow: () => world.wall ?? world.time,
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

  return Object.assign(world, {
    tab,
    channels,
    broadcasts,
    Channel: WorldChannel as unknown as typeof BroadcastChannel,
    Notification: FakeNotification,
    navigator,
    storageApi: storage,
  })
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

  // A browser with site data blocked has `navigator.locks` but refuses every request.
  // Asking again on that refusal never ends and freezes the page.
  for (const [how, refuse] of [
    ['rejects', (error: Error) => Promise.reject(error)],
    [
      'throws',
      (error: Error) => {
        throw error
      },
    ],
  ] as const) {
    test(`a Web Lock request that ${how} is not repeated: the visible tab is elected`, async ({
      assert,
    }) => {
      let requests = 0
      const locks = {
        request(): Promise<unknown> {
          // Past the limit it stays pending, so a loop fails the test instead of hanging it.
          if (++requests > 20) return new Promise(() => {})
          return refuse(new DOMException('The request was denied.', 'SecurityError'))
        },
      }
      const page = fakePage('visible')
      const election = electTab('election', page, locks)
      await settle()
      assert.equal(requests, 1)
      assert.isTrue(election.elected())

      page.hide()
      await settle()
      assert.isFalse(election.elected())
      page.show()
      await settle()
      assert.isTrue(election.elected())
      assert.equal(requests, 1)
      election.stop()
    })
  }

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

  test("the generic title comes from the shared prop's push settings, only under 'generic'", ({
    assert,
  }) => {
    const base = { publicKey: 'k', worker: '/w.js', subscribed: true, owner: 'o' }
    assert.isNull(genericTitleOf(undefined))
    assert.isNull(genericTitleOf(base))
    assert.isNull(genericTitleOf({ ...base, preview: 'full' }))
    assert.equal(
      genericTitleOf({ ...base, preview: 'generic', genericTitle: 'Nova notificação' }),
      'Nova notificação'
    )
    assert.equal(genericTitleOf({ ...base, preview: 'generic' }), 'New notification')
  })

  // `push.preview: 'generic'` covers the page's own notification too.
  test('under a generic push preview it shows the generic title alone, no body, no avatar', async ({
    assert,
  }) => {
    const b = browser()
    let generic: string | null = 'New notification'
    const t = b.tab({ desktopNotifications: true }, { env: { genericTitle: () => generic } })
    await settle()
    t.page.hide()
    await t.arrive('g1', { actor: { name: 'Sophie', avatar: '/avatars/sophie.png' } })
    // Read at each arrival: a page whose prop changed follows it.
    generic = null
    await t.arrive('g2')
    assert.deepEqual(
      b.shown.map(({ title, options }) => [title, options]),
      [
        ['New notification', { tag: 'g1' }],
        ['Invoice 42 paid', { body: 'Paid by Ana', icon: undefined, tag: 'g2' }],
      ]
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

test.group('browser alerts | teardown', () => {
  // A tab whose alerts were turned off must not steal the lock when it is shown again.
  test('a tab that turned its alerts off and is shown again leaves the lock alone', async ({
    assert,
  }) => {
    const b = browser()
    const a = b.tab({ sound: '/ping.mp3' })
    await settle()
    const other = b.tab({ sound: '/ping.mp3' }, { visibility: 'hidden' })
    await settle()
    a.alerts.configure({ sound: false })
    await settle()
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 1, pending: 0 })

    a.page.hide()
    a.page.show()
    await settle()
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 1, pending: 0 })
    await other.arrive('k1')
    assert.deepEqual(b.played, ['/ping.mp3 from 0'])
  })

  test('a waiting tab that leaves withdraws its request at once', async ({ assert }) => {
    const locks = new FakeLockManager()
    const holder = electTab('election', fakePage('visible'), locks)
    const waiting = electTab('election', fakePage('hidden'), locks)
    await settle()
    assert.deepEqual(locks.count('election'), { held: 1, pending: 1 })
    waiting.stop()
    await settle()
    assert.deepEqual(locks.count('election'), { held: 1, pending: 0 })
    holder.stop()
  })

  test('turning the options off detaches the store subscription', async ({ assert }) => {
    const b = browser()
    const t = b.tab()
    let active = 0
    const subscribe = t.api.store.subscribe
    t.api.store.subscribe = (fn) => {
      active++
      const off = subscribe(fn)
      return () => {
        active--
        off()
      }
    }
    t.alerts.configure({ titleCount: true, appBadge: true })
    assert.equal(active, 1)
    t.alerts.configure({ titleCount: false, appBadge: false })
    assert.equal(active, 0)
  })

  test('a tab whose alerts are off leaves the shared sound window alone on a user switch', async ({
    assert,
  }) => {
    const b = browser()
    const first = b.tab({ sound: '/ping.mp3' })
    await settle()
    const next = b.tab({ sound: '/ping.mp3' }, { visibility: 'hidden' })
    const off = b.tab({ sound: '/ping.mp3' }, { visibility: 'hidden' })
    await settle()
    off.alerts.configure({ sound: false })
    await first.arrive('w1')
    // The tab that played closes; the next one takes over within the window.
    b.time = 500
    first.close()
    await settle()
    // Another user signs in where the alerts are off: nothing of theirs runs.
    off.api.hydrate(prop({ counts: counts(0, 0, 50), identity: 'user:2' }))
    b.time = 1000
    await next.arrive('w2')
    assert.deepEqual(b.played, ['/ping.mp3 from 0'])
  })

  test('a user switch opens the sound window again', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ sound: '/ping.mp3' })
    await settle()
    await t.arrive('r1')
    b.time = 500
    t.api.hydrate(prop({ counts: counts(0, 0, 50), identity: 'user:2' }))
    t.table[`get ${BASE}/r2`] = ok({ item: item('r2', { url: '/invoices/r2' }) })
    b.time = 1000
    await t.api.receive({ event: 'arrived', id: 'r2', counts: counts(1, 1, 60) }, 'realtime')
    await tick()
    assert.deepEqual(b.played, ['/ping.mp3 from 0', '/ping.mp3 from 0'])
  })

  test('a notification the user dismissed is forgotten: a switch closes nothing more', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true })
    await settle()
    t.page.hide()
    await t.arrive('f1')
    b.shown[0].dismiss()
    t.api.hydrate(prop({ counts: counts(0, 0, 50), identity: 'user:2', url: '/other' }))
    assert.equal(b.shown[0].closeCalls, 0)
  })

  test('a click focuses the window the browser gives by default', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true }, { env: { window: undefined } })
    const focus = window.focus
    let focused = 0
    window.focus = () => void focused++
    try {
      await settle()
      t.page.hide()
      await t.arrive('df')
      b.shown[0].click()
      assert.equal(focused, 1)
    } finally {
      window.focus = focus
      t.close()
    }
  })

  test('nothing asks for the permission while the alerts attach and alert', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true, sound: true, titleCount: true, appBadge: true })
    await settle()
    t.page.hide()
    await t.arrive('np')
    t.alerts.configure({ desktopNotifications: false })
    t.alerts.configure({ desktopNotifications: true })
    assert.lengthOf(b.shown, 1)
    assert.equal(b.requestPermissionCalls, 0)
  })

  // The suite runs under happy-dom; a server render has no window nor document.
  test('on a bare Node (a server render) the module imports and init attaches nothing', async ({
    assert,
  }) => {
    const dir = fileURLToPath(await scratchDir('alerts-ssr'))
    const script = join(dir, 'ssr.ts')
    const root = fileURLToPath(BASE_URL)
    // An import takes a URL: a Windows path (D:\\...) reads as a "d:" scheme.
    await writeFile(
      script,
      `
const { initNotifications } = await import(${JSON.stringify(pathToFileURL(join(root, 'src/client/core/init.ts')).href)})
const { allParts } = await import(${JSON.stringify(pathToFileURL(join(root, 'src/client/parts/all.ts')).href)})
const alerts = await import(${JSON.stringify(pathToFileURL(join(root, 'src/client/core/browser_alerts.ts')).href)})
const bindings = {
  onFlash: () => () => {}, onPage: () => () => {}, onHttpResponse: () => () => {},
  onHttpException: () => () => {}, onRequestFailure: () => () => {},
  visit() {}, request: async () => ({ status: 404, headers: {}, data: {} }),
}
const on = { titleCount: true, appBadge: true, desktopNotifications: true, sound: true }
const client = initNotifications(bindings, { parts: allParts({ crossTab: false, alerts: on }) })
client.configure({ alerts: { ...on, sound: '/x.mp3' } })
alerts.connectBrowserAlerts(client.inbox, on).configure(on)
const query = await navigator.locks.query()
client.destroy()
console.log(JSON.stringify({ window: typeof window, document: typeof document, held: query.held.length, pending: query.pending.length, permission: await alerts.requestNotificationPermission() }))
`
    )
    try {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        ['--import=@poppinss/ts-exec', script],
        { cwd: root }
      )
      assert.deepEqual(JSON.parse(stdout.trim()), {
        window: 'undefined',
        document: 'undefined',
        held: 0,
        pending: 0,
        permission: 'denied',
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

test.group('browser alerts | clicks and closing', () => {
  test('a click still opens the item when the browser fired close before it', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true }, { name: 'main' })
    await settle()
    t.page.hide()
    await t.arrive('cc')
    b.shown[0].dismiss()
    b.shown[0].click()
    await tick()
    assert.deepEqual(b.focused, ['main'])
    assert.deepEqual(
      t.bindings.visits.map(({ url }) => url),
      ['/invoices/cc']
    )
  })

  test('read in this tab closes its system notification', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true })
    await settle()
    t.page.hide()
    await t.arrive('x1')
    await t.arrive('x2')
    // One is still unread afterwards.
    t.table[`post ${BASE}/x1/read`] = ok({
      change: { action: 'read', ids: ['x1'] },
      counts: counts(1, 1, 99),
    })
    await t.api.read('x1')
    await tick()
    assert.deepEqual(
      b.shown.map(({ closed }) => closed),
      [true, false]
    )
  })

  for (const action of ['read', 'archive', 'delete', 'retract', 'snooze'] as const) {
    test(`${action} elsewhere (another tab, realtime) closes it`, async ({ assert }) => {
      const b = browser()
      const t = b.tab({ desktopNotifications: true })
      await settle()
      t.page.hide()
      await t.arrive('y1')
      await t.arrive('y2')
      await t.api.receive(
        { event: 'changed', change: { action, ids: ['y1'] }, counts: counts(1, 1, 90) },
        action === 'read' ? 'tab' : 'realtime'
      )
      await tick()
      assert.deepEqual(
        b.shown.map(({ closed }) => closed),
        [true, false]
      )
    })
  }

  test('nothing unread any more (mark all as read) closes them all', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true })
    await settle()
    t.page.hide()
    await t.arrive('z1')
    await t.arrive('z2')
    await t.api.receive(
      { event: 'changed', change: { action: 'read', ids: [] }, counts: counts(0, 0, 90) },
      'tab'
    )
    assert.deepEqual(
      b.shown.map(({ closed }) => closed),
      [true, true]
    )
  })

  test('turning system notifications off, or destroy(), closes those on screen', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true, sound: true })
    await settle()
    t.page.hide()
    await t.arrive('o1')
    t.alerts.configure({ desktopNotifications: false })
    assert.isTrue(b.shown[0].closed)
    t.alerts.configure({ desktopNotifications: true })
    await t.arrive('o2')
    t.close()
    assert.isTrue(b.shown[1].closed)
  })
})

test.group('browser alerts | one instance per window', () => {
  test('a second instance replaces the first: the title never grows', async ({ assert }) => {
    const b = browser()
    const observers = new Set<() => void>()
    class Observer {
      constructor(private fn: () => void) {}
      observe() {
        observers.add(this.fn)
      }
      disconnect() {
        observers.delete(this.fn)
      }
    }
    const page = Object.assign(fakePage(), { head: {} as Node })
    const win = { focus() {} }
    const env = {
      document: page,
      window: win,
      MutationObserver: Observer as unknown as typeof MutationObserver,
    }
    const first = b.tab({ titleCount: true }, { env })
    const second = b.tab({ titleCount: true }, { env })
    first.api.hydrate(prop({ counts: counts(3, 3, 1) }))
    second.api.hydrate(prop({ counts: counts(3, 3, 1) }))
    for (let i = 0; i < 4; i++) for (const fn of [...observers]) fn()
    assert.equal(page.title, '(3) Dashboard')
    // The replaced one is done: configure() does nothing.
    first.alerts.configure({ titleCount: true })
    first.api.hydrate(prop({ counts: counts(5, 5, 2) }))
    assert.equal(page.title, '(3) Dashboard')
    second.close()
    assert.equal(page.title, 'Dashboard')
  })
})

test.group('browser alerts | sound window', () => {
  test('a sound the browser refused does not use the window up', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ sound: '/ping.mp3' })
    await settle()
    b.refuseSound = true
    await t.arrive('p1')
    await settle()
    b.refuseSound = false
    b.time = 500
    await t.arrive('p2')
    assert.deepEqual(b.played, ['/ping.mp3 from 0', '/ping.mp3 from 0'])
  })

  test('the window is measured on the monotonic clock, not the wall clock', async ({ assert }) => {
    const b = browser()
    b.storage = null
    // The browser's own clocks: `performance.now()` and `Date.now()`.
    const t = b.tab({ sound: '/ping.mp3' }, { env: { now: undefined, wallNow: undefined } })
    const perf = performance.now
    const date = Date.now
    let monotonic = 0
    let wall = 10_000_000
    performance.now = () => monotonic
    Date.now = () => wall
    try {
      await settle()
      await t.arrive('c1')
      // The system clock is set back an hour; the page's clock goes on.
      wall -= 3_600_000
      monotonic = 2500
      await t.arrive('c2')
    } finally {
      performance.now = perf
      Date.now = date
    }
    assert.lengthOf(b.played, 2)
  })

  test('the window is shared by the tabs of the device: a moved election does not play twice', async ({
    assert,
  }) => {
    const b = browser()
    const a = b.tab({ sound: '/ping.mp3' })
    await settle()
    const c = b.tab({ sound: '/ping.mp3' }, { visibility: 'hidden' })
    await settle()
    await a.arrive('s1')
    b.time = 500
    a.page.hide()
    c.page.show()
    await settle()
    b.time = 1000
    for (const t of [a, c]) await t.arrive('s2')
    assert.lengthOf(b.played, 1)
    b.time = 2100
    for (const t of [a, c]) await t.arrive('s3')
    assert.lengthOf(b.played, 2)
  })

  test('a wall clock set back does not silence the device', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ sound: '/ping.mp3' })
    await settle()
    b.wall = 10_000_000
    await t.arrive('wb1')
    b.wall = 10_000_000 - 3_600_000
    b.time = 2500
    await t.arrive('wb2')
    assert.lengthOf(b.played, 2)
  })

  test('without localStorage (blocked) the window is per tab', async ({ assert }) => {
    const b = browser()
    b.storage = null
    const a = b.tab({ sound: '/ping.mp3' })
    await settle()
    const c = b.tab({ sound: '/ping.mp3' }, { visibility: 'hidden' })
    await settle()
    await a.arrive('l1')
    b.time = 500
    a.page.hide()
    c.page.show()
    await settle()
    b.time = 1000
    for (const t of [a, c]) await t.arrive('l2')
    assert.lengthOf(b.played, 2)
  })
})

/**
 * Election sequences, run on the fake Web Locks with the
 * fake channel, and again on Node's own LockManager and BroadcastChannel.
 */
/** Elections a test started, stopped after it even when an assertion fails. */
const running = new Set<{ stop(): void }>()
function tracked<T extends { stop(): void }>(election: T): T {
  running.add(election)
  return election
}

function runtimes() {
  const real = workerThreads as unknown as {
    locks: FakeLockManager
    BroadcastChannel: typeof BroadcastChannel
  }
  return [
    { label: 'fake', locks: new FakeLockManager(), Channel: browser().Channel },
    { label: 'node', locks: real.locks, Channel: real.BroadcastChannel },
  ]
}

test.group('browser alerts | the holder is a visible tab', (group) => {
  // A failed assertion must not leave two tabs stealing from each other.
  group.each.teardown(() => {
    for (const election of running) election.stop()
    running.clear()
  })

  test('three tabs: the hidden holder hands over to the visible tab, not the older hidden one', async ({
    assert,
  }) => {
    for (const { label, locks, Channel } of runtimes()) {
      const name = `r2-three-${Math.random()}`
      const pageA = fakePage('visible')
      const pageB = fakePage('hidden')
      const pageC = fakePage('hidden')
      const b = tracked(electTab(name, pageB, locks, Channel))
      await settle()
      const a = tracked(electTab(name, pageA, locks, Channel))
      await settle()
      const c = tracked(electTab(name, pageC, locks, Channel))
      await settle()
      // C is looked at (another window), then A again: C waits, visible.
      pageC.show()
      await settle()
      pageA.show()
      await settle()
      assert.deepEqual([a.elected(), b.elected(), c.elected()], [true, false, false], label)
      pageA.hide()
      await settle()
      assert.deepEqual([a.elected(), b.elected(), c.elected()], [false, false, true], label)
      for (const t of [a, b, c]) t.stop()
      await settle()
    }
  })

  test('a hidden-visible-hidden flip leaves no hidden holder while a visible tab waits', async ({
    assert,
  }) => {
    for (const { label, locks, Channel } of runtimes()) {
      const name = `r2-flip-${Math.random()}`
      const pageX = fakePage('visible')
      const pageW = fakePage('hidden')
      const x = tracked(electTab(name, pageX, locks, Channel))
      await settle()
      const w = tracked(electTab(name, pageW, locks, Channel))
      await settle()
      pageW.show()
      await settle()
      pageX.hide()
      pageX.show()
      await settle()
      // X holds, W is visible and waits.
      assert.deepEqual([x.elected(), w.elected()], [true, false], label)
      pageX.hide()
      await tick()
      pageX.show()
      pageX.hide()
      await settle()
      assert.deepEqual([x.elected(), w.elected()], [false, true], label)
      x.stop()
      w.stop()
      await settle()
    }
  })

  test('a lone holder that goes hidden keeps the lock: no moment without one', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true })
    await settle()
    t.page.hide()
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 1, pending: 0 })
    await settle()
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 1, pending: 0 })
    await t.arrive('lone')
    assert.lengthOf(b.shown, 1)
  })

  /** Window B is visible and elected; window A, waiting, is restored and takes over. */
  async function twoWindows() {
    const b = browser()
    const on = { desktopNotifications: true, sound: '/ping.mp3', soundInterval: 0 }
    const winB = b.tab(on, { name: 'B' })
    await settle()
    const winA = b.tab(on, { visibility: 'hidden', name: 'A' })
    await settle()
    winA.page.show()
    await settle()
    return { b, winA, winB }
  }

  test('A elected, B visible in another window, A goes hidden: B takes it, sounds, no system notification', async ({
    assert,
  }) => {
    const { b, winA, winB } = await twoWindows()
    winA.page.hide()
    await settle()
    for (const t of [winA, winB]) await t.arrive('v1')
    assert.deepEqual(b.shown, [])
    assert.deepEqual(b.played, ['/ping.mp3 from 0'])
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 1, pending: 1 })
  })

  test('every tab hidden: exactly one holder, one notification', async ({ assert }) => {
    const { b, winA, winB } = await twoWindows()
    winA.page.hide()
    await settle()
    winB.page.hide()
    await settle()
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 1, pending: 1 })
    for (const t of [winA, winB]) await t.arrive('v2')
    assert.lengthOf(b.shown, 1)
  })

  test('the holder closes: the other takes over', async ({ assert }) => {
    const { b, winA, winB } = await twoWindows()
    winA.page.hide()
    await settle()
    winB.close()
    await settle()
    await winA.arrive('v3')
    assert.lengthOf(b.shown, 1)
  })

  test('a visible tab with its alerts off ignores the broadcast', async ({ assert }) => {
    const b = browser()
    const holder = b.tab({ desktopNotifications: true }, { name: 'H' })
    await settle()
    const off = b.tab({ desktopNotifications: true }, { visibility: 'hidden' })
    await settle()
    off.alerts.configure({ desktopNotifications: false })
    off.page.show()
    holder.page.hide()
    await settle()
    assert.deepEqual(b.locks.count(ALERTS_LOCK), { held: 1, pending: 0 })
    await holder.arrive('ig')
    assert.lengthOf(b.shown, 1)
  })

  test('a visible waiting tab ignores the cross-tab relay’s messages', async ({ assert }) => {
    for (const { label, locks, Channel } of runtimes()) {
      const name = `r2-relay-${Math.random()}`
      const holder = tracked(electTab(name, fakePage('visible'), locks, Channel))
      await settle()
      const waitingPage = fakePage('hidden')
      const waiting = tracked(electTab(name, waitingPage, locks, Channel))
      await settle()
      // Visible without an event (another window), waiting.
      ;(waitingPage as { visibilityState: DocumentVisibilityState }).visibilityState = 'visible'
      const relay = new Channel(name)
      relay.postMessage({
        tab: 'other',
        scope: 'x',
        msg: { event: 'changed', change: { action: 'read', ids: [] }, counts: counts(0, 0) },
      })
      await settle()
      assert.deepEqual([holder.elected(), waiting.elected()], [true, false], label)
      relay.close()
      holder.stop()
      waiting.stop()
      await settle()
    }
  })

  test('a hidden tab that hears the broadcast does nothing: the hidden holder keeps it', async ({
    assert,
  }) => {
    for (const { label, locks, Channel } of runtimes()) {
      const name = `r2-hidden-${Math.random()}`
      const holderPage = fakePage('visible')
      const holder = tracked(electTab(name, holderPage, locks, Channel))
      await settle()
      const other = tracked(electTab(name, fakePage('hidden'), locks, Channel))
      await settle()
      holderPage.hide()
      await settle()
      assert.deepEqual([holder.elected(), other.elected()], [true, false], label)
      holder.stop()
      other.stop()
      await settle()
    }
  })

  test('the cross-tab relay (an older tab’s reader) ignores the alerts’ message', async ({
    assert,
  }) => {
    FakeBroadcastChannel.reset()
    const reader = inboxWith()
    reader.api.hydrate(prop({ counts: counts(2, 2) }))
    let received = 0
    const receive = reader.api.receive
    reader.api.receive = (...args) => (received++, receive(...args))
    const off = connectCrossTab(reader.api, {
      BroadcastChannel: FakeBroadcastChannel as unknown as typeof BroadcastChannel,
    })
    const sender = new FakeBroadcastChannel('adonis-inertia-notifications')
    sender.postMessage(ALERTS_HIDDEN_MESSAGE)
    await settle()
    assert.equal(received, 0)
    assert.deepEqual(reader.api.store.getSnapshot().counts.unread, 2)
    off()
    sender.close()
  })
})

test.group('browser alerts | closing notifications on item changes', () => {
  test('completing an action item closes its system notification', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true })
    await settle()
    t.page.hide()
    await t.arrive('cp1')
    await t.arrive('cp2')
    await t.api.receive(
      { event: 'changed', change: { action: 'complete', ids: ['cp1'] }, counts: counts(1, 1, 90) },
      'realtime'
    )
    assert.deepEqual(
      b.shown.map(({ closed }) => closed),
      [true, false]
    )
  })

  test('an item back under a new id closes the old id’s notification', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true })
    await settle()
    t.page.hide()
    await t.arrive('old')
    t.table[`get ${BASE}/new`] = ok({ item: item('new', { url: '/invoices/new' }) })
    await t.api.receive(
      { event: 'arrived', id: 'new', replaces: 'old', counts: counts(1, 1, 90) },
      'realtime'
    )
    await tick()
    assert.deepEqual(
      b.shown.map(({ options, closed }) => [options.tag, closed]),
      [
        ['old', true],
        ['new', false],
      ]
    )
  })

  test('an attach with every alert off neither marks the window nor replaces a live one', async ({
    assert,
  }) => {
    const b = browser()
    const win = { focus() {} }
    const alone = b.tab({}, { env: { window: win } })
    alone.alerts.configure({ sound: false, titleCount: false })
    assert.deepEqual(Object.getOwnPropertySymbols(win), [])

    const live = b.tab({ titleCount: true }, { env: { window: win } })
    b.tab({}, { env: { window: win } })
    b.tab({ sound: false }, { env: { window: win } })
    live.api.hydrate(prop({ counts: counts(4, 4, 1) }))
    assert.equal(live.page.title, '(4) Dashboard')
  })

  test('after a user switch, a dismissed notification’s click opens nothing', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true }, { name: 'main' })
    await settle()
    t.page.hide()
    await t.arrive('gen')
    b.shown[0].dismiss()
    t.api.hydrate(prop({ counts: counts(0, 0, 50), identity: 'user:2' }))
    b.shown[0].click()
    await tick()
    assert.deepEqual(b.focused, [])
    assert.deepEqual(t.bindings.visits, [])
  })
})

test.group('browser alerts | user switch and alerts turned off', () => {
  test('alerts turned off, then a user switch: a dismissed notification’s click opens nothing', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true, sound: true }, { name: 'main' })
    await settle()
    t.page.hide()
    await t.arrive('off1')
    b.shown[0].dismiss()
    // The app turns every alert off (a settings toggle): nothing listens any more.
    t.alerts.configure({ desktopNotifications: false, sound: false })
    t.api.hydrate(prop({ counts: counts(0, 0, 50), identity: 'user:2' }))
    b.shown[0].click()
    await tick()
    assert.deepEqual(b.focused, [])
    assert.deepEqual(t.bindings.visits, [])
  })

  test('turning the alerts off closes what is on screen and invalidates its click', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true, sound: true }, { name: 'main' })
    await settle()
    t.page.hide()
    await t.arrive('off2')
    t.alerts.configure({ desktopNotifications: false, sound: false })
    assert.isTrue(b.shown[0].closed)
    b.shown[0].click()
    await tick()
    assert.deepEqual(t.bindings.visits, [])
  })
})

test.group('browser alerts | through the push worker', () => {
  /** The push worker's registration: what it shows, and the tags the alerts looked up. */
  function workerRegistration() {
    const shown: Array<{
      title: string
      options: NotificationOptions
      closed: boolean
      close(): void
      readonly tag: string
      readonly data: unknown
    }> = []
    const lookups: Array<string | undefined> = []
    const registration = {
      scope: 'https://app.test/_notifications/push/',
      active: { scriptURL: 'https://app.test/_notifications/push/worker.js?v=1' },
      shown,
      lookups,
      async showNotification(title: string, options: NotificationOptions = {}) {
        const entry = {
          title,
          options,
          closed: false,
          close() {
            entry.closed = true
          },
          get tag() {
            return options.tag ?? ''
          },
          get data() {
            return options.data
          },
        }
        // A notification of the same tag replaces the one on screen.
        for (const other of shown) if (other.tag === entry.tag) other.closed = true
        shown.push(entry)
      },
      async getNotifications(filter: { tag?: string } = {}) {
        lookups.push(filter.tag)
        return shown.filter((n) => !n.closed && (filter.tag === undefined || n.tag === filter.tag))
      },
    }
    return registration
  }

  const env = (registration: ReturnType<typeof workerRegistration> | undefined) => ({
    registration: async () => registration as never,
    window: { focus() {}, location: { href: 'https://app.test/dashboard' } },
  })

  test('the tag is the thread’s (pushTagOf), so the push of the thread replaces it', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true })
    await settle()
    t.page.hide()
    await t.arrive('th1', { tag: 'k:thread' })
    assert.equal(b.shown[0].options.tag, 'k:thread')
  })

  test('shown through the registration when the push worker is active, with its link', async ({
    assert,
  }) => {
    const b = browser()
    const registration = workerRegistration()
    const t = b.tab({ desktopNotifications: true }, { env: env(registration) })
    await settle()
    t.page.hide()
    await t.arrive('w1', { tag: 'k:w', actor: { name: 'Sophie', avatar: '/a.png' } })
    await settle()
    assert.deepEqual(b.shown, [])
    assert.deepEqual(
      registration.shown.map(({ title, options }) => [title, options]),
      [
        [
          'Invoice 42 paid',
          {
            body: 'Paid by Ana',
            icon: '/a.png',
            tag: 'k:w',
            data: { id: 'w1', navigate: `https://app.test${BASE}/w1/open` },
          },
        ],
      ]
    )
  })

  test('without an active worker, or without permission, as before', async ({ assert }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true }, { env: env(undefined) })
    await settle()
    t.page.hide()
    await t.arrive('w2')
    await settle()
    assert.lengthOf(b.shown, 1)

    const registration = workerRegistration()
    b.permission = 'default'
    const u = b.tab({ desktopNotifications: true }, { env: env(registration) })
    await settle()
    u.page.hide()
    await u.arrive('w3')
    await settle()
    assert.deepEqual(registration.shown, [])
  })

  test('closes the one shown through the registration when its item is read, by its id', async ({
    assert,
  }) => {
    const b = browser()
    const registration = workerRegistration()
    const t = b.tab({ desktopNotifications: true }, { env: env(registration) })
    await settle()
    t.page.hide()
    await t.arrive('r1', { tag: 'k:r1' })
    await t.arrive('r2', { tag: 'k:r2' })
    await settle()
    await t.api.receive(
      { event: 'changed', change: { action: 'read', ids: ['r1'] }, counts: counts(1, 1, 90) },
      'realtime'
    )
    await settle()
    assert.deepEqual(
      registration.shown.map(({ closed }) => closed),
      [true, false]
    )
    assert.include(registration.lookups, 'k:r1')
  })

  test('a user switch closes those shown through the registration', async ({ assert }) => {
    const b = browser()
    const registration = workerRegistration()
    const t = b.tab({ desktopNotifications: true }, { env: env(registration) })
    await settle()
    t.page.hide()
    await t.arrive('s1')
    await settle()
    t.api.hydrate(prop({ counts: counts(0, 0, 50), identity: 'user:2' }))
    await settle()
    assert.isTrue(registration.shown[0].closed)
  })

  test('an arrival whose registration answers after a user switch shows nothing', async ({
    assert,
  }) => {
    const b = browser()
    const registration = workerRegistration()
    let resolve!: (value: never) => void
    const t = b.tab(
      { desktopNotifications: true },
      {
        env: {
          registration: () => new Promise<never>((done) => (resolve = done)),
          window: { focus() {}, location: { href: 'https://app.test/dashboard' } },
        },
      }
    )
    await settle()
    t.page.hide()
    await t.arrive('late')
    t.api.hydrate(prop({ counts: counts(0, 0, 50), identity: 'user:2' }))
    resolve(registration as never)
    await settle()
    assert.deepEqual(registration.shown, [])
    assert.deepEqual(b.shown, [])
  })
})

test.group('browser alerts | notifications shown across a user switch', () => {
  /** A worker registration whose `showNotification` waits for the test. */
  function slowRegistration() {
    const shown: Array<{ tag: string; data: unknown; closed: boolean; close(): void }> = []
    let release: () => void = () => {}
    const registration = {
      shown,
      release: () => release(),
      async showNotification(_title: string, options: NotificationOptions = {}) {
        const entry = {
          tag: options.tag ?? '',
          data: options.data,
          closed: false,
          close() {
            entry.closed = true
          },
        }
        shown.push(entry)
        await new Promise<void>((resolve) => (release = resolve))
      },
      async getNotifications(filter: { tag?: string } = {}) {
        return shown.filter((n) => !n.closed && (filter.tag === undefined || n.tag === filter.tag))
      },
    }
    return registration
  }

  // a user switch while the registration shows it.
  test('a notification still being shown when the user switches is closed once it shows', async ({
    assert,
  }) => {
    const b = browser()
    const registration = slowRegistration()
    const t = b.tab(
      { desktopNotifications: true },
      {
        env: {
          registration: async () => registration as never,
          window: { focus() {}, location: { href: 'https://app.test/dashboard' } },
        },
      }
    )
    await settle()
    t.page.hide()
    await t.arrive('m3')
    await settle()
    assert.lengthOf(registration.shown, 1)
    t.api.hydrate(prop({ counts: counts(0, 0, 50), identity: 'user:2' }))
    registration.release()
    await settle()
    assert.isTrue(registration.shown[0].closed)
  })

  test('…and when the notifications went off meanwhile', async ({ assert }) => {
    const b = browser()
    const registration = slowRegistration()
    const t = b.tab(
      { desktopNotifications: true, sound: true },
      {
        env: {
          registration: async () => registration as never,
          window: { focus() {}, location: { href: 'https://app.test/dashboard' } },
        },
      }
    )
    await settle()
    t.page.hide()
    await t.arrive('m3b')
    await settle()
    t.alerts.configure({ desktopNotifications: false })
    registration.release()
    await settle()
    assert.isTrue(registration.shown[0].closed)
  })

  // by the item, never by the thread's tag.
  test('two notifications of one thread: reading the older one leaves the newer one', async ({
    assert,
  }) => {
    const b = browser()
    const t = b.tab({ desktopNotifications: true })
    await settle()
    t.page.hide()
    await t.arrive('old', { tag: 'g:thread' })
    await t.arrive('new', { tag: 'g:thread' })
    await t.api.receive(
      { event: 'changed', change: { action: 'read', ids: ['old'] }, counts: counts(1, 1, 90) },
      'realtime'
    )
    await settle()
    // The older one was replaced on screen by the newer one (same tag): closing
    // it would close the newer one in a browser that keys them by tag.
    assert.equal(b.shown[0].closeCalls, 0)
    assert.isFalse(b.shown[1].closed)
  })
})

test.group('browser alerts | announcements', () => {
  const ANN = '0192f1c0-7a3b-7c1e-9d4f-000000000005'
  const ANN2 = '0192f1c0-7a3b-7c1e-9d4f-000000000006'

  /** A hidden tab whose inbox follows the announcement channel, without a spread. */
  async function announcing(b: ReturnType<typeof browser>) {
    const t = b.tab({ desktopNotifications: true })
    t.api.hydrate(
      prop({
        counts: counts(0, 0),
        announcements: { channels: ['notifications/announcements'], spread: 0 },
      })
    )
    await settle()
    t.page.hide()
    let stamp = 10
    const publish = async (id: string, over: Partial<InboxItem> = {}, nextExpiry?: string) => {
      t.table[`get ${BASE}/${id}`] = ok({
        item: item(id, { type: 'announcement', announcement: true, ...over }),
        // The server's counts name the next end of what the person sees.
        counts: {
          ...counts(1, 1, Date.now() + ++stamp),
          ...(nextExpiry ? { nextExpiry } : {}),
        },
      })
      await t.api.receiveAnnouncement({ event: 'announcement', id, action: 'published' })
      await tick()
    }
    t.table[`get ${BASE}/counts`] = ok({ counts: counts(0, 0, 99) })
    return { t, publish }
  }

  // Fails if the alert of an announcement withdrawn (a mistaken publish,
  // say) stays on screen and leads to an item that is gone.
  test('a withdrawal closes its system notification, and only its own', async ({ assert }) => {
    const b = browser()
    const { t, publish } = await announcing(b)
    await publish(ANN)
    await publish(ANN2)
    assert.lengthOf(b.shown, 2)
    await t.api.receiveAnnouncement({ event: 'announcement', id: ANN, action: 'withdrawn' })
    await tick()
    const closed = b.shown.map((shown) => shown.closed)
    t.api.destroy()
    t.close()
    assert.deepEqual(closed, [true, false])
  })

  // Fails if the alert of an announcement that ended stays on screen.
  test('its end closes its system notification', async ({ assert }) => {
    const b = browser()
    const { t, publish } = await announcing(b)
    const soon = new Date(Date.now() + 60).toISOString()
    await publish(ANN, { expiresAt: soon }, soon)
    await publish(ANN2, { expiresAt: new Date(Date.now() + 60_000).toISOString() }, soon)
    assert.lengthOf(b.shown, 2)
    await tick(120)
    const closed = b.shown.map((shown) => shown.closed)
    t.api.destroy()
    t.close()
    assert.deepEqual(closed, [true, false])
  })
})
