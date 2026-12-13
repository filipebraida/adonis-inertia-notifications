import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../src/client/core/init.ts'
import { allParts } from '../../src/client/parts/all.ts'
import { inbox as inboxPart } from '../../src/client/parts/inbox.ts'
import { preferences as preferencesPart } from '../../src/client/parts/preferences.ts'
import { runItemAction } from '../../src/client/core/actions.ts'
import {
  actionErrorAnnounced,
  claimActionErrors,
} from '../../src/client/core/action_error_toasts.ts'
import { setTranslations } from '../../src/client/ui/translations.ts'
import { DEFAULT_TRANSLATIONS } from '../../src/client/ui/translations/all.ts'
import { openPanel } from '../../src/client/core/arrival_toasts.ts'
import { TOASTS_HEADER, TRANSMIT_UID_HEADER, type InboxItem } from '../../src/wire.ts'
import { fakeAdapter } from './fake_adapter.ts'
import { FakeBroadcastChannel } from './fake_broadcast_channel.ts'
import { fakeBindings, type AllOptions, type FullClient } from './helpers.ts'
import { BASE, ID1, counts, item, ok, prop, tick } from './inbox_setup.ts'

const CHANNEL = 'notifications/users/1'

/** Fake bindings answering the counts and item routes of the inbox. */
function routedBindings(base = BASE) {
  const bindings = fakeBindings()
  bindings.respond((req) => {
    if (req.url === `${base}/counts`) return ok({ counts: counts(7, 7) })
    if (req.url === `${base}/${ID1}`) return ok({ item: item(ID1) })
    if (req.url === `${base}/${ID1}/read`) {
      return ok({ change: { action: 'read', ids: [ID1] }, counts: counts(0, 0) })
    }
    return { status: 404, headers: {}, data: {} }
  })
  return bindings
}

const toastFixture = { id: 't1', type: 'success', title: 'Saved', duration: null }

/** Most tests keep the real BroadcastChannel out: happy-dom's one clashes with Node's. */
function init(bindings = routedBindings(), opts: AllOptions = {}) {
  const { flashKey, ...options } = opts
  // Listed again: these tests read the lists and the preferences from the client.
  const parts = [...allParts({ crossTab: false, ...options }), inboxPart(), preferencesPart()]
  return initNotifications(bindings, { flashKey, parts }) as FullClient
}

function captureWarnings() {
  const warnings: unknown[][] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => warnings.push(args)
  return { warnings, restore: () => (console.warn = original) }
}

test.group('initNotifications | sources', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('the shared prop of each page hydrates the inbox', ({ assert }) => {
    const bindings = routedBindings()
    const client = init(bindings)
    const state = () => client.inbox.store.getSnapshot()
    assert.isFalse(state().ready)

    bindings.emitPage({ inbox: prop({ counts: counts(3, 2), revision: 'r1' }) })
    assert.isTrue(state().ready)
    assert.deepEqual(state().counts, counts(3, 2))
    assert.equal(state().url, BASE)

    // A page without the prop says nothing about the inbox.
    bindings.emitPage({ other: 1 })
    assert.isTrue(state().ready)

    // `null` is a logged-out page: the inbox is cleared.
    bindings.emitPage({ inbox: null })
    assert.isFalse(state().ready)
  })

  test('sharedProp and flashKey can be renamed', ({ assert }) => {
    const bindings = routedBindings()
    const client = init(bindings, { sharedProp: 'bell', flashKey: 'notes' })
    bindings.emitPage({ inbox: prop({ counts: counts(9, 9) }) })
    assert.isFalse(client.inbox.store.getSnapshot().ready)
    bindings.emitPage({ bell: prop({ counts: counts(1, 1) }) })
    assert.deepEqual(client.inbox.store.getSnapshot().counts, counts(1, 1))

    bindings.emitFlash({ notifications: { toasts: [toastFixture] } })
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 0)
    bindings.emitFlash({ notes: { toasts: [toastFixture] } })
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 1)
  })

  test('flash toasts and header toasts land in the toast store once', ({ assert }) => {
    const bindings = routedBindings()
    const client = init(bindings)
    bindings.emitFlash({ notifications: { toasts: [toastFixture] } })
    assert.deepEqual(
      client.toast.store.getSnapshot().toasts.map((t) => t.title),
      ['Saved']
    )

    const header = Buffer.from(JSON.stringify([{ ...toastFixture, id: 't2' }])).toString('base64')
    bindings.emitHttpResponse({
      status: 200,
      headers: { [TOASTS_HEADER.toLowerCase()]: header },
      data: null,
    })
    assert.deepEqual(
      client.toast.store.getSnapshot().toasts.map((t) => t.id),
      ['t1', 't2']
    )
  })

  test('toasts.limit caps the visible toasts; the rest wait in the queue', ({ assert }) => {
    const client = init(routedBindings(), { toasts: { limit: 2 } })
    client.toast.info('a')
    client.toast.info('b')
    client.toast.info('c')
    assert.deepEqual(
      client.toast.store.getSnapshot().toasts.map((t) => t.title),
      ['a', 'b']
    )
    assert.equal(client.toast.store.getSnapshot().queued, 1)
  })

  test('toasts settings reach the store', ({ assert }) => {
    const client = init(routedBindings(), {
      toasts: { limit: 1, overflow: 'drop-oldest', defaultDuration: 1234 },
    })
    client.toast.info('a')
    client.toast.info('b')
    const open = client.toast.store.getSnapshot().toasts.filter((t) => t.state === 'visible')
    assert.deepEqual(
      open.map((t) => [t.title, t.duration]),
      [['b', 1234]]
    )
  })

  test('a later call with equal toasts settings does not warn', ({ assert }) => {
    const client = init(routedBindings(), { toasts: { limit: 3 } })
    const { warnings, restore } = captureWarnings()
    try {
      assert.strictEqual(init(routedBindings(), { toasts: { limit: 3 } }), client)
      assert.lengthOf(warnings, 0)
      init(routedBindings(), { toasts: { limit: 4 } })
      assert.lengthOf(warnings, 1)
    } finally {
      restore()
    }
  })

  test('toast actions run through the client bindings', ({ assert }) => {
    const bindings = routedBindings()
    const client = init(bindings)
    const id = client.toast.info('a', { action: { label: 'Undo', url: '/undo', method: 'post' } })
    client.toast.runAction(id, 0)
    assert.deepEqual(
      bindings.visits.map((v) => [v.url, v.method]),
      [['/undo', 'post']]
    )
  })

  test('inbox requests use the url from the shared prop', async ({ assert }) => {
    const bindings = routedBindings('/custom')
    const client = init(bindings)
    bindings.emitPage({ inbox: prop({ url: '/custom' }) })
    await client.inbox.refresh()
    assert.deepEqual(
      bindings.requests.map((r) => r.url),
      ['/custom/counts']
    )
    assert.deepEqual(client.inbox.store.getSnapshot().counts, counts(7, 7))
  })
})

