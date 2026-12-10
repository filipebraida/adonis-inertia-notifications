// Adapted from inertiaui/notifications (react/src/InboxHeader.tsx behaviour, js/notificationCenter.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { createRef } from 'react'
import { renderToString } from 'react-dom/server'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import {
  InboxHeader,
  inboxTabId,
  snoozeTime,
  type InboxHeaderProps,
  type InboxHeaderRenderProps,
} from '../../../src/client/react/index.ts'
import type { InboxCounts, InboxItem, InboxSharedProp } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, initAll } from '../helpers.ts'
import { BASE, ID1, item, ok, prop, tick } from '../inbox_setup.ts'

const fullCounts = (unread: number): InboxCounts => ({
  unread,
  unseen: unread,
  at: 1,
  categories: { billing: unread > 0 ? 1 : 0, security: 0 },
  tabs: { urgent: unread > 0 ? 2 : 0 },
})

async function boot(over: Partial<InboxSharedProp> = {}, items: InboxItem[] = [item(ID1)]) {
  const bindings = fakeBindings()
  const c = over.counts ?? fullCounts(5)
  bindings.respond((req) =>
    req.method === 'get'
      ? ok({ items, nextCursor: null, counts: c })
      : ok({ change: { action: 'read', ids: [] }, counts: c })
  )
  const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
  await act(async () => {
    bindings.emitPage({ inbox: prop({ counts: c, ...over }) })
  })
  const gets = () => bindings.requests.filter((r) => r.method === 'get').map((r) => r.url)
  const posts = () => bindings.requests.filter((r) => r.method === 'post')
  return { bindings, client, gets, posts }
}

function mount(props: Partial<InboxHeaderProps> = {}) {
  const view = render(
    <InboxHeader variant="panel" titleId="inbox-title" view="center" {...props} />
  )
  const root = view.container
  const tab = (key: string) => root.querySelector<HTMLElement>(`[data-inbox-tab="${key}"]`)!
  const tabs = () => [...root.querySelectorAll<HTMLElement>('[data-inbox-tab]')]
  const chip = (key: string) => root.querySelector<HTMLElement>(`[data-inbox-category="${key}"]`)!
  const readAll = () => root.querySelector<HTMLElement>('[data-inbox-read-all]')
  const menuButton = () => root.querySelector<HTMLButtonElement>('[data-inbox-menu-button]')
  const menu = () => root.querySelector<HTMLElement>('[data-inbox-menu]')
  return { view, root, tab, tabs, chip, readAll, menuButton, menu }
}

const settle = () => act(async () => await tick())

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

