import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import type { InboxView } from '../../../src/client/core/inbox_store.ts'
import type { InboxScope } from '../../../src/client/ui/inbox_header.ts'
import {
  claimListErrors,
  createListPageController,
  listPageStart,
  pageUrl,
  sameStart,
  writtenServed,
  type ListPageController,
} from '../../../src/client/ui/list_page.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, counts, item, ok, prop, tick } from '../inbox_setup.ts'
import { fakeFrames, fakeIntersection, listenerCount } from './dom_fakes.ts'

/** The page's address (happy-dom starts on about:blank, where the history cannot change it). */
function visitUrl(url: string) {
  const happy = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM
  const before = window.location.href
  happy.setURL(`http://localhost${url}`)
  return () => happy.setURL(before)
}

const here = () => `${window.location.pathname}${window.location.search}`
const ALL: InboxScope = { filter: 'all', tab: null, category: null }
const UNREAD: InboxScope = { filter: 'unread', tab: null, category: null }

/** A client with a list page's view; its actions fail, so failures can be told. */
function boot(
  settings: Partial<{
    syncUrl: boolean
    pageName: string
    loadMore: 'scroll' | 'button'
    buffer: number
    scrollRoot: () => HTMLElement | null
  }> = {},
  opts: { setUrl?: boolean } = {}
) {
  const bindings = fakeBindings()
  bindings.respond((req) => {
    if (req.method === 'get' && req.url.startsWith(BASE)) {
      return ok({ items: [item(ID1)], nextCursor: null, counts: counts(1, 1) })
    }
    return { status: 500, headers: {}, data: {} }
  })
  const client = initNotifications(bindings, { crossTab: false })
  const real = client.inbox.view('page')
  const calls: string[] = []
  const view: InboxView = {
    ...real,
    load: (target) => {
      const scope = target as InboxScope
      calls.push(`load:${scope.filter}|${scope.tab ?? ''}|${scope.category ?? ''}`)
      return real.load(target)
    },
    loadMore: () => {
      calls.push('loadMore')
      return Promise.resolve()
    },
    holdArrivals: (hold) => {
      calls.push(`hold:${hold}`)
      real.holdArrivals(hold)
    },
    showPending: () => {
      calls.push('showPending')
      real.showPending()
    },
  }
  const urls: string[] = []
  const pageBindings =
    opts.setUrl === false
      ? { onPage: bindings.onPage }
      : {
          onPage: bindings.onPage,
          setUrl: (url: string, o: { replace?: boolean } = {}) => {
            urls.push(`${o.replace ? 'replace' : 'push'} ${url}`)
            if (o.replace) window.history.replaceState({ page: 'inertia' }, '', url)
            else window.history.pushState({ page: 'inertia' }, '', url)
          },
        }
  const root = document.createElement('div')
  root.tabIndex = -1
  const first = document.createElement('li')
  first.dataset.inboxItem = ''
  first.tabIndex = -1
  root.append(first)
  const sentinel = document.createElement('div')
  root.append(sentinel)
  document.body.append(root)
  const written: Array<{ href: string; from: string } | null> = []
  const current = {
    syncUrl: true,
    pageName: 'cursor',
    loadMore: 'scroll' as 'scroll' | 'button',
    buffer: 250,
    ...settings,
  }
  let sentinelShown: HTMLElement | null = sentinel
  const controller: ListPageController = createListPageController({
    view,
    inbox: client.inbox,
    bindings: pageBindings,
    root: () => root,
    sentinel: () => sentinelShown,
    settings: () => current,
    onWritten: (w) => written.push(w),
  })
  const hydrate = () => bindings.emitPage({ inbox: prop({ counts: counts(1, 1) }) })
  const toasts = () =>
    client.toast.store
      .getSnapshot()
      .toasts.filter((t) => t.state !== 'closing')
      .map((t) => t.title)
  return {
    client,
    view,
    real,
    calls,
    urls,
    root,
    first,
    sentinel,
    written,
    settings: current,
    controller,
    hydrate,
    toasts,
    hideSentinel: () => (sentinelShown = null),
    remove: () => root.remove(),
  }
}

