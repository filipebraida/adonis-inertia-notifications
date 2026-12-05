// Adapted from inertiaui/notifications (react/src/NotificationPreferences.tsx behaviour, demo-app/tests/Browser/PreferencesTest.php), MIT, © Protone Media B.V.
import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import type { HttpResponseLike } from '../../../src/client/core/inertia.ts'
import { BUSY_RETRIES, BUSY_RETRY_MS } from '../../../src/client/core/preferences_store.ts'
import { setPushEnvironment } from '../../../src/client/core/push_store.ts'
import { absoluteTime } from '../../../src/client/ui/inbox_item.ts'
import type {
  InboxPushSettings,
  InboxSharedProp,
  PreferencesResponse,
  PushDevice,
} from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import {
  IPHONE,
  browser,
  settings,
  settle,
  subscribed,
  type Answer,
  type Browser,
} from '../fake_push.ts'
import { fakeBindings, type RecordedRequest } from '../helpers.ts'
import { BASE, ok, prop, tick } from '../inbox_setup.ts'
import { digestTable } from '../react/digest_fixtures.ts'
import { PIN_TABLE } from '../react/preferences_pin.ts'
import { cleanupFrameworks, frameworks, type Framework, type ProviderProps } from './driver.ts'
import { markupOf } from './dom.ts'

/**
 * `NotificationPreferences` and `PushDevices` without render props (Vue's
 * slots), run once per framework through the driver: the scenarios of
 * `tests/client/react/notification_preferences.spec.tsx` that use none.
 * The hooks' own tests are each framework's (`usePreferences`, `usePush`).
 */

const failed: HttpResponseLike = { status: 500, headers: {}, data: {} }
const busy: HttpResponseLike = {
  status: 503,
  headers: {},
  data: { errors: [{ message: 'busy', code: 'E_INBOX_PREFERENCES_BUSY' }] },
}

/** The React spec's table: email with its own switch, a group, a locked category. */
function table(
  billing: Record<string, boolean> = { inbox: true, mail: true },
  { mail = true, locked = false }: { mail?: boolean; locked?: boolean } = {}
): PreferencesResponse {
  return {
    channels: [
      {
        key: 'inbox',
        label: 'In the app',
        globalSwitch: false,
        enabled: true,
        digest: false,
        inbox: true,
        push: false,
      },
      {
        key: 'mail',
        label: 'Email',
        globalSwitch: true,
        enabled: mail,
        digest: false,
        inbox: false,
        push: false,
      },
    ],
    groups: [{ key: 'social', label: 'Social', description: 'People you work with.' }],
    categories: [
      {
        key: 'billing',
        label: 'Billing',
        description: 'Invoices and receipts.',
        group: null,
        locked,
        channels: billing,
        frequency: null,
      },
      {
        key: 'comments',
        label: 'Comments',
        description: null,
        group: 'social',
        locked,
        channels: { inbox: true },
        frequency: null,
      },
      {
        key: 'security',
        label: 'Security',
        description: null,
        group: null,
        locked: true,
        channels: { inbox: true, mail: true },
        frequency: null,
      },
    ],
  }
}

interface Call {
  req: RecordedRequest
  resolve(res: HttpResponseLike): void
}

/** A client whose preferences requests wait for the test (`calls`). */
async function boot(fw: Framework, over: Partial<InboxSharedProp> = { preferences: true }) {
  const bindings = fakeBindings()
  const calls: Call[] = []
  bindings.respond((req) => {
    if (req.url.startsWith(`${BASE}/preferences`)) {
      return new Promise((resolve) => calls.push({ req, resolve }))
    }
    return ok({ items: [], nextCursor: null, counts: { unread: 0, unseen: 0, at: 1 } })
  })
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  await fw.act(() => {
    bindings.emitPage({ inbox: prop(over) })
  })
  const answer = async (index: number, res: HttpResponseLike) => {
    await fw.act(async () => {
      calls[index].resolve(res)
      await tick()
    })
  }
  return { bindings, client, calls, answer }
}

/**
 * Mounts `<NotificationPreferences>` (and a standalone hours editor after
 * it) in one element of the page, as the React spec renders them.
 */
async function mount(
  fw: Framework,
  props: Record<string, unknown> = {},
  opts: { standaloneEditor?: boolean; provider?: ProviderProps } = {}
) {
  const root = document.body.appendChild(document.createElement('div'))
  const view = await fw.mount('NotificationPreferences', props, opts.provider, { into: root })
  if (opts.standaloneEditor)
    await fw.mount('NotificationHoursEditor', {}, undefined, { into: root })
  const $ = <E extends Element = HTMLElement>(selector: string) => root.querySelector<E>(selector)
  const switchOf = (key: string) =>
    root.querySelector<HTMLButtonElement>(`[data-inbox-preference="${key}"]`)!
  const channelSwitch = (key: string) =>
    root.querySelector<HTMLButtonElement>(`[data-inbox-preference-channel="${key}"]`)!
  return { view, root, $, switchOf, channelSwitch }
}

const posts = (calls: Call[]) => calls.filter(({ req }) => req.method === 'post')

/** The element's text without a framework's comments. */
const html = (element: Element) => element.innerHTML.replace(/<!--[\s\S]*?-->/g, '')

const describedBy = (element: Element) =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent)

function teardown() {
  cleanupFrameworks()
  getNotificationsClient()?.destroy()
  setPushEnvironment(null)
  document.body.innerHTML = ''
}