test.group('initNotifications | page sources', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('the same prop object seen again changes nothing', async ({ assert }) => {
    // router.push() builds the next page from the current props and fires a
    // plain navigate: only the object's identity says it is not fresh.
    const bindings = routedBindings()
    const client = init(bindings)
    const state = () => client.inbox.store.getSnapshot()
    const shared = prop({ counts: counts(3, 3) })
    bindings.emitPage({ inbox: shared })
    await client.inbox.read(ID1)
    assert.deepEqual(state().counts, counts(0, 0))

    bindings.emitPage({ inbox: shared })
    assert.deepEqual(state().counts, counts(0, 0))
  })

  test('the source of a page reaches the store', async ({ assert }) => {
    const bindings = routedBindings()
    const client = init(bindings)
    const state = () => client.inbox.store.getSnapshot()
    bindings.emitPage({ inbox: prop({ counts: counts(3, 3) }) })

    bindings.emitPage({ inbox: prop({ counts: counts(9, 9) }) }, 'client')
    assert.deepEqual(state().counts, counts(3, 3))

    bindings.emitPage({ inbox: prop({ counts: counts(9, 9) }) }, 'history')
    await tick()
    // The counts route of these bindings answers 7/7.
    assert.deepEqual(state().counts, counts(7, 7))
  })
})

test.group('initNotifications | pages without the prop', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('a load waiting for the prop ends on a page that does not carry it', async ({ assert }) => {
    const bindings = routedBindings()
    const client = init(bindings)
    const loading = client.inbox.view().load()
    bindings.emitPage({ other: 1 })
    await loading
    assert.isFalse(client.inbox.view().store.getSnapshot().loading)
    assert.lengthOf(bindings.requests, 0)
  })
})

test.group('initNotifications | singleton', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('a second call returns the same client', ({ assert }) => {
    assert.isNull(getNotificationsClient())
    const client = initNotifications(fakeBindings(), { parts: allParts({ crossTab: false }) })
    assert.strictEqual(getNotificationsClient(), client)
    const { warnings, restore } = captureWarnings()
    try {
      const again = { parts: allParts({ crossTab: false }) }
      assert.strictEqual(initNotifications(fakeBindings(), again), client)
      assert.lengthOf(warnings, 0)
    } finally {
      restore()
    }
  })

  test('different options on a later call are ignored with one warning', ({ assert }) => {
    const client = init(routedBindings(), { toasts: { limit: 3 } })
    const { warnings, restore } = captureWarnings()
    try {
      assert.strictEqual(init(routedBindings(), { toasts: { limit: 1 } }), client)
      assert.strictEqual(init(routedBindings(), { poll: 1000 }), client)
      assert.lengthOf(warnings, 1)
    } finally {
      restore()
    }
  })

  test('a different fallbackPoll on a later call warns too', ({ assert }) => {
    const client = init(routedBindings(), { fallbackPoll: 30000 })
    const { warnings, restore } = captureWarnings()
    try {
      assert.strictEqual(init(routedBindings(), { fallbackPoll: 30000 }), client)
      assert.lengthOf(warnings, 0)
      assert.strictEqual(init(routedBindings(), { fallbackPoll: false }), client)
      assert.lengthOf(warnings, 1)
    } finally {
      restore()
    }
  })

  test('destroy() releases every listener and allows a new init', async ({ assert }) => {
    const bindings = routedBindings()
    const adapter = fakeAdapter()
    const client = init(bindings, { realtime: adapter, poll: 10 })
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    assert.isAbove(bindings.listenerCount(), 0)
    assert.equal(adapter.live.size, 1)
    client.toast.info('stays?', { duration: 10 })

    client.destroy()
    assert.equal(bindings.listenerCount(), 0)
    assert.equal(adapter.live.size, 0)
    assert.isNull(getNotificationsClient())
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 0)

    // The poll stopped too.
    const before = bindings.requests.length
    await tick(30)
    assert.equal(bindings.requests.length, before)

    // destroy() is idempotent and does not clear a newer client.
    const next = init(routedBindings())
    assert.notStrictEqual(next, client)
    client.destroy()
    assert.strictEqual(getNotificationsClient(), next)
  })
})

test.group('initNotifications | realtime and fallbacks', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('refreshes the counts once each subscription is live', async ({ assert }) => {
    const bindings = routedBindings()
    const adapter = fakeAdapter({ manualReady: true })
    const client = init(bindings, { realtime: adapter })
    bindings.emitPage({ inbox: prop({ channel: CHANNEL, revision: 'r1' }) })
    assert.deepEqual(adapter.log, [`+${CHANNEL}`])

    // A refresh before the subscription is live could miss a message
    // published in between: it waits for the transport to confirm.
    await tick()
    assert.lengthOf(bindings.requests, 0)
    adapter.ready(CHANNEL)
    await tick()
    assert.deepEqual(
      bindings.requests.map((r) => `${r.method} ${r.url}`),
      [`get ${BASE}/counts`]
    )
    assert.deepEqual(client.inbox.store.getSnapshot().counts, counts(7, 7))

    // Another user's channel was rendered before its subscription too.
    const OTHER = 'notifications/users/2'
    bindings.emitPage({ inbox: prop({ channel: OTHER, revision: 'r2' }) })
    adapter.ready(OTHER)
    await tick()
    assert.lengthOf(bindings.requests, 2)

    // A page visit on the same channel does not.
    bindings.emitPage({ inbox: prop({ channel: OTHER, revision: 'r3' }) })
    await tick()
    assert.lengthOf(bindings.requests, 2)
  })

  test('realtime messages reach the inbox', async ({ assert }) => {
    const bindings = routedBindings()
    const adapter = fakeAdapter()
    const client = init(bindings, { realtime: adapter })
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    await tick()
    adapter.emit(CHANNEL, { event: 'arrived', id: ID1, counts: counts(42, 42) })
    await tick()
    assert.deepEqual(client.inbox.store.getSnapshot().counts, counts(42, 42))
  })

  test('actions carry the realtime uid so the server can skip the echo', async ({ assert }) => {
    const bindings = routedBindings()
    const client = init(bindings, { realtime: fakeAdapter() })
    bindings.emitPage({ inbox: prop() })
    await client.inbox.read(ID1)
    const req = bindings.requests.find((r) => r.url === `${BASE}/${ID1}/read`)!
    assert.equal(req.headers[TRANSMIT_UID_HEADER], 'uid-1')
  })

  test('realtime: false turns realtime off and requests still go out', async ({ assert }) => {
    const bindings = routedBindings()
    const client = init(bindings, { realtime: false })
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    await client.inbox.read(ID1)
    const req = bindings.requests.find((r) => r.url === `${BASE}/${ID1}/read`)!
    assert.notProperty(req.headers, TRANSMIT_UID_HEADER)
    assert.equal(client.inbox.store.getSnapshot().counts.unread, 0)
    assert.isNull(client.inbox.store.getSnapshot().actionError)
  })

  test('poll refreshes the counts, alongside realtime too', async ({ assert }) => {
    const bindings = routedBindings()
    init(bindings, { realtime: fakeAdapter(), poll: 10 })
    bindings.emitPage({ inbox: prop() })
    await tick(35)
    const polls = bindings.requests.filter((r) => r.url === `${BASE}/counts`)
    assert.isAtLeast(polls.length, 2)
  })

  test('polling is off by default', async ({ assert }) => {
    const bindings = routedBindings()
    init(bindings)
    bindings.emitPage({ inbox: prop() })
    await tick(30)
    assert.lengthOf(bindings.requests, 0)
  })

  test('cross-tab sync is on by default and closed by destroy()', ({ assert }) => {
    const original = globalThis.BroadcastChannel
    globalThis.BroadcastChannel = FakeBroadcastChannel as unknown as typeof BroadcastChannel
    FakeBroadcastChannel.reset()
    try {
      const client = initNotifications(fakeBindings(), { parts: allParts() })
      const [channel] = [...FakeBroadcastChannel.instances]
      assert.equal(channel.name, 'adonis-inertia-notifications')
      client.destroy()
      assert.isTrue(channel.closed)

      initNotifications(fakeBindings(), { parts: allParts({ crossTab: false }) })
      assert.equal(FakeBroadcastChannel.instances.size, 0)
    } finally {
      globalThis.BroadcastChannel = original
      FakeBroadcastChannel.reset()
    }
  })
})

