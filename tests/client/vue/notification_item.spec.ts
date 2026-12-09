// Adapted from inertiaui/notifications (vue/src/NotificationItem.vue, vue/src/ItemGroup.vue behaviour), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'
import { KeepAlive, defineComponent, h, ref, withModifiers } from 'vue'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import {
  ItemGroup,
  NotificationItem,
  NotificationsProvider,
  groupItems,
  type NotificationItemProps,
} from '../../../src/client/vue/index.ts'
import type { ActionData, InboxItem } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, initAll } from '../helpers.ts'
import { BASE, ID1, ID2, counts, item, ok, prop, tick } from '../inbox_setup.ts'
import { cleanupVue, flush, hydrateVue, mountVue, renderVueToString } from './harness.ts'

/**
 * What only Vue has: the `item` slot of `ItemGroup` in place of React's
 * `renderItem`, the `select`, `item-click` and `action` events, Vue
 * components as icons, and the hydration of the hours. Everything else is in
 * `tests/client/parity/notification_item.spec.ts`.
 */

const NOW = Date.parse('2026-12-01T10:05:00.000Z')

const postAction = (label: string): ActionData => ({
  label,
  url: '/approve',
  method: 'post',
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

async function boot() {
  const bindings = fakeBindings()
  bindings.respond((req) =>
    req.method === 'post'
      ? ok({ change: { action: req.url.split('/').pop(), ids: [ID1] }, counts: counts(0, 0, 9) })
      : { status: 404, headers: {}, data: {} }
  )
  const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
  bindings.emitPage({ inbox: prop() })
  await flush()
  const posts = () => bindings.requests.filter((r) => r.method === 'post').map((r) => r.url)
  return { bindings, client, posts }
}

const thread = [
  item(ID1, { group: 'invoice-42', title: 'First' }),
  item(ID2, { group: 'invoice-42', title: 'Second' }),
]

test.group('Vue NotificationItem and ItemGroup', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
  })

  // Fails if the slot does not get the item, the time and the built-in props, or a
  // fallback to the built-in item loses the group's selection.
  test('the item slot replaces each item and receives { item, now, props }', async ({ assert }) => {
    await boot()
    const selected: Array<[string, boolean]> = []
    const seen: Array<{ id: string; now: number; props: NotificationItemProps }> = []
    mountVue(() =>
      h(
        ItemGroup,
        {
          group: groupItems(thread)[0],
          now: NOW,
          selectable: true,
          selectedIds: new Set<string>(),
          onSelect: (id: string, value: boolean) => selected.push([id, value]),
        },
        {
          item: ({
            item: it,
            now,
            props,
          }: {
            item: InboxItem
            now: number
            props: NotificationItemProps
          }) => {
            seen.push({ id: it.id, now, props })
            return it.id === ID1
              ? h('p', { 'data-custom': String(now) }, it.title)
              : h(NotificationItem, props)
          },
        }
      )
    )
    assert.equal(document.querySelector('[data-custom]')?.textContent, 'First')
    assert.equal(document.querySelector('[data-custom]')?.getAttribute('data-custom'), String(NOW))
    assert.equal(seen[0].props.item.id, ID1)
    assert.equal(seen[0].props.now, NOW)
    assert.isTrue(seen[0].props.selectable)
    assert.isFalse(seen[0].props.selected)
    // Vue drops an event that already passed a listener of its own (the row's
    // capture) when the next one was attached in the same millisecond.
    await tick(2)
    fireEvent.click(document.querySelector('[data-inbox-group-toggle]')!)
    await flush()
    // The built-in item as the fallback, with the group's selection.
    const box = document.querySelector<HTMLInputElement>('[data-inbox-select]')!
    fireEvent.click(box)
    assert.deepEqual(selected, [[ID2, true]])
  })

  // Fails if an item kept by `<KeepAlive>` keeps its snooze times open
  // (the page's one open set) while deactivated, and comes back with them open.
  test('under KeepAlive, a deactivated item closes its snooze times', async ({ assert }) => {
    await boot()
    const shown = ref(true)
    const Other = defineComponent({ setup: () => () => h('p', 'other') })
    const { container } = mountVue(() =>
      h(KeepAlive, null, [
        shown.value
          ? h(NotificationItem, { key: 'item', item: item(ID1), now: NOW })
          : h(Other, { key: 'other' }),
      ])
    )
    await flush()
    fireEvent.click(container.querySelector('[data-inbox-snooze]')!)
    await flush()
    assert.isNotNull(container.querySelector('[data-inbox-snooze-options]'))
    shown.value = false
    await flush()
    shown.value = true
    await flush()
    assert.isNull(container.querySelector('[data-inbox-snooze-options]'))
    assert.equal(
      container.querySelector('[data-inbox-snooze]')!.getAttribute('aria-expanded'),
      'false'
    )
  })

  // Fails if `@select.once` (compiled to `onSelectOnce`)
  // falls through to the row as a native listener now that `select` is a prop.
  test('@select.once hears the first selection only, and nothing falls through', async ({
    assert,
  }) => {
    await boot()
    const heard: Array<[string, boolean]> = []
    const one = groupItems([item(ID1)])[0]
    const { container } = mountVue(() =>
      h(ItemGroup, {
        group: one,
        now: NOW,
        selectable: true,
        // What the template compiler makes of `@select.once="…"`.
        onSelectOnce: (id: string, value: boolean) => heard.push([id, value]),
      })
    )
    await flush()
    await tick(2)
    const box = () => container.querySelector<HTMLInputElement>('[data-inbox-select]')!
    fireEvent.click(box())
    await flush()
    fireEvent.click(box())
    await flush()
    assert.deepEqual(heard, [[ID1, true]])
  })

  // Fails if the first selection takes the select listener
  // off the items at whatever render of the group comes next (a flag Vue
  // does not track). As Vue's own `.once`, the listener stays; only its
  // call is once.
  test('@select.once: the items keep their select listener after the first selection', async ({
    assert,
  }) => {
    await boot()
    const heard: Array<[string, boolean]> = []
    const given: boolean[] = []
    const selectedIds = ref<ReadonlySet<string>>(new Set())
    const one = groupItems([item(ID1)])[0]
    mountVue(() =>
      h(
        ItemGroup,
        {
          group: one,
          now: NOW,
          selectable: true,
          selectedIds: selectedIds.value,
          onSelectOnce: (id: string, value: boolean) => heard.push([id, value]),
        },
        {
          item: ({ props }: { props: NotificationItemProps }) => {
            given.push(props.onSelect !== undefined)
            return h('button', {
              'data-pick': '',
              'onClick': () => props.onSelect?.(true, props.item),
            })
          },
        }
      )
    )
    await flush()
    fireEvent.click(document.querySelector('[data-pick]')!)
    await flush()
    // The group renders again for its own reasons (the selection shown).
    selectedIds.value = new Set([ID1])
    await flush()
    fireEvent.click(document.querySelector('[data-pick]')!)
    await flush()
    assert.deepEqual(heard, [[ID1, true]])
    assert.isAtLeast(given.length, 2)
    assert.isTrue(given.every(Boolean))
  })

  // Fails if the slot's `props.onSelect` does not say whether the app
  // listens to `select`, as React's `onSelect ? select : undefined` does.
  test('the item slot’s props.onSelect is set exactly when the group has a select listener', async ({
    assert,
  }) => {
    await boot()
    const given: boolean[] = []
    const slots = {
      item: ({ props }: { props: NotificationItemProps }) => {
        given.push(props.onSelect !== undefined)
        return h('p', 'custom')
      },
    }
    const one = groupItems([item(ID1)])[0]
    mountVue(() => [
      h(ItemGroup, { group: one, now: NOW, selectable: true }, slots),
      h(ItemGroup, { group: one, now: NOW, selectable: false, onSelect: () => {} }, slots),
    ])
    await flush()
    assert.deepEqual(given, [false, true])
  })

  // Fails if the group does not render again when only its select
  // listener comes or goes (`@select="editing ? onSelect : undefined"`).
  test('the item slot’s props.onSelect follows a listener that alone comes and goes', async ({
    assert,
  }) => {
    await boot()
    const given: boolean[] = []
    // Stable, as a template's compiled slots are: only a prop change renders the group.
    const slots = {
      $stable: true,
      item: ({ props }: { props: NotificationItemProps }) => {
        given.push(props.onSelect !== undefined)
        return h('p', 'custom')
      },
    }
    const one = groupItems([item(ID1)])[0]
    const listening = ref(true)
    const heard: string[] = []
    mountVue(() =>
      h(
        ItemGroup,
        {
          group: one,
          now: NOW,
          selectable: true,
          onSelect: listening.value ? (id: string) => heard.push(id) : undefined,
        },
        slots
      )
    )
    await flush()
    listening.value = false
    await flush()
    assert.deepEqual(given.slice(0, 1), [true])
    assert.isFalse(given.at(-1))
  })

  // Fails if a custom item's link and actions need handlers of their own, or the group's
  // events cannot prevent what they would do.
  test('a custom item: its link opens, its action runs; item-click and action may prevent', async ({
    assert,
  }) => {
    const { bindings, posts } = await boot()
    const it = item(ID1, { group: null, actions: [postAction('Approve')] })
    const prevent = ref(false)
    const heard: string[] = []
    mountVue(() =>
      h(
        ItemGroup,
        {
          group: groupItems([it])[0],
          now: NOW,
          onItemClick: (event: MouseEvent) => {
            heard.push('open')
            if (prevent.value) event.preventDefault()
          },
          onAction: (event: MouseEvent, _: InboxItem, index: number) => {
            heard.push(`action:${index}`)
            if (prevent.value) event.preventDefault()
          },
        },
        {
          item: ({ item: current }: { item: InboxItem }) =>
            h('div', [
              h('a', { 'href': '/invoices/42', 'data-inbox-link': '' }, current.title),
              h('button', { 'type': 'button', 'data-inbox-action': '0' }, 'Approve'),
            ]),
        }
      )
    )
    prevent.value = true
    fireEvent.click(document.querySelector('[data-inbox-link]')!)
    fireEvent.click(document.querySelector('[data-inbox-action]')!)
    await tick()
    assert.deepEqual(heard, ['open', 'action:0'])
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(posts(), [])

    prevent.value = false
    fireEvent.click(document.querySelector('[data-inbox-link]')!)
    await tick()
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/invoices/42']
    )
    assert.deepEqual(posts(), [`${BASE}/${ID1}/read`])
    fireEvent.click(document.querySelector('[data-inbox-action]')!)
    await flush()
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/invoices/42', '/approve']
    )
    // While it runs, a click is swallowed before the app hears of it.
    heard.length = 0
    const prevented = !fireEvent.click(document.querySelector('[data-inbox-action]')!)
    assert.isTrue(prevented)
    assert.deepEqual(heard, [])
  })

  // Fails if `item-click` and `action` are fired too late (after the item opened or ran)
  // to be prevented, as a listener in a template would write them.
  test('item-click and action with preventDefault() stop the built-in item', async ({ assert }) => {
    const { bindings, posts } = await boot()
    const heard: string[] = []
    mountVue(() =>
      h(NotificationItem, {
        item: item(ID1),
        now: NOW,
        onItemClick: (event: MouseEvent, it: InboxItem) => {
          heard.push(`open:${it.id}:${event instanceof MouseEvent}`)
          event.preventDefault()
        },
        onAction: (event: MouseEvent, _: InboxItem, index: number) => {
          heard.push(`action:${index}`)
          event.preventDefault()
        },
      })
    )
    fireEvent.click(document.querySelector('[data-inbox-title]')!)
    fireEvent.click(document.querySelector('[data-inbox-action="0"]')!)
    await tick()
    assert.deepEqual(heard, [`open:${ID1}:true`, 'action:0'])
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(posts(), [])
  })

  // Fails if `@item-click.prevent` / `@action.prevent` (Vue's modifier calls
  // preventDefault() on the first argument) throw, or do not stop the item.
  test('@item-click.prevent and @action.prevent stop the item, as a template writes them', async ({
    assert,
  }) => {
    const { bindings, posts } = await boot()
    const heard: string[] = []
    const run = mountVue(() =>
      h(NotificationItem, {
        item: item(ID1),
        now: NOW,
        // What the template compiler makes of `@item-click.prevent="..."`.
        onItemClick: withModifiers(
          (_: Event, ...args: unknown[]) => void heard.push((args[0] as InboxItem).id),
          ['prevent']
        ),
        onAction: withModifiers(() => void heard.push('action'), ['prevent']),
      })
    )
    fireEvent.click(document.querySelector('[data-inbox-title]')!)
    fireEvent.click(document.querySelector('[data-inbox-action="0"]')!)
    await tick()
    assert.deepEqual(heard, [ID1, 'action'])
    assert.lengthOf(bindings.visits, 0)
    assert.deepEqual(posts(), [])
    assert.deepEqual(run.warnings, [])
  })

  // Fails if the docs' warning does not hold: a listener that awaits before
  // preventDefault() is too late, as in React.
  test('an async listener that awaits before preventDefault() is too late', async ({ assert }) => {
    const { bindings } = await boot()
    mountVue(() =>
      h(NotificationItem, {
        item: item(ID1),
        now: NOW,
        onItemClick: async (event: MouseEvent) => {
          await Promise.resolve()
          event.preventDefault()
        },
      })
    )
    fireEvent.click(document.querySelector('[data-inbox-title]')!)
    await tick()
    assert.deepEqual(
      bindings.visits.map((v) => v.url),
      ['/invoices/42']
    )
  })

  // Fails if the checkbox listens to `click` only (Space on a focused checkbox, a label
  // click and assistive tech fire `change`), or keeps a state the parent did not take.
  test('the checkbox emits select on change; the selected prop stays the truth', async ({
    assert,
  }) => {
    await boot()
    const selected = ref(false)
    const heard: Array<[boolean, string]> = []
    mountVue(() =>
      h(NotificationItem, {
        item: item(ID1),
        now: NOW,
        selectable: true,
        selected: selected.value,
        onSelect: (value: boolean, it: InboxItem) => {
          heard.push([value, it.id])
          selected.value = value
        },
      })
    )
    const box = document.querySelector<HTMLInputElement>('[data-inbox-select]')!
    box.checked = true
    fireEvent.change(box)
    await flush()
    assert.deepEqual(heard, [[true, ID1]])
    assert.isTrue(box.checked)
    assert.equal(
      document.querySelector('[data-inbox-builtin]')!.getAttribute('data-selected'),
      'true'
    )
  })

  test('a Vue component as an icon receives the class of the built-in one', async ({ assert }) => {
    await boot()
    const Archive = defineComponent({
      setup:
        (_, { attrs }) =>
        () =>
          h('svg', { 'data-testid': 'archive', ...attrs }),
    })
    mountVue(() =>
      h(NotificationItem, {
        item: item(ID1, { icon: 'receipt', actor: null }),
        now: NOW,
        icons: { archive: Archive, receipt: h('i', { 'data-testid': 'receipt' }) },
      })
    )
    await flush()
    const icon = document.querySelector('[data-inbox-toggle-archive] [data-testid="archive"]')!
    assert.isNotNull(icon)
    assert.equal(icon.getAttribute('aria-hidden'), 'true')
    assert.include(icon.getAttribute('class'), 'size-')
    assert.isNotNull(document.querySelector('[data-inbox-media] [data-testid="receipt"]'))
  })

  // Fails if the server counts days in its own zone although the provider names the user's.
  test("the relative time counts days in the provider's timeZone", async ({ assert }) => {
    const zone = process.env.TZ
    process.env.TZ = 'UTC'
    try {
      // Tuesday 00:30 UTC is Monday 21:30 in São Paulo; Sunday 23:30 UTC is Sunday 20:30 there.
      const at = Date.parse('2026-12-01T00:30:00Z')
      const { bindings } = await boot()
      const page = { url: '/', props: { inbox: prop({ counts: counts(1, 1, at) }) } }
      bindings.emitPage(page.props)
      const html = await renderVueToString(() =>
        h(NotificationsProvider, { page, timeZone: 'America/Sao_Paulo' }, () =>
          h(NotificationItem, {
            item: item(ID1, { createdAt: '2026-11-29T23:30:00Z' }),
            now: at,
            locale: 'en',
          })
        )
      )
      assert.include(html, 'yesterday')
      assert.notInclude(html, '2 days ago')
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })

  // Fails if the hours of a server render (another zone, another clock) warn while
  // hydrating, or stay the server's once hydrated.
  test('a snoozed item hydrates under the provider without a warning, then shows the browser zone', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    const page = { url: '/', props: { inbox: prop({ counts: counts(1, 1, NOW) }) } }
    bindings.emitPage(page.props)
    const row = () =>
      h(NotificationsProvider, { page, timeZone: 'UTC' }, () =>
        h(NotificationItem, {
          item: item(ID1, { snoozedUntil: '2026-12-01T15:00:00.000Z' }),
          now: NOW,
          locale: 'en',
        })
      )
    const zone = process.env.TZ
    process.env.TZ = 'America/Sao_Paulo'
    try {
      const html = await renderVueToString(row)
      assert.include(html, 'Snoozed until 3:00')
      process.env.TZ = 'Asia/Tokyo'
      const hydrated = await hydrateVue(html, row)
      try {
        assert.deepEqual(hydrated.warnings, [])
        await flush()
        // 15:00 UTC is midnight in Tokyo.
        assert.include(
          hydrated.container.querySelector('[data-inbox-snoozed-until]')!.textContent,
          '12:00'
        )
      } finally {
        hydrated.unmount()
      }
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })
})
