// Adapted from inertiaui/notifications (react/src/SelectionBar.tsx behaviour, js/notificationCenter.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { useMemo } from 'react'
import { renderToString } from 'react-dom/server'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import {
  NotificationItem,
  SelectionBar,
  useNotifications,
  useSelection,
  type SelectionBarProps,
} from '../../../src/client/react/index.ts'
import type { InboxItem, InboxSharedProp } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ID1, ID2, counts, item, ok, prop, tick } from '../inbox_setup.ts'

const ID3 = '0192f1c0-7a3b-7c1e-9d4f-000000000001'

async function boot(
  over: Partial<InboxSharedProp> = {},
  items: InboxItem[] = [item(ID1), item(ID2), item(ID3)]
) {
  const bindings = fakeBindings()
  bindings.respond((req) =>
    req.method === 'get'
      ? ok({ items, nextCursor: null, counts: counts(3, 3, 1) })
      : ok({ change: { action: 'read', ids: [] }, counts: counts(3, 3, 1) })
  )
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  await act(async () => {
    bindings.emitPage({ inbox: prop(over) })
  })
  await act(async () => {
    await client.inbox.view('center').load()
  })
  const posts = () => bindings.requests.filter((r) => r.method === 'post')
  return { bindings, client, posts }
}

function mount(selected: string[] | Set<string>, props: Partial<SelectionBarProps> = {}) {
  const changes: string[][] = []
  const view = render(
    <SelectionBar
      view="center"
      selected={selected}
      onChange={(next) => changes.push([...next])}
      {...props}
    />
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

test.group('SelectionBar', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('renders nothing without a selection, or when the app turned selection off', async ({
    assert,
  }) => {
    await boot()
    assert.isNull(mount([]).bar())
    cleanup()
    // Ids no longer in the view do not count.
    assert.isNull(mount(['gone']).bar())
    cleanup()
    getNotificationsClient()?.destroy()
    await boot({ selectable: false })
    assert.isNull(mount([ID1]).bar())
  })

  test('select all is indeterminate on a partial selection and checks every loaded item', async ({
    assert,
  }) => {
    await boot()
    const { bar, all, changes } = mount([ID1])
    assert.equal(bar()!.getAttribute('role'), 'group')
    assert.equal(bar()!.getAttribute('aria-label'), 'Selected notifications')
    assert.isTrue(all().indeterminate)
    assert.isFalse(all().checked)
    assert.equal(all().getAttribute('aria-label'), 'Select all')
    const live = bar()!.querySelector('[aria-live="polite"]')!
    assert.equal(live.textContent, '1 selected')
    fireEvent.click(all())
    assert.deepEqual(changes, [[ID1, ID2, ID3]])
  })

  test('with everything selected, select all is checked and clears the selection', async ({
    assert,
  }) => {
    await boot()
    const { all, bar, changes } = mount(new Set([ID1, ID2, ID3]))
    assert.isFalse(all().indeterminate)
    assert.isTrue(all().checked)
    assert.equal(bar()!.querySelector('[aria-live="polite"]')!.textContent, '3 selected')
    fireEvent.click(all())
    assert.deepEqual(changes, [[]])
  })

  test('a batch button runs inbox.batch with the selected ids and clears the selection', async ({
    assert,
  }) => {
    const { posts } = await boot()
    const { batch, changes } = mount([ID2, ID1, 'gone'])
    const archive = batch('archive')!
    assert.equal(archive.getAttribute('aria-label'), 'Archive selected')
    await act(async () => {
      fireEvent.click(archive)
      await tick()
    })
    assert.deepEqual(changes, [[]])
    assert.equal(posts().at(-1)!.url, `${BASE}/batch`)
    assert.deepEqual(posts().at(-1)!.data, { action: 'archive', ids: [ID2, ID1] })
  })

  test('the batch buttons come from allowedActions and the filter', async ({ assert }) => {
    const { client } = await boot()
    const { batches, view } = mount([ID1])
    assert.deepEqual(batches(), ['read', 'unread', 'archive', 'delete'])
    await act(async () => {
      await client.inbox.view('center').load({ filter: 'archived' })
    })
    view.rerender(<SelectionBar view="center" selected={[ID1]} onChange={() => {}} />)
    assert.deepEqual(batches(), ['read', 'unread', 'unarchive', 'delete'])
    cleanup()
    getNotificationsClient()?.destroy()

    await boot({ allowedActions: ['read', 'delete'] })
    assert.deepEqual(mount([ID1]).batches(), ['read', 'delete'])
  })

  test('onDone tells the parent the bar is leaving, to move focus to the list', async ({
    assert,
  }) => {
    await boot()
    const done: string[] = []
    const changes: string[][] = []
    const { container, rerender } = render(
      <SelectionBar
        view="center"
        selected={[ID1]}
        onChange={(next) => changes.push(next)}
        onDone={(reason) => done.push(`${reason}:${changes.length}`)}
      />
    )
    await act(async () => {
      fireEvent.click(container.querySelector('[data-inbox-batch="read"]')!)
      await tick()
    })
    fireEvent.click(container.querySelector('[data-inbox-clear-selection]')!)
    rerender(
      <SelectionBar
        view="center"
        selected={[ID1, ID2, ID3]}
        onChange={(next) => changes.push(next)}
        onDone={(reason) => done.push(`${reason}:${changes.length}`)}
      />
    )
    // Unchecking "select all" empties the selection too.
    fireEvent.click(container.querySelector('[data-inbox-select-all]')!)
    // After the selection changed.
    assert.deepEqual(done, ['batch:1', 'clear:2', 'clear:3'])
  })

  test('the clear button empties the selection', async ({ assert }) => {
    await boot()
    const { root, changes } = mount([ID1])
    const clear = root.querySelector<HTMLElement>('[data-inbox-clear-selection]')!
    assert.equal(clear.getAttribute('aria-label'), 'Clear selection')
    fireEvent.click(clear)
    assert.deepEqual(changes, [[]])
  })

  test('labels replace the defaults, with plurals as a function', async ({ assert }) => {
    await boot()
    const { bar, batch } = mount([ID1, ID2], {
      labels: {
        selected: ({ count }) => (count === 1 ? 'um selecionado' : `${count} selecionados`),
        deleteSelected: 'Excluir',
      },
    })
    assert.equal(bar()!.querySelector('[aria-live="polite"]')!.textContent, '2 selecionados')
    assert.equal(batch('delete')!.getAttribute('aria-label'), 'Excluir')
  })

  test('renders nothing on the server, where no list is loaded', async ({ assert }) => {
    await boot()
    const html = renderToString(<SelectionBar view="center" selected={[ID1]} onChange={() => {}} />)
    assert.equal(html, '')
  })
})

test.group('useSelection', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('toggles items, moving a selected one to the end', async ({ assert }) => {
    await boot()
    const { result } = renderHook(() => useSelection('center'))
    assert.deepEqual(result.current.selected, [])
    assert.isFalse(result.current.selecting)
    act(() => result.current.toggle(ID1, true))
    act(() => result.current.toggle(ID2, true))
    act(() => result.current.toggle(ID1, true))
    assert.deepEqual(result.current.selected, [ID2, ID1])
    assert.isTrue(result.current.selecting)
    assert.isTrue(result.current.isSelected(ID1))
    act(() => result.current.toggle(ID2, false))
    assert.deepEqual(result.current.selected, [ID1])
    act(() => result.current.onChange([ID3, 'gone']))
    // Only what the view lists.
    assert.deepEqual(result.current.selected, [ID3])
    act(() => result.current.clear())
    assert.deepEqual(result.current.selected, [])
  })

  test('prunes items that leave the view', async ({ assert }) => {
    const { client } = await boot()
    const { result } = renderHook(() => useSelection('center'))
    act(() => result.current.onChange([ID1, ID2]))
    await act(async () => {
      await client.inbox.remove(ID1)
    })
    assert.deepEqual(result.current.selected, [ID2])
  })

  test('clears when the filter, tab or category of the view changes', async ({ assert }) => {
    const { client } = await boot()
    const { result } = renderHook(() => useSelection('center'))
    const view = client.inbox.view('center')

    act(() => result.current.onChange([ID1]))
    await act(async () => {
      await view.load({ filter: 'unread' })
    })
    assert.deepEqual(result.current.selected, [])

    act(() => result.current.onChange([ID1]))
    await act(async () => {
      await view.load({ category: 'billing' })
    })
    assert.deepEqual(result.current.selected, [])

    act(() => result.current.onChange([ID1]))
    await act(async () => {
      await view.load({ tab: 'urgent' })
    })
    assert.deepEqual(result.current.selected, [])

    // A reload of the same scope keeps it.
    act(() => result.current.onChange([ID1]))
    await act(async () => {
      await view.load()
    })
    assert.deepEqual(result.current.selected, [ID1])
  })

  test('with the bar: a batch clears the selection', async ({ assert }) => {
    const { posts } = await boot()
    function Harness() {
      const selection = useSelection('center')
      return (
        <>
          <button type="button" data-pick="" onClick={() => selection.onChange([ID1, ID3])}>
            pick
          </button>
          <span data-count="">{selection.selected.length}</span>
          <SelectionBar view="center" selected={selection.selected} onChange={selection.onChange} />
        </>
      )
    }
    const { container } = render(<Harness />)
    fireEvent.click(container.querySelector('[data-pick]')!)
    assert.equal(container.querySelector('[data-count]')!.textContent, '2')
    await act(async () => {
      fireEvent.click(container.querySelector('[data-inbox-batch="read"]')!)
      await tick()
    })
    assert.equal(container.querySelector('[data-count]')!.textContent, '0')
    assert.isNull(container.querySelector('[data-inbox-selection]'))
    assert.deepEqual(posts().at(-1)!.data, { action: 'read', ids: [ID1, ID3] })
  })

  test('clears when the app turns selection off', async ({ assert }) => {
    const { bindings } = await boot()
    const { result } = renderHook(() => useSelection('center'))
    act(() => result.current.onChange([ID1]))
    await act(async () => {
      bindings.emitPage({ inbox: prop({ selectable: false }) })
    })
    assert.deepEqual(result.current.selected, [])
  })

  test('keeps its identities across unrelated renders; selectedIds changes with the content', async ({
    assert,
  }) => {
    await boot()
    const { result, rerender } = renderHook(() => useSelection('center'))
    const first = result.current
    rerender()
    for (const name of [
      'selectedIds',
      'isSelected',
      'select',
      'toggle',
      'onChange',
      'clear',
    ] as const) {
      assert.strictEqual(result.current[name], first[name], name)
    }
    act(() => result.current.select(true, item(ID2)))
    assert.notStrictEqual(result.current.selectedIds, first.selectedIds)
    assert.isTrue(result.current.selectedIds.has(ID2))
    assert.isTrue(result.current.isSelected(ID2))
    assert.strictEqual(result.current.select, first.select)
    const after = result.current.selectedIds
    rerender()
    assert.strictEqual(result.current.selectedIds, after)
    act(() => result.current.select(false, item(ID2)))
    assert.isFalse(result.current.selectedIds.has(ID2))
  })

  test('with the memoized item, selecting one renders only that one again', async ({ assert }) => {
    await boot()
    const renders = new Map<string, number>()
    // The item's custom icon renders with the item: it counts them.
    const counting = (id: string) =>
      function Counted({ className }: { className?: string }) {
        renders.set(id, (renders.get(id) ?? 0) + 1)
        return <svg className={className} />
      }
    const icons = Object.fromEntries([ID1, ID2, ID3].map((id) => [`icon-${id}`, counting(id)]))
    function List() {
      const { items } = useNotifications({ view: 'center' })
      const shown = useMemo(
        () => items.map((it) => ({ ...it, icon: `icon-${it.id}`, actor: null })),
        [items]
      )
      const selection = useSelection('center')
      return (
        <ul>
          {shown.map((it) => (
            <li key={it.id}>
              <NotificationItem
                item={it}
                now={0}
                icons={icons}
                selectable
                selected={selection.selectedIds.has(it.id)}
                onSelect={selection.select}
              />
            </li>
          ))}
        </ul>
      )
    }
    const { container } = render(<List />)
    const before = new Map(renders)
    const box = container.querySelectorAll<HTMLInputElement>('[data-inbox-select]')[1]
    fireEvent.click(box)
    assert.isTrue(box.checked)
    assert.equal(renders.get(ID2), before.get(ID2)! + 1)
    assert.equal(renders.get(ID1), before.get(ID1))
    assert.equal(renders.get(ID3), before.get(ID3))
  })
})
