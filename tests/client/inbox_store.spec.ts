import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'

import { InboxHttp, InboxHttpError } from '../../src/client/core/http.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import {
  createInboxApi,
  fetchInboxItem,
  inboxStats,
  onInboxReset,
  onInboxSnooze,
  serverViewState,
  setInboxRealtime,
  type InboxState,
} from '../../src/client/core/inbox_store.ts'
import type {
  InboxCounts,
  InboxItem,
  InboxSharedProp,
  ListResponse,
  RealtimeMessage,
} from '../../src/wire.ts'
import { connectRealtime } from '../../src/client/core/realtime.ts'
import { fakeAdapter } from './fake_adapter.ts'
import { fakeBindings, type RecordedRequest } from './helpers.ts'

const load = (name: string) => JSON.parse(readFileSync(`tests/fixtures/${name}`, 'utf8'))
const itemFixture: InboxItem = load('inbox_item.json')
const listFixture: ListResponse = load('list_response.json')
const propFixture: InboxSharedProp = load('shared_prop.json')

const BASE = '/_notifications'
// UUID v7-like ids, newest first (they sort as strings).
const ID1 = '0192f1c0-7a3b-7c1e-9d4f-000000000003'
const ID2 = '0192f1c0-7a3b-7c1e-9d4f-000000000002'
const ID3 = '0192f1c0-7a3b-7c1e-9d4f-000000000001'

function item(id: string, over: Partial<InboxItem> = {}): InboxItem {
  return {
    ...itemFixture,
    id,
    readAt: null,
    seenAt: null,
    archivedAt: null,
    result: null,
    ...over,
  }
}

const ok = (data: unknown): HttpResponseLike => ({ status: 200, headers: {}, data })
const fail = (status = 500): HttpResponseLike => ({ status, headers: {}, data: { error: 'x' } })
const counts = (unread: number, unseen: number, at = 0): InboxCounts => ({
  unread,
  unseen,
  at,
})

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

type Route = (req: RecordedRequest) => HttpResponseLike | Promise<HttpResponseLike>

/** Routes keyed by `method url`; unknown routes answer 404. */
function setup(routes: Record<string, Route | HttpResponseLike> = {}) {
  const bindings = fakeBindings()
  const table = { ...routes }
  bindings.respond((req) => {
    const route = table[`${req.method} ${req.url}`]
    if (!route) return fail(404)
    return typeof route === 'function' ? route(req) : route
  })
  const http = new InboxHttp(bindings, { baseUrl: () => BASE, uid: () => null })
  const api = createInboxApi(http, { bindings })
  // The shared state and the default view, as `useNotifications()` merges
  // them; the same object while neither changes, so identity checks hold.
  let memo: { s: object; v: object; merged: InboxState } | null = null
  const state = (): InboxState => {
    const s = api.store.getSnapshot()
    const v = api.view().store.getSnapshot()
    if (memo?.s !== s || memo.v !== v) memo = { s, v, merged: { ...s, ...v } }
    return memo.merged
  }
  const urls = () => bindings.requests.map((r) => `${r.method} ${r.url}`)
  return { bindings, api, state, table, urls }
}

const prop = (over: Partial<InboxSharedProp> = {}): InboxSharedProp => ({
  ...propFixture,
  // The fixture stamps its counts with a placeholder; tests order them by hand.
  // Without `latest` and `visible` (a server from before them), as the tests written before
  // it expect; a test that needs the mark gives it.
  counts: { ...propFixture.counts, at: 0, latest: undefined, visible: undefined },
  url: BASE,
  ...over,
})

const list = (items: InboxItem[], c = counts(2, 2), nextCursor: string | null = null) =>
  ok({ items, nextCursor, counts: c })

/** A hydrated store with a loaded 'all' list of three unread, unseen items. */
async function loaded(routes: Record<string, Route | HttpResponseLike> = {}) {
  const ctx = setup({
    [`get ${BASE}`]: list([item(ID1), item(ID2), item(ID3)], counts(3, 3)),
    ...routes,
  })
  ctx.api.hydrate(prop({ counts: counts(3, 3) }))
  await ctx.api.view().load()
  ctx.bindings.requests.length = 0
  return ctx
}

const change = (action: string, ids: string[], c: InboxCounts) =>
  ok({ change: { action, ids }, counts: c })

test.group('Inbox store | hydrate', () => {
  test('starts empty, with a frozen server snapshot', ({ assert }) => {
    const { api, state } = setup()
    assert.isFalse(state().ready)
    assert.deepEqual(state().items, [])
    assert.isTrue(Object.isFrozen(api.store.getServerSnapshot()))
    assert.strictEqual(api.store.getServerSnapshot(), api.store.getServerSnapshot())
  })

  test('copies the shared prop', ({ assert }) => {
    const { api, state } = setup()
    api.hydrate({ ...propFixture, counts: { ...propFixture.counts, at: 5 } })
    assert.isTrue(state().ready)
    assert.equal(state().url, propFixture.url)
    assert.equal(state().channel, null)
    assert.deepEqual(state().allowedActions, propFixture.allowedActions)
    assert.deepEqual(state().counts, { ...propFixture.counts, at: 5 })
    assert.equal(state().revision, propFixture.revision)
  })

  test('same revision does nothing', async ({ assert }) => {
    const { api, state, bindings } = await loaded()
    const before = state()
    api.hydrate(prop({ counts: counts(3, 3) }))
    assert.strictEqual(state(), before)
    assert.lengthOf(bindings.requests, 0)
  })

  test('new revision while loaded reloads in the background', async ({ assert }) => {
    const { api, state, table, urls } = await loaded()
    const answer = deferred<HttpResponseLike>()
    table[`get ${BASE}`] = () => answer.promise
    api.hydrate(prop({ revision: 'r2', counts: counts(4, 4) }))

    // The current list stays visible and no loading flag flashes.
    assert.lengthOf(state().items, 3)
    assert.isFalse(state().loading)
    assert.deepEqual(urls(), [`get ${BASE}`])

    answer.resolve(list([item(ID1)], counts(1, 1)))
    await new Promise((r) => setTimeout(r, 0))
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1]
    )
    assert.deepEqual(state().counts, counts(1, 1))
    assert.equal(state().revision, 'r2')
  })

  test('new revision before loading only updates the counts', ({ assert }) => {
    const { api, state, bindings } = setup()
    api.hydrate(prop())
    api.hydrate(prop({ revision: 'r2', counts: counts(9, 9) }))
    assert.deepEqual(state().counts, counts(9, 9))
    assert.lengthOf(bindings.requests, 0)
  })

  test('a new user with the same revision takes over channel and counts', ({ assert }) => {
    // Both users have no notifications yet, so both revisions are null.
    const { api, state, bindings } = setup()
    api.hydrate(prop({ channel: 'notifications/users/1', revision: null, counts: counts(0, 0) }))
    api.hydrate(prop({ channel: 'notifications/users/2', revision: null, counts: counts(3, 3) }))
    assert.equal(state().channel, 'notifications/users/2')
    assert.deepEqual(state().counts, counts(3, 3))
    assert.lengthOf(bindings.requests, 0)
  })

  test('same revision still adopts the counts and allowed actions of the prop', ({ assert }) => {
    const { api, state } = setup()
    api.hydrate(prop({ revision: 'r1', counts: counts(1, 1) }))
    api.hydrate(prop({ revision: 'r1', counts: counts(2, 1), allowedActions: ['read'] }))
    assert.deepEqual(state().counts, counts(2, 1))
    assert.deepEqual(state().allowedActions, ['read'])
  })

  test('a channel change clears the list and drops answers for the old user', async ({
    assert,
  }) => {
    const { api, state, table } = await loaded()
    const page = deferred<HttpResponseLike>()
    const action = deferred<HttpResponseLike>()
    table[`get ${BASE}?filter=unread`] = () => page.promise
    table[`post ${BASE}/${ID1}/read`] = () => action.promise
    const seen: RealtimeMessage[] = []
    api.onChange((m) => seen.push(m))
    const loading = api.view().load('unread')
    const reading = api.read(ID1)

    api.hydrate(prop({ channel: 'notifications/users/2', counts: counts(5, 5) }))
    assert.equal(state().channel, 'notifications/users/2')
    assert.deepEqual(state().items, [])
    assert.isFalse(state().loaded)
    assert.isFalse(state().loading)
    assert.isNull(state().nextCursor)
    assert.deepEqual(state().counts, counts(5, 5))

    page.resolve(list([item(ID2)], counts(1, 1)))
    action.resolve(change('read', [ID1], counts(0, 0)))
    await loading
    await reading
    // Nothing of the previous user leaks into the new one.
    assert.deepEqual(state().items, [])
    assert.deepEqual(state().counts, counts(5, 5))
    assert.deepEqual(seen, [])
  })

  test('a url change is a new inbox too', async ({ assert }) => {
    const { api, state } = await loaded()
    api.hydrate(prop({ url: '/other', counts: counts(3, 3) }))
    assert.equal(state().url, '/other')
    assert.isFalse(state().loaded)
    assert.deepEqual(state().items, [])
  })

  test('null clears the state (logout)', async ({ assert }) => {
    const { api, state } = await loaded()
    api.hydrate(null)
    assert.isFalse(state().ready)
    assert.isFalse(state().loaded)
    assert.deepEqual(state().items, [])
    assert.deepEqual(state().counts, counts(0, 0))
    assert.isNull(state().revision)
  })
})

