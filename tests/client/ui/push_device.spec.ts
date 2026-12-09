// Adapted from inertiaui/notifications (js/push.test.ts: `pushDeviceView`, `otherPushDevices`), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import type { PushState } from '../../../src/client/core/push_store.ts'
import {
  focusAfterDeviceRemoval,
  otherPushDevices,
  pushDeviceState,
  pushDeviceView,
} from '../../../src/client/ui/push_device.ts'
import {
  setTranslations,
  registerDefaults,
  resetTranslations,
} from '../../../src/client/ui/translations.ts'
import { DEFAULT_TRANSLATIONS } from '../../../src/client/ui/translations/all.ts'
import type { PushDevice } from '../../../src/wire.ts'

const state = (over: Partial<PushState> = {}): PushState => ({
  available: true,
  supported: true,
  permission: 'default',
  subscribed: false,
  busy: false,
  reason: null,
  request: null,
  devices: null,
  ...over,
})

const TITLE = 'Push notifications on this device'

test.group('push device control', (group) => {
  group.each.teardown(() => {
    resetTranslations()
    registerDefaults(DEFAULT_TRANSLATIONS)
  })

  test('hides while push is off in the app, or the browser has no web push', ({ assert }) => {
    assert.isNull(pushDeviceView(state({ available: false })))
    assert.isNull(pushDeviceView(state({ supported: false, reason: 'unsupported' })))
    assert.isNull(pushDeviceState(state({ available: false })))
  })

  test('off: says what turning it on does, with the primary button', ({ assert }) => {
    assert.deepEqual(pushDeviceView(state()), {
      state: 'off',
      title: TITLE,
      text: 'Off. Turn them on to get notifications on this device, even when the app is closed.',
      hint: false,
      button: { label: 'Turn on for this device', action: 'subscribe', primary: true },
    })
  })

  test('on: says so, with the button that turns it off', ({ assert }) => {
    assert.deepEqual(pushDeviceView(state({ permission: 'granted', subscribed: true })), {
      state: 'on',
      title: TITLE,
      text: 'On. This device gets the categories you chose for push notifications.',
      hint: false,
      button: { label: 'Turn off', action: 'unsubscribe', primary: false },
    })
  })

  test('busy: the request that runs, with its button', ({ assert }) => {
    assert.deepEqual(
      pushDeviceView(state({ busy: true, request: { action: 'subscribe', status: 'pending' } })),
      {
        state: 'busy',
        title: TITLE,
        text: 'Turning on…',
        hint: false,
        button: { label: 'Turn on for this device', action: 'subscribe', primary: true },
      }
    )
    assert.deepEqual(
      pushDeviceView(
        state({
          subscribed: true,
          busy: true,
          request: { action: 'unsubscribe', status: 'pending' },
        })
      ),
      {
        state: 'busy',
        title: TITLE,
        text: 'Turning off…',
        hint: false,
        button: { label: 'Turn off', action: 'unsubscribe', primary: false },
      }
    )
  })

  test('blocked, home screen, insecure: what to do, and no button', ({ assert }) => {
    for (const [reason, text] of [
      ['blocked', DEFAULT_TRANSLATIONS.inbox_push_blocked],
      ['home-screen', DEFAULT_TRANSLATIONS.inbox_push_home_screen],
      ['insecure', DEFAULT_TRANSLATIONS.inbox_push_insecure],
    ] as const) {
      assert.deepEqual(pushDeviceView(state({ reason })), {
        state: reason,
        title: TITLE,
        text,
        hint: true,
        button: null,
      })
    }
  })

  test('brave and failed: what to do, and the button that tries the same request again', ({
    assert,
  }) => {
    assert.deepEqual(
      pushDeviceView(state({ reason: 'brave', request: { action: 'subscribe', status: 'brave' } })),
      {
        state: 'brave',
        title: TITLE,
        text: DEFAULT_TRANSLATIONS.inbox_push_brave,
        hint: true,
        button: { label: 'Try again', action: 'subscribe', primary: false },
      }
    )
    assert.deepEqual(
      pushDeviceView(
        state({ reason: 'failed', request: { action: 'subscribe', status: 'failed' } })
      ),
      {
        state: 'failed',
        title: TITLE,
        text: 'Push notifications could not be turned on for this device.',
        hint: true,
        button: { label: 'Try again', action: 'subscribe', primary: false },
      }
    )
    assert.deepEqual(
      pushDeviceView(
        state({
          subscribed: true,
          reason: 'failed',
          request: { action: 'unsubscribe', status: 'failed' },
        })
      ),
      {
        state: 'failed',
        title: TITLE,
        text: 'Push notifications could not be turned off for this device.',
        hint: true,
        button: { label: 'Try again', action: 'unsubscribe', primary: false },
      }
    )
  })

  test('labels, then the translations, give the texts', ({ assert }) => {
    setTranslations({ inbox_push_turn_on: 'Ligar neste aparelho' })
    assert.equal(pushDeviceView(state())?.button?.label, 'Ligar neste aparelho')
    assert.deepInclude(pushDeviceView(state(), { pushOff: 'Desligado.', pushDevice: 'Push' }), {
      title: 'Push',
      text: 'Desligado.',
    })
  })
})

