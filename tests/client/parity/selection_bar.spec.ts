// Adapted from inertiaui/notifications (react/src/SelectionBar.tsx behaviour, js/notificationCenter.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import type { SnoozeOption } from '../../../src/client/ui/inbox_item.ts'
import type { InboxItem, InboxSharedProp } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, initAll } from '../helpers.ts'
import { BASE, ID1, ID2, counts, item, ok, prop, tick } from '../inbox_setup.ts'
import { cleanupFrameworks, frameworks, type Framework } from './driver.ts'
import { canonical, withZone } from './dom.ts'

/**
 * `SelectionBar`, run once per framework through the driver. The selection
 * is the parent's: React's `onChange` is Vue's `update:selected`
 * (`v-model:selected`); `onDone` is the `done` event in both.
 */

const ID3 = '0192f1c0-7a3b-7c1e-9d4f-000000000001'

async function boot(
  fw: Framework,
  over: Partial<InboxSharedProp> = {},
  items: InboxItem[] = [item(ID1), item(ID2), item(ID3)]
) {
  const bindings = fakeBindings()
  bindings.respond((req) =>
    req.method === 'get'
      ? ok({ items, nextCursor: null, counts: counts(3, 3, 1) })
      : ok({ change: { action: 'read', ids: [] }, counts: counts(3, 3, 1) })
  )
  const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
  await fw.act(() => {
    bindings.emitPage({ inbox: prop(over) })
  })
  await fw.act(() => client.inbox.view('center').load())
  const posts = () => bindings.requests.filter((r) => r.method === 'post')
  return { bindings, client, posts }
}

/** The bar's props: React's `onChange` is Vue's `onUpdate:selected`. */
function barProps(
  fw: Framework,
  selected: Iterable<string>,
  onChange: (next: string[]) => void,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  const change = fw.name === 'react' ? { onChange } : { 'onUpdate:selected': onChange }
  return { view: 'center', selected, ...change, ...extra }
}

async function mount(
  fw: Framework,
  selected: string[] | Set<string>,
  extra: Record<string, unknown> = {}
) {
  const changes: string[][] = []
  const view = await fw.mount(
    'SelectionBar',
    barProps(fw, selected, (next) => changes.push([...next]), extra)
  )
  const root = view.container
  const bar = () => root.querySelector<HTMLElement>('[data-inbox-selection]')
  const all = () => root.querySelector<HTMLInputElement>('[data-inbox-select-all]')!
  const batch = (action: string) =>
    root.querySelector<HTMLButtonElement>(`[data-inbox-batch="${action}"]`)
  const batches = () =>
    [...root.querySelectorAll<HTMLElement>('[data-inbox-batch]')].map((b) => b.dataset.inboxBatch)
  return { view, root, bar, all, batch, batches, changes }
}

