// Adapted from inertiaui/notifications (react/src/NotificationItem.tsx, ItemGroup.tsx, Tooltip.tsx behaviour, js/notificationCenterSlots.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { createRef } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import {
  ItemGroup,
  NotificationItem,
  Tooltip,
  groupItems,
  type NotificationItemProps,
  type SnoozeOption,
} from '../../../src/client/react/index.ts'
import { BUSY_DELAY_MS } from '../../../src/client/react/notification_item.tsx'
import { icons as builtInIcons } from '../../../src/client/ui/icons.ts'
import {
  setTranslations,
  registerDefaults,
  resetTranslations,
} from '../../../src/client/ui/translations.ts'
import { DEFAULT_TRANSLATIONS } from '../../../src/client/ui/translations/all.ts'
import type { ActionData, InboxItem } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, initAll } from '../helpers.ts'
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
  const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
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
    // Snooze (H, a toggle of its times) and mute (an item of a thread).
    assert.equal(control('snooze')!.getAttribute('aria-label'), 'Snooze: Invoice 42 paid')
    assert.equal(control('snooze')!.getAttribute('aria-keyshortcuts'), 'H')
    assert.equal(control('snooze')!.getAttribute('aria-expanded'), 'false')
    assert.equal(control('mute')!.getAttribute('aria-label'), 'Mute thread: Invoice 42 paid')
    assert.deepEqual(
      [...root.querySelectorAll('[data-inbox-controls] button')].map((b) =>
        b.getAttributeNames().find((n) => n.startsWith('data-inbox-'))
      ),
      [
        'data-inbox-toggle-read',
        'data-inbox-snooze',
        'data-inbox-mute',
        'data-inbox-toggle-archive',
        'data-inbox-delete',
      ]
    )
    // One actor: no actors line; not snoozed or muted: no notes.
    assert.isNull(root.querySelector('[data-inbox-actors]'))
    assert.isNull(root.querySelector('[data-inbox-snoozed-until]'))
    assert.isNull(root.querySelector('[data-inbox-muted]'))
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
      onItemClick: (event, clicked) => {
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
      onAction: (event, clicked, index) => {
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

  // Fails if an announcement does not say what it is to a screen
  // reader, offers mute, names its delete "Delete", or draws the bell.
  test('an announcement: its label, its controls and the megaphone', async ({ assert }) => {
    await boot()
    const ann = unread({
      announcement: true,
      expiresAt: null,
      actor: null,
      actors: [],
      actorCount: 0,
      icon: null,
      group: 'never',
    })
    const { root, title, control, view } = mount({ item: ann })
    assert.equal(title().parentElement!.textContent, 'Unread: Announcement: Invoice 42 paid')
    // Absent, not disabled.
    assert.isNull(control('mute'))
    assert.equal(control('delete')!.getAttribute('aria-label'), 'Remove: Invoice 42 paid')
    assert.equal(
      control('toggle-read')!.getAttribute('aria-label'),
      'Mark as read: Invoice 42 paid'
    )
    const path = () => root.querySelector('[data-inbox-media] path')?.getAttribute('d')
    assert.equal(path(), builtInIcons.announcement)

    // Its own icon wins over the megaphone.
    view.rerender(
      <NotificationItem
        item={{ ...ann, icon: 'receipt', readAt: '2026-12-01T10:01:00.000Z' }}
        now={NOW}
        icons={{ receipt: <svg data-testid="receipt" /> }}
      />
    )
    assert.isNotNull(within(root).queryByTestId('receipt'))
    assert.equal(title().parentElement!.textContent, 'Announcement: Invoice 42 paid')

    // A notification keeps the bell and its texts.
    view.rerender(<NotificationItem item={unread({ actor: null, icon: null })} now={NOW} />)
    assert.equal(path(), builtInIcons.notification)
    assert.equal(title().parentElement!.textContent, 'Unread: Invoice 42 paid')
  })

  test('the announcement label in another language, and from labels', async ({ assert }) => {
    await boot()
    setTranslations({ inbox_announcement: 'Anúncio', inbox_unread_state: 'Não lida' })
    try {
      const ann = unread({ announcement: true, readAt: '2026-12-01T10:01:00.000Z' })
      const { title, view } = mount({ item: ann })
      assert.equal(title().parentElement!.textContent, 'Anúncio: Invoice 42 paid')
      view.rerender(<NotificationItem item={ann} now={NOW} labels={{ announcement: 'Aviso' }} />)
      assert.equal(title().parentElement!.textContent, 'Aviso: Invoice 42 paid')
    } finally {
      resetTranslations()
      registerDefaults(DEFAULT_TRANSLATIONS)
    }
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
      onAction: (_event, _item, index) => calls.push(index),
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

  // Fails if the snooze button does not open its times in the row, they do not take the
  // focus, or a choice snoozes with a time from when they opened (not the click).
  test('snooze opens its times in the row; a choice snoozes until the time of the click', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    const asked: Date[] = []
    const base = Date.parse('2030-01-01T09:00:00.000Z')
    // Each call answers a later time, so the test sees which call the request used.
    const snooze = (at: Date): SnoozeOption[] => {
      asked.push(at)
      return [{ key: 'soon', label: 'Soon', until: new Date(base + asked.length * 3_600_000) }]
    }
    const { root, control } = mount({ snooze })
    await act(async () => fireEvent.click(control('snooze')!))
    const times = root.querySelector<HTMLElement>('[data-inbox-snooze-options]')!
    assert.equal(times.getAttribute('role'), 'group')
    assert.equal(times.getAttribute('aria-label'), 'Snooze until')
    assert.equal(control('snooze')!.getAttribute('aria-expanded'), 'true')
    assert.equal(control('snooze')!.getAttribute('aria-controls'), times.id)
    const option = times.querySelector<HTMLButtonElement>('[data-inbox-snooze-option="soon"]')!
    assert.include(option.textContent, 'Soon')
    assert.equal(document.activeElement, option)
    assert.lengthOf(asked, 1)

    await act(async () => {
      fireEvent.click(option)
      await tick()
    })
    assert.lengthOf(asked, 2)
    const sent = bindings.requests.find((r) => r.url === `${BASE}/${ID1}/snooze`)!
    assert.equal(sent.data!.until, new Date(base + 2 * 3_600_000).toISOString())
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
  })

  // Fails if Escape in the times leaves them open, loses the focus, or reaches the panel or
  // a modal around it (a listener on the document would close them).
  test('Escape in the snooze times closes them and focuses the button, and stops there', async ({
    assert,
  }) => {
    await boot()
    const { root, control } = mount()
    await act(async () => fireEvent.click(control('snooze')!))
    const option = root.querySelector<HTMLElement>('[data-inbox-snooze-option]')!
    let reached = false
    const onDocument = () => (reached = true)
    document.addEventListener('keydown', onDocument)
    let prevented = false
    try {
      await act(async () => {
        prevented = !fireEvent.keyDown(option, { key: 'Escape' })
      })
    } finally {
      document.removeEventListener('keydown', onDocument)
    }
    assert.isTrue(prevented)
    assert.isFalse(reached)
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
    assert.equal(document.activeElement, control('snooze'))
    assert.equal(control('snooze')!.getAttribute('aria-expanded'), 'false')
    // The built-in times by default: tomorrow at least.
    await act(async () => fireEvent.click(control('snooze')!))
    assert.isNotNull(root.querySelector('[data-inbox-snooze-option="tomorrow"]'))
    await act(async () => fireEvent.click(control('snooze')!))
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
  })

  // Fails if closing the times from a focused time (H, the button) loses the focus.
  test('closing the times from one of them gives the focus back to the button', async ({
    assert,
  }) => {
    await boot()
    const { root, control } = mount()
    await act(async () => fireEvent.click(control('snooze')!))
    assert.isNotNull(root.querySelector('[data-inbox-snooze-option]'))
    assert.isTrue(
      root.querySelector('[data-inbox-snooze-options]')!.contains(document.activeElement)
    )
    // H presses the button while a time has the focus.
    await act(async () => fireEvent.click(control('snooze')!))
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
    assert.strictEqual(document.activeElement, control('snooze'))
  })

  // Fails if a choice that no longer exists at the click (the clock moved past midnight,
  // "Next week" is tomorrow now) snoozes nothing and says nothing.
  test('a time gone by the click shows the fresh times instead of doing nothing', async ({
    assert,
  }) => {
    const { posts } = await boot()
    const zone = process.env.TZ
    process.env.TZ = 'UTC'
    const RealDate = Date
    let at = RealDate.parse('2026-12-05T23:00:00.000Z') // Saturday, 23:00
    class FakeDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(at)
        else super(...(args as [number]))
      }
      static now() {
        return at
      }
    }
    globalThis.Date = FakeDate as DateConstructor
    try {
      const { root, control } = mount()
      await act(async () => fireEvent.click(control('snooze')!))
      const keys = () =>
        [...root.querySelectorAll<HTMLElement>('[data-inbox-snooze-option]')].map(
          (el) => el.dataset.inboxSnoozeOption
        )
      assert.deepEqual(keys(), ['tomorrow', 'nextWeek'])
      // Sunday 00:30: next Monday is tomorrow, so "Next week" is gone.
      at = RealDate.parse('2026-12-06T00:30:00.000Z')
      await act(async () => {
        fireEvent.click(root.querySelector('[data-inbox-snooze-option="nextWeek"]')!)
        await tick()
      })
      assert.deepEqual(posts(), [])
      assert.deepEqual(keys(), ['laterToday', 'tomorrow'])
      assert.strictEqual(document.activeElement, root.querySelector('[data-inbox-snooze-option]'))
    } finally {
      globalThis.Date = RealDate
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })

  // Fails if the times that close because the button stopped offering snooze (snoozed or
  // archived elsewhere) leave the focus on nothing.
  test('times closed by a change elsewhere give the focus to the button, else the row', async ({
    assert,
  }) => {
    await boot()
    const tree = (over: Partial<InboxItem>) => (
      <ul>
        <li tabIndex={0} data-inbox-item="" data-inbox-id={ID1}>
          <NotificationItem item={unread(over)} now={NOW} locale="en" />
        </li>
      </ul>
    )
    const view = render(tree({}))
    const snoozeButton = () => view.container.querySelector<HTMLElement>('[data-inbox-snooze]')
    await act(async () => fireEvent.click(snoozeButton()!))
    assert.isNotNull(view.container.querySelector('[data-inbox-snooze-option]'))
    // Snoozed in another tab: the button now unsnoozes.
    view.rerender(tree({ snoozedUntil: '2026-12-02T09:00:00.000Z' }))
    assert.isNull(view.container.querySelector('[data-inbox-snooze-options]'))
    assert.strictEqual(document.activeElement, snoozeButton())

    view.rerender(tree({}))
    await act(async () => fireEvent.click(snoozeButton()!))
    // Archived elsewhere: no snooze button at all, the row takes the focus.
    view.rerender(tree({ archivedAt: '2026-12-01T10:02:00Z' }))
    assert.isNull(snoozeButton())
    assert.strictEqual(document.activeElement, view.container.querySelector('li'))
  })

  // Fails if the times outlive the focus leaving the row, or two rows show theirs at once.
  test('the times close when the focus leaves the row, or another row opens its own', async ({
    assert,
  }) => {
    await boot()
    const outside = document.body.appendChild(document.createElement('button'))
    try {
      const view = render(
        <>
          <NotificationItem item={unread()} now={NOW} locale="en" />
          <NotificationItem item={item(ID2)} now={NOW} locale="en" />
        </>
      )
      const [first, second] = [
        ...view.container.querySelectorAll<HTMLElement>('[data-inbox-builtin]'),
      ]
      const open = (row: HTMLElement) =>
        act(async () => fireEvent.click(row.querySelector('[data-inbox-snooze]')!))
      await open(first)
      await open(second)
      assert.isNull(first.querySelector('[data-inbox-snooze-options]'))
      assert.isNotNull(second.querySelector('[data-inbox-snooze-options]'))
      assert.isTrue(second.contains(document.activeElement))
      await act(async () => {
        outside.focus()
      })
      assert.isNull(second.querySelector('[data-inbox-snooze-options]'))
      assert.strictEqual(document.activeElement, outside)
    } finally {
      outside.remove()
    }
  })

  // Fails if a change waiting for a slow server shows nothing on the row or its control.
  test('a change in flight marks the row and the control that was pressed busy', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    let answer!: (value: unknown) => void
    bindings.respond(() => new Promise((resolve) => (answer = resolve)) as never)
    const { root, control } = mount()
    await act(async () => {
      fireEvent.click(control('toggle-archive')!)
      await tick()
    })
    // Not at once: only a change still waiting after BUSY_DELAY_MS is marked.
    assert.isNull(root.getAttribute('aria-busy'))
    await act(async () => {
      await tick(BUSY_DELAY_MS + 20)
    })
    assert.equal(root.getAttribute('aria-busy'), 'true')
    assert.equal(control('toggle-archive')!.getAttribute('aria-busy'), 'true')
    assert.isNull(control('toggle-read')!.getAttribute('aria-busy'))
    await act(async () => {
      answer(ok({ change: { action: 'archive', ids: [ID1] }, counts: counts(0, 0, 9) }))
      await tick()
    })
    assert.isNull(root.getAttribute('aria-busy'))
    assert.isNull(control('toggle-archive')!.getAttribute('aria-busy'))
  })

  // Fails if `late` outlives the change it was armed for: a second change that follows a
  // slow one with no settled render in between would show busy at once.
  test('a new change after a slow one waits BUSY_DELAY_MS again before marking the row', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    bindings.respond(() => new Promise(() => {}) as never)
    const { root, control } = mount()
    await act(async () => {
      fireEvent.click(control('toggle-archive')!)
      await tick()
    })
    await act(async () => {
      await tick(BUSY_DELAY_MS + 20)
    })
    assert.equal(root.getAttribute('aria-busy'), 'true')
    await act(async () => {
      fireEvent.click(control('toggle-read')!)
      await tick()
    })
    assert.isNull(root.getAttribute('aria-busy'))
    assert.isNull(control('toggle-read')!.getAttribute('aria-busy'))
    await act(async () => {
      await tick(BUSY_DELAY_MS + 20)
    })
    assert.equal(root.getAttribute('aria-busy'), 'true')
    assert.equal(control('toggle-read')!.getAttribute('aria-busy'), 'true')
  })

  // Fails if a fast change marks the row busy at all (the busy mark flickers on every
  // click), or the timer of a change in flight outlives the item that unmounts.
  test('a change answered before BUSY_DELAY_MS never marks the row; unmounting clears the timer', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    let answer!: (value: unknown) => void
    bindings.respond(() => new Promise((resolve) => (answer = resolve)) as never)
    const { root, control, view } = mount()
    const seen: string[] = []
    const observer = new MutationObserver(() => {
      if (root.getAttribute('aria-busy') !== null) seen.push('row')
      if ((control('toggle-archive')?.getAttribute('aria-busy') ?? null) !== null)
        seen.push('control')
    })
    observer.observe(root, { attributes: true, subtree: true })
    // The click and the answer in separate acts, 50 ms apart: the change in flight renders
    // in between, so a row marked busy at once (no delay) is seen.
    await act(async () => {
      fireEvent.click(control('toggle-archive')!)
      await tick()
    })
    await act(async () => {
      await tick(50)
    })
    await act(async () => {
      answer(ok({ change: { action: 'archive', ids: [ID1] }, counts: counts(0, 0, 9) }))
      await tick()
    })
    await act(async () => {
      await tick(BUSY_DELAY_MS + 20)
    })
    observer.disconnect()
    assert.deepEqual(seen, [])
    assert.isNull(root.getAttribute('aria-busy'))

    // A change in flight when the item leaves: its timer is cleared with it.
    const realSet = globalThis.setTimeout
    const realClear = globalThis.clearTimeout
    const armed = new Set<unknown>()
    globalThis.setTimeout = ((fn: () => void, ms?: number) => {
      const handle = realSet(fn, ms)
      if (ms === BUSY_DELAY_MS) armed.add(handle)
      return handle
    }) as typeof setTimeout
    globalThis.clearTimeout = ((handle: unknown) => {
      armed.delete(handle)
      realClear(handle as never)
    }) as typeof clearTimeout
    try {
      await act(async () => {
        fireEvent.click(control('toggle-read')!)
        await tick()
      })
      assert.equal(armed.size, 1)
      view.unmount()
      assert.equal(armed.size, 0)
    } finally {
      globalThis.setTimeout = realSet
      globalThis.clearTimeout = realClear
    }
  })

  // Fails if times closed by a click on empty page space (a blur to nothing) put the focus
  // back on the snooze button: its controls would show again and Space reopen the times.
  test('times closed by focus leaving to nothing do not take the focus back', async ({
    assert,
  }) => {
    await boot()
    const { root, control } = mount()
    await act(async () => fireEvent.click(control('snooze')!))
    const option = root.querySelector<HTMLElement>('[data-inbox-snooze-option]')!
    assert.strictEqual(document.activeElement, option)
    await act(async () => {
      option.blur()
    })
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
    assert.notStrictEqual(document.activeElement, control('snooze'))
    // Closed by any other path, the focus still goes back to the button.
    await act(async () => fireEvent.click(control('snooze')!))
    await act(async () => {
      fireEvent.keyDown(root.querySelector('[data-inbox-snooze-option]')!, { key: 'Escape' })
    })
    assert.strictEqual(document.activeElement, control('snooze'))
  })

  // Fails if a mousedown on a time lets the focus move (WebKit focuses no button on a click:
  // the focus went to the row or nowhere, the times closed before the click, and the choice
  // was lost), or if the blur rule ignores the row around the item (the focus moved there).
  test('a time chosen as WebKit clicks and taps is sent', async ({ assert }) => {
    const { posts } = await boot()
    const view = render(
      <ul>
        <li data-inbox-item="" data-inbox-id={ID1} tabIndex={0}>
          <NotificationItem item={unread()} now={NOW} locale="en" />
        </li>
      </ul>
    )
    const row = view.container.querySelector<HTMLElement>('[data-inbox-item]')!
    const root = row.querySelector<HTMLElement>('[data-inbox-builtin]')!
    const snooze = () => root.querySelector<HTMLElement>('[data-inbox-snooze]')!
    const time = () => root.querySelector<HTMLElement>('[data-inbox-snooze-option]')!

    // The browser keeps the focus where it is: the mousedown is prevented.
    await act(async () => fireEvent.click(snooze()))
    let moved = false
    await act(async () => {
      moved = fireEvent.mouseDown(time().querySelector('span') ?? time())
    })
    assert.isFalse(moved)
    await act(async () => fireEvent.click(time()))
    assert.lengthOf(posts(), 1)
    assert.match(posts()[0], /\/snooze$/)

    // Where the focus moves anyway, to the row (WebKit focuses the nearest focusable
    // ancestor): the times stay for the click.
    await act(async () => fireEvent.click(snooze()))
    await act(async () => {
      fireEvent.blur(time(), { relatedTarget: row })
      row.focus()
    })
    assert.isNotNull(root.querySelector('[data-inbox-snooze-options]'))
    await act(async () => fireEvent.click(time()))
    assert.lengthOf(posts(), 2)
  })

  // Fails if times whose focus moved to the row itself (a click on non-focusable row
  // content) stay open once the focus leaves the row: the item's own blur never sees the
  // row's, so without a listener on the row a click on empty page space no longer closes them.
  test('times whose focus went to the row close when the focus then leaves the row', async ({
    assert,
  }) => {
    await boot()
    const view = render(
      <ul>
        <li data-inbox-item="" data-inbox-id={ID1} tabIndex={0}>
          <NotificationItem item={unread()} now={NOW} locale="en" />
        </li>
      </ul>
    )
    const row = view.container.querySelector<HTMLElement>('[data-inbox-item]')!
    const root = row.querySelector<HTMLElement>('[data-inbox-builtin]')!
    const snooze = () => root.querySelector<HTMLElement>('[data-inbox-snooze]')!
    const time = () => root.querySelector<HTMLElement>('[data-inbox-snooze-option]')!
    const outside = document.createElement('button')
    document.body.append(outside)
    try {
      await act(async () => fireEvent.click(snooze()))
      await act(async () => row.focus())
      assert.isNotNull(root.querySelector('[data-inbox-snooze-options]'))
      // Back into the times and out to the row again: still open.
      await act(async () => time().focus())
      await act(async () => row.focus())
      assert.isNotNull(root.querySelector('[data-inbox-snooze-options]'))
      // Out of the row: closed, and the focus stays where the user put it.
      await act(async () => outside.focus())
      assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
      assert.strictEqual(document.activeElement, outside)

      // Opened again, Escape still closes and focuses the button; the row's listener
      // from before is gone (leaving the row now closes nothing that is open).
      await act(async () => fireEvent.click(snooze()))
      await act(async () => {
        fireEvent.keyDown(time(), { key: 'Escape' })
      })
      assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
      assert.strictEqual(document.activeElement, snooze())
    } finally {
      outside.remove()
    }
  })

  // Fails if fresh times replace the stale ones in silence (a screen reader user hears
  // nothing), or the focus jumps to the first time when the chosen one still exists.
  test('fresh times at the click are announced and keep the focus on the same choice', async ({
    assert,
  }) => {
    const { posts } = await boot()
    let calls = 0
    // The second call (the click) finds "Soon" gone by: the same key, a past time.
    const snooze = (at: Date): SnoozeOption[] => {
      calls++
      const late = calls === 2 ? -60_000 : 3_600_000
      return [
        { key: 'later', label: 'Later', until: new Date(at.getTime() + 7_200_000) },
        { key: 'soon', label: 'Soon', until: new Date(at.getTime() + late) },
      ]
    }
    const { root, control } = mount({ snooze })
    await act(async () => fireEvent.click(control('snooze')!))
    const status = () => root.querySelector<HTMLElement>('[data-inbox-snooze-status]')
    assert.equal(status()?.getAttribute('aria-live'), 'polite')
    assert.equal(status()?.textContent, '')
    await act(async () => {
      fireEvent.click(root.querySelector('[data-inbox-snooze-option="soon"]')!)
      await tick()
    })
    assert.deepEqual(posts(), [])
    assert.equal(status()?.textContent, 'The times were updated')
    assert.strictEqual(
      document.activeElement,
      root.querySelector('[data-inbox-snooze-option="soon"]')
    )
    // Opened again: nothing to announce.
    await act(async () => fireEvent.click(control('snooze')!))
    await act(async () => fireEvent.click(control('snooze')!))
    assert.equal(status()?.textContent, '')
  })

  // Fails if the Snoozed list (or a snoozed item) opens the times instead of unsnoozing.
  test('in the Snoozed list, and on a snoozed item, the button unsnoozes at once', async ({
    assert,
  }) => {
    const { posts } = await boot()
    const { root, control, view } = mount({ filter: 'snoozed' })
    assert.equal(control('snooze')!.getAttribute('aria-label'), 'Unsnooze: Invoice 42 paid')
    assert.isNull(control('snooze')!.getAttribute('aria-expanded'))
    await act(async () => {
      fireEvent.click(control('snooze')!)
      await tick()
    })
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
    // Unsnoozed straight away, then again for a snoozed item in any list.
    view.rerender(
      <NotificationItem
        item={unread({ snoozedUntil: '2026-12-02T09:00:00.000Z' })}
        now={NOW}
        locale="en"
      />
    )
    assert.equal(control('snooze')!.getAttribute('aria-label'), 'Unsnooze: Invoice 42 paid')
    await act(async () => {
      fireEvent.click(control('snooze')!)
      await tick()
    })
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
    assert.deepEqual(posts(), [`${BASE}/${ID1}/unsnooze`, `${BASE}/${ID1}/unsnooze`])
  })

  // Fails if a snoozed item shows its relative time, or the line's text is not the label's.
  test('a snoozed item shows "Snoozed until" in place of its time', async ({ assert }) => {
    await boot()
    const until = '2026-12-01T15:00:00.000Z'
    const { root, view } = mount({ item: unread({ snoozedUntil: until }) })
    const line = root.querySelector<HTMLElement>('[data-inbox-snoozed-until]')!
    assert.isNull(root.querySelector('time'))
    assert.match(line.textContent!, /^Snoozed until \S/)
    view.rerender(
      <NotificationItem
        item={unread({ snoozedUntil: until })}
        now={NOW}
        labels={{ snoozedUntil: 'Back at {time}' }}
      />
    )
    assert.match(root.querySelector('[data-inbox-snoozed-until]')!.textContent!, /^Back at \S/)
    // Once the snooze ended (the minute clock passed it), the time shows again.
    view.rerender(
      <NotificationItem
        item={unread({ snoozedUntil: until })}
        now={Date.parse('2026-12-01T16:00:00.000Z')}
      />
    )
    assert.isNull(root.querySelector('[data-inbox-snoozed-until]'))
    assert.isNotNull(root.querySelector('time'))
  })

  // Fails if mute does not follow `muted` (label, note) or does not reach the store by group.
  test('mute: the label and the note follow the thread; a click mutes through the store', async ({
    assert,
  }) => {
    const { posts } = await boot()
    const { root, control, view } = mount()
    await act(async () => {
      fireEvent.click(control('mute')!)
      await tick()
    })
    assert.deepEqual(posts(), [`${BASE}/${ID1}/mute`])
    view.rerender(<NotificationItem item={unread({ muted: true })} now={NOW} locale="en" />)
    assert.equal(control('mute')!.getAttribute('aria-label'), 'Unmute thread: Invoice 42 paid')
    assert.equal(root.querySelector('[data-inbox-muted]')!.textContent, 'Thread muted')
    // No thread, no mute.
    view.rerender(<NotificationItem item={unread({ group: null })} now={NOW} locale="en" />)
    assert.isNull(control('mute'))
  })

  // Fails if any snooze or mute part renders while the server does not allow it.
  test('without snooze and mute in allowedActions, none of their parts render', async ({
    assert,
  }) => {
    await boot(['read', 'seen', 'unread', 'archive', 'unarchive', 'delete'])
    const { root, control } = mount({
      item: unread({ muted: true, snoozedUntil: '2026-12-02T09:00:00.000Z' }),
    })
    assert.isNull(control('snooze'))
    assert.isNull(control('mute'))
    assert.isNull(root.querySelector('[data-inbox-muted]'))
    assert.isNull(root.querySelector('[data-inbox-snoozed-until]'))
    assert.isNotNull(root.querySelector('time'))
  })

  // Fails if the actors of a collapsed item do not stack (three at most, newest on top) or
  // their text does not count the others.
  test('actors: up to three stacked avatars, initials without a safe one, and the text', async ({
    assert,
  }) => {
    await boot()
    const actors = [
      { name: 'Sophie Martin', avatar: '/img/sophie.png' },
      { name: 'Maria', avatar: 'javascript:alert(1)' },
      { name: 'Ana', avatar: null },
      { name: 'Joe', avatar: null },
    ]
    const { root, view } = mount({ item: unread({ actors, actorCount: 4 }) })
    const line = root.querySelector<HTMLElement>('[data-inbox-actors]')!
    const stack = [...line.querySelectorAll<HTMLElement>('[aria-hidden="true"] > span')]
    assert.lengthOf(stack, 3)
    assert.equal(stack[0].querySelector('img')?.getAttribute('src'), '/img/sophie.png')
    assert.equal(stack[1].textContent, 'M')
    assert.equal(stack[2].textContent, 'A')
    assert.deepEqual(
      stack.map((el) => el.style.zIndex),
      ['3', '2', '1']
    )
    assert.equal(line.textContent, 'MASophie Martin and 3 others')
    view.rerender(
      <NotificationItem item={unread({ actors, actorCount: 2 })} now={NOW} locale="en" />
    )
    assert.include(
      root.querySelector('[data-inbox-actors]')!.textContent,
      'Sophie Martin and Maria'
    )
  })

  // Fails if the "Snoozed until" line breaks hydration when the browser's zone differs from
  // the server's, or the rest of the row's markup differs.
  test('server render of a snoozed row hydrates in another time zone without a mismatch', async ({
    assert,
  }) => {
    await boot()
    const zone = process.env.TZ
    const row = (
      <NotificationItem
        item={unread({ snoozedUntil: '2026-12-01T15:00:00.000Z' })}
        now={NOW}
        allowedActions={['snooze', 'unsnooze']}
        locale="en"
      />
    )
    process.env.TZ = 'UTC'
    const html = withoutWindow(() => renderToString(row))
    assert.include(html, 'data-inbox-snoozed-until')
    assert.include(html, 'Snoozed until 3:00')
    process.env.TZ = 'Asia/Tokyo'
    const container = document.createElement('div')
    container.innerHTML = html
    document.body.append(container)
    const errors: string[] = []
    const original = console.error
    console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '))
    let root: ReturnType<typeof hydrateRoot> | undefined
    try {
      await act(async () => {
        root = hydrateRoot(container, row, {
          onRecoverableError: (error) => errors.push(String(error)),
        })
      })
      assert.deepEqual(errors, [])
      // The row hydrated in place: the same line, and every control.
      assert.isNotNull(container.querySelector('[data-inbox-snoozed-until]'))
      assert.isNotNull(container.querySelector('[data-inbox-snooze]'))
    } finally {
      console.error = original
      await act(async () => root?.unmount())
      container.remove()
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })

  // Fails if the time's title (its absolute date) keeps the server's zone for the whole
  // mount after hydration: React never patches an attribute that hydrated as is.
  test("the time's title is the browser's zone right after hydration", async ({ assert }) => {
    await boot()
    const zone = process.env.TZ
    const row = <NotificationItem item={unread()} now={NOW} locale="en" />
    process.env.TZ = 'UTC'
    const html = withoutWindow(() => renderToString(row))
    assert.include(html, '10:00')
    process.env.TZ = 'Asia/Tokyo'
    const container = document.createElement('div')
    container.innerHTML = html
    document.body.append(container)
    const errors: string[] = []
    const original = console.error
    console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '))
    let root: ReturnType<typeof hydrateRoot> | undefined
    try {
      await act(async () => {
        root = hydrateRoot(container, row, {
          onRecoverableError: (error) => errors.push(String(error)),
        })
      })
      assert.deepEqual(errors, [])
      // 10:00 UTC is 19:00 in Tokyo.
      const title = container.querySelector('time')!.getAttribute('title')!
      assert.include(title.replace(/\s/g, ' '), '7:00 PM')
    } finally {
      console.error = original
      await act(async () => root?.unmount())
      container.remove()
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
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

  // Fails if an announcement's row is not marked for styling, or a
  // notification's carries the attribute at all.
  test('data-announcement only on an announcement', async ({ assert }) => {
    await boot()
    const groups = groupItems([
      item(ID1, { announcement: true, group: null }),
      item(ID2, { group: null }),
      item('x', { announcement: false, group: null }),
    ])
    const view = render(
      <ul>
        {groups.map((g) => (
          <ItemGroup key={g.key} group={g} now={NOW} />
        ))}
      </ul>
    )
    const rows = [...view.container.querySelectorAll<HTMLElement>('[data-inbox-item]')]
    assert.deepEqual(
      rows.map((r) => r.getAttribute('data-announcement')),
      ['true', null, null]
    )
  })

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

/**
 * The Popover API and `:focus-visible` (as after a key press), which
 * happy-dom lacks, for `fn`: the tooltips run as in a browser.
 */
async function withKeyboardBrowser(fn: () => Promise<void>) {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>
  const matches = Element.prototype.matches
  proto.showPopover = function () {}
  proto.hidePopover = function () {}
  proto.getAnimations = () => []
  proto.animate = () => ({ finished: Promise.resolve(), cancel() {} })
  Element.prototype.matches = function (this: Element, selector: string) {
    if (selector === ':focus-visible') return this === document.activeElement
    if (selector === ':popover-open') return false
    return matches.call(this, selector)
  } as typeof matches
  try {
    await fn()
  } finally {
    // Unmount while the stubs are still there: the tooltips clean up.
    cleanup()
    getNotificationsClient()?.destroy()
    Element.prototype.matches = matches
    delete proto.showPopover
    delete proto.hidePopover
    delete proto.getAnimations
    delete proto.animate
  }
}

test.group('NotificationItem | no tooltip on the focus the snooze times give back', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  const tooltip = () => document.querySelector<HTMLElement>('[role="tooltip"]')
  const later = (): SnoozeOption[] => [
    { key: 'soon', label: 'Soon', until: new Date(Date.now() + 3_600_000) },
  ]

  // Fails if the snooze button shows its tooltip when a time chosen by
  // keyboard gives the focus back: the first Escape would only dismiss it.
  test('a time chosen by keyboard returns the focus without the tooltip', async ({ assert }) => {
    await withKeyboardBrowser(async () => {
      await boot()
      const { root, control } = mount({ snooze: later })
      await act(async () => fireEvent.click(control('snooze')!))
      const option = root.querySelector<HTMLElement>('[data-inbox-snooze-option="soon"]')!
      assert.equal(document.activeElement, option)
      await act(async () => {
        fireEvent.click(option)
        await tick(400)
      })
      assert.equal(document.activeElement, control('snooze'))
      assert.isNull(tooltip())
    })
  })

  // Fails if Escape in the times gives the focus back with the tooltip.
  test('Escape in the times returns the focus without the tooltip', async ({ assert }) => {
    await withKeyboardBrowser(async () => {
      await boot()
      const { root, control } = mount({ snooze: later })
      await act(async () => fireEvent.click(control('snooze')!))
      const option = root.querySelector<HTMLElement>('[data-inbox-snooze-option]')!
      await act(async () => {
        fireEvent.keyDown(option, { key: 'Escape' })
        await tick(400)
      })
      assert.equal(document.activeElement, control('snooze'))
      assert.isNull(tooltip())

      // The user moving to the button by keyboard still gets it.
      control('snooze')!.blur()
      await act(async () => {
        control('snooze')!.focus()
        await tick(400)
      })
      assert.isNotNull(tooltip())
    })
  })
})

test.group('Root attributes', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('NotificationItem puts the app’s class, attributes, handlers and ref on its root', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    const ref = createRef<HTMLDivElement>()
    const clicks: string[] = []
    const view = render(
      <NotificationItem
        item={unread()}
        now={NOW}
        className="mt-2"
        data-test="x"
        id="row"
        data-read="nope"
        onClick={() => clicks.push('app')}
        ref={ref}
      />
    )
    const root = view.container.firstElementChild as HTMLElement
    assert.strictEqual(ref.current, root)
    assert.equal(root.id, 'row')
    assert.equal(root.dataset.test, 'x')
    assert.isTrue(root.classList.contains('mt-2'))
    assert.isTrue(root.hasAttribute('data-inbox-builtin'))
    assert.equal(root.dataset.read, 'false')

    await act(async () => {
      fireEvent.click(root.querySelector('[data-inbox-title]')!)
      await tick()
    })
    assert.deepEqual(clicks, ['app'])
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/invoices/42']
    )
  })

  test('ItemGroup puts them on its row, not on the rows or items inside', async ({ assert }) => {
    const { bindings } = await boot()
    const ref = createRef<HTMLLIElement>()
    const clicks: string[] = []
    const [first] = groupItems([
      item(ID1, { group: 'g', title: 'First' }),
      item(ID2, { group: 'g', title: 'Second' }),
    ])
    const view = render(
      <ul>
        <ItemGroup
          group={first}
          now={NOW}
          className="mt-2"
          data-test="x"
          id="row"
          tabIndex={-1}
          onClick={() => clicks.push('app')}
          ref={ref}
          renderItem={(it) => (
            <a data-inbox-link="" href={it.url ?? undefined}>
              {it.title}
            </a>
          )}
        />
      </ul>
    )
    const row = view.container.querySelector<HTMLElement>('li')!
    assert.strictEqual(ref.current, row)
    assert.equal(row.id, 'row')
    assert.equal(row.dataset.test, 'x')
    assert.isTrue(row.classList.contains('mt-2'))
    assert.equal(row.tabIndex, 0)
    assert.isTrue(row.hasAttribute('data-inbox-item'))

    await act(async () => {
      fireEvent.click(row.querySelector('a')!)
      await tick()
    })
    assert.deepEqual(clicks, ['app'])
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/invoices/42']
    )

    fireEvent.click(row.querySelector('[data-inbox-group-toggle]')!)
    assert.lengthOf(view.container.querySelectorAll('li'), 2)
    assert.lengthOf(view.container.querySelectorAll('[data-test]'), 1)
    assert.lengthOf(view.container.querySelectorAll('.mt-2'), 1)
  })

  test('Tooltip puts them on its trigger', async ({ assert }) => {
    await withKeyboardBrowser(async () => {
      const ref = createRef<HTMLSpanElement>()
      const focused: string[] = []
      const view = render(
        <Tooltip
          text="Archive"
          className="ml-1"
          data-test="x"
          id="tip"
          onFocus={() => focused.push('app')}
          ref={ref}
        >
          <button type="button">A</button>
        </Tooltip>
      )
      const root = view.container.firstElementChild as HTMLElement
      assert.strictEqual(ref.current, root)
      assert.equal(root.id, 'tip')
      assert.equal(root.dataset.test, 'x')
      assert.isTrue(root.classList.contains('ml-1'))
      assert.isTrue(root.classList.contains('inline-flex'))

      await act(async () => {
        root.querySelector('button')!.focus()
        await tick(400)
      })
      assert.deepEqual(focused, ['app'])
      assert.isNotNull(document.querySelector('[role="tooltip"]'))
    })
  })
})
