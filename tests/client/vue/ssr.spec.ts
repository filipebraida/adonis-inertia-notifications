import { test } from '@japa/runner'
import { defineAsyncComponent, defineComponent, h, ref } from 'vue'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import {
  NotificationCenter,
  NotificationHoursEditor,
  NotificationList,
  NotificationPreferences,
  PushDevices,
  NotificationsProvider,
  Toaster,
  Tooltip,
  toast,
  trans,
  useNotificationLabels,
  useNotifications,
} from '../../../src/client/vue/index.ts'
import type { InboxSharedProp } from '../../../src/wire.ts'
import { digestTable } from '../react/digest_fixtures.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, counts, item, ok, prop } from '../inbox_setup.ts'
import { cleanupVue, flush, hydrateVue, mountVue, renderVueToString } from './harness.ts'

/**
 * What a Vue server renders and what the browser hydrates must agree, as
 * in React (decision 7): under the provider, the first render follows the
 * page's prop even where the store moved on in between.
 */

/** A client that took the page's prop, as the browser's does before hydrating. */
function boot(inbox?: InboxSharedProp) {
  const bindings = fakeBindings()
  bindings.respond(() => ok({ items: [], nextCursor: null, counts: counts(0, 0) }))
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  if (inbox) bindings.emitPage({ inbox })
  return { bindings, client }
}

const Bell = defineComponent({
  setup() {
    const { counts: c, ready } = useNotifications()
    const { labels } = useNotificationLabels()
    return () =>
      h(
        'span',
        { 'data-testid': 'bell' },
        `${ready.value ? 'ready' : 'idle'}:${c.value.unread}:${String(labels.value?.inbox_bell ?? trans('inbox_bell'))}`
      )
  },
})

