// Adapted from inertiaui/notifications (js/inbox.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import { InboxHttpError } from '../../src/client/core/http.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import { connectRealtime } from '../../src/client/core/realtime.ts'
import { fakeAdapter } from './fake_adapter.ts'
import {
  inboxStats,
  itemHref,
  refreshAfterLoss,
  serverSharedState,
  serverViewState,
  unreadCount,
} from '../../src/client/core/inbox_store.ts'
import type { InboxCounts, InboxItem, RealtimeMessage } from '../../src/wire.ts'
import { BASE, counts, inboxWith, item, ok, prop, tick } from './inbox_setup.ts'

const CHANNEL = 'notifications/users/1'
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
        moreFailed: false,
        pending: [],
        holding: false,
        verifyFrom: null,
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

test.group('Inbox views | a dropped tab', () => {
  test('a stale load of a dropped tab, then the corrected load: no error is left, in either order', async ({
    assert,
  }) => {
    for (const staleLast of [false, true]) {
      const stale = deferred<HttpResponseLike>()
      const fresh = deferred<HttpResponseLike>()
      const { api } = inboxWith({
        [`get ${BASE}?tab=gone`]: () => stale.promise,
        [`get ${BASE}`]: () => fresh.promise,
      })
      api.hydrate(prop({ counts: counts(2, 2) }))
      const view = api.view('panel')
      const first = view.load({ tab: 'gone' })
      const corrected = view.load({ filter: 'all', tab: null })
      const answers = [
        () => stale.resolve({ status: 422, headers: {}, data: {} }),
        () => fresh.resolve(list([item(A)])),
      ]
      if (staleLast) answers.reverse()
      for (const answer of answers) {
        answer()
        await tick()
      }
      await Promise.all([first, corrected])
      const s = view.store.getSnapshot()
      assert.isNull(s.error, `stale last: ${staleLast}`)
      assert.isFalse(s.moreFailed)
      assert.isFalse(s.loading)
      assert.deepEqual(ids(s.items), [A])
      assert.isNull(s.tab)
    }
  })

  test('a background reload that succeeds clears the error a failed load left', async ({
    assert,
  }) => {
    const { api, table } = inboxWith({ [`get ${BASE}`]: list([item(A)]) })
    api.hydrate(prop({ counts: counts(2, 2) }))
    const view = api.view()
    await view.load()
    table[`get ${BASE}`] = fail()
    await view.load()
    assert.isNotNull(view.store.getSnapshot().error)
    table[`get ${BASE}`] = list([item(A), item(B)])
    table[`get ${BASE}/counts`] = ok({ counts: counts(2, 2) })
    await api.refresh()
    const s = view.store.getSnapshot()
    assert.deepEqual(ids(s.items), [A, B])
    assert.isNull(s.error)
    assert.isFalse(s.moreFailed)
  })

  test('moreFailed marks a failed next page only; a new load clears it', async ({ assert }) => {
    const { api, table } = inboxWith({ [`get ${BASE}`]: list([item(A)], counts(2, 2), 'c2') })
    api.hydrate(prop({ counts: counts(2, 2) }))
    const view = api.view('panel')
    await view.load()
    table[`get ${BASE}?cursor=c2`] = fail()
    await view.loadMore()
    assert.isTrue(view.store.getSnapshot().moreFailed)
    assert.deepEqual(ids(view.store.getSnapshot().items), [A])
    table[`get ${BASE}`] = fail()
    await view.load()
    assert.isFalse(view.store.getSnapshot().moreFailed)
    assert.isNotNull(view.store.getSnapshot().error)
  })
})

test.group('Inbox views | identity and revisions', () => {
  test('a new revision reloads every subscribed view in the background', async ({ assert }) => {
    const { api, all, unread, snap, urls } = await twoViews()
    const offs = [all, unread].map((v) => v.store.subscribe(() => {}))
    api.hydrate(prop({ revision: 'r2', counts: counts(2, 2) }))
    assert.isFalse(snap(all).loading)
    await tick()
    assert.sameMembers(urls(), [`get ${BASE}`, `get ${BASE}?filter=unread`])
    assert.isTrue(snap(unread).loaded)
    offs.forEach((off) => off())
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

test.group('Inbox views | identity without realtime', () => {
  // Without Transmit the channel is null for everyone and the url is the
  // app's: only the identity key says the inbox became someone else's.
  // `twoViews()` starts on the fixture's prop: no channel, its own identity.
  const mine = { channel: null }
  const theirs = { channel: null, identity: 'user-2' }

  test('another identity on the same url and channel is another inbox: nothing survives', async ({
    assert,
  }) => {
    const { api, all, unread, snap, shared } = await twoViews()
    api.hydrate(prop({ ...mine, counts: counts(2, 2) }))
    assert.deepEqual(ids(snap(all).items), [A, B, C], 'the same identity keeps the lists')
    api.hydrate(prop({ ...theirs, counts: counts(0, 0), revision: null }))
    assert.equal(shared().identity, 'user-2')
    for (const v of [all, unread]) {
      assert.deepEqual(snap(v).items, [])
      assert.isFalse(snap(v).loaded)
    }
    assert.deepEqual(shared().counts, counts(0, 0))
  })

  test('an impersonation through a client-side page (not the server’s) is still a switch', async ({
    assert,
  }) => {
    const { api, all, snap, shared } = await twoViews()
    api.hydrate(prop({ ...mine, counts: counts(2, 2, 5) }))
    // A history or cached page of the same inbox would be ignored; another
    // identity never is, older stamp or not.
    api.hydrate(prop({ ...theirs, counts: counts(7, 7, 1) }), { source: 'history' })
    assert.deepEqual(snap(all).items, [])
    assert.deepInclude(shared().counts, { unread: 7, unseen: 7 })
  })

  test('an answer in flight from the previous identity cannot set the counts or the rows', async ({
    assert,
  }) => {
    const page = deferred<HttpResponseLike>()
    const acting = deferred<HttpResponseLike>()
    const count = deferred<HttpResponseLike>()
    const { api, all, unread, snap, shared, table } = await twoViews()
    table[`get ${BASE}?filter=unread`] = () => page.promise
    table[`post ${BASE}/${A}/read`] = () => acting.promise
    table[`get ${BASE}/counts`] = () => count.promise
    const loading = unread.load()
    const reading = api.read(A)
    const refreshing = api.refresh({ list: false })

    api.hydrate(prop({ ...theirs, counts: counts(0, 0, 1), revision: null }))
    // The previous tenant's answers land late, with newer stamps.
    page.resolve(list([item(A)], counts(9, 9, 50)))
    acting.resolve(change('read', [A], counts(8, 8, 60)))
    count.resolve(ok({ counts: counts(7, 7, 70) }))
    await Promise.all([loading, reading, refreshing])
    await tick()

    assert.deepEqual(shared().counts, counts(0, 0, 1))
    assert.deepEqual(snap(unread).items, [])
    assert.deepEqual(snap(all).items, [])
  })

  test('the same identity is the same inbox, whatever the page', async ({ assert }) => {
    const { api, all, snap, urls } = await twoViews()
    api.hydrate(prop({ ...mine, counts: counts(2, 2) }))
    api.hydrate(prop({ ...mine, counts: counts(2, 2) }), { source: 'client' })
    await tick()
    assert.deepEqual(ids(snap(all).items), [A, B, C])
    assert.deepEqual(urls(), [])
  })

  test('a server that sends no identity is told apart by channel and url, as before', async ({
    assert,
  }) => {
    const legacy = (over = {}) => {
      const p: Record<string, unknown> = prop({ counts: counts(2, 2), ...over })
      delete p.identity
      return p as unknown as ReturnType<typeof prop>
    }
    const ctx = inboxWith({ [`get ${BASE}`]: list([item(A)], counts(2, 2)) })
    ctx.api.hydrate(legacy())
    const v = ctx.api.view()
    await v.load()
    assert.isNull(ctx.api.store.getSnapshot().identity)
    ctx.api.hydrate(legacy())
    assert.deepEqual(ids(v.store.getSnapshot().items), [A])
    ctx.api.hydrate(legacy({ channel: 'notifications/users/2' }))
    assert.deepEqual(v.store.getSnapshot().items, [])
  })

  test('the server snapshot carries the identity', ({ assert }) => {
    assert.equal(serverSharedState(prop(theirs)).identity, 'user-2')
    assert.isNull(serverSharedState(null).identity)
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
    assert.deepEqual(s.filterCategories, full.filterCategories)
    assert.equal(s.selectable, full.selectable)

    const { api: bare } = inboxWith()
    const legacy = prop() as Partial<ReturnType<typeof prop>>
    delete legacy.categories
    delete legacy.tabs
    delete legacy.categoryFilter
    delete legacy.filterCategories
    delete legacy.selectable
    bare.hydrate(legacy as ReturnType<typeof prop>)
    const b = bare.store.getSnapshot()
    assert.deepEqual(b.categories, [])
    assert.deepEqual(b.tabs, [])
    assert.isFalse(b.categoryFilter)
    assert.deepEqual(b.filterCategories, [])
    assert.isTrue(b.selectable)
  })

  test('the chips: the server’s list, or every category from a server that predates it', ({
    assert,
  }) => {
    const chosen = [{ key: 'security', label: 'Alerts', unread: 1 }]
    const { api } = inboxWith()
    api.hydrate(prop({ filterCategories: chosen }))
    assert.deepEqual(api.store.getSnapshot().filterCategories, chosen)
    assert.isTrue(api.store.getSnapshot().categoryFilter)
    assert.deepEqual(serverSharedState(prop({ filterCategories: chosen })).filterCategories, chosen)
    // An empty list is no chips, whatever the flag says.
    api.hydrate(prop({ filterCategories: [], revision: 'r2' }))
    assert.isFalse(api.store.getSnapshot().categoryFilter)

    const { api: old } = inboxWith()
    const before = prop() as Partial<ReturnType<typeof prop>>
    delete before.filterCategories
    old.hydrate(before as ReturnType<typeof prop>)
    assert.deepEqual(old.store.getSnapshot().filterCategories, before.categories)
    // A chip's own count is the fallback when no live map has the key.
    assert.equal(
      unreadCount(
        { counts: counts(0, 0), categories: [], tabs: [], filterCategories: chosen },
        { category: 'security' }
      ),
      1
    )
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

  test('onArrival fires once per message, with the item, until stopped', async ({ assert }) => {
    const N2 = id(10)
    const { api, urls } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW, { title: 'New' }), counts: counts(3, 3) }),
      [`get ${BASE}/${N2}`]: ok({ item: item(N2), counts: counts(4, 4) }),
    })
    const seen: string[] = []
    const stop = api.onArrival((i) => seen.push(`${i.id}:${i.title}`))
    // Two listeners and every view share one fetch per message.
    api.onArrival(() => {})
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
  /** A tab view on 'urgent' with one item, paged (more to load). */
  async function tabView(routes: Parameters<typeof inboxWith>[0] = {}) {
    const ctx = inboxWith({
      [`get ${BASE}?tab=urgent`]: list([item(A, { tabs: ['urgent'] })], counts(1, 1), A),
      [`get ${BASE}?tab=urgent&cursor=${A}`]: list([item(C, { tabs: ['urgent'] })], counts(1, 1)),
      ...routes,
    })
    ctx.api.hydrate(prop())
    const urgent = ctx.api.view('urgent')
    const off = urgent.store.subscribe(() => {})
    await urgent.load({ tab: 'urgent' })
    await urgent.loadMore()
    ctx.bindings.requests.length = 0
    return { ...ctx, urgent, off, snap: () => urgent.store.getSnapshot() }
  }

  test('an arrival enters a tab view when its tabs name it, without a refetch', async ({
    assert,
  }) => {
    const OTHER = id(11)
    const { api, snap, urls } = await tabView({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW, { tabs: ['urgent'] }), counts: counts(2, 2) }),
      [`get ${BASE}/${OTHER}`]: ok({ item: item(OTHER, { tabs: [] }), counts: counts(3, 3) }),
    })
    await api.receive(arrived(NEW, counts(2, 2)))
    await api.receive(arrived(OTHER, counts(3, 3)))
    await tick()
    // The scrolled pages stay; only the matching arrival is added.
    assert.deepEqual(ids(snap().items), [NEW, A, C])
    assert.deepEqual(urls(), [`get ${BASE}/${NEW}`, `get ${BASE}/${OTHER}`])
  })

  test('a holding tab view keeps a matching arrival in pending', async ({ assert }) => {
    const { api, urgent, snap } = await tabView({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW, { tabs: ['urgent'] }), counts: counts(2, 2) }),
    })
    urgent.holdArrivals(true)
    await api.receive(arrived(NEW, counts(2, 2)))
    await tick()
    assert.deepEqual(ids(snap().items), [A, C])
    assert.deepEqual(ids(snap().pending), [NEW])
  })

  test('an update that changes the tabs moves the item between views', async ({ assert }) => {
    const { api, snap, table, bindings } = await tabView({
      [`get ${BASE}`]: list([item(B, { tabs: [] }), item(A, { tabs: ['urgent'] })], counts(2, 2)),
    })
    const all = api.view()
    await all.load()
    bindings.requests.length = 0
    // B now matches the tab, A no longer does.
    table[`get ${BASE}/${B}`] = ok({ item: item(B, { tabs: ['urgent'] }), counts: counts(2, 2) })
    table[`get ${BASE}/${A}`] = ok({ item: item(A, { tabs: [] }), counts: counts(2, 2) })
    await api.receive({
      event: 'changed',
      change: { action: 'update', ids: [A, B] },
      counts: counts(2, 2),
    })
    await tick()
    assert.deepEqual(ids(snap().items), [B, C])
    assert.deepEqual(ids(all.store.getSnapshot().items), [B, A])
    assert.lengthOf(bindings.requests, 2)
  })

  test('unarchiving elsewhere puts a matching item back in the tab view', async ({ assert }) => {
    const { api, snap, table } = await tabView({
      [`get ${BASE}?filter=archived`]: list([item(B, { tabs: ['urgent'], archivedAt: 'x' })]),
    })
    const archived = api.view('archived')
    await archived.load({ filter: 'archived' })
    table[`post ${BASE}/${B}/unarchive`] = change('unarchive', [B], counts(2, 2))
    await api.unarchive(B)
    assert.deepEqual(ids(snap().items), [A, B, C])
  })
})

