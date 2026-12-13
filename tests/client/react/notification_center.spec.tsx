// Adapted from inertiaui/notifications (react/src/NotificationCenter.tsx behaviour, js/notificationCenterSlots.test.ts, docs/notification-center/component.md), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { StrictMode, createRef } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import {
  NotificationCenter,
  NotificationItem,
  NotificationsProvider,
  inboxTabId,
  type NotificationCenterProps,
} from '../../../src/client/react/index.ts'
import { forgetPanel, loadPanel } from '../../../src/client/react/notification_center.tsx'
import * as panelModule from '../../../src/client/react/notification_center_panel.tsx'
import type { InboxCounts, InboxItem, InboxSharedProp } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, type RecordedRequest, initAll, type AllOptions } from '../helpers.ts'
import { refreshAfterLoss } from '../../../src/client/core/inbox_store.ts'
import { icons as builtInIcons } from '../../../src/client/ui/icons.ts'
import { BASE, ID1, ID2, item, ok, prop, tick } from '../inbox_setup.ts'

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

type ListAnswer = { items: InboxItem[]; nextCursor: string | null } | 'fail' | Promise<unknown>

async function boot({
  shared = {},
  pages = [
    { items: [row(ID1), row(ID2, { readAt: '2026-12-01T10:01:00.000Z' })], nextCursor: null },
  ],
  items = {},
  init = {},
}: {
  shared?: Partial<InboxSharedProp>
  pages?: ListAnswer[]
  items?: Record<string, InboxItem>
  init?: AllOptions
} = {}) {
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
  const client = initAll(bindings, { realtime: adapter, crossTab: false, ...init })
  await act(async () => {
    bindings.emitPage({ inbox: prop({ counts: c, channel: CHANNEL, ...shared }) })
  })
  const gets = () =>
    bindings.requests.filter((r) => r.method === 'get' && r.url.split('?')[0] === BASE)
  const posts = () => bindings.requests.filter((r) => r.method === 'post').map((r) => r.url)
  return { bindings, adapter, client, gets, posts }
}

