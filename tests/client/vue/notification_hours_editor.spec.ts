// Adapted from inertiaui/notifications (vue/src/NotificationPreferences.vue: the notification hours editor, behaviour), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'
import { KeepAlive, defineComponent, h, ref } from 'vue'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import type { HttpResponseLike } from '../../../src/client/core/inertia.ts'
import { TYPED_SAVE_DELAY_MS } from '../../../src/client/ui/hours_editor.ts'
import { NotificationHoursEditor, NotificationsProvider } from '../../../src/client/vue/index.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, type RecordedRequest } from '../helpers.ts'
import { BASE, ok, prop, tick } from '../inbox_setup.ts'
import { digestTable } from '../react/digest_fixtures.ts'
import { cleanupVue, flush, mountVue } from './harness.ts'

/**
 * What only Vue has: the time fields answer the `input` event (Vue's
 * `@input`, where React's `onChange` is that same event), `<KeepAlive>`,
 * and an app's attributes. Everything else is in
 * `tests/client/parity/notification_hours_editor.spec.ts`.
 */

interface Call {
  req: RecordedRequest
  resolve(res: HttpResponseLike): void
}

async function boot() {
  const bindings = fakeBindings()
  const calls: Call[] = []
  bindings.respond((req) => {
    if (req.url.startsWith(`${BASE}/preferences`)) {
      return new Promise((resolve) => calls.push({ req, resolve }))
    }
    return ok({ items: [], nextCursor: null, counts: { unread: 0, unseen: 0, at: 1 } })
  })
  initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  bindings.emitPage({ inbox: prop({ preferences: true }) })
  await flush()
  const posts = () => calls.filter(({ req }) => req.method === 'post')
  const answer = async (index: number, res: HttpResponseLike) => {
    calls[index].resolve(res)
    await tick()
    await flush()
  }
  return { calls, posts, answer }
}

const page = { url: '/settings', props: { inbox: prop({ preferences: true }) } }

const end = (root: Element, day = 'monday') =>
  root.querySelector<HTMLInputElement>(`[data-inbox-hours-day="${day}"] [data-inbox-hours-end]`)!

test.group('Vue NotificationHoursEditor', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
  })

  // Fails if a time field waits for `change` (sent only on blur by some
  // browsers) instead of reacting to each `input`.
  test('a time field answers input, not change', async ({ assert }) => {
    const { posts, answer } = await boot()
    const { container } = mountVue(() =>
      h(NotificationsProvider, { page }, () => h(NotificationHoursEditor))
    )
    await flush()
    await answer(0, ok(digestTable()))
    const field = end(container)
    field.value = '16:00'
    fireEvent.change(field)
    await tick(TYPED_SAVE_DELAY_MS + 50)
    // A change event alone is no edit: nothing waits, nothing is sent.
    assert.lengthOf(posts(), 0)
    fireEvent.input(field, { target: { value: '16:00' } })
    await flush()
    assert.equal(field.value, '16:00')
    await tick(TYPED_SAVE_DELAY_MS + 50)
    assert.lengthOf(posts(), 1)
    // The change the browser sends after the input adds nothing.
    fireEvent.change(field)
    await tick(TYPED_SAVE_DELAY_MS + 50)
    assert.lengthOf(posts(), 1)
  })

  // Fails if a kept editor still listens to the page while away, or loses what waits.
  test('KeepAlive: leaving sends what waits; away, the page events do nothing', async ({
    assert,
  }) => {
    const { posts, answer } = await boot()
    const shown = ref(true)
    const Other = defineComponent({ setup: () => () => h('p', 'other') })
    const { container } = mountVue(() =>
      h(NotificationsProvider, { page }, () =>
        h(KeepAlive, null, [shown.value ? h(NotificationHoursEditor) : h(Other)])
      )
    )
    await flush()
    await answer(0, ok(digestTable()))
    fireEvent.input(end(container), { target: { value: '16:00' } })
    await flush()
    assert.lengthOf(posts(), 0)
    shown.value = false
    await flush()
    assert.lengthOf(posts(), 1)
    assert.deepEqual((posts()[0].req.data as { notificationHours: unknown }).notificationHours, {
      days: { monday: ['09:00-16:00'] },
    })
    window.dispatchEvent(new window.Event('pagehide'))
    assert.lengthOf(posts(), 1)
    shown.value = true
    await flush()
    assert.isNotNull(container.querySelector('[data-inbox-hours]'))
  })

  test('an app’s class and attributes go on the editor', async ({ assert }) => {
    const { answer } = await boot()
    const { container } = mountVue(() =>
      h(NotificationsProvider, { page }, () =>
        h(NotificationHoursEditor, { 'class': 'my-hours', 'data-testid': 'hours' })
      )
    )
    await flush()
    await answer(0, ok(digestTable()))
    const root = container.querySelector('[data-inbox-hours]')!
    assert.include(root.className, 'my-hours')
    assert.equal(root.getAttribute('data-testid'), 'hours')
  })
})
