// Adapted from inertiaui/notifications (react/src/NotificationCenter.tsx behaviour, js/notificationCenterSlots.test.ts, docs/notification-center/component.md), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'

import {
  getNotificationsClient,
  initNotifications,
  type NotificationsPart,
} from '../../../src/client/core/init.ts'
import { refreshAfterLoss } from '../../../src/client/core/inbox_store.ts'
import { loadPanel as loadReactPanel } from '../../../src/client/react/notification_center.tsx'
import { loadPanel as loadVuePanel } from '../../../src/client/vue/notification_center.ts'
import { inboxTabId } from '../../../src/client/ui/inbox_header.ts'
import { icons as builtInIcons } from '../../../src/client/ui/icons.ts'
import { counts as countsPart } from '../../../src/client/parts/counts.ts'
import { inbox as inboxPart } from '../../../src/client/parts/inbox.ts'
import { item as itemPart } from '../../../src/client/parts/item.ts'
import { toasts as toastsPart } from '../../../src/client/parts/toasts.ts'
import type { InboxCounts, InboxItem, InboxSharedProp } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, type RecordedRequest, initAll, type AllOptions } from '../helpers.ts'
import { BASE, ID1, ID2, item, ok, prop, tick } from '../inbox_setup.ts'
import { cleanupFrameworks, frameworks, type Framework, type ProviderProps } from './driver.ts'
import { markupOf } from './dom.ts'

/**
 * `NotificationCenter` without render props (Vue's slots), run once per
 * framework through the driver: the scenarios of
 * `tests/client/react/notification_center.spec.tsx` that use none. React's
 * `onOpenChange` is Vue's `update:open` (`v-model:open`); React's
 * `onItemClick` and `onAction` are Vue's `item-click` and `action`, with the
 * same arguments.
 */

const CHANNEL = 'notifications/users/1'
const ID0 = '0192f1c0-7a3b-7c1e-9d4f-000000000009'

const row = (id: string, over: Partial<InboxItem> = {}) =>
  item(id, { group: null, toast: null, ...over })

const countsOf = (unread: number, unseen = unread, at = 1): InboxCounts => ({
  unread,
  unseen,
  at,
})

// ---- happy-dom stand-ins ------------------------------------------------------

const elementProto = Element.prototype as unknown as Record<string, unknown> & {
  matches(this: Element, selector: string): boolean
}