test.group('initNotifications | realtime down', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  const countsRequests = (bindings: ReturnType<typeof routedBindings>) =>
    bindings.requests.filter((r) => r.url === `${BASE}/counts`).length

  test('the counts are polled while realtime is down, and not once it is back', async ({
    assert,
  }) => {
    const bindings = routedBindings()
    const adapter = fakeAdapter()
    init(bindings, { realtime: adapter, fallbackPoll: 20 })
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    await tick(5)
    const base = countsRequests(bindings)
    await tick(60)
    assert.equal(countsRequests(bindings), base)

    adapter.status(false)
    await tick(70)
    const down = countsRequests(bindings)
    assert.isAtLeast(down - base, 2)

    adapter.status(true)
    await tick(5)
    const up = countsRequests(bindings)
    await tick(60)
    assert.equal(countsRequests(bindings), up)
  })

  test('fallbackPoll: false leaves a broken connection alone', async ({ assert }) => {
    const bindings = routedBindings()
    const adapter = fakeAdapter()
    init(bindings, { realtime: adapter, fallbackPoll: false })
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    await tick(5)
    const base = countsRequests(bindings)
    adapter.status(false)
    await tick(60)
    assert.equal(countsRequests(bindings), base)
  })

  for (const off of [0, null, false] as const) {
    test(`fallbackPoll: ${off} is off, like poll`, async ({ assert }) => {
      const bindings = routedBindings()
      const adapter = fakeAdapter()
      init(bindings, { realtime: adapter, fallbackPoll: off })
      bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
      await tick(5)
      const base = countsRequests(bindings)
      assert.doesNotThrow(() => adapter.status(false))
      await tick(40)
      assert.equal(countsRequests(bindings), base)
    })
  }

  test('a broken fallbackPoll fails at init, not during an outage', ({ assert }) => {
    assert.throws(() => init(routedBindings(), { realtime: fakeAdapter(), fallbackPoll: -5 }))
    assert.throws(() =>
      init(routedBindings(), { realtime: fakeAdapter(), fallbackPoll: Number.NaN })
    )
  })

  test('destroy stops the fallback polling', async ({ assert }) => {
    const bindings = routedBindings()
    const adapter = fakeAdapter()
    const client = init(bindings, { realtime: adapter, fallbackPoll: 20 })
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    adapter.status(false)
    await tick(30)
    client.destroy()
    const after = countsRequests(bindings)
    await tick(60)
    assert.equal(countsRequests(bindings), after)
  })
})

test.group('initNotifications | setup errors', () => {
  test('a failing setup step leaves nothing attached', ({ assert }) => {
    const bindings = routedBindings()
    assert.throws(() => init(bindings, { poll: -1 }), /polling interval must be positive/)
    assert.equal(bindings.listenerCount(), 0)
    assert.isNull(getNotificationsClient())
  })

  test('NaN or a negative poll interval throws', ({ assert }) => {
    assert.throws(() => init(routedBindings(), { poll: Number.NaN }), RangeError)
    assert.throws(() => init(routedBindings(), { poll: -10 }), RangeError)
    assert.isNull(getNotificationsClient())
  })

  // Fails if a request timeout that cannot work (none, negative, NaN) is taken silently.
  test('a request timeout that is not a positive number throws', ({ assert }) => {
    for (const requestTimeout of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => init(routedBindings(), { requestTimeout }), RangeError)
    }
    assert.isNull(getNotificationsClient())
  })

  // Fails if a timeout past setTimeout's limit (which would fire at once) is taken.
  test('a request timeout past 2^31 − 1 ms throws', ({ assert }) => {
    assert.throws(() => init(routedBindings(), { requestTimeout: 2 ** 31 }), RangeError)
    assert.isNull(getNotificationsClient())
    init(routedBindings(), { requestTimeout: 2 ** 31 - 1 }).destroy()
  })

  // Fails if `requestTimeout` does not reach the inbox's requests.
  test('requestTimeout bounds the inbox requests', async ({ assert }) => {
    const bindings = routedBindings()
    bindings.respond(() => new Promise(() => {}))
    const client = init(bindings, { requestTimeout: 20 })
    bindings.emitPage({ inbox: prop() })
    await client.inbox.read(ID1)
    assert.equal(client.inbox.store.getSnapshot().actionError?.name, 'InboxTimeoutError')
    client.destroy()
  })

  test('0, false, null or unset turn polling off', async ({ assert }) => {
    for (const poll of [0, false, null, undefined] as Array<number | false | null | undefined>) {
      const bindings = routedBindings()
      const client = init(bindings, { poll })
      bindings.emitPage({ inbox: prop() })
      await tick(30)
      assert.lengthOf(bindings.requests, 0)
      client.destroy()
    }
  })
})

