// Adapted from inertiaui/notifications (vue/src/NotificationCenter.vue behaviour, js/notificationCenterSlots.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'
import { KeepAlive, defineComponent, h, isRef, ref, withModifiers, type VNode } from 'vue'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import {
  NotificationCenter,
  NotificationItem,
  type NotificationCenterHeaderProps,
} from '../../../src/client/vue/index.ts'
import { forgetPanel, loadPanel } from '../../../src/client/vue/notification_center.ts'
import * as panelModule from '../../../src/client/vue/notification_center_panel.ts'
import type { InboxCounts, InboxItem } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, initAll } from '../helpers.ts'
import { BASE, ID1, ID2, item, ok, prop, tick } from '../inbox_setup.ts'
import { cleanupVue, flush, mountVue } from './harness.ts'

/**
 * What only Vue has: `v-model:open`, the slots in place of the render
 * props, the `item-click`/`action` events with `.prevent`, `<KeepAlive>`
 * and Vue components as icons. Everything else is in
 * `tests/client/parity/notification_center.spec.ts`.
 */

const CHANNEL = 'notifications/users/1'

const row = (id: string, over: Partial<InboxItem> = {}) =>
  item(id, { group: null, toast: null, ...over })
const countsOf = (unread: number, unseen = unread, at = 1): InboxCounts => ({ unread, unseen, at })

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
    if (!this.hasAttribute('popover') || !this.isConnected) throw new DOMException('not a popover')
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

async function boot(pages: Array<{ items: InboxItem[]; nextCursor: string | null } | 'fail'> = []) {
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
  const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
  bindings.emitPage({ inbox: prop({ counts: c, channel: CHANNEL }) })
  await flush()
  return { bindings, client }
}

const panel = () => document.querySelector<HTMLElement>('[data-inbox-panel]')!
const bell = () => document.querySelector<HTMLElement>('[data-inbox-bell]')!
const itemEl = (id: string) =>
  panel().querySelector<HTMLElement>(`[data-inbox-item][data-inbox-id="${id}"]`)!

async function openPanel() {
  panel().showPopover()
  await flush()
  await flush()
}

