import { test } from '@japa/runner'

import type { NotificationHoursChange } from '../../../src/client/core/preferences_store.ts'
import {
  TYPED_SAVE_DELAY_MS,
  createHoursEditor,
  hoursFieldIds,
  standaloneHoursEditors,
} from '../../../src/client/ui/hours_editor.ts'
import { addRange, setRange, type HoursDays } from '../../../src/client/ui/notification_hours.ts'
import { week } from '../react/digest_fixtures.ts'

/** Timers run by hand: `run()` fires every armed one. */
function fakeTimers() {
  const armed = new Map<number, { fn: () => void; ms: number }>()
  let next = 1
  return {
    armed,
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const handle = next++
        armed.set(handle, { fn, ms })
        return handle
      },
      clearTimeout: (handle: unknown) => void armed.delete(handle as number),
    },
    run() {
      for (const [handle, { fn }] of [...armed]) {
        armed.delete(handle)
        fn()
      }
    },
  }
}

/**
 * An editor over a store held here: `store` is what the store saved (and
 * what `saved(day)` reads); each save waits for the test (`answer`).
 */
function setup(initial: HoursDays = week()) {
  const fake = fakeTimers()
  const sent: NotificationHoursChange[] = []
  const pending: Array<(store?: Partial<HoursDays>) => Promise<void>> = []
  const state = { store: initial }
  const editor = createHoursEditor({
    save: (change) =>
      new Promise<void>((resolve) => {
        sent.push(change)
        pending.push(async (next) => {
          if (next) state.store = { ...state.store, ...next }
          resolve()
          await Promise.resolve()
          await Promise.resolve()
        })
      }),
    saved: (day) => state.store[day],
    timers: fake.timers,
  })
  let changes = 0
  editor.subscribe(() => changes++)
  return { editor, fake, sent, pending, state, changes: () => changes }
}

/** A day's element with its controls, for the focus after an add or a remove. */
function dayElement(ranges: number, opts: { add?: boolean } = {}) {
  const root = document.createElement('div')
  const day = document.createElement('div')
  day.setAttribute('data-inbox-hours-day', 'monday')
  const toggle = document.createElement('button')
  toggle.setAttribute('data-inbox-hours-day-switch', '')
  day.append(toggle)
  for (let index = 0; index < ranges; index++) {
    const start = document.createElement('input')
    start.setAttribute('data-inbox-hours-start', '')
    day.append(start)
    if (ranges > 1) {
      const remove = document.createElement('button')
      remove.setAttribute('data-inbox-hours-remove', '')
      day.append(remove)
    }
  }
  if (opts.add !== false && ranges > 0) {
    const add = document.createElement('button')
    add.setAttribute('data-inbox-hours-add', '')
    day.append(add)
  }
  root.append(day)
  document.body.append(root)
  return { root, day, toggle }
}

