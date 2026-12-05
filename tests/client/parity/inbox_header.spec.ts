// Adapted from inertiaui/notifications (react/src/InboxHeader.tsx behaviour, js/notificationCenter.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import { inboxTabId } from '../../../src/client/ui/inbox_header.ts'
import { setTranslations } from '../../../src/client/ui/translations.ts'
import { snoozeTime } from '../../../src/client/ui/inbox_item.ts'
import type { InboxCounts, InboxItem, InboxSharedProp } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, item, ok, prop, tick } from '../inbox_setup.ts'
import { cleanupFrameworks, frameworks, type Framework } from './driver.ts'
import { canonical, withKeyboardBrowser } from './dom.ts'

/**
 * `InboxHeader` without render props (`renderTab`/`renderHeader`, Vue's
 * `tab`/`header` slots), run once per framework through the driver.
 */

const HOUR = 60 * 60 * 1000

const fullCounts = (unread: number): InboxCounts => ({
  unread,
  unseen: unread,
  at: 1,
  categories: { billing: unread > 0 ? 1 : 0, security: 0 },
  tabs: { urgent: unread > 0 ? 2 : 0 },
})

async function boot(
  fw: Framework,
  over: Partial<InboxSharedProp> = {},
  items: InboxItem[] = [item(ID1)]
) {
  const bindings = fakeBindings()
  const c = over.counts ?? fullCounts(5)
  bindings.respond((req) =>
    req.method === 'get'
      ? ok({ items, nextCursor: null, counts: c })
      : ok({ change: { action: 'read', ids: [] }, counts: c })
  )
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  await fw.act(() => {
    bindings.emitPage({ inbox: prop({ counts: c, ...over }) })
  })
  const gets = () => bindings.requests.filter((r) => r.method === 'get').map((r) => r.url)
  const posts = () => bindings.requests.filter((r) => r.method === 'post')
  return { bindings, client, gets, posts }
}

async function mount(fw: Framework, props: Record<string, unknown> = {}) {
  const view = await fw.mount('InboxHeader', {
    variant: 'panel',
    titleId: 'inbox-title',
    view: 'center',
    ...props,
  })
  const root = view.container
  const tab = (key: string) => root.querySelector<HTMLElement>(`[data-inbox-tab="${key}"]`)!
  const tabs = () => [...root.querySelectorAll<HTMLElement>('[data-inbox-tab]')]
  const chip = (key: string) => root.querySelector<HTMLElement>(`[data-inbox-category="${key}"]`)!
  const readAll = () => root.querySelector<HTMLElement>('[data-inbox-read-all]')
  const menuButton = () => root.querySelector<HTMLButtonElement>('[data-inbox-menu-button]')
  const menu = () => root.querySelector<HTMLElement>('[data-inbox-menu]')
  return { view, root, tab, tabs, chip, readAll, menuButton, menu }
}

const loaded = (
  fw: Framework,
  client: { inbox: { view(name: string): { load(): Promise<void> } } }
) => fw.act(() => client.inbox.view('center').load())