function tableScenarios(fw: Framework) {
  test(`${fw.name}: loads on mount and shows a status while the first load runs`, async ({
    assert,
  }) => {
    const { calls, answer } = await boot(fw)
    const { $ } = await mount(fw)
    assert.lengthOf(calls, 1)
    assert.deepInclude(calls[0].req, { method: 'get', url: `${BASE}/preferences` })
    assert.equal($('[role="status"]')!.textContent, 'Loading preferences…')
    assert.isNull($('table'))
    await answer(0, ok(table()))
    assert.isNull($('[role="status"]'))
    assert.isNotNull($('table'))
  })

  test(`${fw.name}: the table: caption, a column per channel, the global row, a section per group`, async ({
    assert,
  }) => {
    const { answer } = await boot(fw)
    const { root, $ } = await mount(fw)
    await answer(0, ok(table()))
    const tableElement = $('table')!
    const caption = tableElement.querySelector('caption')!
    assert.equal(caption.textContent, 'Notification preferences')
    assert.include(caption.className, 'sr-only')
    assert.deepEqual(
      [...tableElement.querySelectorAll('thead th')].map((th) => [
        th.getAttribute('scope'),
        th.textContent,
      ]),
      [
        ['col', 'Category'],
        ['col', 'In the app'],
        ['col', 'Email'],
      ]
    )
    const bodies = [...tableElement.querySelectorAll('tbody')]
    assert.isTrue(bodies[0].hasAttribute('data-inbox-preferences-global'))
    assert.equal(bodies[1].getAttribute('data-inbox-preference-group'), '')
    assert.equal(bodies[2].getAttribute('data-inbox-preference-group'), 'social')
    assert.lengthOf(bodies, 3)
    const global = bodies[0].querySelector('th[scope="row"]')!
    assert.include(global.textContent, 'All notifications')
    assert.include(global.textContent, 'except those that are always on')
    assert.lengthOf(bodies[0].querySelectorAll('[role="switch"]'), 1)
    assert.equal(
      root.querySelector('[data-inbox-preference-channel="mail"]')!.getAttribute('aria-label'),
      'All notifications: Email'
    )
    const heading = bodies[2].querySelector('th[scope="rowgroup"]')!
    assert.equal(heading.getAttribute('colspan'), '3')
    assert.include(heading.textContent, 'Social')
    assert.include(heading.textContent, 'People you work with.')
    const billing = bodies[1].querySelector('[data-inbox-preference-category="billing"]')!
    const name = billing.querySelector('th[scope="row"]')!
    assert.include(name.textContent, 'Billing')
    assert.include(name.textContent, 'Invoices and receipts.')
    assert.notInclude(name.textContent, 'Always on')
    assert.lengthOf(billing.querySelectorAll('td'), 2)
    const comments = bodies[2].querySelector('[data-inbox-preference-category="comments"]')!
    assert.lengthOf(comments.querySelectorAll('td'), 2)
    assert.lengthOf(comments.querySelectorAll('[role="switch"]'), 1)
  })

  test(`${fw.name}: a switch is a button with role switch, its state, its name and its key`, async ({
    assert,
  }) => {
    const { answer } = await boot(fw)
    const { switchOf } = await mount(fw)
    await answer(0, ok(table({ inbox: true, mail: false })))
    const mail = switchOf('billing.mail')
    assert.equal(mail.tagName, 'BUTTON')
    assert.equal(mail.type, 'button')
    assert.equal(mail.getAttribute('role'), 'switch')
    assert.equal(mail.getAttribute('aria-checked'), 'false')
    assert.equal(mail.getAttribute('aria-label'), 'Billing: Email')
    assert.isNull(mail.getAttribute('aria-disabled'))
    assert.equal(switchOf('billing.inbox').getAttribute('aria-checked'), 'true')
  })

  test(`${fw.name}: a click turns a switch over at once and saves only that switch`, async ({
    assert,
  }) => {
    const { calls, answer } = await boot(fw)
    const { switchOf } = await mount(fw)
    await answer(0, ok(table()))
    await fw.act(() => fireEvent.click(switchOf('billing.mail')))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
    assert.deepInclude(posts(calls)[0].req, {
      method: 'post',
      url: `${BASE}/preferences`,
      data: { preferences: { billing: { mail: false } } },
    })
    await answer(1, ok(table({ inbox: true, mail: false })))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
  })

  test(`${fw.name}: Space and Enter reach the switch as a native button: focusable, enabled, a click each`, async ({
    assert,
  }) => {
    const { calls, answer } = await boot(fw)
    const { switchOf } = await mount(fw)
    await answer(0, ok(table()))
    const mail = switchOf('billing.mail')
    mail.focus()
    assert.strictEqual(document.activeElement, mail)
    assert.isFalse(mail.disabled)
    assert.isFalse(mail.hasAttribute('tabindex'))
    await fw.act(() => {
      fireEvent.keyDown(mail, { key: 'Enter' })
      fireEvent.keyDown(mail, { key: ' ' })
    })
    assert.lengthOf(posts(calls), 0)
    await fw.act(() => fireEvent.click(mail))
    assert.equal(mail.getAttribute('aria-checked'), 'false')
    assert.lengthOf(posts(calls), 1)
  })

  test(`${fw.name}: a locked category: the badge, its switches on, aria-disabled in the tab order, a click does nothing`, async ({
    assert,
  }) => {
    const { calls, answer } = await boot(fw)
    const { root, switchOf } = await mount(fw)
    await answer(0, ok(table()))
    const row = root.querySelector('[data-inbox-preference-category="security"]')!
    assert.include(row.querySelector('th')!.textContent, 'Always on')
    const mail = switchOf('security.mail')
    assert.equal(mail.getAttribute('aria-checked'), 'true')
    assert.equal(mail.getAttribute('aria-disabled'), 'true')
    assert.isFalse(mail.disabled)
    assert.match(mail.getAttribute('aria-label')!, /, Always on$/)
    assert.isFalse(mail.hasAttribute('tabindex'))
    await fw.act(() => fireEvent.click(mail))
    assert.equal(mail.getAttribute('aria-checked'), 'true')
    assert.lengthOf(posts(calls), 0)
  })

  test(`${fw.name}: the global switch turns the channel off: its column reads off and disabled, the choices stay`, async ({
    assert,
  }) => {
    const { calls, answer } = await boot(fw)
    const { switchOf, channelSwitch } = await mount(fw)
    await answer(0, ok(table()))
    assert.equal(channelSwitch('mail').getAttribute('aria-checked'), 'true')
    await fw.act(() => fireEvent.click(channelSwitch('mail')))
    assert.equal(channelSwitch('mail').getAttribute('aria-checked'), 'false')
    assert.deepInclude(posts(calls)[0].req, { data: { channels: { mail: false } } })
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
    assert.equal(switchOf('billing.mail').getAttribute('aria-disabled'), 'true')
    assert.match(
      switchOf('billing.mail').getAttribute('aria-label')!,
      /, Email is turned off in All notifications$/
    )
    await fw.act(() => fireEvent.click(switchOf('billing.mail')))
    assert.lengthOf(posts(calls), 1)
    await answer(1, ok(table(undefined, { mail: false })))
    await fw.act(() => fireEvent.click(channelSwitch('mail')))
    await answer(2, ok(table()))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'true')
    assert.isNull(switchOf('billing.mail').getAttribute('aria-disabled'))
  })

  test(`${fw.name}: a save that fails puts the switch back and shows the error toast`, async ({
    assert,
  }) => {
    const { client, answer } = await boot(fw)
    const { switchOf } = await mount(fw)
    await answer(0, ok(table()))
    await fw.act(() => fireEvent.click(switchOf('billing.mail')))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
    await answer(1, failed)
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'true')
    const toasts = client.toast.store.getSnapshot().toasts
    assert.lengthOf(toasts, 1)
    assert.equal(toasts[0].type, 'error')
    assert.equal(toasts[0].title, 'Your preferences could not be saved.')
  })

  // Task 6 review: fails if a save answered after a newer one of another
  // switch puts that newer switch back (each answer counts for its own cell).
  test(`${fw.name}: two switches saved, answered out of order: both stay as clicked`, async ({
    assert,
  }) => {
    const { calls, answer } = await boot(fw)
    const { switchOf } = await mount(fw)
    await answer(0, ok(table()))
    await fw.act(() => fireEvent.click(switchOf('billing.mail')))
    await fw.act(() => fireEvent.click(switchOf('billing.inbox')))
    assert.lengthOf(posts(calls), 2)
    const [first, second] = posts(calls).map((call) => calls.indexOf(call))
    // The newer save answers first, then the older one with the table as it
    // was before the newer one.
    await answer(second, ok(table({ inbox: false, mail: false })))
    await answer(first, ok(table({ inbox: true, mail: false })))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
    assert.equal(switchOf('billing.inbox').getAttribute('aria-checked'), 'false')
  })

  // Task 6 review: fails if a busy server (503) that stays busy is not, in
  // the end, a switch put back and the error toast, in either framework.
  test(`${fw.name}: a save the server stays busy for (503) goes back with the error toast`, async ({
    assert,
  }) => {
    const { client, calls, answer } = await boot(fw)
    const { switchOf } = await mount(fw)
    await answer(0, ok(table()))
    await fw.act(() => fireEvent.click(switchOf('billing.mail')))
    for (let attempt = 0; attempt <= BUSY_RETRIES; attempt++) {
      // Each retry waits BUSY_RETRY_MS; the switch stays as clicked meanwhile.
      await fw.act(async () => await tick(attempt === 0 ? 0 : BUSY_RETRY_MS + 50))
      assert.lengthOf(posts(calls), attempt + 1)
      assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
      await answer(calls.indexOf(posts(calls)[attempt]), busy)
    }
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'true')
    const toasts = client.toast.store.getSnapshot().toasts
    assert.lengthOf(toasts, 1)
    assert.equal(toasts[0].type, 'error')
    assert.equal(toasts[0].title, 'Your preferences could not be saved.')
  }).timeout(8000)

  test(`${fw.name}: the first load fails: the error and a retry that loads again`, async ({
    assert,
  }) => {
    const { calls, answer } = await boot(fw)
    const { $ } = await mount(fw)
    await answer(0, failed)
    const error = $('[data-inbox-preferences-error]')!
    assert.include(error.textContent, 'The preferences could not be loaded.')
    assert.equal(
      error.querySelector('[role="alert"]')?.textContent,
      'The preferences could not be loaded.'
    )
    assert.isNull($('table'))
    const retry = $<HTMLButtonElement>('[data-inbox-preferences-retry]')!
    assert.equal(retry.textContent, 'Try again')
    await fw.act(() => fireEvent.click(retry))
    assert.lengthOf(calls, 2)
    assert.isNotNull($('[role="status"]'))
    await answer(1, ok(table()))
    assert.isNotNull($('table'))
    assert.isNull($('[data-inbox-preferences-error]'))
  })

  test(`${fw.name}: a reload that fails keeps the table with an inline error; the retry shows its progress`, async ({
    assert,
  }) => {
    const { client, calls, answer } = await boot(fw)
    const { $, switchOf } = await mount(fw)
    await answer(0, ok(table()))
    assert.isNull($('[data-inbox-preferences]')!.getAttribute('aria-busy'))
    await fw.act(() => void client.preferences.load())
    assert.isNull($('[data-inbox-preferences]')!.getAttribute('aria-busy'))
    await answer(1, failed)
    assert.isNull($('[data-inbox-preferences]')!.getAttribute('aria-busy'))
    const inline = $('[data-inbox-preferences-reload-error]')!
    assert.include(inline.textContent, 'The latest preferences could not be loaded.')
    assert.equal(
      inline.querySelector('[role="alert"]')?.textContent,
      'The latest preferences could not be loaded.'
    )
    assert.isNotNull($('table'))
    assert.isNull(switchOf('billing.mail').getAttribute('aria-disabled'))
    const retry = () => $<HTMLButtonElement>('[data-inbox-preferences-retry]')!
    await fw.act(() => fireEvent.click(retry()))
    assert.lengthOf(calls, 3)
    assert.isNotNull($('table'))
    assert.equal($('[data-inbox-preferences]')!.getAttribute('aria-busy'), 'true')
    assert.equal(retry().getAttribute('aria-busy'), 'true')
    assert.equal(retry().getAttribute('aria-disabled'), 'true')
    assert.isNotNull(retry().querySelector('svg'))
    await fw.act(() => fireEvent.click(retry()))
    assert.lengthOf(calls, 3)
    await answer(2, ok(table()))
    assert.isNull($('[data-inbox-preferences-reload-error]'))
    assert.isNull($('[data-inbox-preferences]')!.getAttribute('aria-busy'))
  })

  test(`${fw.name}: the load on mount over a table already shown is invisible: no busy table, no spinner`, async ({
    assert,
  }) => {
    const { calls, answer } = await boot(fw)
    const { $ } = await mount(fw, { initial: table() })
    assert.lengthOf(calls, 1)
    assert.isNull($('[data-inbox-preferences]')!.getAttribute('aria-busy'))
    assert.isNull($('[role="status"]'))
    await answer(0, ok(table()))
    assert.isNull($('[data-inbox-preferences]')!.getAttribute('aria-busy'))
  })

  test(`${fw.name}: after a user switch the previous user's initial is not shown again: loading, then the new table`, async ({
    assert,
  }) => {
    const { bindings, calls, answer } = await boot(fw, { preferences: true, identity: 'user-1' })
    const first = table({ inbox: true, mail: false })
    const { $, view, switchOf } = await mount(fw, { initial: first })
    await answer(0, ok(first))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
    await fw.act(async () => {
      bindings.emitPage({ inbox: prop({ preferences: true, identity: 'user-2' }) })
      await tick()
    })
    assert.isNull($('table'))
    assert.isNotNull($('[role="status"]'))
    const reload = calls.length - 1
    assert.deepInclude(calls[reload].req, { method: 'get', url: `${BASE}/preferences` })
    await answer(reload, ok(table()))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'true')
    await fw.act(async () => {
      bindings.emitPage({ inbox: prop({ preferences: true, identity: 'user-3' }) })
      await tick()
    })
    assert.isNotNull($('[role="status"]'))
    await view.update({ initial: table({ inbox: false, mail: false }) })
    await fw.act(() => tick())
    assert.isNull($('[role="status"]'))
    assert.equal(switchOf('billing.inbox').getAttribute('aria-checked'), 'false')
  })

  test(`${fw.name}: renders nothing and loads nothing while the app has no preferences`, async ({
    assert,
  }) => {
    const { calls, bindings } = await boot(fw, {})
    const { root } = await mount(fw)
    await fw.act(() => tick())
    assert.equal(root.textContent, '')
    assert.isNull(root.querySelector('*:not(div:empty)'))
    assert.lengthOf(calls, 0)
    await fw.act(async () => {
      bindings.emitPage({ inbox: prop({ preferences: true }) })
      await tick()
    })
    assert.lengthOf(calls, 1)
  })

  test(`${fw.name}: every category locked: the empty text`, async ({ assert }) => {
    const { answer } = await boot(fw)
    const { $ } = await mount(fw)
    await answer(0, ok(table(undefined, { locked: true })))
    assert.equal(
      $('[data-inbox-preferences-empty]')!.textContent,
      'There are no notification preferences you can change.'
    )
    assert.isNull($('table'))
  })

  test(`${fw.name}: every category locked and a reload fails: the empty text with the inline error and retry`, async ({
    assert,
  }) => {
    const { client, calls, answer } = await boot(fw)
    const { $ } = await mount(fw)
    await answer(0, ok(table(undefined, { locked: true })))
    assert.isNull($('[data-inbox-preferences-reload-error]'))
    await fw.act(() => void client.preferences.load())
    await answer(1, failed)
    assert.isNotNull($('[data-inbox-preferences-empty]'))
    assert.include(
      $('[data-inbox-preferences-reload-error]')!.textContent,
      'The latest preferences could not be loaded.'
    )
    await fw.act(() => fireEvent.click($<HTMLButtonElement>('[data-inbox-preferences-retry]')!))
    assert.lengthOf(calls, 3)
    await answer(2, ok(table(undefined, { locked: true })))
    assert.isNull($('[data-inbox-preferences-reload-error]'))
    assert.isNotNull($('[data-inbox-preferences-empty]'))
  })

  test(`${fw.name}: initial shows the table at once, without a spinner, and loads the current one after`, async ({
    assert,
  }) => {
    const { calls, answer } = await boot(fw)
    const { $, switchOf } = await mount(fw, { initial: table({ inbox: true, mail: false }) })
    assert.isNull($('[role="status"]'))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
    assert.lengthOf(calls, 1)
    await answer(0, ok(table()))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'true')
  })

  test(`${fw.name}: labels and classes apply`, async ({ assert }) => {
    const { answer } = await boot(fw)
    const { $ } = await mount(fw, {
      labels: { title: 'Choices', toggle: '{channel} for {category}' },
      classes: {
        preferences: 'own-root',
        table: 'own-table',
        switch: 'own-switch',
        row: 'own-row',
        head: 'own-head',
        label: 'own-label',
        description: 'own-description',
        badge: 'own-badge',
        group: 'own-group',
      },
    })
    await answer(0, ok(table()))
    assert.equal($('caption')!.textContent, 'Choices')
    assert.equal(
      $('[data-inbox-preference="billing.mail"]')!.getAttribute('aria-label'),
      'Email for Billing'
    )
    assert.include($('[data-inbox-preferences]')!.className, 'own-root')
    assert.include($('table')!.className, 'own-table')
    assert.include($('[data-inbox-preference="billing.mail"]')!.className, 'own-switch')
    assert.include($('[data-inbox-preference-category="billing"]')!.className, 'own-row')
    assert.include($('thead th')!.className, 'own-head')
    assert.include($('th[scope="rowgroup"]')!.className, 'own-group')
    assert.isNotNull($('[data-inbox-preference-category="security"] .own-badge'))
    assert.isNotNull($('[data-inbox-preference-category="billing"] .own-label'))
    assert.isNotNull($('[data-inbox-preference-category="billing"] .own-description'))
  })

  test(`${fw.name}: the provider's texts fill the labels the component was not given`, async ({
    assert,
  }) => {
    const { answer } = await boot(fw)
    const { root } = await mount(
      fw,
      {},
      {
        provider: {
          page: { url: '/', props: { inbox: prop({ preferences: true }) } },
          labels: { inbox_preferences_category: 'Categoria', inbox_preferences_locked: 'Sempre' },
        },
      }
    )
    await answer(0, ok(table()))
    assert.equal(root.querySelector('thead th')!.textContent, 'Categoria')
    assert.include(
      root.querySelector('[data-inbox-preference-category="security"]')!.textContent,
      'Sempre'
    )
  })

  test(`${fw.name}: a change of the provider's locale reads the table again, keeping it shown`, async ({
    assert,
  }) => {
    const { calls, answer } = await boot(fw)
    const page = { url: '/', props: { inbox: prop({ preferences: true }) } }
    const { root, view } = await mount(fw, {}, { provider: { page, locale: 'en' } })
    await answer(0, ok(table()))
    assert.lengthOf(calls, 1)
    await view.update({}, { page, locale: 'pt-BR' })
    assert.lengthOf(calls, 2)
    assert.isNotNull(root.querySelector('table'))
    assert.isNull(root.querySelector('[role="status"]'))
    assert.isNull(root.querySelector('[data-inbox-preferences]')!.getAttribute('aria-busy'))
    const translated = table()
    translated.categories[0].label = 'Cobrança'
    await answer(1, ok(translated))
    assert.include(root.textContent, 'Cobrança')
    await view.update({}, { page, locale: 'pt-BR' })
    assert.lengthOf(calls, 2)
  })

  test(`${fw.name}: renders the table on the server from initial, under the provider`, async ({
    assert,
  }) => {
    const page = { url: '/', props: { inbox: prop({ preferences: true }) } }
    const server = await fw.renderToString(
      'NotificationPreferences',
      { initial: table() },
      { page }
    )
    assert.include(server, '<table')
    assert.include(server, 'data-inbox-preference="billing.mail"')
    assert.notInclude(server, 'role="status"')
    const off = await fw.renderToString(
      'NotificationPreferences',
      { initial: table() },
      { page: { url: '/', props: { inbox: prop() } } }
    )
    assert.equal(off.replace(/<!--[\s\S]*?-->/g, ''), '')
  })

  test(`${fw.name}: the server's table hydrates without a warning, then loads the current one`, async ({
    assert,
  }) => {
    const page = { url: '/', props: { inbox: prop({ preferences: true }) } }
    const initial = digestTable()
    const server = await fw.renderToString('NotificationPreferences', { initial }, { page })
    const { calls, answer } = await boot(fw)
    const hydrated = await fw.hydrate(server, 'NotificationPreferences', { initial }, { page })
    assert.deepEqual(hydrated.warnings, [])
    assert.lengthOf(calls, 1)
    const root = document.querySelector('[data-inbox-preferences]')!
    assert.equal(
      root.querySelector<HTMLSelectElement>('[data-inbox-frequency="billing"]')!.value,
      'daily'
    )
    assert.isNotNull(root.querySelector('[data-inbox-hours]'))
    await answer(0, ok(digestTable({ frequency: 'weekly' })))
    assert.equal(
      root.querySelector<HTMLSelectElement>('[data-inbox-frequency="billing"]')!.value,
      'weekly'
    )
    hydrated.unmount()
  })
}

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

