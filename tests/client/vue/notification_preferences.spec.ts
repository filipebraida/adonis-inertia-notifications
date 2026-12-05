// Adapted from inertiaui/notifications (vue/src/NotificationPreferences.vue, usePreferences.ts, usePush.ts behaviour), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'
import { KeepAlive, defineComponent, h, isReadonly, ref, shallowRef } from 'vue'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import type { HttpResponseLike } from '../../../src/client/core/inertia.ts'
import { setPushEnvironment } from '../../../src/client/core/push_store.ts'
import {
  NotificationPreferences,
  NotificationsProvider,
  PushDevices,
  usePreferences,
  usePush,
  type UsePreferences,
  type UsePush,
} from '../../../src/client/vue/index.ts'
import type { PreferencesResponse, PushDevice } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { browser, settings, settle, subscribed } from '../fake_push.ts'
import { fakeBindings, type RecordedRequest } from '../helpers.ts'
import { BASE, ok, prop, tick } from '../inbox_setup.ts'
import { digestTable } from '../react/digest_fixtures.ts'
import { cleanupVue, flush, mountVue } from './harness.ts'

/**
 * What only Vue has: the slots in place of the render props, the
 * composables' refs, `<KeepAlive>`, and an app's attributes. Everything
 * else is in `tests/client/parity/notification_preferences.spec.ts`.
 */

interface Call {
  req: RecordedRequest
  resolve(res: HttpResponseLike): void
}

async function boot(over: Record<string, unknown> = { preferences: true }) {
  const bindings = fakeBindings()
  const calls: Call[] = []
  bindings.respond((req) => {
    if (req.url.startsWith(`${BASE}/preferences`)) {
      return new Promise((resolve) => calls.push({ req, resolve }))
    }
    return ok({ items: [], nextCursor: null, counts: { unread: 0, unseen: 0, at: 1 } })
  })
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  bindings.emitPage({ inbox: prop(over) })
  await flush()
  const answer = async (index: number, res: HttpResponseLike) => {
    calls[index].resolve(res)
    await tick()
    await flush()
  }
  const posts = () => calls.filter(({ req }) => req.method === 'post')
  return { bindings, client, calls, answer, posts }
}

const phone: PushDevice = {
  id: '1',
  browser: 'Safari',
  platform: 'iOS',
  activeAt: '2026-11-20T09:00:00.000Z',
  current: false,
}

