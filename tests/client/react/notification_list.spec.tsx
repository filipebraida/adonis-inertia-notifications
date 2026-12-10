// Adapted from inertiaui/notifications (react/src/NotificationList.tsx behaviour, js/hydration.test.ts, docs/notification-center/notifications-page.md), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { StrictMode, createRef, type ReactNode } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import {
  NotificationCenter,
  NotificationList,
  NotificationsProvider,
  type NotificationListProps,
} from '../../../src/client/react/index.ts'
import type { InboxCounts, InboxItem, InboxSharedProp } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, type FakeBindings, type RecordedRequest, initAll } from '../helpers.ts'
import { BASE, ID1, ID2, item, ok, prop, tick } from '../inbox_setup.ts'

const CHANNEL = 'notifications/users/1'
const ID0 = '0192f1c0-7a3b-7c1e-9d4f-000000000009'
const ALLOWED = ['read', 'unread', 'archive', 'unarchive', 'delete']

/** Noon, Dec 2 2026 (UTC): "today" for the day headings. */
const NOON = Date.parse('2026-12-02T12:00:00.000Z')

const row = (id: string, over: Partial<InboxItem> = {}) =>
  item(id, { group: null, toast: null, createdAt: '2026-12-02T11:00:00.000Z', ...over })

const countsOf = (unread: number, unseen = unread, at = 1): InboxCounts => ({
  unread,
  unseen,
  at,
})

// ---- happy-dom stand-ins ------------------------------------------------------

/** An IntersectionObserver whose entries the test sends by hand (happy-dom has none). */
class FakeObserver {
  static instances: FakeObserver[] = []
  observed = new Set<Element>()
  constructor(
    public callback: (entries: Partial<IntersectionObserverEntry>[]) => void,
    public options: IntersectionObserverInit = {}
  ) {
    FakeObserver.instances.push(this)
  }
  observe(el: Element) {
    this.observed.add(el)
  }
  unobserve(el: Element) {
    this.observed.delete(el)
  }
  disconnect() {
    this.observed.clear()
  }
  takeRecords() {
    return []
  }
  show(el: Element) {
    this.callback([
      {
        target: el,
        isIntersecting: true,
        intersectionRatio: 1,
        rootBounds: null,
        intersectionRect: { height: 0 } as DOMRectReadOnly,
      },
    ])
  }
}

function stubObserver() {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'IntersectionObserver')
  FakeObserver.instances = []
  Object.defineProperty(globalThis, 'IntersectionObserver', {
    value: FakeObserver,
    configurable: true,
    writable: true,
  })
  return () => {
    if (original) Object.defineProperty(globalThis, 'IntersectionObserver', original)
    else Reflect.deleteProperty(globalThis, 'IntersectionObserver')
  }
}

/** Makes an element a real scroll box for the list: happy-dom lays nothing out. */
function scrollable(el: HTMLElement, scrollHeight: number, clientHeight: number) {
  Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true })
  Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true })
}

/** Resolves after the next animation frame, once its callbacks ran. */
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/** The page's address (happy-dom starts on about:blank, where the history cannot change it). */
function visitUrl(url: string) {
  const happy = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM
  const before = window.location.href
  happy.setURL(`http://localhost${url}`)
  return () => happy.setURL(before)
}

const here = () => `${window.location.pathname}${window.location.search}`

/** A fixed `Date.now()`, which the minute clock reads when a list subscribes. */
function freezeNow(time: number) {
  const original = Date.now
  Date.now = () => time
  return () => {
    Date.now = original
  }
}

/** Runs `fn` as if on a server: no `window` and no `document` globals. */
function withoutWindow<T>(fn: () => T): T {
  const names = ['window', 'document'] as const
  const descriptors = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name)!)
  for (const name of names) Reflect.deleteProperty(globalThis, name)
  try {
    return fn()
  } finally {
    names.forEach((name, index) => Object.defineProperty(globalThis, name, descriptors[index]))
  }
}

// ---- the inbox --------------------------------------------------------------

type ListAnswer = { items: InboxItem[]; nextCursor: string | null } | 'fail'

const SHARED: Partial<InboxSharedProp> = {
  allowedActions: ALLOWED,
  tabs: [{ key: 'urgent', label: 'Urgent', unread: 1 }],
  categories: [
    { key: 'billing', label: 'Billing', unread: 1 },
    { key: 'security', label: 'Security', unread: 0 },
  ],
  categoryFilter: true,
}

async function boot({
  shared = {},
  pages = [
    { items: [row(ID1), row(ID2, { readAt: '2026-12-01T10:01:00.000Z' })], nextCursor: null },
  ],
  items = {},
  setUrl = true,
  hydrate = true,
  failPosts = false,
}: {
  shared?: Partial<InboxSharedProp>
  pages?: ListAnswer[]
  items?: Record<string, InboxItem>
  /** Give the bindings Inertia's client-side visit (it writes the history like Inertia). */
  setUrl?: boolean
  /** Feed the page's shared prop to the store now. */
  hydrate?: boolean
  /** Every action answers 500. */
  failPosts?: boolean
} = {}) {
  const bindings: FakeBindings = fakeBindings()
  const urlCalls: Array<[string, boolean]> = []
  if (setUrl) {
    bindings.setUrl = (url, opts = {}) => {
      urlCalls.push([url, opts.replace === true])
      if (opts.replace) window.history.replaceState({ page: 'inertia' }, '', url)
      else window.history.pushState({ page: 'inertia' }, '', url)
    }
  }
  const c = shared.counts ?? countsOf(5)
  const queue = [...pages]
  bindings.respond(async (req: RecordedRequest) => {
    const path = req.url.split('?')[0]
    if (req.method === 'get' && path === BASE) {
      const answer = queue.length > 1 ? queue.shift()! : queue[0]
      if (answer === 'fail') return { status: 500, headers: {}, data: {} }
      return ok({ ...answer, counts: c })
    }
    if (req.method === 'get' && items[path.slice(BASE.length + 1)]) {
      return ok({ item: items[path.slice(BASE.length + 1)] })
    }
    if (req.method === 'post' && failPosts) {
      return { status: 500, headers: {}, data: {} }
    }
    if (req.method === 'post') {
      const action = path.split('/').at(-1)
      const ids = (req.data?.ids as string[] | undefined) ?? [path.split('/').at(-2)!]
      return ok({ change: { action: req.data?.action ?? action, ids }, counts: c })
    }
    return { status: 404, headers: {}, data: {} }
  })
  const adapter = fakeAdapter()
  const client = initAll(bindings, { realtime: adapter, crossTab: false })
  const inboxProp = prop({ counts: c, channel: CHANNEL, ...SHARED, ...shared })
  const emit = () => act(async () => bindings.emitPage({ inbox: inboxProp }))
  if (hydrate) await emit()
  const gets = () =>
    bindings.requests
      .filter((r) => r.method === 'get' && r.url.split('?')[0] === BASE)
      .map((r) => r.url.slice(BASE.length))
  const posts = () => bindings.requests.filter((r) => r.method === 'post').map((r) => r.url)
  return { bindings, adapter, client, gets, posts, urlCalls, inboxProp, emit }
}

function mount(
  props: NotificationListProps = {},
  wrap: (node: ReactNode) => ReactNode = (node) => node
) {
  const view = render(wrap(<NotificationList {...props} />))
  const page = () => view.container.querySelector<HTMLElement>('[data-inbox-page]')!
  const items = () => [...page().querySelectorAll<HTMLElement>('[data-inbox-item]')]
  const titles = () =>
    [...page().querySelectorAll<HTMLElement>('[data-inbox-title]')].map((t) => t.textContent)
  const itemEl = (id: string) =>
    page().querySelector<HTMLElement>(`[data-inbox-item][data-inbox-id="${id}"]`)!
  const tab = (key: string) => page().querySelector<HTMLAnchorElement>(`[data-inbox-tab="${key}"]`)!
  const chip = (key: string) =>
    page().querySelector<HTMLAnchorElement>(`[data-inbox-category="${key}"]`)!
  const current = () =>
    [...page().querySelectorAll('[aria-current="page"]')].map(
      (el) =>
        el.getAttribute('data-inbox-tab') ?? `category:${el.getAttribute('data-inbox-category')}`
    )
  return { view, page, items, titles, itemEl, tab, chip, current }
}

const settle = () =>
  act(async () => {
    await tick()
    await tick()
  })

const key = (target: HTMLElement, k: string) =>
  act(async () => {
    fireEvent.keyDown(target, { key: k })
  })

const view = (name = 'page') => getNotificationsClient()!.inbox!.view(name).store.getSnapshot()

