// Adapted from inertiaui/notifications (react/src/NotificationItem.tsx, ItemGroup.tsx, Tooltip.tsx behaviour, js/notificationCenterSlots.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import { BUSY_DELAY_MS } from '../../../src/client/ui/busy_timer.ts'
import { groupItems, type SnoozeOption } from '../../../src/client/ui/inbox_item.ts'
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
import { cleanupFrameworks, frameworks, type Framework, type Mounted } from './driver.ts'
import { canonical, withKeyboardBrowser, withPopover, withZone } from './dom.ts'

/**
 * `NotificationItem` and `ItemGroup` without render props, run once per
 * framework through the driver. Listeners are plain functions
 * in both: React's `onSelect`/`onItemClick`/`onAction` props are the Vue
 * events of the same names, with the same arguments.
 */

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

/** `onItemClick(event, item)` in React; `item-click(event, item)` in Vue. */
const onItemClick =
  (_fw: Framework, fn: (item: InboxItem, event: MouseEvent) => void) =>
  (event: MouseEvent, it: InboxItem) =>
    fn(it, event)

/** `onAction(event, item, index)` in React; `action(event, item, index)` in Vue. */
const onAction =
  (_fw: Framework, fn: (item: InboxItem, index: number, event: MouseEvent) => void) =>
  (event: MouseEvent, it: InboxItem, index: number) =>
    fn(it, index, event)

/** The fixture as a fresh, unread, uncompleted item. */
const unread = (over: Partial<InboxItem> = {}) => item(ID1, over)

async function boot(fw: Framework, allowedActions?: string[]) {
  const bindings = fakeBindings()
  bindings.respond((req) =>
    req.method === 'post'
      ? ok({ change: { action: req.url.split('/').pop(), ids: [ID1] }, counts: counts(0, 0, 9) })
      : { status: 404, headers: {}, data: {} }
  )
  const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
  await fw.act(() => {
    bindings.emitPage({ inbox: prop(allowedActions ? { allowedActions } : {}) })
  })
  const posts = () => bindings.requests.filter((r) => r.method === 'post').map((r) => r.url)
  return { bindings, client, posts }
}

const click = (fw: Framework, element: Element, init?: MouseEventInit) =>
  fw.act(async () => {
    fireEvent.click(element, init)
    await tick()
  })

const auxclick = (element: Element) =>
  fireEvent(element, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))

async function mountItem(fw: Framework, props: Record<string, unknown> = {}) {
  const view = await fw.mount('NotificationItem', {
    item: unread(),
    now: NOW,
    locale: 'en',
    ...props,
  })
  const root = view.container.querySelector<HTMLElement>('[data-inbox-builtin]')!
  const title = () => root.querySelector<HTMLElement>('[data-inbox-title]')!
  const control = (name: string) => root.querySelector<HTMLButtonElement>(`[data-inbox-${name}]`)
  const actions = () => [...root.querySelectorAll<HTMLElement>('[data-inbox-action]')]
  return { view, root, title, control, actions }
}

/** An item inside its group's row (`li[data-inbox-item]`), as a list renders it. */
async function mountRow(fw: Framework, over: Partial<InboxItem> = {}) {
  const props = (o: Partial<InboxItem>) => ({
    group: groupItems([unread({ group: null, ...o })])[0],
    now: NOW,
    locale: 'en',
  })
  const view = await fw.mount('ItemGroup', props(over))
  const row = view.container.querySelector<HTMLElement>('[data-inbox-item]')!
  const root = () => view.container.querySelector<HTMLElement>('[data-inbox-builtin]')!
  const snooze = () => root().querySelector<HTMLElement>('[data-inbox-snooze]')
  const time = () => root().querySelector<HTMLElement>('[data-inbox-snooze-option]')!
  return {
    view,
    row,
    root,
    snooze,
    time,
    update: (o: Partial<InboxItem>) => view.update(props(o)),
  }
}