test.group('Vue NotificationPreferences', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
    setPushEnvironment(null)
  })

  // Fails if a slot is ignored, or called without the row, group or column it replaces.
  test('the category, group, channel and empty slots replace their parts', async ({ assert }) => {
    const { answer } = await boot()
    const { container } = mountVue(() =>
      h(NotificationPreferences, null, {
        category: (row: { label: string }) =>
          h('b', { 'data-own-category': '' }, row.label.toUpperCase()),
        group: (section: { key: string }) => h('i', `group ${section.key}`),
        channel: (column: { key: string }) => h('u', column.key),
      })
    )
    await flush()
    await answer(0, ok(digestTable({ notificationHours: null })))
    assert.deepEqual(
      [...container.querySelectorAll('thead th')].map((th) =>
        th.innerHTML.replace(/<!--[\s\S]*?-->/g, '')
      ),
      ['Category', '<u>inbox</u>', '<u>mail</u>', 'Frequency']
    )
    assert.equal(
      container.querySelector('[data-inbox-preference-category="billing"] th')!.textContent,
      'BILLING'
    )
    assert.equal(container.querySelector('th[scope="rowgroup"]')!.textContent, 'group social')
  })

  test('the empty slot replaces the text when every category is locked', async ({ assert }) => {
    const { answer } = await boot()
    const { container } = mountVue(() =>
      h(NotificationPreferences, null, { empty: () => h('em', 'Nothing here') })
    )
    await flush()
    await answer(0, ok(digestTable({ allLocked: true, notificationHours: null })))
    assert.equal(
      container
        .querySelector('[data-inbox-preferences-empty]')!
        .innerHTML.replace(/<!--[\s\S]*?-->/g, ''),
      '<em>Nothing here</em>'
    )
  })

  // Fails if an app's class or attributes land elsewhere than the root React gives `className`.
  test('an app’s class and attributes go on the root', async ({ assert }) => {
    const { answer } = await boot()
    const { container } = mountVue(() =>
      h(NotificationPreferences, { 'class': 'my-page', 'data-testid': 'prefs' })
    )
    await flush()
    await answer(0, ok(digestTable()))
    const root = container.querySelector('[data-inbox-preferences]')!
    assert.include(root.className, 'my-page')
    assert.equal(root.getAttribute('data-testid'), 'prefs')
  })

  // Fails if a change of a menu that the store does not take leaves another value shown.
  test('the frequency menu is controlled: a value the store ignores goes back', async ({
    assert,
  }) => {
    const { client, answer } = await boot()
    const { container } = mountVue(() => h(NotificationPreferences))
    await flush()
    await answer(0, ok(digestTable({ notificationHours: null })))
    const menu = container.querySelector<HTMLSelectElement>('[data-inbox-frequency="billing"]')!
    // The store ignores the change (a spy that saves nothing).
    client.preferences.setFrequency = async () => {}
    fireEvent.change(menu, { target: { value: 'weekly' } })
    await flush()
    assert.equal(menu.value, 'daily')
  })

  // Fails if a kept page keeps reading or forgets to load again when it comes back.
  test('KeepAlive: back from the cache, the table loads again', async ({ assert }) => {
    const { calls, answer } = await boot()
    const shown = ref(true)
    const Other = defineComponent({ setup: () => () => h('p', 'other') })
    mountVue(() => h(KeepAlive, null, [shown.value ? h(NotificationPreferences) : h(Other)]))
    await flush()
    await answer(0, ok(digestTable()))
    shown.value = false
    await flush()
    shown.value = true
    await flush()
    assert.lengthOf(
      calls.filter(({ req }) => req.method === 'get'),
      2
    )
  })
})