test.group('Vue NotificationCenter', (group) => {
  // The bell fetches its panel on first use: these tests start with it there.
  group.setup(async () => {
    await loadPanel()
  })
  let restore: () => void = () => {}
  group.each.setup(() => {
    restore = emulatePopover()
  })
  group.each.teardown(() => {
    try {
      cleanupVue()
    } finally {
      getNotificationsClient()?.destroy()
      restore()
    }
  })

  // Fails if `v-model:open` does not round-trip: the panel must tell the parent's ref when
  // it opens or closes, and open or close when the parent changes it.
  test('v-model:open: the panel tells the ref, and the ref opens and closes it', async ({
    assert,
  }) => {
    const { client } = await boot()
    const isOpen = ref(false)
    mountVue(() =>
      h(NotificationCenter, {
        'open': isOpen.value,
        // As the SFC compiler writes `v-model:open="isOpen"` for a ref of `<script setup>`.
        'onUpdate:open': ($event: boolean) => (isRef(isOpen) ? (isOpen.value = $event) : null),
      })
    )
    await flush()
    await openPanel()
    assert.isTrue(isOpen.value)
    assert.isTrue(client.inbox.view('center').store.getSnapshot().loaded)
    isOpen.value = false
    await flush()
    assert.isFalse(panel().matches(':popover-open'))
    isOpen.value = true
    await flush()
    assert.isTrue(panel().matches(':popover-open'))
    panel().hidePopover()
    await flush()
    assert.isFalse(isOpen.value)
  })

  // Fails if a slot does not replace its part, receives other props than the render prop
  // of the same name in React, or the parts around it are lost (the bell's name, the tabs).
  test('the slots replace each part', async ({ assert }) => {
    await boot(['fail', { items: [row(ID1)], nextCursor: null }])
    const seen: Record<string, unknown> = {}
    mountVue(() =>
      h(
        NotificationCenter,
        { href: '/all' },
        {
          trigger: ({
            open: isOpen,
            count,
            counts,
          }: {
            open: boolean
            count: number
            counts: InboxCounts
          }) => {
            seen.trigger = { open: isOpen, count, unread: counts.unread }
            return [
              h(
                'span',
                { 'data-custom-trigger': '' },
                `bell ${isOpen ? 'open' : 'closed'}, ${count} new`
              ),
            ]
          },
          header: (props: NotificationCenterHeaderProps) => {
            seen.header = props
            return [
              h('h2', { id: props.titleId }, `${props.title} (${props.filter}, ${props.unread})`),
            ]
          },
          loading: () => ['custom loading'],
          error: ({ more, retry }: { more: boolean; retry: () => void }) => [
            h(
              'button',
              { 'type': 'button', 'data-custom-error': '', 'onClick': retry },
              `failed ${more ? 'more' : 'first'}`
            ),
          ],
          item: ({ item: it }: { item: InboxItem }) => [
            h('p', { 'data-custom-item': '' }, it.title),
          ],
          footer: ({ href, close }: { href: string | undefined; close: () => void }) => [
            h(
              'button',
              { 'type': 'button', 'data-custom-footer': '', 'onClick': close },
              `footer ${href ?? 'none'}`
            ),
          ],
        }
      )
    )
    await flush()
    assert.equal(bell().textContent, 'bell closed, 5 new')
    assert.equal(bell().getAttribute('aria-label'), 'Notifications, 5 new')
    const title = document.getElementById(panel().getAttribute('aria-labelledby')!)!
    assert.equal(title.textContent, 'Notifications (all, 5)')
    assert.isNull(panel().querySelector('[data-inbox-read-all]'))
    assert.isNotNull(panel().querySelector('[data-inbox-tab="unread"]'))
    const scroller = panel().querySelector<HTMLElement>('[data-inbox-scroller]')!
    assert.equal(
      document.getElementById(scroller.getAttribute('aria-labelledby')!)!.dataset.inboxTab,
      'all'
    )
    assert.isFunction((seen.header as { close: unknown }).close)
    assert.equal(scroller.querySelector('[role="status"]')!.textContent, 'custom loading')

    await openPanel()
    assert.deepEqual(seen.trigger, { open: true, count: 5, unread: 5 })
    const error = panel().querySelector<HTMLElement>('[data-custom-error]')!
    assert.equal(error.textContent, 'failed first')
    fireEvent.click(error)
    await flush()
    await flush()
    assert.deepEqual(
      [...panel().querySelectorAll('[data-custom-item]')].map((el) => el.textContent),
      ['Invoice 42 paid']
    )
    const footer = panel().querySelector<HTMLElement>('[data-custom-footer]')!
    assert.equal(footer.textContent, 'footer /all')
    fireEvent.click(footer)
    await flush()
    assert.isFalse(panel().matches(':popover-open'))
  })

  test('the badge, tab and empty slots', async ({ assert }) => {
    await boot([{ items: [], nextCursor: null }])
    mountVue(() =>
      h(NotificationCenter, null, {
        badge: ({ count, text }: { count: number; text: string }) => [
          h('b', { 'data-custom-badge': '' }, `${count}/${text}`),
        ],
        tab: (tab: { label: string; selected: boolean }) => [
          `[${tab.label}${tab.selected ? '*' : ''}]`,
        ],
        empty: ({ filter }: { filter: string }) => [`nothing in ${filter}`],
      })
    )
    await flush()
    assert.equal(bell().querySelector('[data-custom-badge]')!.textContent, '5/5')
    assert.isNull(bell().querySelector('[data-inbox-badge]'))
    assert.equal(panel().querySelector('[data-inbox-tab="all"]')!.textContent, '[All*]')
    await openPanel()
    assert.equal(panel().querySelector('[data-inbox-empty]')!.textContent, 'nothing in all')
  })

  // Fails if the item slot's `props` lose the selection or the events when an app falls
  // back to the built-in item, or a click is handled twice.
  test('the item slot falling back to the built-in item keeps the selection and is handled once', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    const heard: string[] = []
    mountVue(() =>
      h(
        NotificationCenter,
        { onItemClick: (_event: MouseEvent, it: InboxItem) => heard.push(it.id) },
        {
          item: ({ props }: { props: Record<string, unknown> }) => [
            h(NotificationItem, props as never),
          ],
        }
      )
    )
    await flush()
    await openPanel()
    fireEvent.click(itemEl(ID1).querySelector('[data-inbox-select]')!)
    await flush()
    assert.isNotNull(panel().querySelector('[data-inbox-selection]'))
    fireEvent.click(itemEl(ID1).querySelector('[data-inbox-link]')!)
    await flush()
    assert.deepEqual(heard, [ID1])
    assert.lengthOf(bindings.visits, 1)
  })

  // Fails if `@item-click.prevent` / `@action.prevent` (what a template compiles to) throw
  // or do not keep the item from opening and the action from running.
  test('@item-click.prevent and @action.prevent keep the item and the action from running', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    const heard: string[] = []
    mountVue(() =>
      h(NotificationCenter, {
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
    await openPanel()
    fireEvent.click(itemEl(ID1).querySelector('[data-inbox-title]')!)
    fireEvent.click(itemEl(ID1).querySelector('[data-inbox-action="1"]')!)
    await flush()
    assert.deepEqual(heard, [`item ${ID1}`, `action ${ID1} 1`])
    assert.lengthOf(bindings.visits, 0)
  })

  // An app's attributes on the center go on its root, around
  // the bell (the panel is teleported elsewhere), without a warning.
  test('an app’s class and attributes go on the root around the bell', async ({ assert }) => {
    await boot()
    const run = mountVue(() =>
      h(NotificationCenter, { 'class': 'ms-auto', 'data-testid': 'center' })
    )
    await flush()
    const root = run.container.firstElementChild as HTMLElement
    assert.isTrue(root.hasAttribute('data-inbox'))
    assert.isTrue(root.classList.contains('ms-auto'))
    assert.isTrue(root.classList.contains('inline-flex'))
    assert.equal(root.dataset.testid, 'center')
    assert.deepEqual(run.warnings, [])
  })

  test('Vue components as icons: the bell, with the built-in class; the resolver for the rest', async ({
    assert,
  }) => {
    await boot([{ items: [], nextCursor: null }])
    const Bell = defineComponent({
      setup:
        (_props, { attrs }) =>
        () =>
          h('i', { 'data-vue-bell': '', 'class': attrs.class }),
    })
    const resolved = (name: string): VNode | null =>
      name === 'empty' ? h('i', { 'data-resolved-empty': '' }) : null
    mountVue(() => h(NotificationCenter, { icons: { bell: Bell }, iconResolver: resolved }))
    await flush()
    const icon = bell().querySelector<HTMLElement>('[data-vue-bell]')!
    assert.isNotNull(icon)
    assert.isTrue(icon.classList.contains('size-5'))
    // The resolver draws what `icons` lacks (the empty list's).
    await openPanel()
    assert.isNotNull(panel().querySelector('[data-inbox-empty] [data-resolved-empty]'))
  })

  // Fails if a render of the center (a prop of its own changed)
  // renders the header, the list and its rows again though nothing of theirs changed:
  // empty or fresh slots objects make Vue render a child each time.
  test('a center render leaves the header, the list and the rows alone when theirs did not change', async ({
    assert,
  }) => {
    await boot()
    const updated: Record<string, number> = {}
    const placement = ref<'bottom-end' | 'bottom-start'>('bottom-end')
    // As a template compiles slots that read nothing of the loop: flagged stable (`_: 1`).
    const slots = {
      _: 1,
      item: ({ item: it }: { item: InboxItem }) => h('p', { 'data-custom': it.id }, it.title),
    }
    const count = () => ({
      header: updated.InboxHeader ?? 0,
      body: updated.InboxListBody ?? 0,
      group: updated.ItemGroup ?? 0,
    })
    for (const given of [undefined, slots]) {
      const run = mountVue(
        () => h(NotificationCenter, { placement: placement.value }, given),
        (app) =>
          app.mixin({
            updated(this: { $options: { name?: string } }) {
              const name = this.$options.name ?? '?'
              updated[name] = (updated[name] ?? 0) + 1
            },
          })
      )
      await flush()
      await openPanel()
      assert.equal(panel().querySelector('[data-custom]') !== null, given !== undefined)
      const before = count()
      placement.value = placement.value === 'bottom-end' ? 'bottom-start' : 'bottom-end'
      await flush()
      assert.deepEqual(count(), before)
      run.unmount()
    }
  })

  // A slot the app hands anew (a template's dynamic slot) still
  // reaches the rows.
  test('a new item slot from the app renders the rows again', async ({ assert }) => {
    await boot()
    const word = ref('first')
    mountVue(() => {
      const current = word.value
      return h(NotificationCenter, null, {
        item: ({ item: it }: { item: InboxItem }) => h('p', { 'data-custom': it.id }, current),
      })
    })
    await flush()
    await openPanel()
    assert.equal(panel().querySelector('[data-custom]')!.textContent, 'first')
    word.value = 'second'
    await flush()
    assert.equal(panel().querySelector('[data-custom]')!.textContent, 'second')
  })

  // Fails if a center brought back by KeepAlive keeps reading the
  // view it held before, which the store released while another page's center took the
  // name: the panel would spin forever.
  test('under KeepAlive: two pages’ centers on one view; back on the first, its panel loads', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    const PageA = defineComponent({
      name: 'PageA',
      setup: () => () => h('div', { id: 'a' }, [h(NotificationCenter)]),
    })
    const PageB = defineComponent({
      name: 'PageB',
      setup: () => () => h('div', { id: 'b' }, [h(NotificationCenter)]),
    })
    const Blank = defineComponent({ name: 'Blank', setup: () => () => h('p') })
    const page = ref<'a' | 'blank' | 'b'>('a')
    const pages = { a: PageA, blank: Blank, b: PageB }
    mountVue(() => h(KeepAlive, { include: ['PageA'] }, [h(pages[page.value])]))
    await flush()
    // A page without a center between: the store releases A's view.
    page.value = 'blank'
    await flush()
    page.value = 'b'
    await flush()
    page.value = 'a'
    await flush()
    await flush()
    const gets = () => bindings.requests.filter((r) => r.method === 'get').length
    const before = gets()
    await openPanel()
    await flush()
    assert.isAbove(gets(), before)
    assert.isNotNull(itemEl(ID1))
    assert.isNull(panel().querySelector('[role="status"]'))
  })

  // Fails if a deactivated center leaves its panel's host in the
  // page, or an activated one does not bring it back working.
  test('under KeepAlive: deactivated, the host leaves; activated, the panel works again', async ({
    assert,
  }) => {
    const { client } = await boot()
    const shown = ref(true)
    const isOpen = ref(false)
    const Other = defineComponent({ setup: () => () => h('p', 'other') })
    mountVue(() =>
      h(KeepAlive, null, [
        shown.value
          ? h(NotificationCenter, {
              'key': 'c',
              'open': isOpen.value,
              'onUpdate:open': ($event: boolean) =>
                isRef(isOpen) ? (isOpen.value = $event) : null,
            })
          : h(Other, { key: 'o' }),
      ])
    )
    await flush()
    await openPanel()
    assert.isTrue(panel().matches(':popover-open'))
    assert.isTrue(isOpen.value)
    // Scrolled while open: arrivals wait.
    client.inbox.view('center').holdArrivals(true)
    const trigger = bell()
    shown.value = false
    await flush()
    // Deactivating an open panel reports the close, as unmounting does.
    assert.isNull(document.querySelector('[data-inbox-panel]'))
    assert.isFalse(isOpen.value)
    assert.equal(trigger.getAttribute('aria-expanded'), 'false')
    assert.isFalse(client.inbox.view('center').store.getSnapshot().holding)
    shown.value = true
    await flush()
    await flush()
    assert.isNotNull(document.querySelector('[data-inbox-panel]'))
    await openPanel()
    assert.isTrue(panel().matches(':popover-open'))
    assert.equal(bell().getAttribute('aria-expanded'), 'true')
    assert.isTrue(isOpen.value)
    assert.isNotNull(itemEl(ID1))
    await tick()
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
  const settleFetch = async (index: number, how: 'resolve' | 'reject') => {
    fetches[index][how]()
    await flush()
    await flush()
  }
  return { fetches, settleFetch }
}

test.group('Vue NotificationCenter | the panel loads on first use', (group) => {
  let restore: () => void = () => {}
  group.each.setup(() => {
    restore = emulatePopover()
  })
  group.each.teardown(async () => {
    try {
      cleanupVue()
    } finally {
      getNotificationsClient()?.destroy()
      restore()
      forgetPanel()
      await loadPanel()
    }
  })

  test('no panel and no list until the bell is reached; pointing at it fetches the panel once', async ({
    assert,
  }) => {
    const { bindings } = await boot()
    const held = heldPanel()
    mountVue(() => h(NotificationCenter))
    await flush()
    assert.isNull(document.querySelector('[data-inbox-panel]'))
    assert.lengthOf(held.fetches, 0)
    assert.isFalse(
      bindings.requests.some((r) => r.method === 'get' && r.url.split('?')[0] === BASE)
    )
    fireEvent.pointerEnter(bell())
    fireEvent.focus(bell())
    assert.lengthOf(held.fetches, 1)
    await held.settleFetch(0, 'resolve')
    assert.isNotNull(document.querySelector('[data-inbox-panel]'))
    assert.isFalse(panel().matches(':popover-open'))
  })

  test('a click before the panel is there opens it once it is, on the same bell', async ({
    assert,
  }) => {
    await boot()
    const held = heldPanel()
    mountVue(() => h(NotificationCenter))
    await flush()
    const pressed = bell()
    const label = pressed.getAttribute('aria-label')
    fireEvent.click(pressed)
    assert.isNull(document.querySelector('[data-inbox-panel]'))
    await held.settleFetch(0, 'resolve')
    assert.isTrue(panel().matches(':popover-open'))
    // The bell the user pressed stays, so the focus does too, and it counts the same.
    assert.strictEqual(bell(), pressed)
    assert.equal(pressed.getAttribute('aria-expanded'), 'true')
    assert.equal(pressed.getAttribute('aria-label'), label)
    assert.lengthOf(held.fetches, 1)
  })

  test('a failed fetch leaves the bell; the next click fetches again and opens', async ({
    assert,
  }) => {
    await boot()
    const held = heldPanel()
    mountVue(() => h(NotificationCenter))
    await flush()
    fireEvent.click(bell())
    await held.settleFetch(0, 'reject')
    assert.isNull(document.querySelector('[data-inbox-panel]'))
    fireEvent.click(bell())
    assert.lengthOf(held.fetches, 2)
    await held.settleFetch(1, 'resolve')
    assert.isTrue(panel().matches(':popover-open'))
  })

  test('v-model:open fetches the panel and opens it', async ({ assert }) => {
    await boot()
    const held = heldPanel()
    mountVue(() => h(NotificationCenter, { open: true }))
    await flush()
    assert.lengthOf(held.fetches, 1)
    await held.settleFetch(0, 'resolve')
    assert.isTrue(panel().matches(':popover-open'))
  })
})