test.group('Inbox store | load', () => {
  test('a load before the shared prop waits for it, then loads its filter', async ({ assert }) => {
    // A page's mount effect may run before Inertia reports the first page.
    const { api, state, urls } = setup({
      [`get ${BASE}?filter=unread`]: list([item(ID1)], counts(1, 1)),
    })
    let done = false
    const loading = api
      .view()
      .load('unread')
      .then(() => (done = true))
    await new Promise((r) => setTimeout(r, 0))
    assert.deepEqual(urls(), [])
    assert.isFalse(done)
    assert.isTrue(state().loading)
    assert.equal(state().filter, 'unread')
    assert.isFalse(state().loaded)

    api.hydrate(prop())
    await loading
    assert.deepEqual(urls(), [`get ${BASE}?filter=unread`])
    assert.isTrue(state().loaded)
    assert.isFalse(state().loading)
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1]
    )
  })

  test('two loads before the shared prop fetch once, the last filter', async ({ assert }) => {
    const { api, state, urls } = setup({ [`get ${BASE}`]: list([item(ID2)]) })
    const first = api.view().load('unread')
    const second = api.view().load('all')
    api.hydrate(prop())
    await Promise.all([first, second])
    assert.deepEqual(urls(), [`get ${BASE}`])
    assert.equal(state().filter, 'all')
    assert.isTrue(state().loaded)
  })

  test('a logged-out prop ends a load that was waiting, without a request', async ({ assert }) => {
    const { api, state, urls } = setup()
    const loading = api.view().load()
    api.hydrate(null)
    await loading
    assert.deepEqual(urls(), [])
    assert.isFalse(state().loading)
    assert.isFalse(state().loaded)
  })

  test('a page that says nothing about the inbox ends a waiting load', async ({ assert }) => {
    const { api, state, urls } = setup()
    const loading = api.view().load()
    api.hydrate(undefined)
    await loading
    assert.deepEqual(urls(), [])
    assert.isFalse(state().loading)
    assert.isFalse(state().loaded)
    assert.isFalse(state().ready)
  })

  test('load replaces items, cursor and counts', async ({ assert }) => {
    const { api, state, urls } = setup({ [`get ${BASE}`]: ok(listFixture) })
    api.hydrate(prop())
    const pending = api.view().load()
    assert.isTrue(state().loading)
    await pending
    assert.isFalse(state().loading)
    assert.isTrue(state().loaded)
    assert.deepEqual(state().items, listFixture.items)
    assert.equal(state().nextCursor, listFixture.nextCursor)
    assert.deepEqual(state().counts, listFixture.counts)
    assert.deepEqual(urls(), [`get ${BASE}`])
  })

  test('load with a filter sends it and switches the filter', async ({ assert }) => {
    const { api, state, urls } = setup({ [`get ${BASE}?filter=archived`]: list([]) })
    api.hydrate(prop())
    await api.view().load('archived')
    assert.equal(state().filter, 'archived')
    assert.deepEqual(urls(), [`get ${BASE}?filter=archived`])
  })

  test('loadMore appends and stops at a null cursor', async ({ assert }) => {
    const { api, state, urls } = setup({
      [`get ${BASE}`]: list([item(ID1)], counts(3, 3), ID1),
      [`get ${BASE}?cursor=${ID1}`]: list([item(ID2), item(ID3)], counts(3, 3), null),
    })
    api.hydrate(prop())
    await api.view().load()
    await api.view().loadMore()
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1, ID2, ID3]
    )
    assert.isNull(state().nextCursor)
    await api.view().loadMore()
    assert.lengthOf(urls(), 2)
  })

  test('concurrent loads do not interleave: the last one wins', async ({ assert }) => {
    const first = deferred<HttpResponseLike>()
    const { api, state } = setup({
      [`get ${BASE}?filter=unread`]: () => first.promise,
      [`get ${BASE}?filter=archived`]: list([item(ID3, { archivedAt: 'x' })]),
    })
    api.hydrate(prop())
    const a = api.view().load('unread')
    const b = api.view().load('archived')
    await b
    first.resolve(list([item(ID1)]))
    await a
    assert.equal(state().filter, 'archived')
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID3]
    )
    assert.isFalse(state().loading)
  })

  test('a failed load exposes the error without throwing', async ({ assert }) => {
    const { api, state, table } = setup({ [`get ${BASE}`]: fail(500) })
    api.hydrate(prop())
    await api.view().load()
    assert.instanceOf(state().error, InboxHttpError)
    assert.isFalse(state().loading)

    table[`get ${BASE}`] = list([])
    await api.view().load()
    assert.isNull(state().error)
  })
})

test.group('Inbox store | optimistic actions', () => {
  test('read marks read and seen locally, then adopts server counts', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, state, urls } = await loaded({
      [`post ${BASE}/${ID2}/read`]: () => answer.promise,
    })
    // Live realtime: the answer's higher unread is the message's to explain (without
    // realtime the lists would catch up with a reload, see `takeAnswerCounts`).
    setInboxRealtime(api, true)
    const untouched = state().items[0]
    const pending = api.read(ID2)

    const mid = state().items[1]
    assert.isString(mid.readAt)
    assert.isString(mid.seenAt)
    assert.deepEqual(state().counts, counts(2, 2))
    // Unchanged rows keep their identity.
    assert.strictEqual(state().items[0], untouched)

    answer.resolve(change('read', [ID2], counts(7, 5)))
    await pending
    assert.deepEqual(state().counts, counts(7, 5))
    assert.deepEqual(urls(), [`post ${BASE}/${ID2}/read`])
  })

  // Fails if an answer short of another own change still in flight (the server has not
  // applied it yet, the optimistic counts have) is taken for an unannounced arrival and
  // reloads the lists for nothing.
  test('two reads in flight: the first answer, above the optimistic counts, reloads nothing', async ({
    assert,
  }) => {
    const first = deferred<HttpResponseLike>()
    const second = deferred<HttpResponseLike>()
    const { api, state, urls } = await loaded({
      [`post ${BASE}/${ID1}/read`]: () => first.promise,
      [`post ${BASE}/${ID2}/read`]: () => second.promise,
    })
    const a = api.read(ID1)
    const b = api.read(ID2)
    // The server applied the first read only: one more unread than the optimistic count.
    const optimistic = state().counts.unread
    first.resolve(change('read', [ID1], counts(optimistic + 1, optimistic + 1)))
    await a
    await tick()
    second.resolve(change('read', [ID2], counts(optimistic, optimistic)))
    await b
    await tick()
    assert.deepEqual(urls(), [`post ${BASE}/${ID1}/read`, `post ${BASE}/${ID2}/read`])
  })

  // Fails if an arrival is missed around overlapping own writes: own reads keep lowering
  // the unread count, so the last answer's unread looks level with an earlier one, and
  // only its newer mark tells the arrival.
  test('overlapping own writes: the newer mark of the last answer reloads', async ({ assert }) => {
    const first = deferred<HttpResponseLike>()
    const second = deferred<HttpResponseLike>()
    const third = deferred<HttpResponseLike>()
    // The counts with their `latest` mark, which tells the arrival: NEW on top.
    const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000009'
    const mark = (c: InboxCounts, latest: string): InboxCounts => ({ ...c, latest })
    const { api, state, urls } = await loaded({
      [`get ${BASE}`]: list([item(ID1), item(ID2), item(ID3)], mark(counts(3, 3), ID1)),
      [`post ${BASE}/${ID1}/read`]: () => first.promise,
      [`post ${BASE}/${ID2}/read`]: () => second.promise,
      [`post ${BASE}/${ID3}/read`]: () => third.promise,
    })
    const a = api.read(ID1)
    const b = api.read(ID2)
    // 1 unread left, by the optimistic counts.
    assert.equal(state().counts.unread, 1)
    // The server applied the first read only: put aside, as the second one's change.
    first.resolve(change('read', [ID1], mark(counts(2, 2, 1), ID1)))
    await a
    const c = api.read(ID3)
    second.resolve(change('read', [ID2], mark(counts(1, 1, 2), ID1)))
    await b
    // The three reads leave 0 unread; 1 means something arrived meanwhile.
    third.resolve(change('read', [ID3], mark(counts(1, 1, 3), NEW)))
    await c
    await tick()
    assert.deepEqual(urls(), [
      `post ${BASE}/${ID1}/read`,
      `post ${BASE}/${ID2}/read`,
      `post ${BASE}/${ID3}/read`,
      `get ${BASE}`,
    ])
  })

  test('unread clears readAt only', async ({ assert }) => {
    const ctx = setup({
      [`get ${BASE}`]: list([item(ID1, { readAt: 'a', seenAt: 'b' })], counts(0, 0)),
      [`post ${BASE}/${ID1}/unread`]: change('unread', [ID1], counts(1, 0)),
    })
    ctx.api.hydrate(prop())
    await ctx.api.view().load()
    const pending = ctx.api.unread(ID1)
    assert.isNull(ctx.state().items[0].readAt)
    assert.equal(ctx.state().items[0].seenAt, 'b')
    assert.deepEqual(ctx.state().counts, counts(1, 0))
    await pending
  })

  test('archive removes the item outside the archived filter', async ({ assert }) => {
    const { api, state } = await loaded({
      [`post ${BASE}/${ID1}/archive`]: change('archive', [ID1], counts(2, 2)),
    })
    const pending = api.archive(ID1)
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID2, ID3]
    )
    assert.deepEqual(state().counts, counts(2, 2))
    await pending
  })

  test('archive keeps the item in the archived filter; unarchive removes it', async ({
    assert,
  }) => {
    const ctx = setup({
      [`get ${BASE}?filter=archived`]: list([item(ID1, { archivedAt: 'x' })], counts(0, 0)),
      [`post ${BASE}/${ID1}/unarchive`]: change('unarchive', [ID1], counts(1, 1)),
    })
    ctx.api.hydrate(prop())
    await ctx.api.view().load('archived')
    const pending = ctx.api.unarchive(ID1)
    assert.deepEqual(ctx.state().items, [])
    assert.deepEqual(ctx.state().counts, counts(1, 1))
    await pending
  })

  test('remove takes the item out and posts delete', async ({ assert }) => {
    const { api, state, urls } = await loaded({
      [`post ${BASE}/${ID2}/delete`]: change('delete', [ID2], counts(2, 2)),
    })
    await api.remove(ID2)
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1, ID3]
    )
    assert.deepEqual(urls(), [`post ${BASE}/${ID2}/delete`])
  })

  test('complete stores the result, marks read and sends the action', async ({ assert }) => {
    const { api, state, bindings } = await loaded({
      [`post ${BASE}/${ID1}/complete`]: change('complete', [ID1], counts(2, 2)),
    })
    await api.complete(ID1, 2)
    const done = state().items[0]
    assert.equal(done.result?.action, 2)
    assert.isString(done.readAt)
    assert.deepEqual(bindings.requests[0].data, { action: 2 })
  })

  test('a failed action restores the exact previous snapshot and sets error', async ({
    assert,
  }) => {
    const { api, state } = await loaded({ [`post ${BASE}/${ID1}/read`]: fail(500) })
    const before = state()
    await api.read(ID1)
    assert.strictEqual(state().items, before.items)
    assert.strictEqual(state().counts, before.counts)
    assert.isNull(state().items[0].readAt)
    assert.instanceOf(state().actionError, InboxHttpError)
    assert.equal((state().actionError as InboxHttpError).status, 500)
  })

  test('a failed archive puts the item back in place', async ({ assert }) => {
    const { api, state } = await loaded({
      [`post ${BASE}/${ID2}/archive`]: () => Promise.reject(new Error('network down')),
    })
    await api.archive(ID2)
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1, ID2, ID3]
    )
    assert.deepEqual(state().counts, counts(3, 3))
    assert.equal((state().actionError as Error).message, 'network down')
  })

  test('the next action clears the error', async ({ assert }) => {
    const { api, state } = await loaded({
      [`post ${BASE}/${ID1}/read`]: fail(500),
      [`post ${BASE}/${ID2}/read`]: change('read', [ID2], counts(2, 2)),
    })
    await api.read(ID1)
    assert.isNotNull(state().actionError)
    await api.read(ID2)
    assert.isNull(state().actionError)
  })

  test('overlapping actions: only the failed one is undone and counts resync', async ({
    assert,
  }) => {
    const a = deferred<HttpResponseLike>()
    const b = deferred<HttpResponseLike>()
    const { api, state, urls } = await loaded({
      [`post ${BASE}/${ID1}/read`]: () => a.promise,
      [`post ${BASE}/${ID2}/read`]: () => b.promise,
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2) }),
    })
    const pa = api.read(ID1)
    const pb = api.read(ID2)
    assert.deepEqual(state().counts, counts(1, 1))

    // The first one fails while the second is still in flight.
    a.resolve(fail(500))
    await pa
    assert.isNull(state().items[0].readAt)
    assert.isString(state().items[1].readAt)
    assert.deepEqual(state().counts, counts(2, 2))
    assert.include(urls(), `get ${BASE}/counts`)
    assert.isNotNull(state().actionError)

    b.resolve(change('read', [ID2], counts(2, 2)))
    await pb
    assert.isString(state().items[1].readAt)
    assert.isNull(state().items[0].readAt)
  })

  test('markAllRead sends before = newest loaded id and reads the list', async ({ assert }) => {
    const { api, state, bindings } = await loaded({
      [`post ${BASE}/read`]: change('read', [ID1, ID2, ID3], counts(0, 0)),
    })
    const pending = api.markAllRead()
    assert.isTrue(state().items.every((i) => i.readAt !== null && i.seenAt !== null))
    assert.deepEqual(state().counts, counts(0, 0))
    await pending
    assert.deepEqual(bindings.requests[0].data, { before: ID1 })
  })

  test('markAllSeen sends before and marks seen only', async ({ assert }) => {
    const { api, state, bindings } = await loaded({
      [`post ${BASE}/seen`]: change('seen', [ID1, ID2, ID3], counts(3, 0)),
    })
    await api.markAllSeen()
    assert.equal(bindings.requests[0].url, `${BASE}/seen`)
    assert.deepEqual(bindings.requests[0].data, { before: ID1 })
    assert.isTrue(state().items.every((i) => i.readAt === null && i.seenAt !== null))
    assert.deepEqual(state().counts, counts(3, 0))
  })

  test('successful actions emit onChange with the server change', async ({ assert }) => {
    const { api } = await loaded({
      [`post ${BASE}/${ID1}/read`]: change('read', [ID1], counts(2, 2)),
      [`post ${BASE}/${ID2}/read`]: fail(500),
    })
    const seen: RealtimeMessage[] = []
    const off = api.onChange((m) => seen.push(m))
    await api.read(ID1)
    await api.read(ID2)
    off()
    await api.read(ID1)
    assert.deepEqual(seen, [
      { event: 'changed', change: { action: 'read', ids: [ID1] }, counts: counts(2, 2) },
    ])
  })
})