test.group('NotificationList', (group) => {
  let restore: Array<() => void> = []
  group.each.setup(() => {
    restore = [stubObserver(), visitUrl('/notifications')]
  })
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
    restore.reverse().forEach((fn) => fn())
  })

  test('puts the app’s class, attributes, handlers and ref on the page', async ({ assert }) => {
    await boot()
    const ref = createRef<HTMLDivElement>()
    const keys: string[] = []
    const m = mount()
    await settle()
    m.view.rerender(
      <NotificationList
        className="mt-2"
        data-test="x"
        id="inbox"
        tabIndex={2}
        onKeyDown={(event) => keys.push(event.key)}
        ref={ref}
      />
    )
    const page = m.page()
    assert.strictEqual(ref.current, page)
    assert.equal(page.id, 'inbox')
    assert.equal(page.dataset.test, 'x')
    assert.isTrue(page.classList.contains('mt-2'))
    assert.equal(page.tabIndex, -1)
    m.itemEl(ID1).focus()
    await key(m.itemEl(ID1), 'j')
    assert.deepEqual(keys, ['j'])
    assert.strictEqual(document.activeElement, m.itemEl(ID2))
  })

  test('a direct link loads its tab: ?filter=unread is the current tab', async ({ assert }) => {
    restore.push(visitUrl('/notifications?filter=unread'))
    const { gets, urlCalls } = await boot()
    const m = mount()
    await settle()
    assert.deepEqual(gets(), ['?filter=unread'])
    assert.deepEqual(m.current(), ['unread', 'category:'])
    assert.lengthOf(m.items(), 2)
    // Reading the url writes nothing back.
    assert.deepEqual(urlCalls, [])
  })

  test('tab and category from the url; the links keep the other parameters, without the cursor', async ({
    assert,
  }) => {
    restore.push(visitUrl('/notifications?tab=urgent&category=billing&team=7&cursor=abc'))
    const { gets } = await boot()
    const m = mount()
    await settle()
    assert.deepEqual(gets(), ['?tab=urgent&category=billing'])
    assert.deepEqual(m.current(), ['urgent', 'category:billing'])
    assert.equal(
      m.tab('unread').getAttribute('href'),
      '/notifications?team=7&filter=unread&category=billing'
    )
    assert.equal(m.tab('all').getAttribute('href'), '/notifications?team=7&category=billing')
    assert.equal(m.chip('').getAttribute('href'), '/notifications?team=7&tab=urgent')
  })

  test('a tab click switches in place and adds a history entry, without a request for the page', async ({
    assert,
  }) => {
    restore.push(visitUrl('/notifications?team=7'))
    const { gets, urlCalls, bindings } = await boot()
    const m = mount()
    await settle()
    await act(async () => fireEvent.click(m.tab('unread')))
    await settle()
    assert.deepEqual(gets(), ['', '?filter=unread'])
    assert.deepEqual(urlCalls, [['/notifications?team=7&filter=unread', false]])
    assert.equal(here(), '/notifications?team=7&filter=unread')
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(m.current(), ['unread', 'category:'])
    // The links now start from the new address.
    assert.equal(
      m.chip('billing').getAttribute('href'),
      '/notifications?team=7&filter=unread&category=billing'
    )

    // A chip, the same way.
    await act(async () => fireEvent.click(m.chip('billing')))
    await settle()
    assert.deepEqual(urlCalls.at(-1), [
      '/notifications?team=7&filter=unread&category=billing',
      false,
    ])

    // A modified click is the browser's: no switch, no url change.
    await act(async () => fireEvent.click(m.tab('all'), { ctrlKey: true }))
    await settle()
    assert.lengthOf(urlCalls, 2)
    assert.equal(view().filter, 'unread')
  })

  test('back and forward: the list follows the url', async ({ assert }) => {
    const { gets, urlCalls } = await boot()
    const m = mount()
    await settle()
    await act(async () => fireEvent.click(m.tab('unread')))
    await settle()
    // The browser goes back: the address changes, then popstate fires.
    window.history.replaceState({ page: 'inertia' }, '', '/notifications')
    await act(async () => window.dispatchEvent(new PopStateEvent('popstate')))
    await settle()
    assert.deepEqual(gets(), ['', '?filter=unread', ''])
    assert.deepEqual(m.current(), ['all', 'category:'])
    // Going back writes nothing.
    assert.lengthOf(urlCalls, 1)
  })

  test('a stale link loads every item once, and the url is replaced with the shown scope', async ({
    assert,
  }) => {
    restore.push(visitUrl('/notifications?tab=gone&category=billing&team=7'))
    const { gets, urlCalls } = await boot()
    const m = mount()
    await settle()
    assert.deepEqual(gets(), ['?category=billing'])
    assert.deepEqual(urlCalls, [['/notifications?team=7&category=billing', true]])
    assert.deepEqual(m.current(), ['all', 'category:billing'])
  })

  test('a stale link before the shared prop arrives: one request, for the fallback scope', async ({
    assert,
  }) => {
    restore.push(visitUrl('/notifications?tab=gone'))
    const { gets, emit } = await boot({ hydrate: false })
    mount()
    await settle()
    assert.deepEqual(gets(), [])
    await emit()
    await settle()
    assert.deepEqual(gets(), [''])
    assert.isNull(view().error)
  })

  // Fails if the page does not take ?filter=snoozed (the Snoozed tab current, its list).
  test('a direct link to the Snoozed tab loads it', async ({ assert }) => {
    restore.push(visitUrl('/notifications?filter=snoozed'))
    const { gets } = await boot({
      shared: { allowedActions: [...ALLOWED, 'snooze', 'unsnooze'] },
      pages: [
        {
          items: [row(ID1, { snoozedUntil: '2030-01-01T09:00:00.000Z' })],
          nextCursor: null,
        },
      ],
    })
    const m = mount()
    await settle()
    assert.deepEqual(gets(), ['?filter=snoozed'])
    assert.deepEqual(m.current(), ['snoozed', 'category:'])
    assert.include(m.itemEl(ID1).textContent, 'Snoozed until')
    // No bulk actions in the Snoozed tab: they would change the inbox's rows.
    assert.isNull(m.page().querySelector('[data-inbox-read-all]'))
  })

  // Fails if a Snoozed link with snoozing off keeps a list the server answers with the
  // inbox, or leaves the url saying snoozed.
  test('a Snoozed link with snoozing off: the inbox, and the url follows', async ({ assert }) => {
    restore.push(visitUrl('/notifications?filter=snoozed&team=7'))
    const { gets, urlCalls } = await boot()
    const m = mount()
    await settle()
    assert.deepEqual(gets(), [''])
    assert.deepEqual(urlCalls, [['/notifications?team=7', true]])
    assert.deepEqual(m.current(), ['all', 'category:'])
    assert.isNull(m.page().querySelector('[data-inbox-tab="snoozed"]'))
  })

  // Fails if the page's minute clock keeps running while the tab is hidden, or does not
  // read the time again when it shows.
  test('the minute clock runs while the page is visible and catches up when it shows', async ({
    assert,
  }) => {
    let time = NOON
    const original = Date.now
    Date.now = () => time
    const state = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState')
    let hidden = false
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible'),
    })
    restore.push(() => {
      Date.now = original
      Reflect.deleteProperty(document, 'visibilityState')
      if (state) Object.defineProperty(Document.prototype, 'visibilityState', state)
    })
    await boot()
    const m = mount({ locale: 'en-US' })
    await settle()
    const time0 = () => m.itemEl(ID1).querySelector('time')!.textContent
    assert.equal(time0(), '1 hour ago')
    await act(async () => {
      hidden = true
      document.dispatchEvent(new Event('visibilitychange'))
    })
    time = NOON + 2 * 3_600_000
    await act(async () => {
      hidden = false
      document.dispatchEvent(new Event('visibilitychange'))
    })
    assert.equal(time0(), '3 hours ago')
  })

  test('syncUrl={false}: the url is left alone and its query ignored', async ({ assert }) => {
    restore.push(visitUrl('/notifications?filter=unread'))
    const { gets, urlCalls } = await boot()
    const m = mount({ syncUrl: false })
    await settle()
    assert.deepEqual(gets(), [''])
    await act(async () => fireEvent.click(m.tab('archived')))
    await settle()
    assert.deepEqual(gets(), ['', '?filter=archived'])
    assert.deepEqual(urlCalls, [])
    assert.equal(here(), '/notifications?filter=unread')
  })

  test('bindings without setUrl: the history entry keeps Inertia’s state', async ({ assert }) => {
    const { gets } = await boot({ setUrl: false })
    window.history.replaceState({ page: { component: 'Notifications' } }, '', '/notifications')
    const m = mount()
    await settle()
    await act(async () => fireEvent.click(m.tab('unread')))
    await settle()
    assert.deepEqual(gets(), ['', '?filter=unread'])
    assert.equal(here(), '/notifications?filter=unread')
    assert.deepEqual(window.history.state, { page: { component: 'Notifications' } })
  })

  test('day headings: Today, Yesterday and the date, each naming its list; J/K cross them', async ({
    assert,
  }) => {
    restore.push(freezeNow(NOON))
    await boot({
      pages: [
        {
          items: [
            row(ID0, { createdAt: '2026-12-02T09:00:00.000Z', title: 'A' }),
            row(ID1, { createdAt: '2026-12-01T09:00:00.000Z', title: 'B' }),
            row(ID2, { createdAt: '2026-11-20T09:00:00.000Z', title: 'C' }),
          ],
          nextCursor: null,
        },
      ],
    })
    const m = mount({ timeZone: 'UTC', locale: 'en-US' })
    await settle()
    const headings = [...m.page().querySelectorAll('h2')]
    assert.deepEqual(
      headings.map((h) => h.textContent),
      ['Today', 'Yesterday', 'Friday, November 20']
    )
    const lists = [...m.page().querySelectorAll('ul[data-inbox-list]')]
    assert.lengthOf(lists, 3)
    lists.forEach((list, index) => {
      assert.equal(list.getAttribute('aria-labelledby'), headings[index].id)
      assert.equal(list.getAttribute('role'), 'list')
    })
    m.itemEl(ID0).focus()
    await key(m.itemEl(ID0), 'j')
    assert.strictEqual(document.activeElement, m.itemEl(ID1))
    await key(m.itemEl(ID1), 'j')
    assert.strictEqual(document.activeElement, m.itemEl(ID2))
    await key(m.itemEl(ID2), 'k')
    assert.strictEqual(document.activeElement, m.itemEl(ID1))

    // In another time zone, the days move.
    m.view.rerender(<NotificationList timeZone="Pacific/Kiritimati" locale="en-US" />)
    assert.notDeepEqual(
      [...m.page().querySelectorAll('h2')].map((h) => h.textContent),
      ['Today', 'Yesterday', 'Friday, November 20']
    )
    // Off: one list, no headings.
    m.view.rerender(<NotificationList groupByDay={false} />)
    assert.lengthOf(m.page().querySelectorAll('h2'), 0)
    assert.lengthOf(m.page().querySelectorAll('ul[data-inbox-list]'), 1)
  })

  test('"Load more" button: the next page; a failure keeps the rows, and retry loads it', async ({
    assert,
  }) => {
    const { gets } = await boot({
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        'fail',
        { items: [row(ID2)], nextCursor: null },
      ],
    })
    const m = mount({ loadMore: 'button' })
    await settle()
    assert.isNull(m.page().querySelector('[data-inbox-sentinel]'))
    const button = m.page().querySelector<HTMLElement>('[data-inbox-load-more]')!
    assert.equal(button.textContent, 'Load more')
    await act(async () => fireEvent.click(button))
    await settle()
    assert.deepEqual(gets(), ['', '?cursor=c2'])
    assert.lengthOf(m.items(), 1)
    const failed = m.page().querySelector<HTMLElement>('[data-inbox-more-failed]')!
    assert.isNotNull(failed)
    assert.equal(
      failed.querySelector('[role="alert"]')!.textContent,
      'The notifications could not be loaded.'
    )
    assert.isNull(m.page().querySelector('[data-inbox-load-more]'))
    await act(async () => fireEvent.click(failed.querySelector('[data-inbox-retry]')!))
    await settle()
    assert.deepEqual(gets(), ['', '?cursor=c2', '?cursor=c2'])
    assert.lengthOf(m.items(), 2)
    assert.isNull(m.page().querySelector('[data-inbox-more-failed]'))
    assert.isNull(m.page().querySelector('[data-inbox-load-more]'))
  })

  test('infinite scroll: the sentinel in the window (with the buffer) loads the next page', async ({
    assert,
  }) => {
    const { gets } = await boot({
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        { items: [row(ID2)], nextCursor: null },
      ],
    })
    const m = mount({ buffer: 400 })
    await settle()
    const sentinel = m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    assert.equal(sentinel.getAttribute('aria-hidden'), 'true')
    const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel))
    assert.lengthOf(watching, 1)
    // The window is the root.
    assert.isUndefined(watching[0].options.root)
    assert.equal(watching[0].options.rootMargin, '0px 0px 400px 0px')
    await act(async () => watching[0].show(sentinel))
    await settle()
    assert.deepEqual(gets(), ['', '?cursor=c2'])
    assert.lengthOf(m.items(), 2)
    assert.isNull(m.page().querySelector('[data-inbox-sentinel]'))
  })

  test('batch selection on the page: a sticky bar, data-inbox-selecting, focus back to the list', async ({
    assert,
  }) => {
    const { posts } = await boot()
    const m = mount()
    await settle()
    await act(async () => fireEvent.click(m.itemEl(ID2).querySelector('[data-inbox-select]')!))
    const bar = m.page().querySelector<HTMLElement>('[data-inbox-selection]')!
    assert.isNotNull(bar)
    assert.include(bar.parentElement!.className, 'sticky bottom-[var(--inbox-sticky-bottom,0px)]')
    assert.isTrue(m.page().querySelector('[data-inbox-list]')!.hasAttribute('data-inbox-selecting'))
    // X toggles from the keyboard too.
    m.itemEl(ID1).focus()
    await key(m.itemEl(ID1), 'x')
    assert.include(bar.textContent!, '2 selected')
    await act(async () => fireEvent.click(bar.querySelector('[data-inbox-batch="archive"]')!))
    await settle()
    assert.deepEqual(posts(), [`${BASE}/batch`])
    assert.isNull(m.page().querySelector('[data-inbox-selection]'))
    assert.isTrue(m.page().contains(document.activeElement))
  })

  test('arrivals while scrolled down wait behind "N new", which shows them, scrolls up and focuses', async ({
    assert,
  }) => {
    const { adapter } = await boot({ items: { [ID0]: row(ID0, { title: 'Fresh' }) } })
    const m = mount()
    await settle()
    let top = -300
    m.page().getBoundingClientRect = () => ({ top }) as DOMRect
    const scrolls: number[] = []
    const original = window.scrollBy
    window.scrollBy = ((opts: ScrollToOptions) => {
      scrolls.push(opts.top!)
      top = 0
    }) as typeof window.scrollBy
    restore.push(() => (window.scrollBy = original))
    await act(async () => fireEvent.scroll(window))
    assert.isTrue(view().holding)

    await act(async () =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    assert.notInclude(m.titles(), 'Fresh')
    const pill = m.page().querySelector<HTMLElement>('[data-inbox-show-new]')!
    assert.equal(pill.textContent, '1 new')

    await act(async () => fireEvent.click(pill))
    await act(
      async () => await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    )
    assert.equal(m.titles()[0], 'Fresh')
    assert.deepEqual(scrolls, [-300])
    assert.strictEqual(document.activeElement, m.itemEl(ID0))

    // Back at the top: arrivals show at once.
    await act(async () => fireEvent.scroll(window))
    assert.isFalse(view().holding)
  })

  test('a failed action shows its message until dismissed, and leaving the page clears it', async ({
    assert,
  }) => {
    const { client } = await boot({ failPosts: true })
    const m = mount()
    await settle()
    const banner = () => m.page().querySelector<HTMLElement>('[data-inbox-action-error]')
    m.itemEl(ID1).focus()
    await key(m.itemEl(ID1), 'u')
    await settle()
    assert.equal(banner()!.getAttribute('role'), 'alert')
    await act(async () => fireEvent.click(banner()!.querySelector('button')!))
    assert.isNull(banner())
    await key(m.itemEl(ID1), 'u')
    await settle()
    assert.isNotNull(banner())
    // The page's banner is the feedback: no toast doubles it.
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 0)
    m.view.unmount()
    assert.isNull(client.inbox.store.getSnapshot().actionError)
    // Gone with the page: the next failure has no list to show it, so a toast does.
    await act(async () => client.inbox.read(ID1))
    assert.deepEqual(
      client.toast.store.getSnapshot().toasts.map((t) => [t.type, t.title]),
      [['error', 'The notification could not be updated.']]
    )
  })

  test('a failure a toast already told is not repeated by the page that mounts after it', async ({
    assert,
  }) => {
    const { client } = await boot({ failPosts: true })
    await act(async () => client.inbox.read(ID1))
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 1)
    const m = mount()
    await settle()
    assert.isNull(m.page().querySelector('[data-inbox-action-error]'))
    // A new failure, with the page on screen, is the banner's.
    m.itemEl(ID1).focus()
    await key(m.itemEl(ID1), 'u')
    await settle()
    assert.isNotNull(m.page().querySelector('[data-inbox-action-error]'))
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 1)
  })

  // Fails if an item from an older server (no `actors`, `actorCount`, `total`,
  // `muted`, `snoozedUntil`) reaches the rows as it is: rendering it threw, and took every
  // row down (a history entry from before a deploy, a mixed-version deploy).
  test('rows from an older server render, primed or fetched', async ({ assert }) => {
    const stage2 = (id: string, title: string) => {
      const old: Partial<InboxItem> = row(id, { title })
      for (const field of ['actors', 'actorCount', 'total', 'muted', 'snoozedUntil'] as const) {
        delete old[field]
      }
      return old as InboxItem
    }
    await boot({ pages: [{ items: [stage2(ID1, 'Fetched')], nextCursor: null }] })
    const m = mount({
      initial: {
        filter: 'all',
        tab: null,
        category: null,
        notifications: { data: [stage2(ID1, 'One'), stage2(ID2, 'Two')] },
        nextCursor: null,
      },
    })
    assert.deepEqual(m.titles(), ['One', 'Two'])
    await settle()
    await settle()
    assert.deepEqual(m.titles(), ['Fetched'])
  })

  test('Escape does nothing special on the page', async ({ assert }) => {
    await boot()
    const m = mount()
    await settle()
    m.itemEl(ID1).focus()
    let prevented = false
    const target = m.itemEl(ID1)
    await act(async () => {
      prevented = !fireEvent.keyDown(target, { key: 'Escape' })
    })
    assert.isFalse(prevented)
    assert.strictEqual(document.activeElement, target)
  })

  test('the page does not hold arrival toasts (as the reference)', async ({ assert }) => {
    const { adapter, client } = await boot({
      items: { [ID0]: row(ID0, { title: 'Fresh', toast: 'success' }) },
    })
    mount()
    await settle()
    await act(async () =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    assert.deepEqual(
      client.toast.store.getSnapshot().toasts.map((t) => t.id),
      [ID0]
    )
  })

  /**
   * Inertia's order: the page renders first (the list mounts and primes the
   * rows it was given), and only then, in the same task, fires the page
   * event (`navigate`, `success` or `clientVisit`) that tells where the page
   * came from. `source: null` is a mount no page event follows. Either way
   * the macrotask after the mount has run on return (`settle`).
   */
  async function arrive(
    ctx: Awaited<ReturnType<typeof boot>>,
    source: 'server' | 'history' | 'cached' | 'client' | null,
    initial: NonNullable<NotificationListProps['initial']>,
    props: Partial<InboxSharedProp> = {},
    wrap: (node: ReactNode) => ReactNode = (node) => node
  ) {
    const m = mount({ initial }, wrap)
    if (source !== null) {
      await act(async () =>
        ctx.bindings.emitPage({ inbox: { ...ctx.inboxProp, ...props } }, source)
      )
    }
    await settle()
    return m
  }

  /** Another page's event (the list is not there): the store only hears its source. */
  const elsewhere = (
    ctx: Awaited<ReturnType<typeof boot>>,
    source: 'server' | 'history' | 'cached' | 'client',
    inbox: InboxSharedProp = { ...ctx.inboxProp }
  ) =>
    act(async () => {
      ctx.bindings.emitPage({ inbox }, source)
      await tick()
    })

  /** The page's props; `revision: false` leaves the revision out (hand-made rows). */
  const pageRows = (revision: string | null | false = 'r1', titles = ['One', 'Two']) => ({
    filter: 'all' as const,
    tab: null,
    category: null,
    notifications: { data: [row(ID1, { title: titles[0] }), row(ID2, { title: titles[1] })] },
    nextCursor: null,
    ...(revision === false ? {} : { revision }),
  })

  const strict = (node: ReactNode) => <StrictMode>{node}</StrictMode>

  test('(b) a visit the server answers: its rows at the page’s revision, no request, whatever came before', async ({
    assert,
  }) => {
    const ctx = await boot({ shared: { revision: 'r1' } })
    for (const before of ['server', 'history', 'cached', 'client'] as const) {
      // /dashboard, reached some way or other.
      await elsewhere(ctx, before)
      const at = ctx.gets().length
      const m = await arrive(ctx, 'server', pageRows())
      assert.lengthOf(ctx.gets(), at, before)
      assert.deepEqual(m.titles(), ['One', 'Two'])
      m.view.unmount()
      await settle()
    }
    // The inbox moved while away: the page's rows are the server's latest.
    await act(async () => {
      await ctx.client.inbox.read(ID1)
    })
    const at = ctx.gets().length
    await arrive(ctx, 'server', pageRows('r2'), { revision: 'r2' })
    assert.lengthOf(ctx.gets(), at)
  })

  test('(c) archived from the bell while away, then Back: one reload, the item gone', async ({
    assert,
  }) => {
    const ctx = await boot({
      shared: { revision: 'r1' },
      pages: [{ items: [row(ID2, { title: 'Two' })], nextCursor: null }],
    })
    let m = await arrive(ctx, 'server', pageRows())
    m.view.unmount()
    await settle()
    await elsewhere(ctx, 'server')
    await act(async () => {
      await ctx.client.inbox.archive(ID1)
    })
    // Back: the list renders with the history's rows, then `navigate` (history).
    m = mount({ initial: pageRows() })
    assert.deepEqual(m.titles(), ['One', 'Two'])
    await act(async () => ctx.bindings.emitPage({ inbox: { ...ctx.inboxProp } }, 'history'))
    await settle()
    assert.deepEqual(ctx.gets(), [''])
    assert.deepEqual(m.titles(), ['Two'])
  })

  test('(d) Back with nothing changed: still exactly one reload', async ({ assert }) => {
    const ctx = await boot({ shared: { revision: 'r1' } })
    let m = await arrive(ctx, 'server', pageRows())
    m.view.unmount()
    await settle()
    m = await arrive(ctx, 'history', pageRows())
    assert.deepEqual(ctx.gets(), [''])
    await settle()
    assert.deepEqual(ctx.gets(), [''])
  })

  test('(e) a page from the prefetch cache: one reload', async ({ assert }) => {
    // With `replace` or without, the bindings report it as `cached` (inertia.spec).
    const ctx = await boot({ shared: { revision: 'r1' } })
    await arrive(ctx, 'cached', pageRows())
    assert.deepEqual(ctx.gets(), [''])
  })

  test('a client-side visit that renders the list (router.push): one reload, even at the same revision', async ({
    assert,
  }) => {
    const ctx = await boot({ shared: { revision: 'r1' } })
    let m = await arrive(ctx, 'client', pageRows())
    assert.deepEqual(ctx.gets(), [''])
    m.view.unmount()
    await settle()
    // Inertia announces a push as a plain visit, with the prop object it
    // reuses from memory: the client drops it, so no page event vouches.
    const inMemory = { ...ctx.inboxProp }
    await elsewhere(ctx, 'server', inMemory)
    m = mount({ initial: pageRows() })
    await act(async () => ctx.bindings.emitPage({ inbox: inMemory }, 'server'))
    await settle()
    assert.deepEqual(ctx.gets(), ['', ''])
  })

  test('(f) the list’s own tab change (router.push): only the scope’s load', async ({ assert }) => {
    const ctx = await boot({ shared: { revision: 'r1' } })
    const m = mount({ initial: pageRows() })
    const inbox = { ...ctx.inboxProp }
    await act(async () => ctx.bindings.emitPage({ inbox }, 'server'))
    await settle()
    await act(async () => fireEvent.click(m.tab('unread')))
    // Inertia's client-side visit announces the same page (the same props
    // in memory), as a plain visit.
    await act(async () => ctx.bindings.emitPage({ inbox }, 'server'))
    await settle()
    assert.deepEqual(ctx.gets(), ['?filter=unread'])
  })

  test('(g) back and forward between two tabs while mounted: the scope loads only', async ({
    assert,
  }) => {
    const ctx = await boot({ shared: { revision: 'r1' } })
    const m = await arrive(ctx, 'server', pageRows())
    await act(async () => fireEvent.click(m.tab('unread')))
    await settle()
    window.history.replaceState({ page: 'inertia' }, '', '/notifications')
    await act(async () => window.dispatchEvent(new PopStateEvent('popstate')))
    await act(async () => ctx.bindings.emitPage({ inbox: { ...ctx.inboxProp } }, 'history'))
    await settle()
    assert.deepEqual(ctx.gets(), ['?filter=unread', ''])
  })

  test('(h) a server event at another revision does not vouch for the rows: one reload', async ({
    assert,
  }) => {
    const ctx = await boot({ shared: { revision: 'r1' } })
    // Another page's event (or the inbox moved between the page's two reads).
    await arrive(ctx, 'server', pageRows('r1'), { revision: 'r2' })
    assert.deepEqual(ctx.gets(), [''])
  })

  test('(i) no page event at all (a list mounted later on its page): one reload, and a late event adds none', async ({
    assert,
  }) => {
    const ctx = await boot({
      shared: { revision: 'r1' },
      pages: [{ items: [row(ID2, { title: 'Two' })], nextCursor: null }],
    })
    const m = mount({ initial: pageRows() })
    // Shown at once, no request in the task of the mount.
    assert.deepEqual(m.titles(), ['One', 'Two'])
    assert.deepEqual(ctx.gets(), [])
    await settle()
    assert.deepEqual(ctx.gets(), [''])
    assert.deepEqual(m.titles(), ['Two'])
    await elsewhere(ctx, 'history')
    await elsewhere(ctx, 'server')
    await settle()
    assert.deepEqual(ctx.gets(), [''])
  })

  test('(j) StrictMode: exactly one reload, with a page event or without', async ({ assert }) => {
    const ctx = await boot({ shared: { revision: 'r1' } })
    let m = await arrive(ctx, 'history', pageRows(), {}, strict)
    await settle()
    assert.deepEqual(ctx.gets(), [''])
    m.view.unmount()
    await settle()
    m = await arrive(ctx, null, pageRows(), {}, strict)
    await settle()
    assert.deepEqual(ctx.gets(), ['', ''])
    m.view.unmount()
    await settle()
    // And none for the server's own page.
    await arrive(ctx, 'server', pageRows(), {}, strict)
    assert.deepEqual(ctx.gets(), ['', ''])
  })

  test('(k) another user signs in and lands on the list: their rows, no request', async ({
    assert,
  }) => {
    const ctx = await boot({ shared: { revision: 'r1' } })
    // The first user's list was loaded on some earlier page.
    let m = await arrive(ctx, 'server', pageRows())
    m.view.unmount()
    await settle()
    // The page swap, the mount with the new user's rows, then the event.
    m = await arrive(ctx, 'server', pageRows('u2', ['Theirs', 'Also theirs']), {
      channel: 'notifications/users/2',
      revision: 'u2',
    })
    assert.deepEqual(ctx.gets(), [])
    assert.deepEqual(m.titles(), ['Theirs', 'Also theirs'])
  })

  test('(k) another user’s page that does not vouch for its rows, or a list kept mounted: one load, never empty and idle', async ({
    assert,
  }) => {
    const ctx = await boot({
      shared: { revision: 'r1' },
      pages: [{ items: [row(ID2, { title: 'Fresh' })], nextCursor: null }],
    })
    const m = mount({ initial: pageRows(false) })
    // Every state the list goes through: empty only while a load is on.
    const idleAndEmpty: unknown[] = []
    const store = ctx.client.inbox.view('page').store
    const off = store.subscribe(() => {
      const s = store.getSnapshot()
      if (s.items.length === 0 && !s.loading) idleAndEmpty.push(s)
    })
    await act(async () =>
      ctx.bindings.emitPage({
        inbox: { ...ctx.inboxProp, channel: 'notifications/users/2', revision: 'u2' },
      })
    )
    assert.deepEqual(ctx.gets(), [''])
    await settle()
    assert.deepEqual(ctx.gets(), [''])
    assert.deepEqual(m.titles(), ['Fresh'])

    // The list stays mounted (a persistent layout) while a third user signs in.
    await act(async () =>
      ctx.bindings.emitPage({
        inbox: { ...ctx.inboxProp, channel: 'notifications/users/3', revision: 'u3' },
      })
    )
    await settle()
    assert.deepEqual(ctx.gets(), ['', ''])
    assert.deepEqual(m.titles(), ['Fresh'])
    assert.deepEqual(idleAndEmpty, [])
    off()
  })

  test('(l) rows without a revision, outside the first page load: one reload', async ({
    assert,
  }) => {
    const ctx = await boot({ shared: { revision: 'r1' } })
    await arrive(ctx, 'server', pageRows(false))
    assert.deepEqual(ctx.gets(), [''])
  })

  test('a url with the cursor: the given rows are not the top, and the cursor leaves the url', async ({
    assert,
  }) => {
    restore.push(visitUrl('/notifications?filter=unread&cursor=abc#top'))
    const { gets, urlCalls } = await boot()
    const initial = {
      filter: 'unread' as const,
      tab: null,
      category: null,
      notifications: [row(ID0, { title: 'Middle page' })],
      nextCursor: 'c9',
      revision: null,
    }
    const m = mount({ initial })
    await settle()
    assert.notInclude(m.titles(), 'Middle page')
    assert.deepEqual(gets(), ['?filter=unread'])
    // Replaced without the cursor, the hash kept.
    assert.deepEqual(urlCalls, [['/notifications?filter=unread#top', true]])
  })

  test('the hash stays when a tab changes the url', async ({ assert }) => {
    restore.push(visitUrl('/notifications#list'))
    const { urlCalls } = await boot()
    const m = mount()
    await settle()
    await act(async () => fireEvent.click(m.tab('unread')))
    await settle()
    assert.deepEqual(urlCalls, [['/notifications?filter=unread#list', false]])
  })

  test('popstate to another page is that page’s: no load', async ({ assert }) => {
    const { gets } = await boot()
    mount()
    await settle()
    window.history.pushState({ page: 'inertia' }, '', '/dashboard?filter=unread')
    await act(async () => window.dispatchEvent(new PopStateEvent('popstate')))
    await settle()
    assert.deepEqual(gets(), [''])
  })

  test('the address bar wins again once it moved past the url this list wrote', async ({
    assert,
  }) => {
    const { gets } = await boot({ setUrl: false })
    const m = mount()
    await settle()
    await act(async () => fireEvent.click(m.tab('unread')))
    await settle()
    // An Inertia visit to the same page keeps this component (preserveState).
    window.history.replaceState({}, '', '/notifications?filter=archived&team=3')
    m.view.rerender(<NotificationList />)
    await settle()
    assert.deepEqual(gets(), ['', '?filter=unread', '?filter=archived'])
    assert.equal(m.tab('all').getAttribute('href'), '/notifications?team=3')
  })

  test('a visit back to the address the list wrote from is the page’s, not the stale write', async ({
    assert,
  }) => {
    const { gets } = await boot()
    const m = mount()
    await settle()
    await act(async () => fireEvent.click(m.tab('unread')))
    await settle()
    assert.equal(here(), '/notifications?filter=unread')
    // A visit with preserveState back to the original address.
    window.history.replaceState({}, '', '/notifications')
    m.view.rerender(<NotificationList />)
    await settle()
    assert.deepEqual(gets(), ['', '?filter=unread', ''])
    assert.deepEqual(m.current(), ['all', 'category:'])
  })

  test('no inbox prop: the empty state, one warning, no request', async ({ assert }) => {
    const { gets, bindings } = await boot({ hydrate: false })
    const warnings: unknown[][] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args)
    try {
      const m = mount()
      await act(async () => bindings.emitPage({}))
      await settle()
      assert.isNotNull(m.page().querySelector('[data-inbox-empty]'))
      assert.isNull(m.page().querySelector('[role="status"]'))
      assert.deepEqual(gets(), [])
      const ours = warnings.filter((w) => String(w[0]).includes('inbox prop missing'))
      assert.lengthOf(ours, 1)
      // Once per client, however many pages lack it.
      await act(async () => bindings.emitPage({ other: true }))
      m.view.rerender(<NotificationList />)
      await settle()
      assert.lengthOf(
        warnings.filter((w) => String(w[0]).includes('inbox prop missing')),
        1
      )
    } finally {
      console.warn = original
    }
  })

  test('a null inbox prop (signed out) is the empty state without the wiring warning', async ({
    assert,
  }) => {
    const { gets, bindings } = await boot({ hydrate: false })
    const warnings: unknown[][] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args)
    try {
      const m = mount()
      // The page says it outright: nobody is signed in. Nothing is miswired.
      await act(async () => bindings.emitPage({ inbox: null }))
      await settle()
      assert.isNotNull(m.page().querySelector('[data-inbox-empty]'))
      assert.isNull(m.page().querySelector('[role="status"]'))
      assert.deepEqual(gets(), [])
      assert.deepEqual(
        warnings.filter((w) => String(w[0]).includes('inbox prop')),
        []
      )
      assert.isTrue(getNotificationsClient()!.inbox!.store.getSnapshot().signedOut)
    } finally {
      console.warn = original
    }
  })

  test('inside a layout that scrolls an element of its own, the list follows that element, not the window', async ({
    assert,
  }) => {
    // An app shell with a fixed header and its content in an overflow-y: auto box.
    const { adapter } = await boot({ items: { [ID0]: row(ID0, { title: 'Fresh' }) } })
    let box!: HTMLDivElement
    const m = mount({}, (node) => (
      <div ref={(el) => void (el && (box = el))} style={{ overflowY: 'auto', height: '500px' }}>
        {node}
      </div>
    ))
    await settle()
    scrollable(box, 2000, 500)
    box.getBoundingClientRect = () => ({ top: 64 }) as DOMRect
    let top = 64
    m.page().getBoundingClientRect = () => ({ top }) as DOMRect
    const boxScrolls: number[] = []
    box.scrollBy = ((opts: ScrollToOptions) => {
      boxScrolls.push(opts.top!)
      top = 64
    }) as typeof box.scrollBy
    const windowScrolls: number[] = []
    const original = window.scrollBy
    window.scrollBy = ((opts: ScrollToOptions) => {
      windowScrolls.push(opts.top!)
    }) as typeof window.scrollBy
    restore.push(() => (window.scrollBy = original))

    // Scrolled inside the box: the top of the list went under its top edge (still below the window's).
    top = 20
    await act(async () => fireEvent.scroll(box))
    assert.isTrue(view().holding)
    await act(async () =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    assert.notInclude(m.titles(), 'Fresh')
    await act(async () =>
      fireEvent.click(m.page().querySelector<HTMLElement>('[data-inbox-show-new]')!)
    )
    await act(
      async () => await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    )
    assert.equal(m.titles()[0], 'Fresh')
    // The box scrolls back to the list's top; the window is left alone.
    assert.deepEqual(boxScrolls, [-44])
    assert.deepEqual(windowScrolls, [])
    await act(async () => fireEvent.scroll(box))
    assert.isFalse(view().holding)
  })

  test('inside a scrolling box, the next page loads as the end nears the box’s bottom', async ({
    assert,
  }) => {
    await boot({
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        { items: [row(ID2)], nextCursor: null },
      ],
    })
    let box!: HTMLDivElement
    const m = mount({ buffer: 400 }, (node) => (
      <div
        ref={(el) => {
          // Before the list's effects: the box already overflows.
          if (el) scrollable((box = el), 2000, 500)
        }}
        style={{ overflowY: 'scroll' }}
      >
        {node}
      </div>
    ))
    await settle()
    const sentinel = m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel))
    assert.lengthOf(watching, 1)
    assert.strictEqual(watching[0].options.root, box)
    assert.equal(watching[0].options.rootMargin, '0px 0px 400px 0px')
  })

  test('a wrapper that only hides horizontal overflow does not scroll: the window is used, the sentinel does not storm', async ({
    assert,
  }) => {
    // `overflow-x: hidden` computes `overflow-y: auto` (CSS), yet the wrapper
    // grows with its content: nothing scrolls inside it.
    const { gets, adapter } = await boot({
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        { items: [row(ID2)], nextCursor: 'c3' },
      ],
      items: { [ID0]: row(ID0, { title: 'Fresh' }) },
    })
    let wrapper!: HTMLDivElement
    const m = mount({}, (node) => (
      <div
        ref={(el) => {
          if (el) scrollable((wrapper = el), 3000, 3000)
        }}
        style={{ overflowX: 'hidden', overflowY: 'auto' }}
      >
        {node}
      </div>
    ))
    await settle()
    const sentinel = m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel))
    assert.lengthOf(watching, 1)
    // The window, not the full-height wrapper (inside which the sentinel
    // would always intersect, loading every page).
    assert.isUndefined(watching[0].options.root)
    assert.deepEqual(gets(), [''])

    // The hold follows the window's scroll, and "N new" scrolls the window.
    let top = -300
    m.page().getBoundingClientRect = () => ({ top }) as DOMRect
    wrapper.getBoundingClientRect = () => ({ top: -280 }) as DOMRect
    const windowScrolls: number[] = []
    const wrapperScrolls: number[] = []
    const original = window.scrollBy
    window.scrollBy = ((opts: ScrollToOptions) => {
      windowScrolls.push(opts.top!)
      top = 0
    }) as typeof window.scrollBy
    restore.push(() => (window.scrollBy = original))
    wrapper.scrollBy = ((opts: ScrollToOptions) => {
      wrapperScrolls.push(opts.top!)
    }) as typeof wrapper.scrollBy
    await act(async () => fireEvent.scroll(document))
    assert.isTrue(view().holding)
    await act(async () =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    await act(async () =>
      fireEvent.click(m.page().querySelector<HTMLElement>('[data-inbox-show-new]')!)
    )
    assert.deepEqual(windowScrolls, [-300])
    assert.deepEqual(wrapperScrolls, [])
  })

  test('the scroller is found again when the layout changes: a box that starts to overflow takes over', async ({
    assert,
  }) => {
    await boot({
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        { items: [row(ID2)], nextCursor: 'c3' },
      ],
    })
    let box!: HTMLDivElement
    const m = mount({}, (node) => (
      <div
        ref={(el) => {
          // One short page: the box does not overflow yet.
          if (el && !box) scrollable((box = el), 300, 500)
        }}
        style={{ overflowY: 'auto' }}
      >
        {node}
      </div>
    ))
    await settle()
    const sentinel = () => m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    const watching = () => FakeObserver.instances.filter((o) => o.observed.has(sentinel()))
    assert.isUndefined(watching()[0].options.root)
    // The next page makes it overflow: from then on the box is the root...
    scrollable(box, 900, 500)
    await act(async () => watching()[0].show(sentinel()))
    await settle()
    assert.lengthOf(watching(), 1)
    assert.strictEqual(watching()[0].options.root, box)
    // ...and its scroll (which never reaches the window) moves the hold.
    box.getBoundingClientRect = () => ({ top: 0 }) as DOMRect
    m.page().getBoundingClientRect = () => ({ top: -120 }) as DOMRect
    await act(async () => fireEvent.scroll(box))
    assert.isTrue(view().holding)
  })

  test('scrollRoot names the scroller and wins over what the list would find', async ({
    assert,
  }) => {
    const { adapter } = await boot({
      pages: [{ items: [row(ID1)], nextCursor: 'c2' }],
      items: { [ID0]: row(ID0, { title: 'Fresh' }) },
    })
    let outer!: HTMLDivElement
    let inner!: HTMLDivElement
    const m = mount({ scrollRoot: () => outer }, (node) => (
      <div ref={(el) => void (el && (outer = el))} id="shell">
        <div
          ref={(el) => {
            if (el) scrollable((inner = el), 2000, 500)
          }}
          style={{ overflowY: 'auto' }}
        >
          {node}
        </div>
      </div>
    ))
    await settle()
    const sentinel = m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel))
    assert.strictEqual(watching[0].options.root, outer)

    outer.getBoundingClientRect = () => ({ top: 10 }) as DOMRect
    inner.getBoundingClientRect = () => ({ top: -500 }) as DOMRect
    let top = -90
    m.page().getBoundingClientRect = () => ({ top }) as DOMRect
    const scrolls: number[] = []
    outer.scrollBy = ((opts: ScrollToOptions) => {
      scrolls.push(opts.top!)
      top = 10
    }) as typeof outer.scrollBy
    await act(async () => fireEvent.scroll(outer))
    assert.isTrue(view().holding)
    await act(async () =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    await act(async () =>
      fireEvent.click(m.page().querySelector<HTMLElement>('[data-inbox-show-new]')!)
    )
    // Measured from the named scroller's top edge.
    assert.deepEqual(scrolls, [-100])
  })

  test('scrollRoot returning null means the window, even inside a scrolling box', async ({
    assert,
  }) => {
    await boot({ pages: [{ items: [row(ID1)], nextCursor: 'c2' }] })
    const m = mount({ scrollRoot: () => null }, (node) => (
      <div
        ref={(el) => {
          if (el) scrollable(el, 2000, 500)
        }}
        style={{ overflowY: 'auto' }}
      >
        {node}
      </div>
    ))
    await settle()
    const sentinel = m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel))
    assert.isUndefined(watching[0].options.root)
  })

  test('the hold ignores scrolls of unrelated boxes and checks once per frame', async ({
    assert,
  }) => {
    await boot()
    let other!: HTMLDivElement
    const m = mount({}, (node) => (
      <div>
        <div ref={(el) => void (el && (other = el))} style={{ overflowY: 'auto' }} />
        {node}
      </div>
    ))
    await settle()
    // Each check measures the list: counting the measures counts the checks.
    let measures = 0
    m.page().getBoundingClientRect = () => {
      measures++
      return { top: -300 } as DOMRect
    }

    // A box beside the list (a sidebar, a code block) scrolls: no check.
    await act(async () => fireEvent.scroll(other))
    await act(async () => await nextFrame())
    assert.equal(measures, 0)
    assert.isFalse(view().holding)

    // A burst of the window's scrolls in one frame: one check.
    await act(async () => {
      for (let i = 0; i < 5; i++) fireEvent.scroll(window)
    })
    await act(async () => await nextFrame())
    assert.equal(measures, 1)
    assert.isTrue(view().holding)
  })

  test('a background reload while three pages are loaded keeps the rows, the cursor and the sentinel', async ({
    assert,
  }) => {
    const id = (n: number) => `0192f1c0-7a3b-7c1e-9d4f-${String(n).padStart(12, '0')}`
    const page = (from: number) => ({
      items: [row(id(from)), row(id(from - 1)), row(id(from - 2))],
      nextCursor: id(from - 2),
    })
    const { gets, adapter, posts } = await boot({
      pages: [page(29), page(26), page(23), page(29)],
    })
    const m = mount()
    await settle()
    const sentinel = () => m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    const show = async () => {
      const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel()))
      await act(async () => watching[0].show(sentinel()))
      await settle()
    }
    await show()
    await show()
    assert.lengthOf(m.items(), 9)
    const before = m.items()
    // The reader is deep in the list.
    m.page().getBoundingClientRect = () => ({ top: -900 }) as DOMRect
    await act(async () => fireEvent.scroll(document))

    // An own action moves the revision, a reconnect refreshes: both reload in the background.
    await act(async () =>
      fireEvent.click(m.itemEl(id(22)).querySelector('[data-inbox-toggle-read]')!)
    )
    await settle()
    assert.lengthOf(posts(), 1)
    await act(async () => adapter.reconnect())
    await settle()
    assert.deepEqual(gets().slice(0, 3), ['', `?cursor=${id(27)}`, `?cursor=${id(24)}`])
    assert.isAbove(gets().length, 3, 'a background reload ran')
    assert.isTrue(
      gets()
        .slice(3)
        .every((url) => url === '')
    )

    assert.lengthOf(m.items(), 9)
    assert.equal(view().nextCursor, id(21))
    assert.isNotNull(sentinel())
    // The rows the reader is at are the same elements: nothing remounted under them.
    for (const index of [3, 4, 5, 6, 7, 8]) assert.strictEqual(m.items()[index], before[index])
    assert.equal(m.itemEl(id(22)).getAttribute('data-read'), 'true')
  })

  test('infinite scroll: a next page that fails keeps every page; retry appends it', async ({
    assert,
  }) => {
    const { gets } = await boot({
      pages: [
        { items: [row(ID0)], nextCursor: 'c2' },
        { items: [row(ID1)], nextCursor: 'c3' },
        'fail',
        { items: [row(ID2)], nextCursor: null },
      ],
    })
    const m = mount()
    await settle()
    const sentinel = () => m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')
    const show = async () => {
      const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel()!))
      await act(async () => watching[0].show(sentinel()!))
      await settle()
    }
    await show()
    await show()
    assert.deepEqual(gets(), ['', '?cursor=c2', '?cursor=c3'])
    // Both loaded pages are still listed, with the failure below them...
    assert.lengthOf(m.items(), 2)
    const failed = m.page().querySelector<HTMLElement>('[data-inbox-more-failed]')!
    assert.isNotNull(failed)
    // ...and no sentinel: the page is not asked for again until the user says so.
    assert.isNull(sentinel())
    assert.equal(view().nextCursor, 'c3')
    await act(async () => fireEvent.click(failed.querySelector('[data-inbox-retry]')!))
    await settle()
    assert.deepEqual(gets(), ['', '?cursor=c2', '?cursor=c3', '?cursor=c3'])
    assert.lengthOf(m.items(), 3)
    assert.isNull(m.page().querySelector('[data-inbox-more-failed]'))
  })

  test('a resize that moves the list off the top holds arrivals too', async ({ assert }) => {
    await boot()
    const m = mount()
    await settle()
    m.page().getBoundingClientRect = () => ({ top: -50 }) as DOMRect
    await act(async () => window.dispatchEvent(new Event('resize')))
    assert.isTrue(view().holding)
  })

  // Fails if the provider's zone keeps grouping the days once hydrated,
  // while the rows' times have moved to the browser's.
  test('once hydrated, the days are in the browser’s zone, not the provider’s; the list’s own wins', async ({
    assert,
  }) => {
    const zone = process.env.TZ
    process.env.TZ = 'UTC'
    restore.push(() => {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    })
    restore.push(freezeNow(NOON))
    const { inboxProp } = await boot({
      pages: [{ items: [row(ID1, { createdAt: '2026-12-01T23:30:00.000Z' })], nextCursor: null }],
    })
    const page = { url: '/notifications', props: { inbox: inboxProp } }
    const m = render(
      <NotificationsProvider page={page} timeZone="Asia/Tokyo">
        <NotificationList locale="en-US" />
      </NotificationsProvider>
    )
    await settle()
    // 23:30 UTC on Dec 1: yesterday in the browser (UTC), today in Tokyo.
    assert.equal(m.container.querySelector('h2')!.textContent, 'Yesterday')
    m.rerender(
      <NotificationsProvider page={page} timeZone="Asia/Tokyo">
        <NotificationList locale="en-US" timeZone="Asia/Tokyo" />
      </NotificationsProvider>
    )
    assert.equal(m.container.querySelector('h2')!.textContent, 'Today')
  })

  test('unmounting releases the view and stops listening to the window', async ({ assert }) => {
    await boot()
    const m = mount()
    await settle()
    m.view.unmount()
    await settle()
    // A popstate after leaving loads nothing.
    const before = getNotificationsClient()!.inbox!.view('page').store.getSnapshot()
    await act(async () => window.dispatchEvent(new PopStateEvent('popstate')))
    assert.isFalse(before.loaded && view().loading)
  })
})