test.group('createHoursEditor', (group) => {
  group.each.teardown(() => {
    document.body.innerHTML = ''
  })

  test('the delay is 500 ms', ({ assert }) => {
    assert.equal(TYPED_SAVE_DELAY_MS, 500)
  })

  // Fails if a typed time is sent at once, or each value on the way is sent.
  test('a typed time shows at once and is saved once the user pauses', ({ assert }) => {
    const { editor, fake, sent, changes } = setup()
    const days = editor.days(week())
    editor.edit('monday', setRange(days, 'monday', 0, { end: '01:00' }), true)
    editor.edit('monday', setRange(editor.days(week()), 'monday', 0, { end: '17:30' }), true)
    assert.deepEqual(editor.days(week()).monday, ['09:00-17:30'])
    assert.lengthOf(sent, 0)
    assert.isAbove(changes(), 0)
    assert.equal([...fake.armed.values()][0].ms, TYPED_SAVE_DELAY_MS)
    assert.equal(fake.armed.size, 1)
    fake.run()
    assert.deepEqual(sent, [{ days: { monday: ['09:00-17:30'] } }])
  })

  // Fails if a change from a button waits, or keeps a draft.
  test('a change from a button is saved at once', ({ assert }) => {
    const { editor, sent, fake } = setup()
    editor.edit('monday', addRange(editor.days(week()), 'monday'), false)
    assert.deepEqual(sent, [{ days: { monday: ['09:00-17:00', '18:00-19:00'] } }])
    assert.equal(fake.armed.size, 0)
    // No draft: the store's ranges show.
    assert.deepEqual(editor.days(week()).monday, ['09:00-17:00'])
  })

  // Fails if the same week is treated as a change.
  test('the same week changes nothing', ({ assert }) => {
    const { editor, sent, changes } = setup()
    const days = editor.days(week())
    editor.edit('monday', days, false)
    assert.lengthOf(sent, 0)
    assert.equal(changes(), 0)
  })

  // Fails if an invalid range is sent, or a valid one on the way to it.
  test('a typed range that ends invalid is kept as typed and never sent', ({ assert }) => {
    const { editor, sent, fake } = setup()
    editor.edit('monday', setRange(editor.days(week()), 'monday', 0, { end: '16:00' }), true)
    editor.edit('monday', setRange(editor.days(week()), 'monday', 0, { end: '' }), true)
    fake.run()
    assert.lengthOf(sent, 0)
    assert.deepEqual(editor.days(week()).monday, ['09:00-'])
  })

  // Fails if leaving the day loses what waits, or moving within it sends it.
  test('the focus leaving the day sends what waits, once; within the day it keeps waiting', ({
    assert,
  }) => {
    const { editor, sent, fake } = setup()
    const { day, toggle } = dayElement(1)
    const other = document.createElement('button')
    document.body.append(other)
    editor.edit('monday', setRange(editor.days(week()), 'monday', 0, { end: '18:00' }), true)
    editor.leaveDay('monday', day, toggle)
    assert.lengthOf(sent, 0)
    editor.leaveDay('monday', day, other)
    assert.deepEqual(sent, [{ days: { monday: ['09:00-18:00'] } }])
    fake.run()
    assert.lengthOf(sent, 1)
  })

  // Fails if the window losing the focus (alt-tab) counts as leaving the day.
  test('the window losing the focus is not leaving the day', ({ assert, cleanup }) => {
    const { editor, sent } = setup()
    const { day } = dayElement(1)
    editor.edit('monday', setRange(editor.days(week()), 'monday', 0, { end: '18:00' }), true)
    const hasFocus = document.hasFocus
    document.hasFocus = () => false
    cleanup(() => {
      document.hasFocus = hasFocus
    })
    editor.leaveDay('monday', day, null)
    assert.lengthOf(sent, 0)
    document.hasFocus = () => true
    editor.leaveDay('monday', day, null)
    assert.lengthOf(sent, 1)
  })

  // Fails if the typed order outlives the focus leaving the day.
  test('a valid draft goes when the focus leaves the day; an invalid one stays', ({ assert }) => {
    const { editor, state } = setup(week({ monday: ['09:00-12:00', '13:00-17:00'] }))
    const { day } = dayElement(2)
    const other = document.createElement('button')
    document.body.append(other)
    editor.edit('monday', setRange(editor.days(state.store), 'monday', 1, { start: '08:00' }), true)
    assert.deepEqual(editor.days(state.store).monday, ['09:00-12:00', '08:00-17:00'])
    editor.leaveDay('monday', day, other)
    // The store (here unchanged) shows again.
    assert.deepEqual(editor.days(state.store).monday, ['09:00-12:00', '13:00-17:00'])

    editor.edit('monday', setRange(editor.days(state.store), 'monday', 0, { end: '' }), true)
    editor.leaveDay('monday', day, other)
    assert.deepEqual(editor.days(state.store).monday, ['09:00-', '13:00-17:00'])
  })

  // Fails if a draft the store moved away from (a refusal, a reload) keeps showing.
  test('a valid draft the store no longer holds is stale: the store shows', async ({ assert }) => {
    const { editor, fake, pending, state } = setup()
    editor.edit('monday', setRange(editor.days(state.store), 'monday', 0, { end: '18:00' }), true)
    // Still waiting: not stale.
    assert.deepEqual(editor.days(state.store).monday, ['09:00-18:00'])
    fake.run()
    // Sent, and the store kept its own (a refusal).
    await pending[0]()
    assert.deepEqual(editor.days(state.store).monday, ['09:00-17:00'])
    // Gone for good: the store holding those ranges later shows no draft.
    state.store = { ...state.store, monday: ['10:00-11:00'] }
    assert.deepEqual(editor.days(state.store).monday, ['10:00-11:00'])
  })

  // Fails if a refused or failed save goes back silently, or a reload is said to have failed.
  test('a save the store put back is said by its day until the day changes', async ({ assert }) => {
    const { editor, fake, pending, state } = setup()
    editor.edit('monday', setRange(editor.days(state.store), 'monday', 0, { end: '18:00' }), true)
    fake.run()
    await pending[0]()
    assert.isTrue(editor.reverted('monday'))
    assert.isFalse(editor.reverted('tuesday'))
    editor.edit('monday', setRange(editor.days(state.store), 'monday', 0, { end: '19:00' }), true)
    assert.isFalse(editor.reverted('monday'))
    fake.run()
    // Saved this time.
    await pending[1]({ monday: ['09:00-19:00'] })
    assert.isFalse(editor.reverted('monday'))
  })

  // Fails if an older save's answer speaks for the day after a newer one was sent.
  test('only the newest save of a day counts', async ({ assert }) => {
    const { editor, pending, state, sent } = setup()
    editor.edit('saturday', { ...editor.days(state.store), saturday: ['09:00-17:00'] }, false)
    editor.edit('saturday', { ...editor.days(state.store), saturday: ['10:00-17:00'] }, false)
    assert.lengthOf(sent, 2)
    await pending[0]()
    assert.isFalse(editor.reverted('saturday'))
    await pending[1]()
    assert.isTrue(editor.reverted('saturday'))
  })

  // Fails if leaving the page (pagehide, a hidden tab) or unmounting loses what waits.
  test('listen: pagehide and a hidden page send what waits; stopping sends it too', ({
    assert,
  }) => {
    const { editor, sent, fake } = setup()
    const stop = editor.listen(window)
    editor.edit('monday', setRange(editor.days(week()), 'monday', 0, { end: '16:00' }), true)
    window.dispatchEvent(new window.Event('pagehide'))
    assert.lengthOf(sent, 1)
    editor.edit('monday', setRange(editor.days(week()), 'monday', 0, { end: '15:00' }), true)
    document.dispatchEvent(new window.Event('visibilitychange'))
    // Visible: nothing.
    assert.lengthOf(sent, 1)
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    try {
      document.dispatchEvent(new window.Event('visibilitychange'))
    } finally {
      delete (document as unknown as { visibilityState?: string }).visibilityState
    }
    assert.lengthOf(sent, 2)
    assert.equal(fake.armed.size, 0)

    editor.edit('monday', setRange(editor.days(week()), 'monday', 0, { end: '14:00' }), true)
    stop()
    assert.deepEqual(sent.at(-1), { days: { monday: ['09:00-14:00'] } })
    // Not listening any more.
    editor.edit('monday', setRange(editor.days(week()), 'monday', 0, { end: '13:00' }), true)
    window.dispatchEvent(new window.Event('pagehide'))
    assert.lengthOf(sent, 3)
  })

  // Fails if the focus after adding a range is not on its start.
  test('after adding: the focus on the new range’s start', ({ assert }) => {
    const { editor } = setup()
    editor.add('monday', 0, addRange(editor.days(week()), 'monday'))
    const { root } = dayElement(2)
    editor.afterRender(root)
    assert.strictEqual(document.activeElement, root.querySelectorAll('[data-inbox-hours-start]')[1])
    // Once: a later render moves nothing.
    ;(root.querySelector('[data-inbox-hours-day-switch]') as HTMLElement).focus()
    editor.afterRender(root)
    assert.isTrue(document.activeElement!.hasAttribute('data-inbox-hours-day-switch'))
  })

  // Fails if the focus after a removal falls to the page.
  test('after removing: the remove in its place, else the add, else the day switch', ({
    assert,
  }) => {
    const { editor } = setup(week({ monday: ['08:00-09:00', '10:00-11:00', '12:00-13:00'] }))
    const at = (ranges: number, index: number, opts?: { add?: boolean }) => {
      document.body.innerHTML = ''
      editor.remove(
        'monday',
        index,
        editor.days(week({ monday: ['08:00-09:00', '10:00-11:00', '12:00-13:00'] }))
      )
      const { root } = dayElement(ranges, opts)
      editor.afterRender(root)
      return document.activeElement
    }
    const middle = at(2, 1)
    assert.isTrue(middle!.hasAttribute('data-inbox-hours-remove'))
    assert.strictEqual(middle, document.querySelectorAll('[data-inbox-hours-remove]')[1])
    const last = at(2, 2)
    assert.strictEqual(last, document.querySelectorAll('[data-inbox-hours-remove]')[1])
    assert.isTrue(at(1, 1)!.hasAttribute('data-inbox-hours-add'))
    assert.isTrue(at(0, 0)!.hasAttribute('data-inbox-hours-day-switch'))
  })

  // Fails if the subscribers are not told of a change, or the version is not a change signal.
  test('an external store: the version changes with what shows', ({ assert }) => {
    const { editor } = setup()
    const before = editor.getSnapshot()
    assert.equal(editor.getServerSnapshot(), before)
    editor.edit('monday', setRange(editor.days(week()), 'monday', 0, { end: '18:00' }), true)
    assert.notEqual(editor.getSnapshot(), before)
    // Reading what shows changes nothing.
    const now = editor.getSnapshot()
    editor.days(week())
    assert.equal(editor.getSnapshot(), now)
  })
})