test.group('InboxHeader', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('puts the app’s class, attributes, handlers and ref on the header', async ({ assert }) => {
    await boot()
    const ref = createRef<HTMLDivElement>()
    const keys: string[] = []
    const view = render(
      <InboxHeader
        variant="panel"
        titleId="inbox-title"
        view="center"
        className="mt-2"
        data-test="x"
        id="head"
        data-inbox-header="nope"
        onKeyDown={(event) => keys.push(event.key)}
        ref={ref}
      />
    )
    const header = view.container.firstElementChild as HTMLElement
    assert.strictEqual(ref.current, header)
    assert.equal(header.id, 'head')
    assert.equal(header.dataset.test, 'x')
    assert.isTrue(header.classList.contains('mt-2'))
    assert.equal(header.getAttribute('data-inbox-header'), '')
    fireEvent.keyDown(header, { key: 'a' })
    assert.deepEqual(keys, ['a'])
    await act(async () => {
      fireEvent.click(header.querySelector('[data-inbox-menu-button]')!)
      await tick()
    })
    assert.isNotNull(header.querySelector('[data-inbox-menu]'))
  })

  test('the panel header: title, actions, tabs with their counts, category chips', async ({
    assert,
  }) => {
    await boot()
    const { root, tab, tabs, chip, readAll, menuButton } = mount()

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
        // Offered while snoozing is allowed, with no count of its own.
        ['snoozed', 'Snoozed', 'tab'],
        ['archived', 'Archived', 'tab'],
        ['urgent', 'Urgent 2', 'tab'],
      ]
    )
    // One tab stop: the selected tab.
    assert.equal(tab('all').getAttribute('aria-selected'), 'true')
    assert.equal(tab('all').tabIndex, 0)
    assert.equal(tab('unread').getAttribute('aria-selected'), 'false')
    assert.equal(tab('unread').tabIndex, -1)

    const chips = root.querySelector('[role="group"][aria-label="Categories"]')!
    assert.isNotNull(chips)
    assert.equal(chip('').textContent, 'All categories')
    assert.equal(chip('').getAttribute('aria-pressed'), 'true')
    assert.equal(chip('billing').textContent, 'Cobrança 1')
    assert.equal(chip('billing').getAttribute('aria-pressed'), 'false')
    // No unread: no count.
    assert.equal(chip('security').textContent, 'Security')
  })

  // Fails if the header root takes a tabindex while pausing is off: its
  // markup must be what it was before the pause existed.
  test('without pausing the header root has no tabindex', async ({ assert }) => {
    await boot()
    const { root } = mount()
    assert.isNull(root.querySelector('[data-inbox-header]')!.getAttribute('tabindex'))
  })

  test('a click on a tab loads its list in the view, keeping the category', async ({ assert }) => {
    const { gets } = await boot()
    const { tab, chip } = mount()

    await act(async () => fireEvent.click(chip('billing')))
    assert.equal(gets().at(-1), `${BASE}?category=billing`)
    assert.equal(chip('billing').getAttribute('aria-pressed'), 'true')
    assert.equal(chip('').getAttribute('aria-pressed'), 'false')

    await act(async () => fireEvent.click(tab('unread')))
    assert.equal(gets().at(-1), `${BASE}?filter=unread&category=billing`)
    assert.equal(tab('unread').getAttribute('aria-selected'), 'true')
    assert.equal(tab('unread').tabIndex, 0)

    // A configured tab lists all of its items, in the same category.
    await act(async () => fireEvent.click(tab('urgent')))
    assert.equal(gets().at(-1), `${BASE}?tab=urgent&category=billing`)
    assert.equal(tab('urgent').getAttribute('aria-selected'), 'true')

    // Back to a built-in tab leaves the configured one.
    await act(async () => fireEvent.click(tab('archived')))
    assert.equal(gets().at(-1), `${BASE}?filter=archived&category=billing`)

    // "All categories" clears the category.
    await act(async () => fireEvent.click(chip('')))
    assert.equal(gets().at(-1), `${BASE}?filter=archived`)
  })

  test('the arrow keys, Home and End select and focus a tab, wrapping around', async ({
    assert,
  }) => {
    const { gets } = await boot()
    const { tab } = mount()
    tab('all').focus()

    await act(async () => fireEvent.keyDown(tab('all'), { key: 'ArrowRight' }))
    assert.equal(gets().at(-1), `${BASE}?filter=unread`)
    assert.strictEqual(document.activeElement, tab('unread'))
    assert.equal(tab('unread').getAttribute('aria-selected'), 'true')

    await act(async () => fireEvent.keyDown(tab('unread'), { key: 'End' }))
    assert.equal(gets().at(-1), `${BASE}?tab=urgent`)
    assert.strictEqual(document.activeElement, tab('urgent'))

    await act(async () => fireEvent.keyDown(tab('urgent'), { key: 'ArrowRight' }))
    // The http layer leaves the default filter out.
    assert.equal(gets().at(-1), BASE)
    assert.strictEqual(document.activeElement, tab('all'))

    await act(async () => fireEvent.keyDown(tab('all'), { key: 'ArrowLeft' }))
    assert.strictEqual(document.activeElement, tab('urgent'))

    await act(async () => fireEvent.keyDown(tab('urgent'), { key: 'Home' }))
    assert.strictEqual(document.activeElement, tab('all'))

    // Other keys are left alone (and to the list's shortcuts).
    const before = gets().length
    const event = new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true })
    await act(async () => tab('all').dispatchEvent(event))
    assert.equal(gets().length, before)
    assert.isFalse(event.defaultPrevented)
  })

  test('the arrow keys follow the reading direction', async ({ assert }) => {
    await boot()
    const { root, tab } = mount()
    root.querySelector<HTMLElement>('[role="tablist"]')!.style.direction = 'rtl'
    tab('all').focus()
    await act(async () => fireEvent.keyDown(tab('all'), { key: 'ArrowRight' }))
    assert.strictEqual(document.activeElement, tab('urgent'))
  })

  test('mark all as read is disabled with no unread in the scope, and hidden in the archive', async ({
    assert,
  }) => {
    const { posts } = await boot({ counts: fullCounts(0) })
    const { tab, readAll } = mount()
    assert.equal(readAll()!.getAttribute('aria-disabled'), 'true')
    await act(async () => fireEvent.click(readAll()!))
    assert.lengthOf(posts(), 0)

    await act(async () => fireEvent.click(tab('archived')))
    assert.isNull(readAll())
  })

  test('mark all as read marks the scope of the view', async ({ assert }) => {
    const { posts } = await boot()
    const { tab, readAll } = mount()
    await act(async () => fireEvent.click(tab('urgent')))
    await settle()
    await act(async () => fireEvent.click(readAll()!))
    assert.equal(posts().at(-1)!.url, `${BASE}/read`)
    assert.equal((posts().at(-1)!.data as { tab?: string }).tab, 'urgent')
  })

  test('"Archive all" is in the more actions menu only while archiving is allowed', async ({
    assert,
  }) => {
    await boot({ allowedActions: ['read', 'unread', 'delete'] })
    const { tabs, menuButton } = mount()
    assert.isNull(menuButton())
    assert.notInclude(
      tabs().map((t) => t.dataset.inboxTab),
      'archived'
    )
  })

  test('the more actions menu archives all of the view and closes', async ({ assert }) => {
    const { client, posts } = await boot()
    await act(async () => {
      await client.inbox.view('center').load()
    })
    const { menuButton, menu } = mount()
    assert.isNull(menu())

    await act(async () => fireEvent.click(menuButton()!))
    assert.isNotNull(menu())
    assert.equal(menu()!.getAttribute('role'), 'menu')
    assert.equal(menuButton()!.getAttribute('aria-expanded'), 'true')
    assert.equal(menuButton()!.getAttribute('aria-controls'), menu()!.id)
    // Nested in the header (inside the panel).
    assert.isTrue(menuButton()!.parentElement!.parentElement!.contains(menu()))
    const archiveAll = menu()!.querySelector<HTMLElement>('[data-inbox-archive-all]')!
    assert.equal(archiveAll.getAttribute('role'), 'menuitem')
    assert.equal(archiveAll.textContent, 'Archive all')
    assert.isNull(archiveAll.getAttribute('aria-disabled'))
    // The menu focuses its first item.
    await settle()
    assert.strictEqual(document.activeElement, archiveAll)

    await act(async () => {
      fireEvent.click(archiveAll)
      await tick()
    })
    assert.equal(posts().at(-1)!.url, `${BASE}/archive`)
    assert.isNull(menu())
    // The pause group is not there.
    assert.isNull(document.querySelector('[data-inbox-pause-option]'))
  })

  test('"Archive all" is disabled while the view shows nothing', async ({ assert }) => {
    const { client, posts } = await boot({}, [])
    await act(async () => {
      await client.inbox.view('center').load()
    })
    const { menuButton, menu } = mount()
    await act(async () => fireEvent.click(menuButton()!))
    const archiveAll = menu()!.querySelector<HTMLElement>('[data-inbox-archive-all]')!
    assert.equal(archiveAll.getAttribute('aria-disabled'), 'true')
    await act(async () => fireEvent.click(archiveAll))
    assert.lengthOf(posts(), 0)
  })

  test('Escape closes only the menu and returns focus to its button', async ({ assert }) => {
    const { client } = await boot()
    await act(async () => {
      await client.inbox.view('center').load()
    })
    let outer = 0
    let page = 0
    const onDocument = (event: KeyboardEvent) => {
      if (event.key === 'Escape') page++
    }
    const view = render(
      // The panel's own handler: it must not see the menu's Escape.
      <div onKeyDown={() => outer++}>
        <InboxHeader variant="panel" titleId="t" view="center" />
      </div>
    )
    document.addEventListener('keydown', onDocument)
    try {
      const button = view.container.querySelector<HTMLButtonElement>('[data-inbox-menu-button]')!
      await act(async () => fireEvent.click(button))
      await settle()
      const archiveAll = view.container.querySelector<HTMLElement>('[data-inbox-archive-all]')!
      assert.strictEqual(document.activeElement, archiveAll)

      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      await act(async () => archiveAll.dispatchEvent(event))
      await settle()
      assert.isTrue(event.defaultPrevented)
      assert.equal(outer, 0)
      assert.equal(page, 0)
      assert.isNull(view.container.querySelector('[data-inbox-menu]'))
      assert.strictEqual(document.activeElement, button)
    } finally {
      document.removeEventListener('keydown', onDocument)
    }
  })

  test('the arrow keys move between the menu items; ArrowDown on the button opens it', async ({
    assert,
  }) => {
    const { client } = await boot()
    await act(async () => {
      await client.inbox.view('center').load()
    })
    const { menuButton, menu } = mount()
    menuButton()!.focus()
    await act(async () => fireEvent.keyDown(menuButton()!, { key: 'ArrowDown' }))
    await settle()
    assert.isNotNull(menu())
    assert.strictEqual(document.activeElement, menu()!.querySelector('[role="menuitem"]'))
  })

  test('the page variant links each tab and chip to its list, and switches in place', async ({
    assert,
  }) => {
    const { gets } = await boot()
    const navigated: Array<[unknown, string]> = []
    const { root, tab, chip } = mount({
      variant: 'page',
      view: 'page',
      url: '/inbox?team=4',
      onNavigate: (scope, href) => navigated.push([scope, href]),
    })
    // No title on a page (it has its own heading) and no tablist.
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

    // A plain click switches the view in place and reports it.
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    await act(async () => tab('unread').dispatchEvent(click))
    assert.isTrue(click.defaultPrevented)
    assert.equal(gets().at(-1), `${BASE}?filter=unread`)
    assert.deepEqual(navigated, [
      [{ filter: 'unread', tab: null, category: null }, '/inbox?team=4&filter=unread'],
    ])
    assert.equal(tab('unread').getAttribute('aria-current'), 'page')

    await act(async () => fireEvent.click(chip('billing')))
    assert.equal(gets().at(-1), `${BASE}?filter=unread&category=billing`)
    assert.deepEqual(navigated.at(-1), [
      { filter: 'unread', tab: null, category: 'billing' },
      '/inbox?team=4&filter=unread&category=billing',
    ])

    // A modified click is the browser's (a new tab).
    const before = gets().length
    const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })
    await act(async () => tab('archived').dispatchEvent(modified))
    assert.isFalse(modified.defaultPrevented)
    assert.equal(gets().length, before)
  })

  test('hrefFor builds the links instead', async ({ assert }) => {
    await boot()
    const { tab } = mount({
      variant: 'page',
      hrefFor: (scope) => `/n/${scope.tab ?? scope.filter}`,
    })
    assert.equal(tab('urgent').getAttribute('href'), '/n/urgent')
  })

  test('without categoryFilter there are no chips', async ({ assert }) => {
    await boot({ categoryFilter: false, filterCategories: [] })
    const { root } = mount()
    assert.isNull(root.querySelector('[data-inbox-category]'))
  })

  test('the chips are the subset the config chose, in its order, with its labels and their counts', async ({
    assert,
  }) => {
    await boot({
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
    const { root, chip } = mount()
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

  test('a server from before the chip list: categoryFilter shows every category', async ({
    assert,
  }) => {
    await boot({ categoryFilter: true, filterCategories: undefined })
    const { root } = mount()
    assert.isAbove(root.querySelectorAll('[data-inbox-category]').length, 1)
  })

  test('labels, classes and renderTab replace the defaults', async ({ assert }) => {
    await boot()
    const { root, tab, readAll } = mount({
      labels: { title: 'Avisos', markAllAsRead: 'Ler tudo', all: 'Todas' },
      classes: { tab: 'my-tab', header: 'my-header' },
      renderTab: (t) =>
        `${t.label}${t.selected ? '*' : ''}${t.count === null ? '' : ` ${t.count}`}`,
    })
    assert.equal(root.querySelector('h2')!.textContent, 'Avisos')
    assert.equal(readAll()!.textContent, 'Ler tudo')
    assert.equal(tab('all').textContent, 'Todas*')
    assert.equal(tab('unread').textContent, 'Unread 5')
    assert.include(tab('all').className, 'my-tab')
    assert.include((root.firstElementChild as HTMLElement).className, 'my-header')
  })

  test('renders on the server without a window', async ({ assert }) => {
    await boot()
    const html = withoutWindow(() =>
      renderToString(<InboxHeader variant="panel" titleId="x" view="center" />)
    )
    assert.include(html, 'role="tablist"')
    assert.include(html, 'Mark all as read')
  })

  test('the parent owns the tab ids (idPrefix), so its tabpanel can name the selected tab', async ({
    assert,
  }) => {
    await boot()
    const { tab, tabs } = mount({ idPrefix: 'inbox', listId: 'inbox-list' })
    assert.equal(tab('all').id, inboxTabId('inbox', { filter: 'all', tab: null }))
    assert.equal(tab('urgent').id, inboxTabId('inbox', { filter: 'all', tab: 'urgent' }))
    for (const t of tabs()) assert.equal(t.getAttribute('aria-controls'), 'inbox-list')
    // Without idPrefix: an internal one, still unique per tab.
    cleanup()
    const own = mount()
    const ids = own.tabs().map((t) => t.id)
    assert.lengthOf(new Set(ids), ids.length)
    assert.isTrue(ids.every((id) => id.length > 0))
  })

  test('a tab the view is on but no longer offered: a tab stop stays, then All loads', async ({
    assert,
  }) => {
    const bindings = fakeBindings()
    bindings.respond(() => ok({ items: [], nextCursor: null, counts: fullCounts(5) }))
    const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
    // Before the shared prop: the view sits on a tab nothing offers.
    void client.inbox.view('center').load({ tab: 'gone', category: 'billing' })
    const { tab, tabs } = mount()
    // All is selected at once: it is what the list falls back to (`inboxTabs`).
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
    await act(async () => {
      bindings.emitPage({ inbox: prop({ counts: fullCounts(5) }) })
    })
    await settle()
    const gets = bindings.requests.filter((r) => r.method === 'get').map((r) => r.url)
    // All, keeping the category the config still has.
    assert.equal(gets.at(-1), `${BASE}?category=billing`)
    assert.equal(tab('all').getAttribute('aria-selected'), 'true')
  })

  test('the archive when archiving is no longer allowed falls back to All', async ({ assert }) => {
    const { client, gets } = await boot({ allowedActions: ['read'], categories: [] })
    await act(async () => {
      await client.inbox.view('center').load({ filter: 'archived', category: 'misc' })
    })
    const { tab } = mount()
    await settle()
    // Without configured categories, any category stays.
    assert.equal(gets().at(-1), `${BASE}?category=misc`)
    assert.equal(tab('all').getAttribute('aria-selected'), 'true')
  })

  test('the menu closes when archiving stops being offered, and does not come back open', async ({
    assert,
  }) => {
    const { client } = await boot()
    const view = client.inbox.view('center')
    await act(async () => {
      await view.load()
    })
    const { menuButton, menu } = mount()
    await act(async () => fireEvent.click(menuButton()!))
    assert.isNotNull(menu())
    await act(async () => {
      await view.load({ filter: 'unread' })
    })
    assert.isNull(menuButton())
    await act(async () => {
      await view.load({ filter: 'all' })
    })
    await settle()
    assert.isNull(menu())
    assert.equal(menuButton()!.getAttribute('aria-expanded'), 'false')
  })

  test('mark all as read ignores clicks while one is in flight', async ({ assert }) => {
    const { bindings, posts } = await boot()
    let finish: () => void = () => {}
    bindings.respond((req) =>
      req.method === 'post'
        ? new Promise((resolve) => {
            finish = () =>
              resolve(ok({ change: { action: 'read', ids: [] }, counts: fullCounts(5) }))
          })
        : ok({ items: [], nextCursor: null, counts: fullCounts(5) })
    )
    const { readAll, tab } = mount()
    // From a tab, the counts wait for the server: only the guard stops a second request.
    await act(async () => fireEvent.click(tab('urgent')))
    await settle()
    await act(async () => fireEvent.click(readAll()!))
    await act(async () => fireEvent.click(readAll()!))
    assert.lengthOf(posts(), 1)
    assert.equal(readAll()!.getAttribute('aria-disabled'), 'true')
    assert.equal(readAll()!.getAttribute('aria-busy'), 'true')
    await act(async () => {
      finish()
      await tick()
    })
    assert.isNull(readAll()!.getAttribute('aria-disabled'))
    await act(async () => fireEvent.click(readAll()!))
    assert.lengthOf(posts(), 2)
  })

  test('a failed mark all as read frees the button again', async ({ assert }) => {
    const { bindings, posts } = await boot()
    bindings.respond((req) =>
      req.method === 'post'
        ? { status: 500, headers: {}, data: {} }
        : ok({ items: [], nextCursor: null, counts: fullCounts(5) })
    )
    const { readAll, tab } = mount()
    await act(async () => fireEvent.click(tab('urgent')))
    await settle()
    await act(async () => fireEvent.click(readAll()!))
    await settle()
    assert.lengthOf(posts(), 1)
    assert.isNull(readAll()!.getAttribute('aria-busy'))
    assert.isNull(readAll()!.getAttribute('aria-disabled'))
    await act(async () => fireEvent.click(readAll()!))
    await settle()
    assert.lengthOf(posts(), 2)
  })

  test('a mark all as read that settles after the header left touches nothing', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    let finish: () => void = () => {}
    bindings.respond((req) =>
      req.method === 'post'
        ? new Promise((resolve) => {
            finish = () =>
              resolve(ok({ change: { action: 'read', ids: [] }, counts: fullCounts(5) }))
          })
        : ok({ items: [], nextCursor: null, counts: fullCounts(5) })
    )
    const { view, readAll } = mount()
    await act(async () => fireEvent.click(readAll()!))
    const errors: unknown[][] = []
    const original = console.error
    console.error = (...args: unknown[]) => errors.push(args)
    try {
      view.unmount()
      await act(async () => {
        finish()
        await tick()
      })
    } finally {
      console.error = original
    }
    assert.deepEqual(errors, [])
  })

  test('renderHeader replaces the header row only: the tabs and chips stay', async ({ assert }) => {
    await boot()
    const seen: Array<Record<string, unknown>> = []
    const { root, tabs, chip } = mount({
      renderHeader: (props) => {
        seen.push({ ...props })
        return (
          <div data-custom-row="">
            <h3 id={props.titleId}>{`${props.title} (${props.unread})`}</h3>
            <button type="button" data-custom-read="" onClick={props.markAllRead}>
              read
            </button>
          </div>
        )
      },
    })
    assert.isNull(root.querySelector('h2'))
    assert.isNull(root.querySelector('[data-inbox-read-all]'))
    assert.isNull(root.querySelector('[data-inbox-menu-button]'))
    assert.equal(root.querySelector('h3')!.id, 'inbox-title')
    assert.equal(root.querySelector('h3')!.textContent, 'Notifications (5)')
    assert.lengthOf(tabs(), 5)
    assert.equal(
      root.querySelector('[role="tablist"]')!.getAttribute('aria-labelledby'),
      'inbox-title'
    )
    assert.isNotNull(chip('billing'))
    const last = seen.at(-1)!
    assert.include(last, {
      titleId: 'inbox-title',
      filter: 'all',
      tab: null,
      category: null,
      canMarkAllRead: true,
      canArchiveAll: true,
      markAllReadPending: false,
    })
  })

  // Fails if a custom header row can run "mark all read" or "archive all" where the
  // built-in one offers neither (the Snoozed list): they would change the inbox's rows.
  test('a custom row cannot run the bulk actions where they are not offered', async ({
    assert,
  }) => {
    const { client, posts } = await boot({}, [
      item(ID1, { snoozedUntil: '2030-01-01T09:00:00.000Z' }),
    ])
    await act(async () => {
      await client.inbox.view('center').load({ filter: 'snoozed' })
    })
    const flags: Array<[boolean, boolean]> = []
    const { root } = mount({
      renderHeader: (props) => {
        flags.push([props.canMarkAllRead, props.canArchiveAll])
        return (
          <div>
            <h3 id={props.titleId}>{props.title}</h3>
            <button type="button" data-custom-read="" onClick={props.markAllRead}>
              read
            </button>
            <button type="button" data-custom-archive="" onClick={props.archiveAll}>
              archive
            </button>
          </div>
        )
      },
    })
    assert.deepEqual(flags.at(-1), [false, false])
    await act(async () => {
      fireEvent.click(root.querySelector('[data-custom-read]')!)
      fireEvent.click(root.querySelector('[data-custom-archive]')!)
      await tick()
    })
    assert.deepEqual(posts(), [])
  })

  test('renderHeader on the page replaces the actions, next to the tab links', async ({
    assert,
  }) => {
    await boot()
    const { root, tabs } = mount({
      variant: 'page',
      view: 'page',
      renderHeader: ({ canArchiveAll, archiveAll }) =>
        canArchiveAll && (
          <button type="button" data-custom-archive="" onClick={archiveAll}>
            archive
          </button>
        ),
    })
    assert.isNull(root.querySelector('[data-inbox-read-all]'))
    assert.isNotNull(root.querySelector('[data-custom-archive]'))
    assert.lengthOf(tabs(), 5)
    assert.equal(tabs()[0].tagName, 'A')
  })
})

test.group('InboxHeader | pause', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  const HOUR = 60 * 60 * 1000
  const PRESETS: Array<number | 'tomorrow'> = [30, 120, 'tomorrow']
  /** Counts stamped now by the server, paused until `pausedUntil`. */
  const pausedCounts = (pausedUntil: string | null = null): InboxCounts => ({
    ...fullCounts(5),
    at: Date.now(),
    pausedUntil,
  })
  const pauseOn = (pausedUntil: string | null = null, over: Partial<InboxSharedProp> = {}) =>
    boot({ counts: pausedCounts(pausedUntil), pause: { presets: PRESETS }, ...over })
  const answerWith = (bindings: ReturnType<typeof fakeBindings>, pausedUntil: string | null) =>
    bindings.respond((req) =>
      req.method === 'get'
        ? ok({ items: [item(ID1)], nextCursor: null, counts: pausedCounts(pausedUntil) })
        : ok({
            change: { action: req.url.endsWith('/resume') ? 'resume' : 'pause', ids: [] },
            counts: pausedCounts(pausedUntil),
          })
    )

  test('the menu has a group of pause times, after "Archive all", each with its end', async ({
    assert,
  }) => {
    await pauseOn()
    const { menuButton, menu } = mount()
    await act(async () => fireEvent.click(menuButton()!))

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
    // Each shows its end, as the paused line would.
    const end = new Date(Date.now() + 30 * 60 * 1000)
    assert.equal(
      options[0].querySelector('[data-inbox-pause-time]')!.textContent,
      snoozeTime(end, Date.now(), undefined)
    )
  })

  test('the menu exists for pausing alone: no "Archive all", no separator', async ({ assert }) => {
    await pauseOn(null, { allowedActions: ['read', 'unread'] })
    const { menuButton, menu } = mount()
    assert.isNotNull(menuButton())
    await act(async () => fireEvent.click(menuButton()!))
    assert.isNull(menu()!.querySelector('[data-inbox-archive-all]'))
    assert.isNull(menu()!.querySelector('[role="separator"]'))
    assert.lengthOf(menu()!.querySelectorAll('[data-inbox-pause-option]'), 3)
    // The first item takes the focus.
    await settle()
    assert.strictEqual(document.activeElement, menu()!.querySelector('[role="menuitem"]'))
  })

  test('the menu stays in a tab that cannot archive, while pausing is offered', async ({
    assert,
  }) => {
    await pauseOn()
    const { menuButton, tab } = mount()
    await act(async () => fireEvent.click(tab('unread')))
    await settle()
    assert.isNotNull(menuButton())
  })

  test('a minute preset pauses from the click; "Until tomorrow" sends the end its label showed', async ({
    assert,
  }) => {
    const { bindings, posts } = await pauseOn()
    const { menuButton, menu } = mount()

    await act(async () => fireEvent.click(menuButton()!))
    const thirty = menu()!.querySelector<HTMLElement>('[data-inbox-pause-option="30"]')!
    await act(async () => {
      fireEvent.click(thirty)
      await tick()
    })
    const first = posts().at(-1)!
    assert.equal(first.url, `${BASE}/pause`)
    const sent = Date.parse((first.data as { until: string }).until)
    assert.closeTo(sent - Date.now(), 30 * 60 * 1000, 5000)
    // The menu closed, and focus went back to its button.
    assert.isNull(menu())
    assert.strictEqual(document.activeElement, menuButton())

    answerWith(bindings, null)
    await act(async () => fireEvent.click(menuButton()!))
    const tomorrow = menu()!.querySelector<HTMLElement>('[data-inbox-pause-option="tomorrow"]')!
    const shown = tomorrow.querySelector('[data-inbox-pause-time]')!.textContent
    await act(async () => {
      fireEvent.click(tomorrow)
      await tick()
    })
    const until = new Date((posts().at(-1)!.data as { until: string }).until)
    assert.equal(until.getHours(), 8)
    assert.equal(snoozeTime(until, Date.now(), undefined), shown)
  })

  // Fails if a menu left open across the end "Until tomorrow" showed
  // (8:00) sends that past instant, which the server refuses: counted again from now.
  test('"Until tomorrow" left open past its end sends the next one', async ({ assert }) => {
    const { posts } = await pauseOn()
    const { menuButton, menu } = mount()
    await act(async () => fireEvent.click(menuButton()!))
    const tomorrow = menu()!.querySelector<HTMLElement>('[data-inbox-pause-option="tomorrow"]')!
    // The store's clock moves a day on while the menu stays as rendered.
    const inbox = getNotificationsClient()!.inbox!
    const later = inbox.serverNow() + 24 * HOUR + 60_000
    inbox.serverNow = () => later
    await act(async () => {
      fireEvent.click(tomorrow)
      await tick()
    })
    const until = Date.parse((posts().at(-1)!.data as { until: string }).until)
    assert.isAbove(until, later)
    assert.equal(new Date(until).getHours(), 8)
  })

  test('while paused: the line, and Resume, which focuses the menu button', async ({ assert }) => {
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    const { bindings, posts } = await pauseOn(until)
    const { root, menuButton } = mount()

    const live = root.querySelector<HTMLElement>('[aria-live="polite"]')!
    const line = root.querySelector<HTMLElement>('[data-inbox-paused-until]')!
    assert.equal(
      line.textContent,
      `Notifications paused until ${snoozeTime(until, Date.now(), undefined)}Resume`
    )
    const resume = line.querySelector<HTMLButtonElement>('[data-inbox-resume]')!
    assert.equal(resume.textContent, 'Resume')

    answerWith(bindings, null)
    resume.focus()
    await act(async () => {
      fireEvent.click(resume)
      await tick()
    })
    assert.equal(posts().at(-1)!.url, `${BASE}/resume`)
    // The line left with the focused button: focus is on the menu button.
    assert.isNull(root.querySelector('[data-inbox-paused-until]'))
    assert.isNotNull(live.isConnected ? live : null)
    assert.strictEqual(document.activeElement, menuButton())
  })

  test('Resume without a menu button focuses the panel', async ({ assert }) => {
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    const { bindings } = await pauseOn(until)
    const view = render(
      <div data-inbox-panel="" tabIndex={-1}>
        <InboxHeader
          variant="panel"
          titleId="inbox-title"
          view="center"
          renderHeader={({ titleId }) => <h2 id={titleId}>Mine</h2>}
        />
      </div>
    )
    answerWith(bindings, null)
    const resume = view.container.querySelector<HTMLButtonElement>('[data-inbox-resume]')!
    resume.focus()
    await act(async () => {
      fireEvent.click(resume)
      await tick()
    })
    assert.strictEqual(document.activeElement, view.container.querySelector('[data-inbox-panel]'))
  })

  test('the line leaves on its own when the pause ends', async ({ assert }) => {
    const until = new Date(Date.now() + 80).toISOString()
    await pauseOn(until)
    const { root } = mount()
    assert.isNotNull(root.querySelector('[data-inbox-paused-until]'))
    await act(async () => await tick(150))
    assert.isNull(root.querySelector('[data-inbox-paused-until]'))
  })

  test('the provider texts and the labels prop reach the pause', async ({ assert }) => {
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    await pauseOn(until)
    const { root, menuButton, menu } = mount({
      labels: { pausedUntil: 'Pausado até {time}', resume: 'Retomar', pause: 'Pausar' },
    })
    assert.match(root.querySelector('[data-inbox-paused-until]')!.textContent!, /^Pausado até /)
    assert.equal(root.querySelector('[data-inbox-resume]')!.textContent, 'Retomar')
    await act(async () => fireEvent.click(menuButton()!))
    assert.include(menu()!.querySelector('[role="group"]')!.textContent, 'Pausar')
  })

  test('with pausing off there is no pause group, no line and no live region', async ({
    assert,
  }) => {
    await boot({
      counts: { ...fullCounts(5), pausedUntil: new Date(Date.now() + HOUR).toISOString() },
    })
    const { root, menuButton, menu } = mount()
    assert.isNull(root.querySelector('[aria-live]'))
    assert.isNull(root.querySelector('[data-inbox-paused-until]'))
    await act(async () => fireEvent.click(menuButton()!))
    assert.isNull(menu()!.querySelector('[role="group"]'))
    assert.lengthOf(menu()!.querySelectorAll('[role="menuitem"]'), 1)
  })
})