// Adapted from inertiaui/notifications (js/toast.ts arrival toasts, js/pushArrivals.test.ts), MIT, © Protone Media B.V.
test.group('initNotifications | arrival toasts', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  /** A client whose arriving item is `over` applied to the fixture (unread, unseen). */
  async function arrive(opts: AllOptions = {}, over: Partial<InboxItem> = {}) {
    const bindings = fakeBindings()
    let current = item(ID1, over)
    bindings.respond((req) => {
      if (req.method === 'get' && req.url === `${BASE}/${ID1}`) return ok({ item: current })
      if (req.method === 'get' && req.url === BASE) {
        return ok({ items: [current], nextCursor: null, counts: counts(1, 1) })
      }
      const action = req.url.startsWith(`${BASE}/${ID1}/`) ? req.url.split('/').at(-1) : null
      if (req.method === 'post' && action) {
        return ok({ change: { action, ids: [ID1] }, counts: counts(0, 0) })
      }
      return { status: 404, headers: {}, data: {} }
    })
    const adapter = fakeAdapter()
    const client = init(bindings, { realtime: adapter, ...opts })
    const setItem = (next: Partial<InboxItem>) => {
      current = item(ID1, { ...over, ...next })
    }
    const change = async (action: string, at = 50) => {
      adapter.emit(CHANNEL, {
        event: 'changed',
        change: { action, ids: [ID1] },
        counts: counts(1, 1, at),
      })
      await tick()
      await tick()
    }
    const posts = () =>
      bindings.requests.filter((r) => r.method === 'post').map((r) => r.url.slice(BASE.length))
    bindings.emitPage({ inbox: prop({ channel: CHANNEL }) })
    await tick()
    let at = 1
    const send = async (next: Partial<InboxItem> = {}) => {
      current = item(ID1, { ...over, ...next })
      adapter.emit(CHANNEL, { event: 'arrived', id: ID1, counts: counts(1, 1, at++) })
      await tick()
      await tick()
    }
    const toasts = () =>
      client.toast.store.getSnapshot().toasts.filter((t) => t.state !== 'closing')
    return { bindings, client, send, toasts, setItem, change, posts }
  }

  const approve = {
    label: 'Approve',
    url: '/approve',
    method: 'post' as const,
    data: null,
    external: false,
    newTab: false,
    event: null,
    payload: null,
    preserveScroll: null,
    preserveState: null,
    only: null,
    keepOpen: false,
    altText: null,
    result: 'Approved',
  }
  const ctrlClick = () => ({
    button: 0,
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault() {},
  })

  test("'requested' (the default): an item that asked for a toast shows one, with the item's id", async ({
    assert,
  }) => {
    const { send, toasts } = await arrive({}, { toast: 'success' })
    await send()
    assert.lengthOf(toasts(), 1)
    const [shown] = toasts()
    assert.equal(shown.id, ID1)
    assert.isTrue(shown.explicitId)
    assert.equal(shown.type, 'success')
    assert.equal(shown.title, 'Invoice 42 paid')
    assert.equal(shown.description, 'Paid by Ana')
    assert.equal(shown.icon, 'receipt')
    // The item's own actions, as the server sent them.
    assert.deepEqual(
      shown.actions.map((a) => [a.label, a.url]),
      [
        ['View invoice 42', '/invoices/42'],
        ['Archive', '/invoices/42/archive'],
      ]
    )
  })

  test("'requested': an item without a toast type shows none", async ({ assert }) => {
    const { send, toasts } = await arrive({}, { toast: null })
    await send()
    assert.lengthOf(toasts(), 0)
  })

  test("'all' shows every unread arrival, as a default toast when none was asked for", async ({
    assert,
  }) => {
    const { send, toasts } = await arrive({ arrivalToasts: 'all' }, { toast: null })
    await send()
    assert.equal(toasts()[0]?.type, 'default')
  })

  // Fails if an announcement shows an arrival toast in
  // any mode, or is not told to `onArrival` (the browser alerts).
  test('an announcement never shows an arrival toast, even with all', async ({ assert }) => {
    for (const toast of [null, 'success'] as const) {
      const { bindings, client, toasts } = await arrive(
        { arrivalToasts: 'all' },
        { toast, announcement: true, expiresAt: null }
      )
      const arrived: string[] = []
      client.inbox.onArrival((i) => arrived.push(i.id))
      bindings.emitPage({
        inbox: prop({
          channel: CHANNEL,
          revision: 'r2',
          announcements: { channels: ['notifications/announcements'], spread: 0 },
        }),
      })
      await tick()
      await client.inbox.receiveAnnouncement({
        event: 'announcement',
        id: ID1,
        action: 'published',
      })
      await tick()
      assert.deepEqual(arrived, [ID1])
      assert.lengthOf(toasts(), 0)
      client.destroy()
    }
  })

  test("'none' shows no toast, even when the item asked for one", async ({ assert }) => {
    const { send, toasts } = await arrive({ arrivalToasts: 'none' }, { toast: 'success' })
    await send()
    assert.lengthOf(toasts(), 0)
  })

  test('an arrival that is already read or archived shows no toast', async ({ assert }) => {
    const read = await arrive(
      { arrivalToasts: 'all' },
      { toast: 'success', readAt: '2026-12-01T10:00:00.000Z' }
    )
    await read.send()
    assert.lengthOf(read.toasts(), 0)
    read.client.destroy()

    const archived = await arrive({}, { toast: 'success', archivedAt: '2026-12-01T10:00:00.000Z' })
    await archived.send()
    assert.lengthOf(archived.toasts(), 0)
  })

  test('without actions, a "View" link to the item’s url marks it read when it runs', async ({
    assert,
  }) => {
    const { bindings, client, send, toasts } = await arrive({}, { toast: 'info', actions: [] })
    await send()
    const [shown] = toasts()
    assert.deepEqual(
      shown.actions.map((a) => [a.label, a.url, a.altText]),
      [['View', '/invoices/42', 'Also in your notifications.']]
    )
    client.toast.runAction(ID1, 0)
    await tick()
    assert.isTrue(
      bindings.requests.some((r) => r.method === 'post' && r.url === `${BASE}/${ID1}/read`)
    )
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/invoices/42']
    )
  })

  test('an item without actions or a safe url shows no link', async ({ assert }) => {
    const { send, toasts } = await arrive({}, { toast: 'info', actions: [], url: null })
    await send()
    assert.deepEqual(toasts()[0].actions, [])
  })

  test('a toast already open with the same id and content (flashed by the server) is kept as is', async ({
    assert,
  }) => {
    const { client, send, toasts } = await arrive({}, { toast: 'success', actions: [] })
    client.toast.success('Invoice 42 paid', { id: ID1, description: 'Paid by Ana', duration: null })
    const before = toasts()[0]
    await send()
    assert.lengthOf(toasts(), 1)
    assert.strictEqual(toasts()[0], before)
    assert.deepEqual(toasts()[0].actions, [])

    // A re-send with other content (`key()`) replaces it in place.
    await send({ title: 'Invoice 42 paid again' })
    assert.lengthOf(toasts(), 1)
    assert.equal(toasts()[0].title, 'Invoice 42 paid again')
  })

  test('while a panel is open no arrival toast shows, and opening one closes them', async ({
    assert,
  }) => {
    const { client, send, toasts } = await arrive({}, { toast: 'success' })
    await send()
    client.toast.info('Unrelated', { duration: null })
    assert.lengthOf(toasts(), 2)

    const release = openPanel(client.inbox)
    // The arrival toast closes; other toasts stay.
    assert.deepEqual(
      toasts().map((t) => t.title),
      ['Unrelated']
    )
    await send({ title: 'While open' })
    assert.deepEqual(
      toasts().map((t) => t.title),
      ['Unrelated']
    )

    // Two panels: toasts come back once both closed.
    const second = openPanel(client.inbox)
    release()
    release()
    await send({ title: 'Still one open' })
    assert.lengthOf(toasts(), 1)
    second()
    await send({ title: 'All closed' })
    assert.deepEqual(
      toasts().map((t) => t.title),
      ['Unrelated', 'All closed']
    )
  })

  test('configure() changes arrivalToasts at runtime', async ({ assert }) => {
    const { client, send, toasts } = await arrive({}, { toast: null })
    client.configure({ arrivalToasts: 'all' })
    await send()
    assert.lengthOf(toasts(), 1)
    client.configure({ arrivalToasts: 'none' })
    client.toast.dismiss()
    await send({ toast: 'error' })
    assert.lengthOf(toasts(), 0)
  })

  test('an action with a result run from the toast completes the item once it succeeded', async ({
    assert,
  }) => {
    const { bindings, client, send, posts } = await arrive(
      {},
      { toast: 'info', actions: [approve] }
    )
    await send()
    client.toast.runAction(ID1, 0)
    await tick()
    // Marked read at once; completed only once the visit succeeded.
    assert.deepEqual(posts(), [`/${ID1}/read`])
    const visit = bindings.visits.at(-1)!
    assert.equal(visit.url, '/approve')
    visit.onSuccess?.({ url: '/approve' } as never)
    visit.onFinish?.()
    await tick()
    assert.deepEqual(posts(), [`/${ID1}/read`, `/${ID1}/complete`])
    const complete = bindings.requests.find((r) => r.url === `${BASE}/${ID1}/complete`)!
    assert.deepEqual(complete.data, { action: 0 })
  })

  test('a failed visit saves no result', async ({ assert }) => {
    const { bindings, client, send, posts } = await arrive(
      {},
      { toast: 'info', actions: [approve] }
    )
    await send()
    client.toast.runAction(ID1, 0)
    bindings.visits.at(-1)!.onFinish?.()
    await tick()
    assert.deepEqual(posts(), [`/${ID1}/read`])
  })

  test('a modified click on a link action marks the item read, and completes it with a result', async ({
    assert,
  }) => {
    const link = { ...approve, label: 'Open', url: '/open', method: 'get' as const }
    const { bindings, client, send, posts } = await arrive(
      {},
      { toast: 'info', actions: [link, { ...link, result: null, label: 'Plain' }] }
    )
    await send()
    client.toast.runAction(ID1, 0, ctrlClick())
    await tick()
    assert.deepEqual(posts(), [`/${ID1}/read`, `/${ID1}/complete`])
    // The browser opened it: nothing visited here.
    assert.lengthOf(bindings.visits, 0)
  })

  test('a modified click on the "View" link marks the item read', async ({ assert }) => {
    const { client, send, posts } = await arrive({}, { toast: 'info', actions: [] })
    await send()
    client.toast.runAction(ID1, 0, ctrlClick())
    await tick()
    assert.deepEqual(posts(), [`/${ID1}/read`])
  })

  test('a toast not made from an arrival is left alone', async ({ assert }) => {
    const { bindings, client } = await arrive()
    const id = client.toast.info('Saved', { action: { label: 'Go', url: '/go' }, duration: null })
    client.toast.runAction(id, 0, ctrlClick())
    client.toast.runAction(id, 0)
    await tick()
    assert.deepEqual(
      bindings.requests.filter((r) => r.method === 'post'),
      []
    )
  })

  test('a deleted or retracted notification closes its toast; reading or archiving does not', async ({
    assert,
  }) => {
    const { send, toasts, change } = await arrive({}, { toast: 'success' })
    await send()
    await change('read', 10)
    await change('archive', 11)
    assert.lengthOf(toasts(), 1)
    await change('retract', 12)
    assert.lengthOf(toasts(), 0)

    await send()
    assert.lengthOf(toasts(), 1)
    await change('delete', 13)
    assert.lengthOf(toasts(), 0)
  })

  // Fails if a snoozed notification keeps its arrival toast until the server answers, or
  // a snooze made elsewhere leaves it open.
  test('snoozing the notification closes its toast at once, here or elsewhere', async ({
    assert,
  }) => {
    const { client, send, toasts, bindings } = await arrive({}, { toast: 'success' })
    await send()
    assert.lengthOf(toasts(), 1)
    const snoozing = client.inbox.snooze(ID1, new Date(Date.now() + 3_600_000))
    assert.lengthOf(toasts(), 0)
    await snoozing
    assert.include(
      bindings.requests.map((r) => r.url),
      `${BASE}/${ID1}/snooze`
    )

    await send()
    assert.lengthOf(toasts(), 1)
    await client.inbox.receive({
      event: 'changed',
      change: {
        action: 'snooze',
        ids: [ID1],
        until: new Date(Date.now() + 3_600_000).toISOString(),
      },
      counts: counts(0, 0, 90),
    })
    assert.lengthOf(toasts(), 0)
  })

  test('removing the notification here closes its toast', async ({ assert }) => {
    const { client, send, toasts } = await arrive({}, { toast: 'success' })
    await send()
    await client.inbox.remove(ID1)
    assert.lengthOf(toasts(), 0)
  })

  test('an edited notification refreshes its open toast', async ({ assert }) => {
    const { send, toasts, change, setItem } = await arrive({}, { toast: 'success' })
    await send()
    setItem({ title: 'Invoice 42 refunded', body: 'Refunded to Ana' })
    await change('update', 10)
    await tick()
    assert.lengthOf(toasts(), 1)
    assert.equal(toasts()[0].title, 'Invoice 42 refunded')
    assert.equal(toasts()[0].description, 'Refunded to Ana')
  })

  test('a toast not made from an arrival is not closed by its id', async ({ assert }) => {
    const { client, change, toasts } = await arrive({}, { toast: null })
    client.toast.info('Mine', { id: ID1, duration: null })
    await change('delete', 10)
    assert.lengthOf(toasts(), 1)
  })

  test('another user, or a logout, closes every arrival toast', async ({ assert }) => {
    const { bindings, client, send, toasts } = await arrive({}, { toast: 'success' })
    await send()
    client.toast.info('Unrelated', { duration: null })
    bindings.emitPage({ inbox: prop({ channel: 'notifications/users/2' }) })
    assert.deepEqual(
      toasts().map((t) => t.title),
      ['Unrelated']
    )

    client.destroy()
    const other = await arrive({}, { toast: 'success' })
    await other.send()
    other.bindings.emitPage({ inbox: null })
    assert.lengthOf(other.toasts(), 0)
  })

  test('an open toast with other content takes the new one even while a panel is open', async ({
    assert,
  }) => {
    const { client, send, toasts } = await arrive({}, { toast: 'success' })
    client.toast.info('Old text', { id: ID1, duration: null })
    const release = openPanel(client.inbox)
    await send()
    assert.lengthOf(toasts(), 1)
    assert.equal(toasts()[0].title, 'Invoice 42 paid')
    release()
  })

  test('a run from the toast locks the item: the row runs nothing until it settled', async ({
    assert,
  }) => {
    const { bindings, client, send, posts } = await arrive(
      {},
      { toast: 'info', actions: [approve] }
    )
    await send()
    const pending = () => client.inbox.store.getSnapshot().pendingActions
    client.toast.runAction(ID1, 0)
    assert.deepEqual(pending(), { [ID1]: 0 })
    // The row's run does nothing while the toast's runs.
    void runItemAction(client.inbox, item(ID1, { actions: [approve] }), 0, client.bindings)
    assert.lengthOf(bindings.visits, 1)
    const visit = bindings.visits[0]
    visit.onSuccess?.({ url: '/approve' } as never)
    visit.onFinish?.()
    await tick()
    await tick()
    assert.deepEqual(pending(), {})
    assert.deepEqual(
      posts().filter((p) => p.endsWith('/complete')),
      [`/${ID1}/complete`]
    )
  })

  test('a run from the row blocks the toast’s action; one visit, one completion', async ({
    assert,
  }) => {
    const { bindings, client, send, posts } = await arrive(
      {},
      { toast: 'info', actions: [approve] }
    )
    await send()
    const running = runItemAction(
      client.inbox,
      item(ID1, { actions: [approve] }),
      0,
      client.bindings
    )
    client.toast.runAction(ID1, 0)
    assert.lengthOf(bindings.visits, 1)
    // A modified click while locked is swallowed too.
    let prevented = false
    client.toast.runAction(ID1, 0, { ...ctrlClick(), preventDefault: () => (prevented = true) })
    assert.isTrue(prevented)
    const visit = bindings.visits[0]
    visit.onSuccess?.({ url: '/approve' } as never)
    visit.onFinish?.()
    await running
    await tick()
    assert.lengthOf(bindings.visits, 1)
    assert.deepEqual(
      posts().filter((p) => p.endsWith('/complete')),
      [`/${ID1}/complete`]
    )
  })

  test('a toast run that settles after another user signed in touches nothing of theirs', async ({
    assert,
  }) => {
    const { bindings, client, send, posts } = await arrive(
      {},
      { toast: 'info', actions: [approve] }
    )
    await send()
    client.toast.runAction(ID1, 0)
    bindings.emitPage({ inbox: prop({ channel: 'notifications/users/2' }) })
    const visit = bindings.visits[0]
    visit.onSuccess?.({ url: '/approve' } as never)
    visit.onFinish?.()
    await tick()
    assert.notInclude(posts(), `/${ID1}/complete`)
  })

  test('a toast kept open by its running action still follows its notification', async ({
    assert,
  }) => {
    const { client, send, toasts, change } = await arrive({}, { toast: 'info', actions: [approve] })
    await send()
    client.toast.runAction(ID1, 0)
    const release = openPanel(client.inbox)
    assert.lengthOf(toasts(), 1)
    await change('retract', 20)
    assert.lengthOf(toasts(), 0)
    release()
  })

  test('a server toast whose explicit id is a listed item acts and follows as an arrival toast', async ({
    assert,
  }) => {
    const { bindings, client, posts, toasts, change } = await arrive(
      {},
      { toast: null, actions: [approve] }
    )
    await client.inbox.view().load()
    const flashed = (id: string) => ({
      id,
      explicitId: true,
      type: 'success',
      title: 'Approve the invoice',
      description: null,
      actions: [approve],
      icon: null,
      image: null,
      progress: null,
      dismissible: true,
      position: null,
      toaster: null,
    })
    bindings.emitFlash({ notifications: { toasts: [flashed(ID1)] } })
    client.toast.runAction(ID1, 0)
    const visit = bindings.visits.at(-1)!
    visit.onSuccess?.({ url: '/approve' } as never)
    visit.onFinish?.()
    await tick()
    await tick()
    assert.deepEqual(posts(), [`/${ID1}/read`, `/${ID1}/complete`])

    bindings.emitFlash({ notifications: { toasts: [flashed(ID1)] } })
    assert.lengthOf(toasts(), 1)
    await change('delete', 30)
    assert.lengthOf(toasts(), 0)

    // An id the inbox does not list is a plain toast.
    const other = '0192f1c0-7a3b-7c1e-9d4f-00000000000f'
    bindings.emitFlash({ notifications: { toasts: [flashed(other)] } })
    client.toast.runAction(other, 0)
    bindings.visits.at(-1)!.onSuccess?.({ url: '/approve' } as never)
    bindings.visits.at(-1)!.onFinish?.()
    await tick()
    assert.notInclude(posts(), `/${other}/read`)
    assert.notInclude(posts(), `/${other}/complete`)
  })

  test('the toast shows the lock the row holds, live, and only on notification toasts', async ({
    assert,
  }) => {
    const { bindings, client, send } = await arrive({}, { toast: 'info', actions: [approve] })
    await send()
    const other = client.toast.info('Unrelated', {
      action: { label: 'Go', url: '/go' },
      duration: null,
    })
    const toastOf = (id: string) =>
      client.toast.store.getSnapshot().toasts.find((t) => t.id === id)!
    assert.isFalse(toastOf(ID1).locked)
    void runItemAction(client.inbox, item(ID1, { actions: [approve] }), 0, client.bindings)
    assert.isTrue(toastOf(ID1).locked)
    // No action of the toast runs: none is pending on it.
    assert.isNull(toastOf(ID1).pendingAction)
    assert.isFalse(toastOf(other).locked)
    const visit = bindings.visits[0]
    visit.onFinish?.()
    await tick()
    assert.isFalse(toastOf(ID1).locked)

    // The toast's own run: pending on the toast, not "locked".
    client.toast.runAction(ID1, 0)
    assert.equal(toastOf(ID1).pendingAction, 0)
    assert.isFalse(toastOf(ID1).locked)
  })

  test('an adopted server toast completes the item only with the item’s own action', async ({
    assert,
  }) => {
    const { bindings, client, posts } = await arrive({}, { toast: null, actions: [approve] })
    await client.inbox.view().load()
    const flash = (actions: unknown[]) =>
      bindings.emitFlash({
        notifications: {
          toasts: [
            {
              id: ID1,
              explicitId: true,
              type: 'success',
              title: 'Approve',
              description: null,
              actions,
              icon: null,
              image: null,
              progress: null,
              dismissible: true,
              position: null,
              toaster: null,
            },
          ],
        },
      })
    const finish = async () => {
      const visit = bindings.visits.at(-1)!
      visit.onSuccess?.({ url: visit.url } as never)
      visit.onFinish?.()
      await tick()
      await tick()
    }

    // Another action at that index: read, but no completion.
    flash([{ ...approve, label: 'Something else', url: '/other' }])
    client.toast.runAction(ID1, 0)
    await finish()
    assert.deepEqual(posts(), [`/${ID1}/read`])
    assert.deepEqual(client.inbox.store.getSnapshot().pendingActions, {})

    // The item's own action: completed.
    flash([approve])
    client.toast.runAction(ID1, 0)
    await finish()
    assert.include(posts(), `/${ID1}/complete`)
  })

  test('the lock is released when the toast is dismissed mid-run', async ({ assert }) => {
    const { bindings, client, send } = await arrive({}, { toast: 'info', actions: [approve] })
    await send()
    client.toast.runAction(ID1, 0)
    client.toast.dismiss(ID1)
    bindings.visits[0].onFinish?.()
    await tick()
    assert.deepEqual(client.inbox.store.getSnapshot().pendingActions, {})
  })

  test('the lock is released when the visit is cancelled', async ({ assert }) => {
    const { bindings, client, send, posts } = await arrive(
      {},
      { toast: 'info', actions: [approve] }
    )
    await send()
    client.toast.runAction(ID1, 0)
    // Inertia calls onFinish without onSuccess for a cancelled visit.
    bindings.visits[0].onFinish?.()
    await tick()
    assert.deepEqual(client.inbox.store.getSnapshot().pendingActions, {})
    assert.notInclude(posts(), `/${ID1}/complete`)
  })

  test('the lock is released when the action’s onClick throws', async ({ assert }) => {
    const { client, send } = await arrive({}, { toast: 'info', actions: [approve] })
    await send()
    const boom = new Error('boom')
    client.toast.update(ID1, {
      actions: [
        {
          ...approve,
          onClick: () => {
            throw boom
          },
        },
      ],
    })
    assert.throws(() => client.toast.runAction(ID1, 0), 'boom')
    await tick()
    assert.deepEqual(client.inbox.store.getSnapshot().pendingActions, {})
  })

  test('a dismissed arrival toast is forgotten: an app toast reusing its id is a plain toast', async ({
    assert,
  }) => {
    const { client, send, posts } = await arrive({}, { toast: 'info', actions: [approve] })
    await send()
    client.toast.dismiss(ID1)
    await tick()
    client.toast.info('Mine', { id: ID1, action: { label: 'Go', url: '/go' }, duration: null })
    client.toast.runAction(ID1, 0)
    await tick()
    assert.deepEqual(posts(), [])
    assert.isFalse(client.toast.store.getSnapshot().toasts.find((t) => t.id === ID1)!.locked)
  })

  test('openPanel after destroy does nothing', ({ assert }) => {
    const client = init(routedBindings())
    const inbox = client.inbox
    client.destroy()
    assert.doesNotThrow(() => openPanel(inbox)())
  })
})