test.group('hoursFieldIds', () => {
  test('the ids of the editor and of its days', ({ assert }) => {
    const ids = hoursFieldIds('b')
    assert.equal(ids.title, 'b-title')
    assert.equal(ids.description, 'b-description')
    assert.equal(ids.enableReason, 'b-enable-reason')
    assert.equal(ids.error, 'b-error')
    assert.equal(ids.zoneError, 'b-zone-error')
    assert.equal(ids.offNote, 'b-off-note')
    const monday = ids.day('monday')
    assert.equal(monday.name, 'b-monday-name')
    assert.equal(monday.error, 'b-monday-error')
    assert.equal(monday.turnOff, 'b-monday-turn-off')
    assert.equal(monday.addReason, 'b-monday-add-reason')
    assert.equal(monday.endText(1), 'b-monday-1-end-text')
  })
})

test.group('standaloneHoursEditors', () => {
  // Fails if a table cannot tell a standalone editor shows elsewhere on the page.
  test('counts the standalone editors that show; false on the server', ({ assert }) => {
    let told = 0
    const stop = standaloneHoursEditors.subscribe(() => told++)
    assert.isFalse(standaloneHoursEditors.getSnapshot())
    assert.isFalse(standaloneHoursEditors.getServerSnapshot())
    const a = standaloneHoursEditors.show()
    const b = standaloneHoursEditors.show()
    assert.isTrue(standaloneHoursEditors.getSnapshot())
    a()
    assert.isTrue(standaloneHoursEditors.getSnapshot())
    b()
    assert.isFalse(standaloneHoursEditors.getSnapshot())
    assert.equal(told, 4)
    stop()
  })
})
