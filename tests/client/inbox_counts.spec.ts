import { test } from '@japa/runner'

import { InboxHttp } from '../../src/client/core/http.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { createInboxCounts, onInboxReset } from '../../src/client/core/inbox_counts.ts'
import type { InboxCounts, InboxSharedProp } from '../../src/wire.ts'
import { fakeBindings, fakeClock, type RecordedRequest } from './helpers.ts'
import { BASE, ID1, ok, prop } from './inbox_setup.ts'

/**
 * The counts on their own: a bell with no list and no item behind it still
 * hydrates, takes realtime messages, refreshes and pauses.
 */

type Route =
  HttpResponseLike | ((req: RecordedRequest) => HttpResponseLike | Promise<HttpResponseLike>)

const MINUTE = 60_000
const at = (minutes: number) => new Date(minutes * MINUTE).toISOString()
const c = (stamp: number, unread = 2, pausedUntil: string | null = null): InboxCounts => ({
  unread,
  unseen: unread,
  at: stamp,
  pausedUntil,
})

function setup(routes: Record<string, Route> = {}) {
  const clock = fakeClock()
  const bindings = fakeBindings()
  bindings.respond((req) => {
    const route = routes[`${req.method} ${req.url}`]
    if (!route) return { status: 404, headers: {}, data: {} }
    return typeof route === 'function' ? route(req) : route
  })
  const http = new InboxHttp(bindings, { baseUrl: () => BASE, uid: () => null, timers: clock })
  const { api } = createInboxCounts(http, { bindings, clock })
  const state = () => api.store.getSnapshot()
  const urls = () => bindings.requests.map((r) => `${r.method} ${r.url}`)
  return { api, clock, state, urls }
}

test.group('Inbox counts | on their own', () => {
  // Fails if the counts part does not take the shared prop.
  test('hydrate takes the counts and the channel of the prop', ({ assert }) => {
    const { api, state } = setup()
    api.hydrate(prop({ counts: c(1, 3), channel: 'notifications/u1' }))
    assert.isTrue(state().ready)
    assert.equal(state().counts.unread, 3)
    assert.equal(state().channel, 'notifications/u1')
  })

  // Fails if the badge needs a list to follow an arrival.
  test('an arrival moves the badge with no list at all', async ({ assert }) => {
    const { api, state, urls } = setup()
    api.hydrate(prop({ counts: c(1, 3) }))
    const heard: string[] = []
    api.onReceive((msg) => heard.push(msg.event))

    await api.receive({ event: 'arrived', id: ID1, counts: c(2, 4) })
    assert.equal(state().counts.unread, 4)
    assert.deepEqual(heard, ['arrived'])
    // Nothing fetched the item: no item part is there.
    assert.deepEqual(urls(), [])
  })

  // Fails if a counts-only refresh asks for anything besides the counts.
  test('refresh without the lists reads only the counts', async ({ assert }) => {
    const { api, state, urls } = setup({ [`get ${BASE}/counts`]: ok({ counts: c(5, 7) }) })
    api.hydrate(prop({ counts: c(1, 3) }))

    await api.refresh({ list: false })
    assert.deepEqual(urls(), [`get ${BASE}/counts`])
    assert.equal(state().counts.unread, 7)
  })

  // Fails if logging out keeps the inbox or does not tell the reset listeners.
  test('a null prop signs out and fires the reset listeners', ({ assert }) => {
    const { api, state } = setup()
    api.hydrate(prop({ counts: c(1, 3) }))
    let resets = 0
    onInboxReset(api, () => resets++)

    api.hydrate(null)
    assert.isTrue(state().signedOut)
    assert.isTrue(state().inboxAbsent)
    assert.equal(state().counts.unread, 0)
    assert.equal(resets, 1)
  })

  // Fails if the pause timer is not armed and disarmed by the counts alone.
  test('the pause timer follows the counts and the logout', async ({ assert }) => {
    const { api, clock, state } = setup()
    const paused = (counts: InboxCounts): InboxSharedProp =>
      prop({ counts, pause: { presets: [30, 'tomorrow'] } })
    api.hydrate(paused(c(1, 2, at(30))))
    assert.equal(state().pausedUntil, at(30))
    assert.equal(clock.pending(), 1)

    await api.receive({ event: 'changed', change: { action: 'resume', ids: [] }, counts: c(5) })
    assert.isNull(state().pausedUntil)
    assert.equal(clock.pending(), 0)

    await api.receive({
      event: 'changed',
      change: { action: 'pause', ids: [] },
      counts: c(6, 2, at(60)),
    })
    assert.equal(clock.pending(), 1)

    api.hydrate(null)
    assert.isNull(state().pausedUntil)
    assert.equal(clock.pending(), 0)
  })

  // Fails if the panel's open state is not in the shared state.
  test('setPanelOpen shows in the snapshot', ({ assert }) => {
    const { api, state } = setup()
    assert.isFalse(state().panelOpen)
    api.setPanelOpen(true)
    assert.isTrue(state().panelOpen)
    const before = state()
    api.setPanelOpen(true)
    assert.strictEqual(state(), before)
    api.setPanelOpen(false)
    assert.isFalse(state().panelOpen)
  })

  // Fails if a logout closes the panel: it belongs to the page, not the inbox.
  test('the panel stays open through a logout', ({ assert }) => {
    const { api, state } = setup()
    api.hydrate(prop({ counts: c(1, 3) }))
    api.setPanelOpen(true)
    api.hydrate(null)
    assert.isTrue(state().signedOut)
    assert.isTrue(state().panelOpen)
  })
})
