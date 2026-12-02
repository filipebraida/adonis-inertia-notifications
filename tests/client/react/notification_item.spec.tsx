// Adapted from inertiaui/notifications (react/src/NotificationItem.tsx, ItemGroup.tsx, Tooltip.tsx behaviour, js/notificationCenterSlots.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import {
  ItemGroup,
  NotificationItem,
  groupItems,
  type NotificationItemProps,
} from '../../../src/client/react/index.ts'
import type { ActionData, InboxItem } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, ID2, counts, item, ok, prop, tick } from '../inbox_setup.ts'

const NOW = Date.parse('2026-12-01T10:05:00.000Z')

const getAction = (label: string, url: string): ActionData => ({
  label,
  url,
  method: 'get',
  data: null,
  external: false,
  newTab: false,
  event: null,
  payload: null,
  preserveScroll: null,
  preserveState: null,
  only: null,
  keepOpen: false,
  altText: null,
  result: null,
})

/** The fixture as a fresh, unread, uncompleted item. */
const unread = (over: Partial<InboxItem> = {}) => item(ID1, over)

async function boot(allowedActions?: string[]) {
  const bindings = fakeBindings()
  bindings.respond((req) =>
    req.method === 'post'
      ? ok({ change: { action: req.url.split('/').pop(), ids: [ID1] }, counts: counts(0, 0, 9) })
      : { status: 404, headers: {}, data: {} }
  )
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  await act(async () => {
    bindings.emitPage({ inbox: prop(allowedActions ? { allowedActions } : {}) })
  })
  const posts = () => bindings.requests.filter((r) => r.method === 'post').map((r) => r.url)
  return { bindings, client, posts }
}

