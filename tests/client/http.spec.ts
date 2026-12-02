import { test } from '@japa/runner'

import { InboxAbortedError as ClientAbortedError } from '../../src/client/core/index.ts'
import { InboxAbortedError as ReactAbortedError } from '../../src/client/react/index.ts'
import { runItemAction } from '../../src/client/core/actions.ts'
import { InboxHttp, InboxHttpError, InboxTimeoutError } from '../../src/client/core/http.ts'
import { createInboxApi } from '../../src/client/core/inbox_store.ts'
import { TRANSMIT_UID_HEADER } from '../../src/wire.ts'
import { fakeBindings, fakeClock } from './helpers.ts'
import { BASE, ID1, counts, item, prop, tick } from './inbox_setup.ts'

const ID = '0190b6e2-7c1a-7b3e-9a4f-1d2c3b4a5e6f'

function setup(opts: { base?: () => string; uid?: () => string | null } = {}) {
  const bindings = fakeBindings()
  const http = new InboxHttp(bindings, {
    baseUrl: opts.base ?? (() => '/notifications'),
    uid: opts.uid ?? (() => null),
  })
  return { bindings, http }
}

test.group('InboxHttp', () => {
  test('list builds the query string and omits missing params', async ({ assert }) => {
    const { bindings, http } = setup()
    await http.list({ filter: 'unread', cursor: 'c' })
    await http.list({ category: 'billing', cursor: null, perPage: 20 })
    await http.list({})

    assert.deepEqual(
      bindings.requests.map((r) => [r.method, r.url]),
      [
        ['get', '/notifications?filter=unread&cursor=c'],
        ['get', '/notifications?category=billing&per_page=20'],
        ['get', '/notifications'],
      ]
    )
  })

  test('list returns the parsed body', async ({ assert }) => {
    const { bindings, http } = setup()
    const body = { items: [], nextCursor: null, counts: { unread: 1, unseen: 2, at: 0 } }
    bindings.respond(() => ({ status: 200, headers: {}, data: body }))
    assert.deepEqual(await http.list({}), body)
  })

  test('counts and item hit their routes', async ({ assert }) => {
    const { bindings, http } = setup()
    await http.counts()
    await http.item(ID)
    await http.item('a/b c')
    assert.deepEqual(
      bindings.requests.map((r) => [r.method, r.url]),
      [
        ['get', '/notifications/counts'],
        ['get', `/notifications/${ID}`],
        ['get', '/notifications/a%2Fb%20c'],
      ]
    )
  })

  test('act posts to /<id>/<action> with the body', async ({ assert }) => {
    const { bindings, http } = setup()
    await http.act(ID, 'read')
    await http.act(ID, 'complete', { action: 1, message: 'ok' })
    assert.deepEqual(
      bindings.requests.map((r) => [r.method, r.url, r.data]),
      [
        ['post', `/notifications/${ID}/read`, undefined],
        ['post', `/notifications/${ID}/complete`, { action: 1, message: 'ok' }],
      ]
    )
  })

  test('bulk and batch post to their routes', async ({ assert }) => {
    const { bindings, http } = setup()
    await http.bulk('read', { before: ID })
    await http.bulk('seen')
    await http.batch('archive', [ID])
    await http.seenItems([ID])
    await http.bulk('archive', { before: ID, category: 'billing' })
    await http.list({ filter: 'unread', tab: 'urgent', category: 'billing' })
    assert.deepEqual(
      bindings.requests.map((r) => [r.method, r.url, r.data]),
      [
        ['post', '/notifications/read', { before: ID }],
        ['post', '/notifications/seen', undefined],
        ['post', '/notifications/batch', { action: 'archive', ids: [ID] }],
        ['post', '/notifications/seen/items', { ids: [ID] }],
        ['post', '/notifications/archive', { before: ID, category: 'billing' }],
        ['get', '/notifications?filter=unread&tab=urgent&category=billing', undefined],
      ]
    )
  })

  test('sends the transmit uid header only when there is one', async ({ assert }) => {
    let uid: string | null = 'uid-1'
    const { bindings, http } = setup({ uid: () => uid })
    await http.counts()
    uid = null
    await http.counts()
    assert.equal(bindings.requests[0].headers[TRANSMIT_UID_HEADER], 'uid-1')
    assert.notProperty(bindings.requests[1].headers, TRANSMIT_UID_HEADER)
  })

  test('a non 2xx status rejects with InboxHttpError', async ({ assert }) => {
    const { bindings, http } = setup()
    bindings.respond(() => ({ status: 404, headers: {}, data: { message: 'Not found' } }))
    try {
      await http.item(ID)
      assert.fail('should have rejected')
    } catch (error) {
      assert.instanceOf(error, InboxHttpError)
      assert.equal((error as InboxHttpError).status, 404)
      assert.deepEqual((error as InboxHttpError).body, { message: 'Not found' })
    }
  })

  test('reads the base url on every call', async ({ assert }) => {
    let base = '/notifications'
    const { bindings, http } = setup({ base: () => base })
    await http.counts()
    base = '/t/acme/notifications/'
    await http.counts()
    assert.deepEqual(
      bindings.requests.map((r) => r.url),
      ['/notifications/counts', '/t/acme/notifications/counts']
    )
  })
})

