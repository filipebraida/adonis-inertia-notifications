// Adapted from inertiaui/notifications (vue/src/NotificationList.vue behaviour, docs/notification-center/notifications-page.md), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'
import {
  KeepAlive,
  defineComponent,
  h,
  nextTick,
  ref,
  shallowRef,
  withModifiers,
  type PropType,
} from 'vue'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import {
  NotificationItem,
  NotificationList,
  type NotificationItemProps,
  type NotificationListInitial,
} from '../../../src/client/vue/index.ts'
import type { InboxHeaderRenderProps } from '../../../src/client/vue/inbox_header.ts'
import type { InboxCounts, InboxItem } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, ID2, item, ok, prop } from '../inbox_setup.ts'
import { cleanupVue, flush, mountVue } from './harness.ts'

/**
 * What only Vue has on the list page: the slots in place of the render
 * props, the `item-click`/`action` events with `.prevent`, an app's
 * attributes, `<KeepAlive>`, and the page's `initial` handed down from an
 * Inertia page component's props. Everything else is in
 * `tests/client/parity/notification_list.spec.ts`.
 */

const CHANNEL = 'notifications/users/1'
const ID0 = '0192f1c0-7a3b-7c1e-9d4f-000000000009'

const row = (id: string, over: Partial<InboxItem> = {}) =>
  item(id, { group: null, toast: null, ...over })
const countsOf = (unread: number, unseen = unread, at = 1): InboxCounts => ({ unread, unseen, at })

/** The page's address (happy-dom starts on about:blank, where the history cannot change it). */
function visitUrl(url: string) {
  const happy = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM
  const before = window.location.href
  happy.setURL(`http://localhost${url}`)
  return () => happy.setURL(before)
}

type Answer = { items: InboxItem[]; nextCursor: string | null } | 'fail'

async function boot(pages: Answer[] = [], shared: Record<string, unknown> = {}) {
  const bindings = fakeBindings()
  const c = countsOf(5)
  const queue = pages.length > 0 ? [...pages] : [{ items: [row(ID1), row(ID2)], nextCursor: null }]
  bindings.respond((req) => {
    if (req.method === 'get' && req.url.split('?')[0] === BASE) {
      const answer = queue.length > 1 ? queue.shift()! : queue[0]
      if (answer === 'fail') return { status: 500, headers: {}, data: {} }
      return ok({ ...answer, counts: c })
    }
    return ok({ change: { action: 'read', ids: [] }, counts: c })
  })
  bindings.setUrl = (url, opts = {}) => {
    if (opts.replace) window.history.replaceState({ page: 'inertia' }, '', url)
    else window.history.pushState({ page: 'inertia' }, '', url)
  }
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  const inboxProp = prop({ counts: c, channel: CHANNEL, ...shared })
  bindings.emitPage({ inbox: inboxProp })
  await flush()
  const gets = () =>
    bindings.requests
      .filter((r) => r.method === 'get' && r.url.split('?')[0] === BASE)
      .map((r) => r.url.slice(BASE.length))
  return { bindings, client, gets, inboxProp }
}

const page = () => document.querySelector<HTMLElement>('[data-inbox-page]')!
const itemEl = (id: string) =>
  page().querySelector<HTMLElement>(`[data-inbox-item][data-inbox-id="${id}"]`)!
const titles = () =>
  [...document.querySelectorAll('[data-inbox-title]')].map((title) => title.textContent)

