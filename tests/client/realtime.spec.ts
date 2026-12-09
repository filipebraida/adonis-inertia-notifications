import { test } from '@japa/runner'
import type { Transmit } from '@adonisjs/transmit-client'

import {
  connectRealtime,
  isAnnouncementMessage,
  isRealtimeMessage,
  startPolling,
  transmitAdapter,
} from '../../src/client/core/realtime.ts'
import { connectAnnouncements } from '../../src/client/core/announcements.ts'
import type { InboxCounts } from '../../src/wire.ts'
import { BASE, ID1, ID2, counts, inboxWith, item, ok, prop, tick } from './inbox_setup.ts'
import { fakeAdapter } from './fake_adapter.ts'

/** One turn of the event loop, without the timer clock: on Windows a 0 ms timer can land after a 5 ms one. */
const macrotask = () => new Promise<void>((resolve) => setImmediate(resolve))

const listOf = (ids: string[], c = counts(2, 2)) =>
  ok({ items: ids.map((id) => item(id)), nextCursor: null, counts: c })

test.group('connectRealtime | subscriptions', () => {
  test('follows state.channel: subscribe, resubscribe on change, unsubscribe on null', ({
    assert,
  }) => {
    const { api } = inboxWith()
    const adapter = fakeAdapter()
    const dispose = connectRealtime(api, adapter)
    assert.deepEqual(adapter.log, [])

    api.hydrate(prop({ channel: 'notifications/users/1', revision: 'r1' }))
    assert.deepEqual(adapter.log, ['+notifications/users/1'])

    // A new revision on the same channel keeps the subscription.
    api.hydrate(prop({ channel: 'notifications/users/1', revision: 'r2' }))
    assert.deepEqual(adapter.log, ['+notifications/users/1'])

    api.hydrate(prop({ channel: 'notifications/users/2', revision: 'r3' }))
    assert.deepEqual(adapter.log, [
      '+notifications/users/1',
      '-notifications/users/1',
      '+notifications/users/2',
    ])

    api.hydrate(null)
    assert.deepEqual(adapter.log.slice(3), ['-notifications/users/2'])
    assert.equal(adapter.live.size, 0)
    dispose()
  })

  test('subscribes right away when the channel is already known', ({ assert }) => {
    const { api } = inboxWith()
    api.hydrate(prop({ channel: 'notifications/users/1' }))
    const adapter = fakeAdapter()
    const dispose = connectRealtime(api, adapter)
    assert.deepEqual(adapter.log, ['+notifications/users/1'])
    dispose()
  })

  test('dispose unsubscribes everything and is idempotent', ({ assert }) => {
    const { api } = inboxWith()
    api.hydrate(prop({ channel: 'notifications/users/1' }))
    const adapter = fakeAdapter()
    const dispose = connectRealtime(api, adapter)
    dispose()
    dispose()
    assert.deepEqual(adapter.log, ['+notifications/users/1', '-notifications/users/1'])

    // No longer follows the store.
    api.hydrate(prop({ channel: 'notifications/users/2', revision: 'r9' }))
    assert.lengthOf(adapter.log, 2)
  })

  test('a failing subscribe is logged and the next channel is still followed', ({ assert }) => {
    const { api } = inboxWith()
    const adapter = fakeAdapter()
    const subscribe = adapter.subscribe
    let fail = true
    adapter.subscribe = (channel, cb) => {
      if (fail) throw new Error('boom')
      return subscribe(channel, cb)
    }
    const errors: unknown[] = []
    const original = console.error
    console.error = (...args: unknown[]) => errors.push(args)
    try {
      const dispose = connectRealtime(api, adapter)
      api.hydrate(prop({ channel: 'notifications/users/1', revision: 'r1' }))
      assert.lengthOf(errors, 1)
      fail = false
      api.hydrate(prop({ channel: 'notifications/users/2', revision: 'r2' }))
      assert.deepEqual(adapter.log, ['+notifications/users/2'])
      dispose()
    } finally {
      console.error = original
    }
  })
})

test.group('connectRealtime | onLive', () => {
  test('fires once each subscription is live, not when it is requested', ({ assert }) => {
    const { api } = inboxWith()
    const adapter = fakeAdapter({ manualReady: true })
    const live: number[] = []
    const dispose = connectRealtime(api, adapter, { onLive: () => live.push(1) })
    api.hydrate(prop({ channel: 'notifications/users/1' }))
    assert.deepEqual(live, [])
    adapter.ready('notifications/users/1')
    assert.lengthOf(live, 1)

    api.hydrate(prop({ channel: 'notifications/users/2' }))
    adapter.ready('notifications/users/2')
    assert.lengthOf(live, 2)
    dispose()
  })
})

test.group('connectRealtime | messages', () => {
  test('an arrived message reaches the store', async ({ assert }) => {
    const { api, state, urls } = inboxWith({
      [`get ${BASE}`]: listOf([ID2], counts(1, 1)),
      [`get ${BASE}/${ID1}`]: ok({ item: item(ID1) }),
    })
    api.hydrate(prop({ channel: 'notifications/users/1' }))
    await api.view().load()
    const adapter = fakeAdapter()
    const dispose = connectRealtime(api, adapter)

    adapter.emit('notifications/users/1', { event: 'arrived', id: ID1, counts: counts(2, 2) })
    await tick()
    assert.deepEqual(state().counts, counts(2, 2))
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1, ID2]
    )
    assert.include(urls(), `get ${BASE}/${ID1}`)
    dispose()
  })

  test('malformed payloads are ignored', async ({ assert }) => {
    const { api, state } = inboxWith()
    api.hydrate(prop({ channel: 'notifications/users/1' }))
    const adapter = fakeAdapter()
    const dispose = connectRealtime(api, adapter)
    const before = state()
    for (const junk of [null, 'x', 42, { event: 'nope' }, { event: 'arrived', id: ID1 }]) {
      adapter.emit('notifications/users/1', junk)
    }
    await tick()
    assert.strictEqual(state(), before)
    dispose()
  })
})