/**
 * Bindings whose requests answer only when the test says so (or never),
 * recording the abort signal each one was given.
 */
function hangingBindings() {
  const bindings = fakeBindings()
  const signals: Array<AbortSignal | undefined> = []
  const answers: Array<(res: { status: number; headers: {}; data: unknown }) => void> = []
  bindings.request = (method, url, data, headers = {}, opts = {}) => {
    bindings.requests.push({ method, url, data, headers })
    signals.push(opts.signal)
    return new Promise((resolve) => answers.push(resolve))
  }
  return { bindings, signals, answers }
}

test.group('InboxHttp | request timeout', () => {
  // Fails if a request without an answer waits for good, or is left running.
  test('a request with no answer fails after the timeout, and is aborted', async ({ assert }) => {
    const clock = fakeClock()
    const { bindings, signals } = hangingBindings()
    const http = new InboxHttp(bindings, {
      baseUrl: () => BASE,
      uid: () => null,
      timeout: 1000,
      timers: clock,
    })
    const counting = http.counts()
    clock.advance(999)
    assert.isFalse(signals[0]!.aborted)
    clock.advance(1)
    await assert.rejects(() => counting, InboxTimeoutError)
    assert.isTrue(signals[0]!.aborted)
  })

  // Fails if the timer outlives an answered request.
  test('an answer in time clears the timer', async ({ assert }) => {
    const clock = fakeClock()
    const { bindings, answers } = hangingBindings()
    const http = new InboxHttp(bindings, { baseUrl: () => BASE, uid: () => null, timers: clock })
    const counting = http.counts()
    assert.equal(clock.pending(), 1)
    answers[0]({ status: 200, headers: {}, data: { counts: counts(1, 1) } })
    assert.deepEqual(await counting, { counts: counts(1, 1) })
    assert.equal(clock.pending(), 0)
  })

  // Fails if a timed-out action keeps its item locked, stays applied or says nothing.
  test('a timed-out action rolls back, sets actionError and releases pendingActions', async ({
    assert,
  }) => {
    const clock = fakeClock()
    const { bindings, answers } = hangingBindings()
    const http = new InboxHttp(bindings, {
      baseUrl: () => BASE,
      uid: () => null,
      timeout: 1000,
      timers: clock,
    })
    const api = createInboxApi(http, { bindings })
    api.hydrate(prop({ counts: counts(1, 1) }))
    const action = { ...item(ID1).actions[0], url: null, result: 'Done' }
    // Read already, so the action sends one request: its completion.
    const read = '2026-12-01T10:00:00.000Z'
    const target = item(ID1, { actions: [action], readAt: read, seenAt: read })
    const view = api.view()
    const loading = view.load()
    answers[0]({
      status: 200,
      headers: {},
      data: { items: [target], nextCursor: null, counts: counts(1, 1) },
    })
    await loading

    const running = runItemAction(api, target, 0, bindings)
    await tick()
    assert.deepEqual(api.store.getSnapshot().pendingActions, { [ID1]: 0 })
    assert.isNotNull(view.store.getSnapshot().items[0].result)
    clock.advance(1000)
    // The outcome is unknown: the item and the counts are read again, and
    // those requests get no answer either.
    await tick()
    clock.advance(1000)
    await running

    assert.instanceOf(api.store.getSnapshot().actionError, InboxTimeoutError)
    assert.deepEqual(api.store.getSnapshot().pendingActions, {})
    assert.isNull(view.store.getSnapshot().items[0].result)
  })

  // Fails if a timed-out load leaves the list loading for good instead of an error a retry clears.
  test('a timed-out load ends in the list error, and a retry loads', async ({ assert }) => {
    const clock = fakeClock()
    const { bindings, answers } = hangingBindings()
    const http = new InboxHttp(bindings, {
      baseUrl: () => BASE,
      uid: () => null,
      timeout: 1000,
      timers: clock,
    })
    const api = createInboxApi(http, { bindings })
    api.hydrate(prop({ counts: counts(1, 1) }))
    const view = api.view()
    const loading = view.load()
    clock.advance(1000)
    await loading
    assert.instanceOf(view.store.getSnapshot().error, InboxTimeoutError)
    assert.isFalse(view.store.getSnapshot().loading)

    const again = view.load()
    answers[1]({
      status: 200,
      headers: {},
      data: { items: [item(ID1)], nextCursor: null, counts: counts(1, 1) },
    })
    await again
    assert.isNull(view.store.getSnapshot().error)
    assert.lengthOf(view.store.getSnapshot().items, 1)
  })
})

