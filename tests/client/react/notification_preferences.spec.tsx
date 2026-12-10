// Adapted from inertiaui/notifications (react/src/NotificationPreferences.tsx behaviour, demo-app/tests/Browser/PreferencesTest.php), MIT, © Protone Media B.V.
import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { createRef, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'

import { getNotificationsClient } from '../../../src/client/core/init.ts'
import type { HttpResponseLike } from '../../../src/client/core/inertia.ts'
import { setPushEnvironment } from '../../../src/client/core/push_store.ts'
import { absoluteTime } from '../../../src/client/ui/inbox_item.ts'
import {
  NotificationHoursEditor,
  NotificationPreferences,
  NotificationsProvider,
  PushDevices,
  usePreferences,
  usePush,
  type NotificationPreferencesProps,
  type UsePreferences,
  type UsePush,
} from '../../../src/client/react/index.ts'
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
import { fakeBindings, type RecordedRequest, initAll } from '../helpers.ts'
import { BASE, ok, prop, tick } from '../inbox_setup.ts'
import { digestTable } from './digest_fixtures.ts'
import { PIN_TABLE } from './preferences_pin.ts'

const failed: HttpResponseLike = { status: 500, headers: {}, data: {} }

/**
 * The table: email and the inbox, each with its own switch; `billing`
 * offers both, `comments` only the inbox and sits in the `social` group,
 * `security` is locked.
 */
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

/**
 * A client whose preferences requests wait for the test (`calls`); the
 * inbox's own requests answer at once. `preferences` is the shared prop's flag.
 */
async function boot(over: Partial<InboxSharedProp> = { preferences: true }) {
  const bindings = fakeBindings()
  const calls: Call[] = []
  bindings.respond((req) => {
    if (req.url.startsWith(`${BASE}/preferences`)) {
      return new Promise((resolve) => calls.push({ req, resolve }))
    }
    return ok({ items: [], nextCursor: null, counts: { unread: 0, unseen: 0, at: 1 } })
  })
  const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
  await act(async () => {
    bindings.emitPage({ inbox: prop(over) })
  })
  const answer = async (index: number, res: HttpResponseLike) => {
    await act(async () => {
      calls[index].resolve(res)
      await tick()
    })
  }
  return { bindings, client, calls, answer }
}

function mount(props: NotificationPreferencesProps = {}, standaloneEditor = false) {
  const view = render(
    <>
      <NotificationPreferences {...props} />
      {standaloneEditor && <NotificationHoursEditor />}
    </>
  )
  const root = view.container
  const $ = <E extends Element = HTMLElement>(selector: string) => root.querySelector<E>(selector)
  const switchOf = (key: string) =>
    root.querySelector<HTMLButtonElement>(`[data-inbox-preference="${key}"]`)!
  const channelSwitch = (key: string) =>
    root.querySelector<HTMLButtonElement>(`[data-inbox-preference-channel="${key}"]`)!
  return { view, root, $, switchOf, channelSwitch }
}

const posts = (calls: Call[]) => calls.filter(({ req }) => req.method === 'post')

test.group('NotificationPreferences', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('loads on mount and shows a status while the first load runs', async ({ assert }) => {
    const { calls, answer } = await boot()
    const { $ } = mount()
    assert.lengthOf(calls, 1)
    assert.deepInclude(calls[0].req, { method: 'get', url: `${BASE}/preferences` })

    const status = $('[role="status"]')!
    assert.equal(status.textContent, 'Loading preferences…')
    assert.isNull($('table'))

    await answer(0, ok(table()))
    assert.isNull($('[role="status"]'))
    assert.isNotNull($('table'))
  })

  test('the table: caption, a column per channel, the global row, a section per group', async ({
    assert,
  }) => {
    const { answer } = await boot()
    const { root, $ } = mount()
    await answer(0, ok(table()))

    const tableElement = $('table')!
    const caption = tableElement.querySelector('caption')!
    assert.equal(caption.textContent, 'Notification preferences')
    assert.include(caption.className, 'sr-only')

    const heads = [...tableElement.querySelectorAll('thead th')]
    assert.deepEqual(
      heads.map((th) => [th.getAttribute('scope'), th.textContent]),
      [
        ['col', 'Category'],
        ['col', 'In the app'],
        ['col', 'Email'],
      ]
    )

    const bodies = [...tableElement.querySelectorAll('tbody')]
    // The global row, the categories outside a group, then each group.
    assert.isTrue(bodies[0].hasAttribute('data-inbox-preferences-global'))
    assert.equal(bodies[1].getAttribute('data-inbox-preference-group'), '')
    assert.equal(bodies[2].getAttribute('data-inbox-preference-group'), 'social')
    assert.lengthOf(bodies, 3)

    // The global row: its header, and a switch only for the channel with one.
    const global = bodies[0].querySelector('th[scope="row"]')!
    assert.include(global.textContent, 'All notifications')
    assert.include(global.textContent, 'except those that are always on')
    assert.lengthOf(bodies[0].querySelectorAll('[role="switch"]'), 1)
    assert.equal(
      root.querySelector('[data-inbox-preference-channel="mail"]')!.getAttribute('aria-label'),
      'All notifications: Email'
    )

    // The group's heading spans the row.
    const heading = bodies[2].querySelector('th[scope="rowgroup"]')!
    assert.equal(heading.getAttribute('colspan'), '3')
    assert.include(heading.textContent, 'Social')
    assert.include(heading.textContent, 'People you work with.')

    // Each category: its header with the description, and a switch per offered channel.
    const billing = bodies[1].querySelector('[data-inbox-preference-category="billing"]')!
    const name = billing.querySelector('th[scope="row"]')!
    assert.include(name.textContent, 'Billing')
    assert.include(name.textContent, 'Invoices and receipts.')
    assert.notInclude(name.textContent, 'Always on')
    assert.lengthOf(billing.querySelectorAll('td'), 2)
    const comments = bodies[2].querySelector('[data-inbox-preference-category="comments"]')!
    // An empty cell where the category does not offer the channel.
    assert.lengthOf(comments.querySelectorAll('td'), 2)
    assert.lengthOf(comments.querySelectorAll('[role="switch"]'), 1)
  })

  test('a switch is a button with role switch, its state, its name and its key', async ({
    assert,
  }) => {
    const { answer } = await boot()
    const { switchOf } = mount()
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

  test('puts the app’s class, attributes, handlers and ref on its root', async ({ assert }) => {
    const { calls, answer } = await boot()
    const ref = createRef<HTMLDivElement>()
    const clicks: string[] = []
    const view = render(
      <NotificationPreferences
        className="mt-2"
        data-test="x"
        id="prefs"
        data-inbox-preferences="nope"
        onClick={() => clicks.push('app')}
        ref={ref}
      />
    )
    const root = () => view.container.firstElementChild as HTMLElement
    // The same root while loading and with the table.
    assert.strictEqual(ref.current, root())
    assert.equal(root().id, 'prefs')
    await answer(0, ok(table()))
    assert.strictEqual(ref.current, root())
    assert.equal(root().id, 'prefs')
    assert.equal(root().dataset.test, 'x')
    assert.isTrue(root().classList.contains('mt-2'))
    assert.equal(root().getAttribute('data-inbox-preferences'), '')

    const mail = root().querySelector<HTMLElement>('[data-inbox-preference="billing.mail"]')!
    await act(async () => fireEvent.click(mail))
    assert.deepEqual(clicks, ['app'])
    assert.lengthOf(posts(calls), 1)
  })

  test('a click turns a switch over at once and saves only that switch', async ({ assert }) => {
    const { calls, answer } = await boot()
    const { switchOf } = mount()
    await answer(0, ok(table()))

    await act(async () => fireEvent.click(switchOf('billing.mail')))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
    assert.deepInclude(posts(calls)[0].req, {
      method: 'post',
      url: `${BASE}/preferences`,
      data: { preferences: { billing: { mail: false } } },
    })
    await answer(1, ok(table({ inbox: true, mail: false })))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
  })

  test('Space and Enter reach the switch as a native button: focusable, enabled, a click each', async ({
    assert,
  }) => {
    // The browser turns Space and Enter on a focused <button> into a click
    // (the test DOM does not); the switch adds no key handling of its own,
    // so a key never toggles it twice.
    const { calls, answer } = await boot()
    const { switchOf } = mount()
    await answer(0, ok(table()))

    const mail = switchOf('billing.mail')
    mail.focus()
    assert.strictEqual(document.activeElement, mail)
    assert.isFalse(mail.disabled)
    // No tabindex of its own: a button is in the tab order.
    assert.isFalse(mail.hasAttribute('tabindex'))
    await act(async () => {
      fireEvent.keyDown(mail, { key: 'Enter' })
      fireEvent.keyDown(mail, { key: ' ' })
    })
    // The keys themselves change nothing: only the click the browser sends.
    assert.lengthOf(posts(calls), 0)
    await act(async () => fireEvent.click(mail))
    assert.equal(mail.getAttribute('aria-checked'), 'false')
    assert.lengthOf(posts(calls), 1)
  })

  test('a locked category: the badge, its switches on, aria-disabled in the tab order, a click does nothing', async ({
    assert,
  }) => {
    const { calls, answer } = await boot()
    const { root, switchOf } = mount()
    await answer(0, ok(table()))

    const row = root.querySelector('[data-inbox-preference-category="security"]')!
    assert.include(row.querySelector('th')!.textContent, 'Always on')
    const mail = switchOf('security.mail')
    assert.equal(mail.getAttribute('aria-checked'), 'true')
    assert.equal(mail.getAttribute('aria-disabled'), 'true')
    // Still focusable, so a screen reader user finds it and hears why: the
    // name says it.
    assert.isFalse(mail.disabled)
    assert.match(mail.getAttribute('aria-label')!, /, Always on$/)
    // No tabindex of its own: a button is in the tab order.
    assert.isFalse(mail.hasAttribute('tabindex'))

    await act(async () => fireEvent.click(mail))
    assert.equal(mail.getAttribute('aria-checked'), 'true')
    assert.lengthOf(posts(calls), 0)
  })

  test('the global switch turns the channel off: its column reads off and disabled, the choices stay', async ({
    assert,
  }) => {
    const { calls, answer } = await boot()
    const { switchOf, channelSwitch } = mount()
    await answer(0, ok(table()))

    assert.equal(channelSwitch('mail').getAttribute('aria-checked'), 'true')
    await act(async () => fireEvent.click(channelSwitch('mail')))
    assert.equal(channelSwitch('mail').getAttribute('aria-checked'), 'false')
    assert.deepInclude(posts(calls)[0].req, { data: { channels: { mail: false } } })
    // The category's switch reads off (not received) and cannot change while the channel is off.
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
    assert.equal(switchOf('billing.mail').getAttribute('aria-disabled'), 'true')
    // Its name says the global row is why.
    assert.match(
      switchOf('billing.mail').getAttribute('aria-label')!,
      /, Email is turned off in All notifications$/
    )
    await act(async () => fireEvent.click(switchOf('billing.mail')))
    assert.lengthOf(posts(calls), 1)

    await answer(1, ok(table(undefined, { mail: false })))
    await act(async () => fireEvent.click(channelSwitch('mail')))
    await answer(2, ok(table()))
    // Back on: the choice per category was kept.
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'true')
    assert.isNull(switchOf('billing.mail').getAttribute('aria-disabled'))
  })

  test('a save that fails puts the switch back and shows the error toast', async ({ assert }) => {
    const { client, answer } = await boot()
    const { switchOf } = mount()
    await answer(0, ok(table()))

    await act(async () => fireEvent.click(switchOf('billing.mail')))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
    await answer(1, failed)
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'true')
    const toasts = client.toast.store.getSnapshot().toasts
    assert.lengthOf(toasts, 1)
    assert.equal(toasts[0].type, 'error')
    assert.equal(toasts[0].title, 'Your preferences could not be saved.')
  })

  test('the first load fails: the error and a retry that loads again', async ({ assert }) => {
    const { calls, answer } = await boot()
    const { $ } = mount()
    await answer(0, failed)

    const error = $('[data-inbox-preferences-error]')!
    assert.include(error.textContent, 'The preferences could not be loaded.')
    // Said to a screen reader too.
    assert.equal(
      error.querySelector('[role="alert"]')?.textContent,
      'The preferences could not be loaded.'
    )
    assert.isNull($('table'))
    const retry = $<HTMLButtonElement>('[data-inbox-preferences-retry]')!
    assert.equal(retry.textContent, 'Try again')

    await act(async () => fireEvent.click(retry))
    assert.lengthOf(calls, 2)
    assert.isNotNull($('[role="status"]'))
    await answer(1, ok(table()))
    assert.isNotNull($('table'))
    assert.isNull($('[data-inbox-preferences-error]'))
  })

  test('a reload that fails keeps the table with an inline error; the retry shows its progress', async ({
    assert,
  }) => {
    const { client, calls, answer } = await boot()
    const { $, switchOf } = mount()
    await answer(0, ok(table()))
    assert.isNull($('[data-inbox-preferences]')!.getAttribute('aria-busy'))

    await act(async () => void client.preferences.load())
    // A reload nobody asked for (another mount, the app's own) stays invisible.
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
    // The switches still save.
    assert.isNull(switchOf('billing.mail').getAttribute('aria-disabled'))

    const retry = () => $<HTMLButtonElement>('[data-inbox-preferences-retry]')!
    await act(async () => fireEvent.click(retry()))
    assert.lengthOf(calls, 3)
    // Running: the table stays, marked busy; the retry says so and ignores more clicks.
    assert.isNotNull($('table'))
    assert.equal($('[data-inbox-preferences]')!.getAttribute('aria-busy'), 'true')
    assert.equal(retry().getAttribute('aria-busy'), 'true')
    assert.equal(retry().getAttribute('aria-disabled'), 'true')
    await act(async () => fireEvent.click(retry()))
    assert.lengthOf(calls, 3)

    await answer(2, ok(table()))
    assert.isNull($('[data-inbox-preferences-reload-error]'))
    assert.isNull($('[data-inbox-preferences]')!.getAttribute('aria-busy'))
  })

  test('the load on mount over a table already shown is invisible: no busy table, no spinner', async ({
    assert,
  }) => {
    const { calls, answer } = await boot()
    const { $ } = mount({ initial: table() })
    assert.lengthOf(calls, 1)
    assert.isNull($('[data-inbox-preferences]')!.getAttribute('aria-busy'))
    assert.isNull($('[role="status"]'))
    await answer(0, ok(table()))
    assert.isNull($('[data-inbox-preferences]')!.getAttribute('aria-busy'))
  })

  test("after a user switch the previous user's initial is not shown again: loading, then the new table", async ({
    assert,
  }) => {
    const { bindings, calls, answer } = await boot({ preferences: true, identity: 'user-1' })
    const first = table({ inbox: true, mail: false })
    const { $, view, switchOf } = mount({ initial: first })
    await answer(0, ok(first))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')

    // Another user, same page prop object still passed.
    await act(async () => {
      bindings.emitPage({ inbox: prop({ preferences: true, identity: 'user-2' }) })
      await tick()
    })
    assert.isNull($('table'))
    assert.isNotNull($('[role="status"]'))
    const reload = calls.length - 1
    assert.deepInclude(calls[reload].req, { method: 'get', url: `${BASE}/preferences` })
    await answer(reload, ok(table()))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'true')

    // A new page prop (a new object) for a store without a table shows at once.
    await act(async () => {
      bindings.emitPage({ inbox: prop({ preferences: true, identity: 'user-3' }) })
      await tick()
    })
    assert.isNotNull($('[role="status"]'))
    view.rerender(<NotificationPreferences initial={table({ inbox: false, mail: false })} />)
    await act(async () => await tick())
    assert.isNull($('[role="status"]'))
    assert.equal(switchOf('billing.inbox').getAttribute('aria-checked'), 'false')
  })

  test('renders nothing and loads nothing while the app has no preferences', async ({ assert }) => {
    const { calls, bindings } = await boot({})
    const { root } = mount()
    await act(async () => await tick())
    assert.equal(root.innerHTML, '')
    assert.lengthOf(calls, 0)

    // Turned on by the shared prop: the table loads.
    await act(async () => {
      bindings.emitPage({ inbox: prop({ preferences: true }) })
      await tick()
    })
    assert.lengthOf(calls, 1)
  })

  test('every category locked: the empty text, or renderEmpty', async ({ assert }) => {
    const { answer } = await boot()
    const { $, view } = mount()
    await answer(0, ok(table(undefined, { locked: true })))
    assert.equal(
      $('[data-inbox-preferences-empty]')!.textContent,
      'There are no notification preferences you can change.'
    )
    assert.isNull($('table'))

    view.rerender(<NotificationPreferences renderEmpty={() => <em>Nothing here</em>} />)
    assert.equal($('[data-inbox-preferences-empty]')!.innerHTML, '<em>Nothing here</em>')
  })

  // Fails if a failed reload of a table with nothing to change hides its error and retry.
  test('every category locked and a reload fails: the empty text with the inline error and retry', async ({
    assert,
  }) => {
    const { client, calls, answer } = await boot()
    const { $ } = mount()
    await answer(0, ok(table(undefined, { locked: true })))
    assert.isNull($('[data-inbox-preferences-reload-error]'))

    await act(async () => void client.preferences.load())
    await answer(1, failed)
    assert.isNotNull($('[data-inbox-preferences-empty]'))
    const inline = $('[data-inbox-preferences-reload-error]')!
    assert.include(inline.textContent, 'The latest preferences could not be loaded.')

    await act(async () => fireEvent.click($<HTMLButtonElement>('[data-inbox-preferences-retry]')!))
    assert.lengthOf(calls, 3)
    await answer(2, ok(table(undefined, { locked: true })))
    assert.isNull($('[data-inbox-preferences-reload-error]'))
    assert.isNotNull($('[data-inbox-preferences-empty]'))
  })

  test('initial shows the table at once, without a spinner, and loads the current one after', async ({
    assert,
  }) => {
    const { calls, answer } = await boot()
    const { $, switchOf } = mount({ initial: table({ inbox: true, mail: false }) })
    assert.isNull($('[role="status"]'))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
    assert.lengthOf(calls, 1)

    await answer(0, ok(table()))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'true')
  })

  test('render props replace the category, the group and the channel; labels and classes apply', async ({
    assert,
  }) => {
    const { answer } = await boot()
    const { root, $ } = mount({
      renderCategory: (row) => <b data-own-category="">{row.label.toUpperCase()}</b>,
      renderGroup: (section) => <i>{`group ${section.key}`}</i>,
      renderChannel: (column) => <u>{column.key}</u>,
      labels: { title: 'Choices', toggle: '{channel} for {category}' },
      classes: { table: 'own-table', switch: 'own-switch', row: 'own-row' },
    })
    await answer(0, ok(table()))

    assert.equal($('caption')!.textContent, 'Choices')
    assert.deepEqual(
      [...root.querySelectorAll('thead th')].map((th) => th.innerHTML),
      ['Category', '<u>inbox</u>', '<u>mail</u>']
    )
    assert.equal($('[data-inbox-preference-category="billing"] th')!.textContent, 'BILLING')
    assert.equal($('th[scope="rowgroup"]')!.textContent, 'group social')
    assert.equal(
      $('[data-inbox-preference="billing.mail"]')!.getAttribute('aria-label'),
      'Email for Billing'
    )
    assert.include($('table')!.className, 'own-table')
    assert.include($('[data-inbox-preference="billing.mail"]')!.className, 'own-switch')
    assert.include($('[data-inbox-preference-category="billing"]')!.className, 'own-row')
  })

  test("the provider's texts fill the labels the component was not given", async ({ assert }) => {
    const { answer } = await boot()
    const view = render(
      <NotificationsProvider
        page={{ url: '/', props: { inbox: prop({ preferences: true }) } }}
        labels={{ inbox_preferences_category: 'Categoria', inbox_preferences_locked: 'Sempre' }}
      >
        <NotificationPreferences />
      </NotificationsProvider>
    )
    await answer(0, ok(table()))
    assert.equal(view.container.querySelector('thead th')!.textContent, 'Categoria')
    assert.include(
      view.container.querySelector('[data-inbox-preference-category="security"]')!.textContent,
      'Sempre'
    )
  })

  // P-L (kit final review): fails if the table keeps the old language after the app's
  // language changes: its labels are the server's, so it must read them again, with
  // the table on screen meanwhile.
  test("a change of the provider's locale reads the table again, keeping it shown", async ({
    assert,
  }) => {
    const { calls, answer } = await boot()
    const page = { url: '/', props: { inbox: prop({ preferences: true }) } }
    const tree = (locale: string) => (
      <NotificationsProvider page={page} locale={locale}>
        <NotificationPreferences />
      </NotificationsProvider>
    )
    const view = render(tree('en'))
    await answer(0, ok(table()))
    assert.lengthOf(calls, 1)

    await act(async () => view.rerender(tree('pt-BR')))
    assert.lengthOf(calls, 2)
    assert.isNotNull(view.container.querySelector('table'))
    assert.isNull(view.container.querySelector('[role="status"]'))
    assert.isNull(
      view.container.querySelector('[data-inbox-preferences]')!.getAttribute('aria-busy')
    )
    const translated = table()
    translated.categories[0].label = 'Cobrança'
    await answer(1, ok(translated))
    assert.include(view.container.textContent, 'Cobrança')

    // The same locale again reads nothing.
    await act(async () => view.rerender(tree('pt-BR')))
    assert.lengthOf(calls, 2)
  })

  test('renders the table on the server from initial, under the provider', ({ assert }) => {
    const page = { url: '/', props: { inbox: prop({ preferences: true }) } }
    const html = withoutWindow(() =>
      renderToString(
        <NotificationsProvider page={page}>
          <NotificationPreferences initial={table()} />
        </NotificationsProvider>
      )
    )
    assert.include(html, '<table')
    assert.include(html, 'data-inbox-preference="billing.mail"')
    assert.notInclude(html, 'role="status"')

    // Without preferences in the prop, nothing.
    const off = withoutWindow(() =>
      renderToString(
        <NotificationsProvider page={{ url: '/', props: { inbox: prop() } }}>
          <NotificationPreferences initial={table()} />
        </NotificationsProvider>
      )
    )
    assert.equal(off, '')
  })
})

