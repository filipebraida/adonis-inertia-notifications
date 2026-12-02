// Adapted from inertiaui/notifications (js/inbox.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import { InboxHttpError } from '../../src/client/core/http.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { unreadCount } from '../../src/client/core/inbox_store.ts'
import type { InboxCounts, InboxItem, RealtimeMessage } from '../../src/wire.ts'
import { BASE, counts, inboxWith, item, ok, prop, tick } from './inbox_setup.ts'

const id = (n: number) => `0192f1c0-7a3b-7c1e-9d4f-${String(n).padStart(12, '0')}`
const A = id(3)
const B = id(2)
const C = id(1)
const NEW = id(9)

const list = (items: InboxItem[], c: InboxCounts = counts(2, 2), next: string | null = null) =>
  ok({ items, nextCursor: next, counts: c })
const change = (action: string, ids: string[], c: InboxCounts) =>
  ok({ change: { action, ids }, counts: c })
const fail = (status = 500): HttpResponseLike => ({ status, headers: {}, data: {} })

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const ids = (items: InboxItem[]) => items.map((i) => i.id)
const arrived = (itemId: string, c: InboxCounts): RealtimeMessage => ({
  event: 'arrived',
  id: itemId,
  counts: c,
})

/** A hydrated inbox with an 'all' view (default) and an 'unread' view, both loaded. */
async function twoViews(routes: Parameters<typeof inboxWith>[0] = {}) {
  const ctx = inboxWith({
    [`get ${BASE}`]: list([item(A), item(B, { readAt: 'x', seenAt: 'x' }), item(C)], counts(2, 2)),
    [`get ${BASE}?filter=unread`]: list([item(A), item(C)], counts(2, 2)),
    [`get ${BASE}?filter=archived`]: list([], counts(2, 2)),
    ...routes,
  })
  ctx.api.hydrate(prop({ counts: counts(2, 2) }))
  const all = ctx.api.view()
  const unread = ctx.api.view('unread')
  await all.load()
  await unread.load({ filter: 'unread' })
  ctx.bindings.requests.length = 0
  const snap = (v: typeof all) => v.store.getSnapshot()
  return { ...ctx, all, unread, snap, shared: () => ctx.api.store.getSnapshot() }
}

