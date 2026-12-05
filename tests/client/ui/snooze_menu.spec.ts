import { test } from '@japa/runner'

import type { SnoozeOption } from '../../../src/client/ui/inbox_item.ts'
import {
  createSnoozeMenu,
  type SnoozeMenu,
  type SnoozeMenuState,
} from '../../../src/client/ui/snooze_menu.ts'
import { listenerCount } from './dom_fakes.ts'

// A clock in the past, never ahead of the real one.
const START = new Date('2024-03-01T10:00:00.000Z')
const HOUR = 3_600_000

/**
 * A row (`[data-inbox-item]`) holding the item element, its snooze button
 * and the times; `menu` draws the times into `times` the way a framework
 * layer would, then calls `afterRender`.
 */
function setup(
  opts: {
    attribute?: 'inboxSnoozeOption' | 'inboxBatchSnoozeOption'
    exclusive?: boolean
    focusOnChoose?: boolean
    times?: (now: Date) => SnoozeOption[]
  } = {}
) {
  const attribute = opts.attribute ?? 'inboxSnoozeOption'
  const row = document.createElement('li')
  row.dataset.inboxItem = ''
  row.tabIndex = -1
  const element = document.createElement('div')
  const button = document.createElement('button')
  button.dataset.inboxSnooze = ''
  const times = document.createElement('div')
  const other = document.createElement('button')
  other.textContent = 'other control'
  element.append(button, times, other)
  row.append(element)
  document.body.append(row)

  let clock = START
  const states: SnoozeMenuState[] = []
  const chosen: Date[] = []
  let hasButton = true
  const menu: SnoozeMenu = createSnoozeMenu({
    times:
      opts.times ??
      ((now) => [
        { key: 'hour', label: 'In an hour', until: new Date(now.getTime() + HOUR) },
        { key: 'later', label: 'Later', until: new Date(START.getTime() + 2 * HOUR) },
      ]),
    optionAttribute: attribute,
    button: () => (hasButton ? button : null),
    fallback: () => row,
    onState: (state) => states.push(state),
    onChoose: (until) => chosen.push(until),
    now: () => clock,
    ...(opts.exclusive === undefined ? {} : { exclusive: opts.exclusive }),
    ...(opts.focusOnChoose === undefined ? {} : { focusOnChoose: opts.focusOnChoose }),
  })
  const render = () => {
    times.replaceChildren(
      ...(menu.state().options ?? []).map((option) => {
        const el = document.createElement('button')
        el.dataset[attribute] = option.key
        el.textContent = option.label
        return el
      })
    )
    menu.afterRender(times)
  }
  const time = (key: string) =>
    [...times.querySelectorAll('button')].find(
      (b) => b.dataset[attribute] === key
    ) as HTMLButtonElement
  return {
    row,
    element,
    button,
    times,
    other,
    menu,
    states,
    chosen,
    render,
    time,
    at: (date: Date) => (clock = date),
    dropButton: () => {
      hasButton = false
      button.remove()
    },
    remove: () => row.remove(),
  }
}

/** A focusout whose focus goes to `relatedTarget`. */
const focusOut = (relatedTarget: EventTarget | null) =>
  new FocusEvent('focusout', { bubbles: true, relatedTarget })

