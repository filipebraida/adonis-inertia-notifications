import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import type { InboxView } from '../../../src/client/core/inbox_store.ts'
import type { InboxScope } from '../../../src/client/ui/inbox_header.ts'
import {
  createListPageController,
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

  test('while mounted it claims failed actions; leaving clears the error', async ({ assert }) => {
    const t = make()
    t.hydrate()
    const stop = t.controller.mount()
    await t.client.inbox.read(ID1)
    assert.isNotNull(t.client.inbox.store.getSnapshot().actionError)
    assert.deepEqual(t.toasts(), [])
    stop()
    assert.isNull(t.client.inbox.store.getSnapshot().actionError)
    await t.client.inbox.read(ID1)
    assert.deepEqual(t.toasts(), ['The notification could not be updated.'])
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
    await t.client.inbox.read(ID1)
    assert.deepEqual(t.toasts(), ['The notification could not be updated.'])
  })
})
