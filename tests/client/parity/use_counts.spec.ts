import { test } from '@japa/runner'
import { act, cleanup, render } from '@testing-library/react'
import { createElement } from 'react'
import { defineComponent, h } from 'vue'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { useCounts as useReactCounts } from '../../../src/client/react/index.ts'
import { useCounts as useVueCounts } from '../../../src/client/vue/index.ts'
import type { InboxCounts } from '../../../src/wire.ts'
import { fakeBindings } from '../helpers.ts'
import { ID1, counts as countsOf, prop } from '../inbox_setup.ts'
import { cleanupVue, flush, mountVue } from '../vue/harness.ts'
import { canonical } from './dom.ts'

/** The badge an app draws from `useCounts()`, the same in both frameworks. */
const badge = (c: InboxCounts, signedOut: boolean, ready: boolean) =>
  [
    'span',
    {
      'data-badge': '',
      'data-signed-out': String(signedOut),
      'data-ready': String(ready),
      'aria-label': `${c.unread} unread`,
    },
    c.unseen > 0 ? String(c.unseen) : '',
  ] as const

function ReactBell() {
  const { counts: c, signedOut, ready } = useReactCounts()
  return createElement(...badge(c, signedOut, ready))
}

const VueBell = defineComponent({
  setup() {
    const { counts: c, signedOut, ready } = useVueCounts()
    return () => h(...badge(c.value, signedOut.value, ready.value))
  },
})

type Side = {
  container: HTMLElement
  act(fn: () => unknown): Promise<void>
}

const sides: Array<{ name: string; mount(): Side }> = [
  {
    name: 'react',
    mount() {
      const { container } = render(createElement(ReactBell))
      return {
        container,
        act: (fn) =>
          act(async () => {
            await fn()
          }),
      }
    },
  },
  {
    name: 'vue',
    mount() {
      const { container } = mountVue(() => h(VueBell))
      return {
        container,
        async act(fn) {
          await fn()
          await flush()
        },
      }
    },
  },
]

test.group('useCounts parity', (group) => {
  group.each.teardown(() => {
    cleanup()
    cleanupVue()
    getNotificationsClient()?.destroy()
  })

  test('both frameworks draw the same badge through a page, an arrival and a logout', async ({
    assert,
  }) => {
    const drawn: string[][] = []
    for (const side of sides) {
      const bindings = fakeBindings()
      const client = initNotifications(bindings, { parts: [counts()] })
      const view = side.mount()
      const snap = () => canonical(view.container.firstElementChild!)
      const steps = [snap()]
      await view.act(() => bindings.emitPage({ inbox: prop({ counts: countsOf(2, 1, 1) }) }))
      steps.push(snap())
      await view.act(() =>
        client.counts!.receive({ event: 'arrived', id: ID1, counts: countsOf(3, 2, 2) })
      )
      steps.push(snap())
      await view.act(() => client.counts!.hydrate(null))
      steps.push(snap())
      drawn.push(steps)
      cleanup()
      cleanupVue()
      client.destroy()
    }
    const [react, vue] = drawn
    assert.include(react[2], '>2</span>')
    assert.include(react[3], 'data-signed-out="true"')
    assert.deepEqual(vue, react)
  })
})