/** happy-dom has no Popover API: show/hide fire the toggle events and `:popover-open` follows them. */
function emulatePopover() {
  const open = new WeakSet<Element>()
  const element = HTMLElement.prototype as unknown as Record<string, unknown>
  const original = elementProto.matches
  const toggle = (target: HTMLElement, type: string, newState: string) =>
    target.dispatchEvent(Object.assign(new Event(type), { newState }))
  element.showPopover = function (this: HTMLElement) {
    if (!this.hasAttribute('popover') || !this.isConnected) {
      throw new DOMException('not a popover')
    }
    if (open.has(this)) return
    toggle(this, 'beforetoggle', 'open')
    open.add(this)
    toggle(this, 'toggle', 'open')
  }
  element.hidePopover = function (this: HTMLElement) {
    if (!open.has(this)) return
    toggle(this, 'beforetoggle', 'closed')
    open.delete(this)
    toggle(this, 'toggle', 'closed')
  }
  elementProto.matches = function (this: Element, selector: string) {
    if (selector === ':popover-open') return open.has(this)
    if (selector === ':modal') return false
    return original.call(this, selector)
  }
  return () => {
    elementProto.matches = original
    delete element.showPopover
    delete element.hidePopover
  }
}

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
  /** `observe:<id>` / `unobserve:<id>` of the rows, in order. */
  log: string[] = []
  observe(el: Element) {
    this.observed.add(el)
    this.log.push(`observe:${(el as HTMLElement).dataset.inboxId}`)
  }
  unobserve(el: Element) {
    this.observed.delete(el)
    this.log.push(`unobserve:${(el as HTMLElement).dataset.inboxId}`)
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
  /** Out of view, `above` or below the scroll root's viewport (0 to 500). */
  outside(el: Element, where: 'above' | 'below') {
    const top = where === 'above' ? -200 : 900
    this.callback([
      {
        target: el,
        isIntersecting: false,
        intersectionRatio: 0,
        boundingClientRect: { top, bottom: top + 60 } as DOMRectReadOnly,
        rootBounds: { top: 0, bottom: 500 } as DOMRectReadOnly,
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

// ---- the inbox --------------------------------------------------------------

type ListAnswer = { items: InboxItem[]; nextCursor: string | null } | 'fail' | Promise<unknown>

async function boot(
  fw: Framework,
  {
    shared = {},
    pages = [
      { items: [row(ID1), row(ID2, { readAt: '2026-12-01T10:01:00.000Z' })], nextCursor: null },
    ],
    items = {},
    init = {},
    parts,
  }: {
    shared?: Partial<InboxSharedProp>
    pages?: ListAnswer[]
    items?: Record<string, InboxItem>
    init?: AllOptions
    /** The parts to start instead of every part. */
    parts?: NotificationsPart[]
  } = {}
) {
  const bindings = fakeBindings()
  const c = shared.counts ?? countsOf(5)
  const queue = [...pages]
  bindings.respond(async (req: RecordedRequest) => {
    const path = req.url.split('?')[0]
    if (req.method === 'get' && path === BASE) {
      const answer = queue.length > 1 ? queue.shift()! : queue[0]
      if (answer === 'fail') return { status: 500, headers: {}, data: {} }
      if (answer instanceof Promise) return answer as never
      return ok({ ...answer, counts: c })
    }
    if (req.method === 'get' && items[path.slice(BASE.length + 1)]) {
      return ok({ item: items[path.slice(BASE.length + 1)] })
    }
    if (req.method === 'post' && path.endsWith('/fail'))
      return { status: 500, headers: {}, data: {} }
    if (req.method === 'post') {
      const action = path.split('/').at(-1)
      const ids = (req.data?.ids as string[] | undefined) ?? [path.split('/').at(-2)!]
      return ok({ change: { action, ids }, counts: c })
    }
    return { status: 404, headers: {}, data: {} }
  })
  const adapter = fakeAdapter()
  const client = parts
    ? (initNotifications(bindings, { parts }) as ReturnType<typeof initAll>)
    : initAll(bindings, { realtime: adapter, crossTab: false, ...init })
  await fw.act(() => {
    bindings.emitPage({ inbox: prop({ counts: c, channel: CHANNEL, ...shared }) })
  })
  const gets = () =>
    bindings.requests.filter((r) => r.method === 'get' && r.url.split('?')[0] === BASE)
  const posts = () => bindings.requests.filter((r) => r.method === 'post').map((r) => r.url)
  return { bindings, adapter, client, gets, posts }
}

/** The listeners in each framework's names and argument order, from neutral callbacks. */
function on(
  fw: Framework,
  listeners: {
    openChange?: (open: boolean) => void
    itemClick?: (item: InboxItem, event: MouseEvent) => void
    action?: (item: InboxItem, index: number, event: MouseEvent) => void
  }
): Record<string, unknown> {
  const props: Record<string, unknown> = {}
  if (listeners.openChange) {
    props[fw.name === 'react' ? 'onOpenChange' : 'onUpdate:open'] = listeners.openChange
  }
  if (listeners.itemClick) {
    const heard = listeners.itemClick
    props.onItemClick = (event: MouseEvent, it: InboxItem) => heard(it, event)
  }
  if (listeners.action) {
    const heard = listeners.action
    props.onAction = (event: MouseEvent, it: InboxItem, index: number) => heard(it, index, event)
  }
  return props
}

async function mount(fw: Framework, props: Record<string, unknown> = {}, provider?: ProviderProps) {
  const view = await fw.mount('NotificationCenter', props, provider)
  const bell = () => view.container.querySelector<HTMLElement>('[data-inbox-bell]')!
  const panel = () => document.querySelector<HTMLElement>('[data-inbox-panel]')!
  const scroller = () => panel().querySelector<HTMLElement>('[data-inbox-scroller]')!
  const items = () => [...panel().querySelectorAll<HTMLElement>('[data-inbox-item]')]
  const titles = () =>
    [...panel().querySelectorAll<HTMLElement>('[data-inbox-title]')].map((t) => t.textContent)
  const itemEl = (id: string) =>
    panel().querySelector<HTMLElement>(`[data-inbox-item][data-inbox-id="${id}"]`)!
  return { view, bell, panel, scroller, items, titles, itemEl }
}

type Center = Awaited<ReturnType<typeof mount>>

/** A direct child of `parent` (happy-dom has no `:scope`). */
const child = (parent: Element, selector: string) =>
  ([...parent.children].find((el) => el.matches(selector)) as HTMLElement | undefined) ?? null

function scenarios(fw: Framework, restore: () => Array<() => void>) {
  const settle = () => fw.act(() => tick().then(() => tick()))
  const openPanel = async (m: Center) => {
    await fw.act(() => m.panel().showPopover())
    await settle()
  }
  const closePanel = (m: Center) => fw.act(() => m.panel().hidePopover())
  const key = (target: HTMLElement, k: string) =>
    fw.act(() => void fireEvent.keyDown(target, { key: k }))
  const click = (target: Element, init?: MouseEventInit) =>
    fw.act(() => void fireEvent.click(target, init))
  const scrollFrame = (target: HTMLElement) =>
    fw.act(async () => {
      fireEvent.scroll(target)
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    })
  const store = (name: string) => getNotificationsClient()!.inbox!.view(name).store.getSnapshot()

  // ---- the bell -------------------------------------------------------------

  test(`${fw.name}: the bell: a popover trigger named after the count, with the badge`, async ({
    assert,
  }) => {
    await boot(fw)
    const m = await mount(fw)
    const bell = m.bell()
    assert.equal(bell.tagName, 'BUTTON')
    assert.equal(bell.getAttribute('type'), 'button')
    assert.equal(bell.getAttribute('aria-haspopup'), 'dialog')
    assert.equal(bell.getAttribute('aria-controls'), m.panel().id)
    assert.equal(bell.getAttribute('popovertarget'), m.panel().id)
    assert.equal(bell.getAttribute('aria-label'), 'Notifications, 5 new')
    // The controller owns aria-expanded.
    assert.equal(bell.getAttribute('aria-expanded'), 'false')
    const badge = bell.querySelector('[data-inbox-badge]')!
    assert.equal(badge.textContent, '5')
    assert.equal(badge.getAttribute('aria-hidden'), 'true')
  })

  test(`${fw.name}: the badge: "99+" above maxCount, a dot, none, and the unread count`, async ({
    assert,
  }) => {
    await boot(fw, { shared: { counts: countsOf(150, 120) } })
    const m = await mount(fw)
    assert.equal(m.bell().querySelector('[data-inbox-badge]')!.textContent, '99+')
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 99+ new')

    await m.view.update({ maxCount: 9, count: 'unread' })
    assert.equal(m.bell().querySelector('[data-inbox-badge]')!.textContent, '9+')

    await m.view.update({ badge: 'dot' })
    const dot = m.bell().querySelector('[data-inbox-badge]')!
    assert.equal(dot.textContent, '')
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 99+ new')

    await m.view.update({ badge: 'none' })
    assert.isNull(m.bell().querySelector('[data-inbox-badge]'))
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 99+ new')
  })

  test(`${fw.name}: no badge without unseen notifications`, async ({ assert }) => {
    await boot(fw, { shared: { counts: countsOf(3, 0) } })
    const m = await mount(fw)
    assert.isNull(m.bell().querySelector('[data-inbox-badge]'))
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications')
    await m.view.update({ count: 'unread' })
    assert.equal(m.bell().querySelector('[data-inbox-badge]')!.textContent, '3')
  })

  test(`${fw.name}: without the Popover API the bell is a link to href, or a harmless button`, async ({
    assert,
  }) => {
    // This scenario runs without the emulated Popover API.
    restore()[0]()
    restore()[0] = () => {}
    await boot(fw)
    const m = await mount(fw, { href: '/notifications' })
    assert.equal(m.bell().tagName, 'A')
    assert.equal(m.bell().getAttribute('href'), '/notifications')
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 5 new')
    assert.isNull(document.querySelector('[data-inbox-panel]'))

    await m.view.update({})
    assert.equal(m.bell().tagName, 'BUTTON')
    assert.equal(m.bell().getAttribute('aria-disabled'), 'true')
    assert.isNull(m.bell().getAttribute('popovertarget'))
  })

  // ---- the panel ------------------------------------------------------------

  test(`${fw.name}: the panel: a labelled popover dialog with one scroller, the tabpanel of the selected tab`, async ({
    assert,
  }) => {
    await boot(fw)
    const m = await mount(fw)
    const panel = m.panel()
    assert.equal(panel.getAttribute('popover'), 'auto')
    assert.equal(panel.getAttribute('role'), 'dialog')
    assert.equal(panel.tabIndex, -1)
    assert.isTrue(panel.classList.contains('notifications-inbox-panel'))
    const title = document.getElementById(panel.getAttribute('aria-labelledby')!)!
    assert.equal(title.textContent, 'Notifications')
    assert.lengthOf(panel.querySelectorAll('[data-inbox-scroller]'), 1)
    // Rendered into a host of its own, outside the component's tree.
    assert.isFalse(m.view.container.contains(panel))
    assert.equal((panel.parentElement as HTMLElement).style.display, 'contents')

    const scroller = m.scroller()
    assert.equal(scroller.getAttribute('role'), 'tabpanel')
    const tab = document.getElementById(scroller.getAttribute('aria-labelledby')!)!
    assert.equal(tab.dataset.inboxTab, 'all')
    assert.equal(tab.getAttribute('aria-controls'), scroller.id)

    await openPanel(m)
    await click(panel.querySelector('[data-inbox-tab="unread"]')!)
    await settle()
    assert.strictEqual(m.scroller(), scroller)
    assert.equal(
      document.getElementById(scroller.getAttribute('aria-labelledby')!)!.dataset.inboxTab,
      'unread'
    )
    const prefix = scroller.getAttribute('aria-labelledby')!.replace(/-unread$/, '')
    assert.equal(
      document.getElementById(inboxTabId(prefix, { filter: 'archived', tab: null }))!.dataset
        .inboxTab,
      'archived'
    )
  })

  test(`${fw.name}: opening loads the list once, reports the change, and keeps it on reopening`, async ({
    assert,
  }) => {
    const { gets } = await boot(fw)
    const changes: boolean[] = []
    const m = await mount(fw, on(fw, { openChange: (open) => changes.push(open) }))
    assert.lengthOf(gets(), 0)
    await openPanel(m)
    assert.lengthOf(gets(), 1)
    assert.deepEqual(changes, [true])
    assert.equal(m.bell().getAttribute('aria-expanded'), 'true')
    assert.deepEqual(m.titles(), ['Invoice 42 paid', 'Invoice 42 paid'])
    assert.lengthOf(m.items(), 2)

    await closePanel(m)
    await openPanel(m)
    assert.lengthOf(gets(), 1)
    assert.deepEqual(changes, [true, false, true])
  })

  test(`${fw.name}: the open prop opens and closes the panel`, async ({ assert }) => {
    const { gets } = await boot(fw)
    const m = await mount(fw, { open: true })
    await settle()
    assert.isTrue(m.panel().matches(':popover-open'))
    assert.lengthOf(gets(), 1)
    await m.view.update({ open: false })
    assert.isFalse(m.panel().matches(':popover-open'))
  })

  test(`${fw.name}: a center loaded later starts the inbox part and opens with its list`, async ({
    assert,
  }) => {
    // The deferred center of the docs: the first screen starts without the
    // lists, and the module that brings the center adds them.
    const { client, gets } = await boot(fw, { parts: [toastsPart(), countsPart(), itemPart()] })
    assert.isFalse(client.has('inbox'))
    client.use(inboxPart())
    client.use(inboxPart())
    const m = await mount(fw, { open: true })
    await settle()
    assert.isTrue(m.panel().matches(':popover-open'))
    assert.lengthOf(gets(), 1)
    assert.lengthOf(m.items(), 2)
  })

  test(`${fw.name}: Escape on the bell closes the open panel and stops there`, async ({
    assert,
  }) => {
    await boot(fw)
    const m = await mount(fw)
    await openPanel(m)
    let outer = 0
    const count = () => outer++
    document.addEventListener('keydown', count)
    try {
      await key(m.bell(), 'Escape')
    } finally {
      document.removeEventListener('keydown', count)
    }
    assert.isFalse(m.panel().matches(':popover-open'))
    assert.equal(outer, 0)
  })

  test(`${fw.name}: the placement places the open panel, and a new one places it again`, async ({
    assert,
  }) => {
    await boot(fw)
    const m = await mount(fw, { placement: 'top-start' })
    // Room on every side: a bell in the middle of the window, a small panel.
    const box = (left: number, top: number, width: number, height: number) => () =>
      ({
        left,
        top,
        width,
        height,
        x: left,
        y: top,
        right: left + width,
        bottom: top + height,
      }) as DOMRect
    m.bell().getBoundingClientRect = box(480, 380, 36, 36)
    m.panel().getBoundingClientRect = box(0, 0, 200, 150)
    await openPanel(m)
    assert.equal(m.panel().getAttribute('data-inbox-side'), 'top')
    await m.view.update({ placement: 'left-start' })
    assert.equal(m.panel().getAttribute('data-inbox-side'), 'left')
  })

  test(`${fw.name}: unmounting removes the host`, async ({ assert }) => {
    await boot(fw)
    const m = await mount(fw)
    await openPanel(m)
    assert.isNotNull(document.querySelector('[data-inbox-panel]'))
    await m.view.unmount()
    assert.isNull(document.querySelector('[data-inbox-panel]'))
  })

  test(`${fw.name}: the footer links to href, through an Inertia visit on a plain click`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw)
    const m = await mount(fw, { href: '/notifications' })
    const link = m.panel().querySelector<HTMLAnchorElement>('[data-inbox-view-all]')!
    assert.equal(link.getAttribute('href'), '/notifications')
    assert.equal(link.textContent, 'View all notifications')
    await click(link)
    assert.equal(bindings.visits.at(-1)?.url, '/notifications')
    const before = bindings.visits.length
    await click(link, { ctrlKey: true })
    assert.lengthOf(bindings.visits, before)
    await m.view.update({})
    assert.isNull(m.panel().querySelector('[data-inbox-view-all]'))
  })

  test(`${fw.name}: labels and classes`, async ({ assert }) => {
    await boot(fw)
    const m = await mount(fw, {
      labels: { bell: 'Inbox', bellNew: 'Inbox ({count})', title: 'Avisos', viewAll: 'Tudo' },
      classes: {
        bell: 'my-bell',
        badge: 'my-badge',
        panel: 'my-panel',
        list: 'my-list',
        footer: 'my-footer',
      },
      href: '/all',
    })
    assert.equal(m.bell().getAttribute('aria-label'), 'Inbox (5)')
    assert.isTrue(m.bell().classList.contains('my-bell'))
    assert.isTrue(m.bell().querySelector('[data-inbox-badge]')!.classList.contains('my-badge'))
    assert.isTrue(m.panel().classList.contains('my-panel'))
    assert.equal(
      document.getElementById(m.panel().getAttribute('aria-labelledby')!)!.textContent,
      'Avisos'
    )
    assert.equal(m.panel().querySelector('[data-inbox-view-all]')!.textContent, 'Tudo')
    assert.isTrue(m.panel().querySelector('[data-inbox-view-all]')!.classList.contains('my-footer'))
    await openPanel(m)
    assert.isTrue(m.panel().querySelector('[data-inbox-list]')!.classList.contains('my-list'))
  })

  test(`${fw.name}: the provider's texts and locale reach the bell and the panel`, async ({
    assert,
  }) => {
    await boot(fw)
    const m = await mount(
      fw,
      { href: '/all' },
      {
        page: null,
        labels: { inbox_bell_new: 'Avisos ({count})', inbox_view_all: 'Ver tudo' },
      }
    )
    assert.equal(m.bell().getAttribute('aria-label'), 'Avisos (5)')
    assert.equal(m.panel().querySelector('[data-inbox-view-all]')!.textContent, 'Ver tudo')
  })

  // ---- the list -------------------------------------------------------------

  test(`${fw.name}: the loading state, then the empty text of the tab`, async ({ assert }) => {
    let answer!: (value: unknown) => void
    const pending = new Promise((resolve) => (answer = resolve))
    await boot(fw, { pages: [pending, { items: [], nextCursor: null }] })
    const m = await mount(fw)
    await openPanel(m)
    const status = child(m.scroller(), '[role="status"]')!
    assert.isNotNull(status)
    assert.equal(status.textContent, 'Loading notifications…')
    assert.equal(m.scroller().getAttribute('aria-busy'), 'true')

    await fw.act(() => answer(ok({ items: [], nextCursor: null, counts: countsOf(0) })))
    await settle()
    const empty = child(m.scroller(), '[data-inbox-empty]')!
    assert.equal(empty.textContent, 'You have no notifications.')

    await click(m.panel().querySelector('[data-inbox-tab="unread"]')!)
    await settle()
    assert.equal(
      m.scroller().querySelector('[data-inbox-empty]')!.textContent,
      'You have no unread notifications.'
    )
    await click(m.panel().querySelector('[data-inbox-tab="archived"]')!)
    await settle()
    assert.equal(
      m.scroller().querySelector('[data-inbox-empty]')!.textContent,
      'You have no archived notifications.'
    )
  })

  test(`${fw.name}: a failed load shows the error, and "Try again" loads it again`, async ({
    assert,
  }) => {
    const { gets } = await boot(fw, { pages: ['fail', { items: [row(ID1)], nextCursor: null }] })
    const m = await mount(fw)
    await openPanel(m)
    const error = child(m.scroller(), '[data-inbox-error]')!
    assert.equal(
      error.querySelector('[role="alert"]')!.textContent,
      'The notifications could not be loaded.'
    )
    await click(error.querySelector('[data-inbox-retry]')!)
    await settle()
    assert.lengthOf(gets(), 2)
    assert.deepEqual(m.titles(), ['Invoice 42 paid'])
    assert.isNull(m.scroller().querySelector('[data-inbox-error]'))
  })

  test(`${fw.name}: the next page loads at the sentinel; when it fails, the loaded rows stay with a retry`, async ({
    assert,
  }) => {
    const { gets } = await boot(fw, {
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        'fail',
        { items: [row(ID2)], nextCursor: null },
      ],
    })
    const m = await mount(fw)
    await openPanel(m)
    const sentinel = m.scroller().querySelector('[aria-hidden="true"][data-inbox-sentinel]')!
    assert.isNotNull(sentinel)
    const end = FakeObserver.instances.find((o) => o.observed.has(sentinel))!
    assert.isDefined(end)
    assert.equal(end.options.root, m.scroller())
    await fw.act(() => end.show(sentinel))
    await settle()
    assert.include(gets().at(-1)!.url, 'cursor=c2')
    assert.lengthOf(m.items(), 1)
    const more = m.scroller().querySelector<HTMLElement>('[data-inbox-more-failed]')!
    assert.isNotNull(more)
    assert.isNull(m.scroller().querySelector('[data-inbox-sentinel]'))
    await click(more.querySelector('[data-inbox-retry]')!)
    await settle()
    assert.include(gets().at(-1)!.url, 'cursor=c2')
    assert.lengthOf(m.items(), 2)
    assert.isNull(m.scroller().querySelector('[data-inbox-more-failed]'))
  })

  test(`${fw.name}: a failed reload of a shown list shows the error in its place; "Try again" loads page one`, async ({
    assert,
  }) => {
    const { gets } = await boot(fw, {
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        'fail',
        { items: [row(ID1), row(ID2)], nextCursor: null },
      ],
    })
    const m = await mount(fw)
    await openPanel(m)
    await click(m.panel().querySelector('[data-inbox-tab="all"]')!)
    await settle()
    assert.isNull(m.scroller().querySelector('[data-inbox-more-failed]'))
    const error = child(m.scroller(), '[data-inbox-error]')!
    assert.isNotNull(error)
    await click(error.querySelector('[data-inbox-retry]')!)
    await settle()
    assert.notInclude(gets().at(-1)!.url, 'cursor')
    assert.lengthOf(m.items(), 2)
  })

  test(`${fw.name}: an item in view for a second is marked seen, through a tracker rooted at the scroller`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw)
    const m = await mount(fw)
    await openPanel(m)
    const tracker = FakeObserver.instances.find(
      (o) => o.options.root === m.scroller() && o.observed.has(m.itemEl(ID1))
    )
    assert.isDefined(tracker)
    assert.isTrue(tracker!.observed.has(m.itemEl(ID2)))
    assert.deepEqual(posts(), [])
    await fw.act(() => tracker!.show(m.itemEl(ID1)))
    await fw.act(() => tick(1300))
    assert.deepEqual(posts(), [`${BASE}/seen/items`])

    // Closing stops tracking.
    await closePanel(m)
    assert.equal(tracker!.observed.size, 0)
  })

  test(`${fw.name}: each row is watched once while it stays mounted, across re-renders`, async ({
    assert,
  }) => {
    const { adapter } = await boot(fw, { items: { [ID0]: row(ID0, { title: 'Fresh' }) } })
    const m = await mount(fw)
    await openPanel(m)
    const tracker = FakeObserver.instances.findLast((o) => o.observed.has(m.itemEl(ID1)))!
    assert.isDefined(tracker)
    const box = () => m.itemEl(ID1).querySelector<HTMLInputElement>('[data-inbox-select]')!
    await click(box())
    await click(box())
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    await click(box())
    await settle()
    const of = (id: string) => tracker.log.filter((entry) => entry.endsWith(`:${id}`))
    assert.deepEqual(of(ID1), [`observe:${ID1}`])
    assert.deepEqual(of(ID2), [`observe:${ID2}`])
    assert.deepEqual(of(ID0), [`observe:${ID0}`])
  })

  test(`${fw.name}: a removed row has its seen tracking stopped`, async ({ assert }) => {
    await boot(fw, {
      shared: { allowedActions: ['read', 'unread', 'archive', 'unarchive', 'delete'] },
    })
    const m = await mount(fw)
    await openPanel(m)
    const row1 = m.itemEl(ID1)
    const tracker = FakeObserver.instances.findLast((o) => o.observed.has(row1))!
    await click(row1.querySelector('[data-inbox-delete]')!)
    await settle()
    assert.isNull(m.panel().querySelector(`[data-inbox-id="${ID1}"]`))
    assert.include(tracker.log, `unobserve:${ID1}`)
    assert.isFalse(tracker.observed.has(row1))
  })

  test(`${fw.name}: arrivals while scrolled wait behind the "N new" button, which shows them and goes to the top`, async ({
    assert,
  }) => {
    const { adapter } = await boot(fw, { items: { [ID0]: row(ID0, { title: 'Fresh' }) } })
    const m = await mount(fw)
    await openPanel(m)
    const scroller = m.scroller()
    scroller.scrollTop = 200
    await fw.act(() => void fireEvent.scroll(scroller))
    assert.isTrue(store('center').holding)

    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    assert.notInclude(m.titles(), 'Fresh')
    const pill = m.scroller().querySelector<HTMLElement>('[data-inbox-show-new]')!
    assert.equal(pill.textContent, '1 new')
    assert.equal(pill.parentElement!.getAttribute('aria-live'), 'polite')

    await click(pill)
    await fw.act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))))
    assert.equal(m.titles()[0], 'Fresh')
    assert.equal(scroller.scrollTop, 0)
    assert.isNull(m.scroller().querySelector('[data-inbox-show-new]'))
    assert.strictEqual(document.activeElement, m.itemEl(ID0))
    assert.isFalse(store('center').holding)
  })

  test(`${fw.name}: another tab starts at the top and stops holding`, async ({ assert }) => {
    await boot(fw)
    const m = await mount(fw)
    await openPanel(m)
    m.scroller().scrollTop = 200
    await fw.act(() => void fireEvent.scroll(m.scroller()))
    assert.isTrue(store('center').holding)
    await click(m.panel().querySelector('[data-inbox-tab="unread"]')!)
    await settle()
    assert.equal(m.scroller().scrollTop, 0)
    assert.isFalse(store('center').holding)
  })

  test(`${fw.name}: closing the panel stops holding arrivals`, async ({ assert }) => {
    await boot(fw)
    const m = await mount(fw)
    await openPanel(m)
    m.scroller().scrollTop = 200
    await fw.act(() => void fireEvent.scroll(m.scroller()))
    assert.isTrue(store('center').holding)
    await closePanel(m)
    assert.isFalse(store('center').holding)
  })

  test(`${fw.name}: the open panel's clock runs while the page is visible and catches up when it shows`, async ({
    assert,
  }) => {
    let time = Date.parse('2026-12-01T11:00:00.000Z')
    const original = Date.now
    Date.now = () => time
    let hidden = false
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible'),
    })
    try {
      await boot(fw)
      const m = await mount(fw, { locale: 'en-US' })
      await openPanel(m)
      const shown = () => m.itemEl(ID1).querySelector('time')!.textContent
      assert.equal(shown(), '1 hour ago')
      await fw.act(() => {
        hidden = true
        document.dispatchEvent(new Event('visibilitychange'))
      })
      time += 2 * 3_600_000
      await fw.act(() => {
        hidden = false
        document.dispatchEvent(new Event('visibilitychange'))
      })
      assert.equal(shown(), '3 hours ago')
    } finally {
      Date.now = original
      Reflect.deleteProperty(document, 'visibilityState')
    }
  })

  // ---- failures ---------------------------------------------------------------

  test(`${fw.name}: a failed action shows its message above the list until dismissed`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw, {
      shared: { allowedActions: ['read', 'unread', 'archive', 'unarchive', 'delete'] },
    })
    const m = await mount(fw)
    await openPanel(m)
    bindings.respond(() => ({ status: 500, headers: {}, data: {} }))
    await click(m.itemEl(ID1).querySelector('[data-inbox-delete]')!)
    await settle()
    const banner = m.panel().querySelector<HTMLElement>('[data-inbox-action-error]')!
    assert.equal(banner.getAttribute('role'), 'alert')
    assert.include(banner.textContent, 'The notification could not be updated.')
    await click(banner.querySelector('button')!)
    assert.isNull(m.panel().querySelector('[data-inbox-action-error]'))
  })

  test(`${fw.name}: closing the panel clears the failed action's message (shared by every list)`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw)
    const m = await mount(fw)
    await openPanel(m)
    bindings.respond(() => ({ status: 500, headers: {}, data: {} }))
    await click(m.itemEl(ID1).querySelector('[data-inbox-delete]')!)
    await settle()
    assert.isNotNull(m.panel().querySelector('[data-inbox-action-error]'))
    await closePanel(m)
    assert.isNull(getNotificationsClient()!.inbox!.store.getSnapshot().actionError)
    assert.isNull(m.panel().querySelector('[data-inbox-action-error]'))
  })

  test(`${fw.name}: an action that fails with the panel closed raises a toast; the banner does not repeat it later`, async ({
    assert,
  }) => {
    const { client, bindings } = await boot(fw)
    const m = await mount(fw)
    const toasts = () =>
      client.toast.store
        .getSnapshot()
        .toasts.filter((t) => t.state !== 'closing')
        .map((t) => [t.type, t.title])
    bindings.respond(() => ({ status: 500, headers: {}, data: {} }))
    await fw.act(() => client.inbox.read(ID1))
    assert.deepEqual(toasts(), [['error', 'The notification could not be updated.']])
    await openPanel(m)
    assert.isNull(m.panel().querySelector('[data-inbox-action-error]'))
  })

  test(`${fw.name}: an action that fails while the panel is open shows the banner and no toast`, async ({
    assert,
  }) => {
    const { client, bindings } = await boot(fw)
    const m = await mount(fw)
    await openPanel(m)
    bindings.respond(() => ({ status: 500, headers: {}, data: {} }))
    await click(m.itemEl(ID1).querySelector('[data-inbox-delete]')!)
    await settle()
    assert.isNotNull(m.panel().querySelector('[data-inbox-action-error]'))
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 0)
    await closePanel(m)
    await fw.act(() => client.inbox.read(ID1))
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 1)
  })

  // ---- arrivals and toasts ----------------------------------------------------

  test(`${fw.name}: arrival toasts: none while the panel is open, and opening it closes them`, async ({
    assert,
  }) => {
    const { adapter, client } = await boot(fw, {
      items: { [ID0]: row(ID0, { title: 'Ping', toast: 'success' }) },
    })
    const toasts = () =>
      client.toast.store.getSnapshot().toasts.filter((t) => t.state !== 'closing')
    const m = await mount(fw)
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    assert.deepEqual(
      toasts().map((t) => t.id),
      [ID0]
    )
    await openPanel(m)
    assert.deepEqual(toasts(), [])
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 3) })
    )
    await settle()
    assert.deepEqual(toasts(), [])
    await closePanel(m)
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 4) })
    )
    await settle()
    assert.deepEqual(
      toasts().map((t) => t.id),
      [ID0]
    )
  })

  test(`${fw.name}: the panel tells the counts it is open; arrival toasts wait for it to close`, async ({
    assert,
  }) => {
    const { adapter, client } = await boot(fw, {
      items: { [ID0]: row(ID0, { title: 'Ping', toast: 'success' }) },
    })
    const panelOpen = () => client.counts!.store.getSnapshot().panelOpen
    const toasts = () =>
      client.toast.store.getSnapshot().toasts.filter((t) => t.state !== 'closing')
    const m = await mount(fw)
    assert.isFalse(panelOpen())

    await openPanel(m)
    assert.isTrue(panelOpen())
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    assert.deepEqual(toasts(), [])
    // The bell still follows the counts while the panel is open.
    assert.equal(m.bell().querySelector('[data-inbox-badge]')!.textContent, '6')

    await closePanel(m)
    assert.isFalse(panelOpen())
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(7, 7, 3) })
    )
    await settle()
    assert.deepEqual(
      toasts().map((t) => t.id),
      [ID0]
    )

    // Unmounted while open, the panel lets go.
    await openPanel(m)
    assert.isTrue(panelOpen())
    await m.view.unmount()
    assert.isFalse(panelOpen())
  })

  test(`${fw.name}: an arrival toast's action with a result completes the row in the panel`, async ({
    assert,
  }) => {
    const approve = {
      ...item(ID0).actions[0],
      label: 'Approve',
      url: '/approve',
      method: 'post' as const,
      result: 'Approved',
    }
    const { adapter, bindings, client } = await boot(fw, {
      items: { [ID0]: row(ID0, { title: 'Ping', toast: 'success', actions: [approve] }) },
    })
    const m = await mount(fw)
    await openPanel(m)
    await closePanel(m)
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    await fw.act(() => client.toast.runAction(ID0, 0))
    const visit = bindings.visits.at(-1)!
    assert.equal(visit.url, '/approve')
    await fw.act(() => {
      visit.onSuccess?.({ url: '/approve' } as never)
      visit.onFinish?.()
    })
    await settle()
    assert.equal(m.itemEl(ID0).querySelector('[data-inbox-result]')!.textContent, 'Approved')
  })

  test(`${fw.name}: while the toast runs the action, the panel row shows it busy and ignores clicks`, async ({
    assert,
  }) => {
    const approve = {
      ...item(ID0).actions[0],
      label: 'Approve',
      url: '/approve',
      method: 'post' as const,
      result: 'Approved',
    }
    const { adapter, bindings, client, posts } = await boot(fw, {
      items: { [ID0]: row(ID0, { title: 'Ping', toast: 'success', actions: [approve] }) },
    })
    const m = await mount(fw)
    await openPanel(m)
    await closePanel(m)
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    await fw.act(() => client.toast.runAction(ID0, 0))
    await openPanel(m)
    const button = m.itemEl(ID0).querySelector<HTMLElement>('[data-inbox-action="0"]')!
    assert.equal(button.getAttribute('aria-busy'), 'true')
    await click(button)
    assert.lengthOf(bindings.visits, 1)
    const visit = bindings.visits[0]
    await fw.act(() => {
      visit.onSuccess?.({ url: '/approve' } as never)
      visit.onFinish?.()
    })
    await settle()
    assert.deepEqual(
      posts().filter((p) => p.endsWith('/complete')),
      [`${BASE}/${ID0}/complete`]
    )
  })

  // ---- keyboard ---------------------------------------------------------------

  test(`${fw.name}: keyboard: J/K move, U and E run the visible controls, X selects, Enter opens, Escape closes`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw, {
      shared: { allowedActions: ['read', 'unread', 'archive', 'unarchive', 'delete'] },
    })
    const m = await mount(fw)
    await openPanel(m)
    const panel = m.panel()

    await key(panel, 'j')
    assert.strictEqual(document.activeElement, m.itemEl(ID1))
    await key(m.itemEl(ID1), 'j')
    assert.strictEqual(document.activeElement, m.itemEl(ID2))
    await key(m.itemEl(ID2), 'k')
    assert.strictEqual(document.activeElement, m.itemEl(ID1))

    await key(m.itemEl(ID1), 'u')
    await settle()
    assert.deepEqual(posts(), [`${BASE}/${ID1}/read`])
    await key(m.itemEl(ID2), 'u')
    await settle()
    assert.equal(posts().at(-1), `${BASE}/${ID2}/unread`)

    await key(m.itemEl(ID1), 'x')
    assert.isTrue(m.itemEl(ID1).querySelector<HTMLInputElement>('[data-inbox-select]')!.checked)
    assert.isTrue(panel.querySelector('[data-inbox-list]')!.hasAttribute('data-inbox-selecting'))
    assert.isNotNull(panel.querySelector('[data-inbox-selection]'))
    await key(m.itemEl(ID1), 'x')
    assert.isFalse(panel.querySelector('[data-inbox-list]')!.hasAttribute('data-inbox-selecting'))

    await key(m.itemEl(ID1), 'e')
    await settle()
    assert.equal(posts().at(-1), `${BASE}/${ID1}/archive`)

    const bindings = getNotificationsClient()!.bindings as ReturnType<typeof fakeBindings>
    await key(m.itemEl(ID2), 'Enter')
    assert.equal(bindings.visits.at(-1)?.url, '/invoices/42')

    let outer = 0
    const count = () => outer++
    document.addEventListener('keydown', count)
    try {
      await key(m.itemEl(ID2), 'Escape')
    } finally {
      document.removeEventListener('keydown', count)
    }
    assert.isFalse(panel.matches(':popover-open'))
    assert.strictEqual(document.activeElement, m.bell())
    assert.equal(outer, 0)
  })

  test(`${fw.name}: one tab stop for the rows: the focused row and its controls`, async ({
    assert,
  }) => {
    await boot(fw)
    const m = await mount(fw)
    await openPanel(m)
    await settle()
    const outside = (el: Element) => Number(el.getAttribute('tabindex') ?? '0') < 0
    const controls = (id: string) => [...m.itemEl(id).querySelectorAll('button, a[href], input')]
    assert.isFalse(outside(m.itemEl(ID1)))
    assert.isTrue(outside(m.itemEl(ID2)))
    assert.isTrue(controls(ID2).length > 0 && controls(ID2).every(outside))

    await key(m.panel(), 'j')
    await key(m.itemEl(ID1), 'j')
    assert.strictEqual(document.activeElement, m.itemEl(ID2))
    assert.isTrue(outside(m.itemEl(ID1)))
    assert.isTrue(controls(ID1).every(outside))
    assert.isFalse(outside(m.itemEl(ID2)))
    assert.isFalse(controls(ID2).some(outside))
  })

  test(`${fw.name}: keys never do what no control offers`, async ({ assert }) => {
    const { posts } = await boot(fw, { shared: { allowedActions: ['read'], selectable: false } })
    const m = await mount(fw)
    await openPanel(m)
    await key(m.itemEl(ID2), 'u')
    await key(m.itemEl(ID2), 'e')
    await key(m.itemEl(ID2), 'x')
    await settle()
    assert.deepEqual(posts(), [])
    assert.isNull(m.panel().querySelector('[data-inbox-selection]'))
    await key(m.itemEl(ID1), 'u')
    await settle()
    assert.deepEqual(posts(), [`${BASE}/${ID1}/read`])
  })

  test(`${fw.name}: H opens the snooze times of the focused row; Escape closes them, not the panel`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw)
    const m = await mount(fw)
    await openPanel(m)
    const panel = m.panel()
    await key(panel, 'j')
    await key(m.itemEl(ID1), 'h')
    const times = m.itemEl(ID1).querySelector<HTMLElement>('[data-inbox-snooze-options]')!
    assert.isNotNull(times)
    assert.isTrue(times.contains(document.activeElement))
    let outer = 0
    const count = () => outer++
    document.addEventListener('keydown', count)
    try {
      await key(document.activeElement as HTMLElement, 'Escape')
    } finally {
      document.removeEventListener('keydown', count)
    }
    assert.isTrue(panel.matches(':popover-open'))
    assert.equal(outer, 0)
    assert.isNull(m.itemEl(ID1).querySelector('[data-inbox-snooze-options]'))
    assert.strictEqual(document.activeElement, m.itemEl(ID1).querySelector('[data-inbox-snooze]'))
    await key(document.activeElement as HTMLElement, 'Escape')
    assert.isFalse(panel.matches(':popover-open'))
    assert.deepEqual(posts(), [])
  })

  test(`${fw.name}: choosing a snooze time snoozes the row; it leaves and focus moves on`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw)
    const m = await mount(fw)
    await openPanel(m)
    await key(m.panel(), 'j')
    await key(m.itemEl(ID1), 'h')
    await click(m.itemEl(ID1).querySelector('[data-inbox-snooze-option="tomorrow"]')!)
    await settle()
    assert.deepEqual(posts(), [`${BASE}/${ID1}/snooze`])
    assert.isNull(m.itemEl(ID1))
    assert.strictEqual(document.activeElement, m.itemEl(ID2))
  })

  test(`${fw.name}: the Snoozed tab: its empty text, H unsnoozes, no bulk actions`, async ({
    assert,
  }) => {
    const snoozed = row(ID1, { snoozedUntil: '2030-01-01T09:00:00.000Z' })
    const { posts } = await boot(fw, {
      pages: [
        { items: [row(ID2)], nextCursor: null },
        { items: [], nextCursor: null },
        { items: [snoozed], nextCursor: null },
      ],
    })
    const m = await mount(fw)
    await openPanel(m)
    assert.isNotNull(m.panel().querySelector('[data-inbox-read-all]'))
    assert.isNotNull(m.panel().querySelector('[data-inbox-menu-button]'))
    await click(m.panel().querySelector('[data-inbox-tab="snoozed"]')!)
    await settle()
    assert.equal(
      child(m.scroller(), '[data-inbox-empty]')!.textContent,
      'You have no snoozed notifications.'
    )
    assert.isNull(m.panel().querySelector('[data-inbox-read-all]'))
    assert.isNull(m.panel().querySelector('[data-inbox-menu-button]'))
    await fw.act(() => getNotificationsClient()!.inbox!.view('center').reload())
    await settle()
    assert.include(m.itemEl(ID1).textContent, 'Snoozed until')
    await key(m.itemEl(ID1), 'h')
    await settle()
    assert.isNull(m.panel().querySelector('[data-inbox-snooze-options]'))
    assert.deepEqual(posts(), [`${BASE}/${ID1}/unsnooze`])
  })

  test(`${fw.name}: the snooze prop gives the times of the rows and of the selection bar`, async ({
    assert,
  }) => {
    await boot(fw)
    const snooze = (at: Date) => [
      { key: 'hour', label: 'In an hour', until: new Date(at.getTime() + 3_600_000) },
    ]
    const m = await mount(fw, { snooze })
    await openPanel(m)
    await click(m.itemEl(ID1).querySelector('[data-inbox-snooze]')!)
    assert.deepEqual(
      [...m.panel().querySelectorAll('[data-inbox-snooze-option]')].map((el) =>
        el.getAttribute('data-inbox-snooze-option')
      ),
      ['hour']
    )
    await click(m.itemEl(ID2).querySelector('[data-inbox-select]')!)
    await click(m.panel().querySelector('[data-inbox-batch="snooze"]')!)
    assert.deepEqual(
      [...m.panel().querySelectorAll('[data-inbox-batch-snooze-option]')].map((el) =>
        el.getAttribute('data-inbox-batch-snooze-option')
      ),
      ['hour']
    )
  })

  test(`${fw.name}: a row replaced under a new id: focus moves on, its open times go with it`, async ({
    assert,
  }) => {
    const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000010'
    const { adapter } = await boot(fw, { items: { [NEW]: row(NEW, { title: 'Woke' }) } })
    const m = await mount(fw)
    await openPanel(m)
    await key(m.panel(), 'j')
    await key(m.itemEl(ID1), 'h')
    assert.isNotNull(m.panel().querySelector('[data-inbox-snooze-options]'))
    await fw.act(() =>
      adapter.emit(CHANNEL, { event: 'arrived', id: NEW, replaces: ID1, counts: countsOf(5) })
    )
    await settle()
    assert.isNull(m.itemEl(ID1))
    assert.isNull(m.panel().querySelector('[data-inbox-snooze-options]'))
    assert.isTrue(m.panel().matches(':popover-open'))
    assert.strictEqual(document.activeElement, m.itemEl(ID2))
    assert.deepEqual(m.titles().slice(0, 1), ['Woke'])
  })

  // ---- selection --------------------------------------------------------------

  test(`${fw.name}: the selection bar: a batch empties it and focus goes back to the list`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw, {
      shared: { allowedActions: ['read', 'unread', 'archive', 'unarchive', 'delete'] },
    })
    const m = await mount(fw)
    await openPanel(m)
    await click(m.itemEl(ID2).querySelector('[data-inbox-select]')!)
    const bar = m.panel().querySelector<HTMLElement>('[data-inbox-selection]')!
    await click(bar.querySelector('[data-inbox-batch="read"]')!)
    await settle()
    assert.deepEqual(posts(), [`${BASE}/batch`])
    assert.isNull(m.panel().querySelector('[data-inbox-selection]'))
    assert.isTrue(m.panel().contains(document.activeElement))
    assert.isNotNull(document.activeElement!.closest('[data-inbox-item]'))
  })

  test(`${fw.name}: closing the panel clears the selection`, async ({ assert }) => {
    await boot(fw)
    const m = await mount(fw)
    await openPanel(m)
    await click(m.itemEl(ID1).querySelector('[data-inbox-select]')!)
    assert.isNotNull(m.panel().querySelector('[data-inbox-selection]'))
    await closePanel(m)
    assert.isNull(m.panel().querySelector('[data-inbox-selection]'))
  })

  // ---- the item events ----------------------------------------------------------

  test(`${fw.name}: the item click and action listeners see the clicks first`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw)
    const clicks: string[] = []
    const m = await mount(
      fw,
      on(fw, {
        itemClick: (it, event) => {
          clicks.push(`item ${it.id}`)
          event.preventDefault()
        },
        action: (_it, index, event) => {
          clicks.push(`action ${index}`)
          event.preventDefault()
        },
      })
    )
    await openPanel(m)
    await click(m.itemEl(ID1).querySelector('[data-inbox-title]')!)
    await click(m.itemEl(ID1).querySelector('[data-inbox-action="1"]')!)
    assert.deepEqual(clicks, [`item ${ID1}`, 'action 1'])
    assert.lengthOf(bindings.visits, 0)
  })

  // ---- tail verification ------------------------------------------------------

  const verifyPages = (rest: ListAnswer[]) => {
    const first = { items: [row(ID0)], nextCursor: ID0 }
    return [first, { items: [row(ID1), row(ID2)], nextCursor: null }, first, ...rest]
  }
  const tailWatcher = (m: Center, id: string) =>
    FakeObserver.instances.find(
      (o) => o.options.threshold === undefined && o.observed.has(m.itemEl(id))
    )!

  test(`${fw.name}: the rows to verify are read again once the first of them is in view; a failure waits for a scroll`, async ({
    assert,
  }) => {
    const { client, gets } = await boot(fw, {
      pages: verifyPages(['fail', { items: [row(ID1, { title: 'Checked' })], nextCursor: null }]),
    })
    const m = await mount(fw)
    await openPanel(m)
    await fw.act(() => client.inbox.view('center').loadMore())
    await fw.act(() => refreshAfterLoss(client.inbox))
    await settle()
    assert.equal(store('center').verifyFrom, ID0)
    assert.isDefined(tailWatcher(m, ID1))
    const verifies = () => gets().filter((r) => r.url.includes('per_page=')).length
    assert.equal(verifies(), 0)
    await fw.act(() => tailWatcher(m, ID1).show(m.itemEl(ID1)))
    await settle()
    assert.equal(verifies(), 1)
    assert.equal(store('center').verifyFrom, ID0)
    await settle()
    assert.equal(verifies(), 1)
    await scrollFrame(m.scroller())
    await settle()
    assert.equal(verifies(), 2)
    assert.isNull(store('center').verifyFrom)
    assert.deepEqual(m.titles(), ['Invoice 42 paid', 'Checked'])
  })

  test(`${fw.name}: the first row to verify above the viewport starts the check; below it does not`, async ({
    assert,
  }) => {
    const { client, gets } = await boot(fw, {
      pages: verifyPages([{ items: [row(ID1, { title: 'Checked' }), row(ID2)], nextCursor: null }]),
    })
    const m = await mount(fw)
    await openPanel(m)
    await fw.act(() => client.inbox.view('center').loadMore())
    await fw.act(() => refreshAfterLoss(client.inbox))
    await settle()
    const verifies = () => gets().filter((r) => r.url.includes('per_page=')).length
    await fw.act(() => tailWatcher(m, ID1).outside(m.itemEl(ID1), 'below'))
    await settle()
    assert.equal(verifies(), 0)
    await fw.act(() => tailWatcher(m, ID1).outside(m.itemEl(ID1), 'above'))
    await settle()
    assert.equal(verifies(), 1)
    assert.isNull(store('center').verifyFrom)
    assert.include(m.titles(), 'Checked')
  })

  test(`${fw.name}: a jump past the first row to verify starts the check on that scroll`, async ({
    assert,
  }) => {
    const { client, gets } = await boot(fw, {
      pages: verifyPages([{ items: [row(ID1, { title: 'Checked' }), row(ID2)], nextCursor: null }]),
    })
    const m = await mount(fw)
    await openPanel(m)
    await fw.act(() => client.inbox.view('center').loadMore())
    await fw.act(() => refreshAfterLoss(client.inbox))
    await settle()
    const verifies = () => gets().filter((r) => r.url.includes('per_page=')).length
    await fw.act(() => tailWatcher(m, ID1).outside(m.itemEl(ID1), 'below'))
    await settle()
    assert.equal(verifies(), 0)
    m.itemEl(ID1).getBoundingClientRect = () => ({ top: 900, bottom: 960 }) as DOMRect
    m.scroller().getBoundingClientRect = () => ({ top: 0, bottom: 500 }) as DOMRect
    await scrollFrame(m.scroller())
    await settle()
    assert.equal(verifies(), 0)
    m.itemEl(ID1).getBoundingClientRect = () => ({ top: -300, bottom: -240 }) as DOMRect
    await scrollFrame(m.scroller())
    await settle()
    assert.equal(verifies(), 1)
    assert.isNull(store('center').verifyFrom)
    assert.include(m.titles(), 'Checked')
  })

  // Fails if the scroll frame's position
  // check trusts a row taken out of the document: its box is all zeros, "above" any
  // scroll root whose top is below the page's, and the check would start early.
  test(`${fw.name}: a row taken out of the document does not start the check on a scroll`, async ({
    assert,
  }) => {
    const { client, gets } = await boot(fw, {
      pages: verifyPages([{ items: [row(ID1, { title: 'Checked' }), row(ID2)], nextCursor: null }]),
    })
    const m = await mount(fw)
    await openPanel(m)
    await fw.act(() => client.inbox.view('center').loadMore())
    await fw.act(() => refreshAfterLoss(client.inbox))
    await settle()
    const watched = m.itemEl(ID1)
    const verifies = () => gets().filter((r) => r.url.includes('per_page=')).length
    await fw.act(() => tailWatcher(m, ID1).outside(watched, 'below'))
    await settle()
    m.scroller().getBoundingClientRect = () => ({ top: 100, bottom: 600 }) as DOMRect
    watched.getBoundingClientRect = () => ({ top: 0, bottom: 0 }) as DOMRect
    const placeholder = document.createComment('row')
    watched.replaceWith(placeholder)
    await scrollFrame(m.scroller())
    await settle()
    assert.equal(verifies(), 0)
    // Back where it was (the framework still owns it), so the unmount runs clean.
    placeholder.replaceWith(watched)
  })

  test(`${fw.name}: the first row to verify inside a collapsed group: its head row triggers the check`, async ({
    assert,
  }) => {
    const first = { items: [row(ID0, { group: 'thread' })], nextCursor: ID0 }
    const { client, gets } = await boot(fw, {
      pages: [
        first,
        { items: [row(ID1, { group: 'thread' }), row(ID2)], nextCursor: null },
        first,
        'fail',
        'fail',
        { items: [row(ID1, { group: 'thread' }), row(ID2)], nextCursor: null },
      ],
    })
    const m = await mount(fw)
    await openPanel(m)
    await fw.act(() => client.inbox.view('center').loadMore())
    await fw.act(() => refreshAfterLoss(client.inbox))
    await settle()
    assert.equal(store('center').verifyFrom, ID0)
    assert.isNull(m.itemEl(ID1))
    const watcher = tailWatcher(m, ID0)
    assert.isDefined(watcher)
    const verifies = () => gets().filter((r) => r.url.includes('per_page=')).length
    await fw.act(() => watcher.show(m.itemEl(ID0)))
    await settle()
    assert.equal(verifies(), 1)
    await scrollFrame(m.scroller())
    await settle()
    assert.equal(verifies(), 2)
    await settle()
    assert.equal(verifies(), 2)
    await scrollFrame(m.scroller())
    await settle()
    assert.equal(verifies(), 3)
    assert.isNull(store('center').verifyFrom)
  })

  // ---- views ------------------------------------------------------------------

  test(`${fw.name}: two bells with a view each keep their own tab, list and held arrivals`, async ({
    assert,
  }) => {
    const { gets } = await boot(fw)
    await mount(fw, { view: 'mobile' })
    await mount(fw)
    const [mobile, desktop] = [...document.querySelectorAll<HTMLElement>('[data-inbox-panel]')]
    await fw.act(() => mobile.showPopover())
    await settle()
    assert.isTrue(store('mobile').loaded)
    assert.isFalse(store('center').loaded)
    await click(mobile.querySelector('[data-inbox-tab="unread"]')!)
    await settle()
    assert.equal(store('mobile').filter, 'unread')
    assert.equal(store('center').filter, 'all')
    assert.equal(
      desktop.querySelector('[aria-selected="true"]')!.getAttribute('data-inbox-tab'),
      'all'
    )
    assert.deepEqual(
      gets().map((r) => r.url),
      [BASE, `${BASE}?filter=unread`]
    )
    getNotificationsClient()!.inbox!.view('mobile').holdArrivals(true)
    assert.isFalse(store('center').holding)
  })

  test(`${fw.name}: two bells on the same view share the list on purpose: one load, one tab`, async ({
    assert,
  }) => {
    const { gets } = await boot(fw)
    await mount(fw)
    await mount(fw)
    const [first, second] = [...document.querySelectorAll<HTMLElement>('[data-inbox-panel]')]
    await fw.act(() => first.showPopover())
    await settle()
    await click(first.querySelector('[data-inbox-tab="unread"]')!)
    await settle()
    assert.equal(
      second.querySelector('[aria-selected="true"]')!.getAttribute('data-inbox-tab'),
      'unread'
    )
    await fw.act(() => second.showPopover())
    await settle()
    assert.lengthOf(gets(), 2)
  })

  // ---- the pause ----------------------------------------------------------------

  const HOUR = 60 * 60 * 1000
  const pausedCounts = (pausedUntil: string | null): InboxCounts => ({
    ...countsOf(5),
    at: Date.now(),
    pausedUntil,
  })
  const iconPath = (bell: HTMLElement) => bell.querySelector('svg path')!.getAttribute('d')

  test(`${fw.name}: while paused the bell says so: its name, data-inbox-paused and the paused icon`, async ({
    assert,
  }) => {
    const until = new Date(Date.now() + HOUR).toISOString()
    const { bindings } = await boot(fw, {
      shared: { counts: pausedCounts(until), pause: { presets: [30] } },
    })
    const m = await mount(fw)
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 5 new, paused')
    assert.equal(m.bell().getAttribute('data-inbox-paused'), '')
    assert.equal(iconPath(m.bell()), builtInIcons.paused)

    await fw.act(() => {
      bindings.emitPage({
        inbox: prop({ counts: pausedCounts(null), channel: CHANNEL, pause: { presets: [30] } }),
      })
    })
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 5 new')
    assert.isFalse(m.bell().hasAttribute('data-inbox-paused'))
    assert.equal(iconPath(m.bell()), builtInIcons.bell)
  })

  test(`${fw.name}: the bell leaves its paused state on its own when the pause ends`, async ({
    assert,
  }) => {
    const until = new Date(Date.now() + 80).toISOString()
    await boot(fw, { shared: { counts: pausedCounts(until), pause: { presets: [30] } } })
    const m = await mount(fw)
    assert.isTrue(m.bell().hasAttribute('data-inbox-paused'))
    await fw.act(() => tick(150))
    assert.isFalse(m.bell().hasAttribute('data-inbox-paused'))
  })

  test(`${fw.name}: with pausing off, a pause in the counts changes nothing on the bell`, async ({
    assert,
  }) => {
    const until = new Date(Date.now() + HOUR).toISOString()
    await boot(fw, { shared: { counts: pausedCounts(until) } })
    const m = await mount(fw)
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 5 new')
    assert.isFalse(m.bell().hasAttribute('data-inbox-paused'))
    assert.equal(iconPath(m.bell()), builtInIcons.bell)
  })

  test(`${fw.name}: bellPaused from the labels prop, or the provider`, async ({ assert }) => {
    const until = new Date(Date.now() + HOUR).toISOString()
    const shared = { counts: pausedCounts(until), pause: { presets: [30] } }
    await boot(fw, { shared })
    const m = await mount(fw, { labels: { bellPaused: '{label} (em pausa)' } })
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 5 new (em pausa)')
    await m.view.unmount()

    const other = await mount(
      fw,
      {},
      {
        page: { url: '/', props: { inbox: prop({ ...shared, channel: CHANNEL }) } },
        labels: { inbox_bell_paused: '{label} — pausado' },
      }
    )
    assert.equal(other.bell().getAttribute('aria-label'), 'Notifications, 5 new — pausado')
  })

  test(`${fw.name}: the open panel shows the paused line and the pause in its menu`, async ({
    assert,
  }) => {
    const until = new Date(Date.now() + HOUR).toISOString()
    await boot(fw, { shared: { counts: pausedCounts(until), pause: { presets: [30] } } })
    const m = await mount(fw)
    await openPanel(m)
    assert.isNotNull(m.panel().querySelector('[data-inbox-paused-until]'))
    assert.isNotNull(m.panel().querySelector('[aria-live="polite"][data-inbox-pause-announcer]'))
    await click(m.panel().querySelector<HTMLElement>('[data-inbox-menu-button]')!)
    assert.isNotNull(m.panel().querySelector('[data-inbox-pause-option="30"]'))
  })

  test(`${fw.name}: after a pause chosen by keyboard, one Escape closes the panel`, async ({
    assert,
  }) => {
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>
    const matches = elementProto.matches
    proto.getAnimations = () => []
    proto.animate = () => ({ finished: Promise.resolve(), cancel() {} })
    elementProto.matches = function (this: Element, selector: string) {
      if (selector === ':focus-visible') return this === document.activeElement
      return matches.call(this, selector)
    }
    restore().push(() => {
      cleanupFrameworks()
      elementProto.matches = matches
      delete proto.getAnimations
      delete proto.animate
    })
    await boot(fw, { shared: { counts: pausedCounts(null), pause: { presets: [30] } } })
    const m = await mount(fw)
    await openPanel(m)
    const menuButton = m.panel().querySelector<HTMLElement>('[data-inbox-menu-button]')!
    menuButton.focus()
    await fw.act(() => void fireEvent.keyDown(menuButton, { key: 'ArrowDown' }))
    await settle()
    const option = m.panel().querySelector<HTMLElement>('[data-inbox-pause-option="30"]')!
    option.focus()
    await fw.act(async () => {
      fireEvent.keyDown(option, { key: 'Enter' })
      fireEvent.click(option)
      await tick(400)
    })
    assert.strictEqual(document.activeElement, menuButton)
    assert.isNull(document.querySelector('[role="tooltip"]'))
    await key(menuButton, 'Escape')
    await settle()
    assert.isFalse(m.panel().matches(':popover-open'))
  })

  // ---- the server ---------------------------------------------------------------

  test(`${fw.name}: the server renders the bell only, without a provider the empty state`, async ({
    assert,
  }) => {
    const html = await fw.renderToString('NotificationCenter', { href: '/all' })
    assert.include(html, 'data-inbox-bell')
    assert.include(html, 'aria-label="Notifications"')
    assert.notInclude(html, 'data-inbox-panel')
    assert.notInclude(html, 'data-inbox-badge')
  })

  test(`${fw.name}: without a provider the server and the first client render agree: the badge shows once hydrated`, async ({
    assert,
  }) => {
    await boot(fw)
    const html = await fw.renderToString('NotificationCenter', {})
    assert.include(html, 'aria-label="Notifications"')
    const run = await fw.hydrate(html, 'NotificationCenter', {})
    assert.deepEqual(run.warnings, [])
    const bell = document.querySelector<HTMLElement>('[data-inbox-bell]')!
    assert.equal(bell.querySelector('[data-inbox-badge]')!.textContent, '5')
    assert.equal(
      bell.getAttribute('aria-controls'),
      document.querySelector('[data-inbox-panel]')!.id
    )
    run.unmount()
  })

  test(`${fw.name}: under the provider the server renders the badge, and hydration matches`, async ({
    assert,
  }) => {
    await boot(fw)
    const page = { url: '/', props: { inbox: prop({ counts: countsOf(5), channel: CHANNEL }) } }
    const html = await fw.renderToString('NotificationCenter', {}, { page })
    assert.match(html, /data-inbox-badge[^>]*>5</)
    assert.include(html, 'aria-label="Notifications, 5 new"')
    const run = await fw.hydrate(html, 'NotificationCenter', {}, { page })
    assert.deepEqual(run.warnings, [])
    assert.equal(document.querySelector('[data-inbox-badge]')!.textContent, '5')
    run.unmount()
  })

  test(`${fw.name}: a pause that ended between the server render and hydration: no warning, then gone`, async ({
    assert,
  }) => {
    const at = Date.now()
    const counts: InboxCounts = {
      unread: 2,
      unseen: 2,
      at,
      pausedUntil: new Date(at + 40).toISOString(),
    }
    const inbox = prop({ counts, pause: { presets: [30] } })
    const page = { url: '/notifications', props: { inbox } }
    const bindings = fakeBindings()
    bindings.respond(() => ok({ items: [], nextCursor: null, counts }))
    const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
    await fw.act(() => bindings.emitPage({ inbox }))
    // The pause ends in the browser before the hydration.
    await fw.act(() => tick(80))
    assert.isNull(client.inbox.store.getSnapshot().pausedUntil)

    const html = await fw.renderToString('NotificationCenter', { href: '/n' }, { page })
    // React writes `data-inbox-paused=""`, Vue `data-inbox-paused`: the same attribute.
    assert.match(html, /data-inbox-paused(="")?[\s>]/)
    assert.include(html, 'aria-label="Notifications, 2 new, paused"')
    const run = await fw.hydrate(html, 'NotificationCenter', { href: '/n' }, { page })
    assert.deepEqual(run.warnings, [])
    const bell = document.querySelector<HTMLElement>('[data-inbox-bell]')!
    assert.isFalse(bell.hasAttribute('data-inbox-paused'))
    assert.equal(bell.getAttribute('aria-label'), 'Notifications, 2 new')
    run.unmount()
  })
}