function itemScenarios(fw: Framework) {
  test(`${fw.name}: renders an item of the fixture with its markup and names`, async ({
    assert,
  }) => {
    await boot(fw)
    const { root, title, control, actions } = await mountItem(fw)

    assert.equal(root.dataset.read, 'false')
    assert.equal(root.dataset.archived, 'false')
    assert.isUndefined(root.dataset.selected)
    assert.equal(title().textContent, 'Invoice 42 paid')
    assert.equal(title().tagName, 'A')
    assert.equal(title().getAttribute('href'), '/invoices/42')
    assert.equal(title().parentElement!.textContent, 'Unread: Invoice 42 paid')
    assert.isNotNull(root.querySelector('.sr-only'))
    assert.include(root.textContent, 'Paid by Ana')
    assert.equal(root.querySelector('img[src="/img/invoice.png"]')?.getAttribute('alt'), '')
    const time = root.querySelector('time')!
    assert.equal(time.getAttribute('datetime'), '2026-12-01T10:00:00.000Z')
    assert.equal(time.textContent, '5 minutes ago')
    assert.include(time.getAttribute('title'), '2026')
    assert.equal(root.querySelector('[data-inbox-media]')!.textContent, 'A')
    assert.equal(root.querySelector('[data-inbox-media]')!.getAttribute('aria-hidden'), 'true')
    assert.isNotNull(root.querySelector('[data-inbox-unread-dot]'))
    const [view, archiveAction] = actions()
    assert.equal(view.tagName, 'A')
    assert.equal(view.getAttribute('href'), '/invoices/42')
    assert.equal(view.dataset.inboxAction, '0')
    assert.include(view.className, 'border-inbox-accent')
    assert.equal(archiveAction.tagName, 'BUTTON')
    assert.notInclude(archiveAction.className, 'border-inbox-accent')
    assert.isNull(root.querySelector('[data-inbox-result]'))
    assert.equal(
      control('toggle-read')!.getAttribute('aria-label'),
      'Mark as read: Invoice 42 paid'
    )
    assert.equal(control('toggle-read')!.getAttribute('aria-keyshortcuts'), 'U')
    assert.equal(control('toggle-archive')!.getAttribute('aria-label'), 'Archive: Invoice 42 paid')
    assert.equal(control('toggle-archive')!.getAttribute('aria-keyshortcuts'), 'E')
    assert.equal(control('delete')!.getAttribute('aria-label'), 'Delete: Invoice 42 paid')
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
    assert.isNull(root.querySelector('[data-inbox-actors]'))
    assert.isNull(root.querySelector('[data-inbox-snoozed-until]'))
    assert.isNull(root.querySelector('[data-inbox-muted]'))
  })

  test(`${fw.name}: a read item has no unread label or dot, and offers mark as unread`, async ({
    assert,
  }) => {
    await boot(fw)
    const { root, title, control } = await mountItem(fw, {
      item: unread({ readAt: '2026-12-01T10:01:00Z' }),
    })
    assert.equal(root.dataset.read, 'true')
    assert.equal(title().parentElement!.textContent, 'Invoice 42 paid')
    assert.isNull(root.querySelector('[data-inbox-unread-dot]'))
    assert.equal(
      control('toggle-read')!.getAttribute('aria-label'),
      'Mark as unread: Invoice 42 paid'
    )
  })

  test(`${fw.name}: an archived item offers moving it back to the inbox`, async ({ assert }) => {
    await boot(fw)
    const { root, control } = await mountItem(fw, {
      item: unread({ archivedAt: '2026-12-01T10:02:00Z' }),
    })
    assert.equal(root.dataset.archived, 'true')
    assert.equal(
      control('toggle-archive')!.getAttribute('aria-label'),
      'Move to inbox: Invoice 42 paid'
    )
  })

  test(`${fw.name}: a completed item shows its result in place of the actions`, async ({
    assert,
  }) => {
    await boot(fw)
    const done = { action: 0, message: 'Approved', completedAt: '2026-12-01T10:03:00Z' }
    const { root, actions, view } = await mountItem(fw, { item: unread({ result: done }) })
    assert.lengthOf(actions(), 0)
    assert.equal(root.querySelector('[data-inbox-result]')!.textContent, 'Approved')
    await view.update({
      item: unread({ result: { ...done, message: null } }),
      now: NOW,
      labels: { resultDone: 'Feito' },
    })
    assert.equal(root.querySelector('[data-inbox-result]')!.textContent, 'Feito')
  })

  test(`${fw.name}: shows only the controls allowedActions names`, async ({ assert }) => {
    await boot(fw, ['read', 'seen'])
    const { control, view } = await mountItem(fw)
    assert.isNotNull(control('toggle-read'))
    assert.isNull(control('toggle-archive'))
    assert.isNull(control('delete'))
    await view.update({ item: unread({ readAt: 'x' }), now: NOW, allowedActions: ['delete'] })
    assert.isNull(control('toggle-read'))
    assert.isNull(control('toggle-archive'))
    assert.isNotNull(control('delete'))
    await view.update({ item: unread(), now: NOW, allowedActions: [] })
    assert.isNull(view.container.querySelector('[data-inbox-controls]'))
  })

  test(`${fw.name}: the controls run through the inbox, delete through remove()`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw)
    const { control } = await mountItem(fw)
    await fw.act(async () => {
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

  test(`${fw.name}: a click on the item opens it; onItemClick may prevent that`, async ({
    assert,
  }) => {
    const { bindings, posts } = await boot(fw)
    const clicks: string[] = []
    const { title, view } = await mountItem(fw, {
      onItemClick: onItemClick(fw, (clicked, event) => {
        clicks.push(clicked.id)
        event.preventDefault()
      }),
    })
    await click(fw, title())
    assert.deepEqual(clicks, [ID1])
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(posts(), [])

    await view.update({ item: unread(), now: NOW })
    await click(fw, title())
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/invoices/42']
    )
    assert.deepEqual(posts(), [`${BASE}/${ID1}/read`])
  })

  test(`${fw.name}: a modified click on the title is left to the browser`, async ({ assert }) => {
    const { bindings } = await boot(fw)
    const { title } = await mountItem(fw)
    let prevented = true
    await fw.act(async () => {
      prevented = !fireEvent.click(title(), { ctrlKey: true })
      await tick()
    })
    assert.isFalse(prevented)
    assert.lengthOf(bindings.visits, 0)
  })

  test(`${fw.name}: an item without a safe url has a plain title; a click marks it read, no warning`, async ({
    assert,
  }) => {
    const { bindings, posts } = await boot(fw)
    const warnings: unknown[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => void warnings.push(args)
    try {
      const { title, root } = await mountItem(fw, { item: unread({ url: 'javascript:alert(1)' }) })
      assert.equal(title().tagName, 'SPAN')
      assert.isNull(root.querySelector('[data-inbox-link]'))
      await click(fw, root.querySelector('p')!)
    } finally {
      console.warn = original
    }
    assert.deepEqual(warnings, [])
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(posts(), [`${BASE}/${ID1}/read`])
  })

  test(`${fw.name}: clicks on controls, actions and the checkbox do not open the item`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw)
    const { control, root } = await mountItem(fw, { selectable: true, onSelect: () => {} })
    await fw.act(async () => {
      fireEvent.click(control('toggle-archive')!)
      fireEvent.click(root.querySelector('[data-inbox-select]')!)
      await tick()
    })
    assert.notInclude(
      bindings.visits.map((v) => v.url),
      '/invoices/42'
    )
  })

  test(`${fw.name}: an action runs through runItemAction; the running one is busy`, async ({
    assert,
  }) => {
    const { bindings, client } = await boot(fw)
    const approve = { ...getAction('Approve', '/approve'), method: 'post' as const }
    const { actions } = await mountItem(fw, {
      item: unread({ actions: [approve, getAction('View', '/v')] }),
    })
    await fw.act(() => fireEvent.click(actions()[0]))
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
    assert.isNotNull(running.querySelector('svg'))
    let prevented = false
    await fw.act(() => {
      prevented = !fireEvent.click(other)
    })
    assert.isTrue(prevented)
    assert.lengthOf(bindings.visits, 1)

    await fw.act(async () => {
      bindings.visits[0].onFinish?.()
      await tick()
    })
    assert.isNull(actions()[0].getAttribute('aria-busy'))
    assert.isNull(actions()[0].getAttribute('aria-disabled'))
  })

  test(`${fw.name}: a modified click on a GET action is left to the browser and runs nothing`, async ({
    assert,
  }) => {
    const { bindings, client } = await boot(fw)
    const { actions } = await mountItem(fw)
    let prevented = true
    await fw.act(() => {
      prevented = !fireEvent.click(actions()[0], { metaKey: true })
    })
    assert.isFalse(prevented)
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(client.inbox.store.getSnapshot().pendingActions, {})
  })

  test(`${fw.name}: onAction may handle an action instead`, async ({ assert }) => {
    const { bindings } = await boot(fw)
    const seen: Array<[string, number]> = []
    const { actions } = await mountItem(fw, {
      onAction: onAction(fw, (clicked, index, event) => {
        seen.push([clicked.id, index])
        event.preventDefault()
      }),
    })
    await fw.act(() => fireEvent.click(actions()[1]))
    assert.deepEqual(seen, [[ID1, 1]])
    assert.lengthOf(bindings.visits, 0)
  })

  test(`${fw.name}: a selectable item has a checkbox named after it`, async ({ assert }) => {
    await boot(fw)
    const changes: Array<[boolean, string]> = []
    const { root, view } = await mountItem(fw, {
      selectable: true,
      selected: false,
      onSelect: (value: boolean, it: InboxItem) => changes.push([value, it.id]),
    })
    const box = root.querySelector<HTMLInputElement>('[data-inbox-select]')!
    assert.equal(box.getAttribute('aria-label'), 'Select: Invoice 42 paid')
    assert.equal(box.getAttribute('aria-keyshortcuts'), 'X')
    assert.equal(root.dataset.selected, 'false')
    assert.equal(box.closest('label')?.contains(root.querySelector('[data-inbox-media]')), true)
    await fw.act(() => fireEvent.click(box))
    assert.deepEqual(changes, [[true, ID1]])
    // Controlled: unchanged by the parent, it shows the prop.
    assert.isFalse(box.checked)
    await view.update({ item: unread(), now: NOW, selectable: true, selected: true })
    assert.equal(root.dataset.selected, 'true')
    assert.isTrue(root.querySelector<HTMLInputElement>('[data-inbox-select]')!.checked)
  })

  test(`${fw.name}: media: a safe avatar, else a custom icon, else initials, else the bell`, async ({
    assert,
  }) => {
    await boot(fw)
    const media = () => document.querySelector('[data-inbox-media]')!
    const { view } = await mountItem(fw, {
      item: unread({ actor: { name: 'Ana', avatar: '/a.png' } }),
    })
    assert.equal(media().querySelector('img')?.getAttribute('src'), '/a.png')

    await view.update({
      item: unread({ actor: { name: 'Ana', avatar: 'javascript:alert(1)' } }),
      now: NOW,
      icons: { receipt: 'R' },
    })
    assert.isNull(media().querySelector('img'))
    assert.equal(media().textContent, 'R')

    await view.update({ item: unread(), now: NOW })
    assert.equal(media().textContent, 'A')

    await view.update({ item: unread({ actor: null, icon: null }), now: NOW })
    assert.equal(media().querySelector('path')?.getAttribute('d'), builtInIcons.notification)

    await view.update({ item: unread({ image: 'data:image/png;base64,x' }), now: NOW })
    assert.isNull(document.querySelector('img[src^="data:"]'))
  })

  test(`${fw.name}: an announcement: its label, its controls and the megaphone`, async ({
    assert,
  }) => {
    await boot(fw)
    const ann = unread({
      announcement: true,
      expiresAt: null,
      actor: null,
      actors: [],
      actorCount: 0,
      icon: null,
      group: 'never',
    })
    const { root, title, control, view } = await mountItem(fw, { item: ann })
    assert.equal(title().parentElement!.textContent, 'Unread: Announcement: Invoice 42 paid')
    assert.isNull(control('mute'))
    assert.equal(control('delete')!.getAttribute('aria-label'), 'Remove: Invoice 42 paid')
    const path = () => root.querySelector('[data-inbox-media] path')?.getAttribute('d')
    assert.equal(path(), builtInIcons.announcement)
    await view.update({
      item: { ...ann, icon: 'receipt', readAt: '2026-12-01T10:01:00.000Z' },
      now: NOW,
      icons: { receipt: 'R' },
    })
    assert.equal(root.querySelector('[data-inbox-media]')!.textContent, 'R')
    assert.equal(title().parentElement!.textContent, 'Announcement: Invoice 42 paid')
    await view.update({ item: unread({ actor: null, icon: null }), now: NOW })
    assert.equal(path(), builtInIcons.notification)
    assert.equal(title().parentElement!.textContent, 'Unread: Invoice 42 paid')
  })

  test(`${fw.name}: the announcement label in another language, and from labels`, async ({
    assert,
  }) => {
    await boot(fw)
    setTranslations({ inbox_announcement: 'Anúncio', inbox_unread_state: 'Não lida' })
    try {
      const ann = unread({ announcement: true, readAt: '2026-12-01T10:01:00.000Z' })
      const { title, view } = await mountItem(fw, { item: ann })
      assert.equal(title().parentElement!.textContent, 'Anúncio: Invoice 42 paid')
      await view.update({ item: ann, now: NOW, labels: { announcement: 'Aviso' } })
      assert.equal(title().parentElement!.textContent, 'Aviso: Invoice 42 paid')
    } finally {
      resetTranslations()
      registerDefaults(DEFAULT_TRANSLATIONS)
    }
  })

  test(`${fw.name}: labels and classes replace the defaults`, async ({ assert }) => {
    await boot(fw)
    const { root, control } = await mountItem(fw, {
      labels: { archive: 'Stash', itemControl: '{title} — {action}', unreadState: 'New' },
      classes: { item: 'px-8', title: 'text-lg', control: 'p-3' },
    })
    assert.equal(control('toggle-archive')!.getAttribute('aria-label'), 'Invoice 42 paid — Stash')
    assert.include(root.textContent, 'New: Invoice 42 paid')
    assert.include(root.className, 'px-8')
    assert.notInclude(root.className, 'px-4')
    assert.include(control('toggle-archive')!.className, 'p-3')
  })

  test(`${fw.name}: the provider's texts and locale reach the item; its own labels win`, async ({
    assert,
  }) => {
    await boot(fw)
    const view = await fw.mount(
      'NotificationItem',
      { item: unread(), now: NOW, labels: { delete: 'Bin' } },
      { labels: { inbox_archive: 'Guardar' }, locale: 'pt-BR' }
    )
    const control = (name: string) => view.container.querySelector(`[data-inbox-${name}]`)!
    assert.equal(control('toggle-archive').getAttribute('aria-label'), 'Guardar: Invoice 42 paid')
    assert.equal(control('delete').getAttribute('aria-label'), 'Bin: Invoice 42 paid')
    assert.equal(view.container.querySelector('time')!.textContent, 'há 5 minutos')
  })

  test(`${fw.name}: the time under a minute reads as just now, in the given locale`, async ({
    assert,
  }) => {
    await boot(fw)
    const { root, view } = await mountItem(fw, { now: Date.parse('2026-12-01T10:00:30.000Z') })
    assert.equal(root.querySelector('time')!.textContent, 'Just now')
    await view.update({ item: unread(), now: NOW, locale: 'pt-BR', labels: { justNow: 'agora' } })
    assert.equal(root.querySelector('time')!.textContent, 'há 5 minutos')
  })

  test(`${fw.name}: without the Popover API, the controls show their name as a title`, async ({
    assert,
  }) => {
    await boot(fw)
    const { control } = await mountItem(fw)
    assert.equal(control('toggle-archive')!.getAttribute('title'), 'Archive (E)')
    assert.equal(control('delete')!.getAttribute('title'), 'Delete')
  })

  test(`${fw.name}: with the Popover API, a hovered control shows a tooltip with its shortcut`, async ({
    assert,
  }) => {
    await withPopover(async () => {
      await boot(fw)
      const { control } = await mountItem(fw)
      const button = control('toggle-archive')!
      assert.isNull(button.getAttribute('title'))
      await fw.act(async () => {
        // React derives its pointerenter from pointerover; Vue listens to pointerenter.
        fireEvent.pointerOver(button.parentElement!, { pointerType: 'mouse' })
        fireEvent.pointerEnter(button.parentElement!, { pointerType: 'mouse' })
        await tick(350)
      })
      const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')!
      assert.isNotNull(tooltip)
      assert.equal(tooltip.getAttribute('popover'), 'manual')
      assert.equal(tooltip.textContent, 'ArchiveE')
      assert.equal(tooltip.querySelector('kbd')?.textContent, 'E')
      assert.isNull(button.getAttribute('aria-describedby'))
    }, cleanupFrameworks)
  })

  test(`${fw.name}: a click that ends a text selection does not open an item without a url`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw)
    const { root } = await mountItem(fw, { item: unread({ url: null }) })
    const original = window.getSelection
    window.getSelection = (() => ({ isCollapsed: false })) as unknown as typeof window.getSelection
    try {
      await click(fw, root.querySelector('p')!)
    } finally {
      window.getSelection = original
    }
    assert.deepEqual(posts(), [])
  })

  test(`${fw.name}: a middle click on the title marks the item read and is left to the browser`, async ({
    assert,
  }) => {
    const { bindings, posts } = await boot(fw)
    const { title } = await mountItem(fw)
    let prevented = true
    await fw.act(async () => {
      prevented = !auxclick(title())
      await tick()
    })
    assert.isFalse(prevented)
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(posts(), [`${BASE}/${ID1}/read`])
  })

  test(`${fw.name}: a modified or middle click on a GET action marks the item read`, async ({
    assert,
  }) => {
    const { bindings, posts } = await boot(fw)
    const { actions } = await mountItem(fw)
    await click(fw, actions()[0], { ctrlKey: true })
    assert.deepEqual(posts(), [`${BASE}/${ID1}/read`])
    let prevented = true
    await fw.act(async () => {
      prevented = !auxclick(actions()[0])
      await tick()
    })
    assert.isFalse(prevented)
    assert.lengthOf(bindings.visits, 0)
  })

  test(`${fw.name}: a click on an action of a busy item is swallowed before onAction`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw)
    const approve = { ...getAction('Approve', '/approve'), method: 'post' as const }
    const calls: number[] = []
    const { actions } = await mountItem(fw, {
      item: unread({ actions: [approve, getAction('View', '/v')] }),
      onAction: onAction(fw, (_, index) => void calls.push(index)),
    })
    await fw.act(() => fireEvent.click(actions()[0]))
    let prevented = false
    await fw.act(() => {
      prevented = !fireEvent.click(actions()[1])
    })
    assert.isTrue(prevented)
    assert.deepEqual(calls, [0])
    assert.lengthOf(bindings.visits, 1)
  })

  test(`${fw.name}: snooze opens its times in the row; a choice snoozes until the time of the click`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw)
    const asked: Date[] = []
    const base = Date.parse('2030-01-01T09:00:00.000Z')
    const snooze = (at: Date): SnoozeOption[] => {
      asked.push(at)
      return [{ key: 'soon', label: 'Soon', until: new Date(base + asked.length * 3_600_000) }]
    }
    const { root, control } = await mountItem(fw, { snooze })
    await fw.act(() => fireEvent.click(control('snooze')!))
    const times = root.querySelector<HTMLElement>('[data-inbox-snooze-options]')!
    assert.equal(times.getAttribute('role'), 'group')
    assert.equal(times.getAttribute('aria-label'), 'Snooze until')
    assert.equal(control('snooze')!.getAttribute('aria-expanded'), 'true')
    assert.equal(control('snooze')!.getAttribute('aria-controls'), times.id)
    const option = times.querySelector<HTMLButtonElement>('[data-inbox-snooze-option="soon"]')!
    assert.include(option.textContent, 'Soon')
    assert.equal(document.activeElement, option)
    assert.lengthOf(asked, 1)

    await click(fw, option)
    assert.lengthOf(asked, 2)
    const sent = bindings.requests.find((r) => r.url === `${BASE}/${ID1}/snooze`)!
    assert.equal(sent.data!.until, new Date(base + 2 * 3_600_000).toISOString())
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
  })

  test(`${fw.name}: Escape in the snooze times closes them and focuses the button, and stops there`, async ({
    assert,
  }) => {
    await boot(fw)
    const { root, control } = await mountItem(fw)
    await fw.act(() => fireEvent.click(control('snooze')!))
    const option = root.querySelector<HTMLElement>('[data-inbox-snooze-option]')!
    let reached = false
    const onDocument = () => (reached = true)
    document.addEventListener('keydown', onDocument)
    let prevented = false
    try {
      await fw.act(() => {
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
    await fw.act(() => fireEvent.click(control('snooze')!))
    assert.isNotNull(root.querySelector('[data-inbox-snooze-option="tomorrow"]'))
    await fw.act(() => fireEvent.click(control('snooze')!))
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
  })

  test(`${fw.name}: closing the times from one of them gives the focus back to the button`, async ({
    assert,
  }) => {
    await boot(fw)
    const { root, control } = await mountItem(fw)
    await fw.act(() => fireEvent.click(control('snooze')!))
    assert.isTrue(
      root.querySelector('[data-inbox-snooze-options]')!.contains(document.activeElement)
    )
    await fw.act(() => fireEvent.click(control('snooze')!))
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
    assert.strictEqual(document.activeElement, control('snooze'))
  })

  // A past date: this spec never moves the clock ahead of the real one.
  test(`${fw.name}: a time gone by the click shows the fresh times instead of doing nothing`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw)
    const RealDate = Date
    let at = RealDate.parse('2025-12-06T23:00:00.000Z') // Saturday, 23:00
    class FakeDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(at)
        else super(...(args as [number]))
      }
      static now() {
        return at
      }
    }
    await withZone('UTC', async () => {
      globalThis.Date = FakeDate as DateConstructor
      try {
        const { root, control } = await mountItem(fw)
        await fw.act(() => fireEvent.click(control('snooze')!))
        const keys = () =>
          [...root.querySelectorAll<HTMLElement>('[data-inbox-snooze-option]')].map(
            (el) => el.dataset.inboxSnoozeOption
          )
        assert.deepEqual(keys(), ['tomorrow', 'nextWeek'])
        at = RealDate.parse('2025-12-07T00:30:00.000Z')
        await click(fw, root.querySelector('[data-inbox-snooze-option="nextWeek"]')!)
        assert.deepEqual(posts(), [])
        assert.deepEqual(keys(), ['laterToday', 'tomorrow'])
        assert.strictEqual(document.activeElement, root.querySelector('[data-inbox-snooze-option]'))
      } finally {
        globalThis.Date = RealDate
      }
    })
  })

  test(`${fw.name}: times closed by a change elsewhere give the focus to the button, else the row`, async ({
    assert,
  }) => {
    await boot(fw)
    const row = await mountRow(fw)
    await fw.act(() => fireEvent.click(row.snooze()!))
    assert.isNotNull(row.root().querySelector('[data-inbox-snooze-option]'))
    await row.update({ snoozedUntil: '2026-12-02T09:00:00.000Z' })
    assert.isNull(row.root().querySelector('[data-inbox-snooze-options]'))
    assert.strictEqual(document.activeElement, row.snooze())

    await row.update({})
    await fw.act(() => fireEvent.click(row.snooze()!))
    await row.update({ archivedAt: '2026-12-01T10:02:00Z' })
    assert.isNull(row.snooze())
    assert.strictEqual(document.activeElement, row.row)
  })

  test(`${fw.name}: the times close when the focus leaves the row, or another row opens its own`, async ({
    assert,
  }) => {
    await boot(fw)
    const outside = document.body.appendChild(document.createElement('button'))
    try {
      const a = await mountItem(fw)
      const b = await mountItem(fw, { item: item(ID2) })
      await fw.act(() => fireEvent.click(a.control('snooze')!))
      await fw.act(() => fireEvent.click(b.control('snooze')!))
      assert.isNull(a.root.querySelector('[data-inbox-snooze-options]'))
      assert.isNotNull(b.root.querySelector('[data-inbox-snooze-options]'))
      assert.isTrue(b.root.contains(document.activeElement))
      await fw.act(() => outside.focus())
      assert.isNull(b.root.querySelector('[data-inbox-snooze-options]'))
      assert.strictEqual(document.activeElement, outside)
    } finally {
      outside.remove()
    }
  })

  test(`${fw.name}: a change in flight marks the row and the pressed control busy after ${BUSY_DELAY_MS} ms`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw)
    let answer!: (value: unknown) => void
    bindings.respond(() => new Promise((resolve) => (answer = resolve)) as never)
    const { root, control } = await mountItem(fw)
    await click(fw, control('toggle-archive')!)
    assert.isNull(root.getAttribute('aria-busy'))
    await fw.act(() => tick(BUSY_DELAY_MS + 20))
    assert.equal(root.getAttribute('aria-busy'), 'true')
    assert.equal(control('toggle-archive')!.getAttribute('aria-busy'), 'true')
    assert.isNull(control('toggle-read')!.getAttribute('aria-busy'))
    await fw.act(async () => {
      answer(ok({ change: { action: 'archive', ids: [ID1] }, counts: counts(0, 0, 9) }))
      await tick()
    })
    assert.isNull(root.getAttribute('aria-busy'))
    assert.isNull(control('toggle-archive')!.getAttribute('aria-busy'))
  })

  test(`${fw.name}: a new change after a slow one waits the delay again before marking the row`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw)
    bindings.respond(() => new Promise(() => {}) as never)
    const { root, control } = await mountItem(fw)
    await click(fw, control('toggle-archive')!)
    await fw.act(() => tick(BUSY_DELAY_MS + 20))
    assert.equal(root.getAttribute('aria-busy'), 'true')
    await click(fw, control('toggle-read')!)
    assert.isNull(root.getAttribute('aria-busy'))
    assert.isNull(control('toggle-read')!.getAttribute('aria-busy'))
    await fw.act(() => tick(BUSY_DELAY_MS + 20))
    assert.equal(root.getAttribute('aria-busy'), 'true')
    assert.equal(control('toggle-read')!.getAttribute('aria-busy'), 'true')
  })

  test(`${fw.name}: a change answered before the delay never marks the row; unmounting clears the timer`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw)
    let answer!: (value: unknown) => void
    bindings.respond(() => new Promise((resolve) => (answer = resolve)) as never)
    const { root, control, view } = await mountItem(fw)
    const seen: string[] = []
    const observer = new MutationObserver(() => {
      if (root.getAttribute('aria-busy') !== null) seen.push('row')
      if ((control('toggle-archive')?.getAttribute('aria-busy') ?? null) !== null)
        seen.push('control')
    })
    observer.observe(root, { attributes: true, subtree: true })
    await click(fw, control('toggle-archive')!)
    await fw.act(() => tick(50))
    await fw.act(async () => {
      answer(ok({ change: { action: 'archive', ids: [ID1] }, counts: counts(0, 0, 9) }))
      await tick()
    })
    await fw.act(() => tick(BUSY_DELAY_MS + 20))
    observer.disconnect()
    assert.deepEqual(seen, [])
    assert.isNull(root.getAttribute('aria-busy'))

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
      await click(fw, control('toggle-read')!)
      assert.equal(armed.size, 1)
      await view.unmount()
      assert.equal(armed.size, 0)
    } finally {
      globalThis.setTimeout = realSet
      globalThis.clearTimeout = realClear
    }
  })

  test(`${fw.name}: times closed by focus leaving to nothing do not take the focus back`, async ({
    assert,
  }) => {
    await boot(fw)
    const { root, control } = await mountItem(fw)
    await fw.act(() => fireEvent.click(control('snooze')!))
    const option = root.querySelector<HTMLElement>('[data-inbox-snooze-option]')!
    assert.strictEqual(document.activeElement, option)
    await fw.act(() => option.blur())
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
    assert.notStrictEqual(document.activeElement, control('snooze'))
    await fw.act(() => fireEvent.click(control('snooze')!))
    await fw.act(() => {
      fireEvent.keyDown(root.querySelector('[data-inbox-snooze-option]')!, { key: 'Escape' })
    })
    assert.strictEqual(document.activeElement, control('snooze'))
  })

  test(`${fw.name}: a time chosen as WebKit clicks and taps is sent`, async ({ assert }) => {
    const { posts } = await boot(fw)
    const { row, snooze, time } = await mountRow(fw)
    await fw.act(() => fireEvent.click(snooze()!))
    let moved = false
    await fw.act(() => {
      moved = fireEvent.mouseDown(time().querySelector('span') ?? time())
    })
    assert.isFalse(moved)
    await fw.act(() => fireEvent.click(time()))
    assert.lengthOf(posts(), 1)
    assert.match(posts()[0], /\/snooze$/)

    await fw.act(() => fireEvent.click(snooze()!))
    await fw.act(() => {
      fireEvent.focusOut(time(), { relatedTarget: row })
      row.focus()
    })
    assert.isNotNull(row.querySelector('[data-inbox-snooze-options]'))
    await fw.act(() => fireEvent.click(time()))
    assert.lengthOf(posts(), 2)
  })

  test(`${fw.name}: times whose focus went to the row close when the focus then leaves the row`, async ({
    assert,
  }) => {
    await boot(fw)
    const { row, root, snooze, time } = await mountRow(fw)
    const outside = document.createElement('button')
    document.body.append(outside)
    try {
      await fw.act(() => fireEvent.click(snooze()!))
      await fw.act(() => row.focus())
      assert.isNotNull(root().querySelector('[data-inbox-snooze-options]'))
      await fw.act(() => time().focus())
      await fw.act(() => row.focus())
      assert.isNotNull(root().querySelector('[data-inbox-snooze-options]'))
      await fw.act(() => outside.focus())
      assert.isNull(root().querySelector('[data-inbox-snooze-options]'))
      assert.strictEqual(document.activeElement, outside)

      await fw.act(() => fireEvent.click(snooze()!))
      await fw.act(() => {
        fireEvent.keyDown(time(), { key: 'Escape' })
      })
      assert.isNull(root().querySelector('[data-inbox-snooze-options]'))
      assert.strictEqual(document.activeElement, snooze())
    } finally {
      outside.remove()
    }
  })

  test(`${fw.name}: fresh times at the click are announced and keep the focus on the same choice`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw)
    let calls = 0
    const snooze = (at: Date): SnoozeOption[] => {
      calls++
      const late = calls === 2 ? -60_000 : 3_600_000
      return [
        { key: 'later', label: 'Later', until: new Date(at.getTime() + 7_200_000) },
        { key: 'soon', label: 'Soon', until: new Date(at.getTime() + late) },
      ]
    }
    const { root, control } = await mountItem(fw, { snooze })
    await fw.act(() => fireEvent.click(control('snooze')!))
    const status = () => root.querySelector<HTMLElement>('[data-inbox-snooze-status]')
    assert.equal(status()?.getAttribute('aria-live'), 'polite')
    assert.equal(status()?.textContent, '')
    await click(fw, root.querySelector('[data-inbox-snooze-option="soon"]')!)
    assert.deepEqual(posts(), [])
    assert.equal(status()?.textContent, 'The times were updated')
    assert.strictEqual(
      document.activeElement,
      root.querySelector('[data-inbox-snooze-option="soon"]')
    )
    await fw.act(() => fireEvent.click(control('snooze')!))
    await fw.act(() => fireEvent.click(control('snooze')!))
    assert.equal(status()?.textContent, '')
  })

  test(`${fw.name}: in the Snoozed list, and on a snoozed item, the button unsnoozes at once`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw)
    const { root, control, view } = await mountItem(fw, { filter: 'snoozed' })
    assert.equal(control('snooze')!.getAttribute('aria-label'), 'Unsnooze: Invoice 42 paid')
    assert.isNull(control('snooze')!.getAttribute('aria-expanded'))
    await click(fw, control('snooze')!)
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
    await view.update({
      item: unread({ snoozedUntil: '2026-12-02T09:00:00.000Z' }),
      now: NOW,
      locale: 'en',
    })
    assert.equal(control('snooze')!.getAttribute('aria-label'), 'Unsnooze: Invoice 42 paid')
    await click(fw, control('snooze')!)
    assert.isNull(root.querySelector('[data-inbox-snooze-options]'))
    assert.deepEqual(posts(), [`${BASE}/${ID1}/unsnooze`, `${BASE}/${ID1}/unsnooze`])
  })

  test(`${fw.name}: a snoozed item shows "Snoozed until" in place of its time`, async ({
    assert,
  }) => {
    await boot(fw)
    const until = '2026-12-01T15:00:00.000Z'
    const { root, view } = await mountItem(fw, { item: unread({ snoozedUntil: until }) })
    const line = root.querySelector<HTMLElement>('[data-inbox-snoozed-until]')!
    assert.isNull(root.querySelector('time'))
    assert.match(line.textContent!, /^Snoozed until \S/)
    await view.update({
      item: unread({ snoozedUntil: until }),
      now: NOW,
      labels: { snoozedUntil: 'Back at {time}' },
    })
    assert.match(root.querySelector('[data-inbox-snoozed-until]')!.textContent!, /^Back at \S/)
    await view.update({
      item: unread({ snoozedUntil: until }),
      now: Date.parse('2026-12-01T16:00:00.000Z'),
    })
    assert.isNull(root.querySelector('[data-inbox-snoozed-until]'))
    assert.isNotNull(root.querySelector('time'))
  })

  test(`${fw.name}: mute: the label and the note follow the thread; a click mutes through the store`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw)
    const { root, control, view } = await mountItem(fw)
    await click(fw, control('mute')!)
    assert.deepEqual(posts(), [`${BASE}/${ID1}/mute`])
    await view.update({ item: unread({ muted: true }), now: NOW, locale: 'en' })
    assert.equal(control('mute')!.getAttribute('aria-label'), 'Unmute thread: Invoice 42 paid')
    assert.equal(root.querySelector('[data-inbox-muted]')!.textContent, 'Thread muted')
    await view.update({ item: unread({ group: null }), now: NOW, locale: 'en' })
    assert.isNull(control('mute'))
  })

  test(`${fw.name}: without snooze and mute in allowedActions, none of their parts render`, async ({
    assert,
  }) => {
    await boot(fw, ['read', 'seen', 'unread', 'archive', 'unarchive', 'delete'])
    const { root, control } = await mountItem(fw, {
      item: unread({ muted: true, snoozedUntil: '2026-12-02T09:00:00.000Z' }),
    })
    assert.isNull(control('snooze'))
    assert.isNull(control('mute'))
    assert.isNull(root.querySelector('[data-inbox-muted]'))
    assert.isNull(root.querySelector('[data-inbox-snoozed-until]'))
    assert.isNotNull(root.querySelector('time'))
  })

  test(`${fw.name}: actors: up to three stacked avatars, initials without a safe one, and the text`, async ({
    assert,
  }) => {
    await boot(fw)
    const actors = [
      { name: 'Sophie Martin', avatar: '/img/sophie.png' },
      { name: 'Maria', avatar: 'javascript:alert(1)' },
      { name: 'Ana', avatar: null },
      { name: 'Joe', avatar: null },
    ]
    const { root, view } = await mountItem(fw, { item: unread({ actors, actorCount: 4 }) })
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
    await view.update({ item: unread({ actors, actorCount: 2 }), now: NOW, locale: 'en' })
    assert.include(
      root.querySelector('[data-inbox-actors]')!.textContent,
      'Sophie Martin and Maria'
    )
  })

  test(`${fw.name}: server render of a snoozed row hydrates in another time zone without a mismatch`, async ({
    assert,
  }) => {
    await boot(fw)
    const props = {
      item: unread({ snoozedUntil: '2026-12-01T15:00:00.000Z' }),
      now: NOW,
      allowedActions: ['snooze', 'unsnooze'],
      locale: 'en',
    }
    const html = await withZone('UTC', () => fw.renderToString('NotificationItem', props))
    assert.include(html, 'data-inbox-snoozed-until')
    assert.include(html, 'Snoozed until 3:00')
    await withZone('Asia/Tokyo', async () => {
      const hydrated = await fw.hydrate(html, 'NotificationItem', props)
      try {
        assert.deepEqual(hydrated.warnings, [])
        const line = document.querySelector('[data-inbox-snoozed-until]')!
        assert.isNotNull(line)
        assert.isNotNull(document.querySelector('[data-inbox-snooze]'))
        // Once hydrated, the browser's zone: 15:00 UTC is midnight in Tokyo.
        assert.notInclude(line.textContent, '3:00')
      } finally {
        hydrated.unmount()
      }
    })
  })

  test(`${fw.name}: the time's title is the browser's zone right after hydration`, async ({
    assert,
  }) => {
    await boot(fw)
    const props = { item: unread(), now: NOW, locale: 'en' }
    const html = await withZone('UTC', () => fw.renderToString('NotificationItem', props))
    assert.include(html, '10:00')
    await withZone('Asia/Tokyo', async () => {
      const hydrated = await fw.hydrate(html, 'NotificationItem', props)
      try {
        assert.deepEqual(hydrated.warnings, [])
        const title = document.querySelector('time')!.getAttribute('title')!
        assert.include(title.replace(/\s/g, ' '), '7:00 PM')
      } finally {
        hydrated.unmount()
      }
    })
  })

  test(`${fw.name}: renders on the server without a window`, async ({ assert }) => {
    const html = await fw.renderToString('NotificationItem', {
      item: unread(),
      now: NOW,
      locale: 'en',
    })
    assert.include(html, 'data-inbox-title')
    assert.include(html, 'Invoice 42 paid')
    assert.include(html, '5 minutes ago')
  })
}