// Adapted from inertiaui/notifications (js/toast.ts: `inboxStore.connect(inertia, { onFailure })`), MIT, © Protone Media B.V.
test.group('initNotifications | a failed inbox action with no list on screen', (group) => {
  group.each.teardown(() => {
    getNotificationsClient()?.destroy()
    setTranslations({ inbox_update_failed: DEFAULT_TRANSLATIONS.inbox_update_failed })
  })

  /** A client whose every action fails with a 500. */
  function failing() {
    const bindings = fakeBindings()
    bindings.respond((req) => {
      if (req.method === 'get') return ok({ counts: counts(1, 1) })
      return { status: 500, headers: {}, data: {} }
    })
    const client = init(bindings)
    bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
    const toasts = () =>
      client.toast.store
        .getSnapshot()
        .toasts.filter((t) => t.state !== 'closing')
        .map((t) => ({ type: t.type, title: t.title, count: t.count }))
    return { client, toasts, error: () => client.inbox.store.getSnapshot().actionError }
  }

  test('an error toast says so (an action run from an arrival toast, the panel closed)', async ({
    assert,
  }) => {
    const { client, toasts, error } = failing()
    await client.inbox.read(ID1)
    assert.isNotNull(error())
    assert.deepEqual(toasts(), [
      { type: 'error', title: 'The notification could not be updated.', count: 1 },
    ])
    assert.isTrue(actionErrorAnnounced(error()))
  })

  test('the text is the translation at the time of the failure', async ({ assert }) => {
    const { client, toasts } = failing()
    setTranslations({ inbox_update_failed: 'Não foi possível atualizar a notificação.' })
    await client.inbox.archive(ID1)
    assert.equal(toasts()[0].title, 'Não foi possível atualizar a notificação.')
  })

  test('failures in a row share one toast: it is replaced, not stacked nor counted', async ({
    assert,
  }) => {
    const { client, toasts } = failing()
    await client.inbox.read(ID1)
    await client.inbox.archive(ID1)
    await Promise.all([client.inbox.read(ID1), client.inbox.unread(ID1)])
    assert.deepEqual(toasts(), [
      { type: 'error', title: 'The notification could not be updated.', count: 1 },
    ])
  })

  test('while a list claims the failures (its banner shows them) no toast is raised', async ({
    assert,
  }) => {
    const { client, toasts, error } = failing()
    const release = claimActionErrors(client.inbox)
    const second = claimActionErrors(client.inbox)
    await client.inbox.read(ID1)
    assert.isNotNull(error())
    assert.deepEqual(toasts(), [])
    assert.isFalse(actionErrorAnnounced(error()))

    // Every claim must be released (two lists, one left): still no toast.
    release()
    release()
    await client.inbox.read(ID1)
    assert.deepEqual(toasts(), [])

    second()
    await client.inbox.read(ID1)
    assert.lengthOf(toasts(), 1)
    assert.isTrue(actionErrorAnnounced(error()))
  })

  test('a load failure and a cleared error raise nothing; a success neither', async ({
    assert,
  }) => {
    const bindings = routedBindings()
    const client = init(bindings)
    bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
    // `GET /` answers 404 here: a load error, which is the view's.
    await client.inbox.view().load()
    assert.isNotNull(client.inbox.view().store.getSnapshot().error)
    await client.inbox.read(ID1)
    client.inbox.clearError()
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 0)
  })

  test('no toast for the previous user’s failure once the inbox is someone else’s', async ({
    assert,
  }) => {
    const { client, toasts } = failing()
    await client.inbox.read(ID1)
    client.toast.dismiss()
    await tick()
    // The switch clears `actionError`; nothing is raised for that.
    client.inbox.hydrate(prop({ identity: 'someone-else', counts: counts(0, 0) }))
    assert.isNull(client.inbox.store.getSnapshot().actionError)
    assert.deepEqual(toasts(), [])
  })

  // Fails if an automatic action's failure (the "seen" reports, `markAllSeen()`) shows
  // the banner (`actionError`) or a toast.
  test('a failed "seen" report (the tracker sends it; nobody asked) raises nothing', async ({
    assert,
  }) => {
    const { client, toasts, error } = failing()
    await client.inbox.batch('seen', [ID1])
    await client.inbox.markAllSeen()
    // No banner either: nobody asked, and the next report tries again.
    assert.isNull(error())
    assert.deepEqual(toasts(), [])
    // A change the user did ask for, right after, does raise it.
    await client.inbox.batch('read', [ID1])
    assert.lengthOf(toasts(), 1)
  })

  // Fails if an automatic "seen" report clears the failure of an action the user asked for.
  test('a "seen" report leaves the user’s last failure on screen', async ({ assert }) => {
    const { client, error } = failing()
    await client.inbox.read(ID1)
    const mine = error()
    assert.isNotNull(mine)
    await client.inbox.batch('seen', [ID1])
    assert.strictEqual(error(), mine)
  })

  test('destroy() stops it', async ({ assert }) => {
    const { client } = failing()
    const inbox = client.inbox
    client.destroy()
    await inbox.read(ID1)
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 0)
    // A claim on an inbox nobody listens to is harmless.
    assert.doesNotThrow(() => claimActionErrors(inbox)())
  })
})