test.group('NotificationCenter parity', (group) => {
  // The bell fetches its panel on first use: these tests start with it there.
  group.setup(async () => {
    await Promise.all([loadReactPanel(), loadVuePanel()])
  })
  let restore: Array<() => void> = []
  group.each.setup(() => {
    restore = [emulatePopover(), stubObserver()]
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

  // Fails if the driver's Vue server render lets a warning pass.
  test('the driver fails a Vue server render that warns', async ({ assert }) => {
    const vue = frameworks.find((fw) => fw.name === 'vue')!
    await assert.rejects(
      () => vue.renderToString('NotificationCenter', { maxCount: 'many' }),
      /server render ended with Vue warnings/
    )
  })

  // Fails if the markup check hides a checkbox checked in one
  // framework and not in the other (Vue writes `checked` as an attribute too, React not).
  test('the markup check sees a checkbox’s state, whoever wrote the attribute', ({ assert }) => {
    const draw = (checked: boolean, attribute: boolean) => {
      const el = document.createElement('div')
      const input = document.createElement('input')
      input.type = 'checkbox'
      if (attribute) input.setAttribute('checked', '')
      input.checked = checked
      el.append(input)
      return el
    }
    assert.equal(markupOf(draw(true, true)), markupOf(draw(true, false)))
    assert.notEqual(markupOf(draw(true, false)), markupOf(draw(false, false)))
    const half = draw(false, false)
    half.querySelector('input')!.indeterminate = true
    assert.notEqual(markupOf(half), markupOf(draw(false, false)))
  })

  /** The bell and the panel, as each framework draws them in one state. */
  async function drawn(state: (fw: Framework) => Promise<Center>): Promise<string[]> {
    const markup: string[] = []
    for (const fw of frameworks) {
      const m = await state(fw)
      markup.push(`${markupOf(m.view.container.firstElementChild!)}\n${markupOf(m.panel())}`)
      cleanupFrameworks()
      getNotificationsClient()!.destroy()
    }
    return markup
  }
  const opened = async (fw: Framework, m: Center) => {
    await fw.act(() => m.panel().showPopover())
    await fw.act(() => tick().then(() => tick()))
    return m
  }
  const PROPS = {
    href: '/all',
    classes: { bell: 'my-bell', panel: 'my-panel', list: 'my-list', footer: 'my-footer' },
  }

  // Fails if the two frameworks draw the closed center differently: the bell, its badge,
  // and the closed panel with its header, tabs and spinner.
  test('both frameworks render the same markup: closed', async ({ assert }) => {
    const [react, vue] = await drawn(async (fw) => {
      await boot(fw)
      return mount(fw, PROPS)
    })
    assert.equal(vue, react)
  })

  test('both frameworks render the same markup: open, with the items', async ({ assert }) => {
    const [react, vue] = await drawn(async (fw) => {
      await boot(fw)
      return opened(fw, await mount(fw, PROPS))
    })
    assert.equal(vue, react)
  })

  test('both frameworks render the same markup: open and empty', async ({ assert }) => {
    const [react, vue] = await drawn(async (fw) => {
      await boot(fw, { pages: [{ items: [], nextCursor: null }] })
      return opened(fw, await mount(fw, PROPS))
    })
    assert.equal(vue, react)
  })

  test('both frameworks render the same markup: a failed load and a failed action', async ({
    assert,
  }) => {
    const [react, vue] = await drawn(async (fw) => {
      const { bindings, client } = await boot(fw, {
        pages: [{ items: [row(ID1)], nextCursor: 'c2' }, 'fail'],
      })
      const m = await opened(fw, await mount(fw, PROPS))
      await fw.act(() => client.inbox.view('center').loadMore())
      bindings.respond(() => ({ status: 500, headers: {}, data: {} }))
      await fw.act(() => void fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-delete]')!))
      await fw.act(() => tick().then(() => tick()))
      return m
    })
    assert.include(react, 'data-inbox-more-failed')
    assert.include(react, 'data-inbox-action-error')
    assert.equal(vue, react)
  })

  test('both frameworks render the same markup: selecting, with the "N new" button', async ({
    assert,
  }) => {
    const [react, vue] = await drawn(async (fw) => {
      const { adapter } = await boot(fw, { items: { [ID0]: row(ID0, { title: 'Fresh' }) } })
      const m = await opened(fw, await mount(fw, PROPS))
      await fw.act(() => void fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-select]')!))
      m.scroller().scrollTop = 200
      await fw.act(() => void fireEvent.scroll(m.scroller()))
      await fw.act(() =>
        adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
      )
      await fw.act(() => tick().then(() => tick()))
      return m
    })
    assert.include(react, 'data-inbox-selection')
    assert.include(react, 'data-inbox-show-new')
    assert.equal(vue, react)
  })
})