test.group('Inbox store | receive', () => {
  test('arrived before load updates counts only and fetches nothing', async ({ assert }) => {
    const { api, state, bindings } = setup()
    api.hydrate(prop())
    await api.receive({ event: 'arrived', id: ID1, counts: counts(5, 5) })
    assert.deepEqual(state().counts, counts(5, 5))
    assert.lengthOf(bindings.requests, 0)
    assert.deepEqual(state().items, [])
  })

  test('counts that differ only in a category or tab count still replace the old ones', async ({
    assert,
  }) => {
    const { api, state } = setup()
    const base = { unread: 2, unseen: 2, at: 0 }
    api.hydrate(prop({ counts: { ...base, categories: { billing: 2 }, tabs: { urgent: 0 } } }))
    const next = { ...base, categories: { billing: 1 }, tabs: { urgent: 1 } }
    await api.receive({ event: 'arrived', id: ID1, counts: next })
    assert.deepEqual(state().counts, next)
  })

  test('arrived while loaded fetches the item and prepends it', async ({ assert }) => {
    const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000009'
    const { api, state, urls } = await loaded({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(4, 4) }),
    })
    await api.receive({ event: 'arrived', id: NEW, counts: counts(4, 4) }, 'realtime')
    assert.deepEqual(urls(), [`get ${BASE}/${NEW}`])
    assert.deepEqual(
      state().items.map((i) => i.id),
      [NEW, ID1, ID2, ID3]
    )
    assert.deepEqual(state().counts, counts(4, 4))
  })

  test('arrived with an id already in the list replaces it in place', async ({ assert }) => {
    const { api, state } = await loaded({
      [`get ${BASE}/${ID2}`]: ok({ item: item(ID2, { title: 'Updated' }), counts: counts(3, 3) }),
    })
    const first = state().items[0]
    await api.receive({ event: 'arrived', id: ID2, counts: counts(3, 3) })
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1, ID2, ID3]
    )
    assert.equal(state().items[1].title, 'Updated')
    assert.strictEqual(state().items[0], first)
  })

  test('arrived in the archived filter updates counts only', async ({ assert }) => {
    const ctx = setup({ [`get ${BASE}?filter=archived`]: list([]) })
    ctx.api.hydrate(prop())
    await ctx.api.view().load('archived')
    ctx.bindings.requests.length = 0
    await ctx.api.receive({ event: 'arrived', id: ID1, counts: counts(8, 8) })
    assert.deepEqual(ctx.state().counts, counts(8, 8))
    assert.lengthOf(ctx.bindings.requests, 0)
  })

  test('changed applies to ids in the list and adopts counts', async ({ assert }) => {
    const { api, state, bindings } = await loaded()
    await api.receive({
      event: 'changed',
      change: { action: 'read', ids: [ID1, 'other'] },
      counts: counts(6, 6),
    })
    assert.isString(state().items[0].readAt)
    assert.isNull(state().items[1].readAt)
    assert.deepEqual(state().counts, counts(6, 6))
    assert.lengthOf(bindings.requests, 0)
  })

  test('changed for ids outside the list updates counts only', async ({ assert }) => {
    const { api, state } = await loaded()
    const items = state().items
    await api.receive({
      event: 'changed',
      change: { action: 'archive', ids: ['other'] },
      counts: counts(1, 1),
    })
    assert.strictEqual(state().items, items)
    assert.deepEqual(state().counts, counts(1, 1))
  })

  test('changed delete, retract and archive remove items', async ({ assert }) => {
    const { api, state } = await loaded()
    await api.receive({
      event: 'changed',
      change: { action: 'delete', ids: [ID1] },
      counts: counts(2, 2),
    })
    await api.receive({
      event: 'changed',
      change: { action: 'retract', ids: [ID2] },
      counts: counts(1, 1),
    })
    await api.receive({
      event: 'changed',
      change: { action: 'archive', ids: [ID3] },
      counts: counts(0, 0),
    })
    assert.deepEqual(state().items, [])
  })

  test('changed read keeps the item in the unread filter', async ({ assert }) => {
    const ctx = setup({ [`get ${BASE}?filter=unread`]: list([item(ID1)]) })
    ctx.api.hydrate(prop())
    await ctx.api.view().load('unread')
    await ctx.api.receive({
      event: 'changed',
      change: { action: 'read', ids: [ID1] },
      counts: counts(0, 0),
    })
    assert.lengthOf(ctx.state().items, 1)
    assert.isString(ctx.state().items[0].readAt)
  })

  test('changed update and complete refetch the affected items', async ({ assert }) => {
    const { api, state, urls } = await loaded({
      [`get ${BASE}/${ID1}`]: ok({ item: item(ID1, { title: 'New title' }), counts: counts(3, 3) }),
      [`get ${BASE}/${ID2}`]: ok({
        item: item(ID2, { readAt: 'r', result: { action: 1, message: null, completedAt: 'c' } }),
        counts: counts(2, 2),
      }),
    })
    await api.receive({
      event: 'changed',
      change: { action: 'update', ids: [ID1] },
      counts: counts(3, 3),
    })
    await api.receive({
      event: 'changed',
      change: { action: 'complete', ids: [ID2, 'other'] },
      counts: counts(2, 2),
    })
    assert.deepEqual(urls(), [`get ${BASE}/${ID1}`, `get ${BASE}/${ID2}`])
    assert.equal(state().items[0].title, 'New title')
    assert.equal(state().items[1].result?.action, 1)
    assert.deepEqual(state().counts, counts(2, 2))
  })

  test('received changes are not re-emitted on onChange', async ({ assert }) => {
    const { api } = await loaded()
    const seen: RealtimeMessage[] = []
    api.onChange((m) => seen.push(m))
    await api.receive(
      { event: 'changed', change: { action: 'read', ids: [ID1] }, counts: counts(2, 2) },
      'tab'
    )
    assert.deepEqual(seen, [])
  })
})

test.group('Inbox store | messages during loads', () => {
  const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000009'

  test('arrived during the first load is replayed on top of the page', async ({ assert }) => {
    const page = deferred<HttpResponseLike>()
    const { api, state, urls } = setup({
      [`get ${BASE}`]: () => page.promise,
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(4, 4) }),
    })
    api.hydrate(prop({ counts: counts(3, 3) }))
    const pending = api.view().load()
    await api.receive({ event: 'arrived', id: NEW, counts: counts(4, 4, 1) })
    // The bell updates at once; the item waits for the page.
    assert.deepEqual(state().counts, counts(4, 4, 1))
    assert.deepEqual(urls(), [`get ${BASE}`])

    page.resolve(list([item(ID1), item(ID2)], counts(3, 3)))
    await pending
    assert.deepEqual(
      state().items.map((i) => i.id),
      [NEW, ID1, ID2]
    )
    assert.deepEqual(state().counts, counts(4, 4, 1))
  })

  test('changed delete during a load is not reverted by the page', async ({ assert }) => {
    const page = deferred<HttpResponseLike>()
    const { api, state } = setup({ [`get ${BASE}`]: () => page.promise })
    api.hydrate(prop())
    const pending = api.view().load()
    await api.receive({
      event: 'changed',
      change: { action: 'delete', ids: [ID2] },
      counts: counts(1, 1, 1),
    })
    page.resolve(list([item(ID1), item(ID2)], counts(2, 2)))
    await pending
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1]
    )
    assert.deepEqual(state().counts, counts(1, 1, 1))
  })

  test('messages during a background reload are replayed too', async ({ assert }) => {
    const { api, state, table } = await loaded()
    const page = deferred<HttpResponseLike>()
    table[`get ${BASE}`] = () => page.promise
    api.hydrate(prop({ revision: 'r2' }))
    await api.receive({
      event: 'changed',
      change: { action: 'read', ids: [ID1] },
      counts: counts(2, 2, 1),
    })
    page.resolve(list([item(ID1), item(ID2), item(ID3)], counts(3, 3)))
    await new Promise((r) => setTimeout(r, 0))
    assert.isString(state().items[0].readAt)
    assert.deepEqual(state().counts, counts(2, 2, 1))
  })

  test('too many messages during a load trigger one reload instead', async ({ assert }) => {
    const page = deferred<HttpResponseLike>()
    const { api, state, table, urls } = setup({ [`get ${BASE}`]: () => page.promise })
    api.hydrate(prop())
    const pending = api.view().load()
    for (let i = 0; i < 25; i++) {
      await api.receive({ event: 'arrived', id: `${NEW}${i}`, counts: counts(3 + i, 3 + i) })
    }
    table[`get ${BASE}`] = list([item(NEW), item(ID1)], counts(30, 30))
    page.resolve(list([item(ID1)], counts(3, 3)))
    await pending
    assert.deepEqual(urls(), [`get ${BASE}`, `get ${BASE}`])
    assert.deepEqual(
      state().items.map((i) => i.id),
      [NEW, ID1]
    )
    assert.deepEqual(state().counts, counts(30, 30))
  })

  test('an item deleted while its arrived fetch is pending stays out', async ({ assert }) => {
    const fetch = deferred<HttpResponseLike>()
    const { api, state } = await loaded({ [`get ${BASE}/${NEW}`]: () => fetch.promise })
    const pending = api.receive({ event: 'arrived', id: NEW, counts: counts(4, 4) })
    await api.receive({
      event: 'changed',
      change: { action: 'delete', ids: [NEW] },
      counts: counts(3, 3, 1),
    })
    fetch.resolve(ok({ item: item(NEW), counts: counts(4, 4) }))
    await pending
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1, ID2, ID3]
    )
  })

  test('a failed action does not restore an item deleted meanwhile', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, state } = await loaded({
      [`post ${BASE}/${ID2}/archive`]: () => answer.promise,
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2) }),
    })
    const pending = api.archive(ID2)
    await api.receive({
      event: 'changed',
      change: { action: 'delete', ids: [ID2] },
      counts: counts(2, 2, 1),
    })
    answer.resolve(fail(500))
    await pending
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1, ID3]
    )
    assert.isNotNull(state().actionError)
  })
})