test.group('Vue NotificationList', (group) => {
  let restore: Array<() => void> = []
  group.each.setup(() => {
    restore = [visitUrl('/notifications')]
  })
  group.each.teardown(() => {
    try {
      cleanupVue()
    } finally {
      getNotificationsClient()?.destroy()
      restore.reverse().forEach((fn) => fn())
    }
  })

  // Fails if a slot is ignored or called without what React's render prop receives.
  test('the slots: header, tab, item (with the built-in item’s props), empty', async ({
    assert,
  }) => {
    await boot()
    let row0: InboxHeaderRenderProps | undefined
    const run = mountVue(() =>
      h(NotificationList, null, {
        header: (props: InboxHeaderRenderProps) => {
          row0 = props
          return [h('p', { 'data-custom-header': '' }, String(props.unread))]
        },
        tab: (tab: { key: string; label: string }) => [h('b', `${tab.label}*`)],
        item: ({ item: it, props }: { item: InboxItem; props: NotificationItemProps }) =>
          it.id === ID1
            ? [h('p', { 'data-custom': it.id }, it.title)]
            : [h(NotificationItem, props)],
      })
    )
    await flush()
    assert.isNotNull(page().querySelector('[data-custom-header]'))
    assert.isDefined(row0)
    assert.equal(page().querySelector('[data-inbox-tab="unread"]')!.textContent, 'Unread*')
    assert.isNotNull(page().querySelector(`[data-custom="${ID1}"]`))
    // The fallback is the built-in item, its selection kept.
    const built = itemEl(ID2).querySelector<HTMLInputElement>('[data-inbox-select]')!
    fireEvent.click(built)
    await flush()
    assert.isNotNull(page().querySelector('[data-inbox-selection]'))
    assert.deepEqual(run.warnings, [])
  })

  test('the slots: loading, then empty with its scope (the error slot: next test)', async ({
    assert,
  }) => {
    const { client } = await boot([{ items: [], nextCursor: null }])
    mountVue(() =>
      h(NotificationList, null, {
        loading: () => [h('p', { 'data-custom-loading': '' })],
        empty: (scope: { filter: string }) => [h('p', { 'data-custom-empty': scope.filter })],
      })
    )
    assert.isNotNull(page().querySelector('[data-custom-loading]'))
    await flush()
    assert.equal(
      page().querySelector('[data-custom-empty]')!.getAttribute('data-custom-empty'),
      'all'
    )
    client.inbox
      .view('page')
      .load({ filter: 'unread' })
      .catch(() => {})
    await flush()
    assert.equal(
      page().querySelector('[data-custom-empty]')!.getAttribute('data-custom-empty'),
      'unread'
    )
  })

  test('the error slot: a failed load, then retry loads it', async ({ assert }) => {
    const { gets } = await boot(['fail', { items: [row(ID1)], nextCursor: null }])
    const seen: boolean[] = []
    mountVue(() =>
      h(NotificationList, null, {
        error: (props: { more: boolean; retry(): void }) => {
          seen.push(props.more)
          return [h('button', { 'data-custom-retry': '', 'onClick': props.retry })]
        },
      })
    )
    await flush()
    assert.deepEqual(seen.slice(-1), [false])
    fireEvent.click(page().querySelector('[data-custom-retry]')!)
    await flush()
    assert.deepEqual(gets(), ['', ''])
    assert.isNotNull(itemEl(ID1))
  })

  // Fails if the events do not let `.prevent` (the click first) keep the item from opening
  // and the action from running.
  test('@item-click.prevent and @action.prevent keep the item closed and the action unrun', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    const heard: string[] = []
    mountVue(() =>
      h(NotificationList, {
        onItemClick: withModifiers(
          (_: Event, ...args: unknown[]) => void heard.push(`item ${(args[0] as InboxItem).id}`),
          ['prevent']
        ),
        onAction: withModifiers(
          (_: Event, ...args: unknown[]) =>
            void heard.push(`action ${(args[0] as InboxItem).id} ${String(args[1])}`),
          ['prevent']
        ),
      })
    )
    await flush()
    fireEvent.click(itemEl(ID1).querySelector('[data-inbox-title]')!)
    fireEvent.click(itemEl(ID1).querySelector('[data-inbox-action="1"]')!)
    await flush()
    assert.deepEqual(heard, [`item ${ID1}`, `action ${ID1} 1`])
    assert.lengthOf(bindings.visits, 0)
  })

  test('an app’s class and attributes go on the page’s root, without a warning', async ({
    assert,
  }) => {
    await boot()
    const run = mountVue(() => h(NotificationList, { 'class': 'mx-auto', 'data-testid': 'list' }))
    await flush()
    assert.isTrue(page().classList.contains('mx-auto'))
    assert.isTrue(page().classList.contains('flex'))
    assert.equal(page().dataset.testid, 'list')
    assert.deepEqual(run.warnings, [])
  })

  // Review list of Task 4 (4): fails if a deactivated page keeps listening to the
  // window (back and forward, the scroll's hold) or keeps its claim on failed actions.
  test('under KeepAlive: deactivated, the page hears nothing; activated, it follows the url again', async ({
    assert,
  }) => {
    const { gets, client } = await boot()
    const shown = ref(true)
    const Other = defineComponent({ setup: () => () => h('p', 'other') })
    mountVue(() =>
      h(KeepAlive, null, [shown.value ? h(NotificationList, { key: 'l' }) : h(Other, { key: 'o' })])
    )
    await flush()
    assert.deepEqual(gets(), [''])
    const root = page()
    shown.value = false
    await flush()
    // Back and forward, a scroll and a failure while away: none of them is the page's.
    window.history.replaceState({}, '', '/notifications?filter=unread')
    window.dispatchEvent(new PopStateEvent('popstate'))
    root.getBoundingClientRect = () => ({ top: -300 }) as DOMRect
    fireEvent.scroll(window)
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    await flush()
    assert.deepEqual(gets(), [''])
    assert.isFalse(client.inbox.view('page').store.getSnapshot().holding)
    window.history.replaceState({}, '', '/notifications')

    // Back: the store let the view go while away (its rows with it), so the
    // page loads its scope once, then follows back and forward again.
    shown.value = true
    await flush()
    assert.deepEqual(gets(), ['', ''])
    root.getBoundingClientRect = () => ({ top: 0 }) as DOMRect
    window.history.replaceState({}, '', '/notifications?filter=archived')
    window.dispatchEvent(new PopStateEvent('popstate'))
    await flush()
    assert.deepEqual(gets(), ['', '', '?filter=archived'])
    assert.equal(
      page().querySelector('[aria-current="page"]')!.getAttribute('data-inbox-tab'),
      'archived'
    )
  })

  // Review I1 of Task 4, for the list page: fails if a page brought back by KeepAlive
  // keeps the view the store released while another page's list took the name.
  test('under KeepAlive: two pages’ lists on one view; back on the first, it loads and follows', async ({
    assert,
  }) => {
    const { gets } = await boot()
    const PageA = defineComponent({
      name: 'PageA',
      setup: () => () => h('section', { id: 'a' }, [h(NotificationList)]),
    })
    const PageB = defineComponent({
      name: 'PageB',
      setup: () => () => h('section', { id: 'b' }, [h(NotificationList)]),
    })
    const Blank = defineComponent({ name: 'Blank', setup: () => () => h('p') })
    const at = ref<'a' | 'blank' | 'b'>('a')
    const pages = { a: PageA, blank: Blank, b: PageB }
    mountVue(() => h(KeepAlive, { include: ['PageA'] }, [h(pages[at.value])]))
    await flush()
    at.value = 'blank'
    await flush()
    at.value = 'b'
    await flush()
    at.value = 'a'
    await flush()
    await flush()
    const before = gets().length
    fireEvent.click(page().querySelector('[data-inbox-tab="unread"]')!)
    await flush()
    assert.isAbove(gets().length, before)
    assert.equal(gets().at(-1), '?filter=unread')
    assert.isNotNull(itemEl(ID1))
    assert.isNull(page().querySelector('[role="status"]'))
    // Task 5 review m4: back and forward reach the list's own controller,
    // which holds the view resolved again (not only the header's).
    window.history.replaceState({}, '', '/notifications?filter=archived')
    window.dispatchEvent(new PopStateEvent('popstate'))
    await flush()
    assert.equal(gets().at(-1), '?filter=archived')
    assert.equal(
      page().querySelector('[aria-current="page"]')!.getAttribute('data-inbox-tab'),
      'archived'
    )
  })

  // Task 5 review m2: fails if the list sees its own write only through an
  // incidental render: Inertia writes the history entry a moment after the
  // list's `setUrl` (history encryption). Once it is written, a visit back
  // to the address the list wrote from is the page's, not the stale write.
  test('a write Inertia puts in the history a task later is read then: a visit back is the page’s', async ({
    assert,
  }) => {
    const { gets, bindings, inboxProp } = await boot()
    bindings.setUrl = (url, opts = {}) => {
      setTimeout(() => {
        if (opts.replace) window.history.replaceState({ page: 'inertia' }, '', url)
        else window.history.pushState({ page: 'inertia' }, '', url)
      })
    }
    mountVue(() => h(NotificationList))
    await flush()
    fireEvent.click(page().querySelector('[data-inbox-tab="unread"]')!)
    // The answer and its render, then the history write, then nothing renders.
    await flush()
    await new Promise((resolve) => setTimeout(resolve, 5))
    await flush()
    assert.equal(window.location.search, '?filter=unread')
    assert.deepEqual(gets(), ['', '?filter=unread'])
    // Inertia's preserveState visit back to /notifications: its event (no new props).
    window.history.replaceState({ page: 'inertia' }, '', '/notifications')
    bindings.emitPage({ inbox: { ...inboxProp } }, 'server')
    await flush()
    assert.deepEqual(gets(), ['', '?filter=unread', ''])
    assert.equal(
      page().querySelector('[aria-current="page"]')!.getAttribute('data-inbox-tab'),
      'all'
    )
  })

  // Task 5 review m9: fails if the page keeps listening to the page events
  // of the client a hot reload replaced.
  test('after a hot reload (a new client), the page hears the new bindings’ page events', async ({
    assert,
  }) => {
    const { client } = await boot()
    mountVue(() => h(NotificationList))
    await flush()
    client.destroy()
    const next = await boot()
    await flush()
    window.history.replaceState({ page: 'inertia' }, '', '/notifications?filter=archived')
    next.bindings.emitPage({ inbox: { ...next.inboxProp } }, 'server')
    await flush()
    assert.include(next.gets(), '?filter=archived')
    assert.equal(
      page().querySelector('[aria-current="page"]')!.getAttribute('data-inbox-tab'),
      'archived'
    )
  })

  // The page's `initial` as an Inertia page component hands it down from its props: the
  // server's rows show without a request. A visit to this page again with other query
  // params and `preserveState` (the same component, new props) follows the url's scope:
  // the view is on screen, so it loads that scope once rather than take the new rows.
  test('an Inertia page component: initial from its props; a preserveState visit follows the url', async ({
    assert,
  }) => {
    const { gets, bindings, inboxProp } = await boot(
      [{ items: [row(ID2, { title: 'Two' })], nextCursor: null }],
      { revision: 'r1' }
    )
    const Page = defineComponent({
      props: {
        notifications: { type: Object as PropType<NotificationListInitial>, required: true },
      },
      setup: (props) => () => h(NotificationList, { initial: props.notifications }),
    })
    const notifications = shallowRef<NotificationListInitial>({
      filter: 'all',
      tab: null,
      category: null,
      notifications: { data: [row(ID1, { title: 'One' })] },
      nextCursor: null,
      revision: 'r1',
    })
    mountVue(() => h(Page, { notifications: notifications.value }))
    // The server's answer to this visit: its page event, a new prop object.
    bindings.emitPage({ inbox: { ...inboxProp } }, 'server')
    await flush()
    assert.deepEqual(titles(), ['One'])
    assert.deepEqual(gets(), [])

    // Inertia's visit to ?filter=unread: the address, the page's new props, then its event.
    window.history.pushState({ page: 'inertia' }, '', '/notifications?filter=unread')
    notifications.value = {
      filter: 'unread',
      tab: null,
      category: null,
      notifications: { data: [row(ID0, { title: 'Unread one' })] },
      nextCursor: null,
      revision: 'r1',
    }
    await nextTick()
    // Task 5 review m3: the render of the new props reads the moved
    // address (`onBeforeUpdate`) before Inertia's page event comes.
    await flush()
    assert.deepEqual(gets(), ['?filter=unread'])
    assert.equal(
      page().querySelector('[aria-current="page"]')!.getAttribute('data-inbox-tab'),
      'unread'
    )
    bindings.emitPage({ inbox: { ...inboxProp } }, 'server')
    await flush()
    assert.deepEqual(gets(), ['?filter=unread'])
    assert.deepEqual(titles(), ['Two'])
    assert.equal(
      page().querySelector('[aria-current="page"]')!.getAttribute('data-inbox-tab'),
      'unread'
    )
  })
})