test.group('Inbox views | re-sends and held views', () => {
  test('a key() re-send shows the new content in every view', async ({ assert }) => {
    let title = 'First'
    const { api, all, unread, snap } = await twoViews({
      [`get ${BASE}/${NEW}`]: () => ok({ item: item(NEW, { title }), counts: counts(3, 3) }),
    })
    await api.receive(arrived(NEW, counts(3, 3, 1)))
    await tick()
    title = 'Second'
    await api.receive(arrived(NEW, counts(3, 3, 2)))
    await tick()
    assert.equal(snap(all).items[0].title, 'Second')
    assert.equal(snap(unread).items[0].title, 'Second')
  })

  test('onArrival: a re-send is announced again, an update never', async ({ assert }) => {
    const { api } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
    })
    const seen: string[] = []
    api.onArrival((i) => seen.push(i.id))
    await api.receive(arrived(NEW, counts(3, 3, 1)))
    await tick()
    assert.lengthOf(seen, 1)
    await api.receive(arrived(NEW, counts(3, 3, 2)))
    await tick()
    assert.lengthOf(seen, 2)
    await api.receive({
      event: 'changed',
      change: { action: 'update', ids: [NEW] },
      counts: counts(3, 3, 3),
    })
    await tick()
    assert.lengthOf(seen, 2)
  })

  test('loadMore appends only while the cursor it started from still holds', async ({ assert }) => {
    const more = deferred<HttpResponseLike>()
    const page = deferred<HttpResponseLike>()
    let first = true
    const { api, table } = inboxWith({
      [`get ${BASE}?cursor=${A}`]: () => more.promise,
    })
    table[`get ${BASE}`] = () => {
      if (first) {
        first = false
        return list([item(A)], counts(1, 1), A)
      }
      return page.promise
    }
    api.hydrate(prop())
    const v = api.view()
    await v.load()
    api.hydrate(prop({ revision: 'r2' }))
    const paging = v.loadMore()
    page.resolve(list([item(NEW), item(A)], counts(2, 2), NEW))
    await tick()
    more.resolve(list([item(B)], counts(2, 2)))
    await paging
    assert.deepEqual(ids(v.store.getSnapshot().items), [NEW, A])
    assert.equal(v.store.getSnapshot().nextCursor, NEW)
    assert.isFalse(v.store.getSnapshot().loading)
  })

  test('a held view’s background reload keeps only pending ids still on page one', async ({
    assert,
  }) => {
    const N2 = id(10)
    const { api, all, snap, table } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
      [`get ${BASE}/${N2}`]: ok({ item: item(N2), counts: counts(4, 4) }),
    })
    const off = all.store.subscribe(() => {})
    all.holdArrivals(true)
    await api.receive(arrived(NEW, counts(3, 3)))
    await api.receive(arrived(N2, counts(4, 4)))
    await tick()
    assert.deepEqual(ids(snap(all).pending), [N2, NEW])
    // NEW was deleted while its message was missed: the reload lacks it.
    table[`get ${BASE}`] = list([item(N2), item(A), item(C)], counts(3, 3, 9))
    await api.refresh()
    assert.deepEqual(ids(snap(all).pending), [N2])
    all.showPending()
    assert.notInclude(ids(snap(all).items), NEW)
    off()
  })

  test('a partial rollback leaves a view without the item untouched', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, all, unread, snap, table } = await twoViews()
    const archivedView = api.view('archived')
    await archivedView.load({ filter: 'archived' })
    const before = snap(archivedView)
    table[`post ${BASE}/${B}/unread`] = () => answer.promise
    // B (read) is not in the unread view, but enters it with the action.
    const unreading = api.unread(B)
    assert.include(ids(snap(unread).items), B)
    // Another message touches the counts, so the rollback is partial.
    await api.receive({
      event: 'changed',
      change: { action: 'seen', ids: [C] },
      counts: counts(5, 5, 7),
    })
    answer.resolve(fail(500))
    await unreading
    assert.strictEqual(snap(archivedView), before)
    assert.isNotNull(snap(all).items.find((i) => i.id === B)!.readAt)
    assert.notInclude(ids(snap(unread).items), B)
  })

  test('markAllRead bounds by the acting view, leaving what it holds out', async ({ assert }) => {
    const { api, all, unread, table, bindings } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
    })
    table[`post ${BASE}/read`] = change('read', [], counts(0, 0, 9))
    all.holdArrivals(true)
    await api.receive(arrived(NEW, counts(3, 3)))
    await tick()
    // The unread view shows NEW, the default one holds it.
    assert.equal(unread.store.getSnapshot().items[0].id, NEW)
    bindings.requests.length = 0
    await api.markAllRead({ view: 'default' })
    assert.deepEqual(bindings.requests[0].data, { before: A })
    // Without a view, an id any view holds is not taken as seen either.
    bindings.requests.length = 0
    await api.markAllRead()
    assert.deepEqual(bindings.requests[0].data, { before: A })
  })

  test('the view state says whether it holds arrivals', ({ assert }) => {
    const { api } = inboxWith()
    const v = api.view('p')
    assert.isFalse(v.store.getSnapshot().holding)
    v.holdArrivals(true)
    assert.isTrue(v.store.getSnapshot().holding)
    v.holdArrivals(false)
    assert.isFalse(v.store.getSnapshot().holding)
  })

  test('itemHref gives the url only when it passes the url rule', ({ assert }) => {
    assert.equal(itemHref(item(A, { url: '/invoices/1' })), '/invoices/1')
    assert.isUndefined(itemHref(item(A, { url: null })))
    assert.isUndefined(itemHref(item(A, { url: 'javascript:alert(1)' })))
  })
})

