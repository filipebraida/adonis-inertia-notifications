// Adapted from inertiaui/notifications (js/overlay.ts behaviour), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import {
  createInboxTooltip,
  focusQuietly,
  holdQuietFocus,
  releaseQuietFocus,
  type InboxTooltipOptions,
} from '../../../src/client/ui/overlay.ts'

type ControllerOptions = Parameters<NonNullable<InboxTooltipOptions['createController']>>[0]

/** A stand-in for the vanilla tooltip controller that records what it was asked to do. */
function fakeControllers() {
  const created: Array<{ calls: string[]; options: ControllerOptions }> = []
  const createController = ((options: ControllerOptions) => {
    const calls: string[] = []
    created.push({ calls, options })
    return {
      native: true,
      isOpen: false,
      mount: () => calls.push('mount'),
      cleanup: () => calls.push('cleanup'),
      hide: async () => void calls.push('hide'),
      onMouseEnter: () => calls.push('enter'),
      onMouseLeave: () => calls.push('leave'),
      onFocusIn: () => calls.push('focusin'),
      onFocusOut: () => calls.push('focusout'),
    }
  }) as NonNullable<InboxTooltipOptions['createController']>
  return { created, createController }
}

const pointer = (pointerType: string) => {
  const event = new MouseEvent('pointerenter')
  Object.defineProperty(event, 'pointerType', { value: pointerType })
  return event as unknown as PointerEvent
}

const focusOn = (target: Element) => {
  const event = new FocusEvent('focusin')
  Object.defineProperty(event, 'target', { value: target })
  return event
}

function setup() {
  const fakes = fakeControllers()
  const reads = { reference: 0, tooltip: 0 }
  const changes: boolean[] = []
  const build = () =>
    createInboxTooltip({
      reference: () => (reads.reference++, null),
      tooltip: () => (reads.tooltip++, null),
      onOpenChange: (open) => changes.push(open),
      createController: fakes.createController,
    })
  return { ...fakes, reads, changes, build }
}

test.group('notification center: tooltip', () => {
  test('creates nothing and touches no element before the first hover or focus', ({ assert }) => {
    const t = setup()
    const tooltip = t.build()
    tooltip.onPointerLeave()
    tooltip.onPointerDown()
    tooltip.onFocusOut(new FocusEvent('focusout'))
    tooltip.mount()
    tooltip.cleanup()
    assert.lengthOf(t.created, 0)
    assert.deepEqual(t.reads, { reference: 0, tooltip: 0 })
  })

  test('a tap shows no tooltip; a mouse or pen hover does', ({ assert }) => {
    const t = setup()
    const tooltip = t.build()
    tooltip.onPointerEnter(pointer('touch'))
    assert.lengthOf(t.created, 0)
    tooltip.onPointerEnter(pointer('mouse'))
    tooltip.onPointerEnter(pointer('pen'))
    assert.lengthOf(t.created, 1)
    tooltip.onPointerLeave()
    tooltip.onPointerDown()
    assert.deepEqual(t.created[0]!.calls, ['enter', 'enter', 'leave', 'hide'])
  })

  test('shows for keyboard focus only (:focus-visible), and survives an engine without it', ({
    assert,
  }) => {
    const t = setup()
    const tooltip = t.build()
    const button = document.createElement('button')
    const matches = button.matches.bind(button)
    let visible = false
    button.matches = ((selector: string) => {
      if (selector === ':focus-visible') {
        if (visible) return true
        throw new DOMException('unknown selector')
      }
      return matches(selector)
    }) as typeof button.matches
    tooltip.onFocusIn(focusOn(button))
    assert.lengthOf(t.created, 0)
    visible = true
    tooltip.onFocusIn(focusOn(button))
    assert.deepEqual(t.created[0]!.calls, ['focusin'])
  })

  // Fails if the focus the component gives back (a menu closing) shows the
  // tooltip, or if the mark outlives it and hides a later keyboard focus.
  test('a focus the component gives back shows no tooltip; the next one does', ({ assert }) => {
    const t = setup()
    const tooltip = t.build()
    const button = document.createElement('button')
    const matches = button.matches.bind(button)
    button.matches = ((selector: string) =>
      selector === ':focus-visible' ? true : matches(selector)) as typeof button.matches
    button.addEventListener('focusin', (event) => tooltip.onFocusIn(event))
    document.body.append(button)
    try {
      holdQuietFocus(button)
      tooltip.onFocusIn(focusOn(button))
      releaseQuietFocus(button)
      focusQuietly(button)
      assert.lengthOf(t.created, 0)
      tooltip.onFocusIn(focusOn(button))
      assert.deepEqual(t.created[0]!.calls, ['focusin'])
      // Nothing to focus: nothing happens.
      focusQuietly(null)
      holdQuietFocus(undefined)
      releaseQuietFocus(null)
    } finally {
      button.remove()
    }
  })

  test('one tooltip shows at a time', ({ assert }) => {
    const t = setup()
    const first = t.build()
    const second = t.build()
    first.onPointerEnter(pointer('mouse'))
    second.onPointerEnter(pointer('mouse'))
    const [a, b] = t.created
    a!.options.onOpenChange!(true)
    b!.options.onOpenChange!(true)
    assert.include(a!.calls, 'hide')
    assert.deepEqual(t.changes, [true, true])
    // Once the second one closes and is cleaned up, opening the first hides nothing.
    b!.options.onOpenChange!(false)
    second.cleanup()
    a!.calls.length = 0
    a!.options.onOpenChange!(true)
    assert.notInclude(a!.calls, 'hide')
    assert.include(b!.calls, 'cleanup')
    first.cleanup()
  })
})
