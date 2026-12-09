import { test } from '@japa/runner'
import { defineComponent, h, isReadonly } from 'vue'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { toasts } from '../../../src/client/parts/toasts.ts'
import { useCounts, type UseCounts } from '../../../src/client/vue/index.ts'
import { fakeBindings } from '../helpers.ts'
import { ID1, counts as countsOf, prop } from '../inbox_setup.ts'
import { cleanupVue, flush, mountVue } from './harness.ts'

let seen: UseCounts | null = null

const Bell = defineComponent({
  setup() {
    const state = useCounts()
    seen = state
    return () =>
      h(
        'span',
        {
          'data-bell': '',
          'data-signed-out': String(state.signedOut.value),
          'data-ready': String(state.ready.value),
        },
        state.counts.value.unseen > 0 ? String(state.counts.value.unseen) : ''
      )
  },
})

const bell = () => document.querySelector<HTMLElement>('[data-bell]')!

test.group('Vue useCounts', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    seen = null
    getNotificationsClient()?.destroy()
  })

  test('follows the counts part: an arrival updates the badge', async ({ assert }) => {
    const bindings = fakeBindings()
    const client = initNotifications(bindings, { parts: [counts()] })
    mountVue(() => h(Bell))
    assert.equal(bell().dataset.ready, 'false')
    assert.equal(bell().textContent, '')

    bindings.emitPage({ inbox: prop({ counts: countsOf(2, 2, 1) }) })
    await flush()
    assert.equal(bell().dataset.ready, 'true')
    assert.equal(bell().textContent, '2')

    await client.counts!.receive({ event: 'arrived', id: ID1, counts: countsOf(3, 3, 2) })
    await flush()
    assert.equal(bell().textContent, '3')
  })

  test('signedOut once the prop is null', async ({ assert }) => {
    const bindings = fakeBindings()
    const client = initNotifications(bindings, { parts: [counts()] })
    mountVue(() => h(Bell))
    bindings.emitPage({ inbox: prop({ counts: countsOf(2, 2, 1) }) })
    await flush()
    assert.equal(bell().dataset.signedOut, 'false')

    client.counts!.hydrate(null)
    await flush()
    assert.equal(bell().dataset.signedOut, 'true')
    assert.equal(bell().dataset.ready, 'false')
    assert.equal(bell().textContent, '')
  })

  test('the fields are read-only refs', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [counts()] })
    mountVue(() => h(Bell))
    assert.isTrue(isReadonly(seen!.counts))
    assert.isTrue(isReadonly(seen!.signedOut))
    assert.isTrue(isReadonly(seen!.ready))
  })

  test('without the counts part it names the part to add', ({ assert }) => {
    initNotifications(fakeBindings(), { parts: [toasts()] })
    let message: string | null = null
    try {
      mountVue(() => h(Bell)).unmount()
    } catch (error) {
      message = (error as Error).message
    }
    assert.equal(
      message,
      `[adonis-inertia-notifications] useCounts() needs the "counts" part: add counts() from 'adonis-inertia-notifications/client/counts'`
    )
  })
})