test.group('Inbox views | lifetime', () => {
  test('a released view makes no request; a new one loads fresh', async ({ assert }) => {
    const { api, unread, urls, bindings } = await twoViews()
    // Subscribed once, then left: released on the next microtask.
    unread.store.subscribe(() => {})()
    await tick()
    api.hydrate(prop({ revision: 'r2', counts: counts(2, 2) }))
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}`])
    const again = api.view('unread')
    assert.notStrictEqual(again, unread)
    assert.isFalse(again.store.getSnapshot().loaded)
    bindings.requests.length = 0
    const off = again.store.subscribe(() => {})
    await again.load({ filter: 'unread' })
    assert.deepEqual(urls(), [`get ${BASE}?filter=unread`])
    bindings.requests.length = 0
    api.hydrate(prop({ revision: 'r3', counts: counts(2, 2) }))
    await tick()
    assert.sameMembers(urls(), [`get ${BASE}`, `get ${BASE}?filter=unread`])
    off()
  })

  test('random view names do not pile up requests', async ({ assert }) => {
    const { api, urls, bindings } = inboxWith({ [`get ${BASE}`]: list([item(A)]) })
    api.hydrate(prop())
    for (let n = 0; n < 5; n++) {
      const v = api.view(`w${n}`)
      const off = v.store.subscribe(() => {})
      await v.load()
      off()
    }
    await tick()
    // Released: the names do not pile up either.
    assert.notStrictEqual(api.view('w0').store.getSnapshot().loaded, true)
    bindings.requests.length = 0
    api.hydrate(prop({ revision: 'r2' }))
    await api.refresh()
    assert.deepEqual(urls(), [`get ${BASE}/counts`])
  })

  test('releaseView forgets a view; its late answers are ignored', async ({ assert }) => {
    const page = deferred<HttpResponseLike>()
    const { api, bindings } = inboxWith({ [`get ${BASE}?filter=unread`]: () => page.promise })
    api.hydrate(prop())
    const v = api.view('panel')
    const loading = v.load({ filter: 'unread' })
    api.releaseView('panel')
    page.resolve(list([item(A)]))
    await loading
    assert.deepEqual(v.store.getSnapshot().items, [])
    assert.notStrictEqual(api.view('panel'), v)
    bindings.requests.length = 0
    await v.load()
    assert.lengthOf(bindings.requests, 0)
  })

  test('destroy() ignores answers in flight and makes later calls no-ops', async ({ assert }) => {
    const page = deferred<HttpResponseLike>()
    const { api, bindings } = inboxWith({ [`get ${BASE}`]: () => page.promise })
    api.hydrate(prop())
    const v = api.view()
    const loading = v.load()
    api.destroy()
    page.resolve(list([item(A)], counts(9, 9, 9)))
    await loading
    assert.deepEqual(v.store.getSnapshot().items, [])
    bindings.requests.length = 0
    await api.receive(arrived(NEW, counts(5, 5, 10)))
    await api.read(A)
    await v.load()
    await api.refresh()
    api.hydrate(prop({ revision: 'r9', counts: counts(7, 7, 11) }))
    assert.lengthOf(bindings.requests, 0)
    assert.notDeepEqual(api.store.getSnapshot().counts, counts(7, 7, 11))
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

  test('archiveAll({ onlyRead }) archives the read rows alone and leaves the counts', async ({
    assert,
  }) => {
    const { api, all, unread, snap, table, bindings, shared } = await twoViews()
    table[`post ${BASE}/archive`] = change('archive', [B], counts(2, 2, 9))
    const archiving = api.archiveAll({ onlyRead: true })
    // Optimistic: B (the read one) leaves, the unread rows and the bell stay.
    assert.deepEqual(ids(snap(all).items), [A, C])
    assert.deepEqual(ids(snap(unread).items), [A, C])
    assert.deepEqual(shared().counts, counts(2, 2))
    await archiving
    assert.deepEqual(bindings.requests[0].data, { before: A, onlyRead: true })
    assert.deepEqual(shared().counts, counts(2, 2, 9))
    assert.isNull(shared().actionError)
  })

  test('archiveAll({ onlyRead }) keeps the scope of the acting view: its tab and category', async ({
    assert,
  }) => {
    const urgent = { tabs: ['urgent'], category: 'security' }
    const { api, table, bindings } = inboxWith({
      [`get ${BASE}?tab=urgent&category=security`]: list([
        item(A, { ...urgent, readAt: 'x', seenAt: 'x' }),
        item(B, urgent),
      ]),
      [`get ${BASE}`]: list([
        item(A, { ...urgent, readAt: 'x', seenAt: 'x' }),
        item(B, urgent),
        item(C, { readAt: 'x', seenAt: 'x' }),
      ]),
    })
    api.hydrate(prop())
    const all = api.view()
    const tab = api.view('tab')
    await all.load()
    await tab.load({ tab: 'urgent', category: 'security' })
    bindings.requests.length = 0
    table[`post ${BASE}/archive`] = change('archive', [A], counts(1, 1, 9))
    await api.archiveAll({ onlyRead: true, view: 'tab' })
    assert.deepEqual(bindings.requests[0].data, {
      before: A,
      category: 'security',
      tab: 'urgent',
      onlyRead: true,
    })
    // Another list's read row outside the tab is left alone.
    assert.deepEqual(ids(all.store.getSnapshot().items), [B, C])
    assert.deepEqual(ids(tab.store.getSnapshot().items), [B])
  })

  test('a failed archiveAll({ onlyRead }) puts the rows back', async ({ assert }) => {
    const { api, all, snap, shared } = await twoViews({
      [`post ${BASE}/archive`]: fail(),
    })
    await api.archiveAll({ onlyRead: true })
    assert.deepEqual(ids(snap(all).items), [A, B, C])
    assert.isNotNull(shared().actionError)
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

test.group('Inbox views | re-sends across tabs and categories', () => {
  test('a key() re-send that changes tabs moves the row between tab views', async ({ assert }) => {
    const { api } = inboxWith({
      [`get ${BASE}?tab=x`]: list([item(A, { tabs: ['x'] })], counts(1, 1)),
      [`get ${BASE}?tab=y`]: list([item(C, { tabs: ['y'] })], counts(1, 1)),
      [`get ${BASE}/${A}`]: ok({ item: item(A, { tabs: ['y'] }), counts: counts(1, 1) }),
    })
    api.hydrate(prop())
    const x = api.view('x')
    const y = api.view('y')
    await x.load({ tab: 'x' })
    await y.load({ tab: 'y' })
    await api.receive(arrived(A, counts(1, 1, 5)))
    await tick()
    assert.deepEqual(x.store.getSnapshot().items, [])
    assert.deepEqual(ids(y.store.getSnapshot().items), [A, C])
  })

  test('a re-send of an archived item leaves the archived view and enters the inbox', async ({
    assert,
  }) => {
    const { api, all, unread, snap } = await twoViews({
      [`get ${BASE}?filter=archived`]: list([item(NEW, { archivedAt: 'x' })]),
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
    })
    const archived = api.view('archived')
    await archived.load({ filter: 'archived' })
    await api.receive(arrived(NEW, counts(3, 3, 5)))
    await tick()
    assert.deepEqual(snap(archived).items, [])
    assert.equal(snap(all).items[0].id, NEW)
    assert.equal(snap(unread).items[0].id, NEW)
  })

  test('a re-send that changes category leaves a category view', async ({ assert }) => {
    const { api } = inboxWith({
      [`get ${BASE}?category=billing`]: list([item(A, { category: 'billing' })]),
      [`get ${BASE}/${A}`]: ok({ item: item(A, { category: 'security' }), counts: counts(1, 1) }),
    })
    api.hydrate(prop())
    const billing = api.view('billing')
    await billing.load({ category: 'billing' })
    await api.receive(arrived(A, counts(1, 1, 5)))
    await tick()
    assert.deepEqual(billing.store.getSnapshot().items, [])
  })

  test('a holding view also holds items an update brings in', async ({ assert }) => {
    const { api, snap, all, table } = await twoViews()
    all.holdArrivals(true)
    // B (read) is in the all view; an edit brings it into the unread one.
    const unreadView = api.view('unread')
    unreadView.holdArrivals(true)
    table[`get ${BASE}/${B}`] = ok({ item: item(B), counts: counts(3, 3) })
    await api.receive({
      event: 'changed',
      change: { action: 'update', ids: [B] },
      counts: counts(3, 3),
    })
    await tick()
    assert.notInclude(ids(snap(unreadView).items), B)
    assert.deepEqual(ids(snap(unreadView).pending), [B])
    // Listed already: replaced in place, not held.
    assert.include(ids(snap(all).items), B)
  })

  test('markAll from a loaded but empty view falls back to what other lists show', async ({
    assert,
  }) => {
    const { api, table, bindings } = await twoViews({
      [`get ${BASE}?category=security`]: list([]),
    })
    const empty = api.view('security')
    await empty.load({ category: 'security' })
    table[`post ${BASE}/read`] = change('read', [], counts(0, 0, 9))
    bindings.requests.length = 0
    await api.markAllRead({ view: 'security' })
    // The acting view's category goes along (the list on screen).
    assert.deepEqual(bindings.requests[0].data, { before: A, category: 'security' })
  })

  test('markAll from a tab view leaves the counts to the server', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const { api } = inboxWith({
      [`get ${BASE}?tab=x`]: list([item(A, { tabs: ['x'] })], counts(5, 5)),
      [`post ${BASE}/read`]: () => answer.promise,
    })
    api.hydrate(prop({ counts: counts(5, 5) }))
    const x = api.view('x')
    await x.load({ tab: 'x' })
    const reading = api.markAllRead({ view: 'x' })
    // A's own read moves the counts by one; nothing is zeroed.
    assert.deepEqual(api.store.getSnapshot().counts, counts(4, 4))
    answer.resolve(change('read', [A], counts(4, 4, 9)))
    await reading
  })

  test('the last subscriber leaving releases a view, on a microtask', async ({ assert }) => {
    const { api, urls, bindings } = inboxWith({ [`get ${BASE}`]: list([item(A)]) })
    api.hydrate(prop())
    const v = api.view('w')
    let off = v.store.subscribe(() => {})
    await v.load()
    // A synchronous unsubscribe/resubscribe (StrictMode) keeps it.
    off()
    off = v.store.subscribe(() => {})
    await tick()
    assert.strictEqual(api.view('w'), v)
    off()
    // A loaded view with no subscriber stops taking changes right away.
    const receiving = api.receive({
      event: 'changed',
      change: { action: 'read', ids: [A] },
      counts: counts(0, 0),
    })
    assert.isNull(v.store.getSnapshot().items[0].readAt)
    await receiving
    await tick()
    assert.notStrictEqual(api.view('w'), v)
    bindings.requests.length = 0
    api.hydrate(prop({ revision: 'r2' }))
    await api.refresh()
    assert.deepEqual(urls(), [`get ${BASE}/counts`])
  })

  test('releaseView("default") does nothing', async ({ assert }) => {
    const { api } = inboxWith({ [`get ${BASE}`]: list([item(A)]) })
    api.hydrate(prop())
    const v = api.view()
    await v.load()
    api.releaseView('default')
    assert.strictEqual(api.view(), v)
    assert.isTrue(v.store.getSnapshot().loaded)
  })

  test('re-sends with the same or a missing stamp each refetch and announce', async ({
    assert,
  }) => {
    let n = 0
    const { api, all, snap } = await twoViews({
      [`get ${BASE}/${NEW}`]: () =>
        ok({ item: item(NEW, { title: `v${++n}` }), counts: counts(3, 3) }),
    })
    const seen: string[] = []
    api.onArrival((i) => seen.push(i.title))
    await api.receive(arrived(NEW, counts(3, 3, 5)))
    await api.receive(arrived(NEW, counts(3, 3, 5)))
    const bare = { event: 'arrived', id: NEW, counts: { unread: 3, unseen: 3 } } as RealtimeMessage
    await api.receive(bare)
    await tick()
    assert.deepEqual(seen, ['v1', 'v2', 'v3'])
    assert.equal(snap(all).items[0].title, 'v3')
  })

  test('a delete cancels every pending announcement of the id', async ({ assert }) => {
    const answers = [deferred<HttpResponseLike>(), deferred<HttpResponseLike>()]
    let n = 0
    const { api } = await twoViews({ [`get ${BASE}/${NEW}`]: () => answers[n++].promise })
    const seen: string[] = []
    api.onArrival((i) => seen.push(i.id))
    const first = api.receive(arrived(NEW, counts(3, 3, 5)))
    const second = api.receive(arrived(NEW, counts(3, 3, 6)))
    await api.receive({
      event: 'changed',
      change: { action: 'delete', ids: [NEW] },
      counts: counts(2, 2, 7),
    })
    for (const a of answers) a.resolve(ok({ item: item(NEW), counts: counts(3, 3) }))
    await Promise.all([first, second])
    await tick()
    assert.deepEqual(seen, [])
  })

  test('an older update answer landing last does not overwrite a newer one', async ({ assert }) => {
    const answers = [deferred<HttpResponseLike>(), deferred<HttpResponseLike>()]
    let n = 0
    const { api, all, snap } = await twoViews({ [`get ${BASE}/${A}`]: () => answers[n++].promise })
    const update = (at: number): RealtimeMessage => ({
      event: 'changed',
      change: { action: 'update', ids: [A] },
      counts: counts(2, 2, at),
    })
    const first = api.receive(update(5))
    const second = api.receive(update(6))
    answers[1].resolve(ok({ item: item(A, { title: 'new' }), counts: counts(2, 2) }))
    await second
    answers[0].resolve(ok({ item: item(A, { title: 'old' }), counts: counts(2, 2) }))
    await first
    await tick()
    assert.equal(snap(all).items.find((i) => i.id === A)!.title, 'new')
  })

  test('an overflow on a view loaded without a subscriber reloads it in place', async ({
    assert,
  }) => {
    const page = deferred<HttpResponseLike>()
    let first = true
    const { api, table, urls, bindings } = inboxWith({})
    table[`get ${BASE}?filter=unread`] = () => {
      if (first) {
        first = false
        return page.promise
      }
      return list([item(A), item(C)], counts(2, 2))
    }
    api.hydrate(prop())
    const v = api.view('prefetch')
    const loading = v.load({ filter: 'unread' })
    for (let i = 0; i < 25; i++) {
      await api.receive({
        event: 'changed',
        change: { action: 'seen', ids: [C] },
        counts: counts(2, 2),
      })
    }
    bindings.requests.length = 0
    page.resolve(list([item(A)], counts(2, 2)))
    await loading
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}?filter=unread`])
    assert.isTrue(v.store.getSnapshot().loaded)
    assert.deepEqual(ids(v.store.getSnapshot().items), [A, C])
  })
})

test.group('Inbox views | reads and archives during an update fetch', () => {
  /** twoViews with A's item route answering on demand. */
  async function editing() {
    const answer = deferred<HttpResponseLike>()
    const ctx = await twoViews({ [`get ${BASE}/${A}`]: () => answer.promise })
    const update: RealtimeMessage = {
      event: 'changed',
      change: { action: 'update', ids: [A] },
      counts: counts(2, 2, 5),
    }
    const editingNow = ctx.api.receive(update)
    return { ...ctx, answer, editingNow }
  }

  test('an own read during an update fetch keeps both the new content and the read', async ({
    assert,
  }) => {
    const { api, all, unread, snap, table, answer, editingNow } = await editing()
    table[`post ${BASE}/${A}/read`] = change('read', [A], counts(1, 1, 6))
    await api.read(A)
    answer.resolve(ok({ item: item(A, { title: 'new' }), counts: counts(2, 2) }))
    await editingNow
    await tick()
    for (const v of [all, unread]) {
      const row = snap(v).items.find((i) => i.id === A)!
      assert.equal(row.title, 'new')
      assert.isNotNull(row.readAt)
    }
  })

  test('a realtime seen during an update fetch keeps both', async ({ assert }) => {
    const { api, all, snap, answer, editingNow } = await editing()
    await api.receive({
      event: 'changed',
      change: { action: 'seen', ids: [A] },
      counts: counts(2, 1, 6),
    })
    answer.resolve(ok({ item: item(A, { title: 'new' }), counts: counts(2, 2) }))
    await editingNow
    await tick()
    const row = snap(all).items.find((i) => i.id === A)!
    assert.equal(row.title, 'new')
    assert.isNotNull(row.seenAt)
  })

  test('an own archive during an update fetch moves the new content to the archive', async ({
    assert,
  }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, all, unread, snap, table } = await twoViews({
      [`get ${BASE}/${A}`]: () => answer.promise,
    })
    const archived = api.view('archived')
    await archived.load({ filter: 'archived' })
    const editingNow = api.receive({
      event: 'changed',
      change: { action: 'update', ids: [A] },
      counts: counts(2, 2, 5),
    })
    table[`post ${BASE}/${A}/archive`] = change('archive', [A], counts(1, 1, 6))
    await api.archive(A)
    answer.resolve(ok({ item: item(A, { title: 'new' }), counts: counts(2, 2) }))
    await editingNow
    await tick()
    assert.notInclude(ids(snap(all).items), A)
    assert.notInclude(ids(snap(unread).items), A)
    const row = snap(archived).items.find((i) => i.id === A)!
    assert.equal(row.title, 'new')
    assert.isNotNull(row.archivedAt)
  })

  test('mark all from a tab view sends the tab and touches only its items', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, bindings } = inboxWith({
      [`get ${BASE}`]: list([item(A, { tabs: ['x'] }), item(B, { tabs: [] })], counts(5, 5)),
      [`get ${BASE}?tab=x&category=billing`]: list([item(A, { tabs: ['x'] })], counts(5, 5)),
      [`post ${BASE}/read`]: () => answer.promise,
    })
    api.hydrate(prop({ counts: counts(5, 5) }))
    const all = api.view()
    await all.load()
    const x = api.view('x')
    await x.load({ tab: 'x', category: 'billing' })
    bindings.requests.length = 0
    const reading = api.markAllRead({ view: 'x' })
    assert.deepEqual(bindings.requests[0].data, { before: A, category: 'billing', tab: 'x' })
    const rows = all.store.getSnapshot().items
    assert.isNotNull(rows.find((i) => i.id === A)!.readAt)
    assert.isNull(rows.find((i) => i.id === B)!.readAt)
    // Only A's own read moves the counts until the answer.
    assert.deepEqual(api.store.getSnapshot().counts, counts(4, 4))
    answer.resolve(change('read', [A], counts(4, 4, 9)))
    await reading
  })

  test('a holding view holds an item that enters through an action', async ({ assert }) => {
    const { api, unread, snap, table } = await twoViews()
    unread.holdArrivals(true)
    table[`post ${BASE}/${B}/unread`] = change('unread', [B], counts(3, 3, 6))
    await api.unread(B)
    assert.notInclude(ids(snap(unread).items), B)
    assert.deepEqual(ids(snap(unread).pending), [B])
  })

  test('a failed action takes a held entry back out of pending', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, unread, snap, table } = await twoViews()
    unread.holdArrivals(true)
    table[`post ${BASE}/${B}/unread`] = () => answer.promise
    const unreading = api.unread(B)
    await api.receive({
      event: 'changed',
      change: { action: 'seen', ids: [C] },
      counts: counts(5, 5, 7),
    })
    answer.resolve(fail(500))
    await unreading
    assert.deepEqual(snap(unread).pending, [])
  })

  test('the markAll fallback skips held ids of the prop', async ({ assert }) => {
    const { api, bindings, table } = inboxWith({
      [`get ${BASE}`]: list([]),
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(1, 1) }),
    })
    api.hydrate(prop({ latestIds: [NEW, A] }))
    const v = api.view()
    await v.load()
    v.holdArrivals(true)
    await api.receive(arrived(NEW, counts(1, 1, 3)))
    await tick()
    table[`post ${BASE}/read`] = change('read', [], counts(1, 1, 9))
    bindings.requests.length = 0
    await api.markAllRead()
    assert.deepEqual(bindings.requests[0].data, { before: A })
  })

  test('a re-send of an old id re-enters in id order; showPending merges in order', async ({
    assert,
  }) => {
    const { api, all, unread, snap } = await twoViews({
      [`get ${BASE}/${B}`]: ok({ item: item(B), counts: counts(3, 3) }),
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(4, 4) }),
    })
    // B (read) is not in the unread view; re-sent unread, it re-enters at its place.
    await api.receive(arrived(B, counts(3, 3, 5)))
    await tick()
    assert.deepEqual(ids(snap(unread).items), [A, B, C])
    all.holdArrivals(true)
    await api.receive(arrived(NEW, counts(4, 4, 6)))
    await tick()
    all.showPending()
    assert.deepEqual(ids(snap(all).items), [NEW, A, B, C])
  })

  test('subscribing to a released view whose name is free brings it back', async ({ assert }) => {
    const { api } = inboxWith({ [`get ${BASE}`]: list([item(A)]) })
    api.hydrate(prop())
    const v = api.view('p')
    v.store.subscribe(() => {})()
    await tick()
    assert.notStrictEqual(api.view('q'), v)
    // Released, name free: a component holding the old reference re-registers it.
    const off = v.store.subscribe(() => {})
    assert.strictEqual(api.view('p'), v)
    await v.load()
    assert.deepEqual(ids(v.store.getSnapshot().items), [A])
    off()
  })

  test('tracking of fetches does not outlive them', async ({ assert }) => {
    const { api, table } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
    })
    for (let i = 0; i < 5; i++) await api.receive(arrived(NEW, counts(3, 3, 10 + i)))
    table[`get ${BASE}/${A}`] = ok({ item: item(A), counts: counts(3, 3) })
    await api.receive({
      event: 'changed',
      change: { action: 'update', ids: [A] },
      counts: counts(3, 3),
    })
    await tick()
    assert.equal(inboxStats(api).tracked, 0)
  })

  test('a view never subscribed is reloaded in place on a revision and on refresh', async ({
    assert,
  }) => {
    const { api, unread, snap, urls, bindings } = await twoViews()
    api.hydrate(prop({ revision: 'r2', counts: counts(2, 2) }))
    await tick()
    assert.sameMembers(urls(), [`get ${BASE}`, `get ${BASE}?filter=unread`])
    assert.isTrue(snap(unread).loaded)
    bindings.requests.length = 0
    await api.refresh()
    assert.sameMembers(urls(), [`get ${BASE}`, `get ${BASE}?filter=unread`, `get ${BASE}/counts`])
    assert.isTrue(snap(unread).loaded)
  })
})

