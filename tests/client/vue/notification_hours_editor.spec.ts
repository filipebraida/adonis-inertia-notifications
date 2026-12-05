// Adapted from inertiaui/notifications (vue/src/NotificationPreferences.vue: the notification hours editor, behaviour), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'
import { KeepAlive, defineComponent, h, ref, shallowRef } from 'vue'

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
import { digestTable, hours } from '../react/digest_fixtures.ts'
import { cleanupVue, flush, mountVue } from './harness.ts'

/**
 * What only Vue has: the time fields answer the `input` event, and
 * `change` only with another value than the one shown (React's `onChange`
 * takes both, deduplicated), `<KeepAlive>`,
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

  // Task 6 review m2 (was "answers input, not change"): fails if a time
  // field waits for `change` instead of reacting to each `input`, if a lone
  // `change` with another value (a picker that commits that way) is no
  // edit, or if a `change` with the value shown sends or waits again.
  test('a time field answers input, and change only with another value', async ({ assert }) => {
    const { posts, answer } = await boot()
    const { container } = mountVue(() =>
      h(NotificationsProvider, { page }, () => h(NotificationHoursEditor))
    )
    await flush()
    await answer(0, ok(digestTable()))
    const field = end(container)
    // The value shown, in a change event: nothing to edit.
    fireEvent.change(field)
    await tick(TYPED_SAVE_DELAY_MS + 50)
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
    await answer(1, ok(digestTable({ notificationHours: hours({ monday: ['09:00-16:00'] }) })))

    // A lone change with another value is an edit, saved after the pause.
    fireEvent.change(field, { target: { value: '15:00' } })
    await flush()
    assert.equal(field.value, '15:00')
    await tick(TYPED_SAVE_DELAY_MS + 50)
    assert.lengthOf(posts(), 2)
    assert.deepEqual((posts()[1].req.data as { notificationHours: unknown }).notificationHours, {
      days: { monday: ['09:00-15:00'] },
    })
  }).timeout(8000)

  // Fails if a kept editor still listens to the page while away (Task 6
  // review m3: the listeners themselves are checked, since deactivating
  // already sent what waited), or loses what waits.
  test('KeepAlive: leaving sends what waits; away, the editor does not listen to the page', async ({
    assert,
  }) => {
    const { posts, answer } = await boot()
    // Every page listener added and not removed yet.
    const live = new Set<unknown>()
    const spy = (target: EventTarget) => {
      const add = target.addEventListener.bind(target)
      const remove = target.removeEventListener.bind(target)
      target.addEventListener = (type: string, fn: any, options?: any) => {
        if (type === 'pagehide' || type === 'visibilitychange') live.add(fn)
        add(type, fn, options)
      }
      target.removeEventListener = (type: string, fn: any, options?: any) => {
        if (type === 'pagehide' || type === 'visibilitychange') live.delete(fn)
        remove(type, fn, options)
      }
      return () => {
        target.addEventListener = add
        target.removeEventListener = remove
      }
    }
    const restore = [spy(window), spy(document)]
    try {
      const shown = ref(true)
      const Other = defineComponent({ setup: () => () => h('p', 'other') })
      const { container } = mountVue(() =>
        h(NotificationsProvider, { page }, () =>
          h(KeepAlive, null, [shown.value ? h(NotificationHoursEditor) : h(Other)])
        )
      )
      await flush()
      await answer(0, ok(digestTable()))
      assert.equal(live.size, 2)
      fireEvent.input(end(container), { target: { value: '16:00' } })
      await flush()
      assert.lengthOf(posts(), 0)
      shown.value = false
      await flush()
      assert.lengthOf(posts(), 1)
      assert.deepEqual((posts()[0].req.data as { notificationHours: unknown }).notificationHours, {
        days: { monday: ['09:00-16:00'] },
      })
      // Away: neither the pagehide nor the visibilitychange listener is left.
      assert.equal(live.size, 0)
      shown.value = true
      await flush()
      assert.isNotNull(container.querySelector('[data-inbox-hours]'))
      assert.equal(live.size, 2)
    } finally {
      for (const undo of restore) undo()
    }
  })

  // Task 6 review (the twin of React's m1): fails if, after a hot reload
  // (the old client destroyed, a new one started in the same task), a save
  // the server answered with the day put back is judged against the old
  // client's store, reset by its destroy(), and nothing is said.
  test('after a hot reload, a save put back says it was not saved', async ({ assert }) => {
    await boot()
    const initial = shallowRef(digestTable())
    const { container } = mountVue(() =>
      h(NotificationsProvider, { page }, () =>
        h(NotificationHoursEditor, { initial: initial.value })
      )
    )
    await flush()
    const before = container.querySelector('[data-inbox-hours]')
    assert.isNotNull(before)

    // In one task, as the app entry running again does: destroy, the page's
    // props again (a new object), and the new client (boot() starts it
    // before its first await).
    getNotificationsClient()!.destroy()
    initial.value = digestTable()
    const second = await boot()
    assert.strictEqual(container.querySelector('[data-inbox-hours]'), before)

    const day = () => container.querySelector('[data-inbox-hours-day="saturday"]')!
    fireEvent.click(day().querySelector('[data-inbox-hours-day-switch]')!)
    await flush()
    const post = second.calls.findIndex(({ req }) => req.method === 'post')
    assert.isAtLeast(post, 0)
    // Answered, but the server kept Saturday as it was.
    await second.answer(post, ok(digestTable()))
    assert.equal(
      day().querySelector('[data-inbox-hours-day-error]')?.textContent,
      'Your notification hours could not be saved.'
    )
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
