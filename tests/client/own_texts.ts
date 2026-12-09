import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../src/client/core/init.ts'
import { setPushEnvironment } from '../../src/client/core/push_store.ts'
import { counts } from '../../src/client/parts/counts.ts'
import { item as itemPart } from '../../src/client/parts/item.ts'
import { push } from '../../src/client/parts/push.ts'
import { toasts } from '../../src/client/parts/toasts.ts'
import { groupItems } from '../../src/client/ui/inbox_item.ts'
import { resetTranslations } from '../../src/client/ui/translations.ts'
import type { PushDevice } from '../../src/wire.ts'
import { browser, settings, settle, subscribed } from './fake_push.ts'
import { fakeBindings } from './helpers.ts'
import { ID1, ID2, item, ok, prop } from './inbox_setup.ts'
import { cleanupFrameworks, type Framework } from './parity/driver.ts'
import { digestTable } from './react/digest_fixtures.ts'

/**
 * Each component registers the default texts it shows: rendered with
 * nothing else registered, no translation key reaches the markup. Data
 * attributes and classes use hyphens, so they never match.
 */
const RAW_KEY = /(?<![-\w])(inbox|toast|toaster|error_toast)_[a-z_]+/

const NOW = Date.parse('2026-12-01T10:05:00.000Z')
const page = { url: '/', props: { inbox: prop({ preferences: true }) } }
const otherDevice: PushDevice = {
  id: '2',
  browser: 'Firefox',
  platform: 'Linux',
  activeAt: '2026-12-01T09:00:00.000Z',
  current: false,
}

function teardown() {
  cleanupFrameworks()
  getNotificationsClient()?.destroy()
  setPushEnvironment(null)
  document.body.innerHTML = ''
  resetTranslations()
}

export function ownTextsScenarios(fw: Framework) {
  test.group(`${fw.name}: each component shows its own texts`, (group) => {
    group.each.setup(() => resetTranslations())
    group.each.teardown(teardown)

    const thread = [
      item(ID1, { group: 'invoice-42', title: 'First' }),
      item(ID2, { group: 'invoice-42', title: 'Second' }),
      item('0192f1c0-7a3b-7c1e-9d4f-000000000001', { group: 'invoice-42', title: 'Third' }),
    ]

    // Rendered on a server, with no client.
    const served: Array<[string, () => Record<string, unknown>, string, object?]> = [
      [
        'NotificationItem',
        () => ({ item: item(ID1), now: NOW, locale: 'en', selectable: true }),
        'data-inbox-title',
      ],
      ['ItemGroup', () => ({ group: groupItems(thread)[0], now: NOW }), 'data-inbox-item'],
      ['InboxHeader', () => ({ variant: 'panel', titleId: 't', view: 'center' }), 'data-inbox-tab'],
      ['NotificationList', () => ({}), 'data-inbox-tab'],
      ['NotificationCenter', () => ({}), 'aria-label'],
      ['NotificationPreferences', () => ({ initial: digestTable() }), '<table', { page }],
      [
        'NotificationHoursEditor',
        () => ({ initial: digestTable() }),
        'data-inbox-hours',
        { page, locale: 'en' },
      ],
    ]

    for (const [name, props, marker, provider] of served) {
      test(`${name} on the server`, async ({ assert }) => {
        const html = await fw.renderToString(name, props(), provider)
        assert.include(html, marker)
        assert.notMatch(html, RAW_KEY)
      })
    }

    test('Toaster on the server', async ({ assert }) => {
      assert.notMatch(await fw.renderToString('Toaster', {}), RAW_KEY)
    })

    // These need their part; the texts are forgotten once it started, so
    // only the component can bring them back.
    test('Toaster with a toast', async ({ assert }) => {
      const client = initNotifications(fakeBindings(), { parts: [toasts()] })
      resetTranslations()
      await fw.mount('Toaster', {})
      await fw.act(() => client.toast!.error('Saved', { duration: null }))
      const html = document.body.innerHTML
      assert.include(html, 'Saved')
      assert.notMatch(html, RAW_KEY)
    })

    test('PushDevices', async ({ assert }) => {
      const b = browser({ permission: 'granted' })
      b.installed().subscribed()
      setPushEnvironment(b.env)
      const bindings = fakeBindings()
      bindings.respond((req) =>
        req.url.endsWith('/push/devices')
          ? ok({ devices: [otherDevice] })
          : subscribed(req.url.endsWith('/push/subscribe'))
      )
      initNotifications(bindings, { parts: [counts(), itemPart(), push()] })
      const inbox = prop({ preferences: true, push: settings(true) })
      await fw.act(() => bindings.emitPage({ inbox }))
      resetTranslations()
      const view = await fw.mount('PushDevices', {}, { page: { url: '/', props: { inbox } } })
      await fw.act(() => settle())
      const html = view.container.innerHTML
      assert.include(html, 'data-inbox-push-device')
      assert.include(html, 'Firefox')
      assert.notMatch(html, RAW_KEY)
    })
  })
}