test.group('InboxHttp | requests in flight when the store lets go', () => {
  function live() {
    const clock = fakeClock()
    const { bindings, signals, answers } = hangingBindings()
    const http = new InboxHttp(bindings, {
      baseUrl: () => BASE,
      uid: () => null,
      timeout: 1000,
      timers: clock,
    })
    const api = createInboxApi(http, { bindings })
    api.hydrate(prop({ counts: counts(1, 1) }))
    return { clock, signals, answers, api }
  }

  // Fails if destroy() leaves its requests running, or their timeout timers alive (up to
  // 30 s each), or an aborted request lands in the state as an error.
  test('destroy aborts every request in flight and clears its timer', async ({ assert }) => {
    const { clock, signals, api } = live()
    const view = api.view()
    const loading = view.load()
    const counting = api.refresh({ list: false })
    assert.equal(clock.pending(), 2)
    const before = view.store.getSnapshot()

    api.destroy()
    assert.isTrue(signals.every((signal) => signal!.aborted))
    assert.equal(clock.pending(), 0)
    await loading
    await counting
    await tick()
    assert.strictEqual(view.store.getSnapshot(), before)
    assert.isNull(api.store.getSnapshot().actionError)
  })

  // Fails if an identity switch leaves the previous inbox's requests running, or their
  // abort shows as the new inbox's error.
  test("an identity switch aborts the previous inbox's requests, silently", async ({ assert }) => {
    const { clock, signals, answers, api } = live()
    const view = api.view()
    const off = view.store.subscribe(() => {})
    const loading = view.load()
    api.hydrate(prop({ identity: 'someone-else', counts: counts(0, 0) }))
    assert.isTrue(signals[0]!.aborted)
    await loading
    // The new inbox's own load is not aborted, and its answer lands.
    assert.isFalse(signals.at(-1)!.aborted)
    answers.at(-1)!({
      status: 200,
      headers: {},
      data: { items: [item(ID1)], nextCursor: null, counts: counts(1, 1) },
    })
    await tick()
    assert.isNull(view.store.getSnapshot().error)
    assert.lengthOf(view.store.getSnapshot().items, 1)
    assert.equal(clock.pending(), 0)
    off()
  })

  // Fails if mutes() resolves [] when an identity switch abandons it (a screen would show
  // "no muted threads" for the wrong reason), or rejects with an error a screen cannot
  // tell apart: it rejects with InboxAbortedError, exported from both client entries.
  test('mutes() abandoned by an identity switch rejects with InboxAbortedError', async ({
    assert,
  }) => {
    const { api } = live()
    const listing = api.mutes()
    api.hydrate(prop({ identity: 'someone-else', counts: counts(0, 0) }))
    let error: unknown
    try {
      await listing
    } catch (caught) {
      error = caught
    }
    assert.instanceOf(error, ClientAbortedError)
    assert.strictEqual(ClientAbortedError, ReactAbortedError)
  })

  // Fails if mutes() answered after the store moved to another inbox resolves with the
  // previous user's threads, or [] (the request was not aborted in time).
  test('mutes() answered for the previous inbox rejects, and hands over nothing', async ({
    assert,
  }) => {
    const { api, answers } = live()
    const listing = api.mutes()
    // The answer is on its way when the identity changes.
    answers[0]!({
      status: 200,
      headers: {},
      data: { mutes: [{ group: 'g', mutedAt: '2026-12-01T10:00:00.000Z' }], counts: counts(1, 1) },
    })
    api.hydrate(prop({ identity: 'someone-else', counts: counts(0, 0) }))
    let error: unknown
    try {
      await listing
    } catch (caught) {
      error = caught
    }
    assert.instanceOf(error, ClientAbortedError)
  })
})