/** A client in the browser `b`, on a page whose prop has `push` (unless null), with the pinned table. */
async function bootPush(
  fw: Framework,
  b: Browser,
  push: InboxPushSettings | null,
  opts: {
    devices?: PushDevice[]
    answer?: Answer
    locale?: string
    timeZone?: string
    preferences?: boolean
    /** What renders under the provider; `NotificationPreferences` by default. */
    component?: string
    props?: Record<string, unknown>
    table?: PreferencesResponse
  } = {}
) {
  setPushEnvironment(b.env)
  const bindings = fakeBindings()
  let devices = opts.devices ?? []
  let saved = opts.table ?? PIN_TABLE
  bindings.respond((req) => {
    if (req.url === `${BASE}/preferences` && req.method === 'post') {
      const choices = (req.data?.preferences ?? {}) as Record<string, Record<string, boolean>>
      saved = {
        ...saved,
        categories: saved.categories.map((category) => ({
          ...category,
          channels: { ...category.channels, ...choices[category.key] },
        })),
      }
      return ok(saved)
    }
    if (req.url === `${BASE}/preferences`) return ok(saved)
    if (req.url.startsWith(`${BASE}/push/`)) {
      if (opts.answer) return opts.answer(req)
      if (req.method === 'delete') {
        devices = devices.filter((device) => !req.url.endsWith(`/${device.id}`))
        return ok({ devices })
      }
      if (req.url.endsWith('/push/devices')) return ok({ devices })
      return subscribed(req.url.endsWith('/push/subscribe'))
    }
    return ok({ items: [], nextCursor: null, counts: { unread: 0, unseen: 0, at: 1 } })
  })
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  const inbox = prop({
    ...(opts.preferences === false ? {} : { preferences: true }),
    ...(push ? { push } : {}),
  })
  await fw.act(() => bindings.emitPage({ inbox }))
  const root = document.body.appendChild(document.createElement('div'))
  const view = await fw.mount(
    opts.component ?? 'NotificationPreferences',
    opts.props ?? {},
    { page: { url: '/settings', props: { inbox } }, locale: opts.locale, timeZone: opts.timeZone },
    { into: root }
  )
  await fw.act(() => settle())
  const $ = <E extends Element = HTMLElement>(selector: string) => root.querySelector<E>(selector)
  const control = () => $('[data-inbox-push-device]')
  const status = () => $('[data-inbox-push-device-status]')?.textContent ?? null
  const announced = () => $('[data-inbox-push-device-announcement]')?.textContent ?? null
  const button = () => $<HTMLButtonElement>('[data-inbox-push-device-button]')
  return { client, bindings, view, root, $, control, status, announced, button }
}

