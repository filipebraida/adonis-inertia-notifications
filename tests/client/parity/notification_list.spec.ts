// Adapted from inertiaui/notifications (react/src/NotificationList.tsx behaviour, js/hydration.test.ts, docs/notification-center/notifications-page.md), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import type { InboxCounts, InboxItem, InboxSharedProp } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, type FakeBindings, type RecordedRequest } from '../helpers.ts'
import { BASE, ID1, ID2, item, ok, prop, tick } from '../inbox_setup.ts'
import {
  cleanupFrameworks,
  frameworks,
  type Framework,
  type MountOptions,
  type ProviderProps,
} from './driver.ts'
import { markupOf, withZone } from './dom.ts'

/**
 * `NotificationList` without render props (Vue's slots), run once per
 * framework through the driver: the scenarios of
 * `tests/client/react/notification_list.spec.tsx` that use none (StrictMode's
 * is React's own). A layout around the list is an element the list is
 * mounted into; React's `rerender` is the driver's `update`, preceded by the
 * page event Inertia fires for a visit (what a Vue list hears; React reads
 * the address bar at each render).
 */

const CHANNEL = 'notifications/users/1'
const ID0 = '0192f1c0-7a3b-7c1e-9d4f-000000000009'
const ALLOWED = ['read', 'unread', 'archive', 'unarchive', 'delete']

/** Noon, Dec 2 2026 (UTC): "today" for the day headings. In the past: ids are minted. */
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