test.group('Inbox store | loadMore and own actions during fetches', () => {
  /** A loaded first page [ID1, ID2] with a cursor; page 2 answers when told. */
  async function paged() {
    const page2 = deferred<HttpResponseLike>()
    const ctx = setup({
      [`get ${BASE}`]: list([item(ID1), item(ID2)], counts(3, 3), ID2),
      [`get ${BASE}?cursor=${ID2}`]: () => page2.promise,
    })
    ctx.api.hydrate(prop({ counts: counts(3, 3) }))
    await ctx.api.view().load()
    ctx.bindings.requests.length = 0
    return { ...ctx, page2 }
  }

  test('a change to a page-2 item during loadMore is applied on top of it', async ({ assert }) => {
    const { api, state, page2 } = await paged()
    const pending = api.view().loadMore()
    await api.receive({
      event: 'changed',
      change: { action: 'read', ids: [ID3] },
      counts: counts(2, 2, 1),
    })
    page2.resolve(list([item(ID3)], counts(3, 3), null))
    await pending
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1, ID2, ID3]
    )
    assert.isString(state().items[2].readAt)
    assert.deepEqual(state().counts, counts(2, 2, 1))
  })

  test('loadMore does not regress counts set by a message meanwhile', async ({ assert }) => {
    const { api, state, page2 } = await paged()
    const pending = api.view().loadMore()
    await api.receive({
      event: 'changed',
      change: { action: 'archive', ids: ['elsewhere'] },
      counts: counts(9, 9, 1),
    })
    page2.resolve(list([item(ID3)], counts(3, 3), null))
    await pending
    assert.deepEqual(state().counts, counts(9, 9, 1))
  })

  test('loadMore leaves out items deleted since the last full page', async ({ assert }) => {
    const { api, state, page2 } = await paged()
    await api.receive({
      event: 'changed',
      change: { action: 'delete', ids: [ID3] },
      counts: counts(2, 2, 1),
    })
    const pending = api.view().loadMore()
    // The page was read before the delete reached the server.
    page2.resolve(list([item(ID3)], counts(3, 3), null))
    await pending
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1, ID2]
    )
  })

  test('an own delete during a background reload persists after it lands', async ({ assert }) => {
    const { api, state, table } = await loaded({
      [`post ${BASE}/${ID2}/delete`]: change('delete', [ID2], counts(2, 2, 1)),
    })
    const page = deferred<HttpResponseLike>()
    table[`get ${BASE}`] = () => page.promise
    api.hydrate(prop({ revision: 'r2', counts: counts(3, 3) }))
    await api.remove(ID2)
    // The page was read before the delete.
    page.resolve(list([item(ID1), item(ID2), item(ID3)], counts(3, 3)))
    await new Promise((r) => setTimeout(r, 0))
    assert.deepEqual(
      state().items.map((i) => i.id),
      [ID1, ID3]
    )
    assert.deepEqual(state().counts, counts(2, 2, 1))
  })

  test('an own read during a background reload persists after it lands', async ({ assert }) => {
    const { api, state, table } = await loaded({
      [`post ${BASE}/${ID1}/read`]: change('read', [ID1], counts(2, 2, 1)),
    })
    const page = deferred<HttpResponseLike>()
    table[`get ${BASE}`] = () => page.promise
    api.hydrate(prop({ revision: 'r2', counts: counts(3, 3) }))
    await api.read(ID1)
    page.resolve(list([item(ID1), item(ID2), item(ID3)], counts(3, 3)))
    await new Promise((r) => setTimeout(r, 0))
    assert.isString(state().items[0].readAt)
    assert.deepEqual(state().counts, counts(2, 2, 1))
  })

  test('a page that lands before the own action answers does not undo it', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, state, table } = await loaded({
      [`post ${BASE}/${ID1}/read`]: () => answer.promise,
    })
    const reading = api.read(ID1)
    table[`get ${BASE}`] = list([item(ID1), item(ID2), item(ID3)], counts(3, 3))
    api.hydrate(prop({ revision: 'r2', counts: counts(3, 3) }))
    await new Promise((r) => setTimeout(r, 0))
    // The page was read before the server processed the read: its copy takes the open read again.
    assert.isString(state().items[0].readAt)
    answer.resolve(change('read', [ID1], counts(2, 2, 1)))
    await reading
    assert.isString(state().items[0].readAt)
    assert.deepEqual(state().counts, counts(2, 2, 1))
  })
})

test.group('Inbox store | mark all without a list', () => {
  test('markAllRead bounds by latestIds and zeroes counts until the answer', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, state, bindings } = setup({ [`post ${BASE}/read`]: () => answer.promise })
    api.hydrate(prop({ latestIds: [ID1, ID2], counts: counts(3, 2) }))
    const pending = api.markAllRead()
    assert.deepEqual(state().counts, counts(0, 0))
    assert.deepEqual(bindings.requests[0].data, { before: ID1 })
    answer.resolve(fail(500))
    await pending
    assert.deepEqual(state().counts, counts(3, 2))
    assert.isNotNull(state().actionError)
  })

  test('markAllSeen zeroes only unseen', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, state, bindings } = setup({ [`post ${BASE}/seen`]: () => answer.promise })
    api.hydrate(prop({ latestIds: [ID1], counts: counts(3, 2) }))
    const pending = api.markAllSeen()
    assert.deepEqual(state().counts, counts(3, 0))
    answer.resolve(change('seen', [ID1], counts(3, 0)))
    await pending
    assert.deepEqual(bindings.requests[0].data, { before: ID1 })
    assert.deepEqual(state().counts, counts(3, 0))
  })
})

test.group('Inbox store | mark all with a list', () => {
  // The first page holds 2 items, but 10 are unread in all.
  async function partial(filter: 'all' | 'unread' | 'archived', route: string) {
    const answer = deferred<HttpResponseLike>()
    const query = filter === 'all' ? '' : `?filter=${filter}`
    const items =
      filter === 'archived'
        ? [item(ID1, { archivedAt: 'x' }), item(ID2, { archivedAt: 'x' })]
        : [item(ID1), item(ID2)]
    const ctx = setup({
      [`get ${BASE}${query}`]: list(items, counts(10, 8), ID2),
      [`post ${BASE}/${route}`]: () => answer.promise,
    })
    ctx.api.hydrate(prop({ latestIds: [ID1], counts: counts(10, 8) }))
    await ctx.api.view().load(filter)
    return { ...ctx, answer }
  }

  test('markAllRead zeroes the counts, not only the loaded rows', async ({ assert }) => {
    for (const filter of ['all', 'unread'] as const) {
      const { api, state, answer } = await partial(filter, 'read')
      const pending = api.markAllRead()
      assert.deepEqual(state().counts, counts(0, 0), filter)
      answer.resolve(change('read', [ID1, ID2], counts(0, 0)))
      await pending
    }
  })

  test('markAllSeen zeroes unseen and keeps unread', async ({ assert }) => {
    const { api, state, answer } = await partial('all', 'seen')
    const pending = api.markAllSeen()
    assert.deepEqual(state().counts, counts(10, 0))
    answer.resolve(change('seen', [ID1, ID2], counts(10, 0)))
    await pending
  })

  test('the archived filter leaves the counts to the server', async ({ assert }) => {
    const { api, state, answer } = await partial('archived', 'read')
    const pending = api.markAllRead()
    assert.deepEqual(state().counts, counts(10, 8))
    answer.resolve(change('read', [], counts(0, 0)))
    await pending
    assert.deepEqual(state().counts, counts(0, 0))
  })
})

test.group('Inbox store | refresh', () => {
  test('a logout while the counts are in flight drops them', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, state } = setup({ [`get ${BASE}/counts`]: () => answer.promise })
    api.hydrate(prop())
    const pending = api.refresh()
    api.hydrate(null)
    answer.resolve(ok({ counts: counts(9, 9) }))
    await pending
    assert.deepEqual(state().counts, counts(0, 0))
  })

  test('a failed counts request is swallowed', async ({ assert }) => {
    const { api, state } = setup({ [`get ${BASE}/counts`]: fail() })
    api.hydrate(prop({ counts: counts(3, 3) }))
    await api.refresh()
    assert.deepEqual(state().counts, counts(3, 3))
    assert.isNull(state().actionError)
  })
})