function groupScenarios(fw: Framework) {
  const thread = [
    item(ID1, { group: 'invoice-42', title: 'First' }),
    item(ID2, { group: 'invoice-42', title: 'Second' }),
    item('0192f1c0-7a3b-7c1e-9d4f-000000000001', { group: 'invoice-42', title: 'Third' }),
  ]

  test(`${fw.name}: ItemGroup: data-announcement only on an announcement`, async ({ assert }) => {
    await boot(fw)
    const groups = groupItems([
      item(ID1, { announcement: true, group: null }),
      item(ID2, { group: null }),
      item('x', { announcement: false, group: null }),
    ])
    const rows: Mounted[] = []
    for (const group of groups) rows.push(await fw.mount('ItemGroup', { group, now: NOW }))
    assert.deepEqual(
      rows.map((r) =>
        r.container.querySelector('[data-inbox-item]')!.getAttribute('data-announcement')
      ),
      ['true', null, null]
    )
  })

  test(`${fw.name}: ItemGroup: a group of three shows one item and "Show 2 more"`, async ({
    assert,
  }) => {
    await boot(fw)
    const [first] = groupItems(thread)
    const view = await fw.mount('ItemGroup', { group: first, now: NOW })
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
    await fw.act(() => fireEvent.click(toggle))
    assert.equal(toggle.getAttribute('aria-expanded'), 'true')
    const list = document.getElementById(toggle.getAttribute('aria-controls')!)!
    assert.equal(list.tagName, 'UL')
    assert.deepEqual(
      [...list.querySelectorAll<HTMLElement>('[data-inbox-title]')].map((t) => t.textContent),
      ['Second', 'Third']
    )
    assert.equal(toggle.textContent, 'Show less')
    assert.strictEqual(document.activeElement, toggle)

    await fw.act(() => fireEvent.click(toggle))
    assert.lengthOf(items(), 1)
    assert.strictEqual(document.activeElement, toggle)

    // A group whose others all left starts collapsed when the next one arrives.
    await fw.act(() => fireEvent.click(toggle))
    await view.update({ group: groupItems([thread[0]])[0], now: NOW })
    await view.update({ group: first, now: NOW })
    assert.equal(
      view.container.querySelector('[data-inbox-group-toggle]')!.getAttribute('aria-expanded'),
      'false'
    )
  })

  test(`${fw.name}: ItemGroup: the list item carries the state, selection and a ref for the seen tracker`, async ({
    assert,
  }) => {
    await boot(fw)
    const refs: string[] = []
    const selected: Array<[string, boolean]> = []
    const [single] = groupItems([item(ID2, { group: null, seenAt: 'x' })])
    await fw.mount('ItemGroup', {
      group: single,
      now: NOW,
      selectable: true,
      selectedIds: new Set([ID2]),
      onSelect: (id: string, value: boolean) => selected.push([id, value]),
      itemRef: (it: InboxItem) => (el: Element | null) => {
        if (el) refs.push(it.id)
      },
    })
    const li = document.querySelector<HTMLElement>('[data-inbox-item]')!
    assert.equal(li.dataset.read, 'false')
    assert.equal(li.dataset.seen, 'true')
    assert.equal(li.dataset.archived, 'false')
    assert.isNull(document.querySelector('[data-inbox-group-toggle]'))
    assert.include(refs, ID2)
    const box = li.querySelector<HTMLInputElement>('[data-inbox-select]')!
    assert.isTrue(box.checked)
    await fw.act(() => fireEvent.click(box))
    assert.deepEqual(selected, [[ID2, false]])
  })

  test(`${fw.name}: ItemGroup: the item's clicks reach the group's listeners`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw)
    const [single] = groupItems([unread({ group: null })])
    const heard: string[] = []
    const view = await fw.mount('ItemGroup', {
      group: single,
      now: NOW,
      onItemClick: onItemClick(fw, (it, event) => {
        heard.push(`open:${it.id}`)
        event.preventDefault()
      }),
      onAction: onAction(fw, (_, index, event) => {
        heard.push(`action:${index}`)
        event.preventDefault()
      }),
    })
    await click(fw, view.container.querySelector('[data-inbox-title]')!)
    await click(fw, view.container.querySelector('[data-inbox-action="1"]')!)
    assert.deepEqual(heard, [`open:${ID1}`, 'action:1'])
    assert.lengthOf(bindings.visits, 0)
  })
}