const PINNED = () => readFileSync('tests/fixtures/preferences_markup.html', 'utf8').trim()
const pinnedMarkup = () => {
  const element = document.createElement('div')
  element.innerHTML = PINNED()
  return markupOf(element.firstElementChild!)
}
/** The mounted markup, framework comments and the driver's container out. */
const mountedMarkup = (root: Element) => markupOf(root.firstElementChild!.firstElementChild!)

function pushScenarios(fw: Framework) {
  test(`${fw.name}: without push in the prop, it renders exactly what it rendered before`, async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { root, bindings } = await bootPush(fw, b, null)
    assert.equal(mountedMarkup(root), pinnedMarkup())
    assert.notInclude(
      bindings.requests.map((r) => r.url),
      `${BASE}/push/devices`
    )
    assert.equal(b.calls.getRegistration, 0)
  })

  test(`${fw.name}: digests and hours off: exactly the markup of before, whatever else the answer says`, async ({
    assert,
  }) => {
    const stage6 = (over: Partial<PreferencesResponse>): PreferencesResponse => ({
      ...PIN_TABLE,
      ...over,
    })
    for (const answer of [
      PIN_TABLE,
      stage6({ frequencies: ['instant', 'daily'], timezone: null }),
      stage6({
        categories: PIN_TABLE.categories.map((category) =>
          category.key === 'billing' ? { ...category, frequency: 'daily' } : category
        ),
      }),
    ]) {
      const b = browser({ permission: 'granted' })
      const { root } = await bootPush(fw, b, null, { table: answer })
      assert.equal(mountedMarkup(root), pinnedMarkup())
      teardown()
    }
  })

  test(`${fw.name}: off: below the table, its name, its state and the button that turns it on`, async ({
    assert,
  }) => {
    const { control, status, announced, button, root } = await bootPush(fw, browser(), settings())
    const element = control()!
    assert.equal(element.getAttribute('data-state'), 'off')
    assert.notEqual(
      root.querySelector('table')!.compareDocumentPosition(element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      0
    )
    assert.equal(
      element.querySelector('[data-inbox-push-device-title]')!.textContent,
      'Push notifications on this device'
    )
    assert.equal(
      status(),
      'Off. Turn them on to get notifications on this device, even when the app is closed.'
    )
    assert.equal(announced(), '')
    assert.equal(
      element.querySelector('[data-inbox-push-device-announcement]')!.getAttribute('aria-live'),
      'polite'
    )
    assert.equal(button()!.textContent, 'Turn on for this device')
    assert.equal(button()!.getAttribute('type'), 'button')
    assert.equal(element.getAttribute('role'), 'group')
    assert.equal(
      document.getElementById(element.getAttribute('aria-labelledby')!)!.textContent,
      'Push notifications on this device'
    )
  })

  test(`${fw.name}: a click turns it on: busy while it runs, then on, each change announced`, async ({
    assert,
  }) => {
    const b = browser()
    let answer!: (res: HttpResponseLike) => void
    const { control, status, announced, button } = await bootPush(fw, b, settings(), {
      answer: (req) =>
        req.url.endsWith('/push/subscribe')
          ? new Promise((resolve) => (answer = resolve))
          : ok({ devices: [] }),
    })
    await fw.act(async () => {
      fireEvent.click(button()!)
      await settle()
    })
    assert.equal(b.Notification.requests, 1)
    assert.equal(control()!.getAttribute('data-state'), 'busy')
    assert.equal(control()!.getAttribute('aria-busy'), 'true')
    assert.equal(button()!.getAttribute('aria-disabled'), 'true')
    assert.equal(status(), 'Turning on…')
    assert.equal(announced(), 'Turning on…')
    await fw.act(() => fireEvent.click(button()!))
    assert.equal(b.Notification.requests, 1)
    await fw.act(async () => {
      answer(subscribed(true))
      await settle()
    })
    assert.equal(control()!.getAttribute('data-state'), 'on')
    assert.equal(button()!.textContent, 'Turn off')
    assert.equal(
      announced(),
      'On. This device gets the categories you chose for push notifications.'
    )
  })

  test(`${fw.name}: each state: its data-state, its text, and a button only where one helps`, async ({
    assert,
  }) => {
    const cases: Array<[Browser, string, string | null]> = [
      [browser({ permission: 'denied' }), 'blocked', null],
      [browser({ secure: false, serviceWorker: false, pushManager: false }), 'insecure', null],
      [
        browser({ userAgent: IPHONE, pushManager: false, notification: false }),
        'home-screen',
        null,
      ],
    ]
    for (const [b, state, label] of cases) {
      const { control, button, status } = await bootPush(fw, b, settings())
      assert.equal(control()!.getAttribute('data-state'), state, state)
      assert.isNotEmpty(status())
      assert.equal(button()?.textContent ?? null, label, state)
      teardown()
    }
    const failing = browser()
    const { control, button, announced } = await bootPush(fw, failing, settings(), {
      answer: () => ({ status: 500, headers: {}, data: {} }),
    })
    await fw.act(async () => {
      fireEvent.click(button()!)
      await settle()
    })
    assert.equal(control()!.getAttribute('data-state'), 'failed')
    assert.equal(button()!.textContent, 'Try again')
    assert.equal(announced(), 'Push notifications could not be turned on for this device.')
  })

  test(`${fw.name}: hidden in a browser without web push`, async ({ assert }) => {
    const { control, root } = await bootPush(fw, browser({ pushManager: false }), settings())
    assert.isNull(control())
    assert.isNotNull(root.querySelector('table'))
  })

  test(`${fw.name}: the other devices: a list with a heading, each named, when active, and its remove`, async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { $, root, bindings } = await bootPush(fw, b, settings(true), {
      devices: [laptop, phone, tablet],
      locale: 'en',
    })
    assert.include(
      bindings.requests.map((r) => `${r.method} ${r.url}`),
      `get ${BASE}/push/devices`
    )
    const list = $('[data-inbox-push-other-devices] ul')!
    const heading = $('[data-inbox-push-other-devices] h3')!
    assert.equal(heading.textContent, 'Other devices with push notifications')
    assert.equal(list.getAttribute('aria-labelledby'), heading.id)
    const rows = [...root.querySelectorAll('[data-inbox-push-other-device]')]
    assert.deepEqual(
      rows.map((row) => row.getAttribute('data-inbox-push-other-device')),
      ['1', '3']
    )
    assert.equal(
      rows[0].querySelector('[data-inbox-push-other-device-name]')!.textContent,
      'Safari on iOS'
    )
    const time = rows[0].querySelector('time')!
    assert.equal(time.getAttribute('datetime'), phone.activeAt)
    assert.match(time.textContent!, /^Active /)
    assert.isNotEmpty(time.getAttribute('title'))
    const remove = rows[0].querySelector('[data-inbox-push-other-device-remove]')!
    assert.equal(remove.getAttribute('aria-label'), 'Remove Safari on iOS')
    assert.equal(remove.textContent, 'Remove')
  })

  test(`${fw.name}: the first render of the list: the browser’s zone, not the provider’s`, async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { $ } = await bootPush(fw, b, settings(true), {
      devices: [phone],
      locale: 'en',
      timeZone: 'Pacific/Kiritimati',
    })
    const time = $('[data-inbox-push-other-device="1"] time')!
    assert.equal(time.getAttribute('title'), absoluteTime(phone.activeAt, 'en'))
    assert.notEqual(
      time.getAttribute('title'),
      absoluteTime(phone.activeAt, 'en', 'Pacific/Kiritimati')
    )
  })

  test(`${fw.name}: removing a device: it leaves at once, and the focus goes to the next one`, async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { $, root } = await bootPush(fw, b, settings(true), { devices: [laptop, phone, tablet] })
    const first = $<HTMLButtonElement>('[data-inbox-push-other-device="1"] button')!
    first.focus()
    await fw.act(async () => {
      fireEvent.click(first)
      await settle()
    })
    assert.deepEqual(
      [...root.querySelectorAll('[data-inbox-push-other-device]')].map((row) =>
        row.getAttribute('data-inbox-push-other-device')
      ),
      ['3']
    )
    assert.strictEqual(document.activeElement, $('[data-inbox-push-other-device="3"] button'))
    await fw.act(async () => {
      fireEvent.click($('[data-inbox-push-other-device="3"] button')!)
      await settle()
    })
    assert.isNull($('[data-inbox-push-other-devices]'))
    assert.strictEqual(document.activeElement, $('[data-inbox-push-device-button]'))
  })

  test(`${fw.name}: a removal that fails puts the device back and shows the error toast`, async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { $, client } = await bootPush(fw, b, settings(true), {
      answer: (req) => {
        if (req.method === 'delete') return { status: 500, headers: {}, data: {} }
        if (req.url.endsWith('/push/devices')) return ok({ devices: [laptop, phone] })
        return subscribed(true)
      },
    })
    await fw.act(async () => {
      fireEvent.click($('[data-inbox-push-other-device="1"] button')!)
      await settle()
    })
    assert.isNotNull($('[data-inbox-push-other-device="1"]'))
    assert.include(
      client.toast.store.getSnapshot().toasts.map((t) => t.title),
      'The device could not be removed.'
    )
  })

  test(`${fw.name}: the push switch of a category off in the app: aria-disabled, and its name says why`, async ({
    assert,
  }) => {
    const { $ } = await bootPush(fw, browser(), settings())
    assert.isNull($('[data-inbox-preference="billing.push"]')!.getAttribute('aria-disabled'))
    await fw.act(async () => {
      fireEvent.click($('[data-inbox-preference="billing.inbox"]')!)
      await settle()
    })
    const push = $('[data-inbox-preference="billing.push"]')!
    assert.equal(push.getAttribute('aria-disabled'), 'true')
    assert.equal(push.getAttribute('aria-checked'), 'false')
    assert.equal(push.getAttribute('aria-label'), 'Billing: Push, Turn on In the app to use Push')
  })

  test(`${fw.name}: push on, preferences off: the device section alone, with the other devices, no table`, async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { root, $, control, bindings } = await bootPush(fw, b, settings(true), {
      preferences: false,
      devices: [laptop, phone],
    })
    assert.equal(control()?.getAttribute('data-state'), 'on')
    assert.equal($('[data-inbox-push-other-device-name]')?.textContent, 'Safari on iOS')
    assert.isNull($('table'))
    assert.isNull($('[data-inbox-preferences-loading]'))
    assert.isNull($('[data-inbox-preferences-error]'))
    assert.notInclude(
      bindings.requests.map((r) => r.url),
      `${BASE}/preferences`
    )
    const top = root.firstElementChild!.firstElementChild!
    assert.isTrue(top.hasAttribute('data-inbox-preferences'))
    assert.deepEqual(
      [...top.children].map((child) => child.hasAttribute('data-inbox-push-device')),
      [true]
    )
  })

  test(`${fw.name}: push off, preferences off: nothing at all, as before`, async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { root, bindings } = await bootPush(fw, b, null, { preferences: false })
    assert.equal(html(root.firstElementChild!), '')
    assert.deepEqual(bindings.requests, [])
    assert.equal(b.calls.getRegistration, 0)
  })

  test(`${fw.name}: push turned off on a later page, preferences off: the section leaves`, async ({
    assert,
  }) => {
    const b = browser()
    const { root, control, bindings } = await bootPush(fw, b, settings(), { preferences: false })
    assert.isNotNull(control())
    await fw.act(async () => {
      bindings.emitPage({ inbox: prop({ counts: { unread: 0, unseen: 0, at: 9 } }) })
      await settle()
    })
    assert.equal(html(root.firstElementChild!), '')
  })

  test(`${fw.name}: <PushDevices>: the device section anywhere, with its own labels and classes`, async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { root, $, control } = await bootPush(fw, b, settings(true), {
      devices: [laptop, phone],
      component: 'PushDevices',
      props: {
        labels: { pushDevice: 'This browser', pushDevices: 'Elsewhere' },
        classes: { push: 'my-push', label: 'my-label', description: 'my-description' },
      },
    })
    assert.equal(control()?.getAttribute('data-state'), 'on')
    assert.include(control()!.className, 'my-push')
    assert.include($('[data-inbox-push-device-title]')!.className, 'my-label')
    assert.include($('[data-inbox-push-device-status]')!.className, 'my-description')
    assert.equal($('[data-inbox-push-device-title]')?.textContent, 'This browser')
    assert.equal($('[data-inbox-push-other-devices] h3')?.textContent, 'Elsewhere')
    assert.isNull($('table'))
    assert.isNull($('[data-inbox-preferences]'))
    assert.isTrue(root.firstElementChild!.firstElementChild!.hasAttribute('data-inbox-push-device'))
  })

  test(`${fw.name}: <PushDevices> renders nothing while the app sends no pushes`, async ({
    assert,
  }) => {
    const b = browser()
    const { root } = await bootPush(fw, b, null, { component: 'PushDevices' })
    assert.equal(html(root.firstElementChild!), '')
    assert.equal(b.calls.getRegistration, 0)
  })

  test(`${fw.name}: <PushDevices> renders nothing on the server, and hydrates clean`, async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    setPushEnvironment(b.env)
    const inbox = prop({ preferences: true, push: settings(true) })
    const page = { url: '/settings', props: { inbox } }
    const server = await fw.renderToString('PushDevices', {}, { page })
    assert.equal(server.replace(/<!--[\s\S]*?-->/g, ''), '')
    const bindings = fakeBindings()
    bindings.respond((req) =>
      req.url.endsWith('/push/devices') ? ok({ devices: [laptop, phone] }) : subscribed(true)
    )
    initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
    await fw.act(() => bindings.emitPage({ inbox }))
    const hydrated = await fw.hydrate(server, 'PushDevices', {}, { page })
    assert.deepEqual(hydrated.warnings, [])
    await fw.act(() => settle())
    assert.equal(
      document.querySelector('[data-inbox-push-device]')?.getAttribute('data-state'),
      'on'
    )
    hydrated.unmount()
  })
}