test.group('InboxHeader | pause announcements and render props', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  const HOUR = 60 * 60 * 1000
  const pausedCounts = (pausedUntil: string | null = null): InboxCounts => ({
    ...fullCounts(5),
    at: Date.now(),
    pausedUntil,
  })
  const pauseOn = (pausedUntil: string | null = null, over: Partial<InboxSharedProp> = {}) =>
    boot({ counts: pausedCounts(pausedUntil), pause: { presets: [30, 'tomorrow'] }, ...over })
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

  test('the live region announces a change made while the page is open, never the state it arrived with', async ({
    assert,
  }) => {
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    const { bindings } = await pauseOn(until)
    const { root, menuButton, menu } = mount()
    await settle()
    // Arrived paused: the line shows, the live region says nothing.
    assert.isNotNull(root.querySelector('[data-inbox-paused-until]'))
    assert.equal(live(root).textContent, '')
    // The line itself is not in the live region.
    assert.isNull(live(root).querySelector('[data-inbox-paused-until]'))

    // Resuming is a change: announced.
    answerWith(bindings, null)
    await act(async () => {
      fireEvent.click(root.querySelector('[data-inbox-resume]')!)
      await tick()
    })
    assert.equal(live(root).textContent, 'Notifications resumed')

    // Pausing is a change: announced with its end.
    const later = new Date(Date.now() + 30 * 60 * 1000)
    answerWith(bindings, later.toISOString())
    await act(async () => fireEvent.click(menuButton()!))
    await act(async () => {
      fireEvent.click(menu()!.querySelector('[data-inbox-pause-option="30"]')!)
      await tick()
    })
    assert.equal(
      live(root).textContent,
      `Notifications paused until ${snoozeTime(later, Date.now(), undefined)}`
    )
  })

  test('a header mounted while not paused announces nothing until something changes', async ({
    assert,
  }) => {
    await pauseOn(null)
    const { root } = mount()
    await settle()
    assert.equal(live(root).textContent, '')
  })

  test('renderHeader receives the pause: the choices as the menu computes them, the line, pause and resume', async ({
    assert,
  }) => {
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    const { bindings, posts } = await pauseOn(until)
    let seen: InboxHeaderRenderProps | null = null
    const { root } = mount({
      renderHeader: (props) => {
        seen = props
        return (
          <div>
            <h2 id={props.titleId}>{props.title}</h2>
            {props.pausedText && <p data-own-line="">{props.pausedText}</p>}
            {props.pausedUntil !== null && (
              <button type="button" data-own-resume="" onClick={props.resume}>
                resume
              </button>
            )}
            {props.pauseMenu?.choices.map((choice) => (
              <button
                key={choice.key}
                type="button"
                data-own-pause={choice.key}
                onClick={choice.choose}
              >
                {`${choice.label} ${choice.time}`}
              </button>
            ))}
          </div>
        )
      },
    })
    const props = seen!
    assert.equal(props.pausedUntil, until)
    assert.equal(
      root.querySelector('[data-own-line]')!.textContent,
      `Notifications paused until ${snoozeTime(until, Date.now(), undefined)}`
    )
    assert.equal(props.pauseMenu!.label, 'Pause notifications')
    assert.deepEqual(
      props.pauseMenu!.choices.map((choice) => [choice.key, choice.label]),
      [
        ['30', 'For 30 minutes'],
        ['tomorrow', 'Until tomorrow'],
      ]
    )

    answerWith(bindings, null)
    await act(async () => {
      fireEvent.click(root.querySelector('[data-own-resume]')!)
      await tick()
    })
    assert.equal(posts().at(-1)!.url, `${BASE}/resume`)
    assert.isNull(seen!.pausedUntil)
    assert.isNull(seen!.pausedText)

    // "Until tomorrow" sends the end its choice shows, as the built-in menu.
    const tomorrow = seen!.pauseMenu!.choices[1]
    await act(async () => {
      fireEvent.click(root.querySelector('[data-own-pause="tomorrow"]')!)
      await tick()
    })
    assert.equal((posts().at(-1)!.data as { until: string }).until, tomorrow.until.toISOString())
    // `pause(choice)` does the same as `choose()`.
    await act(async () => {
      seen!.pause(seen!.pauseMenu!.choices[0])
      await tick()
    })
    assert.closeTo(
      Date.parse((posts().at(-1)!.data as { until: string }).until) - Date.now(),
      30 * 60 * 1000,
      5000
    )
  })

  test('without pausing, renderHeader gets no pause menu and no line', async ({ assert }) => {
    await boot()
    let seen: InboxHeaderRenderProps | null = null
    mount({
      renderHeader: (props) => {
        seen = props
        return <h2 id={props.titleId}>{props.title}</h2>
      },
    })
    assert.isNull(seen!.pauseMenu)
    assert.isNull(seen!.pausedUntil)
    assert.isNull(seen!.pausedText)
  })

  test('Resume in a standalone header without a menu button focuses the header itself', async ({
    assert,
  }) => {
    const until = new Date(Date.now() + 2 * HOUR).toISOString()
    const { bindings } = await pauseOn(until)
    const { root } = mount({
      renderHeader: ({ titleId }) => <h2 id={titleId}>Mine</h2>,
    })
    answerWith(bindings, null)
    const resume = root.querySelector<HTMLButtonElement>('[data-inbox-resume]')!
    resume.focus()
    await act(async () => {
      fireEvent.click(resume)
      await tick()
    })
    const header = root.querySelector<HTMLElement>('[data-inbox-header]')!
    assert.strictEqual(document.activeElement, header)
    assert.equal(header.getAttribute('tabindex'), '-1')
  })
})