test.group('Inbox views | independent lists', () => {
  test('view() is created once per name; the default name is "default"', ({ assert }) => {
    const { api } = inboxWith()
    assert.strictEqual(api.view(), api.view('default'))
    assert.strictEqual(api.view('panel'), api.view('panel'))
    assert.notStrictEqual(api.view('panel'), api.view())
    const s = api.view('panel').store.getSnapshot()
    assert.deepEqual(
      { ...s },
      {
        filter: 'all',
        category: null,
        tab: null,
        items: [],
        loaded: false,
        nextCursor: null,
        loading: false,
        error: null,
        pending: [],
      }
    )
    assert.isTrue(Object.isFrozen(api.view('panel').store.getServerSnapshot()))
  })

  test('two views with different filters load and paginate on their own', async ({ assert }) => {
    const { api, urls } = inboxWith({
      [`get ${BASE}`]: list([item(A)], counts(3, 3), A),
      [`get ${BASE}?cursor=${A}`]: list([item(B)], counts(3, 3)),
      [`get ${BASE}?filter=unread`]: list([item(A)], counts(3, 3), A),
      [`get ${BASE}?filter=unread&cursor=${A}`]: list([item(C)], counts(3, 3)),
    })
    api.hydrate(prop())
    const all = api.view()
    const unread = api.view('unread')
    await Promise.all([all.load(), unread.load({ filter: 'unread' })])
    await unread.loadMore()
    assert.deepEqual(ids(unread.store.getSnapshot().items), [A, C])
    assert.deepEqual(ids(all.store.getSnapshot().items), [A])
    assert.equal(all.store.getSnapshot().nextCursor, A)
    await all.loadMore()
    assert.deepEqual(ids(all.store.getSnapshot().items), [A, B])
    assert.equal(all.store.getSnapshot().filter, 'all')
    assert.equal(unread.store.getSnapshot().filter, 'unread')
    assert.deepEqual(urls(), [
      `get ${BASE}`,
      `get ${BASE}?filter=unread`,
      `get ${BASE}?filter=unread&cursor=${A}`,
      `get ${BASE}?cursor=${A}`,
    ])
  })

  test('load sends tab and category, and omitted options keep their value', async ({ assert }) => {
    const { api, urls } = inboxWith({
      [`get ${BASE}?tab=urgent&category=billing`]: list([item(A)]),
      [`get ${BASE}?filter=unread&tab=urgent&category=billing`]: list([item(A)]),
      [`get ${BASE}?filter=unread&category=billing`]: list([]),
    })
    api.hydrate(prop())
    const v = api.view('panel')
    await v.load({ tab: 'urgent', category: 'billing' })
    assert.equal(v.store.getSnapshot().tab, 'urgent')
    await v.load({ filter: 'unread' })
    assert.equal(v.store.getSnapshot().category, 'billing')
    await v.load({ tab: null })
    assert.isNull(v.store.getSnapshot().tab)
    assert.deepEqual(urls(), [
      `get ${BASE}?tab=urgent&category=billing`,
      `get ${BASE}?filter=unread&tab=urgent&category=billing`,
      `get ${BASE}?filter=unread&category=billing`,
    ])
  })

  test('changing the category resets items and cursor; load supersedes a loadMore', async ({
    assert,
  }) => {
    const more = deferred<HttpResponseLike>()
    const { api } = inboxWith({
      [`get ${BASE}`]: list([item(A)], counts(1, 1), A),
      [`get ${BASE}?cursor=${A}`]: () => more.promise,
      [`get ${BASE}?category=billing`]: list([item(C, { category: 'billing' })]),
    })
    api.hydrate(prop())
    const v = api.view()
    await v.load()
    const paging = v.loadMore()
    const switching = v.load({ category: 'billing' })
    // The other category's rows are not shown while it loads.
    assert.deepEqual(v.store.getSnapshot().items, [])
    assert.isNull(v.store.getSnapshot().nextCursor)
    await switching
    more.resolve(list([item(B)]))
    await paging
    assert.deepEqual(ids(v.store.getSnapshot().items), [C])
    assert.isFalse(v.store.getSnapshot().loading)
  })

  test('a load error stays in its view', async ({ assert }) => {
    const { api } = inboxWith({
      [`get ${BASE}`]: list([item(A)]),
      [`get ${BASE}?filter=archived`]: fail(500),
    })
    api.hydrate(prop())
    await api.view().load()
    await api.view('arch').load({ filter: 'archived' })
    assert.instanceOf(api.view('arch').store.getSnapshot().error, InboxHttpError)
    assert.isNull(api.view().store.getSnapshot().error)
    assert.isNull(api.store.getSnapshot().actionError)
    api.view('arch').clearError()
    assert.isNull(api.view('arch').store.getSnapshot().error)
  })

  test('a message during one view’s load does not wait for it in another view', async ({
    assert,
  }) => {
    const page = deferred<HttpResponseLike>()
    const { api, all, unread, snap, table, shared } = await twoViews()
    table[`get ${BASE}?filter=unread`] = () => page.promise
    const reloading = unread.load()
    await api.receive({
      event: 'changed',
      change: { action: 'read', ids: [A] },
      counts: counts(1, 1, 5),
    })
    // The idle view applies it now; the loading one replays it on top of its page.
    assert.isNotNull(snap(all).items[0].readAt)
    assert.isNull(snap(unread).items[0].readAt)
    assert.deepEqual(shared().counts, counts(1, 1, 5))
    page.resolve(list([item(A), item(C)], counts(2, 2, 3)))
    await reloading
    await tick()
    assert.isNotNull(snap(unread).items.find((i) => i.id === A)!.readAt)
    assert.deepEqual(shared().counts, counts(1, 1, 5))
  })
})