// ---- server render and hydration ----------------------------------------------

/** The app as both entries render it: the provider around the page. */
function app(page: { url: string; props: Record<string, unknown> }, children: ReactNode) {
  return <NotificationsProvider page={page}>{children}</NotificationsProvider>
}

/** Hydrated roots a failed test left mounted: unmounted in the teardown. */
const hydratedRoots: Array<() => Promise<void>> = []

/** Hydrates `html` with `tree`; returns what React complained about. */
async function hydrateWith(html: string, tree: ReactNode) {
  const container = document.createElement('div')
  document.body.append(container)
  container.innerHTML = html
  // As text: a failing assertion would otherwise diff React's error objects.
  const errors: string[] = []
  const original = console.error
  console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '))
  let root: ReturnType<typeof hydrateRoot> | undefined
  try {
    await act(async () => {
      root = hydrateRoot(container, tree, {
        onRecoverableError: (error) => errors.push(String(error)),
      })
    })
    await settle()
  } finally {
    console.error = original
  }
  let done = false
  const unmount = async () => {
    if (done) return
    done = true
    await act(async () => root!.unmount())
    container.remove()
  }
  hydratedRoots.push(unmount)
  return { container, errors, unmount }
}

test.group('NotificationList | server render and hydration', (group) => {
  let restore: Array<() => void> = []
  group.each.setup(() => {
    restore = [stubObserver()]
  })
  group.each.teardown(async () => {
    for (const unmount of hydratedRoots.splice(0)) await unmount()
    cleanup()
    getNotificationsClient()?.destroy()
    restore.reverse().forEach((fn) => fn())
  })

  test('without a provider: All and Unread, the loading state, and no throw', ({ assert }) => {
    const html = withoutWindow(() => renderToString(<NotificationList />))
    assert.include(html, 'data-inbox-tab="all"')
    assert.include(html, 'data-inbox-tab="unread"')
    assert.notInclude(html, 'data-inbox-tab="archived"')
    assert.include(html, 'role="status"')
  })

  test('the server renders every tab and chip from the page, the url’s current, as real links', async ({
    assert,
  }) => {
    const url = '/notifications?filter=unread&category=billing&team=7'
    const { inboxProp } = await boot()
    const page = { url, props: { inbox: inboxProp } }
    const html = withoutWindow(() => renderToString(app(page, <NotificationList />)))
    for (const tab of ['all', 'unread', 'archived', 'urgent']) {
      assert.include(html, `data-inbox-tab="${tab}"`)
    }
    for (const chip of ['""', '"billing"', '"security"']) {
      assert.include(html, `data-inbox-category=${chip}`)
    }
    assert.match(
      html,
      /href="\/notifications\?team=7&amp;filter=unread&amp;category=billing" aria-current="page" data-inbox-tab="unread"/
    )
    assert.match(
      html,
      /href="\/notifications\?team=7&amp;filter=unread&amp;category=billing" data-inbox-category="billing" aria-current="page"/
    )
    assert.match(html, /href="\/notifications\?team=7&amp;tab=urgent&amp;category=billing"/)
    assert.include(html, 'role="status"')
  })

  test('hydration matches the server, with the bell’s count; then the list loads once', async ({
    assert,
  }) => {
    const url = '/notifications?filter=unread&category=billing'
    restore.push(visitUrl(url))
    const { inboxProp, gets } = await boot()
    const page = { url, props: { inbox: inboxProp } }
    const tree = app(
      page,
      <>
        <NotificationCenter />
        <NotificationList />
      </>
    )
    const html = withoutWindow(() => renderToString(tree))
    // The bell's badge renders on the server now (5 unseen).
    assert.match(html, /data-inbox-badge="[^"]*"[^>]*>5</)
    const h = await hydrateWith(html, tree)
    assert.deepEqual(h.errors, [])
    assert.deepEqual(gets(), ['?filter=unread&category=billing'])
    const current = [...h.container.querySelectorAll('[aria-current="page"]')].map(
      (el) => el.getAttribute('data-inbox-tab') ?? el.getAttribute('data-inbox-category')
    )
    assert.deepEqual(current, ['unread', 'billing'])
    await h.unmount()
  })

  test('with the first page from inbox.page(): rendered on the server, hydrated, not loaded again', async ({
    assert,
  }) => {
    const url = '/notifications?filter=unread'
    restore.push(visitUrl(url))
    // The hydration comes before Inertia's first page event: the provider feeds the store.
    const { inboxProp, gets } = await boot({
      hydrate: false,
      shared: { counts: countsOf(2, 2, NOON) },
      pages: [{ items: [row(ID2)], nextCursor: 'c3' }],
    })
    const page = { url, props: { inbox: inboxProp } }
    const initial = {
      filter: 'unread' as const,
      tab: null,
      category: null,
      notifications: {
        data: [row(ID1, { title: 'Server row', createdAt: '2026-12-02T11:00:00.000Z' })],
      },
      nextCursor: 'c2',
    }
    const tree = app(page, <NotificationList initial={initial} locale="en-US" />)
    const html = withoutWindow(() => renderToString(tree))
    assert.include(html, 'Server row')
    // The server's time is the counts' `at`: an hour after the item, in UTC.
    assert.include(html, '1 hour ago')
    assert.include(html, '>Today<')
    assert.include(html, 'data-inbox-sentinel')
    const h = await hydrateWith(html, tree)
    assert.deepEqual(h.errors, [])
    // No request for the page it already has.
    assert.deepEqual(gets(), [])
    assert.equal(view().nextCursor, 'c2')
    assert.include(h.container.textContent!, 'Server row')
    await h.unmount()
  })

  // Fails if the server groups the days in UTC although the provider names a zone.
  test('the server groups the days in the provider’s zone, then the browser’s takes over', async ({
    assert,
  }) => {
    const zone = process.env.TZ
    process.env.TZ = 'UTC'
    restore.push(() => {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    })
    restore.push(freezeNow(NOON))
    const { inboxProp } = await boot({
      hydrate: false,
      shared: { counts: countsOf(1, 1, NOON) },
      pages: [{ items: [], nextCursor: null }],
    })
    const page = { url: '/notifications', props: { inbox: inboxProp } }
    const initial = {
      filter: 'all' as const,
      tab: null,
      category: null,
      notifications: { data: [row(ID1, { createdAt: '2026-12-01T23:30:00.000Z' })] },
      nextCursor: null,
    }
    const tree = (
      <NotificationsProvider page={page} timeZone="Asia/Tokyo">
        <NotificationList initial={initial} locale="en-US" />
      </NotificationsProvider>
    )
    const html = withoutWindow(() => renderToString(tree))
    assert.include(html, '>Today<')
    const h = await hydrateWith(html, tree)
    assert.deepEqual(h.errors, [])
    assert.equal(h.container.querySelector('h2')!.textContent, 'Yesterday')
    await h.unmount()
  })

  // Fails if the server renders "Snoozed until" (or the snooze and mute controls) from
  // anything but the provider's labels and locale, or hydration in another zone complains,
  // or the hydrated row keeps the server's time instead of the browser's.
  test('a snoozed, muted row: the provider’s texts on the server, hydrated in another zone', async ({
    assert,
  }) => {
    const url = '/notifications'
    restore.push(visitUrl(url))
    const { inboxProp } = await boot({
      hydrate: false,
      shared: {
        counts: countsOf(1, 1, NOON),
        allowedActions: [...ALLOWED, 'snooze', 'unsnooze', 'mute', 'unmute'],
      },
    })
    const page = { url, props: { inbox: inboxProp } }
    const initial = {
      filter: 'all' as const,
      tab: null,
      category: null,
      notifications: {
        data: [
          row(ID1, {
            title: 'Server row',
            group: 'thread-1',
            muted: true,
            // Far ahead: the render reads the real clock, and a snooze that ended shows no note.
            snoozedUntil: '2099-12-02T15:00:00.000Z',
          }),
        ],
      },
      nextCursor: null,
    }
    const labels = {
      inbox_snoozed_until: 'Adiada até {time}',
      inbox_muted: 'Conversa silenciada',
      inbox_unsnooze: 'Tirar da soneca',
    }
    const tree = (
      <NotificationsProvider page={page} labels={labels} locale="pt-BR" timeZone="UTC">
        <NotificationList initial={initial} />
      </NotificationsProvider>
    )
    const zone = process.env.TZ
    process.env.TZ = 'UTC'
    let html: string
    try {
      html = withoutWindow(() => renderToString(tree))
    } finally {
      process.env.TZ = 'Asia/Tokyo'
    }
    try {
      // Another day than today: the weekday, then the time in UTC.
      assert.match(html, /Adiada até [^<]*15:00/)
      assert.include(html, 'Conversa silenciada')
      assert.include(html, 'aria-label="Tirar da soneca: Server row"')
      const h = await hydrateWith(html, tree)
      assert.deepEqual(h.errors, [])
      // Right after hydration the time is the browser's (Tokyo, the next day at 00:00,
      // which pt-BR writes "0:00" next to a date), not the server's text kept by
      // suppressHydrationWarning until the next change.
      const until = h.container.querySelector('[data-inbox-snoozed-until]')
      assert.isNotNull(until)
      assert.match(until!.textContent!, /Adiada até .*3 de dez\. de 2099, 0?0:00/)
      assert.notMatch(until!.textContent!, /15:00/)
      await h.unmount()
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })

  /** A list page as the server rendered it for the first page load, hydrated in the browser. */
  async function firstLoad(revision?: string, late = false) {
    const url = '/notifications'
    restore.push(visitUrl(url))
    const ctx = await boot({
      // `late`: Inertia's first page event came before this part hydrated.
      hydrate: late,
      shared: { revision: 'r1', counts: countsOf(2, 2, NOON) },
      pages: [{ items: [row(ID2, { title: 'Fresh' })], nextCursor: null }],
    })
    const page = { url, props: { inbox: ctx.inboxProp } }
    const initial = {
      filter: 'all' as const,
      tab: null,
      category: null,
      notifications: { data: [row(ID1, { title: 'Server row' })] },
      nextCursor: null,
      ...(revision === undefined ? {} : { revision }),
    }
    const tree = app(page, <NotificationList initial={initial} locale="en-US" />)
    const html = withoutWindow(() => renderToString(tree))
    const h = await hydrateWith(html, tree)
    const titles = () =>
      [...h.container.querySelectorAll('[data-inbox-title]')].map((t) => t.textContent)
    return { ...ctx, h, titles }
  }

  test('(a) the first page load: the hydrated rows, no request, before and after Inertia’s first event', async ({
    assert,
  }) => {
    // Rows without a revision are the page load's own too.
    for (const revision of ['r1', undefined]) {
      const ctx = await firstLoad(revision)
      assert.deepEqual(ctx.h.errors, [])
      // The first `navigate` can be late (history encryption): no deadline.
      await settle()
      assert.deepEqual(ctx.gets(), [])
      await act(async () => ctx.bindings.emitPage({ inbox: ctx.inboxProp }, 'server'))
      await settle()
      assert.deepEqual(ctx.gets(), [])
      assert.deepEqual(ctx.titles(), ['Server row'])
      await ctx.h.unmount()
      getNotificationsClient()?.destroy()
    }
  })

  test('a list that hydrates after Inertia’s first page event (a lazy boundary): one reload', async ({
    assert,
  }) => {
    const ctx = await firstLoad('r1', true)
    assert.deepEqual(ctx.h.errors, [])
    assert.deepEqual(ctx.gets(), [''])
    assert.deepEqual(ctx.titles(), ['Fresh'])
    await settle()
    assert.deepEqual(ctx.gets(), [''])
    await ctx.h.unmount()
  })

  test('a back/forward full load (Inertia reports the hydrated page as history): one reload', async ({
    assert,
  }) => {
    const ctx = await firstLoad('r1')
    await act(async () => ctx.bindings.emitPage({ inbox: { ...ctx.inboxProp } }, 'history'))
    await settle()
    assert.deepEqual(ctx.gets(), [''])
    assert.deepEqual(ctx.titles(), ['Fresh'])
    await ctx.h.unmount()
  })

  test('the provider hydrates a store Inertia has not fed yet: tabs and count right after hydration', async ({
    assert,
  }) => {
    const url = '/notifications'
    restore.push(visitUrl(url))
    const { inboxProp, client } = await boot({ hydrate: false })
    const page = { url, props: { inbox: inboxProp } }
    const tree = app(
      page,
      <>
        <NotificationCenter />
        <NotificationList />
      </>
    )
    const html = withoutWindow(() => renderToString(tree))
    const h = await hydrateWith(html, tree)
    assert.deepEqual(h.errors, [])
    assert.isTrue(client.inbox.store.getSnapshot().ready)
    assert.isNotNull(h.container.querySelector('[data-inbox-tab="urgent"]'))
    assert.equal(h.container.querySelector('[data-inbox-badge]')!.textContent, '5')
    await h.unmount()
  })

  test('server render without the store’s prop on the page: no tabs to wait for, no throw', ({
    assert,
  }) => {
    const html = withoutWindow(() =>
      renderToString(app({ url: '/notifications', props: {} }, <NotificationList />))
    )
    assert.include(html, 'data-inbox-empty')
  })

  test('a first page of another scope than the url’s is not taken', async ({ assert }) => {
    const url = '/notifications?filter=unread'
    restore.push(visitUrl(url))
    const { inboxProp, gets } = await boot()
    const page = { url, props: { inbox: inboxProp } }
    const initial = {
      filter: 'all' as const,
      tab: null,
      category: null,
      notifications: { data: [row(ID0, { title: 'Wrong scope' })] },
    }
    const tree = app(page, <NotificationList initial={initial} />)
    const html = withoutWindow(() => renderToString(tree))
    assert.notInclude(html, 'Wrong scope')
    const h = await hydrateWith(html, tree)
    assert.deepEqual(h.errors, [])
    assert.deepEqual(gets(), ['?filter=unread'])
    await h.unmount()
  })
})

test.group('NotificationList | announcements', (group) => {
  let restore: Array<() => void> = []
  group.each.setup(() => {
    restore = [stubObserver(), visitUrl('/notifications')]
  })
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
    restore.reverse().forEach((fn) => fn())
  })

  const GENERAL = 'notifications/announcements'

  // Fails if a list without announcements changes at all (an
  // attribute, a label), or if one told in real time is not listed on top,
  // marked, and taken out again when withdrawn.
  test('one told in real time is listed and marked; withdrawn, it leaves', async ({ assert }) => {
    const ann = row(ID0, { announcement: true, expiresAt: null, title: 'Maintenance' })
    const { adapter, client } = await boot({
      shared: { announcements: { channels: [GENERAL], spread: 0 } },
      items: { [ID0]: ann },
    })
    const { items, titles, itemEl, page } = mount()
    await settle()
    assert.deepEqual(titles(), ['Invoice 42 paid', 'Invoice 42 paid'])
    assert.isTrue(items().every((el) => !el.hasAttribute('data-announcement')))
    assert.notInclude(page().textContent, 'Announcement')

    await act(async () => {
      adapter.emit(GENERAL, { event: 'announcement', id: ID0, action: 'published' })
      await tick()
      await tick()
    })
    await settle()
    assert.equal(items()[0].dataset.inboxId, ID0)
    assert.equal(itemEl(ID0).dataset.announcement, 'true')
    assert.include(itemEl(ID0).textContent, 'Announcement: Maintenance')
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 0)

    await act(async () => {
      adapter.emit(GENERAL, { event: 'announcement', id: ID0, action: 'withdrawn' })
    })
    assert.isNull(page().querySelector(`[data-inbox-id="${ID0}"]`))
    await settle()
  })
})