function scenarios(fw: Framework) {
  const click = (element: Element) =>
    fw.act(async () => {
      fireEvent.click(element)
      await tick()
    })

  test(`${fw.name}: renders nothing without a selection, or when the app turned selection off`, async ({
    assert,
  }) => {
    await boot(fw)
    const none = await mount(fw, [])
    assert.isNull(none.bar())
    // Ids no longer in the view do not count.
    const gone = await mount(fw, ['gone'])
    assert.isNull(gone.bar())
    cleanupFrameworks()
    getNotificationsClient()?.destroy()
    await boot(fw, { selectable: false })
    const off = await mount(fw, [ID1])
    assert.isNull(off.bar())
  })

  test(`${fw.name}: select all is indeterminate on a partial selection and checks every loaded item`, async ({
    assert,
  }) => {
    await boot(fw)
    const { bar, all, changes } = await mount(fw, [ID1])
    assert.equal(bar()!.getAttribute('role'), 'group')
    assert.equal(bar()!.getAttribute('aria-label'), 'Selected notifications')
    assert.isTrue(all().indeterminate)
    assert.isFalse(all().checked)
    assert.equal(all().getAttribute('aria-label'), 'Select all')
    assert.equal(bar()!.querySelector('[aria-live="polite"]')!.textContent, '1 selected')
    await fw.act(() => fireEvent.click(all()))
    assert.deepEqual(changes, [[ID1, ID2, ID3]])
    // Controlled: unchanged by the parent, the box shows the selection.
    assert.isFalse(all().checked)
  })

  test(`${fw.name}: with everything selected, select all is checked and clears the selection`, async ({
    assert,
  }) => {
    await boot(fw)
    const { all, bar, changes } = await mount(fw, new Set([ID1, ID2, ID3]))
    assert.isFalse(all().indeterminate)
    assert.isTrue(all().checked)
    assert.equal(bar()!.querySelector('[aria-live="polite"]')!.textContent, '3 selected')
    await fw.act(() => fireEvent.click(all()))
    assert.deepEqual(changes, [[]])
  })

  test(`${fw.name}: a batch button runs inbox.batch with the selected ids and clears the selection`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw)
    const { batch, changes } = await mount(fw, [ID2, ID1, 'gone'])
    const archive = batch('archive')!
    assert.equal(archive.getAttribute('aria-label'), 'Archive selected')
    assert.equal(archive.getAttribute('title'), 'Archive selected')
    await click(archive)
    assert.deepEqual(changes, [[]])
    assert.equal(posts().at(-1)!.url, `${BASE}/batch`)
    assert.deepEqual(posts().at(-1)!.data, { action: 'archive', ids: [ID2, ID1] })
  })

  test(`${fw.name}: the batch buttons come from allowedActions and the filter`, async ({
    assert,
  }) => {
    const { client } = await boot(fw)
    const { batches, view } = await mount(fw, [ID1])
    assert.deepEqual(batches(), ['read', 'unread', 'snooze', 'archive', 'delete'])
    await fw.act(() => client.inbox.view('center').load({ filter: 'archived' }))
    await view.update(barProps(fw, [ID1], () => {}))
    assert.deepEqual(batches(), ['read', 'unread', 'unarchive', 'delete'])
    cleanupFrameworks()
    getNotificationsClient()?.destroy()
    await boot(fw, { allowedActions: ['read', 'delete'] })
    const fewer = await mount(fw, [ID1])
    assert.deepEqual(fewer.batches(), ['read', 'delete'])
  })

  test(`${fw.name}: batch snooze: its times below the bar; a choice snoozes the selection and clears it`, async ({
    assert,
  }) => {
    const { posts } = await boot(fw)
    const asked: Date[] = []
    const base = Date.parse('2030-01-01T09:00:00.000Z')
    const snooze = (at: Date): SnoozeOption[] => {
      asked.push(at)
      return [{ key: 'soon', label: 'Soon', until: new Date(base + asked.length * 3_600_000) }]
    }
    const done: string[] = []
    const { root, batch, changes } = await mount(fw, [ID1, ID2], {
      snooze,
      onDone: (reason: string) => done.push(reason),
    })
    const button = batch('snooze')!
    assert.equal(button.getAttribute('aria-label'), 'Snooze selected')
    assert.equal(button.getAttribute('aria-expanded'), 'false')
    await fw.act(() => fireEvent.click(button))
    const times = root.querySelector<HTMLElement>('[data-inbox-batch-snooze-options]')!
    assert.equal(times.getAttribute('role'), 'group')
    assert.equal(times.getAttribute('aria-label'), 'Snooze until')
    assert.equal(button.getAttribute('aria-expanded'), 'true')
    assert.equal(button.getAttribute('aria-controls'), times.id)
    assert.isNull(root.querySelector('[data-inbox-selection] [data-inbox-batch-snooze-options]'))
    const option = times.querySelector<HTMLButtonElement>('[data-inbox-batch-snooze-option]')!
    assert.equal(document.activeElement, option)
    assert.deepEqual(posts(), [])
    await click(option)
    const sent = posts()
    assert.lengthOf(sent, 1)
    assert.equal(sent[0].url, `${BASE}/batch`)
    assert.deepInclude(sent[0].data, {
      action: 'snooze',
      ids: [ID1, ID2],
      until: new Date(base + 2 * 3_600_000).toISOString(),
    })
    assert.deepEqual(changes, [[]])
    assert.deepEqual(done, ['batch'])
  })

  // A past date: this spec never moves the clock ahead of the real one.
  test(`${fw.name}: a batch time gone by the click shows the fresh times instead of doing nothing`, async ({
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
        const { root, batch, changes } = await mount(fw, [ID1])
        await fw.act(() => fireEvent.click(batch('snooze')!))
        const keys = () =>
          [...root.querySelectorAll<HTMLElement>('[data-inbox-batch-snooze-option]')].map(
            (el) => el.dataset.inboxBatchSnoozeOption
          )
        assert.deepEqual(keys(), ['tomorrow', 'nextWeek'])
        at = RealDate.parse('2025-12-07T00:30:00.000Z')
        await click(root.querySelector('[data-inbox-batch-snooze-option="nextWeek"]')!)
        assert.deepEqual(posts(), [])
        assert.deepEqual(changes, [])
        assert.deepEqual(keys(), ['laterToday', 'tomorrow'])
        assert.strictEqual(
          document.activeElement,
          root.querySelector('[data-inbox-batch-snooze-option]')
        )
      } finally {
        globalThis.Date = RealDate
      }
    })
  })

  test(`${fw.name}: fresh batch times at the click are announced and keep the focus on the same choice`, async ({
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
    const { root, batch } = await mount(fw, [ID1], { snooze })
    await fw.act(() => fireEvent.click(batch('snooze')!))
    const status = () => root.querySelector<HTMLElement>('[data-inbox-snooze-status]')
    assert.equal(status()?.getAttribute('aria-live'), 'polite')
    assert.equal(status()?.textContent, '')
    await click(root.querySelector('[data-inbox-batch-snooze-option="soon"]')!)
    assert.deepEqual(posts(), [])
    assert.equal(status()?.textContent, 'The times were updated')
    assert.strictEqual(
      document.activeElement,
      root.querySelector('[data-inbox-batch-snooze-option="soon"]')
    )
  })

  test(`${fw.name}: batch times closed because snooze left give the focus to the bar`, async ({
    assert,
  }) => {
    const { bindings } = await boot(fw)
    const { root, batch, bar } = await mount(fw, [ID1])
    await fw.act(() => fireEvent.click(batch('snooze')!))
    assert.isTrue(
      root.querySelector('[data-inbox-batch-snooze-options]')!.contains(document.activeElement)
    )
    await fw.act(() => {
      bindings.emitPage({
        inbox: prop({ allowedActions: ['read', 'unread', 'archive', 'unarchive', 'delete'] }),
      })
    })
    assert.isNull(root.querySelector('[data-inbox-batch-snooze-options]'))
    assert.isNull(batch('snooze'))
    assert.strictEqual(document.activeElement, bar())
  })

  test(`${fw.name}: Escape in the batch snooze times closes them and focuses the button`, async ({
    assert,
  }) => {
    await boot(fw)
    const { root, batch } = await mount(fw, [ID1])
    await fw.act(() => fireEvent.click(batch('snooze')!))
    const option = root.querySelector<HTMLElement>('[data-inbox-batch-snooze-option]')!
    let reached = false
    const onDocument = () => (reached = true)
    document.addEventListener('keydown', onDocument)
    try {
      await fw.act(() => fireEvent.keyDown(option, { key: 'Escape' }))
    } finally {
      document.removeEventListener('keydown', onDocument)
    }
    assert.isFalse(reached)
    assert.isNull(root.querySelector('[data-inbox-batch-snooze-options]'))
    assert.equal(document.activeElement, batch('snooze'))
  })

  test(`${fw.name}: in the Snoozed list the bar unsnoozes the selection at once`, async ({
    assert,
  }) => {
    const { client, posts } = await boot(fw, {}, [
      item(ID1, { snoozedUntil: '2030-01-01T09:00:00.000Z' }),
      item(ID2, { snoozedUntil: '2030-01-01T09:00:00.000Z' }),
    ])
    await fw.act(() => client.inbox.view('center').load({ filter: 'snoozed' }))
    const { batch, batches, root } = await mount(fw, [ID1, ID2])
    assert.deepEqual(batches(), ['read', 'unread', 'unsnooze', 'archive', 'delete'])
    assert.isNull(batch('unsnooze')!.getAttribute('aria-expanded'))
    await click(batch('unsnooze')!)
    assert.isNull(root.querySelector('[data-inbox-batch-snooze-options]'))
    assert.deepInclude(posts()[0].data, { action: 'unsnooze', ids: [ID1, ID2] })
  })

  test(`${fw.name}: the batch snooze times leave with the selection`, async ({ assert }) => {
    await boot(fw)
    const { root, batch, view } = await mount(fw, [ID1])
    await fw.act(() => fireEvent.click(batch('snooze')!))
    await view.update(barProps(fw, [], () => {}))
    await view.update(barProps(fw, [ID2], () => {}))
    assert.isNull(root.querySelector('[data-inbox-batch-snooze-options]'))
    assert.equal(batch('snooze')!.getAttribute('aria-expanded'), 'false')
  })

  test(`${fw.name}: done tells the parent the bar is leaving, after the selection changed`, async ({
    assert,
  }) => {
    await boot(fw)
    const done: string[] = []
    const changes: string[][] = []
    const props = (selected: string[]) =>
      barProps(fw, selected, (next) => changes.push(next), {
        onDone: (reason: string) => done.push(`${reason}:${changes.length}`),
      })
    const view = await fw.mount('SelectionBar', props([ID1]))
    await click(view.container.querySelector('[data-inbox-batch="read"]')!)
    await fw.act(() =>
      fireEvent.click(view.container.querySelector('[data-inbox-clear-selection]')!)
    )
    await view.update(props([ID1, ID2, ID3]))
    await fw.act(() => fireEvent.click(view.container.querySelector('[data-inbox-select-all]')!))
    assert.deepEqual(done, ['batch:1', 'clear:2', 'clear:3'])
  })

  test(`${fw.name}: the clear button empties the selection`, async ({ assert }) => {
    await boot(fw)
    const { root, changes } = await mount(fw, [ID1])
    const clear = root.querySelector<HTMLElement>('[data-inbox-clear-selection]')!
    assert.equal(clear.getAttribute('aria-label'), 'Clear selection')
    await fw.act(() => fireEvent.click(clear))
    assert.deepEqual(changes, [[]])
  })

  test(`${fw.name}: labels replace the defaults, with plurals as a function`, async ({
    assert,
  }) => {
    await boot(fw)
    const { bar, batch } = await mount(fw, [ID1, ID2], {
      labels: {
        selected: ({ count }: { count: number }) =>
          count === 1 ? 'um selecionado' : `${count} selecionados`,
        deleteSelected: 'Excluir',
      },
    })
    assert.equal(bar()!.querySelector('[aria-live="polite"]')!.textContent, '2 selecionados')
    assert.equal(batch('delete')!.getAttribute('aria-label'), 'Excluir')
  })

  test(`${fw.name}: the provider's texts reach the bar; its own labels win`, async ({ assert }) => {
    await boot(fw)
    const view = await fw.mount(
      'SelectionBar',
      barProps(fw, [ID1], () => {}, { labels: { deleteSelected: 'Excluir' } }),
      { labels: { inbox_archive_selected: 'Arquivar' } }
    )
    const batch = (a: string) => view.container.querySelector(`[data-inbox-batch="${a}"]`)!
    assert.equal(batch('archive').getAttribute('aria-label'), 'Arquivar')
    assert.equal(batch('delete').getAttribute('aria-label'), 'Excluir')
  })

  test(`${fw.name}: renders nothing on the server, where no list is loaded`, async ({ assert }) => {
    await boot(fw)
    const html = await fw.renderToString(
      'SelectionBar',
      barProps(fw, [ID1], () => {})
    )
    assert.equal(html.replaceAll('<!---->', ''), '')
  })
}