test.group('Inbox views | identity and revisions', () => {
  test('a new revision reloads every loaded view in the background', async ({ assert }) => {
    const { api, all, unread, snap, urls } = await twoViews()
    api.hydrate(prop({ revision: 'r2', counts: counts(2, 2) }))
    assert.isFalse(snap(all).loading)
    await tick()
    assert.sameMembers(urls(), [`get ${BASE}`, `get ${BASE}?filter=unread`])
    assert.isTrue(snap(unread).loaded)
  })

  test('a logout clears every view but keeps what each one shows', async ({ assert }) => {
    const { api, all, unread, snap, shared } = await twoViews()
    api.hydrate(null)
    assert.isFalse(shared().ready)
    for (const v of [all, unread]) {
      assert.deepEqual(snap(v).items, [])
      assert.isFalse(snap(v).loaded)
    }
    assert.equal(snap(unread).filter, 'unread')
  })

  test('another user empties every view, and late answers stay out', async ({ assert }) => {
    const page = deferred<HttpResponseLike>()
    const { api, unread, snap, table } = await twoViews()
    table[`get ${BASE}?filter=unread`] = () => page.promise
    const loading = unread.load()
    api.hydrate(prop({ channel: 'notifications/users/2', counts: counts(0, 0) }))
    page.resolve(list([item(A)], counts(9, 9)))
    await loading
    assert.deepEqual(snap(unread).items, [])
    assert.deepEqual(api.store.getSnapshot().counts, counts(0, 0))
  })
})

test.group('Inbox views | shared prop', () => {
  test('copies categories, tabs, categoryFilter and selectable, with defaults', ({ assert }) => {
    const { api } = inboxWith()
    const full = prop()
    api.hydrate(full)
    const s = api.store.getSnapshot()
    assert.deepEqual(s.categories, full.categories)
    assert.deepEqual(s.tabs, full.tabs)
    assert.equal(s.categoryFilter, full.categoryFilter)
    assert.equal(s.selectable, full.selectable)

    const { api: bare } = inboxWith()
    const legacy = prop() as Partial<ReturnType<typeof prop>>
    delete legacy.categories
    delete legacy.tabs
    delete legacy.categoryFilter
    delete legacy.selectable
    bare.hydrate(legacy as ReturnType<typeof prop>)
    const b = bare.store.getSnapshot()
    assert.deepEqual(b.categories, [])
    assert.deepEqual(b.tabs, [])
    assert.isFalse(b.categoryFilter)
    assert.isTrue(b.selectable)
  })

  test('unreadCount reads the live maps and falls back to the prop entry', ({ assert }) => {
    const { api } = inboxWith()
    api.hydrate(
      prop({
        counts: { unread: 5, unseen: 5, at: 1, categories: { billing: 4 } },
        categories: [
          { key: 'billing', label: 'Billing', unread: 1 },
          { key: 'security', label: 'Security', unread: 2 },
        ],
        tabs: [{ key: 'urgent', label: 'Urgent', unread: 7 }],
      })
    )
    const s = api.store.getSnapshot()
    assert.equal(unreadCount(s), 5)
    assert.equal(unreadCount(s, { category: 'billing' }), 4)
    assert.equal(unreadCount(s, { category: 'security' }), 2)
    assert.equal(unreadCount(s, { tab: 'urgent' }), 7)
    assert.equal(unreadCount(s, { tab: 'nope' }), 0)
    assert.equal(unreadCount(s, { category: null }), 5)
  })
})

