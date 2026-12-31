import { test } from '@japa/runner'

import { connectCrossTab } from '../../src/client/core/cross_tab.ts'
import { BASE, ID1, ID2, counts, inboxWith, item, ok, prop, tick } from './inbox_setup.ts'
import { FakeBroadcastChannel } from './fake_broadcast_channel.ts'

const BC = FakeBroadcastChannel as unknown as typeof BroadcastChannel

/** One browser tab: its own inbox over its own fake bindings, list loaded. */
async function tab(over: Parameters<typeof prop>[0] = {}) {
  const ctx = inboxWith({
    [`get ${BASE}`]: ok({
      items: [item(ID1), item(ID2)],
      nextCursor: null,
      counts: counts(2, 2),
    }),
    [`post ${BASE}/${ID1}/read`]: ok({
      change: { action: 'read', ids: [ID1] },
      counts: counts(1, 2),
    }),
  })
  ctx.api.hydrate(prop({ counts: counts(2, 2), ...over }))
  await ctx.api.view().load()
  ctx.bindings.requests.length = 0
  return ctx
}

test.group('connectCrossTab', (group) => {
  group.each.setup(() => FakeBroadcastChannel.reset())

  test('an action in tab A updates tab B without HTTP, and nothing echoes back', async ({
    assert,
  }) => {
    const a = await tab()
    const b = await tab()
    const disposeA = connectCrossTab(a.api, { BroadcastChannel: BC })
    const disposeB = connectCrossTab(b.api, { BroadcastChannel: BC })
    const stateA = a.state()

    await a.api.read(ID1)
    await tick()

    // Tab B applied the change from the message alone.
    assert.deepEqual(b.urls(), [])
    assert.deepEqual(b.state().counts, counts(1, 2))
    assert.isNotNull(b.state().items.find((i) => i.id === ID1)!.readAt)

    // One message, from A; B received it but did not relay it.
    assert.lengthOf(FakeBroadcastChannel.posted, 1)
    assert.equal(FakeBroadcastChannel.posted[0].name, 'adonis-inertia-notifications')
    assert.deepEqual(a.urls(), [`post ${BASE}/${ID1}/read`])
    assert.notStrictEqual(a.state(), stateA)
    assert.deepEqual(a.state().counts, counts(1, 2))

    disposeA()
    disposeB()
  })

  test('the realtime echo plus the tab message never count twice in tab B', async ({ assert }) => {
    const a = await tab()
    const b = await tab()
    const disposeA = connectCrossTab(a.api, { BroadcastChannel: BC })
    const disposeB = connectCrossTab(b.api, { BroadcastChannel: BC })

    await a.api.read(ID1)
    // The server excludes A's uid, so only B gets the channel message too.
    await b.api.receive(
      { event: 'changed', change: { action: 'read', ids: [ID1] }, counts: counts(1, 2) },
      'realtime'
    )
    await tick()

    assert.deepEqual(b.state().counts, counts(1, 2))
    assert.deepEqual(a.state().counts, counts(1, 2))
    assert.lengthOf(
      b.state().items.filter((i) => i.readAt !== null),
      1
    )
    assert.lengthOf(FakeBroadcastChannel.posted, 1)
    disposeA()
    disposeB()
  })

  test('a tab ignores its own messages', async ({ assert }) => {
    const a = await tab()
    const disposeA = connectCrossTab(a.api, { BroadcastChannel: BC })
    await a.api.read(ID1)
    const own = FakeBroadcastChannel.posted[0].data as Record<string, unknown>
    const before = a.state()

    // Replay A's envelope, with different counts, from another sender.
    const raw = new FakeBroadcastChannel('adonis-inertia-notifications')
    raw.postMessage({
      ...own,
      msg: { event: 'changed', change: { action: 'unread', ids: [ID1] }, counts: counts(9, 9) },
    })
    await tick()
    assert.strictEqual(a.state(), before)
    raw.close()
    disposeA()
  })

  test('malformed messages are ignored', async ({ assert }) => {
    const b = await tab()
    const disposeB = connectCrossTab(b.api, { BroadcastChannel: BC })
    const before = b.state()
    const raw = new FakeBroadcastChannel('adonis-inertia-notifications')
    for (const junk of [
      null,
      'x',
      { tab: 'other' },
      { tab: 'other', msg: { event: 'nope', counts: counts(1, 1) } },
      { tab: 'other', msg: { event: 'arrived', id: ID1 } },
      { msg: { event: 'arrived', id: ID1, counts: counts(5, 5) } },
    ]) {
      raw.postMessage(junk)
    }
    await tick()
    assert.strictEqual(b.state(), before)
    raw.close()
    disposeB()
  })

  // Fails if the cross-tab reader lets a group change without its group (or a snooze
  // without its time) reach the store, or drops the well-formed ones.
  test('lifecycle changes from another tab: well-formed ones apply, malformed ones do not', async ({
    assert,
  }) => {
    const b = await tab()
    const disposeB = connectCrossTab(b.api, { BroadcastChannel: BC })
    const raw = new FakeBroadcastChannel('adonis-inertia-notifications')
    const scope = `${b.state().identity}||${BASE}`
    const send = (change: object) =>
      raw.postMessage({
        tab: 'other',
        scope,
        msg: { event: 'changed', change, counts: counts(2, 2) },
      })
    send({ action: 'mute', ids: [] })
    send({ action: 'snooze', ids: [ID1] })
    await tick()
    assert.isFalse(b.state().items[0].muted)
    assert.deepEqual(
      b.state().items.map((i) => i.id),
      [ID1, ID2]
    )

    send({ action: 'mute', ids: [], group: item(ID1).group })
    send({ action: 'snooze', ids: [ID1], until: new Date(Date.now() + 3_600_000).toISOString() })
    await tick()
    assert.deepEqual(
      b.state().items.map((i) => [i.id, i.muted]),
      [[ID2, true]]
    )
    raw.close()
    disposeB()
  })

  // Fails if the cross-tab reader drops a pause or a resume (the other tab would keep its
  // old bell), or lets a malformed one through.
  test('a pause or resume from another tab brings its counts, a malformed one does not', async ({
    assert,
  }) => {
    const b = await tab()
    const disposeB = connectCrossTab(b.api, { BroadcastChannel: BC })
    const raw = new FakeBroadcastChannel('adonis-inertia-notifications')
    const scope = `${b.state().identity}||${BASE}`
    const send = (change: object, c: object) =>
      raw.postMessage({ tab: 'other', scope, msg: { event: 'changed', change, counts: c } })
    const until = new Date(Date.now() + 3_600_000).toISOString()

    send({ action: 'pause', ids: [ID1] }, { ...counts(2, 2, 10), pausedUntil: until })
    send({ action: 'pause', ids: [] }, { ...counts(2, 2, 10), pausedUntil: 42 })
    await tick()
    assert.isUndefined(b.state().counts.pausedUntil)

    send({ action: 'pause', ids: [] }, { ...counts(2, 2, 10), pausedUntil: until })
    await tick()
    assert.equal(b.state().counts.pausedUntil, until)

    send({ action: 'resume', ids: [] }, { ...counts(2, 2, 20), pausedUntil: null })
    await tick()
    assert.isNull(b.state().counts.pausedUntil)
    // Items are left alone.
    assert.deepEqual(
      b.state().items.map((i) => i.id),
      [ID1, ID2]
    )
    raw.close()
    disposeB()
  })

  // Fails if the relay of a bulk change that touched no row is dropped by the other tab's
  // reader: it would miss the counts the server sent with it.
  test('a "mark all" that changed no row still reaches the other tab', async ({ assert }) => {
    const a = await tab()
    const b = await tab()
    a.table[`post ${BASE}/read`] = ok({
      change: { action: 'read', ids: [] },
      counts: counts(0, 0, 10),
    })
    const disposeA = connectCrossTab(a.api, { BroadcastChannel: BC })
    const disposeB = connectCrossTab(b.api, { BroadcastChannel: BC })
    await a.api.markAllRead()
    await tick()
    assert.deepEqual(b.state().counts, counts(0, 0, 10))
    disposeA()
    disposeB()
  })

  test('tabs of different inboxes ignore each other', async ({ assert }) => {
    // Same browser, two tenants (or a stale tab of a previous user).
    const a = await tab({ channel: 'notifications/tenants/a/users/1' })
    const b = await tab({ channel: 'notifications/tenants/b/users/1' })
    const disposeA = connectCrossTab(a.api, { BroadcastChannel: BC })
    const disposeB = connectCrossTab(b.api, { BroadcastChannel: BC })
    const before = b.state()

    await a.api.read(ID1)
    await tick()
    assert.lengthOf(FakeBroadcastChannel.posted, 1)
    assert.strictEqual(b.state(), before)
    disposeA()
    disposeB()
  })

  test('without a channel, the inbox url tells inboxes apart', async ({ assert }) => {
    const a = await tab()
    const b = await tab({ url: '/other' })
    const disposeA = connectCrossTab(a.api, { BroadcastChannel: BC })
    const disposeB = connectCrossTab(b.api, { BroadcastChannel: BC })
    const before = b.state()
    await a.api.read(ID1)
    await tick()
    assert.strictEqual(b.state(), before)
    disposeA()
    disposeB()
  })

  test('without a channel and on one url, the identity tells two users (or tenants) apart', async ({
    assert,
  }) => {
    // No realtime: the channel is null for everyone, and the url is the app's.
    const a = await tab({ channel: null, identity: 'user-1' })
    const stale = await tab({ channel: null, identity: 'user-2' })
    const same = await tab({ channel: null, identity: 'user-1' })
    assert.equal(a.state().url, stale.state().url)
    const disposers = [a, stale, same].map((t) => connectCrossTab(t.api, { BroadcastChannel: BC }))

    await a.api.read(ID1)
    await tick()

    assert.deepEqual(stale.state().counts, counts(2, 2))
    assert.isNull(stale.state().items.find((i) => i.id === ID1)!.readAt)
    assert.deepEqual(same.state().counts, counts(1, 2))
    disposers.forEach((dispose) => dispose())
  })

  test('a tab that has not seen the shared prop ignores messages', async ({ assert }) => {
    const a = await tab()
    const b = inboxWith()
    const disposeA = connectCrossTab(a.api, { BroadcastChannel: BC })
    const disposeB = connectCrossTab(b.api, { BroadcastChannel: BC })
    const before = b.state()
    await a.api.read(ID1)
    await tick()
    assert.strictEqual(b.state(), before)
    disposeA()
    disposeB()
  })

  test('a custom name isolates the channel', async ({ assert }) => {
    const a = await tab()
    const b = await tab()
    const disposeA = connectCrossTab(a.api, { BroadcastChannel: BC, name: 'other' })
    const disposeB = connectCrossTab(b.api, { BroadcastChannel: BC })
    await a.api.read(ID1)
    await tick()
    assert.equal(FakeBroadcastChannel.posted[0].name, 'other')
    assert.deepEqual(b.state().counts, counts(2, 2))
    disposeA()
    disposeB()
  })

  test('dispose closes the channel, stops relaying and is idempotent', async ({ assert }) => {
    const a = await tab()
    const b = await tab()
    const disposeA = connectCrossTab(a.api, { BroadcastChannel: BC })
    const disposeB = connectCrossTab(b.api, { BroadcastChannel: BC })
    disposeA()
    disposeA()
    assert.equal(FakeBroadcastChannel.instances.size, 1)

    await a.api.read(ID1)
    await tick()
    assert.lengthOf(FakeBroadcastChannel.posted, 0)
    assert.deepEqual(b.state().counts, counts(2, 2))
    disposeB()
    assert.equal(FakeBroadcastChannel.instances.size, 0)
  })

  test('is a no-op without BroadcastChannel', async ({ assert }) => {
    const original = globalThis.BroadcastChannel
    // @ts-expect-error simulating an environment without the API
    delete globalThis.BroadcastChannel
    try {
      const a = await tab()
      const dispose = connectCrossTab(a.api)
      await a.api.read(ID1)
      dispose()
      dispose()
      assert.deepEqual(a.state().counts, counts(1, 2))
    } finally {
      globalThis.BroadcastChannel = original
    }
  })

  // Firefox with site data blocked: the API is there, its constructor throws.
  test('is a no-op when the browser refuses BroadcastChannel', async ({ assert }) => {
    class Refused {
      constructor() {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      }
    }
    const a = await tab()
    const dispose = connectCrossTab(a.api, {
      BroadcastChannel: Refused as unknown as typeof BroadcastChannel,
    })
    await a.api.read(ID1)
    assert.deepEqual(a.state().counts, counts(1, 2))
    dispose()
  })
})