test.group('Inbox views | failed writes around a fetch in flight', () => {
  const updated = (itemId: string, at = 5): RealtimeMessage => ({
    event: 'changed',
    change: { action: 'update', ids: [itemId] },
    counts: counts(2, 2, at),
  })
  const fresh = (over: Partial<InboxItem> = {}) =>
    ok({ item: item(A, { title: 'new', ...over }), counts: counts(2, 2) })

  /**
   * twoViews plus an archived view, with A's item route answering the first
   * request on demand and the later ones at once, and an update of A received.
   */
  async function editing(later: () => HttpResponseLike = () => fresh()) {
    const answer = deferred<HttpResponseLike>()
    let asked = 0
    const ctx = await twoViews({
      [`get ${BASE}/${A}`]: () => (asked++ === 0 ? answer.promise : later()),
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 8) }),
    })
    const archived = ctx.api.view('archived')
    await archived.load({ filter: 'archived' })
    ctx.bindings.requests.length = 0
    const editingNow = ctx.api.receive(updated(A))
    const row = (v: typeof ctx.all) => ctx.snap(v).items.find((i) => i.id === A)
    const itemRequests = () => ctx.urls().filter((u) => u === `get ${BASE}/${A}`).length
    return { ...ctx, archived, answer, editingNow, row, itemRequests }
  }

  test('a read that fails before the fetch in flight lands is not replayed on it', async ({
    assert,
  }) => {
    const post = deferred<HttpResponseLike>()
    const { api, all, unread, table, answer, editingNow, row, shared } = await editing()
    table[`post ${BASE}/${A}/read`] = () => post.promise
    const reading = api.read(A)
    post.resolve(fail(500))
    await reading
    answer.resolve(fresh())
    await editingNow
    await tick()
    for (const v of [all, unread]) {
      assert.equal(row(v)!.title, 'new')
      assert.isNull(row(v)!.readAt)
    }
    assert.equal(shared().counts.unread, 2)
    assert.equal(inboxStats(api).tracked, 0)
  })

  test('an archive that fails before the fetch in flight lands keeps the row listed', async ({
    assert,
  }) => {
    const post = deferred<HttpResponseLike>()
    const { api, all, unread, archived, table, answer, editingNow, row } = await editing()
    table[`post ${BASE}/${A}/archive`] = () => post.promise
    const archiving = api.archive(A)
    post.resolve(fail(500))
    await archiving
    answer.resolve(fresh())
    await editingNow
    await tick()
    for (const v of [all, unread]) {
      assert.equal(row(v)!.title, 'new')
      assert.isNull(row(v)!.archivedAt)
    }
    assert.isUndefined(row(archived))
  })

  test('a read that fails after the fetch landed keeps the fetched content', async ({ assert }) => {
    const post = deferred<HttpResponseLike>()
    const { api, all, unread, table, answer, editingNow, row, itemRequests } = await editing()
    table[`post ${BASE}/${A}/read`] = () => post.promise
    const reading = api.read(A)
    answer.resolve(fresh())
    await editingNow
    await tick()
    // The fetched copy shows the read the server has not answered yet.
    assert.equal(row(all)!.title, 'new')
    assert.isNotNull(row(all)!.readAt)
    post.resolve(fail(500))
    await reading
    await tick()
    for (const v of [all, unread]) {
      assert.equal(row(v)!.title, 'new')
      assert.isNull(row(v)!.readAt)
    }
    // The server is asked once more: a copy with the failed read was shown.
    assert.equal(itemRequests(), 2)
    assert.equal(inboxStats(api).tracked, 0)
  })

  test('an archive that fails after the fetch landed brings the fetched row back', async ({
    assert,
  }) => {
    const post = deferred<HttpResponseLike>()
    const { api, all, unread, archived, table, answer, editingNow, row } = await editing()
    table[`post ${BASE}/${A}/archive`] = () => post.promise
    const archiving = api.archive(A)
    answer.resolve(fresh())
    await editingNow
    await tick()
    assert.equal(row(archived)!.title, 'new')
    post.resolve(fail(500))
    await archiving
    await tick()
    for (const v of [all, unread]) {
      assert.equal(row(v)!.title, 'new')
      assert.isNull(row(v)!.archivedAt)
    }
    assert.isUndefined(row(archived))
    assert.deepEqual(ids(all.store.getSnapshot().items), [A, B, C])
  })

  test('a failed remove puts the row back, with what a fetch brought meanwhile', async ({
    assert,
  }) => {
    const post = deferred<HttpResponseLike>()
    const { api, all, unread, table, answer, editingNow, row } = await editing()
    table[`post ${BASE}/${A}/delete`] = () => post.promise
    const removing = api.remove(A)
    assert.isUndefined(row(all))
    answer.resolve(fresh())
    await editingNow
    await tick()
    // Still on its way out: the fetched copy does not bring it back.
    assert.isUndefined(row(all))
    post.resolve(fail(500))
    await removing
    await tick()
    for (const v of [all, unread]) assert.equal(row(v)!.title, 'new')
    assert.deepEqual(ids(all.store.getSnapshot().items), [A, B, C])
    assert.equal(inboxStats(api).tracked, 0)
  })

  test('a failed remove alone puts the row back', async ({ assert }) => {
    const { api, all, unread, snap } = await twoViews({ [`post ${BASE}/${A}/delete`]: fail(500) })
    await api.remove(A)
    assert.deepEqual(ids(snap(all).items), [A, B, C])
    assert.deepEqual(ids(snap(unread).items), [A, C])
  })

  test('a completion elsewhere during an arrival fetch still places the item', async ({
    assert,
  }) => {
    const answer = deferred<HttpResponseLike>()
    let asked = 0
    const done = { action: 1, message: null, completedAt: 'x' }
    const { api, all, unread, snap } = await twoViews({
      [`get ${BASE}/${NEW}`]: () =>
        asked++ === 0
          ? answer.promise
          : ok({
              item: item(NEW, { readAt: 'x', seenAt: 'x', result: done }),
              counts: counts(2, 2),
            }),
    })
    const arriving = api.receive(arrived(NEW, counts(3, 3, 5)))
    await api.receive({
      event: 'changed',
      change: { action: 'complete', ids: [NEW] },
      counts: counts(2, 2, 6),
    })
    // The arrival's own answer predates the completion.
    answer.resolve(ok({ item: item(NEW), counts: counts(3, 3) }))
    await arriving
    await tick()
    assert.deepEqual(ids(snap(all).items), [NEW, A, B, C])
    assert.deepEqual(snap(all).items[0].result, done)
    // Completed means read: it never enters the unread list.
    assert.notInclude(ids(snap(unread).items), NEW)
    assert.equal(inboxStats(api).tracked, 0)
  })

  test('an own read still unanswered is kept on a copy fetched after it', async ({ assert }) => {
    const post = deferred<HttpResponseLike>()
    const answer = deferred<HttpResponseLike>()
    const { api, all, unread, snap, table, shared } = await twoViews({
      [`get ${BASE}/${A}`]: () => answer.promise,
    })
    table[`post ${BASE}/${A}/read`] = () => post.promise
    const reading = api.read(A)
    assert.equal(inboxStats(api).tracked, 1)
    const editingNow = api.receive(updated(A))
    // The server read the item before it stored the read.
    answer.resolve(fresh({ readAt: null, seenAt: null }))
    await editingNow
    await tick()
    post.resolve(change('read', [A], counts(1, 1, 6)))
    await reading
    for (const v of [all, unread]) {
      const row = snap(v).items.find((i) => i.id === A)!
      assert.equal(row.title, 'new')
      assert.isNotNull(row.readAt)
    }
    assert.equal(shared().counts.unread, 1)
    assert.equal(inboxStats(api).tracked, 0)
  })

  test('a re-send of an id beyond the loaded pages waits for its page', async ({ assert }) => {
    const { api, urls } = inboxWith({
      [`get ${BASE}`]: list([item(A, { readAt: 'x', seenAt: 'x' })], counts(0, 0), A),
      [`get ${BASE}?cursor=${A}`]: list([item(B), item(C, { title: 'again' })], counts(1, 1)),
      [`get ${BASE}/${C}`]: ok({ item: item(C, { title: 'again' }), counts: counts(1, 1) }),
    })
    api.hydrate(prop({ counts: counts(0, 0) }))
    const v = api.view()
    await v.load()
    await api.receive(arrived(C, counts(1, 1, 5)))
    await tick()
    assert.deepEqual(ids(v.store.getSnapshot().items), [A])
    await v.loadMore()
    assert.deepEqual(ids(v.store.getSnapshot().items), [A, B, C])
    assert.equal(v.store.getSnapshot().items[2].title, 'again')
    assert.include(urls(), `get ${BASE}?cursor=${A}`)
  })

  test('a re-send of a listed id on a paged list is replaced in place', async ({ assert }) => {
    const { api } = inboxWith({
      [`get ${BASE}`]: list([item(A), item(B)], counts(2, 2), B),
      [`get ${BASE}/${B}`]: ok({ item: item(B, { title: 'again' }), counts: counts(2, 2) }),
    })
    api.hydrate(prop({ counts: counts(2, 2) }))
    const v = api.view()
    await v.load()
    await api.receive(arrived(B, counts(2, 2, 5)))
    await tick()
    assert.deepEqual(ids(v.store.getSnapshot().items), [A, B])
    assert.equal(v.store.getSnapshot().items[1].title, 'again')
  })

  test('markAllSeen from a category view leaves the other unseen counted', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const billing = { category: 'billing' }
    const { api, bindings } = inboxWith({
      [`get ${BASE}`]: list([item(A, billing), item(B, { category: 'security' })], counts(5, 5)),
      [`get ${BASE}?category=billing`]: list([item(A, billing)], counts(5, 5)),
      [`post ${BASE}/seen`]: () => answer.promise,
    })
    api.hydrate(prop({ counts: counts(5, 5) }))
    const all = api.view()
    await all.load()
    const cat = api.view('cat')
    await cat.load({ category: 'billing' })
    bindings.requests.length = 0
    const marking = api.markAllSeen({ view: 'cat' })
    assert.deepEqual(bindings.requests[0].data, { before: A, category: 'billing' })
    // Only A's own step moves the count until the server answers.
    assert.deepEqual(api.store.getSnapshot().counts, counts(5, 4))
    const rows = all.store.getSnapshot().items
    assert.isNotNull(rows.find((i) => i.id === A)!.seenAt)
    assert.isNull(rows.find((i) => i.id === B)!.seenAt)
    answer.resolve(change('seen', [A], counts(5, 3, 9)))
    await marking
    assert.deepEqual(api.store.getSnapshot().counts, counts(5, 3, 9))
  })

  test('markAllSeen without a category still zeroes the unseen count', async ({ assert }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, shared, table } = await twoViews()
    api.hydrate(prop({ counts: counts(7, 7, 1) }))
    table[`post ${BASE}/seen`] = () => answer.promise
    const marking = api.markAllSeen()
    assert.equal(shared().counts.unseen, 0)
    answer.resolve(change('seen', [A, C], counts(7, 0, 9)))
    await marking
  })

  test('local steps made during a fetch are replayed in order: the last one wins', async ({
    assert,
  }) => {
    const { api, all, unread, archived, table, answer, editingNow, row } = await editing()
    table[`post ${BASE}/${A}/read`] = change('read', [A], counts(1, 1, 6))
    table[`post ${BASE}/${A}/unread`] = change('unread', [A], counts(2, 2, 7))
    table[`post ${BASE}/${A}/archive`] = change('archive', [A], counts(1, 1, 8))
    table[`post ${BASE}/${A}/unarchive`] = change('unarchive', [A], counts(2, 2, 9))
    await api.read(A)
    await api.unread(A)
    await api.archive(A)
    await api.unarchive(A)
    // The server read the item somewhere in between.
    answer.resolve(fresh({ readAt: 'x', seenAt: 'x', archivedAt: 'x' }))
    await editingNow
    await tick()
    for (const v of [all, unread]) {
      assert.equal(row(v)!.title, 'new')
      assert.isNull(row(v)!.readAt)
      assert.isNull(row(v)!.archivedAt)
    }
    assert.isUndefined(row(archived))
  })

  test('a state change keeps the fetch in flight; a new edit asks again', async ({ assert }) => {
    // The second request is made after the read reached the server.
    const { api, all, answer, editingNow, row, itemRequests } = await editing(() =>
      fresh({ title: 'newer', readAt: 'x', seenAt: 'x' })
    )
    await api.receive({
      event: 'changed',
      change: { action: 'read', ids: [A] },
      counts: counts(1, 1, 6),
    })
    // The read is replayed on the copy on its way: no second request.
    assert.equal(itemRequests(), 1)
    const again = api.receive(updated(A, 7))
    assert.equal(itemRequests(), 2)
    await again
    await tick()
    assert.equal(row(all)!.title, 'newer')
    // The older answer lands last and is not shown.
    answer.resolve(fresh({ title: 'new' }))
    await editingNow
    await tick()
    assert.equal(row(all)!.title, 'newer')
    assert.isNotNull(row(all)!.readAt)
    assert.equal(itemRequests(), 2)
  })

  test('an own read of an item still being fetched reaches the copy that lands', async ({
    assert,
  }) => {
    const answer = deferred<HttpResponseLike>()
    const { api, all, unread, snap, table } = await twoViews({
      [`get ${BASE}/${NEW}`]: () => answer.promise,
    })
    table[`post ${BASE}/${NEW}/read`] = change('read', [NEW], counts(2, 2, 6))
    const arriving = api.receive(arrived(NEW, counts(3, 3, 5)))
    // No list shows it yet (a toast's "mark as read", say).
    await api.read(NEW)
    answer.resolve(ok({ item: item(NEW), counts: counts(3, 3) }))
    await arriving
    await tick()
    assert.isNotNull(snap(all).items.find((i) => i.id === NEW)!.readAt)
    assert.notInclude(ids(snap(unread).items), NEW)
    assert.equal(inboxStats(api).tracked, 0)
  })

  test('two actions on one item: the failed one does not undo the other', async ({ assert }) => {
    const reading = deferred<HttpResponseLike>()
    const archiving = deferred<HttpResponseLike>()
    const { api, all, unread, snap, table } = await twoViews({
      [`get ${BASE}/${A}`]: ok({ item: item(A), counts: counts(2, 2) }),
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 7) }),
    })
    const archived = api.view('archived')
    await archived.load({ filter: 'archived' })
    table[`post ${BASE}/${A}/read`] = () => reading.promise
    table[`post ${BASE}/${A}/archive`] = () => archiving.promise
    const pr = api.read(A)
    const pa = api.archive(A)
    reading.resolve(fail(500))
    await pr
    await tick()
    // The archive still stands (its answer has not come), without the read.
    assert.notInclude(ids(snap(all).items), A)
    assert.notInclude(ids(snap(unread).items), A)
    const row = snap(archived).items.find((i) => i.id === A)!
    assert.isNotNull(row.archivedAt)
    assert.isNull(row.readAt)
    archiving.resolve(change('archive', [A], counts(1, 1, 9)))
    await pa
    assert.notInclude(ids(snap(all).items), A)
    assert.deepEqual(ids(snap(archived).items), [A])
    assert.equal(inboxStats(api).tracked, 0)
  })

  test('a failed action does not undo a change of the same item made elsewhere', async ({
    assert,
  }) => {
    const reading = deferred<HttpResponseLike>()
    const { api, all, snap, table } = await twoViews({
      [`get ${BASE}/${A}`]: ok({ item: item(A, { archivedAt: 'x' }), counts: counts(1, 1) }),
      [`get ${BASE}/counts`]: ok({ counts: counts(1, 1, 7) }),
    })
    table[`post ${BASE}/${A}/read`] = () => reading.promise
    const pr = api.read(A)
    await api.receive({
      event: 'changed',
      change: { action: 'archive', ids: [A] },
      counts: counts(1, 1, 6),
    })
    assert.notInclude(ids(snap(all).items), A)
    reading.resolve(fail(500))
    await pr
    await tick()
    assert.notInclude(ids(snap(all).items), A)
  })

  test('a page that comes during a remove that fails does not lose the item', async ({
    assert,
  }) => {
    const removing = deferred<HttpResponseLike>()
    const { api } = inboxWith({
      [`get ${BASE}`]: list([item(A)], counts(3, 3), A),
      [`get ${BASE}?cursor=${A}`]: list([item(B), item(C)], counts(3, 3)),
      [`get ${BASE}/${B}`]: ok({ item: item(B), counts: counts(3, 3) }),
      [`post ${BASE}/${B}/delete`]: () => removing.promise,
    })
    api.hydrate(prop({ counts: counts(3, 3) }))
    const v = api.view()
    await v.load()
    const pr = api.remove(B)
    await v.loadMore()
    assert.deepEqual(ids(v.store.getSnapshot().items), [A, C])
    removing.resolve(fail(500))
    await pr
    await tick()
    assert.deepEqual(ids(v.store.getSnapshot().items), [A, B, C])
  })
})