/** A fixed `Date.now()` in the past, which the minute clock reads when a list subscribes. */
function freezeNow(time: number) {
  const original = Date.now
  Date.now = () => time
  return () => {
    Date.now = original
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

async function boot(
  fw: Framework,
  {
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
  } = {}
) {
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
  const client = initCore(bindings, { realtime: adapter, crossTab: false })
  const inboxProp = prop({ counts: c, channel: CHANNEL, ...SHARED, ...shared })
  const emit = () => fw.act(() => bindings.emitPage({ inbox: inboxProp }))
  if (hydrate) await emit()
  const gets = () =>
    bindings.requests
      .filter((r) => r.method === 'get' && r.url.split('?')[0] === BASE)
      .map((r) => r.url.slice(BASE.length))
  const posts = () => bindings.requests.filter((r) => r.method === 'post').map((r) => r.url)
  return { bindings, adapter, client, gets, posts, urlCalls, inboxProp, emit }
}

type Booted = Awaited<ReturnType<typeof boot>>

async function mount(
  fw: Framework,
  props: Record<string, unknown> = {},
  provider?: ProviderProps,
  opts?: MountOptions
) {
  const view = await fw.mount('NotificationList', props, provider, opts)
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

type List = Awaited<ReturnType<typeof mount>>

const view = (name = 'page') => getNotificationsClient()!.inbox.view(name).store.getSnapshot()

/** The page's props; `revision: false` leaves the revision out (hand-made rows). */
const pageRows = (revision: string | null | false = 'r1', titles = ['One', 'Two']) => ({
  filter: 'all' as const,
  tab: null,
  category: null,
  notifications: { data: [row(ID1, { title: titles[0] }), row(ID2, { title: titles[1] })] },
  nextCursor: null,
  ...(revision === false ? {} : { revision }),
})

function scenarios(fw: Framework, restore: () => Array<() => void>) {
  const settle = () => fw.act(() => tick().then(() => tick()))
  const key = (target: HTMLElement, k: string) =>
    fw.act(() => void fireEvent.keyDown(target, { key: k }))
  const click = (target: Element, init?: MouseEventInit) =>
    fw.act(() => void fireEvent.click(target, init))
  const later = (fn: () => void) => restore().push(fn)
  /** An element of the app's layout, in the document for the test. */
  const layout = (build: (el: HTMLDivElement) => void = () => {}) => {
    const el = document.createElement('div')
    build(el)
    document.body.append(el)
    later(() => el.remove())
    return el
  }
  /**
   * Inertia's visit to this page again (`preserveState`), in Inertia's
   * order (`@inertiajs/core` 3.11, `Page.set`): the history entry (the
   * test writes it before), the render with the page's new props, then its
   * page event (`navigate`, `success`). `between` runs after the render,
   * before the event.
   */
  const revisit = async (
    ctx: Booted,
    m: List,
    props: Record<string, unknown> = {},
    between: () => void = () => {}
  ) => {
    await m.view.update(props)
    between()
    await fw.act(() => ctx.bindings.emitPage({ inbox: ctx.inboxProp }))
    await settle()
  }

  test(`${fw.name}: a direct link loads its tab: ?filter=unread is the current tab`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications?filter=unread'))
    const { gets, urlCalls } = await boot(fw)
    const m = await mount(fw)
    await settle()
    assert.deepEqual(gets(), ['?filter=unread'])
    assert.deepEqual(m.current(), ['unread', 'category:'])
    assert.lengthOf(m.items(), 2)
    // Reading the url writes nothing back.
    assert.deepEqual(urlCalls, [])
  })

  test(`${fw.name}: tab and category from the url; the links keep the other parameters, without the cursor`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications?tab=urgent&category=billing&team=7&cursor=abc'))
    const { gets } = await boot(fw)
    const m = await mount(fw)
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

  test(`${fw.name}: a tab click switches in place and adds a history entry, without a request for the page`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications?team=7'))
    const { gets, urlCalls, bindings } = await boot(fw)
    const m = await mount(fw)
    await settle()
    await click(m.tab('unread'))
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
    await click(m.chip('billing'))
    await settle()
    assert.deepEqual(urlCalls.at(-1), [
      '/notifications?team=7&filter=unread&category=billing',
      false,
    ])

    // A modified click is the browser's: no switch, no url change.
    await click(m.tab('all'), { ctrlKey: true })
    await settle()
    assert.lengthOf(urlCalls, 2)
    assert.equal(view().filter, 'unread')
  })

  test(`${fw.name}: back and forward: the list follows the url`, async ({ assert }) => {
    later(visitUrl('/notifications'))
    const { gets, urlCalls } = await boot(fw)
    const m = await mount(fw)
    await settle()
    await click(m.tab('unread'))
    await settle()
    // The browser goes back: the address changes, then popstate fires.
    window.history.replaceState({ page: 'inertia' }, '', '/notifications')
    await fw.act(() => window.dispatchEvent(new PopStateEvent('popstate')))
    await settle()
    assert.deepEqual(gets(), ['', '?filter=unread', ''])
    assert.deepEqual(m.current(), ['all', 'category:'])
    // Going back writes nothing.
    assert.lengthOf(urlCalls, 1)
  })

  test(`${fw.name}: a stale link loads every item once, and the url is replaced with the shown scope`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications?tab=gone&category=billing&team=7'))
    const { gets, urlCalls } = await boot(fw)
    const m = await mount(fw)
    await settle()
    assert.deepEqual(gets(), ['?category=billing'])
    assert.deepEqual(urlCalls, [['/notifications?team=7&category=billing', true]])
    assert.deepEqual(m.current(), ['all', 'category:billing'])
  })

  test(`${fw.name}: a stale link before the shared prop arrives: one request, for the fallback scope`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications?tab=gone'))
    const { gets, emit } = await boot(fw, { hydrate: false })
    await mount(fw)
    await settle()
    assert.deepEqual(gets(), [])
    await emit()
    await settle()
    assert.deepEqual(gets(), [''])
    assert.isNull(view().error)
  })

  test(`${fw.name}: a direct link to the Snoozed tab loads it`, async ({ assert }) => {
    later(visitUrl('/notifications?filter=snoozed'))
    const { gets } = await boot(fw, {
      shared: { allowedActions: [...ALLOWED, 'snooze', 'unsnooze'] },
      pages: [
        { items: [row(ID1, { snoozedUntil: '2030-01-01T09:00:00.000Z' })], nextCursor: null },
      ],
    })
    const m = await mount(fw)
    await settle()
    assert.deepEqual(gets(), ['?filter=snoozed'])
    assert.deepEqual(m.current(), ['snoozed', 'category:'])
    assert.include(m.itemEl(ID1).textContent, 'Snoozed until')
    // No bulk actions in the Snoozed tab: they would change the inbox's rows.
    assert.isNull(m.page().querySelector('[data-inbox-read-all]'))
  })

  test(`${fw.name}: a Snoozed link with snoozing off: the inbox, and the url follows`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications?filter=snoozed&team=7'))
    const { gets, urlCalls } = await boot(fw)
    const m = await mount(fw)
    await settle()
    assert.deepEqual(gets(), [''])
    assert.deepEqual(urlCalls, [['/notifications?team=7', true]])
    assert.deepEqual(m.current(), ['all', 'category:'])
    assert.isNull(m.page().querySelector('[data-inbox-tab="snoozed"]'))
  })

  test(`${fw.name}: the minute clock runs while the page is visible and catches up when it shows`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    let time = NOON
    const original = Date.now
    Date.now = () => time
    const state = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState')
    let hidden = false
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible'),
    })
    later(() => {
      Date.now = original
      Reflect.deleteProperty(document, 'visibilityState')
      if (state) Object.defineProperty(Document.prototype, 'visibilityState', state)
    })
    await boot(fw)
    const m = await mount(fw, { locale: 'en-US' })
    await settle()
    const time0 = () => m.itemEl(ID1).querySelector('time')!.textContent
    assert.equal(time0(), '1 hour ago')
    await fw.act(() => {
      hidden = true
      document.dispatchEvent(new Event('visibilitychange'))
    })
    time = NOON + 2 * 3_600_000
    await fw.act(() => {
      hidden = false
      document.dispatchEvent(new Event('visibilitychange'))
    })
    assert.equal(time0(), '3 hours ago')
  })

  test(`${fw.name}: syncUrl false: the url is left alone and its query ignored`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications?filter=unread'))
    const { gets, urlCalls } = await boot(fw)
    const m = await mount(fw, { syncUrl: false })
    await settle()
    assert.deepEqual(gets(), [''])
    await click(m.tab('archived'))
    await settle()
    assert.deepEqual(gets(), ['', '?filter=archived'])
    assert.deepEqual(urlCalls, [])
    assert.equal(here(), '/notifications?filter=unread')
  })

  test(`${fw.name}: bindings without setUrl: the history entry keeps Inertia’s state`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { gets } = await boot(fw, { setUrl: false })
    window.history.replaceState({ page: { component: 'Notifications' } }, '', '/notifications')
    const m = await mount(fw)
    await settle()
    await click(m.tab('unread'))
    await settle()
    assert.deepEqual(gets(), ['', '?filter=unread'])
    assert.equal(here(), '/notifications?filter=unread')
    assert.deepEqual(window.history.state, { page: { component: 'Notifications' } })
  })

  test(`${fw.name}: day headings: Today, Yesterday and the date, each naming its list; J/K cross them`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    later(freezeNow(NOON))
    await boot(fw, {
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
    const m = await mount(fw, { timeZone: 'UTC', locale: 'en-US' })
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
    assert.deepEqual(
      [...m.page().querySelectorAll('[data-inbox-day]')].map((d) =>
        d.getAttribute('data-inbox-day')
      ),
      ['2026-12-02', '2026-12-01', '2026-11-20']
    )
    m.itemEl(ID0).focus()
    await key(m.itemEl(ID0), 'j')
    assert.strictEqual(document.activeElement, m.itemEl(ID1))
    await key(m.itemEl(ID1), 'j')
    assert.strictEqual(document.activeElement, m.itemEl(ID2))
    await key(m.itemEl(ID2), 'k')
    assert.strictEqual(document.activeElement, m.itemEl(ID1))

    // In another time zone, the days move.
    await m.view.update({ timeZone: 'Pacific/Kiritimati', locale: 'en-US' })
    assert.notDeepEqual(
      [...m.page().querySelectorAll('h2')].map((h) => h.textContent),
      ['Today', 'Yesterday', 'Friday, November 20']
    )
    // The classes of the days reach them.
    await m.view.update({
      timeZone: 'UTC',
      locale: 'en-US',
      classes: { day: 'my-day', dayHeading: 'my-heading' },
    })
    assert.lengthOf(m.page().querySelectorAll('.my-day'), 3)
    assert.include(m.page().querySelector('h2')!.className, 'my-heading')
    // Off: one list, no headings.
    await m.view.update({ groupByDay: false })
    assert.lengthOf(m.page().querySelectorAll('h2'), 0)
    assert.lengthOf(m.page().querySelectorAll('ul[data-inbox-list]'), 1)
  })

  test(`${fw.name}: "Load more" button: the next page; a failure keeps the rows, and retry loads it`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { gets } = await boot(fw, {
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        'fail',
        { items: [row(ID2)], nextCursor: null },
      ],
    })
    const m = await mount(fw, { loadMore: 'button' })
    await settle()
    assert.isNull(m.page().querySelector('[data-inbox-sentinel]'))
    const button = m.page().querySelector<HTMLElement>('[data-inbox-load-more]')!
    assert.equal(button.textContent, 'Load more')
    assert.isFalse(button.hasAttribute('aria-busy'))
    await click(button)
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
    await click(failed.querySelector('[data-inbox-retry]')!)
    await settle()
    assert.deepEqual(gets(), ['', '?cursor=c2', '?cursor=c2'])
    assert.lengthOf(m.items(), 2)
    assert.isNull(m.page().querySelector('[data-inbox-more-failed]'))
    assert.isNull(m.page().querySelector('[data-inbox-load-more]'))
  })

  test(`${fw.name}: "Load more" button: busy while the page loads; its label from the labels`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { bindings } = await boot(fw, { pages: [{ items: [row(ID1)], nextCursor: 'c2' }] })
    const m = await mount(fw, { loadMore: 'button', labels: { loadMore: 'Mais' } })
    await settle()
    const button = () => m.page().querySelector<HTMLElement>('[data-inbox-load-more]')!
    assert.equal(button().textContent, 'Mais')
    // The next page answers only once released: busy until then.
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    bindings.respond(async () => {
      await gate
      return ok({ items: [row(ID2)], nextCursor: null, counts: countsOf(5) })
    })
    await click(button())
    assert.equal(button().getAttribute('aria-busy'), 'true')
    assert.equal(button().getAttribute('aria-disabled'), 'true')
    release()
    await settle()
    assert.lengthOf(m.items(), 2)
    assert.isNull(m.page().querySelector('[data-inbox-load-more]'))
  })

  test(`${fw.name}: infinite scroll: the sentinel in the window (with the buffer) loads the next page`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { gets } = await boot(fw, {
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        { items: [row(ID2)], nextCursor: null },
      ],
    })
    const m = await mount(fw, { buffer: 400 })
    await settle()
    const sentinel = m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    assert.equal(sentinel.getAttribute('aria-hidden'), 'true')
    const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel))
    assert.lengthOf(watching, 1)
    // The window is the root.
    assert.isUndefined(watching[0].options.root)
    assert.equal(watching[0].options.rootMargin, '0px 0px 400px 0px')
    await fw.act(() => watching[0].show(sentinel))
    await settle()
    assert.deepEqual(gets(), ['', '?cursor=c2'])
    assert.lengthOf(m.items(), 2)
    assert.isNull(m.page().querySelector('[data-inbox-sentinel]'))
  })

  test(`${fw.name}: a new buffer or loadMore watches the sentinel again, or stops`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    await boot(fw, { pages: [{ items: [row(ID1)], nextCursor: 'c2' }] })
    const m = await mount(fw, { buffer: 400 })
    await settle()
    const watching = () => {
      const sentinel = m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')
      return FakeObserver.instances.filter((o) => sentinel && o.observed.has(sentinel))
    }
    await m.view.update({ buffer: 100 })
    assert.lengthOf(watching(), 1)
    assert.equal(watching()[0].options.rootMargin, '0px 0px 100px 0px')
    const sentinel = m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    await m.view.update({ buffer: 100, loadMore: 'button' })
    assert.isNull(m.page().querySelector('[data-inbox-sentinel]'))
    assert.isFalse(FakeObserver.instances.some((o) => o.observed.has(sentinel)))
    assert.isNotNull(m.page().querySelector('[data-inbox-load-more]'))
  })

  test(`${fw.name}: batch selection on the page: a sticky bar, data-inbox-selecting, focus back to the list`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { posts } = await boot(fw)
    const m = await mount(fw)
    await settle()
    await click(m.itemEl(ID2).querySelector('[data-inbox-select]')!)
    const bar = m.page().querySelector<HTMLElement>('[data-inbox-selection]')!
    assert.isNotNull(bar)
    assert.include(bar.parentElement!.className, 'sticky bottom-[var(--inbox-sticky-bottom,0px)]')
    assert.isTrue(m.page().querySelector('[data-inbox-list]')!.hasAttribute('data-inbox-selecting'))
    // X toggles from the keyboard too.
    m.itemEl(ID1).focus()
    await key(m.itemEl(ID1), 'x')
    assert.include(bar.textContent!, '2 selected')
    await click(bar.querySelector('[data-inbox-batch="archive"]')!)
    await settle()
    assert.deepEqual(posts(), [`${BASE}/batch`])
    assert.isNull(m.page().querySelector('[data-inbox-selection]'))
    assert.isTrue(m.page().contains(document.activeElement))
  })

  test(`${fw.name}: arrivals while scrolled down wait behind "N new", which shows them, scrolls up and focuses`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { adapter } = await boot(fw, { items: { [ID0]: row(ID0, { title: 'Fresh' }) } })
    const m = await mount(fw)
    await settle()
    let top = -300
    m.page().getBoundingClientRect = () => ({ top }) as DOMRect
    const scrolls: number[] = []
    const original = window.scrollBy
    window.scrollBy = ((opts: ScrollToOptions) => {
      scrolls.push(opts.top!)
      top = 0
    }) as typeof window.scrollBy
    later(() => (window.scrollBy = original))
    await fw.act(() => fireEvent.scroll(window))
    await fw.act(nextFrame)
    assert.isTrue(view().holding)

    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    assert.notInclude(m.titles(), 'Fresh')
    const pill = m.page().querySelector<HTMLElement>('[data-inbox-show-new]')!
    assert.equal(pill.textContent, '1 new')
    // The row of the button sticks below the app's header on the page.
    assert.include(pill.parentElement!.className, 'sticky')

    await click(pill)
    await fw.act(nextFrame)
    assert.equal(m.titles()[0], 'Fresh')
    assert.deepEqual(scrolls, [-300])
    assert.strictEqual(document.activeElement, m.itemEl(ID0))

    // Back at the top: arrivals show at once.
    await fw.act(() => fireEvent.scroll(window))
    await fw.act(nextFrame)
    assert.isFalse(view().holding)
  })

  test(`${fw.name}: a failed action shows its message until dismissed, and leaving the page clears it`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { client } = await boot(fw, { failPosts: true })
    const m = await mount(fw)
    await settle()
    const banner = () => m.page().querySelector<HTMLElement>('[data-inbox-action-error]')
    m.itemEl(ID1).focus()
    await key(m.itemEl(ID1), 'u')
    await settle()
    assert.equal(banner()!.getAttribute('role'), 'alert')
    await click(banner()!.querySelector('button')!)
    assert.isNull(banner())
    await key(m.itemEl(ID1), 'u')
    await settle()
    assert.isNotNull(banner())
    // The page's banner is the feedback: no toast doubles it.
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 0)
    await m.view.unmount()
    assert.isNull(client.inbox.store.getSnapshot().actionError)
    // Gone with the page: the next failure has no list to show it, so a toast does.
    await fw.act(() => client.inbox.read(ID1))
    assert.deepEqual(
      client.toast.store.getSnapshot().toasts.map((t) => [t.type, t.title]),
      [['error', 'The notification could not be updated.']]
    )
  })

  test(`${fw.name}: a failure a toast already told is not repeated by the page that mounts after it`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { client } = await boot(fw, { failPosts: true })
    await fw.act(() => client.inbox.read(ID1))
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 1)
    const m = await mount(fw)
    await settle()
    assert.isNull(m.page().querySelector('[data-inbox-action-error]'))
    // A new failure, with the page on screen, is the banner's.
    m.itemEl(ID1).focus()
    await key(m.itemEl(ID1), 'u')
    await settle()
    assert.isNotNull(m.page().querySelector('[data-inbox-action-error]'))
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 1)
  })

  test(`${fw.name}: rows from an older server render, primed or fetched`, async ({ assert }) => {
    later(visitUrl('/notifications'))
    const stage2 = (id: string, title: string) => {
      const old: Partial<InboxItem> = row(id, { title })
      for (const field of ['actors', 'actorCount', 'total', 'muted', 'snoozedUntil'] as const) {
        delete old[field]
      }
      return old as InboxItem
    }
    await boot(fw, { pages: [{ items: [stage2(ID1, 'Fetched')], nextCursor: null }] })
    const m = await mount(fw, {
      initial: {
        filter: 'all',
        tab: null,
        category: null,
        notifications: { data: [stage2(ID1, 'One'), stage2(ID2, 'Two')] },
        nextCursor: null,
      },
    })
    await settle()
    await settle()
    assert.deepEqual(m.titles(), ['Fetched'])
  })

  test(`${fw.name}: Escape does nothing special on the page`, async ({ assert }) => {
    later(visitUrl('/notifications'))
    await boot(fw)
    const m = await mount(fw)
    await settle()
    m.itemEl(ID1).focus()
    let prevented = false
    const target = m.itemEl(ID1)
    await fw.act(() => {
      prevented = !fireEvent.keyDown(target, { key: 'Escape' })
    })
    assert.isFalse(prevented)
    assert.strictEqual(document.activeElement, target)
  })

  test(`${fw.name}: the page does not hold arrival toasts (as the reference)`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { adapter, client } = await boot(fw, {
      items: { [ID0]: row(ID0, { title: 'Fresh', toast: 'success' }) },
    })
    await mount(fw)
    await settle()
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    assert.deepEqual(
      client.toast.store.getSnapshot().toasts.map((t) => t.id),
      [ID0]
    )
  })

  // ---- where the rows come from (Inertia's page events) ------------------------

  /**
   * Inertia's order: the page renders first (the list mounts and primes the
   * rows it was given), and only then, in the same task, fires the page
   * event that tells where the page came from. `source: null` is a mount no
   * page event follows.
   */
  async function arrive(
    ctx: Booted,
    source: 'server' | 'history' | 'cached' | 'client' | null,
    initial: Record<string, unknown>,
    props: Partial<InboxSharedProp> = {}
  ) {
    const m = await mount(fw, { initial }, undefined, {
      after: () => {
        if (source !== null)
          ctx.bindings.emitPage({ inbox: { ...ctx.inboxProp, ...props } }, source)
      },
    })
    await settle()
    return m
  }

  /** Another page's event (the list is not there): the store only hears its source. */
  const elsewhere = (
    ctx: Booted,
    source: 'server' | 'history' | 'cached' | 'client',
    inbox: InboxSharedProp = { ...ctx.inboxProp }
  ) =>
    fw.act(async () => {
      ctx.bindings.emitPage({ inbox }, source)
      await tick()
    })

  test(`${fw.name}: (b) a visit the server answers: its rows at the page’s revision, no request, whatever came before`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { shared: { revision: 'r1' } })
    for (const before of ['server', 'history', 'cached', 'client'] as const) {
      await elsewhere(ctx, before)
      const at = ctx.gets().length
      const m = await arrive(ctx, 'server', pageRows())
      assert.lengthOf(ctx.gets(), at, before)
      assert.deepEqual(m.titles(), ['One', 'Two'])
      await m.view.unmount()
      await settle()
    }
    // The inbox moved while away: the page's rows are the server's latest.
    await fw.act(() => ctx.client.inbox.read(ID1))
    const at = ctx.gets().length
    await arrive(ctx, 'server', pageRows('r2'), { revision: 'r2' })
    assert.lengthOf(ctx.gets(), at)
  })

  test(`${fw.name}: (c) archived from the bell while away, then Back: one reload, the item gone`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, {
      shared: { revision: 'r1' },
      pages: [{ items: [row(ID2, { title: 'Two' })], nextCursor: null }],
    })
    let m = await arrive(ctx, 'server', pageRows())
    await m.view.unmount()
    await settle()
    await elsewhere(ctx, 'server')
    await fw.act(() => ctx.client.inbox.archive(ID1))
    // Back: the list renders with the history's rows, then `navigate` (history).
    let shown: unknown[] = []
    m = await mount(fw, { initial: pageRows() }, undefined, {
      after: () => {
        shown = [...document.querySelectorAll('[data-inbox-title]')].map((t) => t.textContent)
        ctx.bindings.emitPage({ inbox: { ...ctx.inboxProp } }, 'history')
      },
    })
    assert.deepEqual(shown, ['One', 'Two'])
    await settle()
    assert.deepEqual(ctx.gets(), [''])
    assert.deepEqual(m.titles(), ['Two'])
  })

  test(`${fw.name}: (d) Back with nothing changed: still exactly one reload`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { shared: { revision: 'r1' } })
    const m = await arrive(ctx, 'server', pageRows())
    await m.view.unmount()
    await settle()
    await arrive(ctx, 'history', pageRows())
    assert.deepEqual(ctx.gets(), [''])
    await settle()
    assert.deepEqual(ctx.gets(), [''])
  })

  test(`${fw.name}: (e) a page from the prefetch cache: one reload`, async ({ assert }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { shared: { revision: 'r1' } })
    await arrive(ctx, 'cached', pageRows())
    assert.deepEqual(ctx.gets(), [''])
  })

  test(`${fw.name}: a client-side visit that renders the list (router.push): one reload, even at the same revision`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { shared: { revision: 'r1' } })
    let m = await arrive(ctx, 'client', pageRows())
    assert.deepEqual(ctx.gets(), [''])
    await m.view.unmount()
    await settle()
    const inMemory = { ...ctx.inboxProp }
    await elsewhere(ctx, 'server', inMemory)
    m = await mount(fw, { initial: pageRows() }, undefined, {
      after: () => ctx.bindings.emitPage({ inbox: inMemory }, 'server'),
    })
    await settle()
    assert.deepEqual(ctx.gets(), ['', ''])
  })

  test(`${fw.name}: (f) the list’s own tab change (router.push): only the scope’s load`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { shared: { revision: 'r1' } })
    const inbox = { ...ctx.inboxProp }
    const m = await mount(fw, { initial: pageRows() }, undefined, {
      after: () => ctx.bindings.emitPage({ inbox }, 'server'),
    })
    await settle()
    await click(m.tab('unread'))
    await fw.act(() => ctx.bindings.emitPage({ inbox }, 'server'))
    await settle()
    assert.deepEqual(ctx.gets(), ['?filter=unread'])
  })

  test(`${fw.name}: (g) back and forward between two tabs while mounted: the scope loads only`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { shared: { revision: 'r1' } })
    const m = await arrive(ctx, 'server', pageRows())
    await click(m.tab('unread'))
    await settle()
    window.history.replaceState({ page: 'inertia' }, '', '/notifications')
    await fw.act(() => window.dispatchEvent(new PopStateEvent('popstate')))
    await fw.act(() => ctx.bindings.emitPage({ inbox: { ...ctx.inboxProp } }, 'history'))
    await settle()
    assert.deepEqual(ctx.gets(), ['?filter=unread', ''])
  })

  test(`${fw.name}: (h) a server event at another revision does not vouch for the rows: one reload`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { shared: { revision: 'r1' } })
    await arrive(ctx, 'server', pageRows('r1'), { revision: 'r2' })
    assert.deepEqual(ctx.gets(), [''])
  })

  test(`${fw.name}: (i) no page event at all (a list mounted later on its page): one reload, and a late event adds none`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, {
      shared: { revision: 'r1' },
      pages: [{ items: [row(ID2, { title: 'Two' })], nextCursor: null }],
    })
    // Shown at once, no request in the task of the mount.
    let shown: unknown[] = []
    let asked = -1
    const m = await mount(fw, { initial: pageRows() }, undefined, {
      after: () => {
        shown = [...document.querySelectorAll('[data-inbox-title]')].map((t) => t.textContent)
        asked = ctx.gets().length
      },
    })
    assert.deepEqual(shown, ['One', 'Two'])
    assert.equal(asked, 0)
    await settle()
    assert.deepEqual(ctx.gets(), [''])
    assert.deepEqual(m.titles(), ['Two'])
    await elsewhere(ctx, 'history')
    await elsewhere(ctx, 'server')
    await settle()
    assert.deepEqual(ctx.gets(), [''])
  })

  test(`${fw.name}: (k) another user signs in and lands on the list: their rows, no request`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { shared: { revision: 'r1' } })
    let m = await arrive(ctx, 'server', pageRows())
    await m.view.unmount()
    await settle()
    m = await arrive(ctx, 'server', pageRows('u2', ['Theirs', 'Also theirs']), {
      channel: 'notifications/users/2',
      revision: 'u2',
    })
    assert.deepEqual(ctx.gets(), [])
    assert.deepEqual(m.titles(), ['Theirs', 'Also theirs'])
  })

  test(`${fw.name}: (k) another user’s page that does not vouch for its rows, or a list kept mounted: one load, never empty and idle`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, {
      shared: { revision: 'r1' },
      pages: [{ items: [row(ID2, { title: 'Fresh' })], nextCursor: null }],
    })
    // Every state the list goes through: empty only while a load is on.
    const idleAndEmpty: unknown[] = []
    const store = ctx.client.inbox.view('page').store
    let off = () => {}
    const m = await mount(fw, { initial: pageRows(false) }, undefined, {
      after: () => {
        off = store.subscribe(() => {
          const s = store.getSnapshot()
          if (s.items.length === 0 && !s.loading) idleAndEmpty.push(s)
        })
        ctx.bindings.emitPage({
          inbox: { ...ctx.inboxProp, channel: 'notifications/users/2', revision: 'u2' },
        })
      },
    })
    await settle()
    assert.deepEqual(ctx.gets(), [''])
    assert.deepEqual(m.titles(), ['Fresh'])

    await fw.act(() =>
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

  test(`${fw.name}: (l) rows without a revision, outside the first page load: one reload`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { shared: { revision: 'r1' } })
    await arrive(ctx, 'server', pageRows(false))
    assert.deepEqual(ctx.gets(), [''])
  })

  test(`${fw.name}: a url with the cursor: the given rows are not the top, and the cursor leaves the url`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications?filter=unread&cursor=abc#top'))
    const { gets, urlCalls } = await boot(fw)
    const initial = {
      filter: 'unread' as const,
      tab: null,
      category: null,
      notifications: [row(ID0, { title: 'Middle page' })],
      nextCursor: 'c9',
      revision: null,
    }
    const m = await mount(fw, { initial })
    await settle()
    assert.notInclude(m.titles(), 'Middle page')
    assert.deepEqual(gets(), ['?filter=unread'])
    // Replaced without the cursor, the hash kept.
    assert.deepEqual(urlCalls, [['/notifications?filter=unread#top', true]])
  })

  test(`${fw.name}: pageName: the cursor parameter the links leave out and the given rows answer to`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications?filter=unread&page=abc&cursor=keep'))
    const { gets, urlCalls } = await boot(fw)
    const initial = {
      filter: 'unread' as const,
      tab: null,
      category: null,
      notifications: [row(ID0, { title: 'Middle page' })],
      nextCursor: 'c9',
      revision: null,
    }
    const m = await mount(fw, { initial, pageName: 'page' })
    await settle()
    assert.notInclude(m.titles(), 'Middle page')
    assert.deepEqual(gets(), ['?filter=unread'])
    assert.deepEqual(urlCalls, [['/notifications?cursor=keep&filter=unread', true]])
    assert.equal(m.tab('all').getAttribute('href'), '/notifications?cursor=keep')
  })

  test(`${fw.name}: the hash stays when a tab changes the url`, async ({ assert }) => {
    later(visitUrl('/notifications#list'))
    const { urlCalls } = await boot(fw)
    const m = await mount(fw)
    await settle()
    await click(m.tab('unread'))
    await settle()
    assert.deepEqual(urlCalls, [['/notifications?filter=unread#list', false]])
  })

  test(`${fw.name}: popstate to another page is that page’s: no load`, async ({ assert }) => {
    later(visitUrl('/notifications'))
    const { gets } = await boot(fw)
    await mount(fw)
    await settle()
    window.history.pushState({ page: 'inertia' }, '', '/dashboard?filter=unread')
    await fw.act(() => window.dispatchEvent(new PopStateEvent('popstate')))
    await settle()
    assert.deepEqual(gets(), [''])
  })

  test(`${fw.name}: the address bar wins again once it moved past the url this list wrote`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { setUrl: false })
    const m = await mount(fw)
    await settle()
    await click(m.tab('unread'))
    await settle()
    // An Inertia visit to the same page keeps this component (preserveState).
    window.history.replaceState({}, '', '/notifications?filter=archived&team=3')
    await revisit(ctx, m)
    assert.deepEqual(ctx.gets(), ['', '?filter=unread', '?filter=archived'])
    assert.equal(m.tab('all').getAttribute('href'), '/notifications?team=3')
  })

  test(`${fw.name}: a visit back to the address the list wrote from is the page’s, not the stale write`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw)
    const m = await mount(fw)
    await settle()
    await click(m.tab('unread'))
    await settle()
    assert.equal(here(), '/notifications?filter=unread')
    window.history.replaceState({}, '', '/notifications')
    await revisit(ctx, m)
    assert.deepEqual(ctx.gets(), ['', '?filter=unread', ''])
    assert.deepEqual(m.current(), ['all', 'category:'])
  })

  // A preserveState visit (or `router.reload()`)
  // that Inertia runs before it wrote the list's own address makes it drop
  // that write, so the address stays where it was. Once the write is over,
  // the list shows what the address says, and the tab works again.
  test(`${fw.name}: a write a newer visit superseded: the list follows the address, and the tab works again`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { setUrl: false })
    const dropped: Array<() => void> = []
    ctx.bindings.setUrl = (url, opts = {}) => {
      ctx.urlCalls.push([url, opts.replace === true])
      return new Promise<void>((resolve) => dropped.push(resolve))
    }
    const m = await mount(fw)
    await settle()
    await click(m.tab('unread'))
    await settle()
    assert.deepEqual(m.current(), ['unread', 'category:'])
    // The newer visit: its page (the same address) renders, then its event.
    await revisit(ctx, m)
    // Inertia drops the list's visit and calls its onFinish.
    await fw.act(() => dropped[0]())
    await settle()
    assert.equal(here(), '/notifications')
    assert.deepEqual(m.current(), ['all', 'category:'])
    assert.equal(view().filter, 'all')
    // Clicking Unread again writes the address again.
    await click(m.tab('unread'))
    await settle()
    assert.deepEqual(ctx.urlCalls, [
      ['/notifications?filter=unread', false],
      ['/notifications?filter=unread', false],
    ])
    assert.deepEqual(m.current(), ['unread', 'category:'])
  })

  // Another view makes a new controller while the
  // old one's write is pending; the old write settling keeps the new one's.
  test(`${fw.name}: a replaced controller’s write settling keeps the new controller’s pending write`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { setUrl: false })
    const pending: Array<() => void> = []
    ctx.bindings.setUrl = (url, opts = {}) => {
      ctx.urlCalls.push([url, opts.replace === true])
      return new Promise<void>((resolve) => pending.push(resolve))
    }
    const m = await mount(fw, { view: 'page' })
    await settle()
    await click(m.tab('unread'))
    await settle()
    await m.view.update({ view: 'other' })
    await settle()
    await click(m.tab('archived'))
    await settle()
    assert.deepEqual(m.current(), ['archived', 'category:'])
    const gets = ctx.gets().length
    await fw.act(() => pending[0]())
    await settle()
    assert.deepEqual(m.current(), ['archived', 'category:'])
    assert.equal(view('other').filter, 'archived')
    assert.lengthOf(ctx.gets(), gets)
  })

  test(`${fw.name}: a visit to the same page with other query params and its first page: the url’s scope`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw, { shared: { revision: 'r1' } })
    const m = await arrive(ctx, 'server', pageRows())
    assert.deepEqual(ctx.gets(), [])
    // Inertia's visit to ?filter=unread (preserveState): the address, the
    // page's new props, then the page event. The render of the new props
    // already reads the moved address (React at each render, Vue before
    // its update), before any page event.
    window.history.pushState({ page: 'inertia' }, '', '/notifications?filter=unread')
    await revisit(
      ctx,
      m,
      { initial: { ...pageRows(), filter: 'unread', notifications: { data: [row(ID0)] } } },
      () => assert.deepEqual(m.current(), ['unread', 'category:'])
    )
    assert.deepEqual(ctx.gets(), ['?filter=unread'])
    assert.deepEqual(m.current(), ['unread', 'category:'])
  })

  // React list behaviours no scenario drove on both frameworks.

  test(`${fw.name}: another view while mounted: a new controller loads the url’s scope there and follows back and forward`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const ctx = await boot(fw)
    const m = await mount(fw, { view: 'page' })
    await settle()
    assert.deepEqual(ctx.gets(), [''])
    await m.view.update({ view: 'other' })
    await settle()
    assert.deepEqual(ctx.gets(), ['', ''])
    assert.lengthOf(m.items(), 2)
    window.history.replaceState({}, '', '/notifications?filter=unread')
    await fw.act(() => window.dispatchEvent(new PopStateEvent('popstate')))
    await settle()
    assert.equal(ctx.gets().at(-1), '?filter=unread')
    assert.equal(view('other').filter, 'unread')
    assert.deepEqual(m.current(), ['unread', 'category:'])
  })

  test(`${fw.name}: group: false shows each item of a thread on its own row`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const thread = [row(ID1, { group: 'thread' }), row(ID2, { group: 'thread' })]
    await boot(fw, { pages: [{ items: thread, nextCursor: null }] })
    const grouped = await mount(fw)
    await settle()
    assert.lengthOf(grouped.items(), 1)
    assert.isNotNull(grouped.page().querySelector('[data-inbox-group-toggle]'))
    await grouped.view.update({ group: false })
    await settle()
    assert.lengthOf(grouped.items(), 2)
    assert.isNull(grouped.page().querySelector('[data-inbox-group-toggle]'))
  })

  test(`${fw.name}: the list’s snooze times reach its rows and its selection bar`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    await boot(fw, { shared: { allowedActions: [...ALLOWED, 'snooze', 'unsnooze'] } })
    const snooze = (now: Date) => [
      { key: 'soon', label: 'Soon', until: new Date(now.getTime() + 3_600_000) },
    ]
    const m = await mount(fw, { snooze })
    await settle()
    await click(m.itemEl(ID1).querySelector('[data-inbox-snooze]')!)
    assert.deepEqual(
      [...m.page().querySelectorAll('[data-inbox-snooze-option]')].map((option) =>
        option.getAttribute('data-inbox-snooze-option')
      ),
      ['soon']
    )
    await key(m.itemEl(ID1), 'Escape')
    await click(m.itemEl(ID2).querySelector('[data-inbox-select]')!)
    await click(m.page().querySelector('[data-inbox-batch="snooze"]')!)
    assert.deepEqual(
      [...m.page().querySelectorAll('[data-inbox-batch-snooze-option]')].map((option) =>
        option.getAttribute('data-inbox-batch-snooze-option')
      ),
      ['soon']
    )
  })

  test(`${fw.name}: the list’s icons and icon resolver reach its rows`, async ({ assert }) => {
    later(visitUrl('/notifications'))
    await boot(fw)
    const m = await mount(fw, {
      icons: { archive: 'ARCHIVE!' },
      iconResolver: (name: string) => (name === 'read' ? 'READ!' : undefined),
    })
    await settle()
    assert.include(
      m.itemEl(ID1).querySelector('[data-inbox-toggle-archive]')!.textContent,
      'ARCHIVE!'
    )
    assert.include(m.itemEl(ID1).querySelector('[data-inbox-toggle-read]')!.textContent, 'READ!')
  })

  test(`${fw.name}: the focused row leaves the page: the focus goes to the next row`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { posts } = await boot(fw)
    const m = await mount(fw)
    await settle()
    m.itemEl(ID1).focus()
    assert.strictEqual(document.activeElement, m.itemEl(ID1))
    await key(m.itemEl(ID1), 'e')
    await settle()
    assert.equal(posts().at(-1), `${BASE}/${ID1}/archive`)
    assert.lengthOf(m.items(), 1)
    assert.strictEqual(document.activeElement, m.itemEl(ID2))
  })

  test(`${fw.name}: one tab stop for the rows: the focused row and its controls`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    await boot(fw)
    const m = await mount(fw)
    await settle()
    // Out of the tab order: an explicit negative tabindex.
    const outside = (el: Element) => Number(el.getAttribute('tabindex') ?? '0') < 0
    const controls = (id: string) => [...m.itemEl(id).querySelectorAll('button, a[href], input')]
    assert.isFalse(outside(m.itemEl(ID1)))
    assert.isTrue(controls(ID1).length > 0 && !controls(ID1).some(outside))
    assert.isTrue(outside(m.itemEl(ID2)))
    assert.isTrue(controls(ID2).every(outside))

    await key(m.itemEl(ID1), 'j')
    await settle()
    assert.strictEqual(document.activeElement, m.itemEl(ID2))
    assert.isTrue(outside(m.itemEl(ID1)))
    assert.isTrue(controls(ID1).every(outside))
    assert.isFalse(outside(m.itemEl(ID2)))
    assert.isFalse(controls(ID2).some(outside))
  })

  test(`${fw.name}: two lists on one page: each its own view and scope; only the one with syncUrl writes the url`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { gets, urlCalls } = await boot(fw)
    const main = await mount(fw)
    const side = await mount(fw, { view: 'side', syncUrl: false })
    await settle()
    assert.deepEqual(gets(), ['', ''])
    await click(side.tab('unread'))
    await settle()
    assert.deepEqual(gets(), ['', '', '?filter=unread'])
    assert.deepEqual(side.current(), ['unread', 'category:'])
    assert.deepEqual(main.current(), ['all', 'category:'])
    assert.deepEqual(urlCalls, [])
    assert.equal(here(), '/notifications')
    await click(main.tab('archived'))
    await settle()
    assert.equal(here(), '/notifications?filter=archived')
    assert.deepEqual(side.current(), ['unread', 'category:'])
    assert.equal(view('side').filter, 'unread')
  })

  test(`${fw.name}: no inbox prop: the empty state, one warning, no request`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { gets, bindings } = await boot(fw, { hydrate: false })
    const warnings: unknown[][] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args)
    try {
      const m = await mount(fw)
      await fw.act(() => bindings.emitPage({}))
      await settle()
      assert.isNotNull(m.page().querySelector('[data-inbox-empty]'))
      assert.isNull(m.page().querySelector('[role="status"]'))
      assert.deepEqual(gets(), [])
      const ours = warnings.filter((w) => String(w[0]).includes('inbox prop missing'))
      assert.lengthOf(ours, 1)
      await fw.act(() => bindings.emitPage({ other: true }))
      await m.view.update({})
      await settle()
      assert.lengthOf(
        warnings.filter((w) => String(w[0]).includes('inbox prop missing')),
        1
      )
    } finally {
      console.warn = original
    }
  })

  test(`${fw.name}: a null inbox prop (signed out) is the empty state without the wiring warning`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { gets, bindings } = await boot(fw, { hydrate: false })
    const warnings: unknown[][] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args)
    try {
      const m = await mount(fw)
      await fw.act(() => bindings.emitPage({ inbox: null }))
      await settle()
      assert.isNotNull(m.page().querySelector('[data-inbox-empty]'))
      assert.isNull(m.page().querySelector('[role="status"]'))
      assert.deepEqual(gets(), [])
      assert.deepEqual(
        warnings.filter((w) => String(w[0]).includes('inbox prop')),
        []
      )
    } finally {
      console.warn = original
    }
  })

  // ---- what scrolls the list ------------------------------------------------------

  test(`${fw.name}: inside a layout that scrolls an element of its own, the list follows that element, not the window`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { adapter } = await boot(fw, { items: { [ID0]: row(ID0, { title: 'Fresh' }) } })
    const box = layout((el) => {
      el.style.overflowY = 'auto'
      el.style.height = '500px'
    })
    const m = await mount(fw, {}, undefined, { into: box })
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
    later(() => (window.scrollBy = original))

    top = 20
    await fw.act(() => fireEvent.scroll(box))
    await fw.act(nextFrame)
    assert.isTrue(view().holding)
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    assert.notInclude(m.titles(), 'Fresh')
    await click(m.page().querySelector<HTMLElement>('[data-inbox-show-new]')!)
    await fw.act(nextFrame)
    assert.equal(m.titles()[0], 'Fresh')
    assert.deepEqual(boxScrolls, [-44])
    assert.deepEqual(windowScrolls, [])
    await fw.act(() => fireEvent.scroll(box))
    await fw.act(nextFrame)
    assert.isFalse(view().holding)
  })

  test(`${fw.name}: inside a scrolling box, the next page loads as the end nears the box’s bottom`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    await boot(fw, {
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        { items: [row(ID2)], nextCursor: null },
      ],
    })
    // Before the list's effects: the box already overflows.
    const box = layout((el) => {
      el.style.overflowY = 'scroll'
      scrollable(el, 2000, 500)
    })
    const m = await mount(fw, { buffer: 400 }, undefined, { into: box })
    await settle()
    const sentinel = m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel))
    assert.lengthOf(watching, 1)
    assert.strictEqual(watching[0].options.root, box)
    assert.equal(watching[0].options.rootMargin, '0px 0px 400px 0px')
  })

  test(`${fw.name}: a wrapper that only hides horizontal overflow does not scroll: the window is used, the sentinel does not storm`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { gets, adapter } = await boot(fw, {
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        { items: [row(ID2)], nextCursor: 'c3' },
      ],
      items: { [ID0]: row(ID0, { title: 'Fresh' }) },
    })
    const wrapper = layout((el) => {
      el.style.overflowX = 'hidden'
      el.style.overflowY = 'auto'
      scrollable(el, 3000, 3000)
    })
    const m = await mount(fw, {}, undefined, { into: wrapper })
    await settle()
    const sentinel = m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel))
    assert.lengthOf(watching, 1)
    assert.isUndefined(watching[0].options.root)
    assert.deepEqual(gets(), [''])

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
    later(() => (window.scrollBy = original))
    wrapper.scrollBy = ((opts: ScrollToOptions) => {
      wrapperScrolls.push(opts.top!)
    }) as typeof wrapper.scrollBy
    await fw.act(() => fireEvent.scroll(document))
    await fw.act(nextFrame)
    assert.isTrue(view().holding)
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    await click(m.page().querySelector<HTMLElement>('[data-inbox-show-new]')!)
    assert.deepEqual(windowScrolls, [-300])
    assert.deepEqual(wrapperScrolls, [])
  })

  test(`${fw.name}: the scroller is found again when the layout changes: a box that starts to overflow takes over`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    await boot(fw, {
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        { items: [row(ID2)], nextCursor: 'c3' },
      ],
    })
    // One short page: the box does not overflow yet.
    const box = layout((el) => {
      el.style.overflowY = 'auto'
      scrollable(el, 300, 500)
    })
    const m = await mount(fw, {}, undefined, { into: box })
    await settle()
    const sentinel = () => m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    const watching = () => FakeObserver.instances.filter((o) => o.observed.has(sentinel()))
    assert.isUndefined(watching()[0].options.root)
    scrollable(box, 900, 500)
    await fw.act(() => watching()[0].show(sentinel()))
    await settle()
    assert.lengthOf(watching(), 1)
    assert.strictEqual(watching()[0].options.root, box)
    box.getBoundingClientRect = () => ({ top: 0 }) as DOMRect
    m.page().getBoundingClientRect = () => ({ top: -120 }) as DOMRect
    await fw.act(() => fireEvent.scroll(box))
    await fw.act(nextFrame)
    assert.isTrue(view().holding)
  })

  test(`${fw.name}: scrollRoot names the scroller and wins over what the list would find`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { adapter } = await boot(fw, {
      pages: [{ items: [row(ID1)], nextCursor: 'c2' }],
      items: { [ID0]: row(ID0, { title: 'Fresh' }) },
    })
    const outer = layout((el) => (el.id = 'shell'))
    const inner = document.createElement('div')
    inner.style.overflowY = 'auto'
    scrollable(inner, 2000, 500)
    outer.append(inner)
    const m = await mount(fw, { scrollRoot: () => outer }, undefined, { into: inner })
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
    await fw.act(() => fireEvent.scroll(outer))
    await fw.act(nextFrame)
    assert.isTrue(view().holding)
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    await click(m.page().querySelector<HTMLElement>('[data-inbox-show-new]')!)
    assert.deepEqual(scrolls, [-100])
  })

  test(`${fw.name}: scrollRoot returning null means the window, even inside a scrolling box`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    await boot(fw, { pages: [{ items: [row(ID1)], nextCursor: 'c2' }] })
    const box = layout((el) => {
      el.style.overflowY = 'auto'
      scrollable(el, 2000, 500)
    })
    const m = await mount(fw, { scrollRoot: () => null }, undefined, { into: box })
    await settle()
    const sentinel = m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel))
    assert.isUndefined(watching[0].options.root)
  })

  test(`${fw.name}: the hold ignores scrolls of unrelated boxes and checks once per frame`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    await boot(fw)
    let other!: HTMLDivElement
    const shell = layout((el) => {
      other = document.createElement('div')
      other.style.overflowY = 'auto'
      el.append(other)
    })
    const m = await mount(fw, {}, undefined, { into: shell })
    await settle()
    let measures = 0
    m.page().getBoundingClientRect = () => {
      measures++
      return { top: -300 } as DOMRect
    }
    await fw.act(() => fireEvent.scroll(other))
    await fw.act(nextFrame)
    assert.equal(measures, 0)
    assert.isFalse(view().holding)

    await fw.act(() => {
      for (let i = 0; i < 5; i++) fireEvent.scroll(window)
    })
    await fw.act(nextFrame)
    assert.equal(measures, 1)
    assert.isTrue(view().holding)
  })

  test(`${fw.name}: a background reload while three pages are loaded keeps the rows, the cursor and the sentinel`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const id = (n: number) => `0192f1c0-7a3b-7c1e-9d4f-${String(n).padStart(12, '0')}`
    const pageOf = (from: number) => ({
      items: [row(id(from)), row(id(from - 1)), row(id(from - 2))],
      nextCursor: id(from - 2),
    })
    const { gets, adapter, posts } = await boot(fw, {
      pages: [pageOf(29), pageOf(26), pageOf(23), pageOf(29)],
    })
    const m = await mount(fw)
    await settle()
    const sentinel = () => m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')!
    const show = async () => {
      const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel()))
      await fw.act(() => watching[0].show(sentinel()))
      await settle()
    }
    await show()
    await show()
    assert.lengthOf(m.items(), 9)
    const before = m.items()
    m.page().getBoundingClientRect = () => ({ top: -900 }) as DOMRect
    await fw.act(() => fireEvent.scroll(document))
    await fw.act(nextFrame)

    await click(m.itemEl(id(22)).querySelector('[data-inbox-toggle-read]')!)
    await settle()
    assert.lengthOf(posts(), 1)
    await fw.act(() => adapter.reconnect())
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
    for (const index of [3, 4, 5, 6, 7, 8]) assert.strictEqual(m.items()[index], before[index])
    assert.equal(m.itemEl(id(22)).getAttribute('data-read'), 'true')
  })

  test(`${fw.name}: infinite scroll: a next page that fails keeps every page; retry appends it`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { gets } = await boot(fw, {
      pages: [
        { items: [row(ID0)], nextCursor: 'c2' },
        { items: [row(ID1)], nextCursor: 'c3' },
        'fail',
        { items: [row(ID2)], nextCursor: null },
      ],
    })
    const m = await mount(fw)
    await settle()
    const sentinel = () => m.page().querySelector<HTMLElement>('[data-inbox-sentinel]')
    const show = async () => {
      const watching = FakeObserver.instances.filter((o) => o.observed.has(sentinel()!))
      await fw.act(() => watching[0].show(sentinel()!))
      await settle()
    }
    await show()
    await show()
    assert.deepEqual(gets(), ['', '?cursor=c2', '?cursor=c3'])
    assert.lengthOf(m.items(), 2)
    const failed = m.page().querySelector<HTMLElement>('[data-inbox-more-failed]')!
    assert.isNotNull(failed)
    assert.isNull(sentinel())
    assert.equal(view().nextCursor, 'c3')
    await click(failed.querySelector('[data-inbox-retry]')!)
    await settle()
    assert.deepEqual(gets(), ['', '?cursor=c2', '?cursor=c3', '?cursor=c3'])
    assert.lengthOf(m.items(), 3)
    assert.isNull(m.page().querySelector('[data-inbox-more-failed]'))
  })

  test(`${fw.name}: a resize that moves the list off the top holds arrivals too`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    await boot(fw)
    const m = await mount(fw)
    await settle()
    m.page().getBoundingClientRect = () => ({ top: -50 }) as DOMRect
    await fw.act(() => window.dispatchEvent(new Event('resize')))
    await fw.act(nextFrame)
    assert.isTrue(view().holding)
  })

  test(`${fw.name}: once hydrated, the days are in the browser’s zone, not the provider’s; the list’s own wins`, async ({
    assert,
  }) => {
    const zone = process.env.TZ
    process.env.TZ = 'UTC'
    later(() => {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    })
    later(visitUrl('/notifications'))
    later(freezeNow(NOON))
    const { inboxProp } = await boot(fw, {
      pages: [{ items: [row(ID1, { createdAt: '2026-12-01T23:30:00.000Z' })], nextCursor: null }],
    })
    const page = { url: '/notifications', props: { inbox: inboxProp } }
    const m = await mount(fw, { locale: 'en-US' }, { page, timeZone: 'Asia/Tokyo' })
    await settle()
    // 23:30 UTC on Dec 1: yesterday in the browser (UTC), today in Tokyo.
    assert.equal(m.page().querySelector('h2')!.textContent, 'Yesterday')
    await m.view.update({ locale: 'en-US', timeZone: 'Asia/Tokyo' })
    assert.equal(m.page().querySelector('h2')!.textContent, 'Today')
  })

  test(`${fw.name}: unmounting releases the view and stops listening to the window`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const { gets } = await boot(fw)
    const m = await mount(fw)
    await settle()
    await m.view.unmount()
    await settle()
    window.history.replaceState({}, '', '/notifications?filter=unread')
    await fw.act(() => window.dispatchEvent(new PopStateEvent('popstate')))
    await settle()
    assert.deepEqual(gets(), [''])
  })

  test(`${fw.name}: an announcement told in real time is listed and marked; withdrawn, it leaves`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    const GENERAL = 'notifications/announcements'
    const ann = row(ID0, { announcement: true, expiresAt: null, title: 'Maintenance' })
    const { adapter, client } = await boot(fw, {
      shared: { announcements: { channels: [GENERAL], spread: 0 } },
      items: { [ID0]: ann },
    })
    const { items, titles, itemEl, page } = await mount(fw)
    await settle()
    assert.deepEqual(titles(), ['Invoice 42 paid', 'Invoice 42 paid'])
    assert.isTrue(items().every((el) => !el.hasAttribute('data-announcement')))
    assert.notInclude(page().textContent, 'Announcement')

    await fw.act(async () => {
      adapter.emit(GENERAL, { event: 'announcement', id: ID0, action: 'published' })
      await tick()
      await tick()
    })
    await settle()
    assert.equal(items()[0].dataset.inboxId, ID0)
    assert.equal(itemEl(ID0).dataset.announcement, 'true')
    assert.include(itemEl(ID0).textContent, 'Announcement: Maintenance')
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 0)

    await fw.act(() => {
      adapter.emit(GENERAL, { event: 'announcement', id: ID0, action: 'withdrawn' })
    })
    assert.isNull(page().querySelector(`[data-inbox-id="${ID0}"]`))
    await settle()
  })

  test(`${fw.name}: labels and classes reach the page, its list and its days`, async ({
    assert,
  }) => {
    later(visitUrl('/notifications'))
    later(freezeNow(NOON))
    await boot(fw, { pages: [{ items: [], nextCursor: null }] })
    const m = await mount(fw, {
      labels: { empty: 'Nada aqui' },
      classes: { page: 'my-page' },
      maxCount: 3,
    })
    await settle()
    assert.include(m.page().className, 'my-page')
    assert.equal(m.page().querySelector('[data-inbox-empty] p')!.textContent, 'Nada aqui')
    // The unread tab's count (5) past `maxCount` (no fallback).
    assert.match(m.tab('unread').textContent!, /3\+$/)
  })

  // ---- server render and hydration ------------------------------------------------

  /** Hydrates `html`, then lets the effects run. */
  async function hydrated(html: string, props: Record<string, unknown>, provider?: ProviderProps) {
    const h = await fw.hydrate(html, 'NotificationList', props, provider)
    await settle()
    const container = () => document.querySelector<HTMLElement>('[data-inbox-page]')!.parentElement!
    const titles = () =>
      [...container().querySelectorAll('[data-inbox-title]')].map((t) => t.textContent)
    return { ...h, container, titles }
  }

  test(`${fw.name}: server: without a provider, All and Unread, the loading state, and no throw`, async ({
    assert,
  }) => {
    const html = await fw.renderToString('NotificationList', {})
    assert.include(html, 'data-inbox-tab="all"')
    assert.include(html, 'data-inbox-tab="unread"')
    assert.notInclude(html, 'data-inbox-tab="archived"')
    assert.include(html, 'role="status"')
  })

  test(`${fw.name}: server: every tab and chip from the page, the url’s current, as real links`, async ({
    assert,
  }) => {
    const url = '/notifications?filter=unread&category=billing&team=7'
    const { inboxProp } = await boot(fw)
    const html = await fw.renderToString(
      'NotificationList',
      {},
      { page: { url, props: { inbox: inboxProp } } }
    )
    for (const tab of ['all', 'unread', 'archived', 'urgent']) {
      assert.include(html, `data-inbox-tab="${tab}"`)
    }
    const doc = document.createElement('div')
    doc.innerHTML = html
    // (Vue writes an empty attribute bare: read the chips from the markup.)
    assert.deepEqual(
      [...doc.querySelectorAll('[data-inbox-category]')].map((c) =>
        c.getAttribute('data-inbox-category')
      ),
      ['', 'billing', 'security']
    )
    const link = (selector: string) => doc.querySelector(selector)!
    assert.equal(
      link('[data-inbox-tab="unread"]').getAttribute('href'),
      '/notifications?team=7&filter=unread&category=billing'
    )
    assert.equal(link('[data-inbox-tab="unread"]').getAttribute('aria-current'), 'page')
    assert.equal(link('[data-inbox-category="billing"]').getAttribute('aria-current'), 'page')
    assert.equal(
      link('[data-inbox-tab="urgent"]').getAttribute('href'),
      '/notifications?team=7&tab=urgent&category=billing'
    )
    assert.include(html, 'role="status"')
  })

  test(`${fw.name}: server: hydration matches, then the list loads once`, async ({ assert }) => {
    const url = '/notifications?filter=unread&category=billing'
    later(visitUrl(url))
    const { inboxProp, gets } = await boot(fw)
    const provider = { page: { url, props: { inbox: inboxProp } } }
    const html = await fw.renderToString('NotificationList', {}, provider)
    const h = await hydrated(html, {}, provider)
    assert.deepEqual(h.warnings, [])
    assert.deepEqual(gets(), ['?filter=unread&category=billing'])
    const current = [...h.container().querySelectorAll('[aria-current="page"]')].map(
      (el) => el.getAttribute('data-inbox-tab') ?? el.getAttribute('data-inbox-category')
    )
    assert.deepEqual(current, ['unread', 'billing'])
    h.unmount()
  })

  test(`${fw.name}: server: the first page from inbox.page(), rendered, hydrated, not loaded again`, async ({
    assert,
  }) => {
    const url = '/notifications?filter=unread'
    later(visitUrl(url))
    const { inboxProp, gets } = await boot(fw, {
      hydrate: false,
      shared: { counts: countsOf(2, 2, NOON) },
      pages: [{ items: [row(ID2)], nextCursor: 'c3' }],
    })
    const provider = { page: { url, props: { inbox: inboxProp } } }
    const props = {
      locale: 'en-US',
      initial: {
        filter: 'unread' as const,
        tab: null,
        category: null,
        notifications: {
          data: [row(ID1, { title: 'Server row', createdAt: '2026-12-02T11:00:00.000Z' })],
        },
        nextCursor: 'c2',
      },
    }
    const html = await fw.renderToString('NotificationList', props, provider)
    assert.include(html, 'Server row')
    // The server's time is the counts' `at`: an hour after the item, in UTC.
    assert.include(html, '1 hour ago')
    assert.include(html, '>Today<')
    assert.include(html, 'data-inbox-sentinel')
    const h = await hydrated(html, props, provider)
    assert.deepEqual(h.warnings, [])
    assert.deepEqual(gets(), [])
    assert.equal(view().nextCursor, 'c2')
    assert.include(h.container().textContent!, 'Server row')
    h.unmount()
  })

  test(`${fw.name}: server: a snoozed, muted row: the provider’s texts on the server, hydrated in another zone`, async ({
    assert,
  }) => {
    const url = '/notifications'
    later(visitUrl(url))
    const { inboxProp } = await boot(fw, {
      hydrate: false,
      shared: {
        counts: countsOf(1, 1, NOON),
        allowedActions: [...ALLOWED, 'snooze', 'unsnooze', 'mute', 'unmute'],
      },
    })
    const provider = {
      page: { url, props: { inbox: inboxProp } },
      labels: {
        inbox_snoozed_until: 'Adiada até {time}',
        inbox_muted: 'Conversa silenciada',
        inbox_unsnooze: 'Tirar da soneca',
      },
      locale: 'pt-BR',
      timeZone: 'UTC',
    }
    const props = {
      initial: {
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
      },
    }
    const html = await withZone('UTC', () => fw.renderToString('NotificationList', props, provider))
    assert.match(html, /Adiada até [^<]*15:00/)
    assert.include(html, 'Conversa silenciada')
    assert.include(html, 'aria-label="Tirar da soneca: Server row"')
    await withZone('Asia/Tokyo', async () => {
      const h = await hydrated(html, props, provider)
      assert.deepEqual(h.warnings, [])
      const until = h.container().querySelector('[data-inbox-snoozed-until]')
      assert.isNotNull(until)
      assert.match(until!.textContent!, /Adiada até .*3 de dez\. de 2099, 0?0:00/)
      assert.notMatch(until!.textContent!, /15:00/)
      h.unmount()
    })
  })

  /** A list page as the server rendered it for the first page load, hydrated in the browser. */
  async function firstLoad(revision?: string, late = false) {
    const url = '/notifications'
    later(visitUrl(url))
    const ctx = await boot(fw, {
      hydrate: late,
      shared: { revision: 'r1', counts: countsOf(2, 2, NOON) },
      pages: [{ items: [row(ID2, { title: 'Fresh' })], nextCursor: null }],
    })
    const provider = { page: { url, props: { inbox: ctx.inboxProp } } }
    const props = {
      locale: 'en-US',
      initial: {
        filter: 'all' as const,
        tab: null,
        category: null,
        notifications: { data: [row(ID1, { title: 'Server row' })] },
        nextCursor: null,
        ...(revision === undefined ? {} : { revision }),
      },
    }
    const html = await fw.renderToString('NotificationList', props, provider)
    const h = await hydrated(html, props, provider)
    return { ...ctx, h }
  }

  test(`${fw.name}: server: (a) the first page load: the hydrated rows, no request, before and after Inertia’s first event`, async ({
    assert,
  }) => {
    for (const revision of ['r1', undefined]) {
      const ctx = await firstLoad(revision)
      assert.deepEqual(ctx.h.warnings, [])
      await settle()
      assert.deepEqual(ctx.gets(), [])
      await fw.act(() => ctx.bindings.emitPage({ inbox: ctx.inboxProp }, 'server'))
      await settle()
      assert.deepEqual(ctx.gets(), [])
      assert.deepEqual(ctx.h.titles(), ['Server row'])
      ctx.h.unmount()
      getNotificationsClient()?.destroy()
    }
  })

  test(`${fw.name}: server: a list that hydrates after Inertia’s first page event (a lazy boundary): one reload`, async ({
    assert,
  }) => {
    const ctx = await firstLoad('r1', true)
    assert.deepEqual(ctx.h.warnings, [])
    assert.deepEqual(ctx.gets(), [''])
    assert.deepEqual(ctx.h.titles(), ['Fresh'])
    await settle()
    assert.deepEqual(ctx.gets(), [''])
    ctx.h.unmount()
  })

  test(`${fw.name}: server: a back/forward full load (Inertia reports the hydrated page as history): one reload`, async ({
    assert,
  }) => {
    const ctx = await firstLoad('r1')
    await fw.act(() => ctx.bindings.emitPage({ inbox: { ...ctx.inboxProp } }, 'history'))
    await settle()
    assert.deepEqual(ctx.gets(), [''])
    assert.deepEqual(ctx.h.titles(), ['Fresh'])
    ctx.h.unmount()
  })

  test(`${fw.name}: server: the provider hydrates a store Inertia has not fed yet: the tabs right after hydration`, async ({
    assert,
  }) => {
    const url = '/notifications'
    later(visitUrl(url))
    const { inboxProp, client } = await boot(fw, { hydrate: false })
    const provider = { page: { url, props: { inbox: inboxProp } } }
    const html = await fw.renderToString('NotificationList', {}, provider)
    const h = await hydrated(html, {}, provider)
    assert.deepEqual(h.warnings, [])
    assert.isTrue(client.inbox.store.getSnapshot().ready)
    assert.isNotNull(h.container().querySelector('[data-inbox-tab="urgent"]'))
    h.unmount()
  })

  test(`${fw.name}: server: without the store’s prop on the page: no tabs to wait for, no throw`, async ({
    assert,
  }) => {
    const html = await fw.renderToString(
      'NotificationList',
      {},
      { page: { url: '/notifications', props: {} } }
    )
    assert.include(html, 'data-inbox-empty')
  })

  test(`${fw.name}: server: a first page of another scope than the url’s is not taken`, async ({
    assert,
  }) => {
    const url = '/notifications?filter=unread'
    later(visitUrl(url))
    const { inboxProp, gets } = await boot(fw)
    const provider = { page: { url, props: { inbox: inboxProp } } }
    const props = {
      initial: {
        filter: 'all' as const,
        tab: null,
        category: null,
        notifications: { data: [row(ID0, { title: 'Wrong scope' })] },
      },
    }
    const html = await fw.renderToString('NotificationList', props, provider)
    assert.notInclude(html, 'Wrong scope')
    const h = await hydrated(html, props, provider)
    assert.deepEqual(h.warnings, [])
    assert.deepEqual(gets(), ['?filter=unread'])
    h.unmount()
  })

  test(`${fw.name}: server: the days in the provider's zone, then the browser's once hydrated`, async ({
    assert,
  }) => {
    const url = '/notifications'
    later(visitUrl(url))
    later(freezeNow(NOON))
    const { inboxProp } = await boot(fw, {
      hydrate: false,
      shared: { counts: countsOf(1, 1, NOON), revision: 'r1' },
    })
    const provider = { page: { url, props: { inbox: inboxProp } } }
    const props = {
      locale: 'en-US',
      initial: {
        filter: 'all' as const,
        tab: null,
        category: null,
        notifications: { data: [row(ID1, { createdAt: '2026-12-01T23:30:00.000Z' })] },
        nextCursor: null,
        revision: 'r1',
      },
    }
    // The server knows no zone: UTC, where 23:30 on Dec 1 is yesterday.
    const html = await withZone('UTC', () => fw.renderToString('NotificationList', props, provider))
    assert.include(html, '>Yesterday<')
    await withZone('Asia/Tokyo', async () => {
      const h = await hydrated(html, props, provider)
      assert.deepEqual(h.warnings, [])
      // Once hydrated, the browser's zone: Dec 2 in Tokyo, today.
      assert.equal(h.container().querySelector('h2')!.textContent, 'Today')
      h.unmount()
    })
  })
}

