// Adapted from inertiaui/notifications (js/pushWorker.test.ts), MIT, © Protone Media B.V.
//
// The worker under test is the file that ships: its source is read and run
// in a function scope against a fake `self`, as a browser runs it.
import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'

import { PUSH_SHOWN_MESSAGE, PUSH_VISIT_MESSAGE } from '../../src/client/core/push_store.ts'
import type { PushPayload } from '../../src/wire.ts'

const source = readFileSync(new URL('../../src/push/worker.js', import.meta.url), 'utf8')

const ID = '0192f1c0-7a3b-7c1e-9d4f-3b2a1c0d9e8f'
/** The worker's own last-resort title: the site's hostname, which needs no language. */
const FALLBACK = 'app.acme.test'
/** The fixed tag of the last-resort notification: repeated ones replace each other. */
const FALLBACK_TAG = 'adonis-inertia-notifications:fallback'
const NAVIGATE = `https://app.acme.test/_notifications/${ID}/open`

const wire: PushPayload = {
  web_push: 8030,
  notification: {
    title: 'Invoice INV-7 paid',
    body: 'Paid by card.',
    navigate: NAVIGATE,
    tag: 'k:3f2a9c1d0e7b6a54',
    icon: 'https://app.acme.test/icon.png',
    silent: false,
    lang: 'en',
    dir: 'auto',
    timestamp: 1794938400000,
    data: { id: ID },
  },
  mutable: true,
}

interface Call {
  args: unknown[]
}

function spy<T = void>(impl: (...args: any[]) => T) {
  const calls: Call[] = []
  const fn = (...args: unknown[]) => {
    calls.push({ args })
    return impl(...args)
  }
  return Object.assign(fn, { calls })
}

/** A window of the app, as `clients.matchAll()` gives it; its page answers the visit unless `answers` is false. */
function appWindow(focused = false, answers = true, visibility?: DocumentVisibilityState) {
  return {
    focused,
    visibilityState: visibility ?? (focused ? 'visible' : 'hidden'),
    focus: spy(async () => {}),
    postMessage: spy((message: { type: string }, ports: MessagePort[] = []) => {
      if (answers && message.type === PUSH_VISIT_MESSAGE) {
        ports[0].postMessage(true)
        ports[0].close()
      }
    }),
  }
}

type FakeClient = ReturnType<typeof appWindow>

/** Loads the worker into a fake `self`, with the given windows of the app. */
function worker(windows: FakeClient[] = []) {
  const handlers = new Map<string, (event: unknown) => void>()
  const self = {
    location: new URL('https://app.acme.test/_notifications/push/worker.js?v=2f1c'),
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      handlers.set(type, handler),
    skipWaiting: spy(async () => {}),
    registration: {
      showNotification: spy(async (_title: string, _options: NotificationOptions) => {}) as ((
        title: string,
        options: NotificationOptions
      ) => Promise<void>) & { calls: Call[] },
    },
    clients: {
      claim: spy(async () => {}),
      matchAll: spy(async (_options: unknown) => windows),
      openWindow: spy(async (_url: string) => null),
    },
  }

  new Function('self', source)(self)

  /** Dispatches an event and waits for what the worker passed to `waitUntil()`. */
  const dispatch = async (type: string, fields: Record<string, unknown> = {}) => {
    const pending: Promise<unknown>[] = []
    handlers.get(type)?.({
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      ...fields,
    })
    await Promise.all(pending)
  }

  return { self, handlers, dispatch }
}

/** The data of a push, as the browser hands it to the worker. */
const pushData = (body: string) => ({ text: () => body, json: () => JSON.parse(body) })