/** Errors rethrown on a microtask, caught here so they do not end the run. */
function catchMicrotasks() {
  const real = globalThis.queueMicrotask
  const errors: unknown[] = []
  globalThis.queueMicrotask = (fn) =>
    real(() => {
      try {
        fn()
      } catch (error) {
        errors.push(error)
      }
    })
  return {
    errors,
    restore: () => {
      globalThis.queueMicrotask = real
    },
  }
}

test.group('Inbox views | listeners and records', () => {
  test('an onChange listener that throws does not undo the action nor stop the others', async ({
    assert,
    cleanup,
  }) => {
    const caught = catchMicrotasks()
    cleanup(caught.restore)
    const { api, all, snap, shared } = await twoViews({
      [`post ${BASE}/${A}/read`]: change('read', [A], counts(1, 1, 6)),
    })
    const boom = new Error('listener')
    const seen: RealtimeMessage[] = []
    api.onChange(() => {
      throw boom
    })
    api.onChange((m) => seen.push(m))
    await api.read(A)
    await tick()
    assert.isNotNull(snap(all).items.find((i) => i.id === A)!.readAt)
    assert.isNull(shared().actionError)
    assert.equal(shared().counts.unread, 1)
    assert.lengthOf(seen, 1)
    assert.deepEqual(caught.errors, [boom])
  })

  test('an onArrival listener that throws does not stop the others nor reject receive()', async ({
    assert,
    cleanup,
  }) => {
    const caught = catchMicrotasks()
    cleanup(caught.restore)
    const { api } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
    })
    const boom = new Error('listener')
    const announced: string[] = []
    api.onArrival(() => {
      throw boom
    })
    api.onArrival((i) => announced.push(i.id))
    await api.receive(arrived(NEW, counts(3, 3, 5)))
    await tick()
    assert.deepEqual(announced, [NEW])
    assert.deepEqual(caught.errors, [boom])
  })

  test('onReceive hears every received message once the views took it, isolated', async ({
    assert,
    cleanup,
  }) => {
    const caught = catchMicrotasks()
    cleanup(caught.restore)
    const { api, all, snap } = await twoViews({
      [`get ${BASE}/${NEW}`]: ok({ item: item(NEW), counts: counts(3, 3) }),
    })
    const boom = new Error('listener')
    const heard: Array<[string, boolean]> = []
    api.onReceive(() => {
      throw boom
    })
    const stop = api.onReceive((msg) =>
      heard.push([msg.event, snap(all).items.some((i) => i.id === NEW)])
    )
    await api.receive(arrived(NEW, counts(3, 3, 5)))
    await api.receive({
      event: 'changed',
      change: { action: 'delete', ids: [NEW] },
      counts: counts(2, 2, 6),
    })
    stop()
    await api.receive({
      event: 'changed',
      change: { action: 'read', ids: [A] },
      counts: counts(1, 1, 7),
    })
    await tick()
    // The arrival was listed when the listener ran; the delete had removed it.
    assert.deepEqual(heard, [
      ['arrived', true],
      ['changed', false],
    ])
    assert.deepEqual(caught.errors, [boom, boom, boom])
  })

  test('an own completion replayed on a fetched copy keeps the result the server sent', async ({
    assert,
  }) => {
    const post = deferred<HttpResponseLike>()
    const answer = deferred<HttpResponseLike>()
    const { api, all, snap, table } = await twoViews({
      [`get ${BASE}/${A}`]: () => answer.promise,
    })
    table[`post ${BASE}/${A}/complete`] = () => post.promise
    const server = { action: 0, message: 'Approved by Ana', completedAt: '2026-12-01T10:00:00Z' }
    const completing = api.complete(A, 0)
    const editing = api.receive({
      event: 'changed',
      change: { action: 'update', ids: [A] },
      counts: counts(2, 2, 5),
    })
    answer.resolve(
      ok({
        item: item(A, { title: 'new', readAt: 'x', seenAt: 'x', result: server }),
        counts: counts(1, 1),
      })
    )
    await editing
    await tick()
    const row = snap(all).items.find((i) => i.id === A)!
    assert.equal(row.title, 'new')
    assert.deepEqual(row.result, server)
    post.resolve(change('complete', [A], counts(1, 1, 6)))
    await completing
    assert.deepEqual(snap(all).items.find((i) => i.id === A)!.result, server)
  })

  test('a page that lands during an own completion keeps the result the server sent', async ({
    assert,
  }) => {
    const post = deferred<HttpResponseLike>()
    const server = { action: 0, message: 'Approved by Ana', completedAt: '2026-12-01T10:00:00Z' }
    const { api, all, snap, table } = await twoViews()
    table[`post ${BASE}/${A}/complete`] = () => post.promise
    const completing = api.complete(A, 0)
    table[`get ${BASE}`] = list([item(A, { readAt: 'x', seenAt: 'x', result: server }), item(C)])
    await all.load()
    post.resolve(change('complete', [A], counts(1, 1, 6)))
    await completing
    assert.deepEqual(snap(all).items.find((i) => i.id === A)!.result, server)
  })

  test('a page read before an own action reached the server keeps it, even when its answer came first', async ({
    assert,
  }) => {
    // The browser's order: an Inertia visit answers, the views reload in the
    // background, and the action's own request (a completion after the
    // visit, a read) is sent and answered while that page is in flight; the
    // server read the page before it stored them.
    const page = deferred<HttpResponseLike>()
    const { api, all, snap, table } = await twoViews()
    table[`get ${BASE}`] = () => page.promise
    const reloading = all.reload()
    table[`post ${BASE}/${A}/complete`] = change('complete', [A], counts(1, 1, 6))
    // The completion's replay asks for A again (a 404 there would mean it is gone).
    const done = { action: 0, message: null, completedAt: '2026-12-01T10:00:00Z' }
    table[`get ${BASE}/${A}`] = ok({
      item: item(A, { readAt: 'x', seenAt: 'x', result: done }),
      counts: counts(1, 1, 6),
    })
    await api.complete(A, 0)
    table[`post ${BASE}/${C}/read`] = change('read', [C], counts(0, 0, 7))
    await api.read(C)
    page.resolve(list([item(A), item(B, { readAt: 'x', seenAt: 'x' }), item(C)], counts(2, 2, 5)))
    await reloading
    const rows = snap(all).items
    assert.equal(rows.find((i) => i.id === A)!.result?.action, 0)
    assert.isNotNull(rows.find((i) => i.id === A)!.readAt)
    assert.isNotNull(rows.find((i) => i.id === C)!.readAt)
  })

  test('a next page read before an own action reached the server keeps it too', async ({
    assert,
  }) => {
    const more = deferred<HttpResponseLike>()
    const { api, all, snap, table } = await twoViews({
      [`get ${BASE}`]: list([item(A)], counts(2, 2), A),
    })
    await all.load()
    table[`get ${BASE}?cursor=${A}`] = () => more.promise
    const loading = all.loadMore()
    table[`post ${BASE}/${C}/read`] = change('read', [C], counts(1, 1, 7))
    await api.read(C)
    more.resolve(list([item(C)], counts(2, 2, 5)))
    await loading
    assert.isNotNull(snap(all).items.find((i) => i.id === C)!.readAt)
  })

  test('a full page that lands during an unanswered delete does not show the item', async ({
    assert,
  }) => {
    const removing = deferred<HttpResponseLike>()
    const { api, all, unread, snap, table } = await twoViews()
    table[`post ${BASE}/${A}/delete`] = () => removing.promise
    const pr = api.remove(A)
    await all.load()
    await unread.load()
    assert.deepEqual(ids(snap(all).items), [B, C])
    assert.deepEqual(ids(snap(unread).items), [C])
    removing.resolve(change('delete', [A], counts(1, 1, 6)))
    await pr
    assert.deepEqual(ids(snap(all).items), [B, C])
  })

  test('a full page during a delete that then fails brings the item back', async ({ assert }) => {
    const removing = deferred<HttpResponseLike>()
    const { api, all, snap, table } = await twoViews({
      [`get ${BASE}/${A}`]: ok({ item: item(A), counts: counts(2, 2) }),
      [`get ${BASE}/counts`]: ok({ counts: counts(2, 2, 7) }),
    })
    table[`post ${BASE}/${A}/delete`] = () => removing.promise
    const pr = api.remove(A)
    await all.load()
    assert.deepEqual(ids(snap(all).items), [B, C])
    removing.resolve(fail(500))
    await pr
    await tick()
    assert.deepEqual(ids(snap(all).items), [A, B, C])
  })

  test('a long-lived record drops the steps nothing can replay anymore', async ({ assert }) => {
    const { api, table } = await twoViews()
    const answers: Array<ReturnType<typeof deferred<HttpResponseLike>>> = []
    const later = () => {
      const d = deferred<HttpResponseLike>()
      answers.push(d)
      return d.promise
    }
    table[`post ${BASE}/${A}/read`] = later
    table[`post ${BASE}/${A}/unread`] = later
    // Always one action open on the item, so its record is never dropped.
    let previous = api.read(A)
    for (let i = 0; i < 12; i++) {
      const next = i % 2 === 0 ? api.unread(A) : api.read(A)
      answers[i].resolve(change(i % 2 === 0 ? 'read' : 'unread', [A], counts(2, 2, 10 + i)))
      await previous
      previous = next
    }
    assert.equal(inboxStats(api).tracked, 1)
    assert.isAtMost(inboxStats(api).steps, 2)
    answers[12].resolve(change('unread', [A], counts(2, 2, 30)))
    await previous
    assert.equal(inboxStats(api).tracked, 0)
    assert.equal(inboxStats(api).steps, 0)
  })
})