test.group('NotificationList parity', (group) => {
  let restore: Array<() => void> = []
  group.each.setup(() => {
    restore = [stubObserver()]
  })
  group.each.teardown(() => {
    try {
      cleanupFrameworks()
    } finally {
      getNotificationsClient()?.destroy()
      restore.reverse().forEach((fn) => fn())
    }
  })

  for (const fw of frameworks) scenarios(fw, () => restore)

  /** The page, as each framework draws it in one state. */
  async function drawn(state: (fw: Framework) => Promise<List>): Promise<string[]> {
    const markup: string[] = []
    for (const fw of frameworks) {
      const m = await state(fw)
      markup.push(markupOf(m.page()))
      cleanupFrameworks()
      getNotificationsClient()!.destroy()
    }
    return markup
  }
  const settled = (fw: Framework) => fw.act(() => tick().then(() => tick()))
  const PROPS = {
    timeZone: 'UTC',
    locale: 'en-US',
    classes: { page: 'my-page', list: 'my-list', day: 'my-day', dayHeading: 'my-heading' },
  }
  const at = (url: string) => restore.push(visitUrl(url))

  test('both frameworks render the same markup: the first page from the server', async ({
    assert,
  }) => {
    at('/notifications?filter=unread')
    restore.push(freezeNow(NOON))
    const markup: string[] = []
    for (const fw of frameworks) {
      const { inboxProp } = await boot(fw, {
        hydrate: false,
        shared: { counts: countsOf(2, 2, NOON) },
      })
      const props = {
        ...PROPS,
        initial: {
          filter: 'unread' as const,
          tab: null,
          category: null,
          notifications: { data: [row(ID1, { title: 'Server row' })] },
          nextCursor: 'c2',
        },
      }
      const html = await fw.renderToString('NotificationList', props, {
        page: { url: '/notifications?filter=unread', props: { inbox: inboxProp } },
      })
      const box = document.createElement('div')
      box.innerHTML = html
      markup.push(markupOf(box.querySelector('[data-inbox-page]')!))
      getNotificationsClient()!.destroy()
    }
    assert.include(markup[0], 'Server row')
    assert.equal(markup[1], markup[0])
  })

  test('both frameworks render the same markup: a filter chosen', async ({ assert }) => {
    at('/notifications')
    restore.push(freezeNow(NOON))
    const [react, vue] = await drawn(async (fw) => {
      await boot(fw)
      const m = await mount(fw, PROPS)
      await settled(fw)
      await fw.act(() => void fireEvent.click(m.tab('unread')))
      await settled(fw)
      await fw.act(() => void fireEvent.click(m.chip('billing')))
      await settled(fw)
      return m
    })
    assert.include(react, 'category=billing')
    assert.equal(vue, react)
  })

  test('both frameworks render the same markup: empty', async ({ assert }) => {
    at('/notifications')
    const [react, vue] = await drawn(async (fw) => {
      await boot(fw, { pages: [{ items: [], nextCursor: null }] })
      const m = await mount(fw, PROPS)
      await settled(fw)
      return m
    })
    assert.include(react, 'data-inbox-empty')
    assert.equal(vue, react)
  })

  test('both frameworks render the same markup: a failed load, a failed next page and a failed action', async ({
    assert,
  }) => {
    at('/notifications')
    const failedLoad = await drawn(async (fw) => {
      await boot(fw, { pages: ['fail'] })
      const m = await mount(fw, PROPS)
      await settled(fw)
      return m
    })
    assert.include(failedLoad[0], 'data-inbox-error')
    assert.equal(failedLoad[1], failedLoad[0])
    restore.push(freezeNow(NOON))
    const [react, vue] = await drawn(async (fw) => {
      const { client } = await boot(fw, {
        pages: [{ items: [row(ID1)], nextCursor: 'c2' }, 'fail'],
        failPosts: true,
      })
      const m = await mount(fw, { ...PROPS, loadMore: 'button' })
      await settled(fw)
      await fw.act(() => client.inbox.view('page').loadMore())
      await fw.act(() => client.inbox.read(ID1))
      await settled(fw)
      return m
    })
    assert.include(react, 'data-inbox-more-failed')
    assert.include(react, 'data-inbox-action-error')
    assert.equal(vue, react)
  })

  test('both frameworks render the same markup: selecting, with "N new" and "Load more"', async ({
    assert,
  }) => {
    at('/notifications')
    restore.push(freezeNow(NOON))
    const [react, vue] = await drawn(async (fw) => {
      const { adapter } = await boot(fw, {
        pages: [{ items: [row(ID1), row(ID2)], nextCursor: 'c2' }],
        items: { [ID0]: row(ID0, { title: 'Fresh' }) },
      })
      const m = await mount(fw, { ...PROPS, loadMore: 'button' })
      await settled(fw)
      await fw.act(() => void fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-select]')!))
      m.page().getBoundingClientRect = () => ({ top: -300 }) as DOMRect
      await fw.act(() => void fireEvent.scroll(window))
      await fw.act(nextFrame)
      await fw.act(() =>
        adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
      )
      await settled(fw)
      return m
    })
    assert.include(react, 'data-inbox-selection')
    assert.include(react, 'data-inbox-show-new')
    assert.include(react, 'data-inbox-load-more')
    assert.equal(vue, react)
  })

  test('both frameworks render the same markup: by day', async ({ assert }) => {
    at('/notifications')
    restore.push(freezeNow(NOON))
    const [react, vue] = await drawn(async (fw) => {
      await boot(fw, {
        pages: [
          {
            items: [
              row(ID0, { createdAt: '2026-12-02T09:00:00.000Z', title: 'A' }),
              row(ID1, { createdAt: '2026-12-01T09:00:00.000Z', title: 'B' }),
              row(ID2, { createdAt: '2026-11-20T09:00:00.000Z', title: 'C' }),
            ],
            nextCursor: 'c2',
          },
        ],
      })
      const m = await mount(fw, PROPS)
      await settled(fw)
      return m
    })
    assert.include(react, 'data-inbox-day="2026-11-20"')
    assert.include(react, 'data-inbox-sentinel')
    assert.equal(vue, react)
  })
})