function tooltipScenarios(fw: Framework) {
  const tooltip = () => document.querySelector<HTMLElement>('[role="tooltip"]')
  const later = (): SnoozeOption[] => [
    { key: 'soon', label: 'Soon', until: new Date(Date.now() + 3_600_000) },
  ]

  test(`${fw.name}: a time chosen by keyboard returns the focus without the tooltip`, async ({
    assert,
  }) => {
    await withKeyboardBrowser(async () => {
      await boot(fw)
      const { root, control } = await mountItem(fw, { snooze: later })
      await fw.act(() => fireEvent.click(control('snooze')!))
      const option = root.querySelector<HTMLElement>('[data-inbox-snooze-option="soon"]')!
      assert.equal(document.activeElement, option)
      await fw.act(async () => {
        fireEvent.click(option)
        await tick(400)
      })
      assert.equal(document.activeElement, control('snooze'))
      assert.isNull(tooltip())
    }, cleanupFrameworks)
  })

  test(`${fw.name}: Escape in the times returns the focus without the tooltip`, async ({
    assert,
  }) => {
    await withKeyboardBrowser(async () => {
      await boot(fw)
      const { root, control } = await mountItem(fw, { snooze: later })
      await fw.act(() => fireEvent.click(control('snooze')!))
      const option = root.querySelector<HTMLElement>('[data-inbox-snooze-option]')!
      await fw.act(async () => {
        fireEvent.keyDown(option, { key: 'Escape' })
        await tick(400)
      })
      assert.equal(document.activeElement, control('snooze'))
      assert.isNull(tooltip())
      control('snooze')!.blur()
      await fw.act(async () => {
        control('snooze')!.focus()
        await tick(400)
      })
      assert.isNotNull(tooltip())
    }, cleanupFrameworks)
  })
}