function frequencyScenarios(fw: Framework) {
  const select = (root: Element, category: string) =>
    root.querySelector<HTMLSelectElement>(`[data-inbox-frequency="${category}"]`)

  test(`${fw.name}: a Frequency column after the channels, a menu per category with a frequency`, async ({
    assert,
  }) => {
    const { answer } = await boot(fw)
    const { root, $ } = await mount(fw)
    await answer(0, ok(digestTable({ notificationHours: null })))
    assert.deepEqual(
      [...root.querySelectorAll('thead th')].map((th) => th.textContent),
      ['Category', 'In the app', 'Email', 'Frequency']
    )
    const menu = select(root, 'billing')!
    assert.equal(menu.tagName, 'SELECT')
    assert.equal(menu.getAttribute('aria-label'), 'Billing: frequency')
    assert.equal(menu.value, 'daily')
    assert.deepEqual(
      [...menu.options].map((option) => [option.value, option.textContent, option.selected]),
      [
        ['instant', 'Instantly', false],
        ['hourly', 'Hourly digest', false],
        ['daily', 'Daily digest', true],
        ['weekly', 'Weekly digest', false],
      ]
    )
    assert.isNull(menu.getAttribute('aria-disabled'))
    assert.isNull(menu.getAttribute('aria-describedby'))
    const comments = root.querySelector('[data-inbox-preference-category="comments"]')!
    assert.lengthOf(comments.querySelectorAll('td'), 3)
    assert.isNull(select(root, 'comments'))
    assert.isNull(select(root, 'security'))
    assert.lengthOf($('[data-inbox-preferences-global] tr')!.querySelectorAll('td'), 3)
    assert.equal($('th[scope="rowgroup"]')!.getAttribute('colspan'), '4')
  })

  test(`${fw.name}: no column without frequencies`, async ({ assert }) => {
    const { answer } = await boot(fw)
    const { root, $ } = await mount(fw)
    await answer(0, ok(digestTable({ frequencies: null, notificationHours: null })))
    assert.deepEqual(
      [...root.querySelectorAll('thead th')].map((th) => th.textContent),
      ['Category', 'In the app', 'Email']
    )
    assert.isNull(root.querySelector('select'))
    assert.equal($('th[scope="rowgroup"]')!.getAttribute('colspan'), '3')
  })

  test(`${fw.name}: a change shows at once and saves the frequency alone`, async ({ assert }) => {
    const { calls, answer } = await boot(fw)
    const { root } = await mount(fw)
    await answer(0, ok(digestTable({ notificationHours: null })))
    await fw.act(() => fireEvent.change(select(root, 'billing')!, { target: { value: 'weekly' } }))
    assert.equal(select(root, 'billing')!.value, 'weekly')
    assert.deepInclude(posts(calls)[0].req, { data: { frequencies: { billing: 'weekly' } } })
    await answer(1, ok(digestTable({ frequency: 'weekly', notificationHours: null })))
    assert.equal(select(root, 'billing')!.value, 'weekly')
  })

  test(`${fw.name}: a refused change goes back, with the toast and the error at the cell`, async ({
    assert,
  }) => {
    const { client, answer } = await boot(fw)
    const { root } = await mount(fw, { classes: { error: 'own-error', select: 'own-select' } })
    await answer(0, ok(digestTable({ notificationHours: null })))
    await fw.act(() => fireEvent.change(select(root, 'billing')!, { target: { value: 'weekly' } }))
    await answer(1, {
      status: 422,
      headers: {},
      data: { errors: [{ field: 'frequencies.billing', message: 'not offered', rule: 'x' }] },
    })
    const menu = select(root, 'billing')!
    assert.equal(menu.value, 'daily')
    assert.include(menu.className, 'own-select')
    assert.equal(menu.getAttribute('aria-invalid'), 'true')
    const error = root.querySelector('[data-inbox-frequency-error="billing"]')!
    assert.equal(error.getAttribute('role'), 'alert')
    assert.include(error.className, 'own-error')
    assert.equal(error.textContent, 'This frequency is not offered any more.')
    assert.deepEqual(describedBy(menu), ['This frequency is not offered any more.'])
    const toasts = client.toast.store.getSnapshot().toasts
    assert.lengthOf(toasts, 1)
    assert.equal(toasts[0].type, 'error')
    await fw.act(() => fireEvent.change(menu, { target: { value: 'hourly' } }))
    assert.isNull(root.querySelector('[data-inbox-frequency-error="billing"]'))
    assert.isNull(menu.getAttribute('aria-invalid'))
  })

  test(`${fw.name}: disabled while the category gets no digest channel: the reason, in the tab order`, async ({
    assert,
  }) => {
    const { calls, answer } = await boot(fw)
    const { root } = await mount(fw)
    await answer(0, ok(digestTable({ mail: false, notificationHours: null })))
    const menu = select(root, 'billing')!
    assert.equal(menu.getAttribute('aria-disabled'), 'true')
    assert.isFalse(menu.disabled)
    assert.isFalse(menu.hasAttribute('tabindex'))
    assert.equal(menu.getAttribute('aria-label'), 'Billing: frequency')
    assert.deepEqual(describedBy(menu), ['Turn on Email to choose how often'])
    assert.include(
      root.querySelector('[data-inbox-preference-category="billing"]')!.textContent,
      'Turn on Email to choose how often'
    )
    assert.deepEqual(
      [...menu.options].map((option) => [option.value, option.textContent]),
      [['daily', 'Daily digest']]
    )
    await fw.act(() => fireEvent.change(menu, { target: { value: 'weekly' } }))
    assert.lengthOf(posts(calls), 0)
    assert.equal(select(root, 'billing')!.value, 'daily')
    // Arrow keys on a closed menu (a change in some browsers) change nothing either.
    await fw.act(() => fireEvent.keyDown(menu, { key: 'ArrowDown' }))
    assert.lengthOf(posts(calls), 0)
  })

  /** A frequency change answered by a 422 on the zone alone, then resent without it. */
  async function zoneRefused(
    props: Record<string, unknown>,
    withHours: boolean,
    standaloneEditor = false
  ) {
    const answered = (frequency: 'daily' | 'weekly') => ({
      ...digestTable({ frequency, ...(withHours ? {} : { notificationHours: null }) }),
      timezone: 'UTC',
    })
    const { calls, answer } = await boot(fw)
    const mounted = await mount(fw, props, { standaloneEditor })
    await answer(0, ok(answered('daily')))
    await fw.act(() =>
      fireEvent.change(select(mounted.root, 'billing')!, { target: { value: 'weekly' } })
    )
    if (!(posts(calls)[0].req.data as { timezone?: string }).timezone) {
      throw new Error('the save carried no zone')
    }
    await fw.act(async () => {
      posts(calls)[0].resolve({
        status: 422,
        headers: {},
        data: { errors: [{ field: 'timezone', message: 'bad zone', rule: 'x' }] },
      })
      await tick()
    })
    await fw.act(async () => {
      posts(calls)[1].resolve(ok(answered('weekly')))
      await tick()
    })
    return mounted
  }

  test(`${fw.name}: a refused zone is said below the table when no hours editor shows`, async ({
    assert,
  }) => {
    const { $ } = await zoneRefused({}, false)
    const said = $('[data-inbox-preferences-zone-error]')!
    assert.equal(said.getAttribute('role'), 'alert')
    assert.equal(
      said.textContent,
      'Your browser’s time zone could not be saved, so your digests keep the zone saved before.'
    )
    teardown()
    const withEditor = await zoneRefused({}, true)
    assert.isNull(withEditor.$('[data-inbox-preferences-zone-error]'))
    assert.isNotNull(withEditor.$('[data-inbox-hours-zone-error]'))
  })

  test(`${fw.name}: hoursEditor false leaves the hours editor out of the table`, async ({
    assert,
  }) => {
    const { $ } = await zoneRefused({ hoursEditor: false }, true)
    assert.isNull($('[data-inbox-hours]'))
    assert.isNotNull($('[data-inbox-preferences-zone-error]'))
  })

  test(`${fw.name}: hoursEditor false and a standalone editor: the refused zone is said once`, async ({
    assert,
  }) => {
    const { root } = await zoneRefused({ hoursEditor: false }, true, true)
    assert.lengthOf(
      root.querySelectorAll('[data-inbox-preferences-zone-error], [data-inbox-hours-zone-error]'),
      1
    )
    assert.isNotNull(root.querySelector('[data-inbox-hours-zone-error]'))
  })

  test(`${fw.name}: a table and a standalone editor share one load on mount`, async ({
    assert,
  }) => {
    const { calls, answer } = await boot(fw)
    const { root } = await mount(fw, { hoursEditor: false }, { standaloneEditor: true })
    await tick()
    assert.lengthOf(
      calls.filter(({ req }) => req.method === 'get'),
      1
    )
    await answer(0, ok(digestTable()))
    assert.isNotNull(root.querySelector('table'))
    assert.isNotNull(root.querySelector('[data-inbox-hours]'))
  })

  test(`${fw.name}: right to left: the frequency column uses only logical sides`, async ({
    assert,
  }) => {
    const { answer } = await boot(fw)
    const { root } = await mount(fw)
    await answer(0, ok(digestTable({ mail: false, notificationHours: null })))
    const parts = [...root.querySelectorAll('thead th:last-child, td:last-child, td:last-child *')]
    assert.isAbove(parts.length, 3)
    for (const element of parts) {
      assert.notMatch(
        element.className,
        /(^|\s)(-?m[lr]|p[lr]|left|right|text-left|text-right)-/,
        element.className
      )
    }
  })

  test(`${fw.name}: a current frequency no longer offered stays, marked`, async ({ assert }) => {
    const { answer } = await boot(fw)
    const { root } = await mount(fw)
    await answer(
      0,
      ok(
        digestTable({
          frequency: 'hourly',
          frequencies: ['instant', 'daily', 'weekly'],
          notificationHours: null,
        })
      )
    )
    const menu = select(root, 'billing')!
    assert.equal(menu.value, 'hourly')
    assert.include(
      [...menu.options].map((option) => option.textContent),
      'Hourly digest (no longer offered)'
    )
  })

  test(`${fw.name}: a category key with a space still ties the reason to its menu`, async ({
    assert,
  }) => {
    const { answer } = await boot(fw)
    const { root } = await mount(fw)
    const spaced = digestTable({ mail: false, notificationHours: null })
    spaced.categories[0] = { ...spaced.categories[0], key: 'billing plan' }
    await answer(0, ok(spaced))
    const menu = select(root, 'billing plan')!
    const ids = menu.getAttribute('aria-describedby')!.split(' ')
    assert.lengthOf(ids, 1)
    assert.notMatch(ids[0], /\s/)
    assert.deepEqual(describedBy(menu), ['Turn on Email to choose how often'])
  })

  test(`${fw.name}: keyboard: the menu comes after the row’s switches, a native select`, async ({
    assert,
  }) => {
    const { answer } = await boot(fw)
    const { root } = await mount(fw)
    await answer(0, ok(digestTable({ notificationHours: null })))
    const row = root.querySelector('[data-inbox-preference-category="billing"]')!
    const focusables = [...row.querySelectorAll<HTMLElement>('button, select')]
    assert.deepEqual(
      focusables.map((element) => element.getAttribute('data-inbox-preference') ?? element.tagName),
      ['billing.inbox', 'billing.mail', 'SELECT']
    )
    for (const element of focusables) {
      element.focus()
      assert.strictEqual(document.activeElement, element)
    }
  })

  test(`${fw.name}: the provider's texts, and English for the ones it lacks`, async ({
    assert,
  }) => {
    const { answer } = await boot(fw)
    const { root } = await mount(
      fw,
      {},
      {
        provider: {
          page: { url: '/', props: { inbox: prop({ preferences: true }) } },
          labels: {
            inbox_preferences_frequency: 'Frequência',
            inbox_preferences_frequency_label: '{category}: frequência',
          },
        },
      }
    )
    await answer(0, ok(digestTable({ notificationHours: null })))
    assert.equal([...root.querySelectorAll('thead th')].at(-1)!.textContent, 'Frequência')
    assert.equal(select(root, 'billing')!.getAttribute('aria-label'), 'Billing: frequência')
    assert.equal(select(root, 'billing')!.options[0].textContent, 'Instantly')
  })
}