function scenarios(fw: Framework) {
  const settle = () => fw.act(() => tick())
  const click = (element: Element) => fw.act(() => fireEvent.click(element))

  test(`${fw.name}: the panel header: title, actions, tabs with their counts, category chips`, async ({
    assert,
  }) => {
    await boot(fw)
    const { root, tab, tabs, chip, readAll, menuButton } = await mount(fw)
    const title = root.querySelector('h2')!
    assert.equal(title.id, 'inbox-title')
    assert.equal(title.textContent, 'Notifications')
    assert.equal(readAll()!.textContent, 'Mark all as read')
    assert.isNull(readAll()!.getAttribute('aria-disabled'))
    assert.equal(menuButton()!.getAttribute('aria-haspopup'), 'menu')
    assert.equal(menuButton()!.getAttribute('aria-label'), 'More actions')
    assert.equal(menuButton()!.getAttribute('aria-expanded'), 'false')
    const list = root.querySelector('[role="tablist"]')!
    assert.equal(list.getAttribute('aria-labelledby'), 'inbox-title')
    assert.deepEqual(
      tabs().map((t) => [t.dataset.inboxTab, t.textContent, t.getAttribute('role')]),
      [
        ['all', 'All', 'tab'],
        ['unread', 'Unread 5', 'tab'],
        ['snoozed', 'Snoozed', 'tab'],
        ['archived', 'Archived', 'tab'],
        ['urgent', 'Urgent 2', 'tab'],
      ]
    )
    assert.equal(tab('all').getAttribute('aria-selected'), 'true')
    assert.equal(tab('all').tabIndex, 0)
    assert.equal(tab('unread').getAttribute('aria-selected'), 'false')
    assert.equal(tab('unread').tabIndex, -1)
    assert.isNotNull(root.querySelector('[role="group"][aria-label="Categories"]'))
    assert.equal(chip('').textContent, 'All categories')
    assert.equal(chip('').getAttribute('aria-pressed'), 'true')
    assert.equal(chip('billing').textContent, 'Cobrança 1')
    assert.equal(chip('billing').getAttribute('aria-pressed'), 'false')
    assert.equal(chip('security').textContent, 'Security')
    // Without pausing the header root has no tabindex.
    assert.isNull(root.querySelector('[data-inbox-header]')!.getAttribute('tabindex'))
  })

  test(`${fw.name}: a click on a tab loads its list in the view, keeping the category`, async ({
    assert,
  }) => {
    const { gets } = await boot(fw)
    const { tab, chip } = await mount(fw)
    await click(chip('billing'))
    assert.equal(gets().at(-1), `${BASE}?category=billing`)
    assert.equal(chip('billing').getAttribute('aria-pressed'), 'true')
    assert.equal(chip('').getAttribute('aria-pressed'), 'false')
    await click(tab('unread'))
    assert.equal(gets().at(-1), `${BASE}?filter=unread&category=billing`)
    assert.equal(tab('unread').getAttribute('aria-selected'), 'true')
    assert.equal(tab('unread').tabIndex, 0)
    await click(tab('urgent'))
    assert.equal(gets().at(-1), `${BASE}?tab=urgent&category=billing`)
    assert.equal(tab('urgent').getAttribute('aria-selected'), 'true')
    await click(tab('archived'))
    assert.equal(gets().at(-1), `${BASE}?filter=archived&category=billing`)
    await click(chip(''))
    assert.equal(gets().at(-1), `${BASE}?filter=archived`)
  })

  test(`${fw.name}: the arrow keys, Home and End select and focus a tab, wrapping around`, async ({
    assert,
  }) => {
    const { gets } = await boot(fw)
    const { tab } = await mount(fw)
    tab('all').focus()
    const key = (el: Element, k: string) => fw.act(() => fireEvent.keyDown(el, { key: k }))
    await key(tab('all'), 'ArrowRight')
    assert.equal(gets().at(-1), `${BASE}?filter=unread`)
    assert.strictEqual(document.activeElement, tab('unread'))
    assert.equal(tab('unread').getAttribute('aria-selected'), 'true')
    await key(tab('unread'), 'End')
    assert.equal(gets().at(-1), `${BASE}?tab=urgent`)
    assert.strictEqual(document.activeElement, tab('urgent'))
    await key(tab('urgent'), 'ArrowRight')
    assert.equal(gets().at(-1), BASE)
    assert.strictEqual(document.activeElement, tab('all'))
    await key(tab('all'), 'ArrowLeft')
    assert.strictEqual(document.activeElement, tab('urgent'))
    await key(tab('urgent'), 'Home')
    assert.strictEqual(document.activeElement, tab('all'))
    const before = gets().length
    const event = new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true })
    await fw.act(() => tab('all').dispatchEvent(event))
    assert.equal(gets().length, before)
    assert.isFalse(event.defaultPrevented)
  })

  test(`${fw.name}: the arrow keys follow the reading direction`, async ({ assert }) => {
    await boot(fw)
    const { root, tab } = await mount(fw)
    root.querySelector<HTMLElement>('[role="tablist"]')!.style.direction = 'rtl'
    tab('all').focus()
    await fw.act(() => fireEvent.keyDown(tab('all'), { key: 'ArrowRight' }))
    assert.strictEqual(document.activeElement, tab('urgent'))
  })

  test(`${fw.name}: mark all as read is disabled with no unread in the scope, and hidden in the archive`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw, { counts: fullCounts(0) })
    const { tab, readAll } = await mount(fw)
    assert.equal(readAll()!.getAttribute('aria-disabled'), 'true')
    await click(readAll()!)
    assert.lengthOf(posts(), 0)
    await click(tab('archived'))
    assert.isNull(readAll())
  })

  test(`${fw.name}: mark all as read marks the scope of the view`, async ({ assert }) => {
    const { posts } = await boot(fw)
    const { tab, readAll } = await mount(fw)
    await click(tab('urgent'))
    await settle()
    await click(readAll()!)
    assert.equal(posts().at(-1)!.url, `${BASE}/read`)
    assert.equal((posts().at(-1)!.data as { tab?: string }).tab, 'urgent')
  })

  test(`${fw.name}: "Archive all" is in the menu only while archiving is allowed`, async ({
    assert,
  }) => {
    await boot(fw, { allowedActions: ['read', 'unread', 'delete'] })
    const { tabs, menuButton } = await mount(fw)
    assert.isNull(menuButton())
    assert.notInclude(
      tabs().map((t) => t.dataset.inboxTab),
      'archived'
    )
  })

  test(`${fw.name}: the more actions menu archives all of the view and closes`, async ({
    assert,
  }) => {
    const { client, posts } = await boot(fw)
    await loaded(fw, client)
    const { menuButton, menu } = await mount(fw)
    assert.isNull(menu())
    await click(menuButton()!)
    assert.isNotNull(menu())
    assert.equal(menu()!.getAttribute('role'), 'menu')
    assert.equal(menuButton()!.getAttribute('aria-expanded'), 'true')
    assert.equal(menuButton()!.getAttribute('aria-controls'), menu()!.id)
    assert.isTrue(menuButton()!.parentElement!.parentElement!.contains(menu()))
    const archiveAll = menu()!.querySelector<HTMLElement>('[data-inbox-archive-all]')!
    assert.equal(archiveAll.getAttribute('role'), 'menuitem')
    assert.equal(archiveAll.textContent, 'Archive all')
    assert.isNull(archiveAll.getAttribute('aria-disabled'))
    await settle()
    assert.strictEqual(document.activeElement, archiveAll)
    await fw.act(async () => {
      fireEvent.click(archiveAll)
      await tick()
    })
    assert.equal(posts().at(-1)!.url, `${BASE}/archive`)
    assert.isNull(menu())
    assert.isNull(document.querySelector('[data-inbox-pause-option]'))
  })

  test(`${fw.name}: "Archive all" is disabled while the view shows nothing`, async ({ assert }) => {
    const { client, posts } = await boot(fw, {}, [])
    await loaded(fw, client)
    const { menuButton, menu } = await mount(fw)
    await click(menuButton()!)
    const archiveAll = menu()!.querySelector<HTMLElement>('[data-inbox-archive-all]')!
    assert.equal(archiveAll.getAttribute('aria-disabled'), 'true')
    await click(archiveAll)
    assert.lengthOf(posts(), 0)
  })

  test(`${fw.name}: Escape closes only the menu and returns focus to its button`, async ({
    assert,
  }) => {
    const { client } = await boot(fw)
    await loaded(fw, client)
    const { view, menuButton } = await mount(fw, { titleId: 't' })
    let outer = 0
    let page = 0
    // The panel's own handler, around the header: it must not see the menu's Escape.
    const onOuter = () => outer++
    const onDocument = (event: KeyboardEvent) => {
      if (event.key === 'Escape') page++
    }
    view.container.addEventListener('keydown', onOuter)
    document.addEventListener('keydown', onDocument)
    try {
      await click(menuButton()!)
      await settle()
      const archiveAll = view.container.querySelector<HTMLElement>('[data-inbox-archive-all]')!
      assert.strictEqual(document.activeElement, archiveAll)
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      await fw.act(() => archiveAll.dispatchEvent(event))
      await settle()
      assert.isTrue(event.defaultPrevented)
      assert.equal(outer, 0)
      assert.equal(page, 0)
      assert.isNull(view.container.querySelector('[data-inbox-menu]'))
      assert.strictEqual(document.activeElement, menuButton())
    } finally {
      view.container.removeEventListener('keydown', onOuter)
      document.removeEventListener('keydown', onDocument)
    }
  })

  test(`${fw.name}: ArrowDown on the menu button opens it on its first item`, async ({
    assert,
  }) => {
    const { client } = await boot(fw)
    await loaded(fw, client)
    const { menuButton, menu } = await mount(fw)
    menuButton()!.focus()
    await fw.act(() => fireEvent.keyDown(menuButton()!, { key: 'ArrowDown' }))
    await settle()
    assert.isNotNull(menu())
    assert.strictEqual(document.activeElement, menu()!.querySelector('[role="menuitem"]'))
  })

  test(`${fw.name}: the page variant links each tab and chip to its list, and switches in place`, async ({
    assert,
  }) => {
    const { gets } = await boot(fw)
    const navigated: Array<[unknown, string]> = []
    const { root, tab, chip } = await mount(fw, {
      variant: 'page',
      view: 'page',
      url: '/inbox?team=4',
      onNavigate: (scope: unknown, href: string) => navigated.push([scope, href]),
    })
    assert.isNull(root.querySelector('h2'))
    assert.isNull(root.querySelector('[role="tablist"]'))
    assert.equal(tab('all').tagName, 'A')
    assert.equal(tab('all').getAttribute('href'), '/inbox?team=4')
    assert.equal(tab('all').getAttribute('aria-current'), 'page')
    assert.isNull(tab('unread').getAttribute('aria-current'))
    assert.equal(tab('unread').getAttribute('href'), '/inbox?team=4&filter=unread')
    assert.equal(tab('urgent').getAttribute('href'), '/inbox?team=4&tab=urgent')
    assert.equal(chip('billing').getAttribute('href'), '/inbox?team=4&category=billing')
    assert.equal(chip('').getAttribute('aria-current'), 'page')
    assert.isNull(chip('billing').getAttribute('aria-pressed'))
    const plain = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    await fw.act(() => tab('unread').dispatchEvent(plain))
    assert.isTrue(plain.defaultPrevented)
    assert.equal(gets().at(-1), `${BASE}?filter=unread`)
    assert.deepEqual(navigated, [
      [{ filter: 'unread', tab: null, category: null }, '/inbox?team=4&filter=unread'],
    ])
    assert.equal(tab('unread').getAttribute('aria-current'), 'page')
    await click(chip('billing'))
    assert.equal(gets().at(-1), `${BASE}?filter=unread&category=billing`)
    assert.deepEqual(navigated.at(-1), [
      { filter: 'unread', tab: null, category: 'billing' },
      '/inbox?team=4&filter=unread&category=billing',
    ])
    const before = gets().length
    const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
    await fw.act(() => tab('archived').dispatchEvent(modified))
    assert.isFalse(modified.defaultPrevented)
    assert.equal(gets().length, before)
  })

  test(`${fw.name}: hrefFor builds the links instead`, async ({ assert }) => {
    await boot(fw)
    const { tab } = await mount(fw, {
      variant: 'page',
      hrefFor: (scope: { tab: string | null; filter: string }) => `/n/${scope.tab ?? scope.filter}`,
    })
    assert.equal(tab('urgent').getAttribute('href'), '/n/urgent')
  })

  test(`${fw.name}: without categoryFilter there are no chips`, async ({ assert }) => {
    await boot(fw, { categoryFilter: false, filterCategories: [] })
    const { root } = await mount(fw)
    assert.isNull(root.querySelector('[data-inbox-category]'))
  })

  test(`${fw.name}: the chips are the subset the config chose, in its order, with its labels and counts`, async ({
    assert,
  }) => {
    await boot(fw, {
      categories: [
        { key: 'billing', label: 'Billing', unread: 2 },
        { key: 'security', label: 'Security', unread: 1 },
        { key: 'deploys', label: 'Deploys', unread: 4 },
      ],
      filterCategories: [
        { key: 'security', label: 'Alerts', unread: 1 },
        { key: 'billing', label: 'Billing', unread: 2 },
      ],
      counts: { ...fullCounts(5), categories: { billing: 2, security: 1, deploys: 4 } },
    })
    const { root, chip } = await mount(fw)
    assert.deepEqual(
      [...root.querySelectorAll('[data-inbox-category]')].map((el) =>
        el.getAttribute('data-inbox-category')
      ),
      ['', 'security', 'billing']
    )
    assert.equal(chip('security').textContent, 'Alerts 1')
    assert.equal(chip('billing').textContent, 'Billing 2')
    assert.isNull(chip('deploys'))
  })

  test(`${fw.name}: a server from before the chip list: categoryFilter shows every category`, async ({
    assert,
  }) => {
    await boot(fw, { categoryFilter: true, filterCategories: undefined })
    const { root } = await mount(fw)
    assert.isAbove(root.querySelectorAll('[data-inbox-category]').length, 1)
  })

  test(`${fw.name}: labels, classes and maxCount replace the defaults`, async ({ assert }) => {
    await boot(fw)
    const { root, tab, readAll } = await mount(fw, {
      labels: { title: 'Avisos', markAllAsRead: 'Ler tudo', all: 'Todas' },
      classes: { tab: 'my-tab', header: 'my-header' },
      maxCount: 3,
    })
    assert.equal(root.querySelector('h2')!.textContent, 'Avisos')
    assert.equal(readAll()!.textContent, 'Ler tudo')
    assert.equal(tab('all').textContent, 'Todas')
    assert.equal(tab('unread').textContent, 'Unread 3+')
    assert.include(tab('all').className, 'my-tab')
    assert.include((root.firstElementChild as HTMLElement).className, 'my-header')
  })

  test(`${fw.name}: the provider's texts and locale reach the header; its own labels win`, async ({
    assert,
  }) => {
    await boot(fw)
    const view = await fw.mount(
      'InboxHeader',
      { variant: 'panel', titleId: 't', view: 'center', labels: { all: 'Tudo' } },
      { labels: { inbox_title: 'Avisos', inbox_all: 'Todas' }, locale: 'pt-BR' }
    )
    assert.equal(view.container.querySelector('h2')!.textContent, 'Avisos')
    assert.equal(view.container.querySelector('[data-inbox-tab="all"]')!.textContent, 'Tudo')
  })

  // Stage 8 browser evidence D-2: a switch pt-BR → en without a reload, the
  // way an app does it: the provider's labels and locale, and the global
  // table for the texts made outside components (`replace`, since English
  // is `{}`). Every text is English again.
  test(`${fw.name}: a language switch back to English through the provider and setTranslations(replace)`, async ({
    assert,
  }) => {
    await boot(fw)
    const PT = { inbox_title: 'Avisos', inbox_all: 'Todas' }
    try {
      setTranslations(PT, { replace: true })
      const view = await fw.mount(
        'InboxHeader',
        { variant: 'panel', titleId: 't', view: 'center' },
        { labels: PT, locale: 'pt-BR' }
      )
      const text = () => [
        view.container.querySelector('h2')!.textContent,
        view.container.querySelector('[data-inbox-tab="all"]')!.textContent,
      ]
      assert.deepEqual(text(), ['Avisos', 'Todas'])
      setTranslations({}, { replace: true })
      await view.update(
        { variant: 'panel', titleId: 't', view: 'center' },
        { labels: {}, locale: 'en' }
      )
      assert.deepEqual(text(), ['Notifications', 'All'])
    } finally {
      setTranslations({}, { replace: true })
    }
  })

  test(`${fw.name}: renders on the server without a window`, async ({ assert }) => {
    await boot(fw)
    const html = await fw.renderToString('InboxHeader', {
      variant: 'panel',
      titleId: 'x',
      view: 'center',
    })
    assert.include(html, 'role="tablist"')
    assert.include(html, 'Mark all as read')
  })

  test(`${fw.name}: the parent owns the tab ids (idPrefix), so its tabpanel can name the selected tab`, async ({
    assert,
  }) => {
    await boot(fw)
    const { tab, tabs, view } = await mount(fw, { idPrefix: 'inbox', listId: 'inbox-list' })
    assert.equal(tab('all').id, inboxTabId('inbox', { filter: 'all', tab: null }))
    assert.equal(tab('urgent').id, inboxTabId('inbox', { filter: 'all', tab: 'urgent' }))
    for (const t of tabs()) assert.equal(t.getAttribute('aria-controls'), 'inbox-list')
    await view.unmount()
    const own = await mount(fw)
    const ids = own.tabs().map((t) => t.id)
    assert.lengthOf(new Set(ids), ids.length)
    assert.isTrue(ids.every((id) => id.length > 0))
  })

  test(`${fw.name}: a tab the view is on but no longer offered: a tab stop stays, then All loads`, async ({
    assert,
  }) => {
    const bindings = fakeBindings()
    bindings.respond(() => ok({ items: [], nextCursor: null, counts: fullCounts(5) }))
    const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
    void client.inbox.view('center').load({ tab: 'gone', category: 'billing' })
    const { tab, tabs } = await mount(fw)
    assert.deepEqual(
      tabs()
        .filter((t) => t.getAttribute('aria-selected') === 'true')
        .map((t) => t.id === tab('all').id),
      [true]
    )
    assert.equal(tab('all').tabIndex, 0)
    assert.lengthOf(
      tabs().filter((t) => t.tabIndex === 0),
      1
    )
    await fw.act(() => {
      bindings.emitPage({ inbox: prop({ counts: fullCounts(5) }) })
    })
    await settle()
    const gets = bindings.requests.filter((r) => r.method === 'get').map((r) => r.url)
    assert.equal(gets.at(-1), `${BASE}?category=billing`)
    assert.equal(tab('all').getAttribute('aria-selected'), 'true')
  })

  test(`${fw.name}: the archive when archiving is no longer allowed falls back to All`, async ({
    assert,
  }) => {
    const { client, gets } = await boot(fw, { allowedActions: ['read'], categories: [] })
    await fw.act(() => client.inbox.view('center').load({ filter: 'archived', category: 'misc' }))
    const { tab } = await mount(fw)
    await settle()
    assert.equal(gets().at(-1), `${BASE}?category=misc`)
    assert.equal(tab('all').getAttribute('aria-selected'), 'true')
  })

  test(`${fw.name}: the menu closes when archiving stops being offered, and does not come back open`, async ({
    assert,
  }) => {
    const { client } = await boot(fw)
    const view = client.inbox.view('center')
    await fw.act(() => view.load())
    const { menuButton, menu } = await mount(fw)
    await click(menuButton()!)
    assert.isNotNull(menu())
    await fw.act(() => view.load({ filter: 'unread' }))
    assert.isNull(menuButton())
    await fw.act(() => view.load({ filter: 'all' }))
    await settle()
    assert.isNull(menu())
    assert.equal(menuButton()!.getAttribute('aria-expanded'), 'false')
  })

  test(`${fw.name}: the menu closes with the panel (open false)`, async ({ assert }) => {
    const { client } = await boot(fw)
    await loaded(fw, client)
    const { view, menuButton, menu } = await mount(fw)
    await click(menuButton()!)
    assert.isNotNull(menu())
    await view.update({ variant: 'panel', titleId: 'inbox-title', view: 'center', open: false })
    assert.isNull(menu())
    assert.equal(menuButton()!.getAttribute('aria-expanded'), 'false')
  })

  test(`${fw.name}: mark all as read ignores clicks while one is in flight`, async ({ assert }) => {
    const { bindings, posts } = await boot(fw)
    let finish: () => void = () => {}
    bindings.respond((req) =>
      req.method === 'post'
        ? new Promise((resolve) => {
            finish = () =>
              resolve(ok({ change: { action: 'read', ids: [] }, counts: fullCounts(5) }))
          })
        : ok({ items: [], nextCursor: null, counts: fullCounts(5) })
    )
    const { readAll, tab } = await mount(fw)
    await click(tab('urgent'))
    await settle()
    await click(readAll()!)
    await click(readAll()!)
    assert.lengthOf(posts(), 1)
    assert.equal(readAll()!.getAttribute('aria-disabled'), 'true')
    assert.equal(readAll()!.getAttribute('aria-busy'), 'true')
    await fw.act(async () => {
      finish()
      await tick()
    })
    assert.isNull(readAll()!.getAttribute('aria-disabled'))
    await click(readAll()!)
    assert.lengthOf(posts(), 2)
  })

  test(`${fw.name}: a failed mark all as read frees the button again`, async ({ assert }) => {
    const { bindings, posts } = await boot(fw)
    bindings.respond((req) =>
      req.method === 'post'
        ? { status: 500, headers: {}, data: {} }
        : ok({ items: [], nextCursor: null, counts: fullCounts(5) })
    )
    const { readAll, tab } = await mount(fw)
    await click(tab('urgent'))
    await settle()
    await click(readAll()!)
    await settle()
    assert.lengthOf(posts(), 1)
    assert.isNull(readAll()!.getAttribute('aria-busy'))
    assert.isNull(readAll()!.getAttribute('aria-disabled'))
    await click(readAll()!)
    await settle()
    assert.lengthOf(posts(), 2)
  })

  test(`${fw.name}: a mark all as read that settles after the header left touches nothing`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw)
    let finish: () => void = () => {}
    bindings.respond((req) =>
      req.method === 'post'
        ? new Promise((resolve) => {
            finish = () =>
              resolve(ok({ change: { action: 'read', ids: [] }, counts: fullCounts(5) }))
          })
        : ok({ items: [], nextCursor: null, counts: fullCounts(5) })
    )
    const { view, readAll } = await mount(fw)
    await click(readAll()!)
    const errors: unknown[][] = []
    const original = console.error
    console.error = (...args: unknown[]) => errors.push(args)
    try {
      await view.unmount()
      await fw.act(async () => {
        finish()
        await tick()
      })
    } finally {
      console.error = original
    }
    assert.deepEqual(errors, [])
  })
}