function mount(props: Partial<NotificationItemProps> = {}) {
  const view = render(<NotificationItem item={unread()} now={NOW} locale="en" {...props} />)
  const root = view.container.firstElementChild as HTMLElement
  const title = () => root.querySelector<HTMLElement>('[data-inbox-title]')!
  const control = (name: string) => root.querySelector<HTMLButtonElement>(`[data-inbox-${name}]`)
  const actions = () => [...root.querySelectorAll<HTMLElement>('[data-inbox-action]')]
  return { view, root, title, control, actions }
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

test.group('NotificationItem', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('renders an item of the fixture with its markup and names', async ({ assert }) => {
    await boot()
    const { root, title, control, actions } = mount()

    assert.equal(root.dataset.read, 'false')
    assert.equal(root.dataset.archived, 'false')
    assert.isUndefined(root.dataset.selected)
    // The title is the link, and screen readers hear the state first.
    assert.equal(title().textContent, 'Invoice 42 paid')
    assert.equal(title().tagName, 'A')
    assert.equal(title().getAttribute('href'), '/invoices/42')
    assert.equal(title().parentElement!.textContent, 'Unread: Invoice 42 paid')
    assert.isNotNull(root.querySelector('.sr-only'))
    assert.include(root.textContent, 'Paid by Ana')
    assert.equal(root.querySelector('img[src="/img/invoice.png"]')?.getAttribute('alt'), '')
    // The time: relative text, absolute title, machine value.
    const time = root.querySelector('time')!
    assert.equal(time.getAttribute('datetime'), '2026-12-01T10:00:00.000Z')
    assert.equal(time.textContent, '5 minutes ago')
    assert.include(time.getAttribute('title'), '2026')
    // No avatar and no resolved icon: the actor's initials.
    assert.equal(root.querySelector('[data-inbox-media]')!.textContent, 'A')
    assert.equal(root.querySelector('[data-inbox-media]')!.getAttribute('aria-hidden'), 'true')
    // The unread dot.
    assert.isNotNull(root.querySelector('[data-inbox-unread-dot]'))
    // The actions: a GET link first (in the accent), then a button.
    const [view, archiveAction] = actions()
    assert.equal(view.tagName, 'A')
    assert.equal(view.getAttribute('href'), '/invoices/42')
    assert.equal(view.dataset.inboxAction, '0')
    assert.include(view.className, 'border-inbox-accent')
    assert.equal(archiveAction.tagName, 'BUTTON')
    assert.notInclude(archiveAction.className, 'border-inbox-accent')
    assert.isNull(root.querySelector('[data-inbox-result]'))
    // The controls name the item.
    assert.equal(
      control('toggle-read')!.getAttribute('aria-label'),
      'Mark as read: Invoice 42 paid'
    )
    assert.equal(control('toggle-read')!.getAttribute('aria-keyshortcuts'), 'U')
    assert.equal(control('toggle-archive')!.getAttribute('aria-label'), 'Archive: Invoice 42 paid')
    assert.equal(control('toggle-archive')!.getAttribute('aria-keyshortcuts'), 'E')
    assert.equal(control('delete')!.getAttribute('aria-label'), 'Delete: Invoice 42 paid')
    // No snooze or mute: the server does not offer them.
    assert.isNull(control('snooze'))
    assert.isNull(control('mute'))
  })

  test('a read item has no unread label or dot, and offers mark as unread', async ({ assert }) => {
    await boot()
    const { root, title, control } = mount({ item: unread({ readAt: '2026-12-01T10:01:00Z' }) })
    assert.equal(root.dataset.read, 'true')
    assert.equal(title().parentElement!.textContent, 'Invoice 42 paid')
    assert.isNull(root.querySelector('[data-inbox-unread-dot]'))
    assert.equal(
      control('toggle-read')!.getAttribute('aria-label'),
      'Mark as unread: Invoice 42 paid'
    )
  })

  test('an archived item offers moving it back to the inbox', async ({ assert }) => {
    await boot()
    const { root, control } = mount({ item: unread({ archivedAt: '2026-12-01T10:02:00Z' }) })
    assert.equal(root.dataset.archived, 'true')
    assert.equal(
      control('toggle-archive')!.getAttribute('aria-label'),
      'Move to inbox: Invoice 42 paid'
    )
  })

  test('a completed item shows its result in place of the actions', async ({ assert }) => {
    await boot()
    const done = { action: 0, message: 'Approved', completedAt: '2026-12-01T10:03:00Z' }
    const { root, actions, view } = mount({ item: unread({ result: done }) })
    assert.lengthOf(actions(), 0)
    assert.equal(root.querySelector('[data-inbox-result]')!.textContent, 'Approved')

    view.rerender(
      <NotificationItem
        item={unread({ result: { ...done, message: null } })}
        now={NOW}
        labels={{ resultDone: 'Feito' }}
      />
    )
    assert.equal(root.querySelector('[data-inbox-result]')!.textContent, 'Feito')
  })

  test('shows only the controls allowedActions names', async ({ assert }) => {
    // The server has unread, archive and delete turned off.
    await boot(['read', 'seen'])
    const { control, view } = mount()
    assert.isNotNull(control('toggle-read'))
    assert.isNull(control('toggle-archive'))
    assert.isNull(control('delete'))

    view.rerender(
      <NotificationItem item={unread({ readAt: 'x' })} now={NOW} allowedActions={['delete']} />
    )
    assert.isNull(control('toggle-read'))
    assert.isNull(control('toggle-archive'))
    assert.isNotNull(control('delete'))
    // With nothing to offer, there is no controls row at all.
    view.rerender(<NotificationItem item={unread()} now={NOW} allowedActions={[]} />)
    assert.isNull(view.container.querySelector('[data-inbox-controls]'))
  })

  test('the controls run through the inbox, delete through remove()', async ({ assert }) => {
    const { posts } = await boot()
    const { control } = mount()
    await act(async () => {
      fireEvent.click(control('toggle-read')!)
      fireEvent.click(control('toggle-archive')!)
      fireEvent.click(control('delete')!)
      await tick()
    })
    assert.deepEqual(posts(), [
      `${BASE}/${ID1}/read`,
      `${BASE}/${ID1}/archive`,
      `${BASE}/${ID1}/delete`,
    ])
  })

  test('a click on the item opens it; onItemClick may prevent that', async ({ assert }) => {
    const { bindings, posts } = await boot()
    const clicks: string[] = []
    const { title, view } = mount({
      onItemClick: (clicked, event) => {
        clicks.push(clicked.id)
        event.preventDefault()
      },
    })
    await act(async () => {
      fireEvent.click(title())
      await tick()
    })
    assert.deepEqual(clicks, [ID1])
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(posts(), [])

    view.rerender(<NotificationItem item={unread()} now={NOW} />)
    await act(async () => {
      fireEvent.click(title())
      await tick()
    })
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/invoices/42']
    )
    assert.deepEqual(posts(), [`${BASE}/${ID1}/read`])
  })

  test('a modified click on the title is left to the browser', async ({ assert }) => {
    const { bindings } = await boot()
    const { title } = mount()
    let prevented = true
    await act(async () => {
      prevented = !fireEvent.click(title(), { ctrlKey: true })
      await tick()
    })
    assert.isFalse(prevented)
    assert.lengthOf(bindings.visits, 0)
  })

  test('an item without a safe url has a plain title; a click still marks it read', async ({
    assert,
  }) => {
    const { bindings, posts } = await boot()
    const { title, root } = mount({ item: unread({ url: 'javascript:alert(1)' }) })
    assert.equal(title().tagName, 'SPAN')
    assert.isNull(root.querySelector('[data-inbox-link]'))
    await act(async () => {
      fireEvent.click(root.querySelector('p')!)
      await tick()
    })
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(posts(), [`${BASE}/${ID1}/read`])
  })

  test('clicks on controls, actions and the checkbox do not open the item', async ({ assert }) => {
    const { bindings } = await boot()
    const { control, root } = mount({ selectable: true, onSelect: () => {} })
    await act(async () => {
      fireEvent.click(control('toggle-archive')!)
      fireEvent.click(root.querySelector('[data-inbox-select]')!)
      await tick()
    })
    assert.notInclude(
      bindings.visits.map((v) => v.url),
      '/invoices/42'
    )
  })

  test('an action runs through runItemAction; the running one is busy', async ({ assert }) => {
    const { bindings, client } = await boot()
    const approve = { ...getAction('Approve', '/approve'), method: 'post' as const }
    const { actions } = mount({ item: unread({ actions: [approve, getAction('View', '/v')] }) })
    await act(async () => {
      fireEvent.click(actions()[0])
    })
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/approve']
    )
    assert.deepEqual(client.inbox.store.getSnapshot().pendingActions, { [ID1]: 0 })
    const [running, other] = actions()
    assert.equal(running.getAttribute('aria-busy'), 'true')
    assert.equal(running.getAttribute('aria-disabled'), 'true')
    assert.isNull(other.getAttribute('aria-busy'))
    assert.equal(other.getAttribute('aria-disabled'), 'true')
    // While it runs, a click on the link does nothing, not even the browser's.
    let prevented = false
    await act(async () => {
      prevented = !fireEvent.click(other)
    })
    assert.isTrue(prevented)
    assert.lengthOf(bindings.visits, 1)

    await act(async () => {
      bindings.visits[0].onFinish?.()
      await tick()
    })
    assert.isNull(actions()[0].getAttribute('aria-busy'))
    assert.isNull(actions()[0].getAttribute('aria-disabled'))
  })

  test('a modified click on a GET action is left to the browser and runs nothing', async ({
    assert,
  }) => {
    const { bindings, client } = await boot()
    const { actions } = mount()
    let prevented = true
    await act(async () => {
      prevented = !fireEvent.click(actions()[0], { metaKey: true })
    })
    assert.isFalse(prevented)
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(client.inbox.store.getSnapshot().pendingActions, {})
  })

  test('onAction may handle an action instead', async ({ assert }) => {
    const { bindings } = await boot()
    const seen: Array<[string, number]> = []
    const { actions } = mount({
      onAction: (clicked, index, event) => {
        seen.push([clicked.id, index])
        event.preventDefault()
      },
    })
    await act(async () => {
      fireEvent.click(actions()[1])
    })
    assert.deepEqual(seen, [[ID1, 1]])
    assert.lengthOf(bindings.visits, 0)
  })

  test('a selectable item has a checkbox named after it', async ({ assert }) => {
    await boot()
    const changes: boolean[] = []
    const { root, view } = mount({
      selectable: true,
      selected: false,
      onSelect: (value) => changes.push(value),
    })
    const box = root.querySelector<HTMLInputElement>('[data-inbox-select]')!
    assert.equal(box.getAttribute('aria-label'), 'Select: Invoice 42 paid')
    assert.equal(box.getAttribute('aria-keyshortcuts'), 'X')
    assert.equal(root.dataset.selected, 'false')
    assert.equal(box.closest('label')?.contains(root.querySelector('[data-inbox-media]')), true)
    fireEvent.click(box)
    assert.deepEqual(changes, [true])
    view.rerender(
      <NotificationItem item={unread()} now={NOW} selectable selected onSelect={() => {}} />
    )
    assert.equal(root.dataset.selected, 'true')
    assert.isTrue(root.querySelector<HTMLInputElement>('[data-inbox-select]')!.checked)
  })

  test('media: a safe avatar, else a custom icon, else initials, else the bell', async ({
    assert,
  }) => {
    await boot()
    const media = () => document.querySelector('[data-inbox-media]')!
    const { view } = mount({ item: unread({ actor: { name: 'Ana', avatar: '/a.png' } }) })
    assert.equal(media().querySelector('img')?.getAttribute('src'), '/a.png')

    view.rerender(
      <NotificationItem
        item={unread({ actor: { name: 'Ana', avatar: 'javascript:alert(1)' } })}
        now={NOW}
        icons={{ receipt: <svg data-testid="receipt" /> }}
      />
    )
    assert.isNull(media().querySelector('img'))
    assert.isNotNull(within(media() as HTMLElement).queryByTestId('receipt'))

    view.rerender(<NotificationItem item={unread()} now={NOW} />)
    assert.equal(media().textContent, 'A')

    view.rerender(<NotificationItem item={unread({ actor: null, icon: null })} now={NOW} />)
    assert.isNotNull(media().querySelector('svg'))

    // An unsafe image is left out.
    view.rerender(
      <NotificationItem item={unread({ image: 'data:image/png;base64,x' })} now={NOW} />
    )
    assert.isNull(document.querySelector('img[src^="data:"]'))
  })

  test('labels and classes replace the defaults', async ({ assert }) => {
    await boot()
    const { root, control } = mount({
      labels: { archive: 'Stash', itemControl: '{title} — {action}', unreadState: 'New' },
      classes: { item: 'px-8', title: 'text-lg', control: 'p-3' },
    })
    assert.equal(control('toggle-archive')!.getAttribute('aria-label'), 'Invoice 42 paid — Stash')
    assert.include(root.textContent, 'New: Invoice 42 paid')
    assert.include(root.className, 'px-8')
    assert.notInclude(root.className, 'px-4')
    assert.include(control('toggle-archive')!.className, 'p-3')
  })

  test('the time under a minute reads as just now, in the given locale', async ({ assert }) => {
    await boot()
    const { root, view } = mount({ now: Date.parse('2026-12-01T10:00:30.000Z') })
    assert.equal(root.querySelector('time')!.textContent, 'Just now')
    view.rerender(
      <NotificationItem item={unread()} now={NOW} locale="pt-BR" labels={{ justNow: 'agora' }} />
    )
    assert.equal(root.querySelector('time')!.textContent, 'há 5 minutos')
  })

  test('without the Popover API, the controls show their name as a title', async ({ assert }) => {
    await boot()
    const { control } = mount()
    assert.equal(control('toggle-archive')!.getAttribute('title'), 'Archive (E)')
    assert.equal(control('delete')!.getAttribute('title'), 'Delete')
  })

  test('with the Popover API, a hovered control shows a tooltip with its shortcut', async ({
    assert,
  }) => {
    // happy-dom has neither the Popover API nor Web Animations.
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>
    proto.showPopover = function () {}
    proto.hidePopover = function () {}
    proto.getAnimations = () => []
    proto.animate = () => ({ finished: Promise.resolve() })
    try {
      await boot()
      const { control } = mount()
      const button = control('toggle-archive')!
      assert.isNull(button.getAttribute('title'))
      await act(async () => {
        fireEvent.pointerEnter(button.parentElement!, { pointerType: 'mouse' })
        await tick(350)
      })
      const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')!
      assert.isNotNull(tooltip)
      assert.equal(tooltip.getAttribute('popover'), 'manual')
      assert.equal(tooltip.textContent, 'ArchiveE')
      assert.equal(tooltip.querySelector('kbd')?.textContent, 'E')
      // The control's name already says it ("Archive: Invoice 42 paid") and
      // aria-keyshortcuts the key: the tooltip is for sighted users only.
      assert.isNull(button.getAttribute('aria-describedby'))
    } finally {
      // Unmount while the stubs are still there: the tooltip cleans up.
      cleanup()
      delete proto.showPopover
      delete proto.hidePopover
      delete proto.getAnimations
      delete proto.animate
    }
  })

  test('an item without a safe url is read on click, with no warning and no visit', async ({
    assert,
  }) => {
    const { bindings, posts } = await boot()
    const warnings: unknown[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => void warnings.push(args)
    try {
      const { root } = mount({ item: unread({ url: 'javascript:alert(1)' }) })
      await act(async () => {
        fireEvent.click(root.querySelector('p')!)
        await tick()
      })
    } finally {
      console.warn = original
    }
    assert.deepEqual(warnings, [])
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(posts(), [`${BASE}/${ID1}/read`])
  })

  test('a click that ends a text selection does not open an item without a url', async ({
    assert,
  }) => {
    const { posts } = await boot()
    const { root } = mount({ item: unread({ url: null }) })
    const original = window.getSelection
    window.getSelection = (() => ({ isCollapsed: false })) as unknown as typeof window.getSelection
    try {
      await act(async () => {
        fireEvent.click(root.querySelector('p')!)
        await tick()
      })
    } finally {
      window.getSelection = original
    }
    assert.deepEqual(posts(), [])
  })

  test('a middle click on the title marks the item read and is left to the browser', async ({
    assert,
  }) => {
    const { bindings, posts } = await boot()
    const { title } = mount()
    let prevented = true
    await act(async () => {
      prevented = !fireEvent(
        title(),
        new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })
      )
      await tick()
    })
    assert.isFalse(prevented)
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(posts(), [`${BASE}/${ID1}/read`])
  })

  test('a modified or middle click on a GET action marks the item read', async ({ assert }) => {
    const { bindings, posts } = await boot()
    const { actions } = mount()
    await act(async () => {
      fireEvent.click(actions()[0], { ctrlKey: true })
      await tick()
    })
    assert.deepEqual(posts(), [`${BASE}/${ID1}/read`])
    let prevented = true
    await act(async () => {
      prevented = !fireEvent(
        actions()[0],
        new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })
      )
      await tick()
    })
    assert.isFalse(prevented)
    assert.lengthOf(bindings.visits, 0)
  })

  test('a click on an action of a busy item is swallowed before onAction', async ({ assert }) => {
    const { bindings } = await boot()
    const approve = { ...getAction('Approve', '/approve'), method: 'post' as const }
    const calls: number[] = []
    const { actions } = mount({
      item: unread({ actions: [approve, getAction('View', '/v')] }),
      onAction: (_, index) => calls.push(index),
    })
    await act(async () => {
      fireEvent.click(actions()[0])
    })
    let prevented = false
    await act(async () => {
      prevented = !fireEvent.click(actions()[1])
    })
    assert.isTrue(prevented)
    assert.deepEqual(calls, [0])
    assert.lengthOf(bindings.visits, 1)
  })

  test('an unchanged item does not render again when a sibling changes', async ({ assert }) => {
    await boot()
    const renders: Record<string, number> = { a: 0, b: 0 }
    const counter = (name: string) =>
      function Counter() {
        renders[name]++
        return null
      }
    // Stable across renders, as the props' docs ask.
    const icons = { a: counter('a'), b: counter('b') }
    const first = unread({ icon: 'a', actor: null })
    const second = item(ID2, { icon: 'b', actor: null })
    const view = render(
      <>
        <NotificationItem item={first} now={NOW} icons={icons} />
        <NotificationItem item={second} now={NOW} icons={icons} />
      </>
    )
    const before = { ...renders }
    view.rerender(
      <>
        <NotificationItem item={first} now={NOW} icons={icons} />
        <NotificationItem item={{ ...second, title: 'Changed' }} now={NOW} icons={icons} />
      </>
    )
    assert.equal(renders.a, before.a)
    assert.equal(renders.b, before.b + 1)
  })

  test('selecting one item of a list renders only that item again', async ({ assert }) => {
    await boot()
    const renders: Record<string, number> = { a: 0, b: 0 }
    const counter = (name: string) =>
      function Counter() {
        renders[name]++
        return null
      }
    const icons = { a: counter('a'), b: counter('b') }
    const groups = groupItems([
      unread({ icon: 'a', actor: null, group: null }),
      item(ID2, { icon: 'b', actor: null, group: null }),
    ])
    const onSelect = () => {}
    const list = (selected: string[]) => (
      <ul>
        {groups.map((g) => (
          <ItemGroup
            key={g.key}
            group={g}
            now={NOW}
            icons={icons}
            selectable
            selectedIds={new Set(selected)}
            onSelect={onSelect}
          />
        ))}
      </ul>
    )
    const view = render(list([]))
    const before = { ...renders }
    view.rerender(list([ID2]))
    assert.equal(renders.a, before.a)
    assert.equal(renders.b, before.b + 1)
  })

  test('renders on the server without a window', ({ assert }) => {
    const html = withoutWindow(() =>
      renderToString(<NotificationItem item={unread()} now={NOW} locale="en" />)
    )
    assert.include(html, 'data-inbox-title')
    assert.include(html, 'Invoice 42 paid')
    assert.include(html, '5 minutes ago')
  })
})