test.group('Vue usePreferences', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
  })

  /** Mounts a component that keeps what `usePreferences` returns. */
  function own(opts?: Parameters<typeof usePreferences>[0]) {
    const seen = shallowRef<UsePreferences | null>(null)
    const Own = defineComponent({
      setup() {
        seen.value = usePreferences(opts)
        return () => null
      },
    })
    return { seen, Own }
  }

  // Fails if the composable and the component read different stores, or the refs do not follow.
  test('shares the state of the component and saves through the same store', async ({ assert }) => {
    const { calls, answer, posts } = await boot()
    const { seen, Own } = own()
    const { container } = mountVue(() => [h(NotificationPreferences), h(Own)])
    await flush()
    assert.lengthOf(calls, 1)
    const state = seen.value!
    assert.equal(state.status.value, 'loading')
    assert.isTrue(state.enabled.value)
    await answer(0, ok(digestTable()))
    assert.equal(state.status.value, 'ready')
    assert.isFalse(state.reloading.value)
    assert.deepEqual(state.data.value!.categories[0].channels, { inbox: true, mail: true })
    void state.setPreference('billing', 'mail', false)
    await flush()
    assert.equal(
      container
        .querySelector('[data-inbox-preference="billing.mail"]')!
        .getAttribute('aria-checked'),
      'false'
    )
    void state.setChannel('mail', false)
    assert.deepInclude(posts()[1].req, { data: { channels: { mail: false } } })
    void state.setFrequency('billing', 'weekly')
    assert.deepInclude(posts()[2].req, { data: { frequencies: { billing: 'weekly' } } })
    void state.setNotificationHours({ enabled: true })
    assert.deepInclude(posts()[3].req, { data: { notificationHours: { enabled: true } } })
    void state.reload()
    await flush()
    assert.isTrue(state.reloading.value)
    assert.isUndefined(state.invalid.value)
  })

  // Fails if an app can write the store's state through a ref.
  test('the refs are read-only', async ({ assert }) => {
    await boot()
    const { seen, Own } = own()
    mountVue(() => h(Own))
    await flush()
    assert.isTrue(isReadonly(seen.value!.status))
    assert.isTrue(isReadonly(seen.value!.enabled))
  })

  test('while the app has no preferences: not enabled, idle, and no load', async ({ assert }) => {
    const { calls } = await boot({})
    const { seen, Own } = own()
    mountVue(() => h(Own))
    await flush()
    assert.isFalse(seen.value!.enabled.value)
    assert.equal(seen.value!.status.value, 'idle')
    assert.lengthOf(calls, 0)
  })

  // Fails if `initial` given as a getter is not followed (a page prop that changes).
  test('initial as a getter: shown at once, and a new object for a store without a table', async ({
    assert,
  }) => {
    const { bindings, answer } = await boot({ preferences: true, identity: 'user-1' })
    const given = shallowRef<PreferencesResponse | null>(digestTable({ mail: false }))
    const { seen, Own } = own({ initial: () => given.value })
    mountVue(() => h(Own))
    await flush()
    assert.equal(seen.value!.status.value, 'ready')
    assert.isFalse(seen.value!.data.value!.categories[0].channels.mail)
    await answer(0, ok(digestTable()))
    bindings.emitPage({ inbox: prop({ preferences: true, identity: 'user-2' }) })
    await flush()
    assert.equal(seen.value!.status.value, 'loading')
    given.value = digestTable({ frequency: 'weekly' })
    await flush()
    assert.equal(seen.value!.status.value, 'ready')
    assert.equal(seen.value!.data.value!.categories[0].frequency, 'weekly')
  })

  test('the provider’s locale changing reads the table again', async ({ assert }) => {
    const { calls, answer } = await boot()
    const { Own } = own()
    const locale = ref('en')
    mountVue(() =>
      h(
        NotificationsProvider,
        { page: { url: '/', props: { inbox: prop({ preferences: true }) } }, locale: locale.value },
        () => h(Own)
      )
    )
    await flush()
    await answer(0, ok(digestTable()))
    locale.value = 'pt-BR'
    await flush()
    assert.lengthOf(calls, 2)
  })

  test('throws outside a component’s setup', ({ assert }) => {
    assert.throws(() => usePreferences(), /usePreferences\(\) must be called/)
    assert.throws(() => usePush(), /usePush\(\) must be called/)
  })
})

