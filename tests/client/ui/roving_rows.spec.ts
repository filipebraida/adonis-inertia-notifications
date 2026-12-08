import { test } from '@japa/runner'

import { rovingRows } from '../../../src/client/ui/roving_rows.ts'

const realSetTimeout = globalThis.setTimeout
const tick = (ms = 0) => new Promise((resolve) => realSetTimeout(resolve, ms))

const cleanups: Array<() => void> = []

/** A row like the built-in one: the `li` and its controls. */
function row(id: string) {
  const li = document.createElement('li')
  li.setAttribute('data-inbox-item', '')
  li.setAttribute('data-inbox-id', id)
  li.tabIndex = 0
  const link = document.createElement('a')
  link.href = `/n/${id}`
  const button = document.createElement('button')
  li.append(link, button)
  return li
}

function setup(ids = ['a', 'b', 'c']) {
  const root = document.createElement('div')
  const list = document.createElement('ul')
  list.append(...ids.map(row))
  const after = document.createElement('button')
  root.append(list, after)
  document.body.append(root)
  const stop = rovingRows(root)
  cleanups.push(() => {
    stop()
    root.remove()
  })
  const item = (id: string) => root.querySelector<HTMLElement>(`[data-inbox-id="${id}"]`)!
  /** The tab stops in document order, as `[id, tag]` of their row. */
  const stops = () =>
    Array.from(root.querySelectorAll<HTMLElement>('li, a, button'))
      // happy-dom reports -1 for a button without the attribute: read the attribute.
      .filter((el) => {
        const value = el.getAttribute('tabindex')
        return value === null ? el.tagName !== 'LI' : Number(value) >= 0
      })
      .map((el) =>
        el === after
          ? 'after'
          : `${el.closest<HTMLElement>('[data-inbox-item]')!.dataset.inboxId} ${el.tagName.toLowerCase()}`
      )
  return { root, list, after, item, stops, stop }
}

test.group('rovingRows', (group) => {
  group.each.teardown(() => {
    for (const fn of cleanups.splice(0)) fn()
  })

  test('only the first row is in the tab order, with its controls', ({ assert }) => {
    const t = setup()
    assert.deepEqual(t.stops(), ['a li', 'a a', 'a button', 'after'])
  })

  test('focusing a row, or a control in it, puts that row in the tab order', ({ assert }) => {
    const t = setup()
    t.item('b').focus()
    assert.deepEqual(t.stops(), ['b li', 'b a', 'b button', 'after'])
    t.item('c').querySelector('button')!.focus()
    assert.deepEqual(t.stops(), ['c li', 'c a', 'c button', 'after'])
  })

  test('a row rendered later stays out of the tab order', async ({ assert }) => {
    const t = setup(['a'])
    t.list.append(row('b'))
    await tick()
    assert.deepEqual(t.stops(), ['a li', 'a a', 'a button', 'after'])
  })

  test('a control added to the active row joins it; one added elsewhere does not', async ({
    assert,
  }) => {
    const t = setup(['a', 'b'])
    t.item('a').append(document.createElement('button'))
    t.item('b').append(document.createElement('button'))
    await tick()
    assert.deepEqual(t.stops(), ['a li', 'a a', 'a button', 'a button', 'after'])
  })

  test('the active row leaving hands its place to the row now in it', async ({ assert }) => {
    const t = setup()
    t.item('b').focus()
    t.item('b').remove()
    await tick()
    assert.deepEqual(t.stops(), ['c li', 'c a', 'c button', 'after'])
    t.item('c').remove()
    await tick()
    assert.deepEqual(t.stops(), ['a li', 'a a', 'a button', 'after'])
  })

  test('the row rendered anew under the same id keeps its place', async ({ assert }) => {
    const t = setup()
    t.item('b').focus()
    t.item('b').replaceWith(row('b'))
    await tick()
    assert.deepEqual(t.stops(), ['b li', 'b a', 'b button', 'after'])
  })

  test('a control that was out of the tab order on its own stays out', ({ assert }) => {
    const t = setup(['a', 'b'])
    const own = document.createElement('button')
    own.setAttribute('tabindex', '-1')
    t.item('b').append(own)
    t.item('b').focus()
    assert.equal(own.getAttribute('tabindex'), '-1')
    t.item('a').focus()
    t.item('b').focus()
    assert.equal(own.getAttribute('tabindex'), '-1')
    assert.deepEqual(t.stops(), ['b li', 'b a', 'b button', 'after'])
  })

  test("a group's inner rows are rows of their own", ({ assert }) => {
    const t = setup(['a'])
    const toggle = document.createElement('button')
    const inner = document.createElement('ul')
    inner.append(row('a2'))
    t.item('a').append(toggle, inner)
    t.stop()
    const stop = rovingRows(t.root)
    cleanups.push(stop)
    assert.deepEqual(t.stops(), ['a li', 'a a', 'a button', 'a button', 'after'])
    t.item('a2').focus()
    assert.deepEqual(t.stops(), ['a2 li', 'a2 a', 'a2 button', 'after'])
  })

  test('stopping gives every row and control its tab stop back', ({ assert }) => {
    const t = setup()
    t.stop()
    assert.deepEqual(t.stops(), [
      'a li',
      'a a',
      'a button',
      'b li',
      'b a',
      'b button',
      'c li',
      'c a',
      'c button',
      'after',
    ])
  })
})