test.group('isRealtimeMessage', () => {
  const c = counts(1, 1)

  test('accepts every change action the server sends', ({ assert }) => {
    for (const action of [
      'read',
      'unread',
      'seen',
      'archive',
      'unarchive',
      'complete',
      'delete',
      'update',
      'retract',
    ]) {
      assert.isTrue(
        isRealtimeMessage({ event: 'changed', change: { action, ids: [ID1] }, counts: c }),
        action
      )
    }
  })

  // Fails if the validator drops the lifecycle changes the server sends, in their real shapes.
  test('accepts snooze, unsnooze, mute and unmute in the shapes the server sends', ({ assert }) => {
    const until = '2026-12-02T09:00:00.000Z'
    for (const change of [
      { action: 'snooze', ids: [ID1], until },
      { action: 'unsnooze', ids: [ID1] },
      { action: 'mute', ids: [], group: 'thread:7' },
      { action: 'unmute', ids: [], group: 'thread:7' },
    ]) {
      assert.isTrue(isRealtimeMessage({ event: 'changed', change, counts: c }), change.action)
    }
  })

  // Fails if the validator drops a pause or a resume: the other tabs and devices would
  // keep showing the bell as it was until a reload.
  test('accepts pause and resume, which change the user and name no item', ({ assert }) => {
    const paused = { ...c, pausedUntil: '2026-12-03T10:00:00.000Z' }
    assert.isTrue(
      isRealtimeMessage({ event: 'changed', change: { action: 'pause', ids: [] }, counts: paused })
    )
    assert.isTrue(
      isRealtimeMessage({
        event: 'changed',
        change: { action: 'resume', ids: [] },
        counts: { ...c, pausedUntil: null },
      })
    )
    // A server that does not send `pausedUntil` (pausing off) still gets through.
    assert.isTrue(
      isRealtimeMessage({ event: 'changed', change: { action: 'resume', ids: [] }, counts: c })
    )
  })

  // Fails if a pause naming items, or counts with an end the client cannot read, reach
  // the store.
  test('refuses a pause or resume naming items, and an unreadable pausedUntil', ({ assert }) => {
    for (const change of [
      { action: 'pause', ids: [ID1] },
      { action: 'resume', ids: [ID1] },
      { action: 'pause' },
    ]) {
      assert.isFalse(
        isRealtimeMessage({ event: 'changed', change, counts: c }),
        JSON.stringify(change)
      )
    }
    for (const pausedUntil of [1764666000000, 'tomorrow', '', true]) {
      const bad = { ...c, pausedUntil }
      assert.isFalse(
        isRealtimeMessage({ event: 'changed', change: { action: 'pause', ids: [] }, counts: bad }),
        String(pausedUntil)
      )
      assert.isFalse(
        isRealtimeMessage({ event: 'arrived', id: ID1, counts: bad }),
        String(pausedUntil)
      )
    }
  })

  test('accepts counts carrying pausedUntil on every message', ({ assert }) => {
    const paused = { ...c, pausedUntil: '2026-12-03T10:00:00.000Z' }
    assert.isTrue(isRealtimeMessage({ event: 'arrived', id: ID1, counts: paused }))
    assert.isTrue(
      isRealtimeMessage({
        event: 'changed',
        change: { action: 'read', ids: [ID1] },
        counts: paused,
      })
    )
  })

  // Fails if a bulk change that touched no row (a "mark all" on nothing) is dropped: the
  // other tabs would miss its counts.
  test('accepts a change of no item from the bulk and batch actions', ({ assert }) => {
    for (const action of ['read', 'seen', 'archive', 'unread', 'unarchive', 'delete', 'unsnooze']) {
      assert.isTrue(
        isRealtimeMessage({ event: 'changed', change: { action, ids: [] }, counts: c }),
        action
      )
    }
  })

  // Fails if a change the store cannot apply gets through: a group change without its
  // group, an id change without ids, a snooze without a valid time.
  test('refuses malformed lifecycle changes', ({ assert }) => {
    for (const change of [
      { action: 'mute', ids: [] },
      { action: 'mute', ids: [], group: '' },
      { action: 'unmute', ids: [], group: 7 },
      { action: 'snooze', ids: [ID1] },
      { action: 'snooze', ids: [ID1], until: 'tomorrow' },
      { action: 'snooze', ids: [ID1], until: 1764666000000 },
      // A change of no item only from bulk or batch requests, never per-item ones.
      { action: 'complete', ids: [] },
      { action: 'update', ids: [] },
      { action: 'retract', ids: [] },
      { action: 'read', ids: [ID1], group: 7 },
    ]) {
      assert.isFalse(
        isRealtimeMessage({ event: 'changed', change, counts: c }),
        JSON.stringify(change)
      )
    }
  })

  test('refuses unknown actions and ids that are not strings', ({ assert }) => {
    for (const change of [
      { action: 'pin', ids: [ID1] },
      { action: 'toString', ids: [ID1] },
      { action: 'read', ids: [1] },
      { action: 'read', ids: [ID1, null] },
      { action: 'read', ids: 'x' },
    ]) {
      assert.isFalse(
        isRealtimeMessage({ event: 'changed', change, counts: c }),
        String(change.action)
      )
    }
  })

  // Fails if the validator drops the new arrival fields, or lets a malformed one through to the store.
  test('accepts an arrival with a string replaces or a boolean quiet, refuses malformed ones', ({
    assert,
  }) => {
    const arrival = (extra: object) => ({ event: 'arrived', id: ID1, counts: c, ...extra })
    assert.isTrue(isRealtimeMessage(arrival({})))
    assert.isTrue(isRealtimeMessage(arrival({ replaces: ID2 })))
    assert.isTrue(isRealtimeMessage(arrival({ quiet: true })))
    assert.isTrue(isRealtimeMessage(arrival({ replaces: ID2, quiet: true })))
    // Fails if `quiet: false` (a server that always sends the flag) drops the arrival.
    assert.isTrue(isRealtimeMessage(arrival({ quiet: false })))
    for (const extra of [
      { replaces: 7 },
      { replaces: null },
      { replaces: [ID2] },
      // It would take the arriving item out with the old one.
      { replaces: ID1 },
      { quiet: 'yes' },
      { quiet: 1 },
    ]) {
      assert.isFalse(isRealtimeMessage(arrival(extra)), JSON.stringify(extra))
    }
  })

  test('a message with an unknown action leaves the store alone', async ({ assert }) => {
    // A newer server build may send actions this client does not know.
    const { api, state } = inboxWith({ [`get ${BASE}`]: listOf([ID1], counts(1, 1)) })
    api.hydrate(prop({ channel: 'notifications/users/1' }))
    await api.view().load()
    const adapter = fakeAdapter()
    const dispose = connectRealtime(api, adapter)
    const before = state()
    adapter.emit('notifications/users/1', {
      event: 'changed',
      change: { action: 'pin', ids: [ID1] },
      counts: counts(0, 0),
    })
    await tick()
    assert.strictEqual(state(), before)
    dispose()
  })
})