test.group('usePreferences', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  test('shares the state of the component and saves through the same store', async ({ assert }) => {
    const { calls, answer } = await boot()
    let seen: UsePreferences | null = null
    function Own() {
      seen = usePreferences()
      return null
    }
    const { switchOf } = mount()
    render(<Own />)
    // Mounted together, they share one load.
    assert.lengthOf(calls, 1)
    assert.equal(seen!.status, 'loading')
    assert.isTrue(seen!.enabled)
    await answer(0, ok(table()))
    assert.equal(seen!.status, 'ready')
    assert.isFalse(seen!.reloading)
    assert.deepEqual(seen!.data!.categories[0].channels, { inbox: true, mail: true })

    await act(async () => void seen!.setPreference('billing', 'mail', false))
    assert.equal(switchOf('billing.mail').getAttribute('aria-checked'), 'false')
    await act(async () => void seen!.setChannel('mail', false))
    assert.deepInclude(posts(calls)[1].req, { data: { channels: { mail: false } } })

    await act(async () => void seen!.reload())
    assert.isTrue(seen!.reloading)
  })

  // Fails if the hook leaves out the frequency and hours actions, or they are not the store's.
  test('setFrequency and setNotificationHours are the store’s, and save through it', async ({
    assert,
  }) => {
    const { client, calls, answer } = await boot()
    let seen: UsePreferences | null = null
    function Own() {
      seen = usePreferences()
      return null
    }
    render(<Own />)
    await answer(0, ok(digestTable()))
    assert.strictEqual(seen!.setFrequency, client.preferences.setFrequency)
    assert.strictEqual(seen!.setNotificationHours, client.preferences.setNotificationHours)

    await act(async () => void seen!.setFrequency('billing', 'weekly'))
    assert.deepInclude(posts(calls)[0].req, { data: { frequencies: { billing: 'weekly' } } })
    await answer(1, ok(digestTable({ frequency: 'weekly' })))
    await act(async () => void seen!.setNotificationHours({ enabled: true }))
    assert.deepInclude(posts(calls)[1].req, { data: { notificationHours: { enabled: true } } })
  })

  test('while the app has no preferences: not enabled, idle, and no load', async ({ assert }) => {
    const { calls } = await boot({})
    let seen: UsePreferences | null = null
    function Own() {
      seen = usePreferences()
      return null
    }
    render(<Own />)
    await act(async () => await tick())
    assert.isFalse(seen!.enabled)
    assert.equal(seen!.status, 'idle')
    assert.lengthOf(calls, 0)
  })
})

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