test.group('Vue server render and hydration', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
  })

  test('the Toaster renders nothing on the server and hydrates without a warning', async ({
    assert,
  }) => {
    const html = await renderVueToString(() => h(Toaster, { progress: true }))
    assert.equal(html, '<!---->')
    boot()
    const run = await hydrateVue(html, () => h(Toaster, { progress: true }))
    assert.deepEqual(run.warnings, [])
    toast('After', { duration: null })
    await flush()
    assert.isNotNull(document.querySelector('section[data-toaster]'))
    run.unmount()
    assert.isNull(document.querySelector('.notifications-toaster-host'))
  })

  test('without init on the server: the provider and a bell render the empty state', async ({
    assert,
  }) => {
    const page = { url: BASE, props: { inbox: prop({ counts: counts(2, 2) }) } }
    const html = await renderVueToString(() =>
      h(NotificationsProvider, { page }, () => [h(Bell), h(Toaster)])
    )
    // The provider's snapshot: the page's counts, ready.
    assert.include(html, 'ready:2:Notifications')
  })

  test('the store moved on between the server render and hydration: no warning, then live', async ({
    assert,
  }) => {
    const inbox = prop({ counts: counts(2, 2) })
    const page = { url: BASE, props: { inbox } }
    const tree = () =>
      h(NotificationsProvider, { page }, () => [
        h(Bell),
        h(Tooltip, { text: 'Archive' }, () => h('button', { type: 'button' }, 'A')),
        h(Toaster),
      ])
    const html = await renderVueToString(tree)
    assert.include(html, 'ready:2:')
    // The browser's store already has newer counts.
    boot(prop({ counts: counts(7, 7) }))
    const run = await hydrateVue(html, tree)
    assert.deepEqual(run.warnings, [])
    assert.include(run.container.textContent, 'ready:7:')
    run.unmount()
  })

  // Review I1: fails if a component that hydrates after the provider mounted (an async
  // chunk, Suspense, lazy hydration) starts from the live store over the server's markup.
  test('a bell in an async component hydrates late from the page, then goes live', async ({
    assert,
  }) => {
    const inbox = prop({ counts: counts(2, 2) })
    const page = { url: BASE, props: { inbox } }
    let resolve!: (component: typeof Bell) => void
    const AsyncBell = defineAsyncComponent(
      () => new Promise<typeof Bell>((done) => (resolve = done))
    )
    const html = await renderVueToString(() =>
      h(NotificationsProvider, { page }, () => h('div', [h(Bell)]))
    )
    const tree = () => h(NotificationsProvider, { page }, () => h('div', [h(AsyncBell)]))
    const { bindings } = boot(inbox)
    const run = await hydrateVue(html, tree)
    // The store moves on while the chunk loads.
    bindings.emitPage({ inbox: prop({ counts: counts(7, 7) }) })
    resolve(Bell)
    await flush()
    await flush()
    assert.deepEqual(run.warnings, [])
    assert.include(run.container.textContent, 'ready:7:')
    run.unmount()
  })

  test('the provider’s labels and locale change the texts without remounting', async ({
    assert,
  }) => {
    boot(prop({ counts: counts(1, 1) }))
    let setups = 0
    const Counted = defineComponent({
      setup() {
        setups++
        const { labels: provided, locale: providedLocale } = useNotificationLabels()
        return () => h('i', `${String(provided.value?.inbox_bell)}|${providedLocale.value}`)
      },
    })
    const labels = ref<Record<string, string>>({ inbox_bell: 'Sino', toaster_label: 'Avisos' })
    const locale = ref('pt-BR')
    const { container } = mountVue(() =>
      h(NotificationsProvider, { page: null, labels: labels.value, locale: locale.value }, () => [
        h(Counted),
        h(Toaster, { hotkey: false }),
      ])
    )
    await flush()
    assert.equal(container.textContent, 'Sino|pt-BR')
    assert.equal(
      document.querySelector('section[data-toaster]')!.getAttribute('aria-label'),
      'Avisos'
    )
    labels.value = { inbox_bell: 'Bell', toaster_label: 'Alerts' }
    locale.value = 'en'
    await flush()
    assert.equal(container.textContent, 'Bell|en')
    assert.equal(
      document.querySelector('section[data-toaster]')!.getAttribute('aria-label'),
      'Alerts'
    )
    assert.equal(setups, 1)
  })

  // Review m6: fails if `page: undefined`, which the prop's type allows, warns.
  test('the provider takes page: undefined and null without a warning', async ({ assert }) => {
    boot()
    const run = mountVue(() => [
      h(NotificationsProvider, { page: undefined }, () => h(Bell)),
      h(NotificationsProvider, { page: null }, () => h(Bell)),
    ])
    await flush()
    assert.deepEqual(run.warnings, [])
  })

  test('two server renders one after the other never share labels', async ({ assert }) => {
    const render = (labels: Record<string, string>) =>
      renderVueToString(() => h(NotificationsProvider, { page: null, labels }, () => h(Bell)))
    assert.include(await render({ inbox_bell: 'Sino' }), ':Sino')
    assert.include(await render({}), ':Notifications')
  })

  // Fails if the center's trigger slot sees another count on the server than on the
  // browser's first render without a provider (the empty server state), or the live
  // count never comes after mounting.
  test('without a provider the center draws the empty bell on the server, the count once mounted', async ({
    assert,
  }) => {
    const tree = () =>
      h(NotificationCenter, null, {
        trigger: ({ count }: { count: number }) => [`n=${count}`],
      })
    const html = await renderVueToString(tree)
    assert.include(html, 'n=0')
    assert.include(html, 'aria-label="Notifications"')
    assert.notInclude(html, 'data-inbox-panel')
    boot(prop({ counts: counts(5, 5) }))
    const run = await hydrateVue(html, tree)
    assert.deepEqual(run.warnings, [])
    const bell = run.container.querySelector<HTMLElement>('[data-inbox-bell]')!
    assert.equal(bell.textContent, 'n=5')
    assert.equal(bell.getAttribute('aria-label'), 'Notifications, 5 new')
    run.unmount()
  })

  // Fails if the center inside the provider does not draw the page's count on the server,
  // or its first browser render reads the store, which moved on (a mismatch), or it never
  // follows the store after mounting.
  test('inside the provider the center draws the page’s count, hydrates clean, then goes live', async ({
    assert,
  }) => {
    const page = { url: BASE, props: { inbox: prop({ counts: counts(2, 2) }) } }
    const tree = () =>
      h(NotificationsProvider, { page }, () =>
        h(NotificationCenter, null, {
          trigger: ({ count }: { count: number }) => [`n=${count}`],
        })
      )
    const html = await renderVueToString(tree)
    assert.include(html, 'n=2')
    assert.include(html, 'aria-label="Notifications, 2 new"')
    boot(prop({ counts: counts(7, 7) }))
    const run = await hydrateVue(html, tree)
    assert.deepEqual(run.warnings, [])
    const bell = run.container.querySelector<HTMLElement>('[data-inbox-bell]')!
    assert.equal(bell.textContent, 'n=7')
    assert.equal(bell.getAttribute('aria-label'), 'Notifications, 7 new')
    run.unmount()
  })

  test('the tooltip draws the title on the server and hydrates without a warning', async ({
    assert,
  }) => {
    const tree = () =>
      h(Tooltip, { text: 'Archive', shortcut: 'E' }, () =>
        h('button', { 'type': 'button', 'aria-label': 'Archive' }, 'A')
      )
    const html = await renderVueToString(tree)
    assert.include(html, 'title="Archive (E)"')
    const run = await hydrateVue(html, tree)
    assert.deepEqual(run.warnings, [])
    run.unmount()
  })

  // Decision 7 for the list page: fails if the server does not draw the tabs, the chips
  // and the first page with its day (and the bell's count beside it), if the browser's
  // hydration of it warns or asks for the rows it has, or if a list mounted later on its
  // page (a client-side visit) takes those rows without the one reload they need.
  test('the list page inside the provider: server tabs, chips, first page and day; clean hydration; a later mount reloads once', async ({
    assert,
  }) => {
    const happy = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM
    const address = window.location.href
    const url = '/notifications?filter=unread'
    happy.setURL(`http://localhost${url}`)
    const NOON = Date.parse('2026-12-02T12:00:00.000Z')
    const now = Date.now
    Date.now = () => NOON
    try {
      const inbox = prop({
        counts: { unread: 3, unseen: 3, at: NOON },
        revision: 'r1',
        categories: [{ key: 'billing', label: 'Billing', unread: 1 }],
        categoryFilter: true,
      })
      const page = { url, props: { inbox } }
      const initial = {
        filter: 'unread' as const,
        tab: null,
        category: null,
        notifications: {
          data: [
            item(ID1, { title: 'Server row', group: null, createdAt: '2026-12-02T11:00:00.000Z' }),
          ],
        },
        nextCursor: null,
        revision: 'r1',
      }
      const tree = () =>
        h(NotificationsProvider, { page }, () => [
          h(NotificationCenter),
          h(NotificationList, { initial, locale: 'en-US' }),
        ])
      const html = await renderVueToString(tree)
      assert.include(html, 'aria-label="Notifications, 3 new"')
      assert.match(
        html,
        /aria-current="page"[^>]*data-inbox-tab="unread"|data-inbox-tab="unread"[^>]*aria-current="page"/
      )
      assert.include(html, 'data-inbox-category="billing"')
      assert.include(html, 'Server row')
      assert.include(html, '>Today<')
      assert.include(html, '1 hour ago')

      const { bindings } = boot()
      bindings.respond(() =>
        ok({
          items: [item(ID1, { title: 'Fresh', group: null })],
          nextCursor: null,
          counts: counts(3, 3),
        })
      )
      const gets = () =>
        bindings.requests.filter((r) => r.method === 'get' && r.url.startsWith(BASE))
      const run = await hydrateVue(html, tree)
      assert.deepEqual(run.warnings, [])
      // Inertia's first page event, after the hydration.
      bindings.emitPage({ inbox }, 'server')
      await flush()
      assert.lengthOf(gets(), 0)
      assert.include(run.container.textContent!, 'Server row')
      assert.equal(run.container.querySelector('[data-inbox-badge]')!.textContent, '3')
      run.unmount()
      await flush()

      // The same page mounted later (a client-side visit, no page event vouching).
      const later = mountVue(tree)
      assert.include(later.container.textContent!, 'Server row')
      await flush()
      await flush()
      assert.lengthOf(gets(), 1)
      assert.include(later.container.textContent!, 'Fresh')
      later.unmount()
    } finally {
      Date.now = now
      happy.setURL(address)
    }
  })

  // Fails if the table, its frequency menus, its hours editor (weekday
  // names in the provider's locale) and the push section do not render on
  // the server without a client, or the browser's hydration of them warns.
  test('the preferences table with its hours editor: server in pt-BR without init, clean hydration, then live', async ({
    assert,
  }) => {
    const page = { url: '/settings', props: { inbox: prop({ preferences: true }) } }
    const initial = digestTable()
    const tree = () =>
      h(NotificationsProvider, { page, locale: 'pt-BR' }, () => [
        h(NotificationPreferences, { initial }),
        h(PushDevices),
      ])
    const html = await renderVueToString(tree)
    assert.include(html, '<table')
    assert.include(html, 'segunda-feira')
    assert.match(html, /<option value="daily" selected/)
    assert.notInclude(html, 'data-inbox-push-device')
    const { bindings } = boot(prop({ preferences: true }))
    const run = await hydrateVue(html, tree)
    assert.deepEqual(run.warnings, [])
    const menu = run.container.querySelector<HTMLSelectElement>('[data-inbox-frequency="billing"]')!
    assert.equal(menu.value, 'daily')
    assert.include(
      bindings.requests.map((r) => `${r.method} ${r.url}`),
      `get ${BASE}/preferences`
    )
    run.unmount()
  })

  // Task 6 review: fails if the frequency menu, hydrated on the server's
  // value (marked `selected` in the markup, which hydration does not
  // compare), keeps it when the live table brings another one.
  test('the frequency menu after hydration shows the value the live table brings', async ({
    assert,
  }) => {
    const page = { url: '/settings', props: { inbox: prop({ preferences: true }) } }
    const initial = digestTable()
    const tree = () =>
      h(NotificationsProvider, { page, locale: 'en' }, () =>
        h(NotificationPreferences, { initial })
      )
    const html = await renderVueToString(tree)
    assert.match(html, /<option value="daily" selected/)
    const { bindings } = boot(prop({ preferences: true }))
    // The table read once hydrated says weekly (changed on another device).
    bindings.respond((req) =>
      req.url.startsWith(`${BASE}/preferences`)
        ? ok(digestTable({ frequency: 'weekly' }))
        : ok({ items: [], nextCursor: null, counts: counts(0, 0) })
    )
    const run = await hydrateVue(html, tree)
    assert.deepEqual(run.warnings, [])
    await flush()
    await flush()
    const menu = run.container.querySelector<HTMLSelectElement>('[data-inbox-frequency="billing"]')!
    assert.equal(menu.value, 'weekly')
    run.unmount()
  })

  test('the standalone hours editor: server from initial, clean hydration', async ({ assert }) => {
    const page = { url: '/settings', props: { inbox: prop({ preferences: true }) } }
    const tree = () =>
      h(NotificationsProvider, { page, locale: 'en' }, () =>
        h(NotificationHoursEditor, { initial: digestTable() })
      )
    const html = await renderVueToString(tree)
    assert.match(html, /data-inbox-hours(="")?[ >]/)
    assert.include(html, 'Monday')
    boot(prop({ preferences: true }))
    const run = await hydrateVue(html, tree)
    assert.deepEqual(run.warnings, [])
    assert.equal(
      run.container.querySelector<HTMLInputElement>('[data-inbox-hours-start]')!.value,
      '09:00'
    )
    run.unmount()
  })
})