test.group('Inbox views | actions apply to every view', () => {
  test('read updates the item in both views and adopts the server counts', async ({ assert }) => {
    const { api, all, unread, snap, table, shared } = await twoViews()
    table[`post ${BASE}/${A}/read`] = change('read', [A], counts(1, 1, 5))
    const reading = api.read(A)
    assert.isNotNull(snap(all).items[0].readAt)
    assert.isNotNull(snap(unread).items[0].readAt)
    // Counted once, although two views list it.
    assert.deepEqual(shared().counts, counts(1, 1))
    await reading
    assert.deepEqual(shared().counts, counts(1, 1, 5))
  })

  test('a failed read is rolled back in every view, with one shared actionError', async ({
    assert,
  }) => {
    const { api, all, unread, snap, table, shared } = await twoViews()
    table[`post ${BASE}/${A}/read`] = fail(500)
    await api.read(A)
    assert.isNull(snap(all).items[0].readAt)
    assert.isNull(snap(unread).items[0].readAt)
    assert.deepEqual(shared().counts, counts(2, 2))
    assert.instanceOf(shared().actionError, InboxHttpError)
    assert.isNull(snap(all).error)
    api.clearError()
    assert.isNull(shared().actionError)
  })

  test('archiving moves the item into a loaded archived view, and back on failure', async ({
    assert,
  }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, all, snap, table } = await twoViews()
    const archived = api.view('archived')
    await archived.load({ filter: 'archived' })
    table[`post ${BASE}/${A}/archive`] = () => answer.promise
    const archiving = api.archive(A)
    assert.notInclude(ids(snap(all).items), A)
    assert.deepEqual(ids(snap(archived).items), [A])
    answer.resolve(fail(500))
    await archiving
    assert.include(ids(snap(all).items), A)
    assert.deepEqual(snap(archived).items, [])
  })

  test('a category view only takes items of its category', async ({ assert }) => {
    const { api, table } = await twoViews({
      [`get ${BASE}?filter=archived&category=security`]: list([]),
    })
    const billing = api.view('security')
    await billing.load({ filter: 'archived', category: 'security' })
    table[`post ${BASE}/${A}/archive`] = change('archive', [A], counts(1, 1))
    await api.archive(A)
    assert.deepEqual(billing.store.getSnapshot().items, [])
  })

  test('remove takes the item out of every view for good', async ({ assert }) => {
    const { api, all, unread, snap, table } = await twoViews()
    table[`post ${BASE}/${A}/delete`] = change('delete', [A], counts(1, 1))
    await api.remove(A)
    assert.notInclude(ids(snap(all).items), A)
    assert.notInclude(ids(snap(unread).items), A)
  })
})

