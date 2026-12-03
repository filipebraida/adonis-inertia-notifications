import { test } from '@japa/runner'
import { act, cleanup } from '@testing-library/react'
import type { ReactNode } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import {
  InboxHeader,
  NotificationCenter,
  NotificationPreferences,
  NotificationsProvider,
} from '../../../src/client/react/index.ts'
import type { InboxCounts, InboxSharedProp, PreferencesResponse } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings } from '../helpers.ts'
import { BASE, ok, prop, tick } from '../inbox_setup.ts'

/**
 * What the server renders and what the browser hydrates must agree, also
 * where the store has moved on in between (a pause that ended): the first
 * render follows the page's prop, judged by the server's clock (the counts'
 * stamp), and the store's own state shows right after.
 */

/** Runs `fn` as if on a server: no `window` and no `document` globals. */
function withoutWindow<T>(fn: () => T): T {
  const names = ['window', 'document'] as const
  const descriptors = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name)!)
  for (const name of names) Reflect.deleteProperty(globalThis, name)
  try {
    return fn()
  } finally {
    names.forEach((name, index) => Object.defineProperty(globalThis, name, descriptors[index]))
  }
}

const PREFERENCES: PreferencesResponse = {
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

/** A client that took the page's prop, as the browser's does before hydrating. */
async function boot(inbox: InboxSharedProp) {
  const bindings = fakeBindings()
  bindings.respond((req) =>
    req.url === `${BASE}/preferences`
      ? ok(PREFERENCES)
      : ok({ items: [], nextCursor: null, counts: inbox.counts })
  )
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  await act(async () => {
    bindings.emitPage({ inbox })
  })
  return { bindings, client }
}

/** Renders `tree` on the "server", then hydrates that markup; the errors React reported. */
async function serverThenHydrate(tree: ReactNode) {
  const html = withoutWindow(() => renderToString(tree))
  const container = document.createElement('div')
  document.body.append(container)
  container.innerHTML = html
  const errors: string[] = []
  const original = console.error
  console.error = (...args: unknown[]) => errors.push(args.map(String).join(' '))
  let root: ReturnType<typeof hydrateRoot> | undefined
  try {
    await act(async () => {
      root = hydrateRoot(container, tree, {
        onRecoverableError: (error) => errors.push(String(error)),
      })
    })
  } finally {
    console.error = original
  }
  const unmount = async () => {
    await act(async () => root!.unmount())
    container.remove()
  }
  return { html, container, errors, unmount }
}

test.group('Server render and hydration | pause and preferences', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('a pause that ended between the server render and hydration: no warning, then gone', async ({
    assert,
  }) => {
    const at = Date.now()
    const counts: InboxCounts = {
      unread: 2,
      unseen: 2,
      at,
      pausedUntil: new Date(at + 40).toISOString(),
    }
    const inbox = prop({ counts, pause: { presets: [30] } })
    const { client } = await boot(inbox)
    // The pause ends in the browser before React hydrates.
    await act(async () => await tick(80))
    assert.isNull(client.inbox.store.getSnapshot().pausedUntil)

    const page = { url: '/notifications', props: { inbox } }
    const tree = (
      <NotificationsProvider page={page}>
        <NotificationCenter href="/notifications" />
        <InboxHeader variant="page" view="page" />
      </NotificationsProvider>
    )
    const { html, container, errors, unmount } = await serverThenHydrate(tree)
    // The server judged by the counts' stamp: paused.
    assert.include(html, 'data-inbox-paused=""')
    assert.include(html, 'aria-label="Notifications, 2 new, paused"')
    assert.include(html, 'Notifications paused until')

    assert.deepEqual(errors, [])
    // Right after hydration, the store's state: not paused.
    const bell = container.querySelector<HTMLElement>('[data-inbox-bell]')!
    assert.isFalse(bell.hasAttribute('data-inbox-paused'))
    assert.equal(bell.getAttribute('aria-label'), 'Notifications, 2 new')
    assert.isNull(container.querySelector('[data-inbox-paused-until]'))
    await unmount()
  })

  test('a pause still running hydrates as it was rendered, with the line', async ({ assert }) => {
    const at = Date.now()
    const until = new Date(at + 60 * 60 * 1000).toISOString()
    const inbox = prop({
      counts: { unread: 0, unseen: 0, at, pausedUntil: until },
      pause: { presets: [30] },
    })
    await boot(inbox)
    const tree = (
      <NotificationsProvider page={{ url: '/notifications', props: { inbox } }}>
        <NotificationCenter href="/notifications" />
        <InboxHeader variant="page" view="page" />
      </NotificationsProvider>
    )
    const { errors, container, unmount } = await serverThenHydrate(tree)
    assert.deepEqual(errors, [])
    assert.isTrue(container.querySelector('[data-inbox-bell]')!.hasAttribute('data-inbox-paused'))
    assert.isNotNull(container.querySelector('[data-inbox-paused-until]'))
    // The line the page arrived with is not announced: the hydration swaps
    // its text node, so it sits outside the live region, which stays empty.
    await act(async () => await tick())
    const live = container.querySelector<HTMLElement>('[aria-live="polite"]')!
    assert.equal(live.textContent, '')
    assert.isNull(live.querySelector('[data-inbox-paused-until]'))
    await unmount()
  })

  test('the preferences table from initial: no spinner on the server, no warning, then loads', async ({
    assert,
  }) => {
    const inbox = prop({ preferences: true })
    const { bindings } = await boot(inbox)
    const tree = (
      <NotificationsProvider page={{ url: '/settings', props: { inbox } }}>
        <NotificationPreferences initial={PREFERENCES} />
      </NotificationsProvider>
    )
    const { html, errors, container, unmount } = await serverThenHydrate(tree)
    assert.include(html, 'data-inbox-preference="billing.mail"')
    assert.notInclude(html, 'role="status"')
    assert.deepEqual(errors, [])
    await act(async () => await tick())
    assert.include(
      bindings.requests.map((r) => `${r.method} ${r.url}`),
      `get ${BASE}/preferences`
    )
    assert.isNotNull(container.querySelector('table'))
    await unmount()
  })
})