test.group('createSnoozeMenu', (group) => {
  const cleanups: Array<() => void> = []
  group.each.teardown(() => {
    cleanups.splice(0).forEach((fn) => fn())
    ;(document.activeElement as HTMLElement | null)?.blur?.()
  })
  const make = (opts?: Parameters<typeof setup>[0]) => {
    const t = setup(opts)
    cleanups.push(() => {
      t.menu.dispose()
      t.remove()
    })
    return t
  }

  test('creating it touches nothing; it starts closed', ({ assert }) => {
    const spy = listenerCount(document)
    cleanups.push(spy.restore)
    const t = make()
    assert.deepEqual(t.menu.state(), { options: null, updated: false })
    assert.lengthOf(t.states, 0)
    assert.equal(spy.count(), 0)
  })

  test('toggle opens the times from now, the first takes the focus; again closes onto the button', ({
    assert,
  }) => {
    const t = make()
    t.menu.toggle()
    const opened = t.menu.state()
    assert.deepEqual(
      opened.options?.map((o) => [o.key, o.until.getTime()]),
      [
        ['hour', START.getTime() + HOUR],
        ['later', START.getTime() + 2 * HOUR],
      ]
    )
    assert.isFalse(opened.updated)
    assert.strictEqual(t.states.at(-1), opened)
    t.render()
    assert.strictEqual(document.activeElement, t.time('hour'))
    // Rendering again without a change moves nothing.
    t.other.focus()
    t.render()
    assert.strictEqual(document.activeElement, t.other)

    t.time('hour').focus()
    t.menu.toggle()
    assert.isNull(t.menu.state().options)
    assert.strictEqual(document.activeElement, t.button)
    t.render()
    assert.strictEqual(document.activeElement, t.button)
  })

  test('one open at a time on the page: opening another closes the first', ({ assert }) => {
    const a = make()
    const b = make()
    a.menu.toggle()
    a.render()
    b.menu.toggle()
    b.render()
    assert.isNull(a.menu.state().options)
    assert.isNotNull(b.menu.state().options)
    // The first one's closing does not take the focus from the second's times.
    a.render()
    assert.strictEqual(document.activeElement, b.time('hour'))
  })

  test('a menu that is not exclusive neither closes nor is closed by the others', ({ assert }) => {
    const a = make()
    const bar = make({ attribute: 'inboxBatchSnoozeOption', exclusive: false })
    a.menu.toggle()
    a.render()
    bar.menu.toggle()
    bar.render()
    assert.isNotNull(a.menu.state().options)
    assert.strictEqual(document.activeElement, bar.time('hour'))
    const c = make()
    c.menu.toggle()
    c.render()
    assert.isNull(a.menu.state().options)
    assert.isNotNull(bar.menu.state().options)
  })

  test('choosing a time counts it again from the click, closes onto the button, and reports it', ({
    assert,
  }) => {
    const t = make()
    t.menu.toggle()
    t.render()
    const option = t.menu.state().options![0]
    t.at(new Date(START.getTime() + 60_000))
    t.menu.choose(option)
    assert.deepEqual(t.chosen, [new Date(START.getTime() + 60_000 + HOUR)])
    assert.isNull(t.menu.state().options)
    assert.strictEqual(document.activeElement, t.button)
  })

  // Task 1 review m3: the selection bar's owner moves the focus in
  // `onDone`; a stop on the button first would announce a stale state.
  test('focusOnChoose false: a choice leaves the focus where it is, for the owner to move', ({
    assert,
  }) => {
    const t = make({ focusOnChoose: false })
    t.menu.toggle()
    t.render()
    const focused = document.activeElement
    assert.strictEqual(focused, t.time('hour'))
    let buttonFocused = 0
    t.button.addEventListener('focus', () => buttonFocused++)
    t.menu.choose(t.menu.state().options![0])
    assert.lengthOf(t.chosen, 1)
    assert.isNull(t.menu.state().options)
    assert.equal(buttonFocused, 0)
    // Its owner did not move it: the next render gives it to the button.
    t.render()
    assert.strictEqual(document.activeElement, t.button)
  })

  // Task 1 review m7: a layer that lags behind a close catches up.
  test('close() when already closed reports the same state again', ({ assert }) => {
    const t = make()
    t.menu.toggle()
    t.menu.close()
    const closed = t.menu.state()
    const count = t.states.length
    t.menu.close()
    assert.lengthOf(t.states, count + 1)
    assert.strictEqual(t.states.at(-1), closed)
    assert.strictEqual(t.menu.state(), closed)
  })

  test('a time gone stale shows the fresh times instead, focused on the same choice', ({
    assert,
  }) => {
    const t = make()
    t.menu.toggle()
    t.render()
    const later = t.menu.state().options![1]
    t.at(new Date(START.getTime() + 3 * HOUR))
    t.menu.choose(later)
    assert.deepEqual(t.chosen, [])
    const state = t.menu.state()
    assert.isTrue(state.updated)
    assert.equal(state.options![0].until.getTime(), START.getTime() + 4 * HOUR)
    t.render()
    assert.strictEqual(document.activeElement, t.time('later'))

    // A choice the fresh times no longer have: the fresh times, the first focused.
    const missing = make({
      times: (now) =>
        now.getTime() > START.getTime()
          ? [{ key: 'tomorrow', label: 'Tomorrow', until: new Date(now.getTime() + 24 * HOUR) }]
          : [{ key: 'today', label: 'Today', until: new Date(now.getTime() + HOUR) }],
    })
    missing.menu.toggle()
    missing.render()
    const today = missing.menu.state().options![0]
    missing.at(new Date(START.getTime() + 60_000))
    missing.menu.choose(today)
    assert.deepEqual(missing.chosen, [])
    missing.render()
    assert.strictEqual(document.activeElement, missing.time('tomorrow'))
    // Opening again says nothing changed.
    missing.menu.toggle()
    missing.menu.toggle()
    assert.isFalse(missing.menu.state().updated)
  })

  test('Escape closes the times only, onto the button, and stops there', ({ assert }) => {
    const t = make()
    t.menu.toggle()
    t.render()
    const other = new KeyboardEvent('keydown', { key: 'a', cancelable: true, bubbles: true })
    assert.isFalse(t.menu.onKeyDown(other))
    assert.isFalse(other.defaultPrevented)
    const composing = new KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
      isComposing: true,
    })
    assert.isFalse(t.menu.onKeyDown(composing))
    assert.isNotNull(t.menu.state().options)

    let reached = false
    const outer = () => (reached = true)
    t.row.addEventListener('keydown', outer)
    t.times.addEventListener('keydown', (event) => t.menu.onKeyDown(event))
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true })
    t.time('hour').dispatchEvent(escape)
    t.row.removeEventListener('keydown', outer)
    assert.isTrue(escape.defaultPrevented)
    assert.isFalse(reached)
    assert.isNull(t.menu.state().options)
    assert.strictEqual(document.activeElement, t.button)
  })

  test('closed another way while a time had the focus: the focus goes to the button, or the fallback', ({
    assert,
  }) => {
    const t = make()
    t.menu.toggle()
    t.render()
    t.menu.close()
    // The time with the focus leaves with the render.
    t.render()
    assert.strictEqual(document.activeElement, t.button)

    t.menu.toggle()
    t.render()
    t.dropButton()
    t.menu.close()
    t.render()
    assert.strictEqual(document.activeElement, t.row)
  })

  test('closing leaves the focus alone when it is somewhere else', ({ assert }) => {
    const t = make()
    t.menu.toggle()
    t.render()
    t.other.focus()
    t.menu.close()
    t.render()
    assert.strictEqual(document.activeElement, t.other)
  })

  test('focus leaving the item closes the times without taking the focus back', ({ assert }) => {
    const t = make()
    const outside = document.createElement('button')
    document.body.append(outside)
    cleanups.push(() => outside.remove())
    t.menu.toggle()
    t.render()
    // Within the item: stays open.
    t.menu.onFocusOut(focusOut(t.other), t.element)
    assert.isNotNull(t.menu.state().options)
    t.menu.onFocusOut(focusOut(outside), t.element)
    assert.isNull(t.menu.state().options)
    // Not even when the focus fell to the page.
    document.body.focus()
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    t.render()
    assert.notStrictEqual(document.activeElement, t.button)

    // Closed, a focusout does nothing.
    t.menu.onFocusOut(focusOut(outside), t.element)
    assert.isNull(t.menu.state().options)
  })

  test('a window that loses the focus keeps the times', ({ assert }) => {
    const t = make()
    const hasFocus = document.hasFocus
    document.hasFocus = () => false
    cleanups.push(() => (document.hasFocus = hasFocus))
    t.menu.toggle()
    t.render()
    t.menu.onFocusOut(focusOut(null), t.element)
    assert.isNotNull(t.menu.state().options)
    document.hasFocus = () => true
    t.menu.onFocusOut(focusOut(null), t.element)
    assert.isNull(t.menu.state().options)
  })

  test('focus on the row around the item is watched until it leaves the row', ({ assert }) => {
    const t = make()
    const spy = listenerCount(t.row)
    cleanups.push(spy.restore)
    const outside = document.createElement('button')
    document.body.append(outside)
    cleanups.push(() => outside.remove())
    t.menu.toggle()
    t.render()
    t.menu.onFocusOut(focusOut(t.row), t.element)
    assert.isNotNull(t.menu.state().options)
    assert.equal(spy.count('focusout'), 1)
    // A second one watches nothing more.
    t.menu.onFocusOut(focusOut(t.row), t.element)
    assert.equal(spy.count('focusout'), 1)
    t.row.dispatchEvent(focusOut(outside))
    assert.isNull(t.menu.state().options)
    assert.equal(spy.count('focusout'), 0)

    // Closed by another path: the row is not watched any more.
    t.menu.toggle()
    t.render()
    t.menu.onFocusOut(focusOut(t.row), t.element)
    assert.equal(spy.count('focusout'), 1)
    t.menu.close()
    assert.equal(spy.count('focusout'), 0)
  })

  // Fails if times kept open across a remount (Fast Refresh, StrictMode's
  // second pass) are taken for newly opened ones and take the focus.
  test('times still open after a dispose and a render take their place back, not the focus', ({
    assert,
  }) => {
    const t = make()
    const other = make()
    t.menu.toggle()
    t.render()
    t.other.focus()
    t.menu.dispose()
    t.render()
    assert.strictEqual(document.activeElement, t.other)
    // Its place back: another that opens closes it.
    other.menu.toggle()
    other.render()
    assert.isNull(t.menu.state().options)
  })

  test('mount, dispose, mount again leaves no listener behind and holds no place on the page', ({
    assert,
  }) => {
    const t = make()
    const spy = listenerCount(t.row)
    cleanups.push(spy.restore)
    t.menu.toggle()
    t.render()
    t.menu.onFocusOut(focusOut(t.row), t.element)
    assert.equal(spy.count(), 1)
    t.menu.dispose()
    assert.equal(spy.count(), 0)
    // Disposed, it no longer counts as the open one: another opens without closing it.
    const other = make()
    other.menu.toggle()
    other.render()
    assert.isNotNull(t.menu.state().options)
    // Used again after the dispose (a remount): it takes its place back.
    t.render()
    assert.isNull(other.menu.state().options)
    t.menu.dispose()
    t.menu.dispose()
    assert.equal(spy.count(), 0)
  })
})