test.group('Inbox views | arrivals', () => {
  test('an arrival enters the all and unread views, not the archived one', async ({ assert }) => {
    const { api, all, unread, snap, urls } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
    })
    const archived = api.view('archived')
    await archived.load({ filter: 'archived' })
    const before = urls().length
    await api.receive(arrived(NEW, counts(3, 3)))
    await tick()
    assert.equal(snap(all).items[0].id, NEW)
    assert.equal(snap(unread).items[0].id, NEW)
    assert.deepEqual(snap(archived).items, [])
    // Fetched once for every view.
    assert.deepEqual(urls().slice(before), [`get ${BASE}/${NEW}`])
  })

  test('a read arrival stays out of the unread view', async ({ assert }) => {
    const { api, all, unread, snap } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW, { readAt: 'x' }), counts: counts(2, 2) }),
    })
    await api.receive(arrived(NEW, counts(2, 2)))
    await tick()
    assert.equal(snap(all).items[0].id, NEW)
    assert.notInclude(ids(snap(unread).items), NEW)
  })

  test('holdArrivals keeps arrivals in pending; showPending puts them on top', async ({
    assert,
  }) => {
    const N2 = id(10)
    const { api, all, unread, snap, shared } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
      [`get ${BASE}/${N2}`]: ok({ item: item(N2), counts: counts(4, 4) }),
    })
    all.holdArrivals(true)
    await api.receive(arrived(NEW, counts(3, 3)))
    await api.receive(arrived(N2, counts(4, 4)))
    await api.receive(arrived(NEW, counts(4, 4)))
    await tick()
    // The bell moves at once; the held view's list does not.
    assert.deepEqual(shared().counts, counts(4, 4))
    assert.equal(snap(all).items[0].id, A)
    assert.deepEqual(ids(snap(all).pending), [N2, NEW])
    // Views that do not hold take them right away.
    assert.deepEqual(ids(snap(unread).items).slice(0, 2), [N2, NEW])

    all.showPending()
    assert.deepEqual(ids(snap(all).items).slice(0, 3), [N2, NEW, A])
    assert.deepEqual(snap(all).pending, [])
  })

  test('holdArrivals(false) flushes the pending items', async ({ assert }) => {
    const { api, all, snap } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
    })
    all.holdArrivals(true)
    await api.receive(arrived(NEW, counts(3, 3)))
    await tick()
    assert.lengthOf(snap(all).pending, 1)
    all.holdArrivals(false)
    assert.equal(snap(all).items[0].id, NEW)
    assert.deepEqual(snap(all).pending, [])
  })

  test('a pending item follows changes and leaves when deleted', async ({ assert }) => {
    const { api, all, snap } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
    })
    all.holdArrivals(true)
    await api.receive(arrived(NEW, counts(3, 3)))
    await tick()
    await api.receive({
      event: 'changed',
      change: { action: 'read', ids: [NEW] },
      counts: counts(2, 2),
    })
    assert.isNotNull(snap(all).pending[0].readAt)
    await api.receive({
      event: 'changed',
      change: { action: 'retract', ids: [NEW] },
      counts: counts(2, 2),
    })
    assert.deepEqual(snap(all).pending, [])
  })

  test('onArrival fires once per item, with the item, until stopped', async ({ assert }) => {
    const N2 = id(10)
    const { api, urls } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW, { title: 'New' }), counts: counts(3, 3) }),
      [`get ${BASE}/${N2}`]: ok({ item: item(N2), counts: counts(4, 4) }),
    })
    const seen: string[] = []
    const stop = api.onArrival((i) => seen.push(`${i.id}:${i.title}`))
    await api.receive(arrived(NEW, counts(3, 3)))
    await api.receive(arrived(NEW, counts(3, 3)))
    await tick()
    stop()
    await api.receive(arrived(N2, counts(4, 4)))
    await tick()
    assert.deepEqual(seen, [`${NEW}:New`])
    assert.lengthOf(
      urls().filter((u) => u === `get ${BASE}/${NEW}`),
      1
    )
  })

  test('onArrival fetches the item even before any list is loaded', async ({ assert }) => {
    const { api, urls } = inboxWith({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(1, 1) }),
    })
    api.hydrate(prop())
    const seen: string[] = []
    api.onArrival((i) => seen.push(i.id))
    await api.receive(arrived(NEW, counts(1, 1)))
    await tick()
    assert.deepEqual(seen, [NEW])
    assert.deepEqual(urls(), [`get ${BASE}/${NEW}`])
  })

  test('onArrival is not fired for replays nor for paginated items', async ({ assert }) => {
    const page = deferred<HttpResponseLike>()
    const { api, all, table } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
    })
    const seen: string[] = []
    api.onArrival((i) => seen.push(i.id))
    table[`get ${BASE}`] = () => page.promise
    const reloading = all.load()
    await api.receive(arrived(NEW, counts(3, 3)))
    page.resolve(list([item(A)], counts(3, 3), A))
    await reloading
    await tick()
    table[`get ${BASE}?cursor=${A}`] = list([item(B)])
    await all.loadMore()
    assert.deepEqual(seen, [NEW])
  })

  test('onArrival skips an item deleted while it was being fetched', async ({ assert }) => {
    const fetched = deferred<HttpResponseLike>()
    const { api } = await twoViews({ [`get ${BASE}/${NEW}`]: () => fetched.promise })
    const seen: string[] = []
    api.onArrival((i) => seen.push(i.id))
    const receiving = api.receive(arrived(NEW, counts(3, 3)))
    await api.receive({
      event: 'changed',
      change: { action: 'retract', ids: [NEW] },
      counts: counts(2, 2),
    })
    fetched.resolve(ok({ item: item(NEW), counts: counts(3, 3) }))
    await receiving
    await tick()
    assert.deepEqual(seen, [])
  })
})