test.group('Inbox store | hydrate from pages that did not come from the server', () => {
  const markAll = { [`post ${BASE}/read`]: change('read', [], counts(0, 0)) }

  for (const source of ['client', 'history', 'cached'] as const) {
    test(`a ${source} page does not bring back counts a mutation already changed`, async ({
      assert,
    }) => {
      const { api, state } = setup({
        ...markAll,
        [`get ${BASE}/counts`]: ok({ counts: counts(0, 0) }),
      })
      const shared = prop({ counts: counts(3, 3), revision: 'r1' })
      api.hydrate(shared)
      await api.markAllRead()
      assert.deepEqual(state().counts, counts(0, 0))

      api.hydrate(shared, { source })
      assert.deepEqual(state().counts, counts(0, 0))
      assert.equal(state().revision, 'r1')
    })
  }

  test('a client page fetches nothing', async ({ assert }) => {
    const { api, urls } = setup()
    api.hydrate(prop())
    api.hydrate(prop({ counts: counts(9, 9) }), { source: 'client' })
    await tick()
    assert.deepEqual(urls(), [])
  })

  for (const source of ['history', 'cached'] as const) {
    test(`a ${source} page asks the server for the counts`, async ({ assert }) => {
      const { api, state, urls } = setup({ [`get ${BASE}/counts`]: ok({ counts: counts(5, 4) }) })
      api.hydrate(prop({ counts: counts(1, 1) }))
      api.hydrate(prop({ counts: counts(9, 9) }), { source })
      await tick()
      assert.deepEqual(urls(), [`get ${BASE}/counts`])
      assert.deepEqual(state().counts, counts(5, 4))
    })
  }

  test('a client page of another inbox still switches identity', ({ assert }) => {
    const { api, state } = setup()
    api.hydrate(prop({ channel: 'notifications/users/1', counts: counts(3, 3) }))
    api.hydrate(prop({ channel: 'notifications/users/2', counts: counts(7, 7) }), {
      source: 'client',
    })
    assert.equal(state().channel, 'notifications/users/2')
    assert.deepEqual(state().counts, counts(7, 7))
  })

  test('the first page hydrates whatever its source', ({ assert }) => {
    const { api, state } = setup({ [`get ${BASE}/counts`]: ok({ counts: counts(2, 2) }) })
    api.hydrate(prop({ counts: counts(2, 2) }), { source: 'history' })
    assert.isTrue(state().ready)
    assert.deepEqual(state().counts, counts(2, 2))
  })

  test('a logout is honoured from any source', ({ assert }) => {
    const { api, state } = setup()
    api.hydrate(prop())
    api.hydrate(null, { source: 'client' })
    assert.isFalse(state().ready)
  })
})

test.group('Inbox store | counts carry the server time they were read at', () => {
  test('older counts never replace newer ones, whatever brings them', async ({ assert }) => {
    const { api, state } = setup({
      [`get ${BASE}/counts`]: ok({ counts: counts(8, 8, 50) }),
      [`get ${BASE}`]: list([item(ID1)], counts(7, 7, 60)),
      [`post ${BASE}/${ID1}/read`]: change('read', [ID1], counts(0, 0, 100)),
    })
    api.hydrate(prop({ counts: counts(1, 1, 90) }))
    await api.view().load()
    // The list was read at 60, the prop at 90.
    assert.deepEqual(state().counts, counts(1, 1, 90))
    await api.read(ID1)
    assert.deepEqual(state().counts, counts(0, 0, 100))

    // A page rendered before the read was stored (the visit × mutation race).
    api.hydrate(prop({ counts: counts(1, 1, 95), revision: 'r2' }))
    assert.deepEqual(state().counts, counts(0, 0, 100))
    // A late realtime message and a late counts answer.
    await api.receive({
      event: 'changed',
      change: { action: 'unread', ids: [] },
      counts: counts(3, 3, 70),
    })
    await api.refresh({ list: false })
    assert.deepEqual(state().counts, counts(0, 0, 100))
  })

  test('counts read at the same time or later are adopted', async ({ assert }) => {
    const { api, state } = setup()
    api.hydrate(prop({ counts: counts(1, 1, 90) }))
    await api.receive({ event: 'arrived', id: ID2, counts: counts(2, 2, 90) })
    assert.deepEqual(state().counts, counts(2, 2, 90))
    api.hydrate(prop({ counts: counts(5, 5, 120), revision: 'r2' }))
    assert.deepEqual(state().counts, counts(5, 5, 120))
  })

  test('an optimistic guess keeps the time of the counts it started from', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, state } = setup({
      [`get ${BASE}`]: list([item(ID1)], counts(1, 1, 90)),
      [`post ${BASE}/${ID1}/read`]: () => answer.promise,
    })
    api.hydrate(prop({ counts: counts(1, 1, 90) }))
    await api.view().load()
    const pending = api.read(ID1)
    assert.deepEqual(state().counts, counts(0, 0, 90))
    answer.resolve(change('read', [ID1], counts(0, 0, 100)))
    await pending
  })

  test('another inbox starts from its own counts, even older ones', ({ assert }) => {
    const { api, state } = setup()
    api.hydrate(prop({ channel: 'notifications/users/1', counts: counts(1, 1, 500) }))
    api.hydrate(prop({ channel: 'notifications/users/2', counts: counts(4, 4, 100) }))
    assert.deepEqual(state().counts, counts(4, 4, 100))
    api.hydrate(null)
    api.hydrate(prop({ counts: counts(2, 2, 10) }))
    assert.deepEqual(state().counts, counts(2, 2, 10))
  })
})

test.group('Inbox store | replayed messages and optimistic guesses', () => {
  test('a held message does not undo a guess made after it', async ({ assert }) => {
    const page = deferred<HttpResponseLike>()
    const answer = deferred<HttpResponseLike>()
    const { api, state, table } = setup({
      [`get ${BASE}`]: list([item(ID1), item(ID2)], counts(1, 1, 50)),
      [`get ${BASE}/${ID3}`]: ok({ item: item(ID3), counts: counts(2, 2, 100) }),
      [`post ${BASE}/${ID1}/read`]: () => answer.promise,
    })
    api.hydrate(prop({ counts: counts(1, 1, 50) }))
    await api.view().load()
    // A background reload is in flight when a new item arrives.
    table[`get ${BASE}`] = () => page.promise
    const reload = api.refresh()
    await api.receive({ event: 'arrived', id: ID3, counts: counts(2, 2, 100) })
    assert.deepEqual(state().counts, counts(2, 2, 100))

    const reading = api.read(ID1)
    assert.deepEqual(state().counts, counts(1, 1, 100))
    // The page lands and the held arrival is replayed: its counts were
    // already taken, and must not put the guess back to 2.
    page.resolve(list([item(ID1), item(ID2)], counts(1, 1, 60)))
    await reload
    await tick()
    assert.deepEqual(state().counts, counts(1, 1, 100))

    answer.resolve(change('read', [ID1], counts(1, 1, 120)))
    await reading
  })
})

test.group('Inbox store | items from an older server', () => {
  /** An item as a server before snooze, mute and collapse sends it. */
  const stage2 = (id: string, over: Partial<InboxItem> = {}) => {
    const old: Partial<InboxItem> = { ...item(id), ...over }
    for (const key of ['actors', 'actorCount', 'total', 'muted', 'snoozedUntil', 'tabs'] as const) {
      delete old[key]
    }
    return old as InboxItem
  }
  const NEUTRAL = { actorCount: 1, total: 1, muted: false, snoozedUntil: null, tabs: [] }

  // Fails if a page, a primed page or a fetched item keeps an item without the newer
  // fields: the rows read `item.actors` and the like as they render.
  test('pages, primed rows and fetched items get neutral values', async ({ assert }) => {
    const { api, state } = setup({
      [`get ${BASE}`]: ok({ items: [stage2(ID1)], nextCursor: null, counts: counts(1, 1) }),
      [`get ${BASE}/${ID2}`]: ok({ item: stage2(ID2, { actor: null }), counts: counts(2, 2) }),
    })
    api.hydrate(prop({ counts: counts(1, 1) }))
    await api.view().load()
    assert.deepInclude(state().items[0], { ...NEUTRAL, actors: [item(ID1).actor!] })

    await api.receive({ event: 'arrived', id: ID2, counts: counts(2, 2, 5) })
    const arrived = state().items.find((i) => i.id === ID2)
    assert.deepInclude(arrived, { ...NEUTRAL, actorCount: 0, actors: [] })

    const primed = api.view('primed')
    primed.prime({ items: [stage2(ID1)], nextCursor: null })
    assert.deepInclude(primed.store.getSnapshot().items[0], NEUTRAL)
    assert.deepInclude(serverViewState({ items: [stage2(ID1)] }).items[0], NEUTRAL)
  })

  // Fails if a complete item is copied anyway on any path into the store (a page, a primed
  // page, a fetched arrival, the server's view state): every row would re-render on each
  // page. Identity, not equality: a copy is deep-equal.
  test('a complete item is kept as it is', async ({ assert }) => {
    const full = item(ID1)
    const fetched = item(ID2)
    const { api, state } = setup({
      [`get ${BASE}`]: ok({ items: [full], nextCursor: null, counts: counts(1, 1) }),
      [`get ${BASE}/${ID2}`]: ok({ item: fetched, counts: counts(2, 2) }),
    })
    api.hydrate(prop({ counts: counts(1, 1) }))
    await api.view().load()
    assert.strictEqual(state().items[0], full)

    await api.receive({ event: 'arrived', id: ID2, counts: counts(2, 2, 5) })
    assert.strictEqual(
      state().items.find((i) => i.id === ID2),
      fetched
    )

    const primedItem = item(ID1)
    const primed = api.view('primed')
    primed.prime({ items: [primedItem], nextCursor: null })
    assert.strictEqual(primed.store.getSnapshot().items[0], primedItem)
    assert.strictEqual(serverViewState({ items: [full] }).items[0], full)
  })
})