test.group('other push devices', (group) => {
  group.each.teardown(() => {
    resetTranslations()
    registerDefaults(DEFAULT_TRANSLATIONS)
  })

  const phone: PushDevice = {
    id: '1',
    browser: 'Safari',
    platform: 'iOS',
    activeAt: '2026-11-20T09:00:00.000Z',
    current: false,
  }
  const laptop: PushDevice = {
    id: '2',
    browser: 'Chrome',
    platform: 'macOS',
    activeAt: '2026-11-22T09:00:00.000Z',
    current: true,
  }
  const tablet: PushDevice = {
    id: '3',
    browser: null,
    platform: null,
    activeAt: '2026-11-01T09:00:00.000Z',
    current: false,
  }
  const now = Date.parse('2026-11-22T10:00:00.000Z')

  test('lists the others by name, with when each was last active and its remove label', ({
    assert,
  }) => {
    assert.deepEqual(
      otherPushDevices(
        [laptop, phone, tablet, { ...phone, id: '4', browser: 'Firefox', platform: null }],
        undefined,
        'en',
        now
      ),
      [
        {
          id: '1',
          name: 'Safari on iOS',
          active: 'Active 2 days ago',
          activeAt: '2026-11-20T09:00:00.000Z',
          removeLabel: 'Remove Safari on iOS',
        },
        {
          id: '3',
          name: 'Unknown browser',
          active: 'Active 3 weeks ago',
          activeAt: '2026-11-01T09:00:00.000Z',
          removeLabel: 'Remove Unknown browser',
        },
        {
          id: '4',
          name: 'Firefox',
          active: 'Active 2 days ago',
          activeAt: '2026-11-20T09:00:00.000Z',
          removeLabel: 'Remove Firefox',
        },
      ]
    )
    assert.deepEqual(otherPushDevices(null, undefined, 'en', now), [])
  })

  test('under a minute is "just now", in the locale', ({ assert }) => {
    const recent = { ...phone, activeAt: '2026-11-22T09:59:40.000Z' }
    assert.equal(otherPushDevices([recent], undefined, 'en', now)[0].active, 'Active just now')
    assert.equal(
      otherPushDevices([phone], { pushDeviceActive: 'Ativo {time}' }, 'pt-BR', now)[0].active,
      'Ativo anteontem'
    )
  })
})

test.group('focus after a device removal', (group) => {
  group.each.teardown(() => {
    document.body.innerHTML = ''
  })

  /** A section with its button and a list of `count` remove buttons. */
  function section(count: number, withButton = true) {
    const element = document.createElement('div')
    element.tabIndex = -1
    const button = withButton ? document.createElement('button') : null
    if (button) element.append(button)
    const list = document.createElement('ul')
    for (let index = 0; index < count; index++) {
      const remove = document.createElement('button')
      remove.setAttribute('data-inbox-push-other-device-remove', '')
      list.append(remove)
    }
    element.append(list)
    document.body.append(element)
    return { element, button, list, removes: [...list.querySelectorAll('button')] }
  }

  // Fails if the focus stays on a button that is gone, or falls to the page.
  test('the next device’s remove, else the previous one’s, else the button, else the section', ({
    assert,
  }) => {
    let s = section(2)
    focusAfterDeviceRemoval(s.list, 0, s.button, s.element)
    assert.strictEqual(document.activeElement, s.removes[0])
    focusAfterDeviceRemoval(s.list, 5, s.button, s.element)
    assert.strictEqual(document.activeElement, s.removes[1])
    s = section(0)
    focusAfterDeviceRemoval(null, 0, s.button, s.element)
    assert.strictEqual(document.activeElement, s.button)
    s = section(0, false)
    focusAfterDeviceRemoval(null, 0, null, s.element)
    assert.strictEqual(document.activeElement, s.element)
  })
})