// Web push on this device.
test.group('NotificationPreferences | push on this device', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
    setPushEnvironment(null)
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

  /**
   * A client in the browser `b`, on a page whose prop has `push` (unless
   * null), with the pinned table; push routes answer as `answer` says, or
   * as the package's with the given devices.
   */
  async function bootPush(
    b: Browser,
    push: InboxPushSettings | null,
    opts: {
      devices?: PushDevice[]
      answer?: Answer
      locale?: string
      timeZone?: string
      /** The shared prop's `preferences` (on by default). */
      preferences?: boolean
      /** What renders under the provider; `<NotificationPreferences />` by default. */
      element?: ReactNode
      /** The table the server answers; the pinned one by default. */
      table?: PreferencesResponse
    } = {}
  ) {
    setPushEnvironment(b.env)
    const bindings = fakeBindings()
    let devices = opts.devices ?? []
    let saved = opts.table ?? PIN_TABLE
    bindings.respond((req) => {
      if (req.url === `${BASE}/preferences` && req.method === 'post') {
        // Saves the choices the request carries, as the server does.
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
    const client = initAll(bindings, { realtime: fakeAdapter(), crossTab: false })
    const inbox = prop({
      ...(opts.preferences === false ? {} : { preferences: true }),
      ...(push ? { push } : {}),
    })
    await act(async () => bindings.emitPage({ inbox }))
    const view = render(
      <NotificationsProvider
        page={{ url: '/settings', props: { inbox } }}
        locale={opts.locale}
        timeZone={opts.timeZone}
      >
        {opts.element ?? <NotificationPreferences />}
      </NotificationsProvider>
    )
    await act(async () => await settle())
    const root = view.container
    const $ = <E extends Element = HTMLElement>(selector: string) => root.querySelector<E>(selector)
    const control = () => $('[data-inbox-push-device]')
    const status = () => $('[data-inbox-push-device-status]')?.textContent ?? null
    const announced = () => $('[data-inbox-push-device-announcement]')?.textContent ?? null
    const button = () => $<HTMLButtonElement>('[data-inbox-push-device-button]')
    return { client, bindings, view, root, $, control, status, announced, button }
  }

  test('without push in the prop, it renders exactly what it rendered before', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { root, bindings } = await bootPush(b, null)
    const pinned = readFileSync('tests/fixtures/preferences_markup.html', 'utf8').trim()
    assert.equal(root.innerHTML, pinned)
    assert.notInclude(
      bindings.requests.map((r) => r.url),
      `${BASE}/push/devices`
    )
    assert.equal(b.calls.getRegistration, 0)
  })

  // Fails if a server with digests or
  // hours off, or one that offers digests with no category taking them,
  // gets a single new element, attribute or class: the markup must stay
  // exactly that of a server without digests or hours.
  test('digests and hours off: exactly the markup of a server without them, whatever else the answer says', async ({
    assert,
  }) => {
    const pinned = readFileSync('tests/fixtures/preferences_markup.html', 'utf8').trim()
    const stage6 = (over: Partial<PreferencesResponse>): PreferencesResponse => ({
      ...PIN_TABLE,
      ...over,
    })
    for (const answer of [
      // A server with both features off (a `frequency: null` everywhere).
      PIN_TABLE,
      // Digests on, but no category takes one: no column.
      stage6({ frequencies: ['instant', 'daily'], timezone: null }),
      // A category with a frequency but no `frequencies` (never sent so): no column.
      stage6({
        categories: PIN_TABLE.categories.map((category) =>
          category.key === 'billing' ? { ...category, frequency: 'daily' } : category
        ),
      }),
    ]) {
      const b = browser({ permission: 'granted' })
      const { root } = await bootPush(b, null, { table: answer })
      assert.equal(root.innerHTML, pinned)
      cleanup()
      getNotificationsClient()?.destroy()
    }
  })

  test('off: below the table, its name, its state and the button that turns it on', async ({
    assert,
  }) => {
    const { control, status, announced, button, root } = await bootPush(browser(), settings())
    const element = control()!
    assert.equal(element.getAttribute('data-state'), 'off')
    // Below the table.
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
    // The state the page arrived with is not announced.
    assert.equal(announced(), '')
    assert.equal(
      element.querySelector('[data-inbox-push-device-announcement]')!.getAttribute('aria-live'),
      'polite'
    )
    assert.equal(button()!.textContent, 'Turn on for this device')
    assert.equal(button()!.getAttribute('type'), 'button')
  })

  test('a click turns it on: busy while it runs, then on, each change announced', async ({
    assert,
  }) => {
    const b = browser()
    let answer!: (res: HttpResponseLike) => void
    const { control, status, announced, button } = await bootPush(b, settings(), {
      answer: (req) =>
        req.url.endsWith('/push/subscribe')
          ? new Promise((resolve) => (answer = resolve))
          : ok({ devices: [] }),
    })
    await act(async () => {
      fireEvent.click(button()!)
      await settle()
    })
    assert.equal(b.Notification.requests, 1)
    assert.equal(control()!.getAttribute('data-state'), 'busy')
    assert.equal(control()!.getAttribute('aria-busy'), 'true')
    assert.equal(button()!.getAttribute('aria-disabled'), 'true')
    assert.equal(status(), 'Turning on…')
    assert.equal(announced(), 'Turning on…')

    // A click while it runs does nothing.
    await act(async () => fireEvent.click(button()!))
    assert.equal(b.Notification.requests, 1)

    await act(async () => {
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

  test('each state: its data-state, its text, and a button only where one helps', async ({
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
      const { control, button, status } = await bootPush(b, settings())
      assert.equal(control()!.getAttribute('data-state'), state, state)
      assert.isNotEmpty(status())
      assert.equal(button()?.textContent ?? null, label, state)
      cleanup()
      getNotificationsClient()?.destroy()
    }

    const failing = browser()
    const { control, button, announced } = await bootPush(failing, settings(), {
      answer: () => ({ status: 500, headers: {}, data: {} }),
    })
    await act(async () => {
      fireEvent.click(button()!)
      await settle()
    })
    assert.equal(control()!.getAttribute('data-state'), 'failed')
    assert.equal(button()!.textContent, 'Try again')
    assert.equal(announced(), 'Push notifications could not be turned on for this device.')
  })

  test('hidden in a browser without web push', async ({ assert }) => {
    const { control, root } = await bootPush(browser({ pushManager: false }), settings())
    assert.isNull(control())
    assert.isNotNull(root.querySelector('table'))
  })

  test('the other devices: a list with a heading, each named, when active, and its remove', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { $, root, bindings } = await bootPush(b, settings(true), {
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
    // This device is not among them.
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

  // The list only renders in the browser, after mount: its first
  // render is already the browser's (zone and clock), whatever the provider says.
  test('the first render of the list: the browser’s zone, not the provider’s', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { $ } = await bootPush(b, settings(true), {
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

  test('removing a device: it leaves at once, and the focus goes to the next one', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { $, root } = await bootPush(b, settings(true), { devices: [laptop, phone, tablet] })
    const first = $<HTMLButtonElement>('[data-inbox-push-other-device="1"] button')!
    first.focus()
    await act(async () => {
      fireEvent.click(first)
      await settle()
    })
    const rows = [...root.querySelectorAll('[data-inbox-push-other-device]')]
    assert.deepEqual(
      rows.map((row) => row.getAttribute('data-inbox-push-other-device')),
      ['3']
    )
    assert.strictEqual(document.activeElement, $('[data-inbox-push-other-device="3"] button'))

    // The last one: the list goes, and the focus goes to the control's button.
    await act(async () => {
      fireEvent.click($('[data-inbox-push-other-device="3"] button')!)
      await settle()
    })
    assert.isNull($('[data-inbox-push-other-devices]'))
    assert.strictEqual(document.activeElement, $('[data-inbox-push-device-button]'))
  })

  test('a removal that fails puts the device back and shows the error toast', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { $, client } = await bootPush(b, settings(true), {
      answer: (req) => {
        if (req.method === 'delete') return { status: 500, headers: {}, data: {} }
        if (req.url.endsWith('/push/devices')) return ok({ devices: [laptop, phone] })
        return subscribed(true)
      },
    })
    await act(async () => {
      fireEvent.click($('[data-inbox-push-other-device="1"] button')!)
      await settle()
    })
    assert.isNotNull($('[data-inbox-push-other-device="1"]'))
    assert.include(
      client.toast.store.getSnapshot().toasts.map((t) => t.title),
      'The device could not be removed.'
    )
  })

  test('the push switch of a category off in the app: aria-disabled, and its name says why', async ({
    assert,
  }) => {
    const { $ } = await bootPush(browser(), settings())
    assert.isNull($('[data-inbox-preference="billing.push"]')!.getAttribute('aria-disabled'))
    // Billing is on in the app: turn it off.
    await act(async () => {
      fireEvent.click($('[data-inbox-preference="billing.inbox"]')!)
      await settle()
    })
    const push = $('[data-inbox-preference="billing.push"]')!
    assert.equal(push.getAttribute('aria-disabled'), 'true')
    assert.equal(push.getAttribute('aria-checked'), 'false')
    assert.equal(push.getAttribute('aria-label'), 'Billing: Push, Turn on In the app to use Push')
  })

  test('usePush: the state, the control’s state and the actions of the same store', async ({
    assert,
  }) => {
    const b = browser()
    await bootPush(b, settings())
    let seen: UsePush | null = null
    function Own() {
      seen = usePush()
      return null
    }
    render(<Own />)
    assert.deepInclude(seen!, { available: true, subscribed: false, deviceState: 'off' })
    await act(async () => {
      await seen!.enable()
      await settle()
    })
    assert.deepInclude(seen!, { subscribed: true, deviceState: 'on' })
    assert.isFunction(seen!.disable)
    assert.isFunction(seen!.loadDevices)
    assert.isFunction(seen!.removeDevice)
  })

  // The four combinations of push and preferences.
  test('push on, preferences off: the device section alone, with the other devices, no table', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { root, $, control, bindings } = await bootPush(b, settings(true), {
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
    // The section is the only thing inside the component's root.
    const top = root.firstElementChild!
    assert.isTrue(top.hasAttribute('data-inbox-preferences'))
    assert.deepEqual(
      [...top.children].map((child) => child.hasAttribute('data-inbox-push-device')),
      [true]
    )
  })

  test('push off, preferences off: nothing at all, as before', async ({ assert }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { root, bindings } = await bootPush(b, null, { preferences: false })
    assert.equal(root.innerHTML, '')
    assert.deepEqual(bindings.requests, [])
    assert.equal(b.calls.getRegistration, 0)
  })

  test('push turned off on a later page, preferences off: the section leaves', async ({
    assert,
  }) => {
    const b = browser()
    const { root, control, bindings } = await bootPush(b, settings(), { preferences: false })
    assert.isNotNull(control())
    await act(async () => {
      bindings.emitPage({ inbox: prop({ counts: { unread: 0, unseen: 0, at: 9 } }) })
      await settle()
    })
    assert.equal(root.innerHTML, '')
  })

  test('<PushDevices>: the device section anywhere, with its own labels and classes', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const { root, $, control } = await bootPush(b, settings(true), {
      devices: [laptop, phone],
      element: (
        <PushDevices
          labels={{ pushDevice: 'This browser', pushDevices: 'Elsewhere' }}
          classes={{ push: 'my-push' }}
        />
      ),
    })
    assert.equal(control()?.getAttribute('data-state'), 'on')
    assert.include(control()!.className, 'my-push')
    assert.equal($('[data-inbox-push-device-title]')?.textContent, 'This browser')
    assert.equal($('[data-inbox-push-other-devices] h3')?.textContent, 'Elsewhere')
    assert.isNull($('table'))
    assert.isNull($('[data-inbox-preferences]'))
    assert.isTrue(root.firstElementChild!.hasAttribute('data-inbox-push-device'))
  })

  test('<PushDevices> puts the app’s class, attributes, handlers and ref on the section', async ({
    assert,
  }) => {
    const b = browser({ permission: 'granted' })
    b.installed().subscribed()
    const ref = createRef<HTMLDivElement>()
    const clicks: string[] = []
    const { control } = await bootPush(b, settings(true), {
      devices: [laptop],
      element: (
        <PushDevices
          className="mt-2"
          data-test="x"
          id="push"
          tabIndex={3}
          onClick={() => clicks.push('app')}
          ref={ref}
        />
      ),
    })
    const section = control()!
    assert.strictEqual(ref.current, section)
    assert.equal(section.id, 'push')
    assert.equal(section.dataset.test, 'x')
    assert.isTrue(section.classList.contains('mt-2'))
    assert.equal(section.tabIndex, -1)
    assert.equal(section.getAttribute('data-state'), 'on')
    await act(async () => {
      fireEvent.click(section.querySelector('[data-inbox-push-device-button]')!)
      await settle()
    })
    assert.deepEqual(clicks, ['app'])
    assert.equal(section.getAttribute('data-state'), 'off')
  })

  test('<PushDevices> renders nothing while the app sends no pushes', async ({ assert }) => {
    const b = browser()
    const { root } = await bootPush(b, null, { element: <PushDevices /> })
    assert.equal(root.innerHTML, '')
    assert.equal(b.calls.getRegistration, 0)
  })
})

// The frequency column.
test.group('NotificationPreferences | frequency', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  const select = (root: HTMLElement, category: string) =>
    root.querySelector<HTMLSelectElement>(`[data-inbox-frequency="${category}"]`)
  const describedBy = (element: Element) =>
    (element.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent)

  // Fails if the column is missing while digests are offered, is not after
  // the channels, or a row without a frequency gets a menu.
  test('a Frequency column after the channels, a menu per category with a frequency', async ({
    assert,
  }) => {
    const { answer } = await boot()
    const { root, $ } = mount()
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
    // No menu where the category has no frequency, but the cell is there.
    const comments = root.querySelector('[data-inbox-preference-category="comments"]')!
    assert.lengthOf(comments.querySelectorAll('td'), 3)
    assert.isNull(select(root, 'comments'))
    assert.isNull(select(root, 'security'))
    // The global row and the group heading span the new column.
    assert.lengthOf($('[data-inbox-preferences-global] tr')!.querySelectorAll('td'), 3)
    assert.equal($('th[scope="rowgroup"]')!.getAttribute('colspan'), '4')
  })

  // Fails if an older server, or digests off, gets anything new.
  test('no column without `frequencies`', async ({ assert }) => {
    const { answer } = await boot()
    const { root, $ } = mount()
    await answer(0, ok(digestTable({ frequencies: null, notificationHours: null })))
    assert.deepEqual(
      [...root.querySelectorAll('thead th')].map((th) => th.textContent),
      ['Category', 'In the app', 'Email']
    )
    assert.isNull(root.querySelector('select'))
    assert.equal($('th[scope="rowgroup"]')!.getAttribute('colspan'), '3')
  })

  // Fails if a change waits for the server, or sends more than the frequency.
  test('a change shows at once and saves the frequency alone', async ({ assert }) => {
    const { calls, answer } = await boot()
    const { root } = mount()
    await answer(0, ok(digestTable({ notificationHours: null })))
    await act(async () =>
      fireEvent.change(select(root, 'billing')!, { target: { value: 'weekly' } })
    )
    assert.equal(select(root, 'billing')!.value, 'weekly')
    assert.deepInclude(posts(calls)[0].req, { data: { frequencies: { billing: 'weekly' } } })
    await answer(1, ok(digestTable({ frequency: 'weekly', notificationHours: null })))
    assert.equal(select(root, 'billing')!.value, 'weekly')
  })

  // Fails if a refused frequency stays, or its error is not told: a toast,
  // and the server's refusal by the menu (announced, and tied to it).
  test('a refused change goes back, with the toast and the error at the cell', async ({
    assert,
  }) => {
    const { client, answer } = await boot()
    const { root } = mount()
    await answer(0, ok(digestTable({ notificationHours: null })))
    await act(async () =>
      fireEvent.change(select(root, 'billing')!, { target: { value: 'weekly' } })
    )
    await answer(1, {
      status: 422,
      headers: {},
      data: { errors: [{ field: 'frequencies.billing', message: 'not offered', rule: 'x' }] },
    })
    const menu = select(root, 'billing')!
    assert.equal(menu.value, 'daily')
    assert.equal(menu.getAttribute('aria-invalid'), 'true')
    const error = root.querySelector('[data-inbox-frequency-error="billing"]')!
    assert.equal(error.getAttribute('role'), 'alert')
    assert.equal(error.textContent, 'This frequency is not offered any more.')
    assert.deepEqual(describedBy(menu), ['This frequency is not offered any more.'])
    const toasts = client.toast.store.getSnapshot().toasts
    assert.lengthOf(toasts, 1)
    assert.equal(toasts[0].type, 'error')

    // A new choice clears it.
    await act(async () => fireEvent.change(menu, { target: { value: 'hourly' } }))
    assert.isNull(root.querySelector('[data-inbox-frequency-error="billing"]'))
    assert.isNull(menu.getAttribute('aria-invalid'))
  })

  // Fails if a menu that changes nothing is enabled, has no reason, or is
  // out of the tab order (it is found and heard, as a disabled switch is).
  test('disabled while the category gets no digest channel: the reason, in the tab order', async ({
    assert,
  }) => {
    const { calls, answer } = await boot()
    const { root } = mount()
    await answer(0, ok(digestTable({ mail: false, notificationHours: null })))
    const menu = select(root, 'billing')!
    assert.equal(menu.getAttribute('aria-disabled'), 'true')
    assert.isFalse(menu.disabled)
    assert.isFalse(menu.hasAttribute('tabindex'))
    // The name alone; the reason as its description, shown in the cell.
    assert.equal(menu.getAttribute('aria-label'), 'Billing: frequency')
    assert.deepEqual(describedBy(menu), ['Turn on Email to choose how often'])
    assert.include(
      root.querySelector('[data-inbox-preference-category="billing"]')!.textContent,
      'Turn on Email to choose how often'
    )
    // a native select ignores aria-disabled, so it
    // offers only its current value: nothing to pick, nothing undone.
    assert.deepEqual(
      [...menu.options].map((option) => [option.value, option.textContent]),
      [['daily', 'Daily digest']]
    )
    await act(async () => fireEvent.change(menu, { target: { value: 'weekly' } }))
    assert.lengthOf(posts(calls), 0)
    assert.equal(select(root, 'billing')!.value, 'daily')
  })

  /** A frequency change answered by a 422 on the zone alone, then resent without it. */
  async function zoneRefused(
    props: NotificationPreferencesProps,
    withHours: boolean,
    standaloneEditor = false
  ) {
    const answered = (frequency: 'daily' | 'weekly') => ({
      ...digestTable({ frequency, ...(withHours ? {} : { notificationHours: null }) }),
      timezone: 'UTC',
    })
    const { calls, answer } = await boot()
    const mounted = mount(props, standaloneEditor)
    await answer(0, ok(answered('daily')))
    await act(async () =>
      fireEvent.change(select(mounted.root, 'billing')!, { target: { value: 'weekly' } })
    )
    if (!(posts(calls)[0].req.data as { timezone?: string }).timezone) {
      throw new Error('the save carried no zone')
    }
    await act(async () => {
      posts(calls)[0].resolve({
        status: 422,
        headers: {},
        data: { errors: [{ field: 'timezone', message: 'bad zone', rule: 'x' }] },
      })
      await tick()
    })
    await act(async () => {
      posts(calls)[1].resolve(ok(answered('weekly')))
      await tick()
    })
    return mounted
  }

  // Fails if, with digests and no hours editor on the
  // page, a browser zone the server refused is not said: the digests then
  // keep another zone, silently.
  test('a refused zone is said below the table when no hours editor shows', async ({ assert }) => {
    const { $ } = await zoneRefused({}, false)
    const said = $('[data-inbox-preferences-zone-error]')!
    assert.equal(said.getAttribute('role'), 'alert')
    assert.equal(
      said.textContent,
      'Your browser’s time zone could not be saved, so your digests keep the zone saved before.'
    )
    cleanup()
    getNotificationsClient()?.destroy()
    // With the editor below the table, the editor says it, once.
    const withEditor = await zoneRefused({}, true)
    assert.isNull(withEditor.$('[data-inbox-preferences-zone-error]'))
    assert.isNotNull(withEditor.$('[data-inbox-hours-zone-error]'))
  })

  // Fails if an app that places <NotificationHoursEditor>
  // elsewhere cannot keep the table from showing a second one.
  test('hoursEditor={false} leaves the hours editor out of the table', async ({ assert }) => {
    const { $ } = await zoneRefused({ hoursEditor: false }, true)
    assert.isNull($('[data-inbox-hours]'))
    assert.isNotNull($('[data-inbox-preferences-zone-error]'))
  })

  // Fails if a page with the table's editor left out
  // and a standalone <NotificationHoursEditor> says a refused zone twice.
  test('hoursEditor={false} and a standalone editor: the refused zone is said once', async ({
    assert,
  }) => {
    const { root } = await zoneRefused({ hoursEditor: false }, true, true)
    assert.lengthOf(
      root.querySelectorAll('[data-inbox-preferences-zone-error], [data-inbox-hours-zone-error]'),
      1
    )
    assert.isNotNull(root.querySelector('[data-inbox-hours-zone-error]'))
  })

  // Fails if a table and a standalone editor on one page each
  // read the table on mount (two GETs for one page).
  test('a table and a standalone editor share one load on mount', async ({ assert }) => {
    const { calls, answer } = await boot()
    const { root } = mount({ hoursEditor: false }, true)
    await tick()
    assert.lengthOf(
      calls.filter(({ req }) => req.method === 'get'),
      1
    )
    await answer(0, ok(digestTable()))
    assert.isNotNull(root.querySelector('table'))
    assert.isNotNull(root.querySelector('[data-inbox-hours]'))
  })

  // Fails if the frequency column uses a physical side
  // (it would not mirror right to left).
  test('right to left: the frequency column uses only logical sides', async ({ assert }) => {
    const { answer } = await boot()
    const { root } = mount()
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

  // Fails if a frequency the server no longer offers
  // disappears from the menu (the select would show another value).
  test('a current frequency no longer offered stays, marked', async ({ assert }) => {
    const { answer } = await boot()
    const { root } = mount()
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

  // Fails if a category key with a space (or another
  // character an IDREF list cannot hold) breaks the menu's description.
  test('a category key with a space still ties the reason to its menu', async ({ assert }) => {
    const { answer } = await boot()
    const { root } = mount()
    const spaced = digestTable({ mail: false, notificationHours: null })
    spaced.categories[0] = { ...spaced.categories[0], key: 'billing plan' }
    await answer(0, ok(spaced))
    const menu = select(root, 'billing plan')!
    const ids = menu.getAttribute('aria-describedby')!.split(' ')
    assert.lengthOf(ids, 1)
    assert.notMatch(ids[0], /\s/)
    assert.deepEqual(describedBy(menu), ['Turn on Email to choose how often'])
  })

  // Fails if the menu is not reached by Tab after the row's switches.
  test('keyboard: the menu comes after the row’s switches, a native select', async ({ assert }) => {
    const { answer } = await boot()
    const { root } = mount()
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

  // Fails if the provider's texts do not reach the column, or a text it
  // lacks does not fall back to English.
  test("the provider's texts, and English for the ones it lacks", async ({ assert }) => {
    const { answer } = await boot()
    const view = render(
      <NotificationsProvider
        page={{ url: '/', props: { inbox: prop({ preferences: true }) } }}
        labels={{
          inbox_preferences_frequency: 'Frequência',
          inbox_preferences_frequency_label: '{category}: frequência',
        }}
      >
        <NotificationPreferences />
      </NotificationsProvider>
    )
    await answer(0, ok(digestTable({ notificationHours: null })))
    const root = view.container
    assert.equal([...root.querySelectorAll('thead th')].at(-1)!.textContent, 'Frequência')
    assert.equal(select(root, 'billing')!.getAttribute('aria-label'), 'Billing: frequência')
    assert.equal(select(root, 'billing')!.options[0].textContent, 'Instantly')
  })
})
