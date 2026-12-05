// Adapted from inertiaui/notifications (vue/src/Tooltip.vue behaviour), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'
import { KeepAlive, defineComponent, h, ref } from 'vue'

import { Tooltip } from '../../../src/client/vue/index.ts'
import { cleanupVue, flush, mountVue } from './harness.ts'

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

/** The Popover API and `:focus-visible` (as after a key press), which happy-dom lacks. */
async function withPopover(fn: () => Promise<void>) {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>
  const matches = Element.prototype.matches
  proto.showPopover = function () {}
  proto.hidePopover = function () {}
  proto.getAnimations = () => []
  proto.animate = () => ({ finished: Promise.resolve(), cancel() {} })
  Element.prototype.matches = function (this: Element, selector: string) {
    if (selector === ':focus-visible') return this === document.activeElement
    if (selector === ':popover-open') return false
    return matches.call(this, selector)
  } as typeof matches
  try {
    await fn()
  } finally {
    // Unmounted while the stubs are still there: the tooltip cleans up.
    cleanupVue()
    Element.prototype.matches = matches
    delete proto.showPopover
    delete proto.hidePopover
    delete proto.getAnimations
    delete proto.animate
  }
}

const button = (attrs: Record<string, string> = {}) =>
  h('button', { type: 'button', ...attrs }, 'x')

test.group('Vue Tooltip', (group) => {
  group.each.teardown(() => cleanupVue())

  test('without the Popover API, the control gets a title with the shortcut', async ({
    assert,
  }) => {
    const { container } = mountVue(() =>
      h(Tooltip, { text: 'Archive', shortcut: 'E' }, () => button({ 'aria-label': 'Archive' }))
    )
    await flush()
    const control = container.querySelector('button')!
    assert.equal(control.getAttribute('title'), 'Archive (E)')
    const trigger = control.parentElement!
    assert.equal(trigger.tagName, 'SPAN')
    assert.include(trigger.className, 'inline-flex')
  })

  // Final review B m2: fails if a tooltip open when `<KeepAlive>` deactivates
  // it comes back open (`aria-describedby` set, the popover hidden by the move).
  test('under KeepAlive, a deactivated tooltip closes', async ({ assert }) => {
    await withPopover(async () => {
      const shown = ref(true)
      const Other = defineComponent({ setup: () => () => h('p', 'other') })
      const { container } = mountVue(() =>
        h(KeepAlive, null, [
          shown.value
            ? h(Tooltip, { key: 'tip', text: 'Archive' }, () => button({ 'aria-label': 'Bill' }))
            : h(Other, { key: 'other' }),
        ])
      )
      await flush()
      fireEvent.pointerEnter(container.querySelector('button')!.parentElement!, {
        pointerType: 'mouse',
      })
      await tick(350)
      await flush()
      assert.isNotNull(document.querySelector('[role="tooltip"]'))
      shown.value = false
      await flush()
      shown.value = true
      await flush()
      assert.isNull(document.querySelector('[role="tooltip"]'))
      assert.isNull(container.querySelector('button')!.getAttribute('aria-describedby'))
      // And it shows again.
      fireEvent.pointerEnter(container.querySelector('button')!.parentElement!, {
        pointerType: 'mouse',
      })
      await tick(350)
      await flush()
      assert.isNotNull(document.querySelector('[role="tooltip"]'))
    })
  })

  test('with the Popover API, hovering shows the tooltip with its shortcut', async ({ assert }) => {
    await withPopover(async () => {
      const { container } = mountVue(() =>
        h(Tooltip, { text: 'Archive', shortcut: 'E' }, () =>
          button({ 'aria-label': 'Archive: Bill' })
        )
      )
      await flush()
      const control = container.querySelector('button')!
      assert.isNull(control.getAttribute('title'))
      fireEvent.pointerEnter(control.parentElement!, { pointerType: 'mouse' })
      await tick(350)
      await flush()
      const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')!
      assert.isNotNull(tooltip)
      assert.equal(tooltip.getAttribute('popover'), 'manual')
      assert.isTrue(tooltip.hasAttribute('data-inbox-tooltip'))
      assert.equal(tooltip.textContent, 'ArchiveE')
      assert.equal(tooltip.querySelector('kbd')?.textContent, 'E')
      // The control's name already says it: not described by the tooltip.
      assert.isNull(control.getAttribute('aria-describedby'))
    })
  })

  test('a control whose name lacks the text is described by the tooltip on keyboard focus', async ({
    assert,
  }) => {
    await withPopover(async () => {
      const { container } = mountVue(() =>
        h(Tooltip, { text: 'Archive' }, () => button({ 'aria-describedby': 'own' }))
      )
      await flush()
      const control = container.querySelector('button')!
      control.focus()
      fireEvent.focusIn(control)
      await tick(350)
      await flush()
      const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')!
      assert.isNotNull(tooltip)
      assert.equal(control.getAttribute('aria-describedby'), `own ${tooltip.id}`)
      control.blur()
      fireEvent.focusOut(control, { relatedTarget: document.body })
      await tick(200)
      await flush()
      assert.isNull(document.querySelector('[role="tooltip"]'))
      assert.equal(control.getAttribute('aria-describedby'), 'own')
    })
  })
})
