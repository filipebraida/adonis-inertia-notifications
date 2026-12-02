import { test } from '@japa/runner'

import {
  getNotificationsClient,
  initNotifications,
  type InitOptions,
} from '../../src/client/core/init.ts'
import { TOASTS_HEADER, TRANSMIT_UID_HEADER } from '../../src/wire.ts'
import { fakeAdapter } from './fake_adapter.ts'
import { FakeBroadcastChannel } from './fake_broadcast_channel.ts'
import { fakeBindings } from './helpers.ts'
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
function init(bindings = routedBindings(), opts: InitOptions = {}) {
  return initNotifications(bindings, { crossTab: false, ...opts })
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

  test('maxToasts caps the visible toasts; the rest wait in the queue', ({ assert }) => {
    const client = init(routedBindings(), { maxToasts: 2 })
    client.toast.info('a')
    client.toast.info('b')
    client.toast.info('c')
    assert.deepEqual(
      client.toast.store.getSnapshot().toasts.map((t) => t.title),
      ['a', 'b']
    )
    assert.equal(client.toast.store.getSnapshot().queued, 1)
  })

  test('toasts settings reach the store; toasts.limit wins over maxToasts', ({ assert }) => {
    const client = init(routedBindings(), {
      maxToasts: 5,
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
    const opts: InitOptions = { crossTab: false }
    const client = initNotifications(fakeBindings(), opts)
    assert.strictEqual(getNotificationsClient(), client)
    const { warnings, restore } = captureWarnings()
    try {
      assert.strictEqual(initNotifications(fakeBindings(), { crossTab: false }), client)
      assert.lengthOf(warnings, 0)
    } finally {
      restore()
    }
  })

  test('different options on a later call are ignored with one warning', ({ assert }) => {
    const client = init(routedBindings(), { maxToasts: 3 })
    const { warnings, restore } = captureWarnings()
    try {
      assert.strictEqual(init(routedBindings(), { maxToasts: 1 }), client)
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
      const client = initNotifications(fakeBindings())
      const [channel] = [...FakeBroadcastChannel.instances]
      assert.equal(channel.name, 'adonis-inertia-notifications')
      client.destroy()
      assert.isTrue(channel.closed)

      initNotifications(fakeBindings(), { crossTab: false })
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
