// Adapted from inertiaui/notifications (vue/src/SelectionBar.vue behaviour), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'
import { KeepAlive, defineComponent, h, isRef, ref } from 'vue'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import {
  ItemGroup,
  SelectionBar,
  groupItems,
  useNotifications,
  useSelection,
} from '../../../src/client/vue/index.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { ID1, ID2, counts, item, ok, prop } from '../inbox_setup.ts'
import { cleanupVue, flush, mountVue } from './harness.ts'

/**
 * What only Vue has: `v-model:selected` (with a plain ref, and with
 * `useSelection`), the `done` event as a template writes it, and Vue
 * components as icons. Everything else is in
 * `tests/client/parity/selection_bar.spec.ts`.
 */

const ID3 = '0192f1c0-7a3b-7c1e-9d4f-000000000001'

async function boot() {
  const bindings = fakeBindings()
  bindings.respond((req) =>
    req.method === 'get'
      ? ok({ items: [item(ID1), item(ID2), item(ID3)], nextCursor: null, counts: counts(3, 3, 1) })
      : ok({ change: { action: 'read', ids: [] }, counts: counts(3, 3, 1) })
  )
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  bindings.emitPage({ inbox: prop() })
  await client.inbox.view('center').load()
  await flush()
  return { bindings, client }
}