function pauseScenarios(fw: Framework) {
  const settle = () => fw.act(() => tick())
  const click = (element: Element) => fw.act(() => fireEvent.click(element))
  const PRESETS: Array<number | 'tomorrow'> = [30, 120, 'tomorrow']
  const pausedCounts = (pausedUntil: string | null = null): InboxCounts => ({
    ...fullCounts(5),
    at: Date.now(),
    pausedUntil,
  })
  const pauseOn = (pausedUntil: string | null = null, over: Partial<InboxSharedProp> = {}) =>
    boot(fw, { counts: pausedCounts(pausedUntil), pause: { presets: PRESETS }, ...over })
  const answerWith = (bindings: ReturnType<typeof fakeBindings>, pausedUntil: string | null) =>
    bindings.respond((req) =>
      req.method === 'get'
        ? ok({ items: [item(ID1)], nextCursor: null, counts: pausedCounts(pausedUntil) })
        : ok({
            change: { action: req.url.endsWith('/resume') ? 'resume' : 'pause', ids: [] },
            counts: pausedCounts(pausedUntil),
          })
    )
  const live = (root: HTMLElement) => root.querySelector<HTMLElement>('[aria-live="polite"]')!

  test(`${fw.name}: the menu has a group of pause times, after "Archive all", each with its end`, async ({
    assert,
  }) => {
    await pauseOn()
    const { menuButton, menu } = await mount(fw)
    await click(menuButton()!)
    const pause = menu()!.querySelector<HTMLElement>('[role="group"]')!
    const name = document.getElementById(pause.getAttribute('aria-labelledby')!)!
    assert.equal(name.textContent, 'Pause notifications')
    assert.isNotNull(menu()!.querySelector('[role="separator"]'))
    const options = [...pause.querySelectorAll<HTMLElement>('[data-inbox-pause-option]')]
    assert.deepEqual(
      options.map((option) => [option.getAttribute('role'), option.dataset.inboxPauseOption]),
      [
        ['menuitem', '30'],
        ['menuitem', '120'],
        ['menuitem', 'tomorrow'],
      ]
    )
    assert.match(options[0].textContent!, /^For 30 minutes /)
    assert.match(options[1].textContent!, /^For 2 hours /)
    assert.match(options[2].textContent!, /^Until tomorrow /)
    const end = new Date(Date.now() + 30 * 60 * 1000)
    assert.equal(
      options[0].querySelector('[data-inbox-pause-time]')!.textContent,
      snoozeTime(end, Date.now(), undefined)
    )
  })

  test(`${fw.name}: the menu exists for pausing alone: no "Archive all", no separator`, async ({
    assert,
  }) => {
    await pauseOn(null, { allowedActions: ['read', 'unread'] })
    const { menuButton, menu } = await mount(fw)
    assert.isNotNull(menuButton())
    await click(menuButton()!)
    assert.isNull(menu()!.querySelector('[data-inbox-archive-all]'))
    assert.isNull(menu()!.querySelector('[role="separator"]'))
    assert.lengthOf(menu()!.querySelectorAll('[data-inbox-pause-option]'), 3)
    await settle()
    assert.strictEqual(document.activeElement, menu()!.querySelector('[role="menuitem"]'))
  })

  test(`${fw.name}: the menu stays in a tab that cannot archive, while pausing is offered`, async ({
    assert,
  }) => {
    await pauseOn()
    const { menuButton, tab } = await mount(fw)
    await click(tab('unread'))
    await settle()
    assert.isNotNull(menuButton())
  })

  test(`${fw.name}: a minute preset pauses from the click; "Until tomorrow" sends the end its label showed`, async ({
    assert,
  }) => {
    const { bindings, posts } = await pauseOn()
    const { menuButton, menu } = await mount(fw)
    await click(menuButton()!)
    const thirty = menu()!.querySelector<HTMLElement>('[data-inbox-pause-option="30"]')!
    await fw.act(async () => {
      fireEvent.click(thirty)
      await tick()
    })
    const first = posts().at(-1)!
    assert.equal(first.url, `${BASE}/pause`)
    const sent = Date.parse((first.data as { until: string }).until)
    assert.closeTo(sent - Date.now(), 30 * 60 * 1000, 5000)
    assert.isNull(menu())
    assert.strictEqual(document.activeElement, menuButton())
    answerWith(bindings, null)
    await click(menuButton()!)
    const tomorrow = menu()!.querySelector<HTMLElement>('[data-inbox-pause-option="tomorrow"]')!
    const shown = tomorrow.querySelector('[data-inbox-pause-time]')!.textContent
    await fw.act(async () => {
      fireEvent.click(tomorrow)
      await tick()
    })
    const until = new Date((posts().at(-1)!.data as { until: string }).until)
    assert.equal(until.getHours(), 8)
    assert.equal(snoozeTime(until, Date.now(), undefined), shown)
  })

  test(`${fw.name}: "Until tomorrow" left open past its end sends the next one`, async ({
    assert,
  }) => {
    const { posts } = await pauseOn()
    const { menuButton, menu } = await mount(fw)
    await click(menuButton()!)
    const tomorrow = menu()!.querySelector<HTMLElement>('[data-inbox-pause-option="tomorrow"]')!
    // The store's estimate of the server's clock moves a day on (no Date is faked).
    const inbox = getNotificationsClient()!.inbox
    const later = inbox.serverNow() + 24 * HOUR + 60_000
    inbox.serverNow = () => later
    await fw.act(async () => {
      fireEvent.click(tomorrow)
      await tick()
    })
    const until = Date.parse((posts().at(-1)!.data as { until: string }).until)
    assert.isAbove(until, later)
    assert.equal(new Date(until).getHours(), 8)
  })

  test(`${fw.name}: while paused: the line, and Resume, which focuses the menu button`, async ({
    assert,
  }) => {
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    const { bindings, posts } = await pauseOn(until)
    const { root, menuButton } = await mount(fw)
    const line = root.querySelector<HTMLElement>('[data-inbox-paused-until]')!
    assert.equal(
      line.textContent,
      `Notifications paused until ${snoozeTime(until, Date.now(), undefined)}Resume`
    )
    const resume = line.querySelector<HTMLButtonElement>('[data-inbox-resume]')!
    assert.equal(resume.textContent, 'Resume')
    answerWith(bindings, null)
    resume.focus()
    await fw.act(async () => {
      fireEvent.click(resume)
      await tick()
    })
    assert.equal(posts().at(-1)!.url, `${BASE}/resume`)
    assert.isNull(root.querySelector('[data-inbox-paused-until]'))
    assert.isNotNull(live(root))
    assert.strictEqual(document.activeElement, menuButton())
  })

  test(`${fw.name}: the line leaves on its own when the pause ends`, async ({ assert }) => {
    const until = new Date(Date.now() + 80).toISOString()
    await pauseOn(until)
    const { root } = await mount(fw)
    assert.isNotNull(root.querySelector('[data-inbox-paused-until]'))
    await fw.act(() => tick(150))
    assert.isNull(root.querySelector('[data-inbox-paused-until]'))
  })

  test(`${fw.name}: the labels prop reaches the pause`, async ({ assert }) => {
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    await pauseOn(until)
    const { root, menuButton, menu } = await mount(fw, {
      labels: { pausedUntil: 'Pausado até {time}', resume: 'Retomar', pause: 'Pausar' },
    })
    assert.match(root.querySelector('[data-inbox-paused-until]')!.textContent!, /^Pausado até /)
    assert.equal(root.querySelector('[data-inbox-resume]')!.textContent, 'Retomar')
    await click(menuButton()!)
    assert.include(menu()!.querySelector('[role="group"]')!.textContent, 'Pausar')
  })

  test(`${fw.name}: with pausing off there is no pause group, no line and no live region`, async ({
    assert,
  }) => {
    await boot(fw, {
      counts: { ...fullCounts(5), pausedUntil: new Date(Date.now() + HOUR).toISOString() },
    })
    const { root, menuButton, menu } = await mount(fw)
    assert.isNull(root.querySelector('[aria-live]'))
    assert.isNull(root.querySelector('[data-inbox-paused-until]'))
    await click(menuButton()!)
    assert.isNull(menu()!.querySelector('[role="group"]'))
    assert.lengthOf(menu()!.querySelectorAll('[role="menuitem"]'), 1)
  })

  test(`${fw.name}: the live region announces a change made while open, never the state it arrived with`, async ({
    assert,
  }) => {
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    const { bindings } = await pauseOn(until)
    const { root, menuButton, menu } = await mount(fw)
    await settle()
    assert.isNotNull(root.querySelector('[data-inbox-paused-until]'))
    assert.equal(live(root).textContent, '')
    assert.isNull(live(root).querySelector('[data-inbox-paused-until]'))
    answerWith(bindings, null)
    await fw.act(async () => {
      fireEvent.click(root.querySelector('[data-inbox-resume]')!)
      await tick()
    })
    assert.equal(live(root).textContent, 'Notifications resumed')
    const later = new Date(Date.now() + 30 * 60 * 1000)
    answerWith(bindings, later.toISOString())
    await click(menuButton()!)
    await fw.act(async () => {
      fireEvent.click(menu()!.querySelector('[data-inbox-pause-option="30"]')!)
      await tick()
    })
    assert.equal(
      live(root).textContent,
      `Notifications paused until ${snoozeTime(later, Date.now(), undefined)}`
    )
  })

  test(`${fw.name}: a header mounted while not paused announces nothing until something changes`, async ({
    assert,
  }) => {
    await pauseOn(null)
    const { root } = await mount(fw)
    await settle()
    assert.equal(live(root).textContent, '')
    // Pausing offered: the header root takes the focus Resume may leave.
    assert.equal(root.querySelector('[data-inbox-header]')!.getAttribute('tabindex'), '-1')
  })

  // Final re-review m5: a pause change that lands in the task of the mount,
  // before the next tick, is a change made while the header is open: told,
  // not only remembered.
  test(`${fw.name}: a pause change right after the mount, in the same task, is announced`, async ({
    assert,
  }) => {
    const { bindings } = await pauseOn(null)
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    const view = await fw.mount(
      'InboxHeader',
      { variant: 'panel', titleId: 'inbox-title', view: 'center' },
      undefined,
      {
        after: () =>
          bindings.emitPage({
            inbox: prop({ counts: pausedCounts(until), pause: { presets: PRESETS } }),
          }),
      }
    )
    await settle()
    assert.equal(
      live(view.container).textContent,
      `Notifications paused until ${snoozeTime(new Date(until), Date.now(), undefined)}`
    )
  })

  test(`${fw.name}: a paused header hydrates in another time zone without a warning`, async ({
    assert,
  }) => {
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    await pauseOn(until)
    const props = { variant: 'panel', titleId: 't', view: 'center' }
    const page = {
      url: '/',
      props: { inbox: prop({ counts: pausedCounts(until), pause: { presets: PRESETS } }) },
    }
    const html = await fw.renderToString('InboxHeader', props, { page, timeZone: 'UTC' })
    assert.include(html, 'data-inbox-paused-until')
    const hydrated = await fw.hydrate(html, 'InboxHeader', props, { page, timeZone: 'UTC' })
    try {
      assert.deepEqual(hydrated.warnings, [])
      assert.isNotNull(document.querySelector('[data-inbox-paused-until]'))
    } finally {
      hydrated.unmount()
    }
  })
}