test.group('initNotifications | an expired session (401)', (group) => {
  group.each.teardown(() => {
    getNotificationsClient()?.destroy()
  })

  /** A signed-in page whose inbox routes now answer 401. */
  function expired() {
    const bindings = fakeBindings()
    let status = 200
    bindings.respond((req) => {
      if (status === 401) return { status: 401, headers: {}, data: {} }
      if (req.method === 'get') return ok({ counts: counts(1, 1) })
      return { status: 500, headers: {}, data: {} }
    })
    const client = init(bindings)
    bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
    const toasts = () => client.toast.store.getSnapshot().toasts
    return { bindings, client, toasts, expire: () => (status = 401) }
  }

  test('an action answered 401 signs the inbox out, with no toast', async ({ assert }) => {
    const { client, toasts, expire } = expired()
    expire()
    await client.inbox.read(ID1)
    const s = client.inbox.store.getSnapshot()
    assert.isTrue(s.signedOut)
    assert.isNull(s.channel)
    assert.isNull(s.actionError)
    assert.equal(s.counts.unread, 0)
    assert.deepEqual(toasts(), [])
  })

  test('a refresh answered 401 signs it out, and the next ones send nothing', async ({
    assert,
  }) => {
    const { bindings, client, expire } = expired()
    expire()
    await client.inbox.refresh({ list: false })
    assert.isTrue(client.inbox.store.getSnapshot().signedOut)
    const sent = bindings.requests.length
    await client.inbox.refresh({ list: false })
    assert.equal(bindings.requests.length, sent)
  })

  test('the next page with the prop signs it back in', async ({ assert }) => {
    const { bindings, client, expire } = expired()
    expire()
    await client.inbox.refresh({ list: false })
    bindings.emitPage({ inbox: prop({ counts: counts(3, 3) }) })
    const s = client.inbox.store.getSnapshot()
    assert.isFalse(s.signedOut)
    assert.equal(s.counts.unread, 3)
  })

  test('a 403 is not taken for a logout', async ({ assert }) => {
    const bindings = fakeBindings()
    bindings.respond(() => ({ status: 403, headers: {}, data: {} }))
    const client = init(bindings)
    bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
    await client.inbox.read(ID1)
    assert.isFalse(client.inbox.store.getSnapshot().signedOut)
    assert.isNotNull(client.inbox.store.getSnapshot().actionError)
  })
})