test.group('Inbox store | arrival without realtime, by the latest mark', () => {
  const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000009'
  const mark = (unread: number, at: number, latest: string | null): InboxCounts => ({
    ...counts(unread, unread, at),
    latest,
  })
  const three = [ID1, ID2, ID3]
  const withNew = (c: InboxCounts) =>
    list(
      [NEW, ...three].map((id) => item(id)),
      c
    )

  /** `ID1`, `ID2`, `ID3` loaded in the default view, read with `ID1` as the mark. */
  async function marked(
    routes: Record<string, Route | HttpResponseLike> = {},
    over: Partial<InboxSharedProp> = {}
  ) {
    const c = mark(3, 0, ID1)
    const ctx = setup({
      [`get ${BASE}`]: list(
        three.map((id) => item(id)),
        c
      ),
      ...routes,
    })
    ctx.api.hydrate(prop({ counts: c, ...over }))
    await ctx.api.view().load()
    ctx.bindings.requests.length = 0
    const reads = () => ctx.urls().filter((u) => u === `get ${BASE}`).length
    const ids = () => ctx.state().items.map((i) => i.id)
    return { ...ctx, reads, ids }
  }

  // Fails if an arrival is still told by unread rising: here another item was read
  // elsewhere meanwhile, so unread stays level while NEW is on top.
  test('a poll with a newer mark reloads the lists once, unread level or not', async ({
    assert,
  }) => {
    const d = await marked({ [`get ${BASE}/counts`]: ok({ counts: mark(3, 5, NEW) }) })
    d.table[`get ${BASE}`] = withNew(mark(3, 6, NEW))
    await d.api.refresh({ list: false })
    await tick()
    assert.deepEqual(d.ids(), [NEW, ...three])
    assert.equal(d.reads(), 1)
    // The same mark again: nothing more to catch up.
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 1)
  })

  // Fails if the reload a newer mark starts takes the mark of its own page as a reason
  // to reload again (here the new top went away before the page was read).
  test('a reload whose page has an older mark than the one heard does not reload again', async ({
    assert,
  }) => {
    const d = await marked({ [`get ${BASE}/counts`]: ok({ counts: mark(4, 5, NEW) }) })
    d.table[`get ${BASE}`] = list(
      three.map((id) => item(id)),
      mark(3, 6, ID1)
    )
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.equal(d.reads(), 1)
    d.table[`get ${BASE}/counts`] = ok({ counts: mark(3, 7, ID1) })
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 1)
  })

  // Fails if an own write's answer (its mark level with or below the lists') reloads.
  test('an own action that creates no item never reloads', async ({ assert }) => {
    const d = await marked({
      [`post ${BASE}/${ID1}/read`]: change('read', [ID1], mark(2, 1, ID1)),
      [`post ${BASE}/${ID1}/unread`]: change('unread', [ID1], mark(3, 2, ID1)),
      [`post ${BASE}/${ID1}/archive`]: change('archive', [ID1], mark(2, 3, ID2)),
      [`post ${BASE}/${ID1}/unarchive`]: change('unarchive', [ID1], mark(3, 4, ID1)),
      [`post ${BASE}/${ID1}/snooze`]: change('snooze', [ID1], mark(2, 5, ID2)),
      [`post ${BASE}/${ID1}/unsnooze`]: change('unsnooze', [ID1], mark(3, 6, ID1)),
      [`post ${BASE}/${ID3}/delete`]: change('delete', [ID3], mark(2, 7, ID1)),
      [`get ${BASE}/counts`]: ok({ counts: mark(2, 8, ID1) }),
    })
    await d.api.read(ID1)
    await d.api.unread(ID1)
    await d.api.archive(ID1)
    await d.api.unarchive(ID1)
    await d.api.snooze(ID1, new Date(Date.now() + 3_600_000))
    await d.api.unsnooze(ID1)
    await d.api.remove(ID3)
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 0)
  })

  // An own unarchive of an item newer than what the lists were read with (archived
  // before they were read): its answer's mark is newer than the lists', and the item
  // says nothing of what else arrived below it, so the lists reload. Fails if that costs
  // more than one reload, or none (the mark of a list rises only from its own reads).
  test('unarchiving an item newer than the lists mark costs one reload, no more', async ({
    assert,
  }) => {
    const d = await marked({
      [`get ${BASE}?filter=archived`]: list(
        [item(NEW, { archivedAt: '2026-01-01T00:00:00.000Z' })],
        mark(3, 1, ID1)
      ),
      [`post ${BASE}/${NEW}/unarchive`]: change('unarchive', [NEW], mark(4, 2, NEW)),
      [`get ${BASE}/counts`]: ok({ counts: mark(4, 3, NEW) }),
    })
    await d.api.view('archived').load({ filter: 'archived' })
    d.table[`get ${BASE}`] = withNew(mark(4, 2, NEW))
    await d.api.unarchive(NEW)
    await tick()
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 1)
    assert.deepEqual(d.ids(), [NEW, ...three])
  })

  // Window (a): fails if the counts `refresh()` reads beside its page reads are taken in
  // silence: an arrival between the two reads would be counted and never listed.
  test('refresh(): an arrival between its page read and its counts read reloads once more', async ({
    assert,
  }) => {
    const page = deferred<HttpResponseLike>()
    let calls = 0
    const d = await marked({ [`get ${BASE}/counts`]: ok({ counts: mark(4, 5, NEW) }) })
    d.table[`get ${BASE}`] = () => (calls++ === 0 ? page.promise : withNew(mark(4, 6, NEW)))
    const refreshing = d.api.refresh()
    await tick()
    // The page was read before NEW arrived; the counts, after.
    page.resolve(
      list(
        three.map((id) => item(id)),
        mark(3, 4, ID1)
      )
    )
    await refreshing
    await tick()
    await tick()
    assert.deepEqual(d.ids(), [NEW, ...three])
    assert.equal(d.reads(), 2)
  })

  // Window (b): fails if a list read on its own (another view, an own write in flight)
  // takes an arrival its page shows in silence: the lists loaded before it never learn.
  test('a list read alone that shows an arrival reloads the lists read before it', async ({
    assert,
  }) => {
    const write = deferred<HttpResponseLike>()
    const d = await marked({
      [`post ${BASE}/${ID2}/read`]: () => write.promise,
      [`get ${BASE}?filter=unread`]: withNew(mark(4, 5, NEW)),
    })
    d.table[`get ${BASE}`] = withNew(mark(4, 6, NEW))
    const reading = d.api.read(ID2)
    await d.api.view('unread').load({ filter: 'unread' })
    write.resolve(change('read', [ID2], mark(3, 7, NEW)))
    await reading
    await tick()
    await tick()
    assert.deepEqual(d.ids(), [NEW, ...three])
    assert.equal(d.reads(), 1)
  })

  // Window (c): fails if realtime's first subscription forgets an arrival heard before
  // it (put aside while an own write was in flight): no message will bring it.
  test('realtime going live catches up an arrival heard before it, once', async ({ assert }) => {
    const first = deferred<HttpResponseLike>()
    const second = deferred<HttpResponseLike>()
    const d = await marked(
      {
        [`post ${BASE}/${ID1}/read`]: () => first.promise,
        [`post ${BASE}/${ID2}/read`]: () => second.promise,
      },
      { channel: 'inbox/1' }
    )
    d.table[`get ${BASE}`] = withNew(mark(2, 6, NEW))
    const a = d.api.read(ID1)
    const b = d.api.read(ID2)
    first.resolve(change('read', [ID1], mark(2, 5, NEW)))
    await a
    await tick()
    assert.equal(d.reads(), 0, 'the other write is still in flight')

    const adapter = fakeAdapter({ manualReady: true })
    const off = connectRealtime(d.api, adapter)
    adapter.ready('inbox/1')
    await tick()
    await tick()
    assert.equal(d.reads(), 1)
    assert.equal(d.ids()[0], NEW)
    second.resolve(change('read', [ID2], mark(1, 7, NEW)))
    await b
    await tick()
    assert.equal(d.reads(), 1)
    off()
  })

  // Window (d): fails if the reload an arrival starts uses the arrival up before it lands:
  // a reload that fails would leave it counted and never listed.
  test('a reload for an arrival that fails: the next poll reloads again', async ({ assert }) => {
    const d = await marked({ [`get ${BASE}/counts`]: ok({ counts: mark(4, 5, NEW) }) })
    d.table[`get ${BASE}`] = fail()
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 1)
    assert.deepEqual(d.ids(), three)
    d.table[`get ${BASE}`] = withNew(mark(4, 6, NEW))
    d.table[`get ${BASE}/counts`] = ok({ counts: mark(4, 7, NEW) })
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 2)
    assert.deepEqual(d.ids(), [NEW, ...three])
  })

  // Fails if a list keeps the previous inbox's mark across a switch to another one: a
  // higher mark left over would hide the new inbox's arrivals.
  test('a switch to another inbox forgets the marks of its lists', async ({ assert }) => {
    const NEWER = '0192f1c0-7a3b-7c1e-9d4f-00000000000a'
    const d = await marked({
      [`get ${BASE}`]: list(
        [NEWER, ...three].map((id) => item(id)),
        mark(4, 0, NEWER)
      ),
    })
    await d.api.view().load()
    d.table[`get ${BASE}`] = list([item(ID3)], mark(1, 10, ID3))
    d.api.hydrate(prop({ identity: 'someone-else', counts: mark(1, 10, ID3) }))
    await d.api.view().load()
    assert.deepEqual(d.ids(), [ID3])
    d.table[`get ${BASE}/counts`] = ok({ counts: mark(2, 11, NEW) })
    d.table[`get ${BASE}`] = list([item(NEW), item(ID3)], mark(2, 12, NEW))
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.deepEqual(d.ids(), [NEW, ID3])
  })

  // Fails if anything reloads on the mark while realtime is live: the messages do that.
  test('with realtime live, a newer mark reloads nothing', async ({ assert }) => {
    const d = await marked({ [`get ${BASE}/counts`]: ok({ counts: mark(4, 5, NEW) }) })
    setInboxRealtime(d.api, true)
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 0)
  })

  // Fails if a reconnect takes realtime for live before the server confirmed the
  // channel: a newer mark would then reload nothing, and no message would bring it.
  test('a reconnect before the channel is confirmed leaves realtime off', async ({ assert }) => {
    const d = await marked({}, { channel: 'inbox/1' })
    const adapter = fakeAdapter({ manualReady: true })
    const off = connectRealtime(d.api, adapter)
    adapter.reconnect()
    await tick()
    await tick()
    const reads = d.reads()
    d.table[`get ${BASE}/counts`] = ok({ counts: mark(4, 5, NEW) })
    d.table[`get ${BASE}`] = withNew(mark(4, 6, NEW))
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.equal(d.reads(), reads + 1)
    assert.equal(d.ids()[0], NEW)
    off()
  })

  // The decision for a server without the mark: no arrival is guessed from the counts
  // (that guess is what the mark replaced). Fails if unread rising still reloads.
  test('a server without the mark: an unread rise reloads nothing', async ({ assert }) => {
    const ctx = setup({
      [`get ${BASE}`]: list(
        three.map((id) => item(id)),
        counts(3, 3)
      ),
      [`get ${BASE}/counts`]: ok({ counts: counts(4, 4, 5) }),
    })
    ctx.api.hydrate(prop({ counts: counts(3, 3) }))
    await ctx.api.view().load()
    ctx.bindings.requests.length = 0
    await ctx.api.refresh({ list: false })
    await tick()
    assert.notInclude(ctx.urls(), `get ${BASE}`)
    assert.equal(ctx.state().counts.unread, 4)
  })

  // the shared prop is read after `inbox.page()`, so an arrival between
  // the two is in the prop's mark and not in the rows. Fails if the hydrated rows are
  // credited with the prop's mark: the list would never reload for that arrival.
  test('hydrated rows go by the mark their page was read with, not the later prop', async ({
    assert,
  }) => {
    const ctx = setup({
      [`get ${BASE}/counts`]: ok({ counts: { ...mark(4, 5, NEW), visible: 4 } }),
      [`get ${BASE}`]: withNew({ ...mark(4, 6, NEW), visible: 4 }),
    })
    ctx.api.view().prime(
      {
        items: three.map((id) => item(id)),
        nextCursor: null,
        revision: 'r1',
        latest: ID1,
        visible: 3,
      },
      { hydrating: true }
    )
    // The prop, read later in the same request, already counts NEW.
    ctx.api.hydrate(prop({ counts: { ...mark(4, 0, NEW), visible: 4 }, revision: 'r1' }), {
      rendered: true,
    })
    await tick()
    ctx.bindings.requests.length = 0
    await ctx.api.refresh({ list: false })
    await tick()
    await tick()
    assert.deepEqual(
      ctx.state().items.map((i) => i.id),
      [NEW, ...three]
    )
  })

  // Fails if hydrated rows read with the current mark reload anyway.
  test('hydrated rows read with the current mark reload nothing', async ({ assert }) => {
    const ctx = setup({
      [`get ${BASE}/counts`]: ok({ counts: { ...mark(3, 5, ID1), visible: 3 } }),
      [`get ${BASE}`]: withNew(mark(4, 6, NEW)),
    })
    ctx.api.view().prime(
      {
        items: three.map((id) => item(id)),
        nextCursor: null,
        revision: 'r1',
        latest: ID1,
        visible: 3,
      },
      { hydrating: true }
    )
    ctx.api.hydrate(prop({ counts: { ...mark(3, 0, ID1), visible: 3 }, revision: 'r1' }), {
      rendered: true,
    })
    await tick()
    ctx.bindings.requests.length = 0
    await ctx.api.refresh({ list: false })
    await tick()
    await tick()
    assert.notInclude(ctx.urls(), `get ${BASE}`)
  })

  // Fails if rows a page from an older server primed (no mark of their own) are
  // credited with the page prop's: they start with no mark, so the first answer
  // reloads them once, and only once.
  test('rows a page without marks primed reload once on the first answer', async ({ assert }) => {
    const ctx = setup({
      [`get ${BASE}/counts`]: ok({ counts: mark(4, 5, NEW) }),
      [`get ${BASE}`]: withNew(mark(4, 6, NEW)),
    })
    const view = ctx.api.view()
    view.prime(
      { items: three.map((id) => item(id)), nextCursor: null, revision: 'r1' },
      {
        hydrating: true,
      }
    )
    // Even a prop at the same mark as the answer: the rows have no mark of their own.
    ctx.api.hydrate(prop({ counts: mark(4, 0, NEW), revision: 'r1' }), { rendered: true })
    await tick()
    ctx.bindings.requests.length = 0
    await ctx.api.refresh({ list: false })
    await tick()
    await tick()
    assert.deepEqual(
      ctx.state().items.map((i) => i.id),
      [NEW, ...three]
    )
    const reads = () => ctx.urls().filter((u) => u === `get ${BASE}`).length
    assert.equal(reads(), 1)
    await ctx.api.refresh({ list: false })
    await tick()
    await tick()
    assert.equal(reads(), 1)
  })
})