/**
 * The Popover API and `:focus-visible` (as after a key press), which
 * happy-dom lacks, for `fn`: the tooltips and the menu run as in a browser.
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

test.group('InboxHeader | no tooltip on the focus the menu gives back', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  const tooltip = () => document.querySelector<HTMLElement>('[role="tooltip"]')

  // Fails if the "More actions" button shows its tooltip when the menu
  // closes after a choice by keyboard: the first Escape would then only
  // dismiss the tooltip, and a second one close the panel.
  test('a pause chosen from the menu returns the focus without the tooltip', async ({ assert }) => {
    await withKeyboardBrowser(async () => {
      await boot({ pause: { presets: [30] } })
      const { menuButton, menu } = mount()
      menuButton()!.focus()
      await act(async () => fireEvent.keyDown(menuButton()!, { key: 'ArrowDown' }))
      await settle()
      // The keyboard focus that opened it showed the tooltip; the menu hid it.
      const option = menu()!.querySelector<HTMLElement>('[data-inbox-pause-option="30"]')!
      option.focus()
      await act(async () => {
        fireEvent.keyDown(option, { key: 'Enter' })
        fireEvent.click(option)
        await tick(400)
      })
      assert.isNull(menu())
      assert.strictEqual(document.activeElement, menuButton())
      assert.isNull(tooltip())
    })
  })

  // Fails if "Archive all" (the same menu, the same close) shows it.
  test('"Archive all" returns the focus without the tooltip', async ({ assert }) => {
    await withKeyboardBrowser(async () => {
      const { client } = await boot()
      await act(async () => {
        await client.inbox.view('center').load()
      })
      const { menuButton, menu } = mount()
      await act(async () => fireEvent.click(menuButton()!))
      await settle()
      const archiveAll = menu()!.querySelector<HTMLElement>('[data-inbox-archive-all]')!
      await act(async () => {
        fireEvent.click(archiveAll)
        await tick(400)
      })
      assert.isNull(menu())
      assert.strictEqual(document.activeElement, menuButton())
      assert.isNull(tooltip())
    })
  })

  // Fails if Escape in the menu gives the focus back with the tooltip.
  test('Escape in the menu returns the focus without the tooltip', async ({ assert }) => {
    await withKeyboardBrowser(async () => {
      await boot({ pause: { presets: [30] } })
      const { menuButton, menu } = mount()
      await act(async () => fireEvent.click(menuButton()!))
      await settle()
      const option = menu()!.querySelector<HTMLElement>('[role="menuitem"]')!
      await act(async () => {
        option.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        )
        await tick(400)
      })
      assert.isNull(menu())
      assert.strictEqual(document.activeElement, menuButton())
      assert.isNull(tooltip())
    })
  })

  // Fails if the rule hides the tooltip from a user who moves to the
  // button by keyboard (WCAG 1.4.13 keeps it, dismissed by Escape).
  test('keyboard focus that the user moves to the button still shows the tooltip', async ({
    assert,
  }) => {
    await withKeyboardBrowser(async () => {
      await boot({ pause: { presets: [30] } })
      const { menuButton, menu } = mount()
      // The menu closed once before: no mark is left behind.
      await act(async () => fireEvent.click(menuButton()!))
      await settle()
      await act(async () => {
        menu()!
          .querySelector<HTMLElement>('[role="menuitem"]')!
          .dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
          )
        await tick(400)
      })
      menuButton()!.blur()
      await act(async () => {
        menuButton()!.focus()
        await tick(400)
      })
      assert.isNotNull(tooltip())
      assert.equal(tooltip()!.textContent, 'More actions')
    })
  })
})