test.group('Vue usePush and PushDevices', (group) => {
  group.each.teardown(() => {
    cleanupVue()
    getNotificationsClient()?.destroy()
    setPushEnvironment(null)
  })

  async function bootPush(devices: PushDevice[] = []) {
    const b = browser()
    setPushEnvironment(b.env)
    const bindings = fakeBindings()
    bindings.respond((req) => {
      if (req.url.endsWith('/push/devices')) return ok({ devices })
      if (req.url.startsWith(`${BASE}/push/`)) return subscribed(req.url.endsWith('/subscribe'))
      return ok({ items: [], nextCursor: null, counts: { unread: 0, unseen: 0, at: 1 } })
    })
    initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
    bindings.emitPage({ inbox: prop({ push: settings(true) }) })
    await settle()
    return { b, bindings }
  }

  // Fails if the composable leaves out the control's state or an action.
  test('usePush: the state, the control’s state and the actions of the same store', async ({
    assert,
  }) => {
    await bootPush()
    const seen = shallowRef<UsePush | null>(null)
    const Own = defineComponent({
      setup() {
        seen.value = usePush()
        return () => null
      },
    })
    mountVue(() => h(Own))
    await flush()
    const push = seen.value!
    assert.isTrue(push.available.value)
    assert.isFalse(push.subscribed.value)
    assert.equal(push.deviceState.value, 'off')
    assert.isTrue(isReadonly(push.deviceState))
    await push.enable()
    await settle()
    await flush()
    assert.isTrue(push.subscribed.value)
    assert.equal(push.deviceState.value, 'on')
    assert.isFunction(push.disable)
    assert.isFunction(push.loadDevices)
    assert.isFunction(push.removeDevice)
  })

  test('PushDevices: an app’s class and attributes go on the section', async ({ assert }) => {
    await bootPush()
    const { container } = mountVue(() =>
      h(PushDevices, { 'class': 'my-push', 'data-testid': 'push' })
    )
    await flush()
    const section = container.querySelector('[data-inbox-push-device]')!
    assert.include(section.className, 'my-push')
    assert.equal(section.getAttribute('data-testid'), 'push')
  })

  // Task 6 review m4: fails if "Active … ago" is computed only when the
  // device list changes: it follows the minute clock (which reads the time
  // again when a hidden page shows).
  test('PushDevices: the devices’ times follow the minute clock', async ({ assert }) => {
    let time = Date.parse('2026-11-20T09:05:00.000Z')
    const original = Date.now
    Date.now = () => time
    const state = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState')
    let hidden = false
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible'),
    })
    try {
      await bootPush([phone])
      const { container } = mountVue(() => h(PushDevices, { locale: 'en' }))
      await flush()
      await settle()
      await flush()
      const active = () =>
        container.querySelector('[data-inbox-push-other-device="1"] time')!.textContent
      const before = active()
      hidden = true
      document.dispatchEvent(new Event('visibilitychange'))
      await flush()
      time += 40 * 60_000
      hidden = false
      document.dispatchEvent(new Event('visibilitychange'))
      await flush()
      assert.notEqual(active(), before)
    } finally {
      Date.now = original
      Reflect.deleteProperty(document, 'visibilityState')
      if (state) Object.defineProperty(Document.prototype, 'visibilityState', state)
    }
  })

  // Task 6 review m5: fails if, back from the cache, the live region tells a
  // change made while the section was away (a React remount says nothing
  // of it either); a change made once back is told.
  test('KeepAlive: back from the cache, a change made while away is not announced', async ({
    assert,
  }) => {
    await bootPush()
    const shown = ref(true)
    const Other = defineComponent({ setup: () => () => h('p', 'other') })
    const { container } = mountVue(() =>
      h(KeepAlive, null, [shown.value ? h(PushDevices) : h(Other)])
    )
    await flush()
    await settle()
    const live = () => container.querySelector('[data-inbox-push-device-announcement]')
    assert.equal(live()!.textContent, '')

    shown.value = false
    await flush()
    // Turned on elsewhere (another component of the page) while away.
    await getNotificationsClient()!.push.enable()
    await settle()
    shown.value = true
    await flush()
    await settle()
    await flush()
    assert.equal(live()!.textContent, '')

    // Back, a change is told again.
    await getNotificationsClient()!.push.disable()
    await settle()
    await flush()
    assert.notEqual(live()!.textContent, '')
  })

  // Fails if a kept section keeps its list stale, or reads the devices while away.
  test('KeepAlive: back from the cache, the devices load again', async ({ assert }) => {
    const { bindings } = await bootPush([phone])
    const shown = ref(true)
    const Other = defineComponent({ setup: () => () => h('p', 'other') })
    const { container } = mountVue(() =>
      h(KeepAlive, null, [shown.value ? h(PushDevices) : h(Other)])
    )
    await flush()
    await settle()
    const reads = () => bindings.requests.filter((r) => r.url.endsWith('/push/devices')).length
    assert.equal(reads(), 1)
    shown.value = false
    await flush()
    shown.value = true
    await flush()
    await settle()
    assert.equal(reads(), 2)
    assert.isNotNull(container.querySelector('[data-inbox-push-other-device="1"]'))
  })
})