test.group('Inbox store | counts of the same instant', () => {
  // Fails if counts that differ only in `visible` are taken as the
  // same (`sameCounts`) and the newer reading of the same instant is dropped.
  test('a reading of the same stamp that differs only in visible is taken', async ({ assert }) => {
    const ctx = setup({
      [`get ${BASE}/counts`]: ok({ counts: { ...counts(3, 3, 5), latest: ID1, visible: 4 } }),
    })
    ctx.api.hydrate(prop({ counts: { ...counts(3, 3, 5), latest: ID1, visible: 3 } }))
    await ctx.api.refresh({ list: false })
    await tick()
    assert.equal(ctx.state().counts.visible, 4)
  })
})

test.group('Inbox store | rows back under their old id, by the visible count', () => {
  // OLD sorts below ID3: unarchived (or unsnoozed by hand) it keeps its id, so the
  // `latest` mark (ID1) does not move; `visible` does.
  const OLD = '0192f1c0-7a3b-7c1e-9d4f-000000000000'
  const three = [ID1, ID2, ID3]
  const seen = (unread: number, at: number, visible: number | undefined): InboxCounts => ({
    ...counts(unread, unread, at),
    latest: ID1,
    ...(visible === undefined ? {} : { visible }),
  })
  const page = (ids: string[], c: InboxCounts, cursor: string | null = null) =>
    list(
      ids.map((id) => item(id)),
      c,
      cursor
    )
  const withOld = (at: number) => page([...three, OLD], seen(4, at, 4))

  /** `ID1`, `ID2`, `ID3` in the default view, read with 3 visible rows. */
  async function shown(routes: Record<string, Route | HttpResponseLike> = {}) {
    const c = seen(3, 0, 3)
    const ctx = setup({ [`get ${BASE}`]: page(three, c), ...routes })
    ctx.api.hydrate(prop({ counts: c }))
    await ctx.api.view().load()
    ctx.bindings.requests.length = 0
    const reads = () => ctx.urls().filter((u) => u === `get ${BASE}`).length
    const ids = () => ctx.state().items.map((i) => i.id)
    return { ...ctx, reads, ids }
  }

  // Fails if a row back under its old id is told by nothing: the bell would count it and
  // the list would never show it. And if the reload's own counts start another reload.
  test('an item unarchived elsewhere: the next poll reloads the list once', async ({ assert }) => {
    const d = await shown({ [`get ${BASE}/counts`]: ok({ counts: seen(4, 5, 4) }) })
    d.table[`get ${BASE}`] = withOld(6)
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.deepEqual(d.ids(), [...three, OLD])
    assert.equal(d.reads(), 1)
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 1)
  })

  // Fails if `visible` is tied to unread: a read item unarchived elsewhere moves only it.
  test('a read item unarchived elsewhere reloads too', async ({ assert }) => {
    const d = await shown({ [`get ${BASE}/counts`]: ok({ counts: seen(3, 5, 4) }) })
    d.table[`get ${BASE}`] = page([...three, OLD], seen(3, 6, 4))
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.deepEqual(d.ids(), [...three, OLD])
  })

  // the readings between the change elsewhere and the next poll. Fails if one of them
  // takes the higher number in silence, so that the poll finds nothing to catch up.
  test('an own read answered in between still brings the row', async ({ assert }) => {
    const d = await shown({
      [`post ${BASE}/${ID2}/read`]: change('read', [ID2], seen(3, 5, 4)),
      [`get ${BASE}/counts`]: ok({ counts: seen(3, 7, 4) }),
    })
    d.table[`get ${BASE}`] = withOld(6)
    await d.api.read(ID2)
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.include(d.ids(), OLD)
    assert.equal(d.reads(), 1)
  })

  test('a next page read in between still brings the row', async ({ assert }) => {
    const c = seen(2, 0, 2)
    const ctx = setup({
      [`get ${BASE}`]: page([ID1], c, ID1),
      [`get ${BASE}?cursor=${ID1}`]: page([ID3], seen(3, 5, 3)),
    })
    ctx.api.hydrate(prop({ counts: c }))
    const view = ctx.api.view()
    await view.load()
    // ID2 came back (unarchived elsewhere): the next page's counts are the first to say.
    ctx.table[`get ${BASE}`] = page([ID1, ID2], seen(3, 6, 3), ID2)
    await view.loadMore()
    await tick()
    await tick()
    assert.deepEqual(
      ctx.state().items.map((i) => i.id),
      [ID1, ID2, ID3]
    )
  })

  test('the muted threads read in between still bring the row', async ({ assert }) => {
    const d = await shown({ [`get ${BASE}/mutes`]: ok({ mutes: [], counts: seen(4, 5, 4) }) })
    d.table[`get ${BASE}`] = withOld(6)
    await d.api.mutes()
    await tick()
    await tick()
    assert.include(d.ids(), OLD)
  })

  test('another list read in between still brings the row to this one', async ({ assert }) => {
    const d = await shown({ [`get ${BASE}?filter=unread`]: withOld(5) })
    d.table[`get ${BASE}`] = withOld(6)
    await d.api.view('unread').load({ filter: 'unread' })
    await tick()
    await tick()
    assert.include(d.ids(), OLD)
    assert.equal(d.reads(), 1)
  })

  test('a sibling tab relay in between: the next poll still brings the row', async ({ assert }) => {
    const d = await shown({ [`get ${BASE}/counts`]: ok({ counts: seen(3, 7, 4) }) })
    d.table[`get ${BASE}`] = withOld(8)
    await d.api.receive(
      { event: 'changed', change: { action: 'read', ids: [ID2] }, counts: seen(3, 5, 4) },
      'tab'
    )
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.include(d.ids(), OLD)
  })

  // Fails if an own answer with fewer rows does not lower what the lists were read with:
  // a row unarchived elsewhere after it would leave the number level with the read.
  test('an own archive, then an item unarchived elsewhere: the poll reloads', async ({
    assert,
  }) => {
    const d = await shown({
      [`post ${BASE}/${ID1}/archive`]: change('archive', [ID1], seen(2, 5, 2)),
      [`get ${BASE}/counts`]: ok({ counts: seen(3, 7, 3) }),
    })
    await d.api.archive(ID1)
    assert.equal(d.reads(), 0)
    d.table[`get ${BASE}`] = page([ID2, ID3, OLD], seen(3, 8, 3))
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.deepEqual(d.ids(), [ID2, ID3, OLD])
    assert.equal(d.reads(), 1)
  })

  // An own unarchive raises the number too: one reload (accepted), and none after it.
  test('an own unarchive shows the item, and the next poll does not reload again', async ({
    assert,
  }) => {
    const d = await shown({
      [`post ${BASE}/${OLD}/unarchive`]: change('unarchive', [OLD], seen(4, 2, 4)),
      [`get ${BASE}/counts`]: ok({ counts: seen(4, 4, 4) }),
    })
    d.table[`get ${BASE}?filter=archived`] = list(
      [item(OLD, { archivedAt: '2026-01-01T00:00:00.000Z' })],
      seen(3, 1, 3)
    )
    await d.api.view('archived').load({ filter: 'archived' })
    // The server after the unarchive: OLD in the inbox, out of the archive.
    d.table[`get ${BASE}`] = withOld(3)
    d.table[`get ${BASE}?filter=archived`] = page([], seen(4, 3, 4))
    await d.api.unarchive(OLD)
    await tick()
    await tick()
    assert.deepEqual(d.ids(), [...three, OLD])
    assert.equal(d.reads(), 1)
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 1)
  })

  // Fails if a reload that fails takes the number as read: the next answer must try again.
  test('a reload that fails is tried again on the next answer', async ({ assert }) => {
    const d = await shown({ [`get ${BASE}/counts`]: ok({ counts: seen(4, 5, 4) }) })
    d.table[`get ${BASE}`] = fail()
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 1)
    d.table[`get ${BASE}`] = withOld(6)
    d.table[`get ${BASE}/counts`] = ok({ counts: seen(4, 7, 4) })
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 2)
    assert.include(d.ids(), OLD)
  })

  // R1: fails if a page read before an own archive, landing after its answer, puts the
  // list's number back above what that answer said: an item unarchived elsewhere later
  // would leave the next poll level with it.
  test('a page read before an own archive and landing after it keeps the lower number', async ({
    assert,
  }) => {
    const held = deferred<HttpResponseLike>()
    const d = await shown({
      [`post ${BASE}/${ID1}/archive`]: change('archive', [ID1], seen(2, 5, 2)),
    })
    let calls = 0
    // The first read is held; any read after the archive sees 2 rows.
    d.table[`get ${BASE}`] = () => (calls++ === 0 ? held.promise : page([ID2, ID3], seen(2, 6, 2)))
    const reloading = d.api.view().reload()
    await d.api.archive(ID1)
    // Read before the archive: still 3 rows.
    held.resolve(page(three, seen(3, 4, 3)))
    await reloading
    await tick()
    await tick()
    // OLD is unarchived elsewhere: 3 again.
    d.table[`get ${BASE}/counts`] = ok({ counts: seen(3, 7, 3) })
    d.table[`get ${BASE}`] = page([ID2, ID3, OLD], seen(3, 8, 3))
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.deepEqual(d.ids(), [ID2, ID3, OLD])
  })

  // R2: fails if answers stop lowering the numbers while realtime is live: after the
  // channel drops, an item unarchived elsewhere would leave the answers level with them.
  test('realtime live still lowers the number; after a drop a higher one reloads', async ({
    assert,
  }) => {
    const d = await shown({
      [`post ${BASE}/${ID1}/archive`]: change('archive', [ID1], seen(2, 5, 2)),
    })
    setInboxRealtime(d.api, true)
    await d.api.archive(ID1)
    setInboxRealtime(d.api, false)
    d.table[`get ${BASE}/counts`] = ok({ counts: seen(3, 7, 3) })
    d.table[`get ${BASE}`] = page([ID2, ID3, OLD], seen(3, 8, 3))
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.deepEqual(d.ids(), [ID2, ID3, OLD])
  })

  // R3: fails if a page answer without the number (a server from before it, during a
  // rolling deploy) replaces the list's own number with the page prop's: here the prop's
  // lower number would make a level poll look like a row came back.
  test('a page answer without the number leaves the number of the list as it was', async ({
    assert,
  }) => {
    const ctx = setup({ [`get ${BASE}`]: page(three, seen(3, 0, 3)) })
    // The page prop came from a server that counted fewer rows than the list read.
    ctx.api.hydrate(prop({ counts: seen(3, 0, 1) }))
    await ctx.api.view().load()
    ctx.table[`get ${BASE}`] = page(three, seen(3, 4, undefined))
    await ctx.api.view().reload()
    ctx.bindings.requests.length = 0
    ctx.table[`get ${BASE}/counts`] = ok({ counts: seen(3, 5, 3) })
    await ctx.api.refresh({ list: false })
    await tick()
    await tick()
    assert.notInclude(ctx.urls(), `get ${BASE}`)
  })

  // Fails if a higher number heard while the lists' own reads are in flight (here the
  // counts `refresh()` reads beside them, landing first) reloads them a second time.
  test('a higher number heard while page reads are in flight reloads nothing more', async ({
    assert,
  }) => {
    const held = deferred<HttpResponseLike>()
    const d = await shown({ [`get ${BASE}/counts`]: ok({ counts: seen(4, 5, 4) }) })
    d.table[`get ${BASE}`] = () => held.promise
    const refreshing = d.api.refresh()
    await tick()
    held.resolve(withOld(6))
    await refreshing
    await tick()
    await tick()
    assert.deepEqual(d.ids(), [...three, OLD])
    assert.equal(d.reads(), 1)
  })

  test('a server without the number: unread rising reloads nothing', async ({ assert }) => {
    const d = await shown({ [`get ${BASE}/counts`]: ok({ counts: seen(4, 5, undefined) }) })
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 0)
  })

  test('with realtime live, a higher number reloads nothing', async ({ assert }) => {
    const d = await shown({ [`get ${BASE}/counts`]: ok({ counts: seen(4, 5, 4) }) })
    setInboxRealtime(d.api, true)
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 0)
  })
})