test.group('ItemGroup', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  const thread = [
    item(ID1, { group: 'invoice-42', title: 'First' }),
    item(ID2, { group: 'invoice-42', title: 'Second' }),
    item('0192f1c0-7a3b-7c1e-9d4f-000000000001', { group: 'invoice-42', title: 'Third' }),
  ]

  test('a group of three shows one item and "Show 2 more"', async ({ assert }) => {
    await boot()
    const [first] = groupItems(thread)
    const view = render(
      <ul>
        <ItemGroup group={first} now={NOW} />
      </ul>
    )
    const items = () => [...view.container.querySelectorAll<HTMLElement>('[data-inbox-item]')]
    assert.lengthOf(items(), 1)
    assert.equal(items()[0].dataset.inboxId, ID1)
    assert.equal(items()[0].tabIndex, 0)
    assert.equal(items()[0].tagName, 'LI')
    const toggle = view.container.querySelector<HTMLButtonElement>('[data-inbox-group-toggle]')!
    assert.equal(toggle.textContent, 'Show 2 more')
    assert.equal(toggle.getAttribute('aria-expanded'), 'false')
    assert.isNull(toggle.getAttribute('aria-controls'))

    toggle.focus()
    fireEvent.click(toggle)
    assert.equal(toggle.getAttribute('aria-expanded'), 'true')
    const list = document.getElementById(toggle.getAttribute('aria-controls')!)!
    assert.equal(list.tagName, 'UL')
    assert.deepEqual(
      [...list.querySelectorAll<HTMLElement>('[data-inbox-title]')].map((t) => t.textContent),
      ['Second', 'Third']
    )
    assert.equal(toggle.textContent, 'Show less')
    assert.strictEqual(document.activeElement, toggle)

    fireEvent.click(toggle)
    assert.lengthOf(items(), 1)
    assert.strictEqual(document.activeElement, toggle)
  })

  test('the list item carries the state, selection and a ref for the seen tracker', async ({
    assert,
  }) => {
    await boot()
    const refs: string[] = []
    const selected: Array<[string, boolean]> = []
    const [single] = groupItems([item(ID2, { group: null, seenAt: 'x' })])
    render(
      <ul>
        <ItemGroup
          group={single}
          now={NOW}
          selectable
          selectedIds={new Set([ID2])}
          onSelect={(id, value) => selected.push([id, value])}
          itemRef={(it) => (el) => {
            if (el) refs.push(it.id)
          }}
        />
      </ul>
    )
    const li = document.querySelector<HTMLElement>('[data-inbox-item]')!
    assert.equal(li.dataset.read, 'false')
    assert.equal(li.dataset.seen, 'true')
    assert.equal(li.dataset.archived, 'false')
    assert.isNull(document.querySelector('[data-inbox-group-toggle]'))
    assert.deepEqual(refs, [ID2])
    const box = li.querySelector<HTMLInputElement>('[data-inbox-select]')!
    assert.isTrue(box.checked)
    fireEvent.click(box)
    assert.deepEqual(selected, [[ID2, false]])
  })

  test('renderItem replaces the item and receives the built-in props', async ({ assert }) => {
    await boot()
    const [first] = groupItems(thread)
    render(
      <ul>
        <ItemGroup
          group={first}
          now={NOW}
          renderItem={(it, now, props) =>
            it.id === ID1 ? <p data-custom={now}>{it.title}</p> : <NotificationItem {...props} />
          }
        />
      </ul>
    )
    assert.equal(document.querySelector('[data-custom]')?.textContent, 'First')
    assert.equal(document.querySelector('[data-custom]')?.getAttribute('data-custom'), String(NOW))
  })
})
