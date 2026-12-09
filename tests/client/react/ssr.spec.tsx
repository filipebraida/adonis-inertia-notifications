import { mock } from 'node:test'

import { test } from '@japa/runner'
import { act, cleanup, fireEvent } from '@testing-library/react'
import type { ReactNode } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import { setPushEnvironment } from '../../../src/client/core/push_store.ts'
import { snoozeTime } from '../../../src/client/ui/inbox_item.ts'
import {
  InboxHeader,
  ItemGroup,
  NotificationCenter,
  NotificationHoursEditor,
  NotificationItem,
  NotificationPreferences,
  NotificationsProvider,
  groupItems,
} from '../../../src/client/react/index.ts'
import { icons } from '../../../src/client/ui/icons.ts'
import type {
  InboxCounts,
  InboxSharedProp,
  PreferencesResponse,
  PushDevice,
} from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { digestTable, hours } from './digest_fixtures.ts'
import { browser, settings } from '../fake_push.ts'
import { fakeBindings, initAll } from '../helpers.ts'
import { BASE, ID1, item, ok, prop, tick } from '../inbox_setup.ts'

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
  const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
  await act(async () => {
    bindings.emitPage({ inbox })
  })
  return { bindings, client }
}

/**
 * Renders `tree` on the "server", then hydrates that markup; the errors
 * React reported. `beforeHydrate` runs in between (the browser's zone).
 */