function tooltipScenarios(fw: Framework) {
  const settle = () => fw.act(() => tick())
  const tooltip = () => document.querySelector<HTMLElement>('[role="tooltip"]')
  const escape = (element: Element) =>
    element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )

  test(`${fw.name}: a pause chosen from the menu returns the focus without the tooltip`, async ({
    assert,
  }) => {
    await withKeyboardBrowser(async () => {
      await boot(fw, { pause: { presets: [30] } })
      const { menuButton, menu } = await mount(fw)
      menuButton()!.focus()
      await fw.act(() => fireEvent.keyDown(menuButton()!, { key: 'ArrowDown' }))
      await settle()
      const option = menu()!.querySelector<HTMLElement>('[data-inbox-pause-option="30"]')!
      option.focus()
      await fw.act(async () => {
        fireEvent.keyDown(option, { key: 'Enter' })
        fireEvent.click(option)
        await tick(400)
      })
      assert.isNull(menu())
      assert.strictEqual(document.activeElement, menuButton())
      assert.isNull(tooltip())
    }, cleanupFrameworks)
  })

  test(`${fw.name}: "Archive all" returns the focus without the tooltip`, async ({ assert }) => {
    await withKeyboardBrowser(async () => {
      const { client } = await boot(fw)
      await loaded(fw, client)
      const { menuButton, menu } = await mount(fw)
      await fw.act(() => fireEvent.click(menuButton()!))
      await settle()
      const archiveAll = menu()!.querySelector<HTMLElement>('[data-inbox-archive-all]')!
      await fw.act(async () => {
        fireEvent.click(archiveAll)
        await tick(400)
      })
      assert.isNull(menu())
      assert.strictEqual(document.activeElement, menuButton())
      assert.isNull(tooltip())
    }, cleanupFrameworks)
  })

  test(`${fw.name}: Escape in the menu returns the focus without the tooltip; a later focus shows it`, async ({
    assert,
  }) => {
    await withKeyboardBrowser(async () => {
      await boot(fw, { pause: { presets: [30] } })
      const { menuButton, menu } = await mount(fw)
      await fw.act(() => fireEvent.click(menuButton()!))
      await settle()
      await fw.act(async () => {
        escape(menu()!.querySelector<HTMLElement>('[role="menuitem"]')!)
        await tick(400)
      })
      assert.isNull(menu())
      assert.strictEqual(document.activeElement, menuButton())
      assert.isNull(tooltip())
      menuButton()!.blur()
      await fw.act(async () => {
        menuButton()!.focus()
        await tick(400)
      })
      assert.isNotNull(tooltip())
      assert.equal(tooltip()!.textContent, 'More actions')
    }, cleanupFrameworks)
  })
}