function mount(props: NotificationCenterProps = {}) {
  const view = render(<NotificationCenter {...props} />)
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

const settle = () =>
  act(async () => {
    await tick()
    await tick()
  })

async function openPanel(m: ReturnType<typeof mount>) {
  await act(async () => m.panel().showPopover())
  await settle()
}

/** A direct child of `parent` (happy-dom has no `:scope`). */
const child = (parent: Element, selector: string) =>
  ([...parent.children].find((el) => el.matches(selector)) as HTMLElement | undefined) ?? null

const key = (target: HTMLElement, k: string) =>
  act(async () => {
    fireEvent.keyDown(target, { key: k })
  })

test.group('NotificationCenter', (group) => {
  // The bell fetches its panel on first use: these tests start with it there.
  group.setup(async () => {
    await loadPanel()
  })
  let restore: Array<() => void> = []
  group.each.setup(() => {
    restore = [emulatePopover(), stubObserver()]
  })
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
    restore.forEach((fn) => fn())
  })

  test('puts the app’s class, attributes, handlers and ref on its root', async ({ assert }) => {
    await boot()
    const ref = createRef<HTMLDivElement>()
    const clicks: string[] = []
    const view = render(
      <NotificationCenter
        className="ml-2"
        data-test="x"
        id="bell"
        data-inbox="nope"
        onClick={() => clicks.push('app')}
        ref={ref}
      />
    )
    const root = view.container.firstElementChild as HTMLElement
    assert.strictEqual(ref.current, root)
    assert.equal(root.id, 'bell')
    assert.equal(root.dataset.test, 'x')
    assert.isTrue(root.classList.contains('ml-2'))
    assert.equal(root.getAttribute('data-inbox'), '')
    fireEvent.click(root.querySelector('[data-inbox-bell]')!)
    assert.deepEqual(clicks, ['app'])
    // The panel gets none of them.
    const panel = document.querySelector<HTMLElement>('[data-inbox-panel]')!
    assert.isFalse(panel.hasAttribute('data-test'))
    assert.lengthOf(document.querySelectorAll('[data-test]'), 1)
  })

  test('the bell: a popover trigger named after the count, with the badge', async ({ assert }) => {
    await boot()
    const m = mount()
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

  test('the badge: "99+" above maxCount, a dot, none, and the unread count', async ({ assert }) => {
    await boot({ shared: { counts: countsOf(150, 120) } })
    const m = mount()
    assert.equal(m.bell().querySelector('[data-inbox-badge]')!.textContent, '99+')
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 99+ new')

    m.view.rerender(<NotificationCenter maxCount={9} count="unread" />)
    assert.equal(m.bell().querySelector('[data-inbox-badge]')!.textContent, '9+')

    m.view.rerender(<NotificationCenter badge="dot" />)
    const dot = m.bell().querySelector('[data-inbox-badge]')!
    assert.equal(dot.textContent, '')
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 99+ new')

    m.view.rerender(<NotificationCenter badge="none" />)
    assert.isNull(m.bell().querySelector('[data-inbox-badge]'))
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 99+ new')
  })

  test('no badge without unseen notifications', async ({ assert }) => {
    await boot({ shared: { counts: countsOf(3, 0) } })
    const m = mount()
    assert.isNull(m.bell().querySelector('[data-inbox-badge]'))
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications')
    // Counting the unread ones instead.
    m.view.rerender(<NotificationCenter count="unread" />)
    assert.equal(m.bell().querySelector('[data-inbox-badge]')!.textContent, '3')
  })

  test('the panel: a labelled popover dialog with one scroller, the tabpanel of the selected tab', async ({
    assert,
  }) => {
    await boot()
    const m = mount()
    const panel = m.panel()
    assert.equal(panel.getAttribute('popover'), 'auto')
    assert.equal(panel.getAttribute('role'), 'dialog')
    assert.equal(panel.tabIndex, -1)
    assert.isTrue(panel.classList.contains('notifications-inbox-panel'))
    assert.isFalse(panel.classList.contains('flex'))
    const title = document.getElementById(panel.getAttribute('aria-labelledby')!)!
    assert.equal(title.textContent, 'Notifications')
    assert.lengthOf(panel.querySelectorAll('[data-inbox-scroller]'), 1)
    // Rendered by portal into a host of its own, outside the component's tree.
    assert.isFalse(m.view.container.contains(panel))
    assert.equal((panel.parentElement as HTMLElement).style.display, 'contents')

    const scroller = m.scroller()
    assert.equal(scroller.getAttribute('role'), 'tabpanel')
    const tab = document.getElementById(scroller.getAttribute('aria-labelledby')!)!
    assert.equal(tab.dataset.inboxTab, 'all')
    assert.equal(tab.getAttribute('aria-controls'), scroller.id)

    // The same scroller element on another tab, named by that tab.
    await openPanel(m)
    await act(async () => fireEvent.click(panel.querySelector('[data-inbox-tab="unread"]')!))
    await settle()
    assert.strictEqual(m.scroller(), scroller)
    assert.equal(
      document.getElementById(scroller.getAttribute('aria-labelledby')!)!.dataset.inboxTab,
      'unread'
    )
    // The id follows `inboxTabId(prefix, view)`, as the header names its tabs.
    const prefix = scroller.getAttribute('aria-labelledby')!.replace(/-unread$/, '')
    assert.equal(
      document.getElementById(inboxTabId(prefix, { filter: 'archived', tab: null }))!.dataset
        .inboxTab,
      'archived'
    )
  })

  test('opening loads the list once, reports the change, and keeps it on reopening', async ({
    assert,
  }) => {
    const { gets } = await boot()
    const changes: boolean[] = []
    const m = mount({ onOpenChange: (open) => changes.push(open) })
    // Nothing loads before the panel opens.
    assert.lengthOf(gets(), 0)
    await openPanel(m)
    assert.lengthOf(gets(), 1)
    assert.deepEqual(changes, [true])
    assert.equal(m.bell().getAttribute('aria-expanded'), 'true')
    assert.deepEqual(m.titles(), ['Invoice 42 paid', 'Invoice 42 paid'])
    assert.lengthOf(m.items(), 2)

    await act(async () => m.panel().hidePopover())
    await openPanel(m)
    assert.lengthOf(gets(), 1)
    assert.deepEqual(changes, [true, false, true])
  })

  test('an item in view for a second is marked seen, through a tracker rooted at the scroller', async ({
    assert,
  }) => {
    const { posts } = await boot()
    const m = mount()
    await openPanel(m)
    const tracker = FakeObserver.instances.find(
      (o) => o.options.root === m.scroller() && o.observed.has(m.itemEl(ID1))
    )
    assert.isDefined(tracker)
    // The read item ID2 is also unseen: both are observed.
    assert.isTrue(tracker!.observed.has(m.itemEl(ID2)))
    // Not every item when the panel opens.
    assert.deepEqual(posts(), [])
    await act(async () => tracker!.show(m.itemEl(ID1)))
    await act(async () => await tick(1300))
    assert.deepEqual(posts(), [`${BASE}/seen/items`])

    // Closing stops tracking.
    await act(async () => m.panel().hidePopover())
    assert.equal(tracker!.observed.size, 0)
  })

  test('each row is watched once while it stays mounted, in StrictMode and across re-renders', async ({
    assert,
  }) => {
    const { adapter } = await boot({ items: { [ID0]: row(ID0, { title: 'Fresh' }) } })
    render(
      <StrictMode>
        <NotificationCenter />
      </StrictMode>
    )
    const panel = document.querySelector<HTMLElement>('[data-inbox-panel]')!
    await act(async () => panel.showPopover())
    await settle()
    const rowOf = (id: string) =>
      panel.querySelector<HTMLElement>(`[data-inbox-item][data-inbox-id="${id}"]`)!
    const tracker = FakeObserver.instances.findLast((o) => o.observed.has(rowOf(ID1)))!
    assert.isDefined(tracker)

    // Re-renders: a selection on and off, a row that arrives while open.
    const box = () => rowOf(ID1).querySelector<HTMLInputElement>('[data-inbox-select]')!
    await act(async () => fireEvent.click(box()))
    await act(async () => fireEvent.click(box()))
    await act(async () =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    await act(async () => fireEvent.click(box()))
    await settle()

    const of = (id: string) => tracker.log.filter((entry) => entry.endsWith(`:${id}`))
    assert.deepEqual(of(ID1), [`observe:${ID1}`])
    assert.deepEqual(of(ID2), [`observe:${ID2}`])
    assert.deepEqual(of(ID0), [`observe:${ID0}`])
  })

  test('the loading state, then the empty text of the tab', async ({ assert }) => {
    let answer!: (value: unknown) => void
    const pending = new Promise((resolve) => (answer = resolve))
    await boot({ pages: [pending, { items: [], nextCursor: null }] })
    const m = mount()
    await openPanel(m)
    const status = child(m.scroller(), '[role="status"]')!
    assert.isNotNull(status)
    assert.equal(status.textContent, 'Loading notifications…')
    assert.equal(m.scroller().getAttribute('aria-busy'), 'true')

    await act(async () => answer(ok({ items: [], nextCursor: null, counts: countsOf(0) })))
    await settle()
    const empty = child(m.scroller(), '[data-inbox-empty]')!
    assert.equal(empty.textContent, 'You have no notifications.')

    await act(async () => fireEvent.click(m.panel().querySelector('[data-inbox-tab="unread"]')!))
    await settle()
    assert.equal(
      m.scroller().querySelector('[data-inbox-empty]')!.textContent,
      'You have no unread notifications.'
    )
    await act(async () => fireEvent.click(m.panel().querySelector('[data-inbox-tab="archived"]')!))
    await settle()
    assert.equal(
      m.scroller().querySelector('[data-inbox-empty]')!.textContent,
      'You have no archived notifications.'
    )
  })

  test('a failed load shows the error, and "Try again" loads it again', async ({ assert }) => {
    const { gets } = await boot({ pages: ['fail', { items: [row(ID1)], nextCursor: null }] })
    const m = mount()
    await openPanel(m)
    const error = child(m.scroller(), '[data-inbox-error]')!
    assert.equal(
      error.querySelector('[role="alert"]')!.textContent,
      'The notifications could not be loaded.'
    )
    await act(async () => fireEvent.click(error.querySelector('[data-inbox-retry]')!))
    await settle()
    assert.lengthOf(gets(), 2)
    assert.deepEqual(m.titles(), ['Invoice 42 paid'])
    assert.isNull(m.scroller().querySelector('[data-inbox-error]'))
  })

  test('the next page loads at the sentinel; when it fails, the loaded rows stay with a retry', async ({
    assert,
  }) => {
    const { gets } = await boot({
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        'fail',
        { items: [row(ID2)], nextCursor: null },
      ],
    })
    const m = mount()
    await openPanel(m)
    const sentinel = m.scroller().querySelector('[aria-hidden="true"][data-inbox-sentinel]')!
    assert.isNotNull(sentinel)
    const end = FakeObserver.instances.find((o) => o.observed.has(sentinel))!
    assert.equal(end.options.root, m.scroller())
    await act(async () => end.show(sentinel))
    await settle()
    assert.include(gets().at(-1)!.url, 'cursor=c2')
    assert.lengthOf(m.items(), 1)
    const more = m.scroller().querySelector<HTMLElement>('[data-inbox-more-failed]')!
    assert.isNotNull(more)
    assert.isNull(m.scroller().querySelector('[data-inbox-sentinel]'))
    await act(async () => fireEvent.click(more.querySelector('[data-inbox-retry]')!))
    await settle()
    assert.include(gets().at(-1)!.url, 'cursor=c2')
    assert.lengthOf(m.items(), 2)
    assert.isNull(m.scroller().querySelector('[data-inbox-more-failed]'))
  })

  test('a failed action shows its message above the list until dismissed', async ({ assert }) => {
    await boot({ shared: { allowedActions: ['read', 'unread', 'archive', 'unarchive', 'delete'] } })
    const m = mount()
    await openPanel(m)
    const { client } = { client: getNotificationsClient()! }
    // A delete the server refuses.
    const bindings = client.bindings as ReturnType<typeof fakeBindings>
    bindings.respond(() => ({ status: 500, headers: {}, data: {} }))
    await act(async () => fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-delete]')!))
    await settle()
    const banner = m.panel().querySelector<HTMLElement>('[data-inbox-action-error]')!
    assert.equal(banner.getAttribute('role'), 'alert')
    assert.include(banner.textContent, 'The notification could not be updated.')
    await act(async () => fireEvent.click(banner.querySelector('button')!))
    assert.isNull(m.panel().querySelector('[data-inbox-action-error]'))
  })

  test('closing the panel clears the failed action’s message (shared by every list)', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    const m = mount()
    await openPanel(m)
    bindings.respond(() => ({ status: 500, headers: {}, data: {} }))
    await act(async () => fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-delete]')!))
    await settle()
    assert.isNotNull(m.panel().querySelector('[data-inbox-action-error]'))
    await act(async () => m.panel().hidePopover())
    assert.isNull(getNotificationsClient()!.inbox!.store.getSnapshot().actionError)
    assert.isNull(m.panel().querySelector('[data-inbox-action-error]'))
  })

  test('a failed reload of a shown list shows the error in its place; "Try again" loads page one', async ({
    assert,
  }) => {
    const { gets } = await boot({
      pages: [
        { items: [row(ID1)], nextCursor: 'c2' },
        'fail',
        { items: [row(ID1), row(ID2)], nextCursor: null },
      ],
    })
    const m = mount()
    await openPanel(m)
    // The selected tab again: the same list loads anew, and fails.
    await act(async () => fireEvent.click(m.panel().querySelector('[data-inbox-tab="all"]')!))
    await settle()
    assert.isNull(m.scroller().querySelector('[data-inbox-more-failed]'))
    const error = child(m.scroller(), '[data-inbox-error]')!
    assert.isNotNull(error)
    await act(async () => fireEvent.click(error.querySelector('[data-inbox-retry]')!))
    await settle()
    assert.notInclude(gets().at(-1)!.url, 'cursor')
    assert.lengthOf(m.items(), 2)
  })

  test('a new iconResolver or renderItem takes effect in the same render', async ({ assert }) => {
    await boot()
    const m = mount({ iconResolver: () => null })
    await openPanel(m)
    m.view.rerender(
      <NotificationCenter
        iconResolver={(name) => (name === 'bell' ? <i data-resolved-bell="" /> : null)}
        renderItem={(it) => <p data-custom-item="">{it.id}</p>}
      />
    )
    assert.isNotNull(m.bell().querySelector('[data-resolved-bell]'))
    assert.lengthOf(m.panel().querySelectorAll('[data-custom-item]'), 2)
  })

  test('an arrival toast’s action with a result completes the row in the panel', async ({
    assert,
  }) => {
    const approve = {
      ...item(ID0).actions[0],
      label: 'Approve',
      url: '/approve',
      method: 'post' as const,
      result: 'Approved',
    }
    const { adapter, bindings, client } = await boot({
      items: { [ID0]: row(ID0, { title: 'Ping', toast: 'success', actions: [approve] }) },
    })
    const m = mount()
    await openPanel(m)
    await act(async () => m.panel().hidePopover())
    await act(async () =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    await act(async () => client.toast.runAction(ID0, 0))
    const visit = bindings.visits.at(-1)!
    assert.equal(visit.url, '/approve')
    await act(async () => {
      visit.onSuccess?.({ url: '/approve' } as never)
      visit.onFinish?.()
    })
    await settle()
    assert.equal(m.itemEl(ID0).querySelector('[data-inbox-result]')!.textContent, 'Approved')
  })

  test('while the toast runs the action, the panel row shows it busy and ignores clicks', async ({
    assert,
  }) => {
    const approve = {
      ...item(ID0).actions[0],
      label: 'Approve',
      url: '/approve',
      method: 'post' as const,
      result: 'Approved',
    }
    const { adapter, bindings, client, posts } = await boot({
      items: { [ID0]: row(ID0, { title: 'Ping', toast: 'success', actions: [approve] }) },
    })
    const m = mount()
    await openPanel(m)
    await act(async () => m.panel().hidePopover())
    await act(async () =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    await act(async () => client.toast.runAction(ID0, 0))
    // Opening the panel keeps the toast whose action runs.
    await openPanel(m)
    const button = m.itemEl(ID0).querySelector<HTMLElement>('[data-inbox-action="0"]')!
    assert.equal(button.getAttribute('aria-busy'), 'true')
    await act(async () => fireEvent.click(button))
    assert.lengthOf(bindings.visits, 1)
    const visit = bindings.visits[0]
    await act(async () => {
      visit.onSuccess?.({ url: '/approve' } as never)
      visit.onFinish?.()
    })
    await settle()
    assert.deepEqual(
      posts().filter((p) => p.endsWith('/complete')),
      [`${BASE}/${ID0}/complete`]
    )
  })

  test('a removed row has its seen tracking stopped', async ({ assert }) => {
    await boot({ shared: { allowedActions: ['read', 'unread', 'archive', 'unarchive', 'delete'] } })
    const m = mount()
    await openPanel(m)
    const row1 = m.itemEl(ID1)
    const tracker = FakeObserver.instances.findLast((o) => o.observed.has(row1))!
    await act(async () => fireEvent.click(row1.querySelector('[data-inbox-delete]')!))
    await settle()
    assert.isNull(m.panel().querySelector(`[data-inbox-id="${ID1}"]`))
    assert.include(tracker.log, `unobserve:${ID1}`)
    assert.isFalse(tracker.observed.has(row1))
  })

  test('a custom header row without the title id warns once', async ({ assert }) => {
    await boot()
    const warnings: unknown[][] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args)
    try {
      const m = mount({ renderHeader: () => <h2>No id</h2> })
      m.view.rerender(<NotificationCenter renderHeader={() => <h2>Still no id</h2>} />)
      await settle()
      const named = mount({ renderHeader: (p) => <h2 id={p.titleId}>Named</h2> })
      await settle()
      named.view.unmount()
    } finally {
      console.warn = original
    }
    const mine = warnings.filter((w) => String(w[0]).includes('titleId'))
    assert.lengthOf(mine, 1)
  })

  test('keyboard: J/K move, U and E run the visible controls, X selects, Enter opens, Escape closes', async ({
    assert,
  }) => {
    const { posts } = await boot({
      shared: { allowedActions: ['read', 'unread', 'archive', 'unarchive', 'delete'] },
    })
    const m = mount()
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
    // ID2 is read: U marks it unread.
    await key(m.itemEl(ID2), 'u')
    await settle()
    assert.equal(posts().at(-1), `${BASE}/${ID2}/unread`)

    // X selects (the server's prop says selectable), and the list shows it.
    await key(m.itemEl(ID1), 'x')
    assert.isTrue(m.itemEl(ID1).querySelector<HTMLInputElement>('[data-inbox-select]')!.checked)
    assert.isTrue(panel.querySelector('[data-inbox-list]')!.hasAttribute('data-inbox-selecting'))
    assert.isNotNull(panel.querySelector('[data-inbox-selection]'))
    await key(m.itemEl(ID1), 'x')
    assert.isFalse(panel.querySelector('[data-inbox-list]')!.hasAttribute('data-inbox-selecting'))

    await key(m.itemEl(ID1), 'e')
    await settle()
    assert.equal(posts().at(-1), `${BASE}/${ID1}/archive`)

    // Enter opens the focused item: its url is visited.
    const bindings = getNotificationsClient()!.bindings as ReturnType<typeof fakeBindings>
    await key(m.itemEl(ID2), 'Enter')
    assert.equal(bindings.visits.at(-1)?.url, '/invoices/42')

    // Escape closes the panel, returns focus to the bell, and stops there.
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

  // Fails if H does not open the row's snooze times (focused), or Escape in them closes
  // the panel instead of only them (the panel's Escape runs through handleKeydown).
  test('H opens the snooze times of the focused row; Escape closes them, not the panel', async ({
    assert,
  }) => {
    const { posts } = await boot()
    const m = mount()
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
    // A second Escape (the times are closed) closes the panel as usual.
    await key(document.activeElement as HTMLElement, 'Escape')
    assert.isFalse(panel.matches(':popover-open'))
    assert.deepEqual(posts(), [])
  })

  // Fails if choosing a time in the panel does not snooze the row (it leaves the inbox), or
  // focus is lost with it instead of moving to the next row.
  test('choosing a snooze time snoozes the row; it leaves and focus moves on', async ({
    assert,
  }) => {
    const { posts } = await boot()
    const m = mount()
    await openPanel(m)
    await key(m.panel(), 'j')
    await key(m.itemEl(ID1), 'h')
    await act(async () => {
      fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-snooze-option="tomorrow"]')!)
    })
    await settle()
    assert.deepEqual(posts(), [`${BASE}/${ID1}/snooze`])
    assert.isNull(m.itemEl(ID1))
    assert.strictEqual(document.activeElement, m.itemEl(ID2))
  })

  // Fails if H on a row of the Snoozed tab opens times instead of unsnoozing, or the tab's
  // empty state is not its own; and if "mark all read" or "archive all" show in that tab
  // (they would change the inbox's rows, not the snoozed ones: a deliberate deviation).
  test('the Snoozed tab: its empty text, H unsnoozes, no bulk actions', async ({ assert }) => {
    const snoozed = row(ID1, { snoozedUntil: '2030-01-01T09:00:00.000Z' })
    const { posts } = await boot({
      pages: [
        { items: [row(ID2)], nextCursor: null },
        { items: [], nextCursor: null },
        { items: [snoozed], nextCursor: null },
      ],
    })
    const m = mount()
    await openPanel(m)
    assert.isNotNull(m.panel().querySelector('[data-inbox-read-all]'))
    assert.isNotNull(m.panel().querySelector('[data-inbox-menu-button]'))
    await act(async () => fireEvent.click(m.panel().querySelector('[data-inbox-tab="snoozed"]')!))
    await settle()
    assert.equal(
      child(m.scroller(), '[data-inbox-empty]')!.textContent,
      'You have no snoozed notifications.'
    )
    assert.isNull(m.panel().querySelector('[data-inbox-read-all]'))
    assert.isNull(m.panel().querySelector('[data-inbox-menu-button]'))
    await act(async () => getNotificationsClient()!.inbox!.view('center').reload())
    await settle()
    assert.include(m.itemEl(ID1).textContent, 'Snoozed until')
    await key(m.itemEl(ID1), 'h')
    await settle()
    assert.isNull(m.panel().querySelector('[data-inbox-snooze-options]'))
    assert.deepEqual(posts(), [`${BASE}/${ID1}/unsnooze`])
  })

  // Fails if the snooze prop does not reach the rows and the selection bar.
  test('the snooze prop gives the times of the rows and of the selection bar', async ({
    assert,
  }) => {
    await boot()
    const snooze = (at: Date) => [
      { key: 'hour', label: 'In an hour', until: new Date(at.getTime() + 3_600_000) },
    ]
    const m = mount({ snooze })
    await openPanel(m)
    await act(async () => fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-snooze]')!))
    assert.deepEqual(
      [...m.panel().querySelectorAll('[data-inbox-snooze-option]')].map((el) =>
        el.getAttribute('data-inbox-snooze-option')
      ),
      ['hour']
    )
    await act(async () => fireEvent.click(m.itemEl(ID2).querySelector('[data-inbox-select]')!))
    await act(async () => fireEvent.click(m.panel().querySelector('[data-inbox-batch="snooze"]')!))
    assert.deepEqual(
      [...m.panel().querySelectorAll('[data-inbox-batch-snooze-option]')].map((el) =>
        el.getAttribute('data-inbox-batch-snooze-option')
      ),
      ['hour']
    )
  })

  // Fails if a focused row that moves to the top under a new id (a wake, a key
  // replacement) drops the focus, or its open snooze times break the panel.
  test('a row replaced under a new id: focus moves on, its open times go with it', async ({
    assert,
  }) => {
    const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000010'
    const { adapter } = await boot({ items: { [NEW]: row(NEW, { title: 'Woke' }) } })
    const m = mount()
    await openPanel(m)
    await key(m.panel(), 'j')
    await key(m.itemEl(ID1), 'h')
    assert.isNotNull(m.panel().querySelector('[data-inbox-snooze-options]'))
    await act(async () => {
      adapter.emit(CHANNEL, { event: 'arrived', id: NEW, replaces: ID1, counts: countsOf(5) })
    })
    await settle()
    assert.isNull(m.itemEl(ID1))
    assert.isNull(m.panel().querySelector('[data-inbox-snooze-options]'))
    assert.isTrue(m.panel().matches(':popover-open'))
    assert.strictEqual(document.activeElement, m.itemEl(ID2))
    assert.deepEqual(m.titles().slice(0, 1), ['Woke'])
  })

  // Fails if the rows to verify are never read again when they scroll into view, or a
  // failed check is retried in a loop instead of on the next scroll.
  test('the rows to verify are read again once the first of them is in view; a failure waits for a scroll', async ({
    assert,
  }) => {
    const first = { items: [row(ID0)], nextCursor: ID0 }
    const { client, gets } = await boot({
      pages: [
        first,
        { items: [row(ID1), row(ID2)], nextCursor: null },
        first,
        'fail',
        { items: [row(ID1, { title: 'Checked' })], nextCursor: null },
      ],
    })
    const m = mount()
    await openPanel(m)
    await act(async () => client.inbox.view('center').loadMore())
    await act(async () => refreshAfterLoss(client.inbox))
    await settle()
    assert.equal(client.inbox.view('center').store.getSnapshot().verifyFrom, ID0)
    const watcher = () =>
      FakeObserver.instances.find(
        (o) => o.options.threshold === undefined && o.observed.has(m.itemEl(ID1))
      )!
    assert.isDefined(watcher())
    const verifies = () => gets().filter((r) => r.url.includes('per_page=')).length
    assert.equal(verifies(), 0)
    await act(async () => watcher().show(m.itemEl(ID1)))
    await settle()
    assert.equal(verifies(), 1)
    assert.equal(client.inbox.view('center').store.getSnapshot().verifyFrom, ID0)
    // In view all along: nothing more until the user scrolls.
    await settle()
    assert.equal(verifies(), 1)
    await act(async () => {
      fireEvent.scroll(m.scroller())
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    })
    await settle()
    assert.equal(verifies(), 2)
    assert.isNull(client.inbox.view('center').store.getSnapshot().verifyFrom)
    assert.deepEqual(m.titles(), ['Invoice 42 paid', 'Checked'])
  })

  // Fails if a reader already scrolled past the first row to verify (it is above the
  // scroll root's viewport: they read inside the unverified tail) waits for it to scroll
  // back into view; or if a row below the viewport starts the check; or if it runs twice.
  test('the first row to verify above the viewport starts the check; below it does not', async ({
    assert,
  }) => {
    const first = { items: [row(ID0)], nextCursor: ID0 }
    const { client, gets } = await boot({
      pages: [
        first,
        { items: [row(ID1), row(ID2)], nextCursor: null },
        first,
        { items: [row(ID1, { title: 'Checked' }), row(ID2)], nextCursor: null },
      ],
    })
    const m = mount()
    await openPanel(m)
    await act(async () => client.inbox.view('center').loadMore())
    await act(async () => refreshAfterLoss(client.inbox))
    await settle()
    const watcher = () =>
      FakeObserver.instances.find(
        (o) => o.options.threshold === undefined && o.observed.has(m.itemEl(ID1))
      )!
    const verifies = () => gets().filter((r) => r.url.includes('per_page=')).length
    await act(async () => watcher().outside(m.itemEl(ID1), 'below'))
    await settle()
    assert.equal(verifies(), 0)
    await act(async () => watcher().outside(m.itemEl(ID1), 'above'))
    await settle()
    assert.equal(verifies(), 1)
    assert.isNull(client.inbox.view('center').store.getSnapshot().verifyFrom)
    assert.include(m.titles(), 'Checked')
  })

  // Fails if a jump past the first row to verify (the End key, a scrollbar drag,
  // scrollIntoView: from below the viewport straight to above it) starts nothing: the
  // observer reports no change for a row that never intersected, so the next scroll
  // frame must look where the row is. Seen in a browser.
  test('a jump past the first row to verify starts the check on that scroll', async ({
    assert,
  }) => {
    const first = { items: [row(ID0)], nextCursor: ID0 }
    const { client, gets } = await boot({
      pages: [
        first,
        { items: [row(ID1), row(ID2)], nextCursor: null },
        first,
        { items: [row(ID1, { title: 'Checked' }), row(ID2)], nextCursor: null },
      ],
    })
    const m = mount()
    await openPanel(m)
    await act(async () => client.inbox.view('center').loadMore())
    await act(async () => refreshAfterLoss(client.inbox))
    await settle()
    const watcher = () =>
      FakeObserver.instances.find(
        (o) => o.options.threshold === undefined && o.observed.has(m.itemEl(ID1))
      )!
    const verifies = () => gets().filter((r) => r.url.includes('per_page=')).length
    await act(async () => watcher().outside(m.itemEl(ID1), 'below'))
    await settle()
    assert.equal(verifies(), 0)
    const scrollFrame = () =>
      act(async () => {
        fireEvent.scroll(m.scroller())
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      })
    // Still below: a scroll starts nothing.
    m.itemEl(ID1).getBoundingClientRect = () => ({ top: 900, bottom: 960 }) as DOMRect
    m.scroller().getBoundingClientRect = () => ({ top: 0, bottom: 500 }) as DOMRect
    await scrollFrame()
    await settle()
    assert.equal(verifies(), 0)
    // The jump: above the scroller's viewport, with no observer notification.
    m.itemEl(ID1).getBoundingClientRect = () => ({ top: -300, bottom: -240 }) as DOMRect
    await scrollFrame()
    await settle()
    assert.equal(verifies(), 1)
    assert.isNull(client.inbox.view('center').store.getSnapshot().verifyFrom)
    assert.include(m.titles(), 'Checked')
  })

  // Fails if the scroll frame's position check trusts a row taken out of the document
  // (before the effect sees it): its box is all zeros, "above" any scroll root whose top
  // is below the page's, and the check would start early.
  test('a row taken out of the document does not start the check on a scroll', async ({
    assert,
  }) => {
    const first = { items: [row(ID0)], nextCursor: ID0 }
    const { client, gets } = await boot({
      pages: [
        first,
        { items: [row(ID1), row(ID2)], nextCursor: null },
        first,
        { items: [row(ID1, { title: 'Checked' }), row(ID2)], nextCursor: null },
      ],
    })
    const m = mount()
    await openPanel(m)
    await act(async () => client.inbox.view('center').loadMore())
    await act(async () => refreshAfterLoss(client.inbox))
    await settle()
    const watched = m.itemEl(ID1)
    const watcher = FakeObserver.instances.find(
      (o) => o.options.threshold === undefined && o.observed.has(watched)
    )!
    const verifies = () => gets().filter((r) => r.url.includes('per_page=')).length
    await act(async () => watcher.outside(watched, 'below'))
    await settle()
    m.scroller().getBoundingClientRect = () => ({ top: 100, bottom: 600 }) as DOMRect
    watched.getBoundingClientRect = () => ({ top: 0, bottom: 0 }) as DOMRect
    const placeholder = document.createComment('row')
    watched.replaceWith(placeholder)
    await act(async () => {
      fireEvent.scroll(m.scroller())
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    })
    await settle()
    assert.equal(verifies(), 0)
    // Back where it was (React still owns it), so the unmount runs clean.
    placeholder.replaceWith(watched)
  })

  // Fails if the tail check picks a row the list does not render (an inner row of a
  // collapsed group): it would never run. The group's head row triggers it instead.
  test('the first row to verify inside a collapsed group: its head row triggers the check', async ({
    assert,
  }) => {
    const first = { items: [row(ID0, { group: 'thread' })], nextCursor: ID0 }
    const { client, gets } = await boot({
      pages: [
        first,
        { items: [row(ID1, { group: 'thread' }), row(ID2)], nextCursor: null },
        first,
        'fail',
        'fail',
        { items: [row(ID1, { group: 'thread' }), row(ID2)], nextCursor: null },
      ],
    })
    const m = mount()
    await openPanel(m)
    await act(async () => client.inbox.view('center').loadMore())
    await act(async () => refreshAfterLoss(client.inbox))
    await settle()
    assert.equal(client.inbox.view('center').store.getSnapshot().verifyFrom, ID0)
    // ID1 is in the group of ID0, collapsed: not rendered.
    assert.isNull(m.itemEl(ID1))
    const watcher = FakeObserver.instances.find(
      (o) => o.options.threshold === undefined && o.observed.has(m.itemEl(ID0))
    )
    assert.isDefined(watcher)
    const verifies = () => gets().filter((r) => r.url.includes('per_page=')).length
    await act(async () => watcher!.show(m.itemEl(ID0)))
    await settle()
    assert.equal(verifies(), 1)
    const scroll = () =>
      act(async () => {
        fireEvent.scroll(m.scroller())
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      })
    await scroll()
    await settle()
    // Failed again: exactly one more, and nothing while idle.
    assert.equal(verifies(), 2)
    await settle()
    assert.equal(verifies(), 2)
    await scroll()
    await settle()
    assert.equal(verifies(), 3)
    assert.isNull(client.inbox.view('center').store.getSnapshot().verifyFrom)
  })

  // Fails if the open panel's minute clock keeps running in a hidden tab, or does not
  // read the time again when the tab shows.
  test('the open panel’s clock runs while the page is visible and catches up when it shows', async ({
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
      await boot()
      const m = mount({ locale: 'en-US' })
      await openPanel(m)
      const shown = () => m.itemEl(ID1).querySelector('time')!.textContent
      assert.equal(shown(), '1 hour ago')
      await act(async () => {
        hidden = true
        document.dispatchEvent(new Event('visibilitychange'))
      })
      time += 2 * 3_600_000
      await act(async () => {
        hidden = false
        document.dispatchEvent(new Event('visibilitychange'))
      })
      assert.equal(shown(), '3 hours ago')
    } finally {
      Date.now = original
      Reflect.deleteProperty(document, 'visibilityState')
    }
  })

  test('keys never do what no control offers', async ({ assert }) => {
    const { posts } = await boot({ shared: { allowedActions: ['read'], selectable: false } })
    const m = mount()
    await openPanel(m)
    // ID2 is read and `unread` is not allowed; E has no archive control; X has no checkbox.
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

  test('the selection bar: a batch empties it and focus goes back to the list', async ({
    assert,
  }) => {
    const { posts } = await boot({
      shared: { allowedActions: ['read', 'unread', 'archive', 'unarchive', 'delete'] },
    })
    const m = mount()
    await openPanel(m)
    await act(async () => fireEvent.click(m.itemEl(ID2).querySelector('[data-inbox-select]')!))
    const bar = m.panel().querySelector<HTMLElement>('[data-inbox-selection]')!
    await act(async () => fireEvent.click(bar.querySelector('[data-inbox-batch="read"]')!))
    await settle()
    assert.deepEqual(posts(), [`${BASE}/batch`])
    assert.isNull(m.panel().querySelector('[data-inbox-selection]'))
    assert.isTrue(m.panel().contains(document.activeElement))
    assert.isNotNull(document.activeElement!.closest('[data-inbox-item]'))
  })

  test('closing the panel clears the selection', async ({ assert }) => {
    await boot()
    const m = mount()
    await openPanel(m)
    await act(async () => fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-select]')!))
    assert.isNotNull(m.panel().querySelector('[data-inbox-selection]'))
    await act(async () => m.panel().hidePopover())
    assert.isNull(m.panel().querySelector('[data-inbox-selection]'))
  })

  test('arrivals while scrolled wait behind the "N new" button, which shows them and goes to the top', async ({
    assert,
  }) => {
    const { adapter } = await boot({ items: { [ID0]: row(ID0, { title: 'Fresh' }) } })
    const m = mount()
    await openPanel(m)
    const scroller = m.scroller()
    scroller.scrollTop = 200
    await act(async () => fireEvent.scroll(scroller))
    assert.isTrue(getNotificationsClient()!.inbox!.view('center').store.getSnapshot().holding)

    await act(async () =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    assert.notInclude(m.titles(), 'Fresh')
    const pill = m.scroller().querySelector<HTMLElement>('[data-inbox-show-new]')!
    assert.equal(pill.textContent, '1 new')
    assert.equal(pill.parentElement!.getAttribute('aria-live'), 'polite')

    await act(async () => fireEvent.click(pill))
    await act(
      async () => await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
    )
    assert.equal(m.titles()[0], 'Fresh')
    assert.equal(scroller.scrollTop, 0)
    assert.isNull(m.scroller().querySelector('[data-inbox-show-new]'))
    assert.strictEqual(document.activeElement, m.itemEl(ID0))
    assert.isFalse(getNotificationsClient()!.inbox!.view('center').store.getSnapshot().holding)
  })

  test('another tab starts at the top and stops holding', async ({ assert }) => {
    await boot()
    const m = mount()
    await openPanel(m)
    m.scroller().scrollTop = 200
    await act(async () => fireEvent.scroll(m.scroller()))
    const view = () => getNotificationsClient()!.inbox!.view('center').store.getSnapshot()
    assert.isTrue(view().holding)
    await act(async () => fireEvent.click(m.panel().querySelector('[data-inbox-tab="unread"]')!))
    await settle()
    assert.equal(m.scroller().scrollTop, 0)
    assert.isFalse(view().holding)
  })

  test('Escape on the bell closes the open panel and stops there', async ({ assert }) => {
    await boot()
    const m = mount()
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

  test('closing the panel stops holding arrivals', async ({ assert }) => {
    await boot()
    const m = mount()
    await openPanel(m)
    m.scroller().scrollTop = 200
    await act(async () => fireEvent.scroll(m.scroller()))
    const view = () => getNotificationsClient()!.inbox!.view('center').store.getSnapshot()
    assert.isTrue(view().holding)
    await act(async () => m.panel().hidePopover())
    assert.isFalse(view().holding)
  })

  test('arrival toasts: none while the panel is open, and opening it closes them', async ({
    assert,
  }) => {
    const { adapter, client } = await boot({
      items: { [ID0]: row(ID0, { title: 'Ping', toast: 'success' }) },
    })
    const toasts = () =>
      client.toast.store.getSnapshot().toasts.filter((t) => t.state !== 'closing')
    const m = mount()
    await act(async () =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 2) })
    )
    await settle()
    assert.deepEqual(
      toasts().map((t) => t.id),
      [ID0]
    )

    await openPanel(m)
    assert.deepEqual(toasts(), [])
    await act(async () =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 3) })
    )
    await settle()
    assert.deepEqual(toasts(), [])

    await act(async () => m.panel().hidePopover())
    await act(async () =>
      adapter.emit(CHANNEL, { event: 'arrived', id: ID0, counts: countsOf(6, 6, 4) })
    )
    await settle()
    assert.deepEqual(
      toasts().map((t) => t.id),
      [ID0]
    )
  })

  test('the open prop opens and closes the panel', async ({ assert }) => {
    const { gets } = await boot()
    const m = mount({ open: true })
    await settle()
    assert.isTrue(m.panel().matches(':popover-open'))
    assert.lengthOf(gets(), 1)
    m.view.rerender(<NotificationCenter open={false} />)
    assert.isFalse(m.panel().matches(':popover-open'))
  })

  test('the footer links to href, through an Inertia visit on a plain click', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    const m = mount({ href: '/notifications' })
    const link = m.panel().querySelector<HTMLAnchorElement>('[data-inbox-view-all]')!
    assert.equal(link.getAttribute('href'), '/notifications')
    assert.equal(link.textContent, 'View all notifications')
    await act(async () => fireEvent.click(link))
    assert.equal(bindings.visits.at(-1)?.url, '/notifications')
    // A modified click is the browser's.
    const before = bindings.visits.length
    await act(async () => fireEvent.click(link, { ctrlKey: true }))
    assert.lengthOf(bindings.visits, before)
    m.view.rerender(<NotificationCenter />)
    assert.isNull(m.panel().querySelector('[data-inbox-view-all]'))
  })

  test('render props replace each part', async ({ assert }) => {
    await boot({ pages: ['fail', { items: [row(ID1)], nextCursor: null }] })
    const seen: Record<string, unknown> = {}
    const m = mount({
      href: '/all',
      renderTrigger: ({ open, count, counts }) => {
        seen.trigger = { open, count, unread: counts.unread }
        return (
          <span data-custom-trigger="">{`bell ${open ? 'open' : 'closed'}, ${count} new`}</span>
        )
      },
      renderHeader: (props) => {
        seen.header = props
        return <h2 id={props.titleId}>{`${props.title} (${props.filter}, ${props.unread})`}</h2>
      },
      renderLoading: () => 'custom loading',
      renderError: ({ more, retry }) => (
        <button type="button" data-custom-error="" onClick={retry}>
          {`failed ${more ? 'more' : 'first'}`}
        </button>
      ),
      renderItem: (it) => <p data-custom-item="">{it.title}</p>,
      renderFooter: ({ href, close }) => (
        <button type="button" data-custom-footer="" onClick={close}>
          {`footer ${href ?? 'none'}`}
        </button>
      ),
    })
    assert.equal(m.bell().textContent, 'bell closed, 5 new')
    // The bell keeps its name.
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 5 new')
    // The custom header names the panel.
    const title = document.getElementById(m.panel().getAttribute('aria-labelledby')!)!
    assert.equal(title.textContent, 'Notifications (all, 5)')
    assert.isNull(m.panel().querySelector('[data-inbox-read-all]'))
    // Only the header row: the tabs stay, and the list is still their tabpanel.
    assert.isNotNull(m.panel().querySelector('[data-inbox-tab="unread"]'))
    assert.equal(m.scroller().getAttribute('role'), 'tabpanel')
    assert.equal(
      document.getElementById(m.scroller().getAttribute('aria-labelledby')!)!.dataset.inboxTab,
      'all'
    )
    assert.isFunction((seen.header as { close: unknown }).close)
    assert.equal(m.scroller().querySelector('[role="status"]')!.textContent, 'custom loading')

    await openPanel(m)
    assert.deepEqual(seen.trigger, { open: true, count: 5, unread: 5 })
    const error = m.panel().querySelector<HTMLElement>('[data-custom-error]')!
    assert.equal(error.textContent, 'failed first')
    await act(async () => fireEvent.click(error))
    await settle()
    assert.deepEqual(
      [...m.panel().querySelectorAll('[data-custom-item]')].map((el) => el.textContent),
      ['Invoice 42 paid']
    )
    const footer = m.panel().querySelector<HTMLElement>('[data-custom-footer]')!
    assert.equal(footer.textContent, 'footer /all')
    await act(async () => fireEvent.click(footer))
    assert.isFalse(m.panel().matches(':popover-open'))
  })

  test('renderBadge, renderTab and renderEmpty', async ({ assert }) => {
    await boot({ pages: [{ items: [], nextCursor: null }] })
    const m = mount({
      renderBadge: ({ count, text }) => <b data-custom-badge="">{`${count}/${text}`}</b>,
      renderTab: (tab) => `[${tab.label}${tab.selected ? '*' : ''}]`,
      renderEmpty: ({ filter }) => `nothing in ${filter}`,
    })
    assert.equal(m.bell().querySelector('[data-custom-badge]')!.textContent, '5/5')
    assert.isNull(m.bell().querySelector('[data-inbox-badge]'))
    assert.equal(m.panel().querySelector('[data-inbox-tab="all"]')!.textContent, '[All*]')
    await openPanel(m)
    assert.equal(m.scroller().querySelector('[data-inbox-empty]')!.textContent, 'nothing in all')
  })

  test('labels, classes and icons', async ({ assert }) => {
    await boot()
    const m = mount({
      labels: { bell: 'Inbox', bellNew: 'Inbox ({count})', title: 'Avisos', viewAll: 'Tudo' },
      classes: {
        bell: 'my-bell',
        badge: 'my-badge',
        panel: 'my-panel',
        list: 'my-list',
        footer: 'my-footer',
      },
      icons: { bell: <i data-custom-bell="" /> },
      href: '/all',
    })
    assert.equal(m.bell().getAttribute('aria-label'), 'Inbox (5)')
    assert.isTrue(m.bell().classList.contains('my-bell'))
    assert.isNotNull(m.bell().querySelector('[data-custom-bell]'))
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

  test('onItemClick and onAction see the clicks first', async ({ assert }) => {
    const { bindings } = await boot()
    const clicks: string[] = []
    const m = mount({
      onItemClick: (event, it) => {
        clicks.push(`item ${it.id}`)
        event.preventDefault()
      },
      onAction: (event, _it, index) => {
        clicks.push(`action ${index}`)
        event.preventDefault()
      },
    })
    await openPanel(m)
    await act(async () => fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-title]')!))
    await act(async () => fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-action="1"]')!))
    assert.deepEqual(clicks, [`item ${ID1}`, 'action 1'])
    assert.lengthOf(bindings.visits, 0)
  })

  test('without the Popover API the bell is a link to href, or a harmless button', async ({
    assert,
  }) => {
    // This test runs without the emulated Popover API.
    restore[0]()
    restore[0] = () => {}
    await boot()
    const m = mount({ href: '/notifications' })
    assert.equal(m.bell().tagName, 'A')
    assert.equal(m.bell().getAttribute('href'), '/notifications')
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 5 new')
    assert.isNull(document.querySelector('[data-inbox-panel]'))

    m.view.rerender(<NotificationCenter />)
    assert.equal(m.bell().tagName, 'BUTTON')
    assert.equal(m.bell().getAttribute('aria-disabled'), 'true')
    assert.isNull(m.bell().getAttribute('popovertarget'))
  })

  test('unmounting removes the host and releases the view', async ({ assert }) => {
    await boot()
    const m = mount()
    await openPanel(m)
    assert.isNotNull(document.querySelector('[data-inbox-panel]'))
    m.view.unmount()
    assert.isNull(document.querySelector('[data-inbox-panel]'))
  })

  test('StrictMode mounts once and leaves a single host', async ({ assert }) => {
    const { gets } = await boot()
    const view = render(
      <StrictMode>
        <NotificationCenter />
      </StrictMode>
    )
    assert.lengthOf(document.querySelectorAll('[data-inbox-panel]'), 1)
    const panel = document.querySelector<HTMLElement>('[data-inbox-panel]')!
    await act(async () => panel.showPopover())
    await settle()
    assert.lengthOf(gets(), 1)
    assert.equal(document.querySelector('[data-inbox-bell]')!.getAttribute('aria-expanded'), 'true')
    view.unmount()
    assert.lengthOf(document.querySelectorAll('[data-inbox-panel]'), 0)
  })

  test('items re-render only when they change: labels and handlers are kept stable', async ({
    assert,
  }) => {
    await boot()
    let renders = 0
    const Counting = () => {
      renders++
      return null
    }
    // A component (not an element): each render of an item renders it again.
    const icon = Counting
    const props = (): NotificationCenterProps => ({
      // Inline objects and functions, as an app writes them.
      labels: { markAsRead: 'Read' },
      classes: { item: 'x' },
      icons: { receipt: icon },
      onItemClick: () => {},
    })
    const m = mount(props())
    await openPanel(m)
    const before = renders
    assert.isAbove(before, 0)
    m.view.rerender(<NotificationCenter {...props()} />)
    await settle()
    assert.equal(renders, before)

    // Without classes or labels either.
    const bare = (): NotificationCenterProps => ({ icons: { receipt: icon } })
    m.view.rerender(<NotificationCenter {...bare()} />)
    await settle()
    const after = renders
    m.view.rerender(<NotificationCenter {...bare()} />)
    await settle()
    assert.equal(renders, after)
  })
})

test.group('NotificationCenter | views, failures with the panel closed, custom items', (group) => {
  // The bell fetches its panel on first use: these tests start with it there.
  group.setup(async () => {
    await loadPanel()
  })
  let restore: Array<() => void> = []
  group.each.setup(() => {
    restore = [emulatePopover(), stubObserver()]
  })
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
    restore.reverse().forEach((fn) => fn())
  })

  const store = (name: string) => getNotificationsClient()!.inbox!.view(name).store.getSnapshot()
  const panels = () => [...document.querySelectorAll<HTMLElement>('[data-inbox-panel]')]

  test('two bells with a view each keep their own tab, list and held arrivals', async ({
    assert,
  }) => {
    const { gets } = await boot()
    render(
      <>
        <NotificationCenter view="mobile" />
        <NotificationCenter />
      </>
    )
    const [mobile, desktop] = panels()
    await act(async () => mobile.showPopover())
    await settle()
    assert.isTrue(store('mobile').loaded)
    // The other bell did not load, and does not follow the first one's tab.
    assert.isFalse(store('center').loaded)
    await act(async () => fireEvent.click(mobile.querySelector('[data-inbox-tab="unread"]')!))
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

  test('two bells on the same view share the list on purpose: one load, one tab', async ({
    assert,
  }) => {
    const { gets } = await boot()
    render(
      <>
        <NotificationCenter />
        <NotificationCenter />
      </>
    )
    const [first, second] = panels()
    await act(async () => first.showPopover())
    await settle()
    await act(async () => fireEvent.click(first.querySelector('[data-inbox-tab="unread"]')!))
    await settle()
    assert.equal(
      second.querySelector('[aria-selected="true"]')!.getAttribute('data-inbox-tab'),
      'unread'
    )
    await act(async () => second.showPopover())
    await settle()
    assert.lengthOf(gets(), 2)
  })

  test('an action that fails with the panel closed raises a toast; the banner does not repeat it later', async ({
    assert,
  }) => {
    const { client, bindings } = await boot()
    const m = mount()
    const toasts = () =>
      client.toast.store
        .getSnapshot()
        .toasts.filter((t) => t.state !== 'closing')
        .map((t) => [t.type, t.title])
    bindings.respond(() => ({ status: 500, headers: {}, data: {} }))
    // As an arrival toast's action does: no list on screen.
    await act(async () => client.inbox.read(ID1))
    assert.deepEqual(toasts(), [['error', 'The notification could not be updated.']])
    await openPanel(m)
    assert.isNull(m.panel().querySelector('[data-inbox-action-error]'))
  })

  test('an action that fails while the panel is open shows the banner and no toast', async ({
    assert,
  }) => {
    const { client, bindings } = await boot()
    const m = mount()
    await openPanel(m)
    bindings.respond(() => ({ status: 500, headers: {}, data: {} }))
    await act(async () => fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-delete]')!))
    await settle()
    assert.isNotNull(m.panel().querySelector('[data-inbox-action-error]'))
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 0)
    // Closed again, the next failure is a toast's to tell.
    await act(async () => m.panel().hidePopover())
    await act(async () => client.inbox.read(ID1))
    assert.lengthOf(client.toast.store.getSnapshot().toasts, 1)
  })

  const customItem = (it: InboxItem) => (
    <div data-custom-item="">
      <a data-inbox-link="" href={it.url ?? undefined}>
        {it.title}
      </a>
      <p data-plain="">{it.body}</p>
      {it.actions.map((action, index) => (
        <button key={index} type="button" data-inbox-action={index}>
          {action.label}
        </button>
      ))}
    </div>
  )

  test('custom items: a click on data-inbox-link opens the item, one on data-inbox-action runs it', async ({
    assert,
  }) => {
    const approve = {
      ...item(ID1).actions[0],
      label: 'Approve',
      url: '/approve',
      method: 'post' as const,
      result: 'Approved',
    }
    const { bindings, posts } = await boot({
      pages: [{ items: [row(ID1, { url: '/invoices/1', actions: [approve] })], nextCursor: null }],
    })
    const m = mount({ renderItem: customItem })
    await openPanel(m)
    const li = m.itemEl(ID1)

    // Text that is neither: nothing happens.
    await act(async () => fireEvent.click(li.querySelector('[data-plain]')!))
    assert.deepEqual(posts(), [])
    assert.lengthOf(bindings.visits, 0)

    // The action: its Inertia visit, by the item's own rules (lock, result).
    await act(async () => fireEvent.click(li.querySelector('[data-inbox-action="0"]')!))
    assert.equal(bindings.visits.at(-1)!.url, '/approve')
    assert.equal(bindings.visits.at(-1)!.method, 'post')
    // A second click while it runs is swallowed.
    await act(async () => fireEvent.click(li.querySelector('[data-inbox-action="0"]')!))
    assert.lengthOf(bindings.visits, 1)
    await act(async () => {
      bindings.visits[0].onSuccess?.({ url: '/approve' } as never)
      bindings.visits[0].onFinish?.()
    })
    await settle()
    assert.include(posts(), `${BASE}/${ID1}/complete`)

    // The link: read, then an Inertia visit to its url (the default is prevented).
    const link = li.querySelector<HTMLElement>('[data-inbox-link]')!
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    await act(async () => void link.dispatchEvent(click))
    assert.isTrue(click.defaultPrevented)
    assert.equal(bindings.visits.at(-1)!.url, '/invoices/1')

    // A modified click is the browser's.
    const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
    await act(async () => void link.dispatchEvent(modified))
    assert.isFalse(modified.defaultPrevented)
    assert.lengthOf(bindings.visits, 2)
  })

  test('custom items: onItemClick and onAction hear the click first and may prevent it', async ({
    assert,
  }) => {
    const { bindings, posts } = await boot()
    const heard: string[] = []
    const m = mount({
      renderItem: customItem,
      onItemClick: (event, it) => {
        heard.push(`item ${it.id}`)
        event.preventDefault()
      },
      onAction: (event, it, index) => {
        heard.push(`action ${it.id} ${index}`)
        event.preventDefault()
      },
    })
    await openPanel(m)
    const li = m.itemEl(ID1)
    await act(async () => fireEvent.click(li.querySelector('[data-inbox-link]')!))
    await act(async () => fireEvent.click(li.querySelector('[data-inbox-action="1"]')!))
    assert.deepEqual(heard, [`item ${ID1}`, `action ${ID1} 1`])
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(posts(), [])
  })

  test('custom items: a handler of the markup that already opened the item is not doubled', async ({
    assert,
  }) => {
    const { bindings, posts, client } = await boot()
    const m = mount({
      renderItem: (it) => (
        <a
          data-inbox-link=""
          href={it.url ?? undefined}
          onClick={(event) => client.inbox.open(it, event.nativeEvent)}
        >
          {it.title}
        </a>
      ),
    })
    await openPanel(m)
    await act(async () => fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-link]')!))
    await settle()
    assert.lengthOf(bindings.visits, 1)
    assert.lengthOf(
      posts().filter((url) => url.endsWith('/read')),
      1
    )
  })

  test('a custom renderItem that falls back to the built-in item is handled once', async ({
    assert,
  }) => {
    const { bindings, posts } = await boot()
    const heard: string[] = []
    const m = mount({
      renderItem: (_it, _now, props) => <NotificationItem {...props} />,
      onItemClick: (_event, it) => void heard.push(it.id),
    })
    await openPanel(m)
    await act(async () => fireEvent.click(m.itemEl(ID1).querySelector('[data-inbox-link]')!))
    await settle()
    assert.deepEqual(heard, [ID1])
    assert.lengthOf(bindings.visits, 1)
    assert.lengthOf(
      posts().filter((url) => url.endsWith('/read')),
      1
    )
  })
})

test.group('NotificationCenter | pause', (group) => {
  // The bell fetches its panel on first use: these tests start with it there.
  group.setup(async () => {
    await loadPanel()
  })
  let restore: Array<() => void> = []
  group.each.setup(() => {
    restore = [emulatePopover(), stubObserver()]
  })
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
    restore.reverse().forEach((fn) => fn())
  })

  const HOUR = 60 * 60 * 1000
  const pausedCounts = (pausedUntil: string | null): InboxCounts => ({
    ...countsOf(5),
    at: Date.now(),
    pausedUntil,
  })
  const iconPath = (bell: HTMLElement) => bell.querySelector('svg path')!.getAttribute('d')

  test('while paused the bell says so: its name, data-inbox-paused and the paused icon', async ({
    assert,
  }) => {
    const until = new Date(Date.now() + HOUR).toISOString()
    const { bindings } = await boot({
      shared: { counts: pausedCounts(until), pause: { presets: [30] } },
    })
    const m = mount()
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 5 new, paused')
    assert.equal(m.bell().getAttribute('data-inbox-paused'), '')
    assert.equal(iconPath(m.bell()), builtInIcons.paused)

    // A resume from elsewhere (newer counts): the bell is back.
    await act(async () => {
      bindings.emitPage({
        inbox: prop({
          counts: pausedCounts(null),
          channel: CHANNEL,
          pause: { presets: [30] },
        }),
      })
    })
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 5 new')
    assert.isFalse(m.bell().hasAttribute('data-inbox-paused'))
    assert.equal(iconPath(m.bell()), builtInIcons.bell)
  })

  test('the bell leaves its paused state on its own when the pause ends', async ({ assert }) => {
    const until = new Date(Date.now() + 80).toISOString()
    await boot({ shared: { counts: pausedCounts(until), pause: { presets: [30] } } })
    const m = mount()
    assert.isTrue(m.bell().hasAttribute('data-inbox-paused'))
    await act(async () => await tick(150))
    assert.isFalse(m.bell().hasAttribute('data-inbox-paused'))
  })

  test('with pausing off, a pause in the counts changes nothing on the bell', async ({
    assert,
  }) => {
    const until = new Date(Date.now() + HOUR).toISOString()
    await boot({ shared: { counts: pausedCounts(until) } })
    const m = mount()
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 5 new')
    assert.isFalse(m.bell().hasAttribute('data-inbox-paused'))
    assert.equal(iconPath(m.bell()), builtInIcons.bell)
  })

  test('bellPaused from the labels prop, or the provider', async ({ assert }) => {
    const until = new Date(Date.now() + HOUR).toISOString()
    const shared = { counts: pausedCounts(until), pause: { presets: [30] } }
    await boot({ shared })
    const m = mount({ labels: { bellPaused: '{label} (em pausa)' } })
    assert.equal(m.bell().getAttribute('aria-label'), 'Notifications, 5 new (em pausa)')
    cleanup()

    const view = render(
      <NotificationsProvider
        page={{ url: '/', props: { inbox: prop({ ...shared, channel: CHANNEL }) } }}
        labels={{ inbox_bell_paused: '{label} — pausado' }}
      >
        <NotificationCenter />
      </NotificationsProvider>
    )
    assert.equal(
      view.container.querySelector('[data-inbox-bell]')!.getAttribute('aria-label'),
      'Notifications, 5 new — pausado'
    )
  })

  test('the open panel shows the paused line and the pause in its menu', async ({ assert }) => {
    const until = new Date(Date.now() + HOUR).toISOString()
    await boot({ shared: { counts: pausedCounts(until), pause: { presets: [30] } } })
    const m = mount()
    await openPanel(m)
    assert.isNotNull(m.panel().querySelector('[data-inbox-paused-until]'))
    assert.isNotNull(m.panel().querySelector('[aria-live="polite"][data-inbox-pause-announcer]'))
    const menuButton = m.panel().querySelector<HTMLElement>('[data-inbox-menu-button]')!
    await act(async () => fireEvent.click(menuButton))
    assert.isNotNull(m.panel().querySelector('[data-inbox-pause-option="30"]'))
  })

  // Fails if a pause chosen by keyboard gives the focus back to "More
  // actions" with its tooltip: the first Escape would only dismiss the
  // tooltip, and a second one close the panel (one, with the mouse).
  test('after a pause chosen by keyboard, one Escape closes the panel', async ({ assert }) => {
    // Keyboard focus (:focus-visible) and the animations of the tooltips.
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>
    const matches = elementProto.matches
    proto.getAnimations = () => []
    proto.animate = () => ({ finished: Promise.resolve(), cancel() {} })
    elementProto.matches = function (this: Element, selector: string) {
      if (selector === ':focus-visible') return this === document.activeElement
      return matches.call(this, selector)
    }
    restore.push(() => {
      cleanup()
      elementProto.matches = matches
      delete proto.getAnimations
      delete proto.animate
    })
    await boot({ shared: { counts: pausedCounts(null), pause: { presets: [30] } } })
    const m = mount()
    await openPanel(m)
    const menuButton = m.panel().querySelector<HTMLElement>('[data-inbox-menu-button]')!
    menuButton.focus()
    await act(async () => fireEvent.keyDown(menuButton, { key: 'ArrowDown' }))
    await settle()
    const option = m.panel().querySelector<HTMLElement>('[data-inbox-pause-option="30"]')!
    option.focus()
    await act(async () => {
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
})

test.group('NotificationCenter | server render', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('renderToString without window renders the bell only, and does not throw', ({ assert }) => {
    const html = withoutWindow(() => renderToString(<NotificationCenter href="/all" />))
    assert.include(html, 'data-inbox-bell')
    assert.include(html, 'aria-label="Notifications"')
    assert.notInclude(html, 'data-inbox-panel')
    assert.notInclude(html, 'data-inbox-badge')
  })

  test('the server and the first client render agree: the badge shows once hydrated', async ({
    assert,
  }) => {
    const restorePopover = emulatePopover()
    try {
      await boot()
      // The server renders from the server snapshot: no counts yet.
      const html = withoutWindow(() =>
        renderToString(<NotificationCenter renderTrigger={({ count }) => `n=${count}`} />)
      )
      assert.include(html, 'n=0')
      assert.include(html, 'aria-label="Notifications"')

      const container = document.createElement('div')
      document.body.append(container)
      container.innerHTML = withoutWindow(() => renderToString(<NotificationCenter />))
      const errors: unknown[][] = []
      const original = console.error
      console.error = (...args: unknown[]) => errors.push(args)
      let root: ReturnType<typeof hydrateRoot> | undefined
      try {
        await act(async () => {
          root = hydrateRoot(container, <NotificationCenter />)
        })
      } finally {
        console.error = original
      }
      assert.deepEqual(errors, [])
      const bell = container.querySelector<HTMLElement>('[data-inbox-bell]')!
      assert.equal(bell.querySelector('[data-inbox-badge]')!.textContent, '5')
      assert.equal(
        bell.getAttribute('aria-controls'),
        document.querySelector('[data-inbox-panel]')!.id
      )
      await act(async () => root!.unmount())
      container.remove()
    } finally {
      restorePopover()
    }
  })

  test('under NotificationsProvider the server renders the badge, and hydration matches', async ({
    assert,
  }) => {
    const restorePopover = emulatePopover()
    try {
      await boot()
      const page = { url: '/', props: { inbox: prop({ counts: countsOf(5), channel: CHANNEL }) } }
      const tree = (
        <NotificationsProvider page={page}>
          <NotificationCenter />
        </NotificationsProvider>
      )
      const html = withoutWindow(() => renderToString(tree))
      assert.match(html, /data-inbox-badge[^>]*>5</)
      assert.include(html, 'aria-label="Notifications, 5 new"')

      const container = document.createElement('div')
      document.body.append(container)
      container.innerHTML = html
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
      } finally {
        console.error = original
      }
      assert.deepEqual(errors, [])
      assert.equal(container.querySelector('[data-inbox-badge]')!.textContent, '5')
      await act(async () => root!.unmount())
      container.remove()
    } finally {
      restorePopover()
    }
  })
})

/** The panel's import, held until the test settles it. Each call is a new fetch. */
function heldPanel() {
  const fetches: Array<{ resolve(): void; reject(): void }> = []
  forgetPanel(
    () =>
      new Promise((resolve, reject) => {
        fetches.push({
          resolve: () => resolve(panelModule),
          reject: () => reject(new Error('chunk')),
        })
      })
  )
  const settleFetch = (index: number, how: 'resolve' | 'reject') =>
    act(async () => {
      fetches[index][how]()
      await tick()
      await tick()
    })
  return { fetches, settleFetch }
}

test.group('NotificationCenter | the panel loads on first use', (group) => {
  let restore: Array<() => void> = []
  group.each.setup(() => {
    restore = [emulatePopover(), stubObserver()]
  })
  group.each.teardown(async () => {
    cleanup()
    getNotificationsClient()?.destroy()
    restore.forEach((fn) => fn())
    forgetPanel()
    await loadPanel()
  })

  test('no panel and no list until the bell is reached; pointing at it fetches the panel once', async ({
    assert,
  }) => {
    const { gets } = await boot()
    const held = heldPanel()
    const m = mount()
    await settle()
    assert.isNull(document.querySelector('[data-inbox-panel]'))
    assert.lengthOf(held.fetches, 0)
    assert.lengthOf(gets(), 0)
    fireEvent.pointerEnter(m.bell())
    fireEvent.focus(m.bell())
    assert.lengthOf(held.fetches, 1)
    await held.settleFetch(0, 'resolve')
    assert.isNotNull(document.querySelector('[data-inbox-panel]'))
    assert.isFalse(m.panel().matches(':popover-open'))
  })

  test('a click before the panel is there opens it once it is, on the same bell', async ({
    assert,
  }) => {
    await boot()
    const held = heldPanel()
    const m = mount()
    await settle()
    const bell = m.bell()
    const label = bell.getAttribute('aria-label')
    const badge = bell.querySelector('[data-inbox-badge]')!.textContent
    fireEvent.click(bell)
    assert.isNull(document.querySelector('[data-inbox-panel]'))
    await held.settleFetch(0, 'resolve')
    assert.isTrue(m.panel().matches(':popover-open'))
    // The bell the user pressed stays, so the focus does too, and it counts the same.
    assert.strictEqual(m.bell(), bell)
    assert.equal(bell.getAttribute('aria-expanded'), 'true')
    assert.equal(bell.getAttribute('aria-label'), label)
    assert.equal(bell.querySelector('[data-inbox-badge]')!.textContent, badge)
    assert.lengthOf(held.fetches, 1)
  })

  test('a failed fetch leaves the bell; the next click fetches again and opens', async ({
    assert,
  }) => {
    await boot()
    const held = heldPanel()
    const m = mount()
    await settle()
    fireEvent.click(m.bell())
    await held.settleFetch(0, 'reject')
    assert.isNull(document.querySelector('[data-inbox-panel]'))
    assert.isNotNull(m.bell())
    fireEvent.click(m.bell())
    assert.lengthOf(held.fetches, 2)
    await held.settleFetch(1, 'resolve')
    assert.isTrue(m.panel().matches(':popover-open'))
  })

  test('the open prop fetches the panel and opens it', async ({ assert }) => {
    await boot()
    const held = heldPanel()
    const m = mount({ open: true })
    await settle()
    assert.lengthOf(held.fetches, 1)
    await held.settleFetch(0, 'resolve')
    assert.isTrue(m.panel().matches(':popover-open'))
  })

  test('a second center finds the panel already there', async ({ assert }) => {
    await boot()
    const held = heldPanel()
    const first = mount()
    await settle()
    fireEvent.focus(first.bell())
    await held.settleFetch(0, 'resolve')
    cleanup()
    render(<NotificationCenter />)
    await settle()
    assert.isNotNull(document.querySelector('[data-inbox-panel]'))
    assert.lengthOf(held.fetches, 1)
  })
})