test.group('Inbox views | server snapshots and prime', () => {
  test('serverSharedState: what hydrate() makes of the prop, ready, without touching a store', ({
    assert,
  }) => {
    const p = prop({
      counts: counts(4, 3, 77),
      tabs: [{ key: 'urgent', label: 'Urgent', unread: 2 }],
    })
    const snapshot = serverSharedState(p)
    const { api } = inboxWith()
    api.hydrate(p)
    const hydrated = api.store.getSnapshot()
    assert.deepEqual(snapshot, hydrated)
    assert.isTrue(snapshot.ready)
    // Without a prop (logged out, or a page that does not share it): the empty state.
    assert.isFalse(serverSharedState(null).ready)
    assert.isFalse(serverSharedState(undefined).ready)
    assert.isTrue(serverSharedState(undefined).inboxAbsent)
    // Signed out (`null`) is told apart from a page that says nothing; both
    // are one frozen object each (a server snapshot must keep its identity).
    assert.isTrue(serverSharedState(null).inboxAbsent)
    assert.isTrue(serverSharedState(null).signedOut)
    assert.isFalse(serverSharedState(undefined).signedOut)
    assert.strictEqual(serverSharedState(null), serverSharedState(null))
    assert.strictEqual(serverSharedState(undefined), serverSharedState(undefined))
  })

  test('serverViewState: the scope, and the first page when given (loaded, no request)', ({
    assert,
  }) => {
    const empty = serverViewState({ filter: 'unread', tab: null, category: 'billing' })
    assert.deepInclude(empty, {
      filter: 'unread',
      tab: null,
      category: 'billing',
      items: [],
      loaded: false,
      loading: false,
    })
    const page = serverViewState({ filter: 'all', items: [item(A)], nextCursor: 'c2' })
    assert.deepInclude(page, { loaded: true, nextCursor: 'c2' })
    assert.deepEqual(ids(page.items), [A])
  })

  test('prime: an unused view starts on the scope (and page) given, without a request', async ({
    assert,
  }) => {
    const { api, urls } = inboxWith({ [`get ${BASE}?cursor=c2`]: list([item(C)]) })
    api.hydrate(prop())
    const view = api.view('page')
    view.prime({ filter: 'unread', tab: null, category: null })
    assert.deepInclude(view.store.getSnapshot(), { filter: 'unread', loaded: false })
    // Primed again with a page: still unused, so it takes it.
    view.prime({ filter: 'all', items: [item(A), item(B)], nextCursor: 'c2' })
    const s = view.store.getSnapshot()
    assert.deepInclude(s, { filter: 'all', loaded: true, nextCursor: 'c2', loading: false })
    assert.deepEqual(ids(s.items), [A, B])
    assert.lengthOf(urls(), 0)
    // The next page follows the primed cursor.
    await view.loadMore()
    assert.deepEqual(ids(view.store.getSnapshot().items), [A, B, C])
  })

  test('prime does nothing to a view that loaded, is loading, or is rendered', async ({
    assert,
  }) => {
    const { api } = inboxWith({ [`get ${BASE}`]: list([item(A)]) })
    api.hydrate(prop())
    const loaded = api.view('one')
    await loaded.load()
    loaded.prime({ filter: 'unread' })
    assert.equal(loaded.store.getSnapshot().filter, 'all')

    const loading = api.view('two')
    const pending = loading.load()
    loading.prime({ filter: 'unread' })
    assert.equal(loading.store.getSnapshot().filter, 'all')
    await pending

    const rendered = api.view('three')
    const off = rendered.store.subscribe(() => {})
    rendered.prime({ filter: 'unread' })
    assert.equal(rendered.store.getSnapshot().filter, 'all')
    off()
  })

  test('reload: a background reload of a loaded view, keeping its rows on screen meanwhile', async ({
    assert,
  }) => {
    const { api, urls } = inboxWith({ [`get ${BASE}`]: list([item(A)]) })
    api.hydrate(prop())
    const view = api.view('page')
    view.prime({ filter: 'all', items: [item(A), item(B)], nextCursor: null })
    const off = view.store.subscribe(() => {})
    const pending = view.reload()
    // The rows stay while it loads.
    assert.deepEqual(ids(view.store.getSnapshot().items), [A, B])
    assert.isFalse(view.store.getSnapshot().loading)
    await pending
    assert.deepEqual(urls(), [`get ${BASE}`])
    assert.deepEqual(ids(view.store.getSnapshot().items), [A])
    off()
  })

  test('inboxAbsent: a page without the prop before any with it; a prop clears it', ({
    assert,
  }) => {
    const { api } = inboxWith()
    assert.isFalse(api.store.getSnapshot().inboxAbsent)
    api.hydrate(undefined)
    assert.isTrue(api.store.getSnapshot().inboxAbsent)
    api.hydrate(prop())
    assert.isFalse(api.store.getSnapshot().inboxAbsent)
    // Once known, a page without the key leaves the store alone.
    api.hydrate(undefined)
    assert.isFalse(api.store.getSnapshot().inboxAbsent)
    // Logged out: no inbox either.
    api.hydrate(null)
    assert.isTrue(api.store.getSnapshot().inboxAbsent)
    assert.isFalse(serverSharedState(prop()).inboxAbsent)
  })

  /**
   * A view primed with a page's rows (read at `r1`) and rendered, as when a
   * page mounts: Inertia's page event comes after. `late()` runs what the
   * store deferred to "no page event came".
   */
  function primedView(
    rows: { revision?: string | null; hydrating?: boolean } = { revision: 'r1' }
  ) {
    const queued: Array<() => void> = []
    const ctx = inboxWith({ [`get ${BASE}`]: list([item(B)]) }, { defer: (fn) => queued.push(fn) })
    const { hydrating, ...page } = rows
    // A hydration render comes before Inertia's first page event: only the
    // provider has fed the store by then.
    ctx.api.hydrate(prop({ revision: 'r1' }), { rendered: hydrating })
    const view = ctx.api.view('page')
    view.prime(
      { filter: 'all', items: [item(A), item(B)], nextCursor: null, ...page },
      { hydrating }
    )
    const off = view.store.subscribe(() => {})
    const gets = () => ctx.urls().filter((u) => u === `get ${BASE}`)
    const shown = () => ids(view.store.getSnapshot().items)
    const late = async () => {
      for (const fn of queued.splice(0)) fn()
      await tick()
    }
    return { ...ctx, view, gets, shown, late, off, pending: () => queued.length }
  }

  test('primed rows are kept only by the server’s page event at their revision', async ({
    assert,
  }) => {
    const kept = primedView()
    kept.api.hydrate(prop({ revision: 'r1' }))
    await kept.late()
    assert.lengthOf(kept.gets(), 0)
    assert.deepEqual(kept.shown(), [A, B])

    const cases: Array<[string, 'server' | 'history' | 'cached' | 'client', string]> = [
      ['a page restored from history', 'history', 'r1'],
      ['a page from the prefetch cache', 'cached', 'r1'],
      ['a client-side visit', 'client', 'r1'],
      ['the server’s event of another page, at another revision', 'server', 'r2'],
    ]
    for (const [name, source, revision] of cases) {
      const v = primedView()
      v.api.hydrate(prop({ revision }), { source })
      // The rows stay on screen until the answer.
      assert.deepEqual(v.shown(), [A, B], name)
      await v.late()
      assert.lengthOf(v.gets(), 1, name)
      assert.deepEqual(v.shown(), [B], name)
    }
  })

  test('primed rows without a revision are not kept by a server page', async ({ assert }) => {
    const v = primedView({})
    v.api.hydrate(prop({ revision: 'r1' }))
    await v.late()
    assert.lengthOf(v.gets(), 1)
    // An empty inbox has the revision `null`, which is one: kept.
    const empty = primedView({ revision: null })
    empty.api.hydrate(prop({ revision: null }))
    await empty.late()
    assert.lengthOf(empty.gets(), 0)
  })

  test('primed rows no page event follows reload once; a late event does not reload again', async ({
    assert,
  }) => {
    const v = primedView()
    assert.lengthOf(v.gets(), 0)
    await v.late()
    assert.lengthOf(v.gets(), 1)
    assert.deepEqual(v.shown(), [B])
    v.api.hydrate(prop({ revision: 'r1' }), { source: 'history' })
    v.api.hydrate(prop({ revision: 'r1' }))
    await v.late()
    assert.lengthOf(v.gets(), 1)
  })

  test('a page event judges primed rows once: the deferred check and later events do nothing', async ({
    assert,
  }) => {
    const v = primedView()
    v.api.hydrate(prop({ revision: 'r1' }), { source: 'history' })
    v.api.hydrate(prop({ revision: 'r1' }), { source: 'cached' })
    await v.late()
    assert.lengthOf(v.gets(), 1)
  })

  test('a load, loadMore or release before the judgement makes the rows the view’s own', async ({
    assert,
  }) => {
    const loaded = primedView()
    await loaded.view.load()
    await loaded.late()
    loaded.api.hydrate(prop({ revision: 'r1' }), { source: 'history' })
    await tick()
    assert.lengthOf(loaded.gets(), 1)

    const released = primedView()
    released.off()
    await released.late()
    assert.lengthOf(released.gets(), 0)
    assert.isFalse(released.view.store.getSnapshot().loaded)
  })

  test('before the store knows the inbox, primed rows wait for the prop’s page event', async ({
    assert,
  }) => {
    const queued: Array<() => void> = []
    const { api, urls } = inboxWith(
      { [`get ${BASE}`]: list([item(B)]) },
      { defer: (fn) => queued.push(fn) }
    )
    const view = api.view('page')
    view.prime({ filter: 'all', items: [item(A)], nextCursor: null, revision: 'r1' })
    const off = view.store.subscribe(() => {})
    for (const fn of queued.splice(0)) fn()
    await tick()
    assert.deepEqual(urls(), [])
    // The page that brings the prop judges them: a restored one reloads.
    api.hydrate(prop({ revision: 'r1' }), { source: 'history' })
    await tick()
    assert.deepEqual(
      urls().filter((u) => u === `get ${BASE}`),
      [`get ${BASE}`]
    )
    off()
  })

  test('rows the hydration rendered: no deadline, kept by the page load’s own event', async ({
    assert,
  }) => {
    // Hand-made rows without a revision are the page load's own too.
    for (const rows of [{ revision: 'r1', hydrating: true }, { hydrating: true }]) {
      const v = primedView(rows)
      assert.equal(v.pending(), 0)
      v.api.hydrate(prop({ revision: 'r1' }))
      await v.late()
      assert.lengthOf(v.gets(), 0)
    }
  })

  test('a late hydration (after Inertia’s first page event) gets the deadline like any mount', async ({
    assert,
  }) => {
    const queued: Array<() => void> = []
    const { api, urls } = inboxWith(
      { [`get ${BASE}`]: list([item(B)]) },
      { defer: (fn) => queued.push(fn) }
    )
    // The provider, then the `initial` page event; a lazy boundary hydrates after.
    api.hydrate(prop({ revision: 'r1' }), { rendered: true })
    api.hydrate(prop({ revision: 'r1' }))
    const view = api.view('page')
    view.prime(
      { filter: 'all', items: [item(A), item(B)], nextCursor: null, revision: 'r1' },
      { hydrating: true }
    )
    const off = view.store.subscribe(() => {})
    assert.lengthOf(queued, 1)
    for (const fn of queued.splice(0)) fn()
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}`])
    assert.deepEqual(ids(view.store.getSnapshot().items), [B])
    off()
  })

  test('another inbox: a rendered list whose first load failed loads again', async ({ assert }) => {
    const { api, urls, table } = inboxWith({ [`get ${BASE}`]: fail() })
    api.hydrate(prop({ revision: 'r1' }))
    const view = api.view('page')
    const off = view.store.subscribe(() => {})
    await view.load()
    assert.isNotNull(view.store.getSnapshot().error)
    table[`get ${BASE}`] = list([item(B)])
    api.hydrate(prop({ channel: 'notifications/users/2', revision: 'u2' }))
    assert.isTrue(view.store.getSnapshot().loading)
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}`, `get ${BASE}`])
    assert.deepInclude(view.store.getSnapshot(), { loaded: true, error: null })
    off()
  })

  test('rows the hydration rendered reload when the page was a restored one or the revision moved', async ({
    assert,
  }) => {
    // A back/forward full load: Inertia reports the page as `history`.
    const restored = primedView({ revision: 'r1', hydrating: true })
    restored.api.hydrate(prop({ revision: 'r1' }), { source: 'history' })
    await restored.late()
    assert.lengthOf(restored.gets(), 1)
    assert.deepEqual(restored.shown(), [B])

    const moved = primedView({ revision: 'r1', hydrating: true })
    moved.api.hydrate(prop({ revision: 'r2' }))
    await moved.late()
    assert.lengthOf(moved.gets(), 1)
  })

  test('a server page that moved the revision keeps the rows it primed and reloads the other lists', async ({
    assert,
  }) => {
    const { api, urls } = inboxWith({
      [`get ${BASE}`]: list([item(B)]),
      [`get ${BASE}?filter=unread`]: list([item(B)]),
    })
    api.hydrate(prop({ revision: 'r1' }))
    const other = api.view('other')
    await other.load({ filter: 'unread' })
    const view = api.view('page')
    view.prime({ filter: 'all', items: [item(A)], nextCursor: null, revision: 'r2' })
    const off = view.store.subscribe(() => {})
    api.hydrate(prop({ revision: 'r2' }))
    await tick()
    assert.deepEqual(urls(), [`get ${BASE}?filter=unread`, `get ${BASE}?filter=unread`])
    assert.deepEqual(ids(view.store.getSnapshot().items), [A])
    off()
  })

  test('another inbox: rows its page primed at its revision stay, without a request', async ({
    assert,
  }) => {
    const v = primedView({ revision: 'u2' })
    v.api.hydrate(prop({ channel: 'notifications/users/2', revision: 'u2' }))
    await v.late()
    assert.lengthOf(v.gets(), 0)
    assert.deepEqual(v.shown(), [A, B])
    assert.isTrue(v.view.store.getSnapshot().loaded)
  })

  test('another inbox: primed rows it does not vouch for, and rendered lists, load again', async ({
    assert,
  }) => {
    // Another revision, none, a page that is not the server's, hydration rows.
    const cases: Array<[Parameters<typeof primedView>[0], 'server' | 'history']> = [
      [{ revision: 'r1' }, 'server'],
      [{}, 'server'],
      [{ revision: 'u2' }, 'history'],
      [{ revision: 'u2', hydrating: true }, 'history'],
      [{ hydrating: true }, 'server'],
    ]
    for (const [rows, source] of cases) {
      const v = primedView(rows)
      v.api.hydrate(prop({ channel: 'notifications/users/2', revision: 'u2' }), { source })
      // Never empty and idle: the previous rows are gone, the load is on.
      assert.deepInclude(v.view.store.getSnapshot(), { items: [], loaded: false, loading: true })
      await v.late()
      assert.lengthOf(v.gets(), 1)
      assert.deepEqual(v.shown(), [B])
    }

    // A list that was on screen all along (loaded, or loading) reloads too…
    const { api, all, unread, snap, urls, table } = await twoViews()
    const page = deferred<HttpResponseLike>()
    table[`get ${BASE}?filter=unread`] = () => page.promise
    const offAll = all.store.subscribe(() => {})
    const offUnread = unread.store.subscribe(() => {})
    const loading = unread.load()
    const idle = api.view('idle')
    const offIdle = idle.store.subscribe(() => {})
    api.hydrate(prop({ channel: 'notifications/users/2', counts: counts(0, 0) }))
    assert.isTrue(snap(all).loading)
    assert.isTrue(snap(unread).loading)
    page.resolve(list([item(C)], counts(0, 0)))
    await loading
    await tick()
    assert.deepEqual(urls(), [
      `get ${BASE}?filter=unread`,
      `get ${BASE}`,
      `get ${BASE}?filter=unread`,
    ])
    assert.deepInclude(snap(all), { loaded: true, loading: false })
    assert.deepEqual(ids(snap(unread).items), [C])
    // …but not one that never loaded (a closed panel), nor one nobody renders.
    assert.deepInclude(snap(idle), { loaded: false, loading: false })
    offAll()
    offUnread()
    offIdle()
  })
})