test.group('Inbox store | a first page load: hydrated rows and the shared prop', () => {
  const three = [ID1, ID2, ID3]
  const seen = (unread: number, at: number, visible: number): InboxCounts => ({
    ...counts(unread, unread, at),
    latest: ID1,
    visible,
  })

  /**
   * A first page load as the browser runs it: the provider renders with the
   * shared prop, the list hydrates the rows `inbox.page()` read (at revision
   * `rows`, with 3 visible), then Inertia's page event brings the same prop,
   * which the server read after the rows (at revision `revision`).
   */
  function firstLoad(
    shared: { revision: string | null; counts: InboxCounts },
    rows: { revision: string | null; items: InboxItem[] },
    routes: Record<string, Route | HttpResponseLike> = {}
  ) {
    const ctx = setup(routes)
    const pageProp = prop(shared)
    ctx.api.hydrate(pageProp, { rendered: true })
    ctx.api
      .view()
      .prime(
        { items: rows.items, nextCursor: null, revision: rows.revision, latest: ID1, visible: 3 },
        { hydrating: true }
      )
    ctx.api.hydrate(pageProp)
    const reads = () => ctx.urls().filter((u) => u === `get ${BASE}`).length
    const shown = () => ctx.state().items
    return { ...ctx, pageProp, reads, shown }
  }

  // The ordinary page load: the prop's revision is the rows'. Fails if it, or the
  // navigations and polls after it, read the list: today none does.
  test('rows at the prop’s revision: no list request on the load, a navigation or a poll', async ({
    assert,
  }) => {
    const d = firstLoad(
      { revision: 'r1', counts: seen(3, 1, 3) },
      { revision: 'r1', items: three.map((id) => item(id)) },
      {
        [`get ${BASE}`]: list(
          three.map((id) => item(id)),
          seen(3, 6, 3)
        ),
        [`get ${BASE}/counts`]: ok({ counts: seen(3, 5, 3) }),
      }
    )
    await tick()
    await tick()
    assert.equal(d.reads(), 0)
    // A plain navigation: another page's server event, same inbox.
    d.api.hydrate(prop({ revision: 'r1', counts: seen(3, 2, 3) }))
    await tick()
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.equal(d.reads(), 0)
    assert.deepEqual(
      d.shown().map((i) => i.id),
      three
    )
  })

  // §13.10: a read made elsewhere between `inbox.page()` and the shared prop moves the
  // revision, and nothing else would tell the hydrated rows. Fails if they are kept (the
  // read shows only after the next change), or if they reload more than once.
  test('rows older than the prop’s revision reload once, and only once', async ({ assert }) => {
    const readCopy = item(ID2, { readAt: '2026-01-01T00:00:00.000Z' })
    const d = firstLoad(
      { revision: 'r2', counts: seen(2, 1, 3) },
      { revision: 'r1', items: three.map((id) => item(id)) },
      {
        [`get ${BASE}`]: list([item(ID1), readCopy, item(ID3)], seen(2, 6, 3)),
        [`get ${BASE}/counts`]: ok({ counts: seen(2, 7, 3) }),
      }
    )
    await tick()
    await tick()
    assert.equal(d.reads(), 1)
    assert.isNotNull(d.shown().find((i) => i.id === ID2)?.readAt)
    // Neither a navigation at that revision nor a poll reloads it again.
    d.api.hydrate(prop({ revision: 'r2', counts: seen(2, 8, 3) }))
    await tick()
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.equal(d.reads(), 1)
  })

  // §13.4: an archive elsewhere between `inbox.page()` and the shared prop that leaves the
  // revision level (timestamps of second precision): the rows are kept, so the prop is the
  // only reading with fewer rows. Fails if it does not lower the list's number: when the
  // item comes back under its old id, the poll would be level with the rows' read.
  test('the prop lowers the visible number of hydrated rows at its revision', async ({
    assert,
  }) => {
    const d = firstLoad(
      { revision: 'r1', counts: seen(2, 1, 2) },
      { revision: 'r1', items: three.map((id) => item(id)) },
      {
        [`get ${BASE}`]: list(
          three.map((id) => item(id)),
          seen(3, 6, 3)
        ),
        [`get ${BASE}/counts`]: ok({ counts: seen(3, 5, 3) }),
      }
    )
    await tick()
    assert.equal(d.reads(), 0)
    // The item comes back under its old id: the poll counts 3 again.
    await d.api.refresh({ list: false })
    await tick()
    await tick()
    assert.equal(d.reads(), 1)
    await d.api.refresh({ list: false })
    await tick()
    assert.equal(d.reads(), 1)
  })
})

test.group('Inbox store | reset', () => {
  test("reset clears the item cache and the counts' clock before public listeners run", async ({
    assert,
  }) => {
    // Counts stamped an hour ahead: until a reset, the server clock runs ahead of ours.
    const ahead = Date.now() + 3_600_000
    const d = await loaded({
      [`get ${BASE}/${ID1}`]: ok({ item: item(ID1), counts: counts(3, 3) }),
      [`get ${BASE}/counts`]: ok({ counts: counts(3, 3, ahead) }),
    })
    await fetchInboxItem(d.api, ID1)
    await d.api.refresh({ list: false })
    assert.equal(inboxStats(d.api).cached, 1)
    assert.isAtLeast(d.api.serverNow(), ahead)

    const seen: Array<{ cached: number; notFound: number; clock: number; rows: number }> = []
    onInboxReset(d.api, () => {
      seen.push({
        cached: inboxStats(d.api).cached,
        notFound: inboxStats(d.api).notFound,
        clock: d.api.serverNow(),
        rows: d.api.view().store.getSnapshot().items.length,
      })
    })
    d.api.hydrate(null)

    assert.lengthOf(seen, 1)
    // The item cache and the counts' clock are the new inbox's by the time listeners run.
    assert.equal(seen[0].cached, 0)
    assert.equal(seen[0].notFound, 0)
    assert.isBelow(seen[0].clock, ahead)
    // The rows on screen are wiped by `hydrate` after the reset, not by it.
    assert.equal(seen[0].rows, 3)
    assert.deepEqual(d.api.view().store.getSnapshot().items, [])
  })

  test('a message keeps what the lists knew when it came, through a nested receive', async ({
    assert,
  }) => {
    const d = await loaded({ [`get ${BASE}?filter=snoozed`]: list([], counts(3, 3)) })
    const snoozed = d.api.view('snoozed')
    await snoozed.load({ filter: 'snoozed' })
    const until = new Date(Date.now() + 3_600_000).toISOString()
    let nested = false
    // A snooze listener that hands the store two more messages at once: the
    // first takes ID2 out of every list before the second arrives.
    onInboxSnooze(d.api, () => {
      if (nested) return
      nested = true
      void d.api.receive({
        event: 'changed',
        change: { action: 'archive', ids: [ID2] },
        counts: counts(2, 2, 11),
      })
      void d.api.receive({
        event: 'changed',
        change: { action: 'read', ids: [ID3] },
        counts: counts(1, 2, 12),
      })
    })
    await d.api.receive({
      event: 'changed',
      change: { action: 'snooze', ids: [ID2], until },
      counts: counts(2, 2, 10),
    })
    await tick()
    const ids = snoozed.store.getSnapshot().items.map((i) => i.id)
    // Its snooze arms a wake timer an hour out.
    d.api.destroy()
    assert.isTrue(nested)
    // The snooze moved ID2 from the copy the lists held when it came.
    assert.deepEqual(ids, [ID2])
  })
})
