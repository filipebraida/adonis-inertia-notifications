import { test } from '@japa/runner'
import { defineComponent, h, ref, shallowRef } from 'vue'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import { useSeenTracking } from '../../../src/client/vue/inbox_list.ts'
import type { InboxItem } from '../../../src/wire.ts'
import { fakeBindings } from '../helpers.ts'
import { ID1, ID2, item, prop } from '../inbox_setup.ts'
import { cleanupVue, flush, mountVue } from './harness.ts'

/** The rows every observer watches now. */
const observed = new Set<Element>()

class FakeObserver {
  watching = new Set<Element>()
  observe(el: Element) {
    this.watching.add(el)
    observed.add(el)
  }
  unobserve(el: Element) {
    this.watching.delete(el)
    observed.delete(el)
  }
  disconnect() {
    this.watching.forEach((el) => observed.delete(el))
    this.watching.clear()
  }
  takeRecords() {
    return []
  }
}

test.group('Vue useSeenTracking', (group) => {
  let restore = () => {}
  group.each.setup(() => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'IntersectionObserver')
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      value: FakeObserver,
      configurable: true,
      writable: true,
    })
    observed.clear()
    restore = () => {
      if (original) Object.defineProperty(globalThis, 'IntersectionObserver', original)
      else Reflect.deleteProperty(globalThis, 'IntersectionObserver')
    }
  })
  group.each.teardown(() => {
    try {
      cleanupVue()
    } finally {
      getNotificationsClient()?.destroy()
      restore()
    }
  })

  // Review m2 of Task 4: fails if a row that was out of the document when the rows were
  // reconciled (a page under KeepAlive, a host taken out with its dialog) is forgotten
  // for good: back in the document, the next tracker must watch it.
  test('a row out of the document at a reconcile is watched again once back', async ({
    assert,
  }) => {
    const bindings = fakeBindings()
    const client = initCore(bindings, { crossTab: false })
    bindings.emitPage({ inbox: prop() })
    const items = shallowRef<InboxItem[]>([item(ID1)])
    const active = ref(false)
    const Rows = defineComponent({
      setup() {
        const itemRef = useSeenTracking(
          () => client.inbox,
          () => null,
          () => active.value
        )
        return () =>
          h(
            'ul',
            items.value.map((it) =>
              h('li', { 'key': it.id, 'ref': itemRef(it), 'data-inbox-id': it.id })
            )
          )
      },
    })
    const run = mountVue(() => h(Rows))
    await flush()
    // The tracker runs while active (an open panel, a page on screen).
    active.value = true
    await flush()
    const first = run.container.querySelector(`[data-inbox-id="${ID1}"]`)!
    assert.isTrue(observed.has(first))

    // Out of the document while a new row comes in: the rows are reconciled then.
    run.container.remove()
    items.value = [item(ID1), item(ID2)]
    await flush()
    document.body.append(run.container)
    // The tracker starts again (an activation, a panel opened again).
    active.value = false
    await flush()
    active.value = true
    await flush()
    assert.isTrue(observed.has(first))
    assert.isTrue(observed.has(run.container.querySelector(`[data-inbox-id="${ID2}"]`)!))
  })

  test('a row that unmounted is let go', async ({ assert }) => {
    const bindings = fakeBindings()
    const client = initCore(bindings, { crossTab: false })
    bindings.emitPage({ inbox: prop() })
    const items = shallowRef<InboxItem[]>([item(ID1), item(ID2)])
    const active = ref(false)
    const Rows = defineComponent({
      setup() {
        const itemRef = useSeenTracking(
          () => client.inbox,
          () => null,
          () => active.value
        )
        return () =>
          h(
            'ul',
            items.value.map((it) =>
              h('li', { 'key': it.id, 'ref': itemRef(it), 'data-inbox-id': it.id })
            )
          )
      },
    })
    const run = mountVue(() => h(Rows))
    await flush()
    active.value = true
    await flush()
    const second = run.container.querySelector(`[data-inbox-id="${ID2}"]`)!
    assert.isTrue(observed.has(second))
    items.value = [item(ID1)]
    await flush()
    assert.isFalse(observed.has(second))
    assert.equal(observed.size, 1)
  })
})