test.group('connectRealtime | reconnect', () => {
  test('refreshes the counts, and reloads the page when the list is loaded', async ({ assert }) => {
    const { api, state, urls, bindings } = inboxWith({
      [`get ${BASE}/counts`]: ok({ counts: counts(7, 5) }),
      [`get ${BASE}`]: listOf([ID1, ID2], counts(7, 5)),
    })
    api.hydrate(prop({ channel: 'notifications/users/1' }))
    const adapter = fakeAdapter()
    const dispose = connectRealtime(api, adapter)

    adapter.reconnect()
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}/counts`])
    assert.deepEqual(state().counts, counts(7, 5))

    await api.view().load()
    bindings.requests.length = 0
    adapter.reconnect()
    await tick()
    assert.sameMembers(urls(), [`get ${BASE}/counts`, `get ${BASE}`])
    // A background reload: no loading flash.
    assert.isFalse(state().loading)

    dispose()
    bindings.requests.length = 0
    adapter.reconnect()
    await tick()
    assert.deepEqual(urls(), [])
  })

  test('does nothing before the shared prop is seen', async ({ assert }) => {
    const { api, urls } = inboxWith()
    const adapter = fakeAdapter()
    const dispose = connectRealtime(api, adapter)
    adapter.reconnect()
    await tick()
    assert.deepEqual(urls(), [])
    dispose()
  })
})

/** Timers the test fires by hand, in the shape `transmitAdapter` accepts. */
function fakeTimers() {
  const pending: Array<{ fn: () => void; ms: number }> = []
  const seen: number[] = []
  return {
    seen,
    setTimer(fn: () => void, ms: number) {
      const timer = { fn, ms }
      pending.push(timer)
      seen.push(ms)
      return timer
    },
    clearTimer(timer: unknown) {
      const at = pending.indexOf(timer as { fn: () => void; ms: number })
      if (at >= 0) pending.splice(at, 1)
    },
    delays: () => pending.map((t) => t.ms),
    runNext() {
      pending.shift()?.fn()
    },
  }
}

function silenceErrors() {
  const errors: unknown[][] = []
  const original = console.error
  console.error = (...args: unknown[]) => errors.push(args)
  return { errors, restore: () => (console.error = original) }
}

/**
 * Shaped like `Transmit` from @adonisjs/transmit-client 1.1: one subscription
 * per channel until deleted; a refused or failed request resolves anyway and
 * leaves the status as it was. The options are read at each call, so the
 * server can change its mind.
 */
function fakeTransmit(
  opts: {
    failCreate?: boolean
    refuse?: boolean
    refuseDelete?: boolean
    hold?: Promise<void>
  } = {}
) {
  const events = new Map<string, Set<() => void>>()
  const calls: string[] = []
  type Sub = { handlers: Set<(m: unknown) => void>; status: 'pending' | 'created' | 'deleted' }
  const subs = new Map<string, Sub & { api: TransmitSub }>()
  type TransmitSub = ReturnType<typeof makeSub>
  function makeSub(channel: string, s: Sub) {
    return {
      async create() {
        if (s.status === 'created') return
        calls.push(`create ${channel}`)
        await (opts.hold ?? macrotask())
        if (opts.failCreate) throw new Error('subscribe failed')
        if (opts.refuse) return
        s.status = 'created'
      },
      async forceCreate() {
        calls.push(`force ${channel}`)
        await macrotask()
      },
      get isCreated() {
        return s.status === 'created'
      },
      get isDeleted() {
        return s.status === 'deleted'
      },
      async delete() {
        if (s.status !== 'created') return
        calls.push(`delete ${channel}`)
        await macrotask()
        if (opts.refuseDelete) return
        s.status = 'deleted'
        subs.delete(channel)
      },
      onMessage<T>(cb: (m: T) => void) {
        const fn = cb as (m: unknown) => void
        s.handlers.add(fn)
        return () => {
          s.handlers.delete(fn)
        }
      },
    }
  }
  const transmit = {
    uid: 'transmit-uid',
    calls,
    subs,
    subscription(channel: string) {
      let sub = subs.get(channel)
      if (!sub) {
        const state: Sub = { handlers: new Set(), status: 'pending' }
        sub = Object.assign(state, { api: makeSub(channel, state) })
        subs.set(channel, sub)
      }
      return sub.api
    },
    on(event: 'connected' | 'reconnecting', cb: () => void) {
      if (!events.has(event)) events.set(event, new Set())
      events.get(event)!.add(cb)
    },
    off(event: 'connected' | 'reconnecting', cb: () => void) {
      events.get(event)?.delete(cb)
    },
    fire(event: string) {
      for (const cb of [...(events.get(event) ?? [])]) cb()
    },
    send(channel: string, payload: unknown) {
      for (const fn of [...(subs.get(channel)?.handlers ?? [])]) fn(payload)
    },
  }
  return transmit
}

test.group('transmitAdapter', () => {
  test('accepts the real Transmit client type', () => {
    // Compile-time check only: the structural type must fit the real class.
    const accept = (t: Transmit) => transmitAdapter(t)
    void accept
  })

  test('a deferred Transmit: uid is null and nothing is created until it resolves', async ({
    assert,
  }) => {
    const transmit = fakeTransmit()
    let resolve!: (t: typeof transmit) => void
    const adapter = transmitAdapter(new Promise<typeof transmit>((r) => (resolve = r)))
    assert.isNull(adapter.uid())
    const got: unknown[] = []
    let ready = 0
    adapter.subscribe(
      'ch/1',
      (m) => got.push(m),
      () => ready++
    )
    await tick(5)
    assert.deepEqual(transmit.calls, [])
    resolve(transmit)
    await tick(10)
    assert.equal(adapter.uid(), 'transmit-uid')
    assert.deepEqual(transmit.calls, ['create ch/1'])
    assert.equal(ready, 1)
    transmit.send('ch/1', { event: 'arrived', id: ID1, counts: counts(1, 1) })
    assert.lengthOf(got, 1)
  })

  test('a factory is called once, and status listeners attach after it resolves', async ({
    assert,
  }) => {
    const transmit = fakeTransmit()
    let calls = 0
    const adapter = transmitAdapter(async () => {
      calls++
      return transmit
    })
    assert.equal(calls, 0)
    let fired = 0
    adapter.onReconnect!(() => fired++)
    adapter.subscribe('ch/1', () => {})
    adapter.subscribe('ch/2', () => {})
    await tick(10)
    assert.equal(calls, 1)
    transmit.fire('connected')
    transmit.fire('reconnecting')
    transmit.fire('connected')
    await tick(10)
    assert.equal(fired, 1)
  })

  test('onStatus tells when the connection drops and when it is back', async ({ assert }) => {
    const transmit = fakeTransmit()
    const adapter = transmitAdapter(async () => transmit)
    const seen: boolean[] = []
    const off = adapter.onStatus!((up) => seen.push(up))
    adapter.subscribe('ch/1', () => {})
    await tick(10)
    transmit.fire('reconnecting')
    transmit.fire('reconnecting')
    transmit.fire('connected')
    // Back once the channel is subscribed again.
    assert.deepEqual(seen, [false])
    await tick(10)
    assert.deepEqual(seen, [false, true])
    off()
    transmit.fire('reconnecting')
    assert.deepEqual(seen, [false, true])
  })

  test('a factory that throws synchronously does not jam the channel', async ({ assert }) => {
    const transmit = fakeTransmit()
    const timers = fakeTimers()
    let broken = true
    const adapter = transmitAdapter(() => {
      if (broken) throw new Error('chunk failed')
      return Promise.resolve(transmit)
    }, timers)
    const quiet = silenceErrors()
    const off = adapter.subscribe('ch/1', () => {})
    await tick(5)
    off()
    await tick(5)
    broken = false
    adapter.subscribe('ch/1', () => {})
    await tick(10)
    quiet.restore()
    assert.deepEqual(transmit.calls, ['create ch/1'])
  })

  test('a rejected Transmit promise is handled even if nothing subscribes', async ({ assert }) => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    const quiet = silenceErrors()
    transmitAdapter(Promise.reject(new Error('no transmit')))
    await tick(10)
    quiet.restore()
    process.off('unhandledRejection', onUnhandled)
    assert.deepEqual(unhandled, [])
    assert.lengthOf(quiet.errors, 1)
  })

  test('a failed load is retried after 5s and the pending subscription goes live', async ({
    assert,
  }) => {
    const transmit = fakeTransmit()
    const timers = fakeTimers()
    let calls = 0
    const adapter = transmitAdapter(async () => {
      calls++
      if (calls === 1) throw new Error('chunk failed')
      return transmit
    }, timers)
    const quiet = silenceErrors()
    let ready = 0
    adapter.subscribe(
      'ch/1',
      () => {},
      () => ready++
    )
    await tick(5)
    assert.equal(calls, 1)
    assert.deepEqual(timers.delays(), [5000])

    timers.runNext()
    await tick(10)
    quiet.restore()
    assert.equal(calls, 2)
    assert.deepEqual(transmit.calls, ['create ch/1'])
    assert.equal(ready, 1)
  })

  test('the load gives up after three failures, until someone subscribes again', async ({
    assert,
  }) => {
    const timers = fakeTimers()
    let calls = 0
    const adapter = transmitAdapter(async () => {
      calls++
      throw new Error('chunk failed')
    }, timers)
    const quiet = silenceErrors()
    adapter.subscribe('ch/1', () => {})
    await tick(5)
    timers.runNext()
    await tick(5)
    timers.runNext()
    await tick(5)
    assert.equal(calls, 3)
    assert.deepEqual(timers.seen, [5000, 30000])
    assert.deepEqual(timers.delays(), [])

    adapter.subscribe('ch/2', () => {})
    await tick(5)
    quiet.restore()
    assert.equal(calls, 4)
  })

  test('a client that never loads is reported as down', async ({ assert }) => {
    const timers = fakeTimers()
    const adapter = transmitAdapter(async () => {
      throw new Error('chunk failed')
    }, timers)
    const quiet = silenceErrors()
    const seen: boolean[] = []
    adapter.onStatus!((up) => seen.push(up))
    adapter.subscribe('ch/1', () => {})
    await tick(5)
    timers.runNext()
    await tick(5)
    assert.deepEqual(seen, [])
    timers.runNext()
    await tick(5)
    quiet.restore()
    assert.deepEqual(seen, [false])
  })

  test('no retry is left pending once nothing is subscribed', async ({ assert }) => {
    const timers = fakeTimers()
    let calls = 0
    const adapter = transmitAdapter(async () => {
      calls++
      throw new Error('chunk failed')
    }, timers)
    const quiet = silenceErrors()
    const off = adapter.subscribe('ch/1', () => {})
    await tick(5)
    off()
    await tick(5)
    timers.runNext()
    await tick(5)
    quiet.restore()
    assert.equal(calls, 1)
  })

  test('onReconnect alone never calls the factory: only a subscription loads Transmit', async ({
    assert,
  }) => {
    const transmit = fakeTransmit()
    let calls = 0
    const adapter = transmitAdapter(async () => {
      calls++
      return transmit
    })
    let fired = 0
    const off = adapter.onReconnect!(() => fired++)
    await tick(10)
    // A logged-out page has no channel: it must not open a connection.
    assert.equal(calls, 0)

    adapter.subscribe('ch/1', () => {})
    await tick(10)
    assert.equal(calls, 1)
    transmit.fire('reconnecting')
    transmit.fire('connected')
    await tick(10)
    assert.equal(fired, 1)

    off()
    transmit.fire('reconnecting')
    transmit.fire('connected')
    await tick(10)
    assert.equal(fired, 1)
  })

  test('onReconnect disposed before the factory runs attaches nothing', async ({ assert }) => {
    const transmit = fakeTransmit()
    const adapter = transmitAdapter(async () => transmit)
    let fired = 0
    adapter.onReconnect!(() => fired++)()
    adapter.subscribe('ch/1', () => {})
    await tick(10)
    transmit.fire('reconnecting')
    transmit.fire('connected')
    assert.equal(fired, 0)
  })

  test('disposing before the instance resolves creates nothing', async ({ assert }) => {
    const transmit = fakeTransmit()
    let resolve!: (t: typeof transmit) => void
    const adapter = transmitAdapter(() => new Promise<typeof transmit>((r) => (resolve = r)))
    const off = adapter.subscribe('ch/1', () => {})
    await tick(3)
    off()
    resolve(transmit)
    await tick(10)
    assert.deepEqual(transmit.calls, [])
  })

  test('creates the subscription, forwards messages, deletes it on unsubscribe', async ({
    assert,
  }) => {
    const transmit = fakeTransmit()
    const adapter = transmitAdapter(transmit)
    assert.equal(adapter.uid(), 'transmit-uid')

    const got: unknown[] = []
    const off = adapter.subscribe('ch/1', (m) => got.push(m))
    await tick(5)
    assert.deepEqual(transmit.calls, ['create ch/1'])
    transmit.send('ch/1', { event: 'arrived', id: ID1, counts: counts(1, 1) })
    assert.lengthOf(got, 1)

    off()
    off()
    // The handler goes at once; delete waits for create to settle.
    transmit.send('ch/1', { event: 'arrived', id: ID1, counts: counts(1, 1) })
    assert.lengthOf(got, 1)
    await tick(5)
    assert.deepEqual(transmit.calls, ['create ch/1', 'delete ch/1'])
  })

  test('unsubscribing before create runs never touches the server', async ({ assert }) => {
    const transmit = fakeTransmit()
    const adapter = transmitAdapter(transmit)
    const off = adapter.subscribe('ch/1', () => {})
    off()
    await tick(5)
    assert.deepEqual(transmit.calls, [])
  })

  test('unsubscribing while create is pending still deletes afterwards', async ({ assert }) => {
    const transmit = fakeTransmit()
    const adapter = transmitAdapter(transmit)
    const off = adapter.subscribe('ch/1', () => {})
    // Let the queued create start, but not finish (it waits a macrotask).
    await Promise.resolve()
    await Promise.resolve()
    assert.deepEqual(transmit.calls, ['create ch/1'])
    off()
    await tick(5)
    assert.deepEqual(transmit.calls, ['create ch/1', 'delete ch/1'])
    assert.isFalse(transmit.subs.has('ch/1'))
  })

  test('switching away and back quickly keeps the channel subscribed', async ({ assert }) => {
    const transmit = fakeTransmit()
    const adapter = transmitAdapter(transmit)
    const offA = adapter.subscribe('ch/a', () => {})
    offA()
    const got: unknown[] = []
    adapter.subscribe('ch/a', (m) => got.push(m))
    await tick(10)
    assert.equal(transmit.subs.get('ch/a')?.status, 'created')
    transmit.send('ch/a', { event: 'arrived', id: ID1, counts: counts(1, 1) })
    assert.lengthOf(got, 1)
  })

  test('a rejected create is logged once per failure and not deleted', async ({ assert }) => {
    const transmit = fakeTransmit({ failCreate: true })
    const adapter = transmitAdapter(transmit, fakeTimers())
    const errors: unknown[] = []
    const original = console.error
    console.error = (...args: unknown[]) => errors.push(args)
    try {
      const off = adapter.subscribe('ch/1', () => {})
      await tick(5)
      assert.lengthOf(errors, 1)
      off()
      await tick(5)
      assert.deepEqual(transmit.calls, ['create ch/1'])
    } finally {
      console.error = original
    }
  })

  test('onReady fires once the subscription is created, for every subscriber', async ({
    assert,
  }) => {
    const transmit = fakeTransmit()
    const adapter = transmitAdapter(transmit)
    const ready: string[] = []
    adapter.subscribe(
      'ch/1',
      () => {},
      () => ready.push('first')
    )
    await Promise.resolve()
    assert.deepEqual(ready, [])
    await tick(5)
    assert.deepEqual(ready, ['first'])

    // A second subscriber on a live channel is ready without a new create.
    adapter.subscribe(
      'ch/1',
      () => {},
      () => ready.push('second')
    )
    await tick(5)
    assert.deepEqual(ready, ['first', 'second'])
    assert.deepEqual(transmit.calls, ['create ch/1'])
  })

  test('onReady does not fire after unsubscribing', async ({ assert }) => {
    const transmit = fakeTransmit()
    const adapter = transmitAdapter(transmit)
    let ready = 0
    const off = adapter.subscribe(
      'ch/1',
      () => {},
      () => ready++
    )
    off()
    await tick(5)
    assert.equal(ready, 0)
  })

  test('a refused subscription is logged once and retried on the next connection', async ({
    assert,
  }) => {
    // Read at each create, so the server can change its mind.
    const options = { refuse: true }
    const transmit = fakeTransmit(options)
    const adapter = transmitAdapter(transmit, fakeTimers())
    const errors: unknown[] = []
    const original = console.error
    console.error = (...args: unknown[]) => errors.push(args)
    try {
      let ready = 0
      const got: unknown[] = []
      adapter.subscribe(
        'ch/1',
        (m) => got.push(m),
        () => ready++
      )
      await tick(5)
      assert.equal(ready, 0)
      assert.lengthOf(errors, 1)

      // Still refused on the next connection: retried, not logged again.
      transmit.fire('connected')
      await tick(5)
      assert.deepEqual(transmit.calls, ['create ch/1', 'create ch/1'])
      assert.lengthOf(errors, 1)
      assert.equal(ready, 0)

      // The server accepts it this time.
      options.refuse = false
      transmit.fire('connected')
      await tick(5)
      assert.equal(ready, 1)
      transmit.send('ch/1', { event: 'arrived', id: ID1, counts: counts(1, 1) })
      assert.lengthOf(got, 1)
    } finally {
      console.error = original
    }
  })

  test('a refusal that answers after the last subscriber left is not logged, and nothing is kept', async ({
    assert,
  }) => {
    // The user changed behind an open stream: the previous channel is let go
    // while its subscription is still out, and the server refuses it (it
    // belongs to someone else now). Nobody wants it: nothing to report.
    const transmit = fakeTransmit({ refuse: true })
    const adapter = transmitAdapter(transmit)
    const errors: unknown[] = []
    const original = console.error
    console.error = (...args: unknown[]) => errors.push(args)
    try {
      const off = adapter.subscribe('ch/1', () => {})
      // `create` is on its way.
      await Promise.resolve()
      await Promise.resolve()
      assert.deepEqual(transmit.calls, ['create ch/1'])
      off()
      await tick(5)
      assert.deepEqual(errors, [])
      // Its listener is let go. Transmit has nothing to delete: the server never took it.
      assert.deepEqual(transmit.calls, ['create ch/1'])
      assert.equal(transmit.subs.get('ch/1')?.handlers.size, 0)
      // And not retried on the next connection.
      transmit.fire('connected')
      await tick(5)
      assert.deepEqual(transmit.calls, ['create ch/1'])
      assert.deepEqual(errors, [])
    } finally {
      console.error = original
    }
  })

  test('onReconnect fires on connected after reconnecting, not on the first connect', async ({
    assert,
  }) => {
    const transmit = fakeTransmit()
    const adapter = transmitAdapter(transmit)
    let fired = 0
    const off = adapter.onReconnect!(() => fired++)

    transmit.fire('connected')
    assert.equal(fired, 0)
    transmit.fire('reconnecting')
    transmit.fire('reconnecting')
    transmit.fire('connected')
    await tick()
    assert.equal(fired, 1)
    transmit.fire('connected')
    await tick()
    assert.equal(fired, 1)

    off()
    off()
    transmit.fire('reconnecting')
    transmit.fire('connected')
    await tick()
    assert.equal(fired, 1)
  })

  test('onReconnect waits until the live channels are subscribed again', async ({ assert }) => {
    const options: { hold?: Promise<void> } = {}
    const transmit = fakeTransmit(options)
    const adapter = transmitAdapter(transmit, fakeTimers())
    adapter.subscribe('user/1', () => {})
    await tick(5)
    let fired = 0
    adapter.onReconnect!(() => fired++)

    let release!: () => void
    options.hold = new Promise<void>((resolve) => (release = resolve))
    transmit.fire('reconnecting')
    transmit.fire('connected')
    await tick(5)
    // A message sent before the server has the subscription again is lost:
    // a refresh now could miss it.
    assert.deepEqual(transmit.calls, ['create user/1', 'delete user/1', 'create user/1'])
    assert.equal(fired, 0)

    release()
    await tick(5)
    assert.equal(fired, 1)
  })

  // Fails if a reconnect takes Transmit's word that the channels are back:
  // its re-subscription resolves even when the server failed it.
  test('a resubscription the server fails keeps the tab down, then a retry brings it back', async ({
    assert,
  }) => {
    const options = { refuse: false }
    const transmit = fakeTransmit(options)
    const timers = fakeTimers()
    const adapter = transmitAdapter(transmit, timers)
    const got: unknown[] = []
    adapter.subscribe('user/1', (m) => got.push(m))
    await tick(5)
    const status: boolean[] = []
    adapter.onStatus!((up) => status.push(up))
    let fired = 0
    adapter.onReconnect!(() => fired++)
    const quiet = silenceErrors()
    try {
      transmit.fire('reconnecting')
      options.refuse = true
      transmit.fire('connected')
      await tick(5)
      // Down, so the counts are polled, and no refresh as if all were well.
      assert.deepEqual(status, [false])
      assert.equal(fired, 0)
      assert.deepEqual(timers.delays(), [5000])

      // Still failing: the next try waits longer.
      timers.runNext()
      await tick(5)
      assert.deepEqual(status, [false])
      assert.deepEqual(timers.delays(), [30000])

      options.refuse = false
      timers.runNext()
      await tick(5)
      assert.deepEqual(status, [false, true])
      assert.equal(fired, 1)
      assert.deepEqual(timers.delays(), [])
      transmit.send('user/1', { event: 'arrived', id: ID1, counts: counts(1, 1) })
      assert.lengthOf(got, 1)
    } finally {
      quiet.restore()
    }
  })

  test('a removal the server fails counts as a failed resubscription', async ({ assert }) => {
    const options = { refuseDelete: false }
    const transmit = fakeTransmit(options)
    const timers = fakeTimers()
    const adapter = transmitAdapter(transmit, timers)
    adapter.subscribe('user/1', () => {})
    await tick(5)
    const status: boolean[] = []
    adapter.onStatus!((up) => status.push(up))
    const quiet = silenceErrors()
    try {
      transmit.fire('reconnecting')
      options.refuseDelete = true
      transmit.fire('connected')
      await tick(5)
      assert.deepEqual(status, [false])
      assert.deepEqual(transmit.calls, ['create user/1', 'delete user/1'])

      options.refuseDelete = false
      timers.runNext()
      await tick(5)
      assert.deepEqual(status, [false, true])
      assert.deepEqual(transmit.calls, [
        'create user/1',
        'delete user/1',
        'delete user/1',
        'create user/1',
      ])
    } finally {
      quiet.restore()
    }
  })

  // Fails if a first subscription the server refuses leaves the tab up,
  // with neither realtime nor polling.
  test('a subscription refused from the start reports down until a retry takes it', async ({
    assert,
  }) => {
    const options = { refuse: true }
    const transmit = fakeTransmit(options)
    const timers = fakeTimers()
    const adapter = transmitAdapter(transmit, timers)
    const status: boolean[] = []
    adapter.onStatus!((up) => status.push(up))
    let ready = 0
    const quiet = silenceErrors()
    try {
      adapter.subscribe(
        'user/1',
        () => {},
        () => ready++
      )
      await tick(5)
      assert.deepEqual(status, [false])
      assert.equal(ready, 0)

      options.refuse = false
      timers.runNext()
      await tick(5)
      assert.deepEqual(status, [false, true])
      assert.equal(ready, 1)
    } finally {
      quiet.restore()
    }
  })

  test('a refused channel nobody wants any more stops counting, and is not retried', async ({
    assert,
  }) => {
    const transmit = fakeTransmit({ refuse: true })
    const timers = fakeTimers()
    const adapter = transmitAdapter(transmit, timers)
    const status: boolean[] = []
    adapter.onStatus!((up) => status.push(up))
    const quiet = silenceErrors()
    try {
      const off = adapter.subscribe('user/1', () => {})
      await tick(5)
      assert.deepEqual(status, [false])
      off()
      await tick(5)
      assert.deepEqual(status, [false, true])
      assert.deepEqual(timers.delays(), [])
    } finally {
      quiet.restore()
    }
  })
})

function visibility(initial: DocumentVisibilityState) {
  let current = initial
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => current,
  })
  return {
    set(next: DocumentVisibilityState) {
      current = next
      document.dispatchEvent(new Event('visibilitychange'))
    },
    restore() {
      delete (document as unknown as Record<string, unknown>).visibilityState
    },
  }
}

test.group('startPolling', (group) => {
  let vis: ReturnType<typeof visibility>
  group.each.setup(() => {
    vis = visibility('visible')
    return () => vis.restore()
  })

  const countsRoute = { [`get ${BASE}/counts`]: ok({ counts: counts(4, 4) }) }

  test('refreshes the counts on an interval while visible', async ({ assert }) => {
    const { api, state, urls } = inboxWith(countsRoute)
    api.hydrate(prop())
    const dispose = startPolling(api, 20)
    await tick(55)
    const n = urls().length
    assert.isAtLeast(n, 2)
    assert.isTrue(urls().every((u) => u === `get ${BASE}/counts`))
    assert.deepEqual(state().counts, counts(4, 4))
    dispose()
    dispose()
    await tick(45)
    assert.lengthOf(urls(), n)
  })

  test('does not poll while hidden, and refreshes at once on return after a long absence', async ({
    assert,
  }) => {
    const { api, urls } = inboxWith(countsRoute)
    api.hydrate(prop())
    vis.set('hidden')
    const dispose = startPolling(api, 20)
    await tick(50)
    assert.deepEqual(urls(), [])

    vis.set('visible')
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}/counts`])
    dispose()
  })

  test('a short absence waits for the next tick', async ({ assert }) => {
    const { api, urls } = inboxWith(countsRoute)
    api.hydrate(prop())
    const dispose = startPolling(api, 40)
    vis.set('hidden')
    await tick(5)
    vis.set('visible')
    await tick()
    assert.deepEqual(urls(), [])
    dispose()
  })

  test('does not reload the list while unread does not rise, and skips before the shared prop', async ({
    assert,
  }) => {
    const { api, urls, bindings } = inboxWith({
      ...countsRoute,
      [`get ${BASE}`]: listOf([ID1], counts(4, 4)),
    })
    const dispose = startPolling(api, 15)
    await tick(40)
    assert.deepEqual(urls(), [])

    api.hydrate(prop())
    await api.view().load()
    bindings.requests.length = 0
    await tick(40)
    assert.isTrue(urls().length > 0)
    assert.isTrue(urls().every((u) => u === `get ${BASE}/counts`))
    dispose()
  })

  // Fails if a poll whose counts carry a newer mark (an arrival no message announced, a
  // snooze the read brought back) leaves the open list without it, as without realtime
  // nothing else would bring it.
  test('a poll that finds a newer mark reloads the loaded lists', async ({ assert }) => {
    const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000009'
    // The mark (`latest`) is what tells the arrival: the newest id on top.
    const marked = (c: InboxCounts, latest: string) => ({ ...c, latest })
    const { api, state, table } = inboxWith({
      [`get ${BASE}/counts`]: ok({ counts: marked(counts(2, 2, 10), ID1) }),
      [`get ${BASE}`]: listOf([ID1, ID2], marked(counts(2, 2), ID1)),
    })
    api.hydrate(prop({ counts: marked(counts(2, 2), ID1) }))
    await api.view().load()
    table[`get ${BASE}`] = listOf([NEW, ID1, ID2], marked(counts(3, 3, 20), NEW))
    table[`get ${BASE}/counts`] = ok({ counts: marked(counts(3, 3, 20), NEW) })

    await api.refresh({ list: false })

    assert.deepEqual(
      state().items.map((i) => i.id),
      [NEW, ID1, ID2]
    )
  })
})