test.group('Inbox views | tab views', () => {
  test('a tab view refetches its first page on an arrival instead of guessing', async ({
    assert,
  }) => {
    const { api, urls, table } = inboxWith({
      [`get ${BASE}?tab=urgent`]: list([item(A)], counts(1, 1)),
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(2, 2) }),
    })
    api.hydrate(prop())
    const urgent = api.view('urgent')
    await urgent.load({ tab: 'urgent' })
    table[`get ${BASE}?tab=urgent`] = list([item(NEW), item(A)], counts(2, 2))
    await api.receive(arrived(NEW, counts(2, 2)))
    await api.receive(arrived(id(11), counts(3, 3)))
    await tick(5)
    await tick(5)
    assert.deepEqual(ids(urgent.store.getSnapshot().items), [NEW, A])
    // Two arrivals in a row coalesce into one refetch.
    assert.lengthOf(
      urls().filter((u) => u === `get ${BASE}?tab=urgent`),
      2
    )
  })

  test('a holding tab view puts the new rows of its refetch in pending', async ({ assert }) => {
    const { api, table } = inboxWith({
      [`get ${BASE}?tab=urgent`]: list([item(A)], counts(1, 1)),
    })
    api.hydrate(prop())
    const urgent = api.view('urgent')
    await urgent.load({ tab: 'urgent' })
    urgent.holdArrivals(true)
    table[`get ${BASE}?tab=urgent`] = list([item(NEW), item(A)], counts(2, 2))
    await api.receive(arrived(NEW, counts(2, 2)))
    await tick(5)
    await tick(5)
    assert.deepEqual(ids(urgent.store.getSnapshot().items), [A])
    assert.deepEqual(ids(urgent.store.getSnapshot().pending), [NEW])
  })
})

test.group('Inbox views | batch', () => {
  const many = Array.from({ length: 250 }, (_, n) => id(1000 - n))

  test('250 ids go in 3 requests of at most 100, optimistically', async ({ assert }) => {
    const sent: Array<{ action: unknown; n: number }> = []
    const { api, bindings } = inboxWith({
      [`get ${BASE}`]: list(
        many.map((i) => item(i)),
        counts(250, 250)
      ),
      [`post ${BASE}/batch`]: (req) => {
        const body = req.data as { action: string; ids: string[] }
        sent.push({ action: body.action, n: body.ids.length })
        return change('read', body.ids, counts(0, 0, 9))
      },
    })
    api.hydrate(prop({ counts: counts(250, 250) }))
    const all = api.view()
    await all.load()
    bindings.requests.length = 0
    const reading = api.batch('read', many)
    assert.isTrue(all.store.getSnapshot().items.every((i) => i.readAt !== null))
    assert.deepEqual(api.store.getSnapshot().counts, counts(0, 0))
    await reading
    assert.deepEqual(sent, [
      { action: 'read', n: 100 },
      { action: 'read', n: 100 },
      { action: 'read', n: 50 },
    ])
  })

  test('a failed chunk is rolled back, the others stay', async ({ assert }) => {
    let calls = 0
    const { api } = inboxWith({
      [`get ${BASE}`]: list(
        many.map((i) => item(i)),
        counts(250, 250)
      ),
      [`post ${BASE}/batch`]: (req) => {
        const body = req.data as { ids: string[] }
        return ++calls === 2 ? fail(500) : change('archive', body.ids, counts(150, 150, 9))
      },
    })
    api.hydrate(prop({ counts: counts(250, 250) }))
    const all = api.view()
    await all.load()
    await api.batch('archive', many)
    assert.deepEqual(ids(all.store.getSnapshot().items), many.slice(100, 200))
    assert.instanceOf(api.store.getSnapshot().actionError, InboxHttpError)
  })

  test('seen goes to /seen/items; delete goes to /batch', async ({ assert }) => {
    const { api, all, snap, table, bindings } = await twoViews()
    table[`post ${BASE}/seen/items`] = change('seen', [A, C], counts(2, 0))
    table[`post ${BASE}/batch`] = change('delete', [B], counts(2, 0))
    await api.batch('seen', [A, C])
    assert.isTrue(snap(all).items.every((i) => i.seenAt !== null))
    await api.batch('delete', [B])
    assert.notInclude(ids(snap(all).items), B)
    assert.deepEqual(
      bindings.requests.map((r) => [r.url, r.data]),
      [
        [`${BASE}/seen/items`, { ids: [A, C] }],
        [`${BASE}/batch`, { action: 'delete', ids: [B] }],
      ]
    )
  })

  test('a 404 (selection turned off) is a normal action error', async ({ assert }) => {
    const { api, all, snap, shared } = await twoViews()
    await api.batch('read', [A])
    assert.isNull(snap(all).items[0].readAt)
    assert.equal((shared().actionError as InboxHttpError).status, 404)
  })

  test('an empty batch sends nothing', async ({ assert }) => {
    const { api, bindings } = await twoViews()
    await api.batch('read', [])
    assert.lengthOf(bindings.requests, 0)
  })
})