test.group('list page controller', (group) => {
  const cleanups: Array<() => void> = []
  group.each.teardown(() => {
    cleanups.splice(0).forEach((fn) => fn())
    getNotificationsClient()?.destroy()
  })
  const make = (...args: Parameters<typeof boot>) => {
    const t = boot(...args)
    cleanups.push(t.remove)
    return t
  }
  const at = (url: string) => cleanups.push(visitUrl(url))

  test('creating it touches nothing', ({ assert }) => {
    const t = make()
    const spy = listenerCount(window)
    cleanups.push(spy.restore)
    createListPageController({
      view: t.view,
      inbox: t.client.inbox,
      bindings: {},
      root: () => t.root,
      sentinel: () => t.sentinel,
      settings: () => t.settings,
      onWritten: () => {},
    })
    assert.equal(spy.count(), 0)
    assert.deepEqual(t.calls, [])
  })

  test('loadScope loads the wanted scope once the inbox is ready, unless it shows it', async ({
    assert,
  }) => {
    const t = make()
    t.controller.loadScope(UNREAD)
    assert.deepEqual(t.calls, [])
    t.hydrate()
    t.controller.loadScope(UNREAD)
    assert.deepEqual(t.calls, ['load:unread||'])
    // Loading it already: nothing more.
    t.controller.loadScope(UNREAD)
    await tick()
    t.controller.loadScope(UNREAD)
    assert.deepEqual(t.calls, ['load:unread||'])
    // No scope from the url: the view's own, loaded once.
    t.controller.loadScope(null)
    assert.deepEqual(t.calls, ['load:unread||'])
  })

  test('loadScope without a wanted scope loads the view’s own when nothing is loaded', ({
    assert,
  }) => {
    const t = make()
    t.hydrate()
    t.controller.loadScope(null)
    assert.deepEqual(t.calls, ['load:all||'])
  })

  test('writeScope replaces the url of another scope, through setUrl, and reports it', ({
    assert,
  }) => {
    at('/notifications#top')
    const t = make()
    t.controller.writeScope(ALL)
    assert.deepEqual(t.urls, [])
    t.controller.writeScope(UNREAD)
    assert.deepEqual(t.urls, ['replace /notifications?filter=unread#top'])
    assert.deepEqual(t.written, [
      { href: '/notifications?filter=unread#top', from: '/notifications' },
    ])
    // A cursor in the url: the url names the list from its top.
    window.history.replaceState(null, '', '/notifications?filter=unread&cursor=abc')
    t.controller.writeScope(UNREAD)
    assert.equal(t.urls.at(-1), 'replace /notifications?filter=unread')
  })

  test('after a navigation the next write pushes, once', ({ assert }) => {
    at('/notifications')
    const t = make()
    t.controller.navigated()
    t.controller.writeScope(UNREAD)
    t.controller.writeScope(ALL)
    assert.deepEqual(t.urls, ['push /notifications?filter=unread', 'replace /notifications'])
    // An explicit `push` wins, and still uses up the navigation.
    t.controller.navigated()
    t.controller.writeScope(UNREAD, { push: false })
    t.controller.writeScope(ALL)
    assert.deepEqual(t.urls.slice(2), [
      'replace /notifications?filter=unread',
      'replace /notifications',
    ])
  })

  test('without syncUrl nothing is written, and the navigation waits', ({ assert }) => {
    at('/notifications')
    const t = make({ syncUrl: false })
    t.controller.navigated()
    t.controller.writeScope(UNREAD)
    assert.deepEqual(t.urls, [])
    t.settings.syncUrl = true
    t.controller.writeScope(UNREAD)
    assert.deepEqual(t.urls, ['push /notifications?filter=unread'])
  })

  test('bindings without setUrl write the history, keeping its state', ({ assert }) => {
    at('/notifications')
    window.history.replaceState({ page: 'kept' }, '', '/notifications')
    const t = make({}, { setUrl: false })
    t.controller.writeScope(UNREAD)
    assert.equal(here(), '/notifications?filter=unread')
    assert.deepEqual(window.history.state, { page: 'kept' })
    const length = window.history.length
    t.controller.navigated()
    t.controller.writeScope(ALL)
    assert.equal(here(), '/notifications')
    assert.equal(window.history.length, length + 1)
  })

  test('popstate on its own path follows the url; another page’s is left alone', async ({
    assert,
  }) => {
    at('/notifications')
    const t = make()
    t.hydrate()
    const stop = t.controller.mount()
    // Before a render nothing is its own path.
    window.history.replaceState(null, '', '/notifications?filter=unread')
    window.dispatchEvent(new PopStateEvent('popstate'))
    assert.deepEqual(t.calls, [])
    t.controller.afterRender()
    window.dispatchEvent(new PopStateEvent('popstate'))
    assert.deepEqual(t.calls, ['load:unread||'])
    assert.deepEqual(t.written, [null])
    await tick()

    window.history.replaceState(null, '', '/elsewhere?filter=all')
    window.dispatchEvent(new PopStateEvent('popstate'))
    assert.deepEqual(t.calls, ['load:unread||'])

    t.settings.syncUrl = false
    window.history.replaceState(null, '', '/notifications')
    window.dispatchEvent(new PopStateEvent('popstate'))
    assert.deepEqual(t.calls, ['load:unread||'])
    stop()
  })

  test('arrivals wait while the list is scrolled away from its top, checked once a frame', ({
    assert,
  }) => {
    const frames = fakeFrames()
    cleanups.push(frames.restore)
    const t = make()
    t.hydrate()
    let top = 0
    t.root.getBoundingClientRect = () => ({ top }) as DOMRect
    const stop = t.controller.mount()
    assert.deepEqual(t.calls, [])
    top = -40
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('scroll'))
    assert.equal(frames.pending(), 1)
    frames.run()
    assert.deepEqual(t.calls, ['hold:true'])
    // A box that does not hold the list cannot move it.
    const sidebar = document.createElement('div')
    document.body.append(sidebar)
    cleanups.push(() => sidebar.remove())
    top = 0
    sidebar.dispatchEvent(new Event('scroll'))
    assert.equal(frames.pending(), 0)
    window.dispatchEvent(new Event('resize'))
    frames.run()
    assert.deepEqual(t.calls, ['hold:true', 'hold:false'])
    top = -10
    window.dispatchEvent(new Event('scroll'))
    frames.run()
    // Leaving lets the arrivals go.
    stop()
    assert.deepEqual(t.calls, ['hold:true', 'hold:false', 'hold:true', 'hold:false'])
  })

  test('claimListErrors claims failed actions; its release clears the error', async ({
    assert,
  }) => {
    const t = make()
    t.hydrate()
    const release = claimListErrors(t.client.inbox)
    await t.client.inbox.read(ID1)
    assert.isNotNull(t.client.inbox.store.getSnapshot().actionError)
    assert.deepEqual(t.toasts(), [])
    release()
    assert.isNull(t.client.inbox.store.getSnapshot().actionError)
    await t.client.inbox.read(ID1)
    assert.deepEqual(t.toasts(), ['The notification could not be updated.'])
  })

  // Task 1 review m1: the claim lives with the inbox, not with a
  // controller, so a controller replaced (another view) keeps the message.
  test('mount neither claims failed actions nor clears the error when it leaves', async ({
    assert,
  }) => {
    const t = make()
    t.hydrate()
    const release = claimListErrors(t.client.inbox)
    await t.client.inbox.read(ID1)
    t.controller.mount()()
    assert.isNotNull(t.client.inbox.store.getSnapshot().actionError)
    release()
    const stop = t.controller.mount()
    await t.client.inbox.read(ID1)
    // Unclaimed: the failed action's toast tells it.
    assert.deepEqual(t.toasts(), ['The notification could not be updated.'])
    stop()
  })

  // Task 1 review m4: the bindings' `setUrl` is called as a method.
  test('writeScope calls setUrl on its bindings (a class instance works)', ({ assert }) => {
    at('/notifications')
    const t = make()
    class Bindings {
      written: string[] = []
      setUrl(url: string) {
        this.written.push(url)
      }
    }
    const bindings = new Bindings()
    const controller = createListPageController({
      view: t.view,
      inbox: t.client.inbox,
      bindings,
      root: () => t.root,
      sentinel: () => null,
      settings: () => t.settings,
      onWritten: () => {},
    })
    controller.writeScope(UNREAD)
    assert.deepEqual(bindings.written, ['/notifications?filter=unread'])
  })

  // Stage 8 browser evidence D-1: Inertia drops the list's client-side visit
  // when a newer visit (a preserveState visit, `router.reload()`) supersedes
  // it, so the address never leaves `from`. The write is over once
  // `setUrl`'s promise settles: the address is the page's url again.
  test('a write that settles is forgotten, written or dropped; a newer write outlives an older one', async ({
    assert,
  }) => {
    at('/notifications')
    const t = make()
    const pending: Array<() => void> = []
    const controller = createListPageController({
      view: t.view,
      inbox: t.client.inbox,
      bindings: { setUrl: () => new Promise<void>((resolve) => pending.push(resolve)) },
      root: () => t.root,
      sentinel: () => null,
      settings: () => t.settings,
      onWritten: (w) => t.written.push(w),
    })
    // Dropped: the address stays where it was.
    controller.writeScope(UNREAD)
    assert.deepEqual(t.written, [{ href: '/notifications?filter=unread', from: '/notifications' }])
    pending[0]()
    await tick()
    assert.deepEqual(t.written.at(-1), null)
    assert.equal(here(), '/notifications')

    // Two writes in a row: the first one settling leaves the second.
    controller.writeScope(UNREAD)
    controller.writeScope({ filter: 'archived', tab: null, category: null })
    pending[1]()
    await tick()
    assert.deepEqual(t.written.at(-1), {
      href: '/notifications?filter=archived',
      from: '/notifications',
    })
    pending[2]()
    await tick()
    assert.deepEqual(t.written.at(-1), null)
  })

  // Stage 8 re-review Mi1: the component makes a new controller (another
  // view, inbox or bindings) while the old one's write is pending. The old
  // write settling forgets only that write, not the new controller's.
  test('a replaced controller settling its write leaves the new controller’s write', async ({
    assert,
  }) => {
    at('/notifications')
    const t = make()
    const pending: Array<() => void> = []
    // The component's state, as the React and Vue lists keep it.
    let written: { href: string; from: string } | null = null
    const create = () =>
      createListPageController({
        view: t.view,
        inbox: t.client.inbox,
        bindings: { setUrl: () => new Promise<void>((resolve) => pending.push(resolve)) },
        root: () => t.root,
        sentinel: () => null,
        settings: () => t.settings,
        onWritten: (next, forgotten) => {
          if (forgotten === undefined || written === forgotten) written = next
        },
      })
    create().writeScope(UNREAD)
    create().writeScope({ filter: 'archived', tab: null, category: null })
    pending[0]()
    await tick()
    assert.deepEqual(written, { href: '/notifications?filter=archived', from: '/notifications' })
    pending[1]()
    await tick()
    assert.isNull(written)
  })

  test('a setUrl that returns nothing keeps the write until the address moves', async ({
    assert,
  }) => {
    at('/notifications')
    const t = make()
    t.controller.writeScope(UNREAD)
    await tick()
    assert.deepEqual(t.written, [{ href: '/notifications?filter=unread', from: '/notifications' }])
  })

  // Task 1 review m7: branches only the React tests pinned.
  test('navigated() brings a list scrolled past its top back to it, and only then', ({
    assert,
  }) => {
    const t = make()
    let top = 0
    t.root.getBoundingClientRect = () => ({ top }) as DOMRect
    const scrolled: number[] = []
    const scrollBy = window.scrollBy
    window.scrollBy = ((by: ScrollToOptions) => void scrolled.push(by.top!)) as typeof scrollBy
    cleanups.push(() => (window.scrollBy = scrollBy))
    t.controller.navigated()
    assert.deepEqual(scrolled, [])
    top = -300
    t.controller.navigated()
    assert.deepEqual(scrolled, [-300])
  })

  test('popstate on the same scope loads it when nothing is loaded or loading', async ({
    assert,
  }) => {
    at('/notifications')
    const t = make()
    t.hydrate()
    const stop = t.controller.mount()
    t.controller.afterRender()
    // The view shows `all` but has loaded nothing.
    window.dispatchEvent(new PopStateEvent('popstate'))
    assert.deepEqual(t.calls, ['load:all||'])
    await tick()
    // Loaded now: the same scope again is left alone.
    window.dispatchEvent(new PopStateEvent('popstate'))
    assert.deepEqual(t.calls, ['load:all||'])
    stop()
  })

  test('with the app’s scrollRoot, the hold is checked against that box', ({ assert }) => {
    const frames = fakeFrames()
    cleanups.push(frames.restore)
    const box = document.createElement('div')
    let boxTop = 100
    box.getBoundingClientRect = () => ({ top: boxTop }) as DOMRect
    const t = make({ scrollRoot: () => box })
    t.hydrate()
    let top = 120
    t.root.getBoundingClientRect = () => ({ top }) as DOMRect
    const stop = t.controller.mount()
    assert.deepEqual(t.calls, [])
    // Below the window's top, but above the box's: scrolled past.
    top = 60
    window.dispatchEvent(new Event('resize'))
    frames.run()
    assert.deepEqual(t.calls, ['hold:true'])
    boxTop = 0
    window.dispatchEvent(new Event('resize'))
    frames.run()
    assert.deepEqual(t.calls, ['hold:true', 'hold:false'])
    stop()
  })

  test('the sentinel in view loads the next page; watched only with loadMore scroll', ({
    assert,
  }) => {
    const io = fakeIntersection()
    cleanups.push(io.restore)
    const t = make({ buffer: 120 })
    const stop = t.controller.observeSentinel()
    assert.lengthOf(io.instances, 1)
    assert.equal(io.instances[0].options.rootMargin, '0px 0px 120px 0px')
    assert.isUndefined(io.instances[0].options.root)
    io.instances[0].report(t.sentinel, { isIntersecting: false })
    io.instances[0].report(t.sentinel, { isIntersecting: true })
    assert.deepEqual(t.calls, ['loadMore'])
    stop()
    assert.lengthOf(io.live(), 0)

    // Watched again after a change: a new observer, the old one gone.
    const again = t.controller.observeSentinel()
    assert.lengthOf(io.live(), 1)
    again()

    t.settings.loadMore = 'button'
    t.controller.observeSentinel()()
    t.settings.loadMore = 'scroll'
    t.hideSentinel()
    t.controller.observeSentinel()()
    assert.lengthOf(io.instances, 2)
  })

  test('the app’s scrollRoot is the sentinel’s root', ({ assert }) => {
    const io = fakeIntersection()
    cleanups.push(io.restore)
    const box = document.createElement('div')
    const t = make({ scrollRoot: () => box })
    t.controller.observeSentinel()()
    assert.strictEqual(io.instances[0].options.root, box)
  })

  test('showPending shows the held items, back at the top, then focuses the first', ({
    assert,
  }) => {
    const frames = fakeFrames()
    cleanups.push(frames.restore)
    const t = make()
    t.controller.showPending()
    assert.deepEqual(t.calls, ['showPending'])
    assert.notStrictEqual(document.activeElement, t.first)
    frames.run()
    assert.strictEqual(document.activeElement, t.first)
    t.first.remove()
    t.controller.focusFirst()
    assert.strictEqual(document.activeElement, t.root)
  })

  test('mount, dispose, mount again leaves no listener, frame or claim behind', async ({
    assert,
  }) => {
    const frames = fakeFrames()
    cleanups.push(frames.restore)
    const t = make()
    t.hydrate()
    const spy = listenerCount(window)
    cleanups.push(spy.restore)
    t.controller.mount()()
    const stop = t.controller.mount()
    assert.equal(spy.count('popstate'), 1)
    assert.equal(spy.count('scroll'), 1)
    assert.equal(spy.count('resize'), 1)
    window.dispatchEvent(new Event('scroll'))
    assert.equal(frames.pending(), 1)
    stop()
    assert.equal(spy.count(), 0)
    assert.equal(frames.pending(), 0)
    // The same for the claim, which lives apart from `mount`.
    claimListErrors(t.client.inbox)()
    await t.client.inbox.read(ID1)
    assert.deepEqual(t.toasts(), ['The notification could not be updated.'])
  })
})