test.group('NotificationItem and ItemGroup parity', (group) => {
  group.each.teardown(() => {
    cleanupFrameworks()
    getNotificationsClient()?.destroy()
  })

  for (const fw of frameworks) {
    itemScenarios(fw)
    groupScenarios(fw)
    tooltipScenarios(fw)
  }

  // Fails if the app's attributes land elsewhere in one framework.
  test('both frameworks put the app’s attributes on the item', async ({ assert }) => {
    const markup: string[] = []
    for (const fw of frameworks) {
      await boot(fw)
      const { view, root } = await mountItem(fw, { 'data-test': 'x', 'id': 'row', 'title': 'Row' })
      assert.lengthOf(view.container.querySelectorAll('[data-test]'), 1, fw.name)
      assert.equal(root.dataset.test, 'x', fw.name)
      assert.equal(root.id, 'row', fw.name)
      markup.push(canonical(root))
      cleanupFrameworks()
      getNotificationsClient()!.destroy()
    }
    assert.equal(markup[1], markup[0])
  })

  // Fails if the two frameworks draw an item or a group differently.
  test('both frameworks render the same markup for the same rows', async ({ assert }) => {
    const markup: string[] = []
    const actors = [
      { name: 'Sophie Martin', avatar: '/img/sophie.png' },
      { name: 'Maria', avatar: null },
    ]
    for (const fw of frameworks) {
      const { bindings } = await boot(fw)
      bindings.respond(() => new Promise(() => {}) as never)
      const busy = await fw.mount('NotificationItem', {
        item: unread({ actors, actorCount: 2, muted: true }),
        now: NOW,
        locale: 'en',
        selectable: true,
        selected: true,
        classes: { item: 'my-item' },
      })
      await click(fw, busy.container.querySelector('[data-inbox-toggle-archive]')!)
      await fw.act(() => tick(BUSY_DELAY_MS + 20))
      await fw.act(() => fireEvent.click(busy.container.querySelector('[data-inbox-action="1"]')!))
      const snoozed = await fw.mount('NotificationItem', {
        item: unread({
          snoozedUntil: '2026-12-01T15:00:00.000Z',
          result: { action: 0, message: null, completedAt: 'x' },
          announcement: true,
        }),
        now: NOW,
        locale: 'en',
      })
      const later = [{ key: 'soon', label: 'Soon', until: new Date(NOW + 3_600_000) }]
      const open = await fw.mount('NotificationItem', {
        item: item(ID2, { actor: null, icon: null, url: null }),
        now: NOW,
        locale: 'en',
        snooze: () => later,
      })
      await fw.act(() => fireEvent.click(open.container.querySelector('[data-inbox-snooze]')!))
      const grouped = await fw.mount('ItemGroup', {
        group: groupItems(pair())[0],
        now: NOW,
        locale: 'en',
      })
      await fw.act(() =>
        fireEvent.click(grouped.container.querySelector('[data-inbox-group-toggle]')!)
      )
      markup.push(
        [busy, snoozed, open, grouped]
          .map((m) => canonical(m.container.firstElementChild!))
          .join('\n')
      )
      cleanupFrameworks()
      getNotificationsClient()!.destroy()
    }
    assert.equal(markup[1], markup[0])
  })
})

function pair() {
  return [
    item(ID1, { group: 'invoice-42', title: 'First' }),
    item(ID2, { group: 'invoice-42', title: 'Second' }),
  ]
}