// announcements are told on shared channels the prop names, with
// only an id; the client subscribes to them next to the owner's channel.
const GENERAL = 'notifications/announcements'
const TENANT = 'notifications/tenants/org-1/announcements'
const announcing = (channels: string[], over: object = {}) =>
  prop({ channel: 'notifications/users/1', announcements: { channels, spread: 1000 }, ...over })

/** The owner channel and the announcement channels, as the realtime and announcements parts keep them. */
function connectBoth(
  api: ReturnType<typeof inboxWith>['api'],
  adapter: ReturnType<typeof fakeAdapter>
) {
  const offOwner = connectRealtime(api, adapter)
  const offAnnouncements = connectAnnouncements(api, adapter)
  return () => {
    offOwner()
    offAnnouncements()
  }
}

test.group('connectRealtime | announcements', () => {
  // Fails if the announcement channels are not subscribed, or their messages
  // do not reach `receiveAnnouncement` (or reach `receive`).
  test('subscribes the owner channel and every announcement channel', async ({ assert }) => {
    const { api } = inboxWith()
    const told: unknown[] = []
    api.receiveAnnouncement = async (msg) => void told.push(msg)
    const received: unknown[] = []
    const receive = api.receive
    api.receive = async (msg, origin) => {
      received.push(msg)
      return receive(msg, origin)
    }
    api.hydrate(announcing([GENERAL, TENANT]))
    const adapter = fakeAdapter()
    const dispose = connectBoth(api, adapter)
    assert.sameMembers(adapter.log, ['+notifications/users/1', `+${GENERAL}`, `+${TENANT}`])

    const msg = { event: 'announcement', id: ID1, action: 'published' }
    adapter.emit(GENERAL, msg)
    adapter.emit(TENANT, { ...msg, action: 'withdrawn' })
    // Anything else on an announcement channel is dropped, and an
    // announcement on the owner's channel is not a message of the inbox.
    for (const junk of [
      null,
      { event: 'announcement', id: ID1, action: 'pinned' },
      { event: 'arrived', id: ID1, counts: counts(1, 1) },
    ]) {
      adapter.emit(GENERAL, junk)
    }
    adapter.emit('notifications/users/1', msg)
    await tick()
    assert.deepEqual(told, [msg, { ...msg, action: 'withdrawn' }])
    assert.deepEqual(received, [])
    dispose()
    assert.equal(adapter.live.size, 0)
  })

  // Fails if a switch of owner keeps the previous owner's announcement
  // channels, or a logout keeps any.
  test('another owner swaps every subscription; a logout drops them all', ({ assert }) => {
    const { api } = inboxWith()
    api.receiveAnnouncement = async () => {}
    const adapter = fakeAdapter()
    const dispose = connectBoth(api, adapter)
    api.hydrate(announcing([GENERAL, TENANT]))
    adapter.log.length = 0
    const other = 'notifications/tenants/org-2/announcements'
    api.hydrate(announcing([GENERAL, other], { channel: 'notifications/users/2', revision: 'r2' }))
    assert.sameMembers([...adapter.live.keys()], ['notifications/users/2', GENERAL, other])
    assert.include(adapter.log, `-${TENANT}`)
    assert.include(adapter.log, '-notifications/users/1')

    api.hydrate(null)
    assert.equal(adapter.live.size, 0)
    dispose()
  })

  // Fails if the announcement subscriptions follow every page instead of
  // their list, or come and go with an unrelated change.
  test('the same channels on the next page keep their subscriptions', ({ assert }) => {
    const { api } = inboxWith()
    api.receiveAnnouncement = async () => {}
    const adapter = fakeAdapter()
    const dispose = connectBoth(api, adapter)
    api.hydrate(announcing([GENERAL]))
    api.hydrate(announcing([GENERAL], { revision: 'r2' }))
    assert.deepEqual(adapter.log, ['+notifications/users/1', `+${GENERAL}`])
    // Broadcast turned on for a tenant later: only the new channel joins.
    api.hydrate(announcing([GENERAL, TENANT], { revision: 'r3' }))
    assert.deepEqual(adapter.log, ['+notifications/users/1', `+${GENERAL}`, `+${TENANT}`])
    dispose()
  })

  // Fails if broadcast off (`channels: []`) or an older server (no key)
  // subscribes to anything but the owner's channel.
  test('no announcement channel: only the owner channel, as before', ({ assert }) => {
    for (const p of [announcing([]), prop({ channel: 'notifications/users/1' })]) {
      const { api } = inboxWith()
      const adapter = fakeAdapter()
      const dispose = connectBoth(api, adapter)
      api.hydrate(p)
      assert.deepEqual(adapter.log, ['+notifications/users/1'])
      assert.deepEqual(api.store.getSnapshot().announcementChannels, [])
      dispose()
    }
  })

  // Fails if the announcement channels need an owner channel to be followed
  // (they do not: the server names both) or are taken from a malformed prop.
  test('the prop: channels and spread read defensively', ({ assert }) => {
    const { api } = inboxWith()
    api.hydrate(prop({ announcements: { channels: [GENERAL, 7, ''] as never, spread: -5 } }))
    assert.deepEqual(api.store.getSnapshot().announcementChannels, [GENERAL])
    assert.equal(api.store.getSnapshot().announcementSpread, 0)
    api.hydrate(prop({ announcements: { channels: [GENERAL], spread: 250 }, revision: 'x' }))
    assert.equal(api.store.getSnapshot().announcementSpread, 250)
    api.hydrate(prop({ revision: 'y' }))
    assert.deepEqual(api.store.getSnapshot().announcementChannels, [])
    assert.equal(api.store.getSnapshot().announcementSpread, 0)
  })
})

test.group('isAnnouncementMessage', () => {
  // Fails if an announcement message passes as a message of the inbox (an
  // old client must drop it), or a malformed one reaches the store.
  test('accepts the three actions; isRealtimeMessage refuses them', ({ assert }) => {
    for (const action of ['published', 'updated', 'withdrawn']) {
      const msg = { event: 'announcement', id: ID1, action }
      assert.isTrue(isAnnouncementMessage(msg))
      assert.isFalse(isRealtimeMessage(msg))
    }
    for (const junk of [
      null,
      'x',
      { event: 'announcement', id: ID1 },
      { event: 'announcement', id: '', action: 'published' },
      { event: 'announcement', id: 7, action: 'published' },
      { event: 'announcement', id: ID1, action: 'deleted' },
      { event: 'arrived', id: ID1, action: 'published' },
      { event: 'arrived', id: ID1, counts: counts(1, 1) },
    ]) {
      assert.isFalse(isAnnouncementMessage(junk), JSON.stringify(junk))
    }
  })
})