test.group('Inbox views | a background reload keeps the pages loaded', () => {
  // Nine items in three pages of three; a fourth page exists (`cursor=1`).
  const P1 = [id(9), id(8), id(7)]
  const P2 = [id(6), id(5), id(4)]
  const P3 = [id(3), id(2), id(1)]
  const ALL = [...P1, ...P2, ...P3]
  const TOP = id(12)
  const rows = (list_: string[], over: Partial<InboxItem> = {}) => list_.map((i) => item(i, over))

  /** A view with three pages loaded and a subscriber; `first` answers the next first page. */
  async function deep(
    routes: Parameters<typeof inboxWith>[0] = {},
    over: Parameters<typeof prop>[0] = {}
  ) {
    const ctx = inboxWith({
      [`get ${BASE}`]: list(rows(P1), counts(9, 9), id(7)),
      [`get ${BASE}?cursor=${id(7)}`]: list(rows(P2), counts(9, 9), id(4)),
      [`get ${BASE}?cursor=${id(4)}`]: list(rows(P3), counts(9, 9), id(1)),
      ...routes,
    })
    ctx.api.hydrate(prop({ counts: counts(9, 9), revision: 'r1', ...over }))
    const view = ctx.api.view()
    const off = view.store.subscribe(() => {})
    await view.load()
    await view.loadMore()
    await view.loadMore()
    ctx.bindings.requests.length = 0
    const snap = () => view.store.getSnapshot()
    const shown = () => ids(snap().items)
    const first = (page: InboxItem[], next: string | null = page[page.length - 1].id) => {
      ctx.table[`get ${BASE}`] = list(page, counts(9, 9, 5), next)
    }
    return { ...ctx, view, off, snap, shown, first }
  }

  test('the setup: three pages, nine rows, a cursor for the fourth', async ({ assert }) => {
    const { shown, snap, off } = await deep()
    assert.deepEqual(shown(), ALL)
    assert.equal(snap().nextCursor, id(1))
    off()
  })

  const triggers: Array<[string, (d: Awaited<ReturnType<typeof deep>>) => Promise<unknown>]> = [
    [
      'a server page whose revision moved',
      async (d) => d.api.hydrate(prop({ counts: counts(9, 9, 1), revision: 'r2' })),
    ],
    ['a realtime reconnect (refresh)', (d) => d.api.refresh()],
    ['the restored-page reload (view.reload)', (d) => d.view.reload()],
  ]
  for (const [name, run] of triggers) {
    test(`${name}: the fresh first page is merged, rows 4 to 9 and the cursor stay`, async ({
      assert,
    }) => {
      const d = await deep()
      // 8 was read elsewhere, 9 deleted, a new one came on top.
      d.first([item(TOP), item(id(8), { readAt: 'x', seenAt: 'x' }), item(id(7))], id(7))
      const kept = d.snap().items.filter((i) => i.id < id(7))
      await run(d)
      await tick()
      // One list request, for the first page (no cursor).
      assert.lengthOf(
        d.urls().filter((u) => u === `get ${BASE}`),
        1
      )
      assert.isFalse(d.urls().some((u) => u.includes('cursor=')))
      assert.deepEqual(d.shown(), [TOP, id(8), id(7), ...P2, ...P3])
      assert.equal(d.snap().items[1].readAt, 'x')
      assert.equal(d.snap().nextCursor, id(1))
      assert.deepInclude(d.snap(), { loaded: true, loading: false, error: null })
      // The rows beyond the fresh page are the very objects that were listed.
      assert.lengthOf(kept, 6)
      for (const row of kept) assert.include(d.snap().items, row)
      // Whether the rows below the fresh page are to verify depends on
      // whether messages may have been lost (see the tail tests below):
      // only the revision moved without realtime marks them.
      assert.equal(d.snap().verifyFrom, name.startsWith('a server page') ? id(7) : null)
      // Either way, the next page still follows the tail at once.
      d.table[`get ${BASE}?cursor=${id(1)}`] = list([item(id(0))], counts(9, 9, 6))
      await d.view.loadMore()
      assert.deepEqual(d.shown(), [TOP, id(8), id(7), ...P2, ...P3, id(0)])
      assert.isNull(d.snap().nextCursor)
      d.off()
    })
  }

  /** `deep()` with realtime on: a reconnect after a disconnect is the trigger that marks the tail. */
  async function deepLive() {
    const d = await deep({}, { channel: CHANNEL })
    const adapter = fakeAdapter()
    const offRealtime = connectRealtime(d.api, adapter)
    await tick()
    d.bindings.requests.length = 0
    return { ...d, adapter, offRealtime }
  }

  // Fails if a reconnect (messages may have been lost) leaves the tail unmarked, or a wake,
  // an app's reload() or a poll marks it (each would cost the user extra requests).
  test('only a reconnect after a disconnect marks the tail to verify', async ({ assert }) => {
    const d = await deepLive()
    d.first(rows(P1), id(7))
    await d.view.reload()
    await d.api.refresh()
    await d.api.refresh({ list: false })
    assert.isNull(d.snap().verifyFrom)

    d.adapter.reconnect()
    await tick()
    await tick()
    assert.equal(d.snap().verifyFrom, id(7))
    d.offRealtime()
    d.off()
  })

  // Fails if verifying a tail of several pages takes a request per page, or a row deleted
  // elsewhere while realtime was down stays listed.
  test('one request verifies a three-page tail, and missed changes show', async ({ assert }) => {
    const d = await deep({
      [`get ${BASE}?cursor=${id(4)}`]: list(rows(P3), counts(9, 9), id(1)),
      [`get ${BASE}?cursor=${id(1)}`]: list([item(id(0))], counts(9, 9), null),
    })
    await d.view.loadMore()
    d.bindings.requests.length = 0
    d.first(rows(P1), id(7))
    // While realtime was down: 5 was deleted, 2 archived, 6 read elsewhere.
    const tail = [item(id(6), { readAt: 'r', seenAt: 'r' }), item(id(4)), item(id(3))]
    d.table[`get ${BASE}?cursor=${id(7)}&per_page=7`] = list(
      [...tail, item(id(1)), item(id(0))],
      counts(7, 7, 6),
      null
    )
    await refreshAfterLoss(d.api)
    await tick()
    assert.equal(d.snap().verifyFrom, id(7))

    await d.view.verify()
    assert.deepEqual(d.shown(), [...P1, id(6), id(4), id(3), id(1), id(0)])
    assert.equal(d.snap().items[3].readAt, 'r')
    assert.isNull(d.snap().verifyFrom)
    assert.isNull(d.snap().nextCursor)
    assert.deepEqual(
      d.urls().filter((u) => u.includes('cursor=')),
      [`get ${BASE}?cursor=${id(7)}&per_page=7`]
    )
    // Nothing left to verify: verify() sends nothing.
    await d.view.verify()
    assert.lengthOf(
      d.urls().filter((u) => u.includes('cursor=')),
      1
    )
    d.off()
  })

  // Fails if a failed check clears the mark (the UI would have nothing to retry on), if
  // calls made while one runs send requests of their own, or if a later call does not retry.
  test('a failed tail check keeps the mark; calls join, and a later call retries', async ({
    assert,
  }) => {
    const check = deferred<HttpResponseLike>()
    const d = await deep({ [`get ${BASE}?cursor=${id(7)}&per_page=6`]: () => check.promise })
    d.first(rows(P1), id(7))
    await refreshAfterLoss(d.api)
    await tick()
    const running = [d.view.verify(), d.view.verify(), d.view.verify()]
    check.resolve(fail())
    await Promise.all(running)
    const sent = () => d.urls().filter((u) => u.includes('per_page=')).length
    assert.equal(sent(), 1)
    assert.equal(d.snap().verifyFrom, id(7))
    assert.isNull(d.snap().error)

    d.table[`get ${BASE}?cursor=${id(7)}&per_page=6`] = list(
      [...rows(P2), ...rows(P3)],
      counts(9, 9, 7),
      id(1)
    )
    await d.view.verify()
    assert.equal(sent(), 2)
    assert.isNull(d.snap().verifyFrom)
    d.off()
  })

  // Fails if a server whose `maxPerPage` is below 20, with no page size known (a primed
  // list), stops the tail check for good after its 422 instead of asking in smaller chunks.
  test('a small maxPerPage and no known page size: the check goes on in smaller chunks', async ({
    assert,
  }) => {
    const ctx = inboxWith({
      [`get ${BASE}?cursor=${id(7)}`]: list(rows(P2), counts(9, 9), id(4)),
      [`get ${BASE}?cursor=${id(4)}`]: list(rows(P3), counts(9, 9), id(1)),
      [`get ${BASE}?cursor=${id(7)}&per_page=6`]: fail(422),
      [`get ${BASE}?cursor=${id(7)}&per_page=3`]: list(rows(P2), counts(9, 9, 7), id(4)),
      [`get ${BASE}?cursor=${id(4)}&per_page=3`]: list(rows(P3), counts(9, 9, 7), id(1)),
    })
    ctx.api.hydrate(prop({ counts: counts(9, 9), revision: 'r1' }), { rendered: true })
    const view = ctx.api.view()
    // Primed by the server render: the page size was never observed.
    view.prime({ items: rows(P1), nextCursor: id(7) }, { hydrating: true })
    const off = view.store.subscribe(() => {})
    await view.loadMore()
    await view.loadMore()
    ctx.table[`get ${BASE}`] = list(rows(P1), counts(9, 9, 5), id(7))
    await refreshAfterLoss(ctx.api)
    await tick()
    assert.equal(view.store.getSnapshot().verifyFrom, id(7))

    await view.verify()
    assert.isNull(view.store.getSnapshot().verifyFrom)
    assert.includeMembers(ctx.urls(), [
      `get ${BASE}?cursor=${id(7)}&per_page=3`,
      `get ${BASE}?cursor=${id(4)}&per_page=3`,
    ])
    off()
  })

  // Fails if `loadMore` waits for (or is replaced by) the tail check: the user would wait
  // for pages already on screen before any new row.
  test('loadMore brings the next page without waiting for the tail check', async ({ assert }) => {
    const check = deferred<HttpResponseLike>()
    const d = await deep({
      // The check starts once the next page is in: 7 rows below 7 then.
      [`get ${BASE}?cursor=${id(7)}&per_page=7`]: () => check.promise,
      [`get ${BASE}?cursor=${id(1)}`]: list([item(id(0))], counts(9, 9, 6), null),
    })
    d.first(rows(P1), id(7))
    await refreshAfterLoss(d.api)
    await tick()
    assert.equal(d.snap().verifyFrom, id(7))

    await d.view.loadMore()
    assert.deepEqual(d.shown(), [...ALL, id(0)])
    // The check runs behind it, and lands by the same rules.
    assert.include(d.urls(), `get ${BASE}?cursor=${id(7)}&per_page=7`)
    check.resolve(list([...rows(P2), ...rows(P3), item(id(0))], counts(9, 9, 7), null))
    await tick()
    await tick()
    assert.isNull(d.snap().verifyFrom)
    assert.deepEqual(d.shown(), [...ALL, id(0)])
    d.off()
  })

  // Fails if a tail check ignores a held list: a held arrival must stay behind the pill.
  test('a tail check with arrivals held keeps them behind the pill', async ({ assert }) => {
    const d = await deep({
      [`get ${BASE}?cursor=${id(7)}&per_page=6`]: list(rows(P2), counts(9, 9, 7), null),
      [`get ${BASE}/${TOP}`]: ok({ item: item(TOP), counts: counts(10, 10) }),
    })
    d.first(rows(P1), id(7))
    await refreshAfterLoss(d.api)
    await tick()
    d.view.holdArrivals(true)
    await d.api.receive({ event: 'arrived', id: TOP, counts: counts(10, 10, 9) })
    assert.deepEqual(ids(d.snap().pending), [TOP])

    await d.view.verify()
    // 1 to 3 were deleted elsewhere: the list ends at 4.
    assert.deepEqual(d.shown(), [...P1, ...P2])
    assert.deepEqual(ids(d.snap().pending), [TOP])
    d.off()
  })

  test('a buffer overflow during a next page: the reload it asks for keeps the pages', async ({
    assert,
  }) => {
    const more = deferred<HttpResponseLike>()
    const d = await deep({ [`get ${BASE}?cursor=${id(1)}`]: () => more.promise })
    d.first(rows(P1))
    const paging = d.view.loadMore()
    // More messages than the buffer replays: it gives way to a reload.
    for (let n = 0; n < 25; n++) {
      void d.api.receive({
        event: 'changed',
        change: { action: 'read', ids: [id(9)] },
        counts: counts(8, 8, n + 1),
      })
    }
    more.resolve(list([item(id(0))], counts(8, 8, 30)))
    await paging
    await tick()
    assert.include(d.urls(), `get ${BASE}`)
    assert.deepEqual(d.shown(), [...ALL, id(0)])
    assert.isNull(d.snap().nextCursor)
    d.off()
  })

  test('an id inside the fresh page’s range that the page lacks leaves; the tail is not judged', async ({
    assert,
  }) => {
    const d = await deep()
    // 8 and 7 are gone from the server; 3 too, but page one says nothing of it.
    d.first([item(id(9)), item(id(6)), item(id(5))], id(5))
    await d.view.reload()
    assert.deepEqual(d.shown(), [id(9), id(6), id(5), id(4), ...P3])
    assert.equal(d.snap().nextCursor, id(1))
    d.off()
  })

  test('a fresh page that is the whole list (no next page) replaces: the rest is gone', async ({
    assert,
  }) => {
    const d = await deep()
    d.first([item(id(9)), item(id(2))], null)
    await d.view.reload()
    assert.deepEqual(d.shown(), [id(9), id(2)])
    assert.isNull(d.snap().nextCursor)
    d.off()
  })

  test('a fresh page wholly above what is listed (a gap may hide rows) replaces', async ({
    assert,
  }) => {
    const d = await deep()
    const fresh = [id(30), id(29), id(28)]
    d.first(rows(fresh))
    await d.view.reload()
    assert.deepEqual(d.shown(), fresh)
    assert.equal(d.snap().nextCursor, id(28))
    // One page again: the next reload replaces, as a single page always did.
    d.first(rows([id(31), id(30), id(29)]))
    await d.view.reload()
    assert.deepEqual(d.shown(), [id(31), id(30), id(29)])
    d.off()
  })

  test('a next page that fails keeps every page loaded; the retry appends it', async ({
    assert,
  }) => {
    const d = await deep({ [`get ${BASE}?cursor=${id(1)}`]: fail() })
    await d.view.loadMore()
    assert.deepInclude(d.snap(), { moreFailed: true, loading: false, loaded: true })
    assert.instanceOf(d.snap().error, InboxHttpError)
    assert.deepEqual(d.shown(), ALL)
    assert.equal(d.snap().nextCursor, id(1), 'the cursor of the failed page is still the next one')

    // Failing again changes nothing.
    await d.view.loadMore()
    assert.deepEqual(d.shown(), ALL)
    assert.isTrue(d.snap().moreFailed)

    d.table[`get ${BASE}?cursor=${id(1)}`] = list([item(id(0))], counts(9, 9, 6))
    const retry = d.view.loadMore()
    // While it retries, the message is gone and the rows are still there.
    assert.deepInclude(d.snap(), { moreFailed: false, error: null, loading: true })
    assert.deepEqual(d.shown(), ALL)
    await retry
    assert.deepEqual(d.shown(), [...ALL, id(0)])
    assert.deepInclude(d.snap(), { moreFailed: false, error: null, loading: false })
    assert.isNull(d.snap().nextCursor)
    assert.deepEqual(d.urls(), [
      `get ${BASE}?cursor=${id(1)}`,
      `get ${BASE}?cursor=${id(1)}`,
      `get ${BASE}?cursor=${id(1)}`,
    ])
    d.off()
  })

  test('a background reload while a next page failed keeps the pages (and lets it retry)', async ({
    assert,
  }) => {
    const d = await deep({ [`get ${BASE}?cursor=${id(1)}`]: fail() })
    await d.view.loadMore()
    d.first(rows(P1))
    await d.view.reload()
    assert.deepEqual(d.shown(), ALL)
    assert.equal(d.snap().nextCursor, id(1))
    assert.deepInclude(d.snap(), { moreFailed: false, error: null })
    d.off()
  })

  test('an explicit load() and a change of scope still replace', async ({ assert }) => {
    const d = await deep({
      [`get ${BASE}?filter=unread`]: list(rows([id(9)]), counts(9, 9, 7)),
    })
    d.first(rows(P1))
    await d.view.load()
    assert.deepEqual(d.shown(), P1)
    assert.equal(d.snap().nextCursor, id(7))
    await d.view.loadMore()
    await d.view.load('unread')
    assert.deepEqual(d.shown(), [id(9)])
    d.off()
  })

  test('held arrivals: a merged reload leaves the rows still, the new one behind the pill', async ({
    assert,
  }) => {
    const d = await deep()
    d.view.holdArrivals(true)
    d.first([item(TOP), item(id(9)), item(id(8))], id(8))
    await d.view.reload()
    assert.deepEqual(d.shown(), ALL)
    assert.deepEqual(ids(d.snap().pending), [TOP])
    assert.equal(d.snap().nextCursor, id(1))
    d.view.showPending()
    assert.deepEqual(d.shown(), [TOP, ...ALL])
    d.off()
  })

  // A reload read before the server stored an own action must not undo it:
  // the fresh copies take the unanswered steps, whichever part they land in.
  const reply = (action: string, changed: string[]) => change(action, changed, counts(8, 8, 9))
  const own: Array<{
    name: string
    route: string
    act: (d: Awaited<ReturnType<typeof deep>>) => Promise<unknown>
    answer: HttpResponseLike
    during: (assert: any, d: Awaited<ReturnType<typeof deep>>) => void
  }> = [
    {
      name: 'read',
      route: `post ${BASE}/${id(8)}/read`,
      act: (d) => d.api.read(id(8)),
      answer: reply('read', [id(8)]),
      during: (assert, d) => assert.isNotNull(d.snap().items.find((i) => i.id === id(8))!.readAt),
    },
    {
      name: 'archive',
      route: `post ${BASE}/${id(8)}/archive`,
      act: (d) => d.api.archive(id(8)),
      answer: reply('archive', [id(8)]),
      during: (assert, d) => assert.notInclude(d.shown(), id(8)),
    },
    {
      name: 'delete',
      route: `post ${BASE}/${id(8)}/delete`,
      act: (d) => d.api.remove(id(8)),
      answer: reply('delete', [id(8)]),
      during: (assert, d) => assert.notInclude(d.shown(), id(8)),
    },
    {
      name: 'complete',
      route: `post ${BASE}/${id(8)}/complete`,
      act: (d) => d.api.complete(id(8), 0),
      answer: reply('complete', [id(8)]),
      during: (assert, d) => assert.isNotNull(d.snap().items.find((i) => i.id === id(8))!.result),
    },
    {
      name: 'a bulk read',
      route: `post ${BASE}/read`,
      act: (d) => d.api.markAllRead(),
      answer: reply('read', ALL),
      during: (assert, d) => assert.isTrue(d.snap().items.every((i) => i.readAt !== null)),
    },
    {
      name: 'a batch archive',
      route: `post ${BASE}/batch`,
      act: (d) => d.api.batch('archive', [id(8), id(5)]),
      answer: reply('archive', [id(8), id(5)]),
      during: (assert, d) => {
        assert.notInclude(d.shown(), id(8))
        assert.notInclude(d.shown(), id(5))
      },
    },
  ]
  for (const { name, route, act, answer, during } of own) {
    test(`a merged reload read before an own ${name} reached the server does not undo it`, async ({
      assert,
    }) => {
      const sent = deferred<HttpResponseLike>()
      const d = await deep({ [route]: () => sent.promise })
      // What the server read before the action: every row untouched.
      d.first(rows(P1))
      const acting = act(d)
      await d.view.reload()
      during(assert, d)
      assert.lengthOf(
        d.snap().items.filter((i) => i.id < id(7)),
        name === 'a batch archive' ? 5 : 6,
        'the tail is still loaded'
      )
      assert.equal(d.snap().nextCursor, id(1))
      sent.resolve(answer)
      await acting
      await tick()
      during(assert, d)
      assert.equal(d.snap().nextCursor, id(1))
      assert.equal(inboxStats(d.api).tracked, 0)
      d.off()
    })
  }

  test('a single-page reload read before an own archive does not show the row again either', async ({
    assert,
  }) => {
    const sent = deferred<HttpResponseLike>()
    const { api, all, snap } = await twoViews({ [`post ${BASE}/${A}/archive`]: () => sent.promise })
    const off = all.store.subscribe(() => {})
    const acting = api.archive(A)
    await all.reload()
    assert.notInclude(ids(snap(all).items), A)
    sent.resolve(change('archive', [A], counts(1, 1, 9)))
    await acting
    assert.notInclude(ids(snap(all).items), A)
    off()
  })

  test('an own archive that fails after a merged reload brings the row back', async ({
    assert,
  }) => {
    const sent = deferred<HttpResponseLike>()
    const d = await deep({
      [`post ${BASE}/${id(8)}/archive`]: () => sent.promise,
      [`get ${BASE}/${id(8)}`]: ok({ item: item(id(8)), counts: counts(9, 9, 9) }),
      [`get ${BASE}/counts`]: ok({ counts: counts(9, 9, 9) }),
    })
    d.first(rows(P1))
    const acting = d.api.archive(id(8))
    await d.view.reload()
    assert.notInclude(d.shown(), id(8))
    sent.resolve(fail())
    await acting
    await tick()
    assert.deepEqual(d.shown(), ALL)
    assert.isNotNull(d.api.store.getSnapshot().actionError)
    d.off()
  })

  test('a held item the merged page still has stays behind the pill; one it lacks goes', async ({
    assert,
  }) => {
    const N2 = id(13)
    const d = await deep({
      [`get ${BASE}/${TOP}`]: ok({ item: item(TOP), counts: counts(10, 10, 2) }),
      [`get ${BASE}/${N2}`]: ok({ item: item(N2), counts: counts(11, 11, 3) }),
    })
    d.view.holdArrivals(true)
    await d.api.receive(arrived(TOP, counts(10, 10, 2)))
    await d.api.receive(arrived(N2, counts(11, 11, 3)))
    assert.deepEqual(ids(d.snap().pending), [N2, TOP])
    // TOP was deleted while its message was missed.
    d.first([item(N2), item(id(9)), item(id(8))], id(8))
    await d.view.reload()
    assert.deepEqual(ids(d.snap().pending), [N2])
    assert.deepEqual(d.shown(), ALL)
    d.off()
  })
})