// ---- where the list page starts ----------------------------------------------

/** The shared state of an inbox that has an `urgent` tab, archiving and snoozing off. */
const SHARED = {
  ready: true,
  tabs: [{ key: 'urgent', label: 'Urgent', unread: 0 }],
  allowedActions: ['read', 'unread', 'archive', 'unarchive'],
  categories: [{ key: 'billing', label: 'Billing', unread: 0 }],
}

const given = (over: Record<string, unknown> = {}) => ({
  filter: 'unread' as const,
  tab: null,
  category: null,
  notifications: { data: [item(ID1)] },
  nextCursor: 'c2',
  ...over,
})

test.group('list page start', () => {
  test('pageUrl: the provider’s url until hydrated, then the address bar', ({ assert }) => {
    assert.equal(pageUrl(undefined, '/n?filter=unread', null), '/n?filter=unread')
    assert.isUndefined(pageUrl(undefined, undefined, null))
    assert.equal(pageUrl('/n', '/n?filter=unread', null), '/n')
  })

  test('pageUrl: the url this list wrote counts until the address bar moves from where it was', ({
    assert,
  }) => {
    const written = { href: '/n?filter=unread', from: '/n' }
    assert.equal(pageUrl('/n', undefined, written), '/n?filter=unread')
    assert.equal(pageUrl('/n?filter=archived', undefined, written), '/n?filter=archived')
    // Not before hydration: the server's url stands.
    assert.equal(pageUrl(undefined, '/n?tab=urgent', written), '/n?tab=urgent')
    assert.isFalse(writtenServed(written, '/n'))
    assert.isFalse(writtenServed(written, undefined))
    assert.isFalse(writtenServed(null, '/n?filter=archived'))
    assert.isTrue(writtenServed(written, '/n?filter=archived'))
  })

  test('the url’s scope is wanted, as the header falls back; without syncUrl or a url, none', ({
    assert,
  }) => {
    const start = (url: string | undefined, syncUrl = true) =>
      listPageStart({ given: null, url, syncUrl, pageName: 'cursor', shared: SHARED })
    assert.deepEqual(start('/n?tab=urgent&category=billing').wanted, {
      filter: 'all',
      tab: 'urgent',
      category: 'billing',
    })
    // A stale tab falls back to All (the header's `listScope`).
    assert.deepEqual(start('/n?tab=gone&category=billing').wanted, {
      filter: 'all',
      tab: null,
      category: 'billing',
    })
    // Snoozing off: the Snoozed link is the inbox.
    assert.deepEqual(start('/n?filter=snoozed').wanted, {
      filter: 'all',
      tab: null,
      category: null,
    })
    assert.isNull(start('/n?filter=unread', false).wanted)
    assert.isNull(start(undefined).wanted)
    assert.isUndefined(start(undefined).initial)
    assert.deepEqual(start('/n?filter=unread').initial, {
      filter: 'unread',
      tab: null,
      category: null,
    })
  })

  test('the server’s first page of the url’s scope is taken, with its cursor and marks', ({
    assert,
  }) => {
    const rows = [item(ID1)]
    const start = listPageStart({
      given: given({ notifications: { data: rows }, revision: 'r1', latest: 'L', visible: 3 }),
      url: '/n?filter=unread',
      syncUrl: true,
      pageName: 'cursor',
      shared: SHARED,
    })
    assert.deepEqual(start.initial, {
      filter: 'unread',
      tab: null,
      category: null,
      items: rows,
      nextCursor: 'c2',
      revision: 'r1',
      latest: 'L',
      visible: 3,
    })
    assert.strictEqual(start.initial!.items, rows)
    // The items as an array; no cursor, revision or marks: null cursor, no marks.
    const bare = listPageStart({
      given: given({ notifications: rows, nextCursor: undefined }),
      url: '/n?filter=unread',
      syncUrl: true,
      pageName: 'cursor',
      shared: SHARED,
    }).initial!
    assert.strictEqual(bare.items, rows)
    assert.isNull(bare.nextCursor)
    assert.isTrue('revision' in bare)
    assert.isUndefined(bare.revision)
    assert.isFalse('latest' in bare)
    assert.isFalse('visible' in bare)
  })

  test('a first page of another scope, or reached through its cursor, is not taken', ({
    assert,
  }) => {
    const other = listPageStart({
      given: given({ filter: 'all' }),
      url: '/n?filter=unread',
      syncUrl: true,
      pageName: 'cursor',
      shared: SHARED,
    })
    assert.deepEqual(other.initial, { filter: 'unread', tab: null, category: null })
    const middle = listPageStart({
      given: given(),
      url: '/n?filter=unread&page=abc',
      syncUrl: true,
      pageName: 'page',
      shared: SHARED,
    })
    assert.deepEqual(middle.initial, { filter: 'unread', tab: null, category: null })
    // Another parameter than the page's cursor is no cursor.
    assert.isDefined(
      listPageStart({
        given: given(),
        url: '/n?filter=unread&cursor=abc',
        syncUrl: true,
        pageName: 'page',
        shared: SHARED,
      }).initial!.items
    )
  })

  test('without syncUrl the given page is taken whatever the url says', ({ assert }) => {
    const start = listPageStart({
      given: given({ filter: 'archived' }),
      url: '/n?filter=unread&cursor=abc',
      syncUrl: false,
      pageName: 'cursor',
      shared: SHARED,
    })
    assert.isNull(start.wanted)
    assert.equal(start.initial!.filter, 'archived')
    assert.lengthOf(start.initial!.items!, 1)
  })

  test('sameStart: the scope and the marks by value, the rows by identity', ({ assert }) => {
    const rows = [item(ID1)]
    const make = (over: Record<string, unknown> = {}, url = '/n?filter=unread') =>
      listPageStart({
        given: given({ notifications: { data: rows }, ...over }),
        url,
        syncUrl: true,
        pageName: 'cursor',
        shared: SHARED,
      })
    // An inline `initial` object, rendered again: the same start.
    assert.isTrue(sameStart(make(), make()))
    assert.isFalse(sameStart(make(), make({ notifications: { data: [item(ID1)] } })))
    assert.isFalse(sameStart(make(), make({ nextCursor: 'c3' })))
    assert.isFalse(sameStart(make({ revision: null }), make({ revision: undefined })))
    assert.isFalse(sameStart(make(), make({}, '/n?filter=archived')))
    // Not taken, the rows do not matter.
    const away = (data: unknown[]) => make({ notifications: { data } }, '/n?filter=archived')
    assert.isTrue(sameStart(away([item(ID1)]), away([item(ID1)])))
  })
})
