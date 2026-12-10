import { test } from '@japa/runner'
import { cleanup, render } from '@testing-library/react'
import { createRef, useRef } from 'react'

import { mergeRefs, rootProps, useMergedRef } from '../../../src/client/react/root_props.ts'

test.group('rootProps', (group) => {
  group.each.teardown(() => cleanup())

  test('joins the classes, the app’s last so it wins a Tailwind conflict', ({ assert }) => {
    const props = rootProps({ className: 'p-2 underline' }, { className: 'p-4 flex' })
    assert.equal(props.className, 'flex p-2 underline')
    assert.equal(rootProps({}, { className: 'p-4' }).className, 'p-4')
    assert.equal(rootProps({ className: 'p-2' }, {}).className, 'p-2')
  })

  test('spreads the app’s style over the library’s', ({ assert }) => {
    const props = rootProps(
      { style: { color: 'red', margin: 1 } },
      { style: { color: 'blue', padding: 2 } }
    )
    assert.deepEqual(props.style, { color: 'red', margin: 1, padding: 2 })
    assert.deepEqual(rootProps({ style: { color: 'red' } }, {}).style, { color: 'red' })
  })

  test('runs the app’s handler, then the library’s', ({ assert }) => {
    const calls: string[] = []
    const props = rootProps(
      { onClick: (event: string) => calls.push(`app ${event}`) },
      { onClick: (event: string) => calls.push(`lib ${event}`) }
    )
    ;(props.onClick as (event: string) => void)('e')
    assert.deepEqual(calls, ['app e', 'lib e'])

    const app = () => {}
    const lib = () => {}
    assert.strictEqual(rootProps({ onKeyDown: app }, {}).onKeyDown, app)
    assert.strictEqual(rootProps({}, { onKeyDown: lib }).onKeyDown, lib)
    assert.strictEqual(rootProps({ onKeyDown: app }, { onKeyDown: undefined }).onKeyDown, app)
  })

  test('keeps the library’s other attributes; passes the rest through', ({ assert }) => {
    const props = rootProps(
      { 'role': 'button', 'tabIndex': 3, 'data-inbox': 'x', 'id': 'app', 'data-test': 'x' },
      { 'role': 'group', 'tabIndex': undefined, 'data-inbox': '' }
    )
    assert.equal(props.role, 'group')
    assert.isUndefined(props.tabIndex)
    assert.equal(props['data-inbox'], '')
    assert.equal(props.id, 'app')
    assert.equal(props['data-test'], 'x')
  })

  test('drops the app’s children and inner html', ({ assert }) => {
    const props = rootProps(
      { children: 'x', dangerouslySetInnerHTML: { __html: '<b>x</b>' }, title: 't' },
      {}
    )
    assert.notProperty(props, 'children')
    assert.notProperty(props, 'dangerouslySetInnerHTML')
    assert.equal(props.title, 't')
  })
})

test.group('mergeRefs', (group) => {
  group.each.teardown(() => cleanup())

  test('sets object and callback refs, and clears them', ({ assert }) => {
    const object = createRef<HTMLDivElement>()
    const seen: Array<HTMLDivElement | null> = []
    const view = render(
      <div ref={mergeRefs(object, (el: HTMLDivElement | null) => void seen.push(el))} />
    )
    const element = view.container.firstElementChild
    assert.strictEqual(object.current, element)
    assert.deepEqual(seen, [element])
    view.unmount()
    assert.isNull(object.current)
    assert.deepEqual(seen, [element, null])
  })

  test('runs a callback ref’s cleanup in place of calling it with null', ({ assert }) => {
    const calls: unknown[] = []
    const view = render(
      <div
        ref={mergeRefs<HTMLDivElement>(undefined, (el) => {
          calls.push(el)
          return () => void calls.push('cleanup')
        })}
      />
    )
    const element = view.container.firstElementChild
    view.unmount()
    assert.deepEqual(calls, [element, 'cleanup'])
  })
})

test.group('useMergedRef', (group) => {
  group.each.teardown(() => cleanup())

  test('keeps the merged ref across renders, so React does not attach it again', ({ assert }) => {
    const calls: unknown[] = []
    const appRef = (el: HTMLDivElement | null) => void calls.push(el)
    function Root({ label }: { label: string }) {
      const own = useRef<HTMLDivElement>(null)
      return <div ref={useMergedRef(appRef, own)} title={label} />
    }
    const view = render(<Root label="a" />)
    view.rerender(<Root label="b" />)
    assert.lengthOf(calls, 1)
    assert.equal((view.container.firstElementChild as HTMLElement).title, 'b')
  })
})
