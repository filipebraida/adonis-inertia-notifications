import { test } from '@japa/runner'

import { InboxHttp, InboxTimeoutError } from '../../src/client/core/http.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { createInboxApi } from '../../src/client/core/inbox_store.ts'
import type { InboxCounts, InboxItem } from '../../src/wire.ts'
import { fakeBindings, fakeClock, type RecordedRequest } from './helpers.ts'
import { BASE, ID1, ID2, counts, item, ok, prop, tick } from './inbox_setup.ts'

/**
 * An action whose request timed out: the server may have applied it, and
 * nothing else would tell this tab (the late answer is dropped, its own
 * realtime echo is left out). After the rollback the store reads the items
 * and the counts again.
 */

type Route =
  HttpResponseLike | ((req: RecordedRequest) => HttpResponseLike | Promise<HttpResponseLike>)

const hang = () => new Promise<HttpResponseLike>(() => {})
const missing: HttpResponseLike = { status: 404, headers: {}, data: {} }
const list = (items: InboxItem[], c: InboxCounts) => ok({ items, nextCursor: null, counts: c })
const one = (it: InboxItem, c = counts(1, 1)) => ok({ item: it, counts: c })
const ARCHIVED = '2026-12-01T10:00:00.000Z'

/** `ID1` and `ID2` listed (unread); requests time out after 1 s of the fake clock. */
async function setup(routes: Record<string, Route>) {
  const clock = fakeClock()
  const bindings = fakeBindings()
  const table: Record<string, Route> = {
    [`get ${BASE}`]: list([item(ID1), item(ID2)], counts(2, 2)),
    ...routes,
  }
  bindings.respond((req) => {
    const route = table[`${req.method} ${req.url}`]
    if (!route) return missing
    return typeof route === 'function' ? route(req) : route
  })
  const http = new InboxHttp(bindings, {
    baseUrl: () => BASE,
    uid: () => null,
    timeout: 1000,
    timers: clock,
  })
  const api = createInboxApi(http, { bindings })
  api.hydrate(prop({ counts: counts(2, 2) }))
  await api.view().load()
  bindings.requests.length = 0
  const state = () => ({ ...api.store.getSnapshot(), ...api.view().store.getSnapshot() })
  const ids = () => state().items.map((i) => i.id)
  /** Runs `fn`, lets its request time out, and waits for the re-read. */
  const timeOut = async (fn: () => Promise<unknown>) => {
    const running = fn()
    await tick()
    clock.advance(1000)
    await running
    await tick()
  }
  const urls = () => bindings.requests.map((r) => `${r.method} ${r.url}`)
  return { api, state, ids, timeOut, urls, table }
}

test.group('Inbox store | an action that timed out', () => {
  // Fails if a timed-out archive the server applied comes back in the list (the late
  // answer is dropped), or its error stays.
  test('applied on the server: the item ends archived, no error, fresh counts', async ({
    assert,
  }) => {
    const { api, state, ids, timeOut, urls } = await setup({
      [`post ${BASE}/${ID1}/archive`]: hang,
      [`get ${BASE}/${ID1}`]: one(item(ID1, { archivedAt: ARCHIVED })),
      [`get ${BASE}/counts`]: ok({ counts: counts(1, 1, 50) }),
    })
    await timeOut(() => api.archive(ID1))

    assert.deepEqual(ids(), [ID2])
    assert.isNull(state().actionError)
    assert.deepEqual(state().counts, counts(1, 1, 50))
    assert.includeMembers(urls(), [`get ${BASE}/${ID1}`, `get ${BASE}/counts`])
  })

  // Fails if a timed-out action the server did not apply is not rolled back, or says nothing.
  test('not applied: rolled back, and the error stays', async ({ assert }) => {
    const { api, state, ids, timeOut } = await setup({
      [`post ${BASE}/${ID1}/archive`]: hang,
      [`get ${BASE}/${ID1}`]: one(item(ID1)),
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 50) }),
    })
    await timeOut(() => api.archive(ID1))

    assert.deepEqual(ids(), [ID1, ID2])
    assert.instanceOf(state().actionError, InboxTimeoutError)
  })

  // Fails if a timed-out delete the server applied leaves the row on screen.
  test('a delete the server applied: the row is gone', async ({ assert }) => {
    const { api, state, ids, timeOut } = await setup({
      [`post ${BASE}/${ID1}/delete`]: hang,
      [`get ${BASE}/counts`]: ok({ counts: counts(1, 1, 50) }),
    })
    await timeOut(() => api.remove(ID1))

    assert.deepEqual(ids(), [ID2])
    assert.isNull(state().actionError)
  })

  // Fails if a timed-out snooze is not rolled back when the server did not take it.
  test('a snooze the server did not take: rolled back, the error stays', async ({ assert }) => {
    const { api, state, ids, timeOut } = await setup({
      [`post ${BASE}/${ID1}/snooze`]: hang,
      [`get ${BASE}/${ID1}`]: one(item(ID1)),
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 50) }),
    })
    await timeOut(() => api.snooze(ID1, new Date(Date.now() + 3_600_000)))

    assert.deepEqual(ids(), [ID1, ID2])
    assert.deepEqual(state().counts, counts(2, 2, 50))
    assert.instanceOf(state().actionError, InboxTimeoutError)
  })

  // Fails if a large timed-out batch fetches every item one by one instead of the page.
  test('a batch of more items than a page reloads the lists instead', async ({ assert }) => {
    const many = Array.from(
      { length: 30 },
      (_, n) => `0192f1c0-7a3b-7c1e-9d4f-1${String(n).padStart(11, '0')}`
    )
    const { api, timeOut, urls } = await setup({
      [`post ${BASE}/batch`]: hang,
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 50) }),
    })
    await timeOut(() => api.batch('read', many))

    assert.include(urls(), `get ${BASE}`)
    assert.include(urls(), `get ${BASE}/counts`)
    assert.isFalse(urls().some((u) => many.some((id) => u === `get ${BASE}/${id}`)))
  })
})