async function serverThenHydrate(tree: ReactNode, beforeHydrate?: () => void) {
  const html = withoutWindow(() => renderToString(tree))
  beforeHydrate?.()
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

  /** The time alone, as the paused line shows a pause ending today, in `zone`. */
  const hourIn = (until: string, zone: string) =>
    new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: zone,
    }).format(new Date(until))
  /** The paused line's text in some markup. */
  const lineOf = (root: ParentNode) =>
    root.querySelector('[data-inbox-paused-until]')?.textContent ?? null
  const markup = (html: string) => {
    const div = document.createElement('div')
    div.innerHTML = html
    return div
  }

  /**
   * A server in UTC, a browser in São Paulo (UTC-3, no DST). The pause
   * ends in an hour, at noon São Paulo time: the same day in both zones.
   */
  async function pausedInSaoPaulo(timeZone: string | undefined) {
    const zone = process.env.TZ
    process.env.TZ = 'UTC'
    const until = new Date(Date.now() + 60 * 60 * 1000)
    const at = Date.now()
    const inbox = prop({
      counts: { unread: 0, unseen: 0, at, pausedUntil: until.toISOString() },
      pause: { presets: [30] },
    })
    await boot(inbox)
    const tree = (
      <NotificationsProvider page={{ url: '/notifications', props: { inbox } }} timeZone={timeZone}>
        <InboxHeader variant="page" view="page" />
      </NotificationsProvider>
    )
    try {
      const run = await serverThenHydrate(tree, () => (process.env.TZ = 'America/Sao_Paulo'))
      return { ...run, until: until.toISOString() }
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  }

  // Fails if the server render formats the paused line in the server's
  // zone although the provider names the user's: the hour jumps at
  // hydration (3 hours for São Paulo).
  test("with the provider's timeZone the paused line keeps its hour through hydration", async ({
    assert,
  }) => {
    const zone = process.env.TZ
    // 02:45 UTC is 23:45 in São Paulo: the menu's half-hour preset ends
    // after midnight there, on the next day. Pinned, so the test reads the
    // same at any hour of the real clock.
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-04T02:45:00.000Z') })
    try {
      const { html, container, errors, until, unmount } =
        await pausedInSaoPaulo('America/Sao_Paulo')
      const served = lineOf(markup(html))!
      assert.include(served, hourIn(until, 'America/Sao_Paulo'))
      assert.notInclude(served, hourIn(until, 'UTC'))
      assert.deepEqual(errors, [])
      process.env.TZ = 'America/Sao_Paulo'
      // Hydrated, in the browser's zone: the same text, nothing jumped.
      assert.equal(lineOf(container), served)

      // The pause menu, once open, counts in the same zone as the line.
      await act(async () =>
        fireEvent.click(container.querySelector<HTMLButtonElement>('[data-inbox-menu-button]')!)
      )
      const shown = container.querySelector('[data-inbox-pause-time]')!.textContent
      // As the menu writes an end (the weekday too when it falls on another day).
      const now = Date.now()
      assert.equal(shown, snoozeTime(new Date(now + 30 * 60 * 1000), now, undefined))
      // It ends on the next day there, so it is more than the hour alone.
      assert.notEqual(
        shown,
        hourIn(new Date(now + 30 * 60 * 1000).toISOString(), 'America/Sao_Paulo')
      )
      await unmount()
    } finally {
      mock.timers.reset()
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })

  // Fails if a provider without timeZone changes what the server renders:
  // the server's zone, as before, then the browser's once hydrated.
  test('without timeZone the paused line is rendered in the server zone, as before', async ({
    assert,
  }) => {
    const zone = process.env.TZ
    try {
      const { html, container, errors, until, unmount } = await pausedInSaoPaulo(undefined)
      assert.include(lineOf(markup(html))!, hourIn(until, 'UTC'))
      assert.deepEqual(errors, [])
      assert.include(lineOf(container)!, hourIn(until, 'America/Sao_Paulo'))
      await unmount()
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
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

// the frequency column and the hours editor render on the
// server from `initial` and hydrate without a warning, in the provider's
// locale, also when the browser's zone differs from the server's (nothing
// they render depends on a zone or on "now").
test.group('Server render and hydration | frequency and notification hours', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  const table = {
    ...digestTable({
      notificationHours: hours({ friday: ['22:00-02:00'], saturday: ['00:00-00:00'] }, true),
    }),
    timezone: 'America/Sao_Paulo',
  }

  for (const [name, element, check] of [
    [
      'the preferences table with its frequency column and the editor',
      <NotificationPreferences initial={table} />,
      'data-inbox-frequency="billing"',
    ],
    ['the editor alone', <NotificationHoursEditor initial={table} />, 'data-inbox-hours=""'],
  ] as const) {
    test(`${name}: rendered on the server, hydrated without a warning`, async ({ assert }) => {
      const zone = process.env.TZ
      process.env.TZ = 'UTC'
      const inbox = prop({ preferences: true })
      await boot(inbox)
      const tree = (
        <NotificationsProvider page={{ url: '/settings', props: { inbox } }} locale="pt-BR">
          {element}
        </NotificationsProvider>
      )
      try {
        const { html, errors, unmount } = await serverThenHydrate(
          tree,
          () => (process.env.TZ = 'Asia/Kathmandu')
        )
        assert.include(html, check)
        assert.include(html, 'data-inbox-hours-day="monday"')
        // The weekday names in the provider's locale on both sides.
        assert.include(html, 'segunda-feira')
        assert.notInclude(html, 'role="status"')
        assert.deepEqual(errors, [])
        await unmount()
      } finally {
        if (zone === undefined) delete process.env.TZ
        else process.env.TZ = zone
      }
    })
  }
})

test.group('Server render and hydration | an item in the user zone', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  const SAO_PAULO = 'America/Sao_Paulo'
  const hourIn = (iso: string, zone: string) =>
    new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: zone,
    }).format(new Date(iso))
  const absoluteIn = (iso: string, zone: string) =>
    new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: zone,
    }).format(new Date(iso))
  const markup = (html: string) => {
    const div = document.createElement('div')
    div.innerHTML = html
    return div
  }
  const snoozedLine = (root: ParentNode) =>
    root.querySelector('[data-inbox-snoozed-until]')?.textContent ?? null
  const timeTitle = (root: ParentNode) => root.querySelector('time')?.getAttribute('title') ?? null

  /**
   * A server in UTC, a browser in São Paulo (UTC-3): one item snoozed for an
   * hour, one not (its `<time title>`), rendered then hydrated.
   */
  async function itemsInSaoPaulo(timeZone: string | undefined) {
    const zone = process.env.TZ
    process.env.TZ = 'UTC'
    const at = Date.now()
    const until = new Date(at + 60 * 60 * 1000).toISOString()
    const createdAt = new Date(at - 2 * 60 * 60 * 1000).toISOString()
    const inbox = prop({ counts: { unread: 1, unseen: 1, at } })
    await boot(inbox)
    const snoozed = item(ID1, { snoozedUntil: until, createdAt })
    const plain = item('0192f1c0-7a3b-7c1e-9d4f-000000000009', { createdAt })
    const tree = (
      <NotificationsProvider page={{ url: '/', props: { inbox } }} timeZone={timeZone} now={at}>
        <div data-snoozed="">
          <NotificationItem item={snoozed} now={at} allowedActions={['snooze']} />
        </div>
        <div data-plain="">
          <NotificationItem item={plain} now={at} allowedActions={['snooze']} />
        </div>
      </NotificationsProvider>
    )
    try {
      const run = await serverThenHydrate(tree, () => (process.env.TZ = SAO_PAULO))
      return { ...run, until, createdAt }
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  }

  // Fails if the server renders "Snoozed until" and the time's title in
  // its own zone although the provider names the user's: both jump at hydration.
  test("with the provider's timeZone the snoozed line and the time title keep their hour", async ({
    assert,
  }) => {
    const zone = process.env.TZ
    try {
      const { html, container, errors, until, createdAt, unmount } =
        await itemsInSaoPaulo(SAO_PAULO)
      const served = markup(html)
      const line = snoozedLine(served.querySelector('[data-snoozed]')!)!
      assert.include(line, hourIn(until, SAO_PAULO))
      assert.notInclude(line, hourIn(until, 'UTC'))
      const title = timeTitle(served.querySelector('[data-plain]')!)
      assert.equal(title, absoluteIn(createdAt, SAO_PAULO))
      assert.deepEqual(errors, [])
      process.env.TZ = SAO_PAULO
      assert.equal(snoozedLine(container.querySelector('[data-snoozed]')!), line)
      assert.equal(timeTitle(container.querySelector('[data-plain]')!), title)
      await unmount()
    } finally {
      mock.timers.reset()
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })

  // Fails if a provider without timeZone changes what the server renders.
  test('without timeZone the snoozed line and the title are in the server zone, as before', async ({
    assert,
  }) => {
    const zone = process.env.TZ
    try {
      const { html, container, until, createdAt, unmount } = await itemsInSaoPaulo(undefined)
      const served = markup(html)
      assert.include(snoozedLine(served.querySelector('[data-snoozed]')!)!, hourIn(until, 'UTC'))
      assert.equal(timeTitle(served.querySelector('[data-plain]')!), absoluteIn(createdAt, 'UTC'))
      process.env.TZ = SAO_PAULO
      assert.include(
        snoozedLine(container.querySelector('[data-snoozed]')!)!,
        hourIn(until, SAO_PAULO)
      )
      await unmount()
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })
  // Fails if the server counts days in its own zone although the provider names the user's.
  test("the relative time counts days in the provider's timeZone", async ({ assert }) => {
    const zone = process.env.TZ
    process.env.TZ = 'UTC'
    try {
      // Tuesday 00:30 UTC is Monday 21:30 in São Paulo; Sunday 23:30 UTC is Sunday 20:30 there.
      const at = Date.parse('2026-12-01T00:30:00Z')
      const inbox = prop({ counts: { unread: 1, unseen: 1, at } })
      await boot(inbox)
      const row = (
        <NotificationsProvider page={{ url: '/', props: { inbox } }} timeZone={SAO_PAULO} now={at}>
          <NotificationItem item={item(ID1, { createdAt: '2026-11-29T23:30:00Z' })} now={at} />
        </NotificationsProvider>
      )
      const html = withoutWindow(() => renderToString(row))
      assert.include(html, 'yesterday')
      assert.notInclude(html, '2 days ago')
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })
  // Fails if the provider's plural forms follow anything but its own locale on the server.
  test("the bell's name takes the plural form of the provider's locale", async ({ assert }) => {
    const at = Date.now()
    const inbox = prop({ counts: { unread: 3, unseen: 3, at } })
    await boot(inbox)
    const html = withoutWindow(() =>
      renderToString(
        <NotificationsProvider
          page={{ url: '/', props: { inbox } }}
          locale="ar"
          labels={{
            inbox_bell_new: { two: 'two: {count}', few: 'few: {count}', other: 'other: {count}' },
          }}
        >
          <NotificationCenter />
        </NotificationsProvider>
      )
    )
    // Arabic puts 3 in "few"; English would read "other".
    assert.include(html, 'aria-label="few: 3"')
  })
})

test.group('Server render and hydration | push on this device', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
    setPushEnvironment(null)
  })

  test('push in the prop: no control on the server, no warning, then the browser’s state and devices', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    setPushEnvironment(b.env)
    const devices: PushDevice[] = [
      {
        id: '1',
        browser: 'Safari',
        platform: 'iOS',
        activeAt: '2026-11-20T09:00:00.000Z',
        current: false,
      },
    ]
    const inbox = prop({ preferences: true, push: settings(true) })
    const bindings = fakeBindings()
    bindings.respond((req) => {
      if (req.url === `${BASE}/preferences`) return ok(PREFERENCES)
      if (req.url === `${BASE}/push/devices`) return ok({ devices })
      if (req.url.startsWith(`${BASE}/push/`)) return ok({ subscribed: true })
      return ok({ items: [], nextCursor: null, counts: inbox.counts })
    })
    initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
    await act(async () => bindings.emitPage({ inbox }))
    await act(async () => await tick(20))
    const tree = (
      <NotificationsProvider
        page={{ url: '/settings', props: { inbox } }}
        timeZone="America/Sao_Paulo"
        locale="en"
      >
        <NotificationPreferences initial={PREFERENCES} />
      </NotificationsProvider>
    )
    const { html, errors, container, unmount } = await serverThenHydrate(tree)
    assert.notInclude(html, 'data-inbox-push-device')
    assert.deepEqual(errors, [])
    await act(async () => await tick(20))
    const control = container.querySelector('[data-inbox-push-device]')!
    assert.equal(control.getAttribute('data-state'), 'on')
    assert.equal(
      container.querySelector('[data-inbox-push-other-device-name]')?.textContent,
      'Safari on iOS'
    )
    // The state the page arrived with is not announced.
    assert.equal(container.querySelector('[data-inbox-push-device-announcement]')!.textContent, '')
    await unmount()
  })

  // With preferences off the section renders alone, after hydration.
  for (const [name, push] of [
    ['push on, preferences off: nothing on the server, then the section alone', true],
    ['push off, preferences off: nothing on the server nor after', false],
  ] as const) {
    test(name, async ({ assert }) => {
      const b = browser({ permission: 'granted' })
      b.installed().subscribed()
      setPushEnvironment(b.env)
      const inbox = prop(push ? { push: settings(true) } : {})
      const bindings = fakeBindings()
      bindings.respond((req) => {
        if (req.url === `${BASE}/push/devices`) return ok({ devices: [] })
        if (req.url.startsWith(`${BASE}/push/`)) return ok({ subscribed: true })
        return ok({ items: [], nextCursor: null, counts: inbox.counts })
      })
      initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
      await act(async () => bindings.emitPage({ inbox }))
      await act(async () => await tick(20))
      const tree = (
        <NotificationsProvider page={{ url: '/settings', props: { inbox } }} locale="en">
          <NotificationPreferences />
        </NotificationsProvider>
      )
      const { html, errors, container, unmount } = await serverThenHydrate(tree)
      assert.equal(html, '')
      assert.deepEqual(errors, [])
      await act(async () => await tick(20))
      if (push) {
        assert.equal(
          container.querySelector('[data-inbox-push-device]')?.getAttribute('data-state'),
          'on'
        )
        assert.isNull(container.querySelector('table'))
      } else {
        assert.equal(container.innerHTML, '')
      }
      await unmount()
    })
  }
})