test.group('NotificationPreferences | parity', (group) => {
  group.each.teardown(teardown)
  for (const fw of frameworks) tableScenarios(fw)
})

test.group('NotificationPreferences | parity | push on this device', (group) => {
  group.each.teardown(teardown)
  for (const fw of frameworks) pushScenarios(fw)
})

test.group('NotificationPreferences | parity | frequency', (group) => {
  group.each.teardown(teardown)
  for (const fw of frameworks) frequencyScenarios(fw)
})

test.group('NotificationPreferences | parity | markup', (group) => {
  group.each.teardown(teardown)

  /** The component's markup in each framework, after `steps`. */
  async function markupIn(steps: (fw: Framework) => Promise<Element>): Promise<[string, string]> {
    const markup: string[] = []
    for (const fw of frameworks) {
      // The component's root: the driver's container differs (Vue marks its app's).
      const element = await steps(fw)
      markup.push(markupOf(element.firstElementChild!.firstElementChild!))
      teardown()
    }
    return markup as [string, string]
  }

  test('the same markup: loading, the first load failed, every category locked', async ({
    assert,
  }) => {
    for (const state of ['loading', 'error', 'empty'] as const) {
      const [react, vue] = await markupIn(async (fw) => {
        const { answer } = await boot(fw)
        const { root } = await mount(fw)
        if (state === 'error') await answer(0, failed)
        if (state === 'empty') await answer(0, ok(digestTable({ allLocked: true })))
        return root
      })
      assert.equal(vue, react, state)
    }
  })

  test('the same markup: the table with frequencies, a refusal and a reload error', async ({
    assert,
  }) => {
    const [react, vue] = await markupIn(async (fw) => {
      const { client, answer } = await boot(fw)
      const { root } = await mount(fw, {
        classes: { table: 'my-table', select: 'my-select', error: 'my-error' },
      })
      await answer(0, ok(digestTable({ notificationHours: null })))
      await fw.act(() =>
        fireEvent.change(root.querySelector('[data-inbox-frequency="billing"]')!, {
          target: { value: 'weekly' },
        })
      )
      await answer(1, {
        status: 422,
        headers: {},
        data: { errors: [{ field: 'frequencies.billing', message: 'x', rule: 'x' }] },
      })
      await fw.act(() => void client.preferences.load())
      await answer(2, failed)
      return root
    })
    assert.include(react, 'data-inbox-frequency-error')
    assert.include(react, 'data-inbox-preferences-reload-error')
    assert.equal(vue, react)
  })

  test('the same markup: the table, its hours editor and the device section with other devices', async ({
    assert,
  }) => {
    const [react, vue] = await markupIn(async (fw) => {
      const b = browser({ permission: 'granted' })
      b.installed().subscribed()
      const { root } = await bootPush(fw, b, settings(true), {
        devices: [laptop, phone, tablet],
        locale: 'en',
        table: digestTable(),
      })
      return root
    })
    assert.include(react, 'data-inbox-push-other-device="3"')
    assert.include(react, 'data-inbox-hours=')
    assert.equal(vue, react)
  })

  test('the same server markup: the table from initial, under the provider', async ({ assert }) => {
    const page = { url: '/', props: { inbox: prop({ preferences: true }) } }
    const markup: string[] = []
    for (const fw of frameworks) {
      const server = await fw.renderToString(
        'NotificationPreferences',
        { initial: digestTable() },
        { page, locale: 'en' }
      )
      const element = document.createElement('div')
      element.innerHTML = server
      markup.push(markupOf(element))
    }
    assert.equal(markup[1], markup[0])
  })
})