test.group('the push service worker', () => {
  test('takes over at once', async ({ assert }) => {
    const { self, dispatch } = worker()
    await dispatch('install')
    await dispatch('activate')
    assert.lengthOf(self.skipWaiting.calls, 1)
    assert.lengthOf(self.clients.claim.calls, 1)
  })

  test('shows each push, with the page to open and the item in its data', async ({ assert }) => {
    const { self, dispatch } = worker([appWindow(false)])
    await dispatch('push', { data: pushData(JSON.stringify(wire)) })

    assert.deepEqual(self.clients.matchAll.calls[0].args, [
      { type: 'window', includeUncontrolled: true },
    ])
    assert.deepEqual(self.registration.showNotification.calls[0].args, [
      'Invoice INV-7 paid',
      {
        body: 'Paid by card.',
        icon: 'https://app.acme.test/icon.png',
        tag: 'k:3f2a9c1d0e7b6a54',
        timestamp: 1794938400000,
        lang: 'en',
        dir: 'auto',
        silent: false,
        data: { navigate: NAVIGATE, id: ID },
      },
    ])
  })

  test('tells every window of the app the tag (and the item) once the push shows', async ({
    assert,
  }) => {
    const windows = [appWindow(false), appWindow(true)]
    const { self, dispatch } = worker(windows)
    let shown!: () => void
    const showNotification = self.registration.showNotification
    self.registration.showNotification = Object.assign(
      (...args: [string, NotificationOptions]) => {
        showNotification(...args)
        return new Promise<void>((resolve) => (shown = resolve))
      },
      { calls: showNotification.calls }
    )

    const pushed = dispatch('push', { data: pushData(JSON.stringify(wire)) })
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.lengthOf(showNotification.calls, 1)
    // Not before it shows: a page that closes it would find nothing.
    assert.lengthOf(windows[0].postMessage.calls, 0)

    shown()
    await pushed
    for (const window of windows) {
      assert.deepEqual(window.postMessage.calls[0].args, [
        { type: PUSH_SHOWN_MESSAGE, tag: wire.notification.tag, id: ID },
      ])
    }
  })

  test('shows a push silently while the user looks at a window of the app', async ({ assert }) => {
    const { self, dispatch } = worker([appWindow(false), appWindow(true)])
    await dispatch('push', { data: pushData(JSON.stringify(wire)) })
    const [, options] = self.registration.showNotification.calls[0].args as [
      string,
      NotificationOptions,
    ]
    assert.isTrue(options.silent)
  })

  test('always shows something: no icon, plain text, no data at all', async ({ assert }) => {
    const { self, dispatch } = worker()
    const notification = { ...wire.notification }
    delete notification.icon
    await dispatch('push', { data: pushData(JSON.stringify({ ...wire, notification })) })
    await dispatch('push', { data: pushData('Your export is ready.') })
    await dispatch('push', { data: null })
    await dispatch('push', { data: pushData('null') })

    const calls = self.registration.showNotification.calls.map(
      ({ args }) => args as [string, NotificationOptions]
    )
    assert.lengthOf(calls, 4)
    assert.isUndefined(calls[0][1].icon)
    assert.equal(calls[1][0], FALLBACK)
    assert.equal(calls[1][1].body, 'Your export is ready.')
    assert.isFalse(calls[1][1].silent)
    assert.equal(calls[2][0], FALLBACK)
    assert.equal(calls[3][0], FALLBACK)
  })

  test('a click asks the focused window to visit the link, and opens none', async ({ assert }) => {
    const hidden = appWindow(false)
    const focused = appWindow(true)
    const { self, dispatch } = worker([hidden, focused])
    const close = spy(() => {})
    await dispatch('notificationclick', {
      notification: { close, data: { navigate: NAVIGATE, id: ID } },
    })

    assert.lengthOf(close.calls, 1)
    assert.lengthOf(focused.focus.calls, 1)
    const [message, ports] = focused.postMessage.calls[0].args as [unknown, MessagePort[]]
    assert.deepEqual(message, { type: PUSH_VISIT_MESSAGE, url: NAVIGATE, id: ID })
    assert.lengthOf(ports, 1)
    assert.lengthOf(hidden.postMessage.calls, 0)
    assert.lengthOf(self.clients.openWindow.calls, 0)
  })

  test('without a focused window, a visible one, else any', async ({ assert }) => {
    const hidden = appWindow(false)
    const visible = appWindow(false, true, 'visible')
    await worker([hidden, visible]).dispatch('notificationclick', {
      notification: { close: () => {}, data: { navigate: NAVIGATE, id: ID } },
    })
    assert.lengthOf(visible.postMessage.calls, 1)
    assert.lengthOf(hidden.postMessage.calls, 0)

    const only = appWindow(false)
    await worker([only]).dispatch('notificationclick', {
      notification: { close: () => {}, data: { navigate: NAVIGATE, id: ID } },
    })
    assert.lengthOf(only.focus.calls, 1)
    assert.lengthOf(only.postMessage.calls, 1)
  })

  test('opens a window when the app has none', async ({ assert }) => {
    const { self, dispatch } = worker([])
    const close = spy(() => {})
    await dispatch('notificationclick', { notification: { close, data: { navigate: NAVIGATE } } })
    assert.lengthOf(close.calls, 1)
    assert.deepEqual(self.clients.openWindow.calls[0].args, [NAVIGATE])
  })

  test('opens a window when no page answers within 500 ms', async ({ assert }) => {
    const silent = appWindow(false, false)
    const { self, dispatch } = worker([silent])
    const started = Date.now()
    await dispatch('notificationclick', {
      notification: { close: () => {}, data: { navigate: NAVIGATE } },
    })
    const waited = Date.now() - started
    assert.lengthOf(silent.postMessage.calls, 1)
    assert.deepEqual(self.clients.openWindow.calls[0].args, [NAVIGATE])
    assert.isAtLeast(waited, 450)
    assert.isBelow(waited, 1000)
  })

  test('a click without a link opens the site', async ({ assert }) => {
    const { self, dispatch } = worker([])
    await dispatch('notificationclick', { notification: { close: () => {}, data: null } })
    assert.deepEqual(self.clients.openWindow.calls[0].args, ['https://app.acme.test/'])
  })

  test('leaves a changed subscription to the next page, which can send the CSRF token', ({
    assert,
  }) => {
    const { handlers } = worker()
    assert.isFalse(handlers.has('pushsubscriptionchange'))
    assert.notMatch(source, /\bfetch\(/)
    assert.notMatch(source, /^\s*(import|export)\b/m)
  })

  // Fix round 1, M2: one rejected step never ends with nothing shown.
  const shownTitles = (self: ReturnType<typeof worker>['self']) =>
    self.registration.showNotification.calls.map(({ args }) => args[0])

  test('malformed JSON, an empty push, a payload without a notification: the fallback title', async ({
    assert,
  }) => {
    const { self, dispatch } = worker()
    await dispatch('push', { data: pushData('{"notification":') })
    await dispatch('push', { data: null })
    await dispatch('push', { data: pushData('{"web_push":8030}') })
    await dispatch('push', { data: pushData('{"notification":null}') })
    await dispatch('push', {
      data: {
        json: () => {
          throw new SyntaxError('bad')
        },
        text: () => {
          throw new TypeError('no text either')
        },
      },
    })
    assert.deepEqual(shownTitles(self), [FALLBACK, FALLBACK, FALLBACK, FALLBACK, FALLBACK])
  })

  test('clients.matchAll rejecting still shows the push, not silent', async ({ assert }) => {
    const { self, dispatch } = worker()
    self.clients.matchAll = Object.assign(
      async () => {
        throw new Error('matchAll failed')
      },
      { calls: [] }
    ) as never
    await dispatch('push', { data: pushData(JSON.stringify(wire)) })
    const [title, options] = self.registration.showNotification.calls[0].args as [
      string,
      NotificationOptions,
    ]
    assert.equal(title, 'Invoice INV-7 paid')
    assert.isFalse(options.silent)
  })

  test('a showNotification that rejects falls back to the generic notification', async ({
    assert,
  }) => {
    const { self, dispatch } = worker([appWindow(false)])
    const calls: unknown[][] = []
    let first = true
    self.registration.showNotification = Object.assign(
      async (...args: unknown[]) => {
        calls.push(args)
        if (first) {
          first = false
          throw new TypeError('Invalid icon')
        }
      },
      { calls: [] }
    ) as never
    await dispatch('push', { data: pushData(JSON.stringify(wire)) })
    assert.lengthOf(calls, 2)
    assert.equal(calls[1][0], FALLBACK)
  })

  test('the test push (data absent or {}) shows, and tells the windows without an id', async ({
    assert,
  }) => {
    const window = appWindow(false)
    const { self, dispatch } = worker([window])
    const withoutData: Partial<PushPayload['notification']> = { ...wire.notification }
    delete withoutData.data
    await dispatch('push', {
      data: pushData(JSON.stringify({ ...wire, notification: withoutData })),
    })
    await dispatch('push', {
      data: pushData(JSON.stringify({ ...wire, notification: { ...wire.notification, data: {} } })),
    })
    const options = self.registration.showNotification.calls.map(
      ({ args }) => (args as [string, NotificationOptions])[1]
    )
    assert.deepEqual(
      options.map((o) => o.data),
      [
        { navigate: NAVIGATE, id: undefined },
        { navigate: NAVIGATE, id: undefined },
      ]
    )
    assert.deepEqual(window.postMessage.calls[0].args, [
      { type: PUSH_SHOWN_MESSAGE, tag: wire.notification.tag, id: undefined },
    ])
  })

  // Fix round 1, M1: only a link of the worker's own origin is visited or opened.
  test('a link of another origin opens the site root instead, in a window or a new one', async ({
    assert,
  }) => {
    const focused = appWindow(true)
    await worker([focused]).dispatch('notificationclick', {
      notification: { close: () => {}, data: { navigate: 'https://evil.test/phish', id: ID } },
    })
    assert.deepEqual(focused.postMessage.calls[0].args[0], {
      type: PUSH_VISIT_MESSAGE,
      url: 'https://app.acme.test/',
      id: ID,
    })

    const none = worker([])
    await none.dispatch('notificationclick', {
      notification: { close: () => {}, data: { navigate: 'javascript:alert(1)' } },
    })
    assert.deepEqual(none.self.clients.openWindow.calls[0].args, ['https://app.acme.test/'])
  })

  // Fix wave A, A3: the last resort names the site and replaces itself.
  test('the last-resort notification: the site’s hostname, under one fixed tag', async ({
    assert,
  }) => {
    const { self, dispatch } = worker()
    await dispatch('push', { data: pushData('{"notification":') })
    await dispatch('push', { data: null })
    await dispatch('push', { data: pushData('Your export is ready.') })
    const calls = self.registration.showNotification.calls.map(
      ({ args }) => args as [string, NotificationOptions]
    )
    assert.deepEqual(
      calls.map(([title, options]) => [title, options.tag]),
      [
        [FALLBACK, FALLBACK_TAG],
        [FALLBACK, FALLBACK_TAG],
        [FALLBACK, FALLBACK_TAG],
      ]
    )
  })

  test('a push the browser refuses to show falls back under its own tag, else the fixed one', async ({
    assert,
  }) => {
    const { self, dispatch } = worker([appWindow(false)])
    const calls: Array<[string, NotificationOptions | undefined]> = []
    let refusals = 1
    self.registration.showNotification = Object.assign(
      async (title: string, options?: NotificationOptions) => {
        calls.push([title, options])
        if (refusals-- > 0) throw new TypeError('Invalid icon')
      },
      { calls: [] }
    ) as never
    await dispatch('push', { data: pushData(JSON.stringify(wire)) })
    assert.deepEqual(calls[1], [
      FALLBACK,
      { tag: wire.notification.tag, data: { navigate: NAVIGATE, id: ID } },
    ])

    // Refused again with the tag and data kept: the fixed tag alone.
    calls.length = 0
    refusals = 2
    await dispatch('push', { data: pushData(JSON.stringify(wire)) })
    assert.deepEqual(
      calls.map(([title, options]) => [title, options?.tag]),
      [
        ['Invoice INV-7 paid', wire.notification.tag],
        [FALLBACK, wire.notification.tag],
        [FALLBACK, FALLBACK_TAG],
      ]
    )
  })

  // Fix wave A, A5: a same-origin link carrying a user name or password is refused.
  test('a link of this origin with a user name or a password opens the site root', async ({
    assert,
  }) => {
    for (const navigate of [
      'https://user:pass@app.acme.test/x',
      'https://user@app.acme.test/x',
      'https://:pass@app.acme.test/x',
    ]) {
      const focused = appWindow(true)
      await worker([focused]).dispatch('notificationclick', {
        notification: { close: () => {}, data: { navigate, id: ID } },
      })
      assert.equal(
        (focused.postMessage.calls[0].args[0] as { url: string }).url,
        'https://app.acme.test/',
        navigate
      )
      const none = worker([])
      await none.dispatch('notificationclick', {
        notification: { close: () => {}, data: { navigate } },
      })
      assert.deepEqual(none.self.clients.openWindow.calls[0].args, ['https://app.acme.test/'])
    }
  })
})