test.group('InboxHeader parity', (group) => {
  group.each.teardown(() => {
    cleanupFrameworks()
    getNotificationsClient()?.destroy()
  })

  for (const fw of frameworks) {
    scenarios(fw)
    pauseScenarios(fw)
    tooltipScenarios(fw)
  }

  // Fails if the two frameworks draw the header differently: the panel with its menu open
  // and paused, and the page variant.
  test('both frameworks render the same markup for the same headers', async ({ assert }) => {
    const markup: string[] = []
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    for (const fw of frameworks) {
      const { client } = await boot(fw, {
        counts: { ...fullCounts(5), at: Date.now(), pausedUntil: until },
        pause: { presets: [30, 'tomorrow'] },
      })
      await loaded(fw, client)
      const panel = await fw.mount('InboxHeader', {
        variant: 'panel',
        titleId: 't',
        view: 'center',
        idPrefix: 'p',
        listId: 'l',
        classes: { header: 'my-header', tab: 'my-tab' },
      })
      await fw.act(() =>
        fireEvent.click(panel.container.querySelector('[data-inbox-menu-button]')!)
      )
      await fw.act(() => tick())
      const page = await fw.mount('InboxHeader', {
        variant: 'page',
        view: 'page',
        url: '/inbox?team=4',
      })
      markup.push(
        [panel, page]
          .map((m) =>
            canonical(m.container.firstElementChild!).replaceAll(
              /data-inbox-pause-time="">[^<]*/g,
              ''
            )
          )
          .join('\n')
      )
      cleanupFrameworks()
      getNotificationsClient()!.destroy()
    }
    assert.equal(markup[1], markup[0])
  })
})