test.group('Server render and hydration | an announcement', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  // Fails if the megaphone, the screen reader's "Announcement:"
  // or `data-announcement` differ between the server and the browser, or
  // if anything time-dependent of an announcement (its end) is drawn.
  test('rendered on the server, hydrated without a warning', async ({ assert }) => {
    const at = Date.now()
    const end = new Date(at + 60_000).toISOString()
    const inbox = prop({
      counts: { unread: 1, unseen: 1, at, nextExpiry: end },
      announcements: { channels: ['notifications/announcements'], spread: 1000 },
    })
    await boot(inbox)
    const ann = item(ID1, {
      announcement: true,
      expiresAt: end,
      actor: null,
      actors: [],
      actorCount: 0,
      icon: null,
      group: null,
    })
    const [entry] = groupItems([ann])
    const tree = (
      <NotificationsProvider page={{ url: '/', props: { inbox } }} now={at}>
        <ul>
          <ItemGroup group={entry} now={at} />
        </ul>
      </NotificationsProvider>
    )
    const run = await serverThenHydrate(tree)
    assert.deepEqual(run.errors, [])
    assert.include(run.html, 'data-announcement="true"')
    assert.include(run.html, 'Announcement')
    assert.include(run.html, icons.announcement)
    const row = run.container.querySelector<HTMLElement>('[data-inbox-item]')!
    assert.equal(row.dataset.announcement, 'true')
    assert.include(
      row.querySelector('[data-inbox-title]')!.parentElement!.textContent,
      'Announcement: '
    )
    assert.notInclude(run.html, end)
    await run.unmount()
  })
})
