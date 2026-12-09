import { test } from '@japa/runner'

import { getNotificationsClient, initNotifications } from '../../../src/client/core/init.ts'
import { counts } from '../../../src/client/parts/counts.ts'
import { preferences } from '../../../src/client/parts/preferences.ts'
import { toasts } from '../../../src/client/parts/toasts.ts'
import type { PreferencesResponse } from '../../../src/wire.ts'
import { fakeBindings } from '../helpers.ts'
import { ok, prop } from '../inbox_setup.ts'
import { boot, shownToasts } from './boot.ts'

const table: PreferencesResponse = {
  channels: [
    {
      key: 'mail',
      label: 'Email',
      globalSwitch: true,
      enabled: true,
      digest: false,
      inbox: false,
      push: false,
    },
  ],
  groups: [],
  categories: [
    {
      key: 'billing',
      label: 'Billing',
      description: null,
      group: null,
      locked: false,
      channels: { mail: true },
      frequency: null,
    },
  ],
}

/** The table loads, and every save fails with a 500. */
function failingSaves() {
  const bindings = fakeBindings()
  bindings.respond((req) => {
    if (req.url.endsWith('/preferences')) {
      return req.method === 'get' ? ok(table) : { status: 500, headers: {}, data: {} }
    }
    return { status: 404, headers: {}, data: {} }
  })
  return bindings
}

test.group('preferences part', (group) => {
  group.each.teardown(() => getNotificationsClient()?.destroy())

  test('needs counts', ({ assert }) => {
    assert.throws(
      () => initNotifications(fakeBindings(), { parts: [preferences()] }),
      /the "preferences" part needs "counts"/
    )
  })

  test("with counts only, it loads from the inbox's url and forgets on another user", async ({
    assert,
  }) => {
    const bindings = failingSaves()
    const { client } = boot([counts(), preferences()], bindings)
    bindings.emitPage({ inbox: prop({ url: '/inbox', identity: 'user:1' }) })
    await client.preferences!.load()
    assert.deepInclude(bindings.requests[0], { method: 'get', url: '/inbox/preferences' })
    assert.equal(client.preferences!.getState().status, 'ready')

    bindings.emitPage({ inbox: prop({ url: '/inbox', identity: 'user:2' }) })
    assert.equal(client.preferences!.getState().status, 'idle')
  })

  test('a failed save toasts only with the toasts part', async ({ assert }) => {
    for (const withToasts of [true, false]) {
      const bindings = failingSaves()
      const parts = withToasts ? [toasts(), counts(), preferences()] : [counts(), preferences()]
      const { client } = boot(parts, bindings)
      bindings.emitPage({ inbox: prop({ url: '/inbox' }) })
      await client.preferences!.load()
      await client.preferences!.setPreference('billing', 'mail', false)
      assert.deepEqual(client.preferences!.getState().data!.categories[0].channels, { mail: true })
      if (withToasts)
        assert.deepEqual(shownToasts(client), ['Your preferences could not be saved.'])
      else assert.isUndefined(client.toast)
      client.destroy()
    }
  })

  test('destroy forgets the table', async ({ assert }) => {
    const bindings = failingSaves()
    const { client } = boot([counts(), preferences()], bindings)
    bindings.emitPage({ inbox: prop({ url: '/inbox' }) })
    await client.preferences!.load()
    client.destroy()
    assert.equal(client.preferences!.getState().status, 'idle')
  })
})