test.group('Vue SelectionBar', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
  })

  // Final review B m2: fails if the bar's snooze times kept by `<KeepAlive>`
  // stay open while deactivated, or the return moves the focus.
  test('under KeepAlive, a deactivated bar closes its snooze times', async ({ assert }) => {
    await boot()
    const shown = ref(true)
    const Other = defineComponent({ setup: () => () => h('p', 'other') })
    // Holds the view while the bar is away, so it comes back with its items.
    const Holder = defineComponent({
      setup() {
        useNotifications({ view: 'center' })
        return () => null
      },
    })
    const { container } = mountVue(() => [
      h(Holder),
      h(KeepAlive, null, [
        shown.value
          ? h(SelectionBar, { key: 'bar', view: 'center', selected: [ID1] })
          : h(Other, { key: 'other' }),
      ]),
    ])
    await flush()
    fireEvent.click(container.querySelector('[data-inbox-batch="snooze"]')!)
    await flush()
    assert.isNotNull(container.querySelector('[data-inbox-batch-snooze-options]'))
    shown.value = false
    await flush()
    ;(document.activeElement as HTMLElement | null)?.blur()
    shown.value = true
    await flush()
    assert.isNull(container.querySelector('[data-inbox-batch-snooze-options]'))
    const button = container.querySelector('[data-inbox-batch="snooze"]')!
    assert.equal(button.getAttribute('aria-expanded'), 'false')
    assert.notStrictEqual(document.activeElement, button)
  })

  // Fails if `v-model:selected` does not round-trip: the bar must read the parent's ref
  // and write it back through `update:selected`.
  test('v-model:selected over a plain ref: select all, then clear', async ({ assert }) => {
    await boot()
    const selected = ref<string[]>([ID1])
    const done: string[] = []
    const { container } = mountVue(() =>
      h(SelectionBar, {
        'view': 'center',
        'selected': selected.value,
        'onUpdate:selected': (next: string[]) => (selected.value = next),
        'onDone': (reason: 'batch' | 'clear') => done.push(reason),
      })
    )
    await flush()
    const all = () => container.querySelector<HTMLInputElement>('[data-inbox-select-all]')!
    assert.isTrue(all().indeterminate)
    fireEvent.click(all())
    await flush()
    assert.deepEqual(selected.value, [ID1, ID2, ID3])
    assert.isTrue(all().checked)
    assert.isFalse(all().indeterminate)
    fireEvent.click(all())
    await flush()
    assert.deepEqual(selected.value, [])
    assert.deepEqual(done, ['clear'])
    assert.isNull(container.querySelector('[data-inbox-selection]'))
  })

  // Fails if the bar and `useSelection` do not fit together as the docs show: the items'
  // checkboxes feed the selection, the bar reads it and empties it after a batch.
  test('with useSelection and ItemGroup: check items, then a batch empties the selection', async ({
    assert,
  }) => {
    await boot()
    const List = defineComponent({
      setup() {
        const selection = useSelection('center')
        const { items } = useNotifications({ view: 'center' })
        return () =>
          h('div', [
            h(
              'ul',
              groupItems(items.value, false).map((g) =>
                h(ItemGroup, {
                  key: g.key,
                  group: g,
                  now: Date.now(),
                  selectable: true,
                  selectedIds: selection.selectedIds.value,
                  onSelect: selection.toggle,
                })
              )
            ),
            h(SelectionBar, {
              'view': 'center',
              'selected': selection.selected.value,
              'onUpdate:selected': selection.onChange,
            }),
          ])
      },
    })
    const { container } = mountVue(() => h(List))
    await flush()
    const boxes = () => [...container.querySelectorAll<HTMLInputElement>('[data-inbox-select]')]
    fireEvent.click(boxes()[0])
    await flush()
    fireEvent.click(boxes()[2])
    await flush()
    assert.equal(
      container.querySelector('[data-inbox-selection] [aria-live]')!.textContent,
      '2 selected'
    )
    assert.deepEqual(
      boxes().map((b) => b.checked),
      [true, false, true]
    )
    fireEvent.click(container.querySelector('[data-inbox-batch="read"]')!)
    await flush()
    assert.isNull(container.querySelector('[data-inbox-selection]'))
    assert.deepEqual(
      boxes().map((b) => b.checked),
      [false, false, false]
    )
  })

  // Review I1 of Task 3: fails if `v-model:selected="selected"` over `useSelection().selected`
  // does nothing. The listener is written exactly as the SFC compiler emits it for a
  // destructured ref in `<script setup>`: select all, the clear button and the clear after a
  // batch must reach the selection.
  test('v-model:selected over useSelection().selected, as the SFC compiler writes it', async ({
    assert,
  }) => {
    await boot()
    const List = defineComponent({
      setup() {
        const { selected, toggle } = useSelection('center')
        return () =>
          h('div', [
            h('button', { 'type': 'button', 'data-pick': '', 'onClick': () => toggle(ID1, true) }),
            h(SelectionBar, {
              'view': 'center',
              'selected': selected.value,
              'onUpdate:selected': ($event: string[]) =>
                isRef(selected) ? (selected.value = $event) : null,
            }),
          ])
      },
    })
    const run = mountVue(() => h(List))
    const { container } = run
    await flush()
    fireEvent.click(container.querySelector('[data-pick]')!)
    await flush()
    const all = () => container.querySelector<HTMLInputElement>('[data-inbox-select-all]')!
    fireEvent.click(all())
    await flush()
    assert.isTrue(all().checked)
    assert.equal(
      container.querySelector('[data-inbox-selection] [aria-live]')!.textContent,
      '3 selected'
    )
    // Unchecking "select all" clears.
    fireEvent.click(all())
    await flush()
    assert.isNull(container.querySelector('[data-inbox-selection]'))
    // A batch clears too.
    fireEvent.click(container.querySelector('[data-pick]')!)
    await flush()
    fireEvent.click(container.querySelector('[data-inbox-batch="read"]')!)
    await flush()
    assert.isNull(container.querySelector('[data-inbox-selection]'))
    assert.deepEqual(run.warnings, [])
  })

  // Review m1 of Task 3: fails if an app's attributes on the bar warn (a fragment root) or
  // are dropped: they go on the bar's element, which React's `className`-less twin has
  // as its root too.
  test('an app’s class and attributes go on the bar, without a warning', async ({ assert }) => {
    await boot()
    const run = mountVue(() =>
      h(SelectionBar, {
        'view': 'center',
        'selected': [ID1],
        'class': 'mt-2',
        'data-testid': 'bar',
      })
    )
    await flush()
    fireEvent.click(run.container.querySelector('[data-inbox-batch="snooze"]')!)
    await flush()
    const bar = run.container.querySelector<HTMLElement>('[data-inbox-selection]')!
    assert.isTrue(bar.classList.contains('mt-2'))
    assert.equal(bar.dataset.testid, 'bar')
    assert.lengthOf(run.container.querySelectorAll('[data-testid="bar"]'), 1)
    assert.deepEqual(run.warnings, [])
  })

  test('a Vue component as an icon receives the class of the built-in one', async ({ assert }) => {
    await boot()
    const Bin = defineComponent({
      setup:
        (_, { attrs }) =>
        () =>
          h('svg', { 'data-testid': 'bin', ...attrs }),
    })
    const { container } = mountVue(() =>
      h(SelectionBar, { view: 'center', selected: [ID1], icons: { delete: Bin } })
    )
    await flush()
    const icon = container.querySelector('[data-inbox-batch="delete"] [data-testid="bin"]')!
    assert.isNotNull(icon)
    assert.equal(icon.getAttribute('aria-hidden'), 'true')
    assert.include(icon.getAttribute('class'), 'size-')
  })
})