test.group('initNotifications | browser alerts', (group) => {
  group.each.teardown(() => {
    getNotificationsClient()?.destroy()
    for (const old of document.head.querySelectorAll('title')) old.remove()
  })

  // Review focus 6: an app that does not opt in is exactly as before.
  test('without alerts nothing watches the document, and the title is left alone', ({ assert }) => {
    document.title = 'Dashboard'
    const Original = globalThis.MutationObserver
    const add = document.addEventListener
    let observers = 0
    const listened: string[] = []
    globalThis.MutationObserver = class extends Original {
      constructor(fn: MutationCallback) {
        super(fn)
        observers++
      }
    }
    document.addEventListener = function (this: Document, ...args: Parameters<typeof add>) {
      listened.push(args[0])
      return add.apply(this, args)
    } as typeof add
    try {
      // What the client attaches by itself (the store's own wake-up on visibility).
      const run = (opts: AllOptions) => {
        listened.length = 0
        const bindings = routedBindings()
        const client = init(bindings, opts)
        bindings.emitPage({ inbox: prop({ counts: counts(3, 3) }) })
        client.destroy()
        return [...listened]
      }
      const baseline = run({})
      const off = { titleCount: false, appBadge: false, desktopNotifications: false, sound: false }
      assert.deepEqual(run({ alerts: {} }), baseline)
      assert.deepEqual(run({ alerts: off }), baseline)
      assert.equal(document.title, 'Dashboard')
      assert.equal(observers, 0)
    } finally {
      globalThis.MutationObserver = Original
      document.addEventListener = add
    }
  })

  test('alerts turn on at init, change through configure(), and leave with destroy()', ({
    assert,
  }) => {
    document.title = 'Dashboard'
    const bindings = routedBindings()
    const client = init(bindings, { alerts: { titleCount: true } })
    bindings.emitPage({ inbox: prop({ counts: counts(3, 3) }) })
    assert.equal(document.title, '(3) Dashboard')

    client.configure({ alerts: { titleCount: false } })
    assert.equal(document.title, 'Dashboard')
    client.configure({ alerts: { titleCount: true } })
    assert.equal(document.title, '(3) Dashboard')

    client.destroy()
    assert.equal(document.title, 'Dashboard')
  })

  test('configure() turns alerts on in a client created without them', ({ assert }) => {
    document.title = 'Dashboard'
    const bindings = routedBindings()
    const client = init(bindings)
    bindings.emitPage({ inbox: prop({ counts: counts(2, 2) }) })
    client.configure({ alerts: { titleCount: true } })
    assert.equal(document.title, '(2) Dashboard')
  })

  test('an invalid soundInterval throws at init and leaves nothing attached', ({ assert }) => {
    const bindings = routedBindings()
    assert.throws(() => init(bindings, { alerts: { soundInterval: -5 } }), RangeError)
    assert.equal(bindings.listenerCount(), 0)
    assert.isNull(getNotificationsClient())
  })

  test('different alerts on a later call warn like any other option', ({ assert }) => {
    const client = init(routedBindings(), { alerts: { sound: true } })
    const { warnings, restore } = captureWarnings()
    try {
      assert.strictEqual(init(routedBindings(), { alerts: { sound: true } }), client)
      assert.lengthOf(warnings, 0)
      assert.strictEqual(init(routedBindings(), { alerts: { sound: false } }), client)
      assert.lengthOf(warnings, 1)
    } finally {
      restore()
    }
  })
})