test.group('Inbox views | mark all and archive all', () => {
  test('archiveAll sends before and archives every listed item', async ({ assert }) => {
    const { api, all, unread, snap, table, bindings, shared } = await twoViews()
    table[`post ${BASE}/archive`] = change('archive', [A, B, C], counts(0, 0, 9))
    const archiving = api.archiveAll()
    assert.deepEqual(snap(all).items, [])
    assert.deepEqual(snap(unread).items, [])
    assert.deepEqual(shared().counts, counts(0, 0))
    await archiving
    assert.deepEqual(bindings.requests[0].data, { before: A })
  })

  test('a category scope sends the category and only touches its items', async ({ assert }) => {
    const { api, table, bindings } = inboxWith({
      [`get ${BASE}`]: list([item(A, { category: 'billing' }), item(B, { category: 'security' })], {
        unread: 2,
        unseen: 2,
        at: 0,
        categories: { billing: 1, security: 1 },
      }),
    })
    api.hydrate(
      prop({ counts: { unread: 2, unseen: 2, at: 0, categories: { billing: 1, security: 1 } } })
    )
    const all = api.view()
    await all.load()
    bindings.requests.length = 0
    table[`post ${BASE}/read`] = change('read', [A], counts(1, 1, 9))
    table[`post ${BASE}/archive`] = change('archive', [A], counts(1, 1, 9))
    const reading = api.markAllRead({ category: 'billing' })
    const s = api.store.getSnapshot()
    assert.equal(s.counts.unread, 1)
    assert.deepEqual(s.counts.categories, { billing: 0, security: 1 })
    assert.isNotNull(all.store.getSnapshot().items[0].readAt)
    assert.isNull(all.store.getSnapshot().items[1].readAt)
    await reading
    await api.archiveAll({ category: 'billing' })
    assert.deepEqual(ids(all.store.getSnapshot().items), [B])
    assert.deepEqual(
      bindings.requests.map((r) => r.data),
      [
        { before: A, category: 'billing' },
        { before: A, category: 'billing' },
      ]
    )
  })
})

test.group('Inbox views | open', () => {
  test('open marks read and visits the url', async ({ assert }) => {
    const { api, all, snap, table, bindings } = await twoViews()
    table[`post ${BASE}/${A}/read`] = change('read', [A], counts(1, 1))
    api.open({ ...snap(all).items[0], url: '/invoices/7' })
    assert.isNotNull(snap(all).items[0].readAt)
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/invoices/7']
    )
    assert.deepEqual(
      bindings.requests.map((r) => r.url),
      [`${BASE}/${A}/read`]
    )
  })

  test('an item without a url is only marked read', async ({ assert }) => {
    const { api, all, snap, bindings } = await twoViews()
    api.open({ ...snap(all).items[0], url: null })
    assert.deepEqual(bindings.visits, [])
    assert.deepEqual(
      bindings.requests.map((r) => r.url),
      [`${BASE}/${A}/read`]
    )
  })

  test('a modified click is left to the browser; a prevented one does nothing', async ({
    assert,
  }) => {
    const { api, all, snap, bindings } = await twoViews()
    let prevented = 0
    const click = (over = {}) => ({
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      defaultPrevented: false,
      preventDefault: () => prevented++,
      ...over,
    })
    const target = { ...snap(all).items[0], url: '/invoices/7' }
    api.open(target, click({ metaKey: true }))
    assert.deepEqual(bindings.visits, [])
    assert.equal(prevented, 0)
    assert.lengthOf(bindings.requests, 1)
    api.open(target, click({ defaultPrevented: true }))
    assert.lengthOf(bindings.requests, 1)
    api.open(target, click())
    assert.equal(prevented, 1)
    assert.lengthOf(bindings.visits, 1)
  })

  test('an unsafe url is never visited', async ({ assert }) => {
    const { api, all, snap, bindings } = await twoViews()
    const warn = console.warn
    console.warn = () => {}
    try {
      api.open({ ...snap(all).items[0], url: 'javascript:alert(1)' })
    } finally {
      console.warn = warn
    }
    assert.deepEqual(bindings.visits, [])
  })
})
