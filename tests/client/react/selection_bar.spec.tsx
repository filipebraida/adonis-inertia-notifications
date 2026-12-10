// Adapted from inertiaui/notifications (react/src/SelectionBar.tsx behaviour, js/notificationCenter.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { createRef, useMemo } from 'react'
import { renderToString } from 'react-dom/server'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import {
  NotificationItem,
  SelectionBar,
  useNotifications,
  useSelection,
  type SelectionBarProps,
} from '../../../src/client/react/index.ts'
import type { InboxItem, InboxSharedProp } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, initAll } from '../helpers.ts'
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
  const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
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

  test('puts the app’s class, attributes, handlers and ref on the bar', async ({ assert }) => {
    await boot()
    const ref = createRef<HTMLDivElement>()
    const keys: string[] = []
    const changes: string[][] = []
    const view = render(
      <SelectionBar
        view="center"
        selected={[ID1]}
        onChange={(next) => changes.push(next)}
        className="mt-2"
        data-test="x"
        id="bar"
        role="toolbar"
        onKeyDown={(event) => keys.push(event.key)}
        ref={ref}
      />
    )
    const bar = view.container.querySelector<HTMLElement>('[data-inbox-selection]')!
    assert.strictEqual(ref.current, bar)
    assert.equal(bar.id, 'bar')
    assert.equal(bar.dataset.test, 'x')
    assert.isTrue(bar.classList.contains('mt-2'))
    assert.equal(bar.getAttribute('role'), 'group')
    assert.equal(bar.tabIndex, -1)
    fireEvent.keyDown(bar, { key: 'a' })
    assert.deepEqual(keys, ['a'])
    fireEvent.click(bar.querySelector('[data-inbox-clear-selection]')!)
    assert.deepEqual(changes, [[]])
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
    assert.deepEqual(batches(), ['read', 'unread', 'snooze', 'archive', 'delete'])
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

  // Fails if batch snooze runs without a time, the times do not show below the bar with
  // the focus, or a choice does not snooze the selection (from the time of the click).
  test('batch snooze: its times below the bar; a choice snoozes the selection and clears it', async ({
    assert,
  }) => {
    const { posts } = await boot()
    const asked: Date[] = []
    const base = Date.parse('2030-01-01T09:00:00.000Z')
    const snooze = (at: Date) => {
      asked.push(at)
      return [{ key: 'soon', label: 'Soon', until: new Date(base + asked.length * 3_600_000) }]
    }
    const done: string[] = []
    const { root, batch, changes } = mount([ID1, ID2], {
      snooze,
      onDone: (reason) => done.push(reason),
    })
    const button = batch('snooze')!
    assert.equal(button.getAttribute('aria-label'), 'Snooze selected')
    assert.equal(button.getAttribute('aria-expanded'), 'false')
    await act(async () => fireEvent.click(button))
    const times = root.querySelector<HTMLElement>('[data-inbox-batch-snooze-options]')!
    assert.equal(times.getAttribute('role'), 'group')
    assert.equal(times.getAttribute('aria-label'), 'Snooze until')
    assert.equal(button.getAttribute('aria-expanded'), 'true')
    assert.equal(button.getAttribute('aria-controls'), times.id)
    // Below the bar, not inside it.
    assert.isNull(root.querySelector('[data-inbox-selection] [data-inbox-batch-snooze-options]'))
    const option = times.querySelector<HTMLButtonElement>('[data-inbox-batch-snooze-option]')!
    assert.equal(document.activeElement, option)
    assert.deepEqual(posts(), [])

    await act(async () => {
      fireEvent.click(option)
      await tick()
    })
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

  // Fails if a batch choice that no longer exists at the click (the clock passed midnight)
  // is silently dropped, or the focus is lost.
  test('a batch time gone by the click shows the fresh times instead of doing nothing', async ({
    assert,
  }) => {
    const { posts } = await boot()
    const zone = process.env.TZ
    process.env.TZ = 'UTC'
    const RealDate = Date
    let at = RealDate.parse('2026-12-05T23:00:00.000Z') // Saturday, 23:00
    class FakeDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(at)
        else super(...(args as [number]))
      }
      static now() {
        return at
      }
    }
    globalThis.Date = FakeDate as DateConstructor
    try {
      const { root, batch, changes } = mount([ID1])
      await act(async () => fireEvent.click(batch('snooze')!))
      const keys = () =>
        [...root.querySelectorAll<HTMLElement>('[data-inbox-batch-snooze-option]')].map(
          (el) => el.dataset.inboxBatchSnoozeOption
        )
      assert.deepEqual(keys(), ['tomorrow', 'nextWeek'])
      at = RealDate.parse('2026-12-06T00:30:00.000Z')
      await act(async () => {
        fireEvent.click(root.querySelector('[data-inbox-batch-snooze-option="nextWeek"]')!)
        await tick()
      })
      assert.deepEqual(posts(), [])
      assert.deepEqual(changes, [])
      assert.deepEqual(keys(), ['laterToday', 'tomorrow'])
      assert.strictEqual(
        document.activeElement,
        root.querySelector('[data-inbox-batch-snooze-option]')
      )
    } finally {
      globalThis.Date = RealDate
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })

  // Fails if fresh batch times replace the stale ones in silence, or the focus jumps to the
  // first time when the chosen one still exists.
  test('fresh batch times at the click are announced and keep the focus on the same choice', async ({
    assert,
  }) => {
    const { posts } = await boot()
    let calls = 0
    const snooze = (at: Date) => {
      calls++
      const late = calls === 2 ? -60_000 : 3_600_000
      return [
        { key: 'later', label: 'Later', until: new Date(at.getTime() + 7_200_000) },
        { key: 'soon', label: 'Soon', until: new Date(at.getTime() + late) },
      ]
    }
    const { root, batch } = mount([ID1], { snooze })
    await act(async () => fireEvent.click(batch('snooze')!))
    const status = () => root.querySelector<HTMLElement>('[data-inbox-snooze-status]')
    assert.equal(status()?.getAttribute('aria-live'), 'polite')
    assert.equal(status()?.textContent, '')
    await act(async () => {
      fireEvent.click(root.querySelector('[data-inbox-batch-snooze-option="soon"]')!)
      await tick()
    })
    assert.deepEqual(posts(), [])
    assert.equal(status()?.textContent, 'The times were updated')
    assert.strictEqual(
      document.activeElement,
      root.querySelector('[data-inbox-batch-snooze-option="soon"]')
    )
  })

  // Fails if the batch times that close because snooze is no longer offered (the app
  // turned it off) leave the focus on nothing.
  test('batch times closed because snooze left give the focus to the bar', async ({ assert }) => {
    const { bindings } = await boot()
    const { root, batch, bar } = mount([ID1])
    await act(async () => fireEvent.click(batch('snooze')!))
    assert.isTrue(
      root.querySelector('[data-inbox-batch-snooze-options]')!.contains(document.activeElement)
    )
    await act(async () => {
      bindings.emitPage({
        inbox: prop({ allowedActions: ['read', 'unread', 'archive', 'unarchive', 'delete'] }),
      })
    })
    assert.isNull(root.querySelector('[data-inbox-batch-snooze-options]'))
    assert.isNull(batch('snooze'))
    assert.strictEqual(document.activeElement, bar())
  })

  // Fails if Escape in the batch times leaves them open, or does not give the focus back.
  test('Escape in the batch snooze times closes them and focuses the button', async ({
    assert,
  }) => {
    await boot()
    const { root, batch } = mount([ID1])
    await act(async () => fireEvent.click(batch('snooze')!))
    const option = root.querySelector<HTMLElement>('[data-inbox-batch-snooze-option]')!
    await act(async () => {
      fireEvent.keyDown(option, { key: 'Escape' })
    })
    assert.isNull(root.querySelector('[data-inbox-batch-snooze-options]'))
    assert.equal(document.activeElement, batch('snooze'))
  })

  // Fails if the Snoozed list offers batch snooze, or its unsnooze does not run at once.
  test('in the Snoozed list the bar unsnoozes the selection at once', async ({ assert }) => {
    const { client, posts } = await boot({}, [
      item(ID1, { snoozedUntil: '2030-01-01T09:00:00.000Z' }),
      item(ID2, { snoozedUntil: '2030-01-01T09:00:00.000Z' }),
    ])
    await act(async () => {
      await client.inbox.view('center').load({ filter: 'snoozed' })
    })
    const { batch, batches, root } = mount([ID1, ID2])
    assert.deepEqual(batches(), ['read', 'unread', 'unsnooze', 'archive', 'delete'])
    assert.isNull(batch('unsnooze')!.getAttribute('aria-expanded'))
    await act(async () => {
      fireEvent.click(batch('unsnooze')!)
      await tick()
    })
    assert.isNull(root.querySelector('[data-inbox-batch-snooze-options]'))
    assert.deepInclude(posts()[0].data, { action: 'unsnooze', ids: [ID1, ID2] })
  })

  // Fails if the batch times outlive the selection they were opened for.
  test('the batch snooze times leave with the selection', async ({ assert }) => {
    await boot()
    const { root, batch, view } = mount([ID1])
    await act(async () => fireEvent.click(batch('snooze')!))
    view.rerender(<SelectionBar view="center" selected={[]} onChange={() => {}} />)
    view.rerender(<SelectionBar view="center" selected={[ID2]} onChange={() => {}} />)
    assert.isNull(root.querySelector('[data-inbox-batch-snooze-options]'))
    assert.equal(batch('snooze')!.getAttribute('aria-expanded'), 'false')
  })

  // Fails if a selected id that moved to the top under a new id (a snooze wake, a key
  // replacement) stays selected: the bar would act on an id the server no longer has.
  test('a selected row replaced under a new id leaves the selection', async ({ assert }) => {
    const { client, bindings } = await boot()
    const NEW = '0192f1c0-7a3b-7c1e-9d4f-000000000010'
    bindings.respond((req) =>
      req.url === `${BASE}/${NEW}`
        ? ok({ item: item(NEW), counts: counts(3, 3, 2) })
        : ok({ items: [], nextCursor: null, counts: counts(3, 3, 1) })
    )
    const { result } = renderHook(() => useSelection('center'))
    act(() => result.current.onChange([ID1, ID2]))
    assert.deepEqual(result.current.selected, [ID1, ID2])
    await act(async () => {
      await client.inbox.receive({
        event: 'arrived',
        id: NEW,
        replaces: ID1,
        counts: counts(3, 3, 2),
      })
      await tick()
    })
    assert.deepEqual(result.current.selected, [ID2])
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