test.group('SelectionBar parity', (group) => {
  group.each.teardown(() => {
    cleanupFrameworks()
    getNotificationsClient()?.destroy()
  })

  for (const fw of frameworks) scenarios(fw)

  // Fails if the app's attributes land on another element in one framework
  // (Vue binds them to the bar, not to the snooze times beside it).
  test('both frameworks put the app’s attributes on the bar', async ({ assert }) => {
    const markup: string[] = []
    const later = [{ key: 'soon', label: 'Soon', until: new Date(Date.now() + 3_600_000) }]
    for (const fw of frameworks) {
      await boot(fw)
      const view = await fw.mount(
        'SelectionBar',
        barProps(fw, [ID1], () => {}, {
          'snooze': () => later,
          'data-test': 'x',
          'id': 'bar',
          'title': 'Selection',
        })
      )
      await fw.act(() =>
        fireEvent.click(view.container.querySelector('[data-inbox-batch="snooze"]')!)
      )
      const tagged = [...view.container.querySelectorAll('[data-test]')]
      assert.lengthOf(tagged, 1, fw.name)
      assert.isTrue(tagged[0].hasAttribute('data-inbox-selection'), fw.name)
      assert.equal(tagged[0].id, 'bar', fw.name)
      const wrapper = document.createElement('div')
      for (const child of view.container.children) wrapper.append(child.cloneNode(true))
      markup.push(canonical(wrapper))
      cleanupFrameworks()
      getNotificationsClient()!.destroy()
    }
    assert.equal(markup[1], markup[0])
  })

  // Fails if the two frameworks draw the bar differently: a partial selection with its
  // snooze times open.
  test('both frameworks render the same markup for the same selection', async ({ assert }) => {
    const markup: string[] = []
    const later = [{ key: 'soon', label: 'Soon', until: new Date(Date.now() + 3_600_000) }]
    for (const fw of frameworks) {
      await boot(fw)
      const view = await fw.mount(
        'SelectionBar',
        barProps(fw, [ID1, ID2], () => {}, {
          snooze: () => later,
          classes: { selection: 'my-bar', control: 'my-control', action: 'my-action' },
        })
      )
      await fw.act(() =>
        fireEvent.click(view.container.querySelector('[data-inbox-batch="snooze"]')!)
      )
      const wrapper = document.createElement('div')
      for (const child of view.container.children) wrapper.append(child.cloneNode(true))
      markup.push(canonical(wrapper))
      cleanupFrameworks()
      getNotificationsClient()!.destroy()
    }
    assert.equal(markup[1], markup[0])
  })
})
