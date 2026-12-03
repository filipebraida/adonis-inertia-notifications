// Adapted from inertiaui/notifications (js/preferences.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import { InboxHttp, InboxTimeoutError } from '../../src/client/core/http.ts'
import { SECOND_REREAD_MS } from '../../src/client/core/inbox_store.ts'
import { getNotificationsClient, initNotifications } from '../../src/client/core/init.ts'
import { DEFAULT_TRANSLATIONS, setTranslations } from '../../src/client/ui/translations.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import {
  createPreferencesStore,
  isLocked,
  receives,
} from '../../src/client/core/preferences_store.ts'
import type { PreferencesResponse } from '../../src/wire.ts'
import { fakeBindings, fakeClock, type RecordedRequest } from './helpers.ts'
import { BASE, ok, prop, tick } from './inbox_setup.ts'

interface Call {
  req: RecordedRequest
  resolve(res: HttpResponseLike): void
}

const failed: HttpResponseLike = { status: 500, headers: {}, data: {} }

/** The table: `billing` offers inbox and mail, `comments` only inbox, `security` is locked. */
function response(
  billing: Record<string, boolean>,
  comments: Record<string, boolean> = { inbox: true },
  mail = true,
  inboxSwitch = true
): PreferencesResponse {
  return {
    channels: [
      {
        key: 'inbox',
        label: 'In the app',
        globalSwitch: inboxSwitch,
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
    groups: [],
    categories: [
      {
        key: 'billing',
        label: 'Billing',
        description: 'Invoices.',
        group: null,
        locked: false,
        channels: billing,
        frequency: null,
      },
      {
        key: 'comments',
        label: 'Comments',
        description: null,
        group: null,
        locked: false,
        channels: comments,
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

/** A store whose requests wait for the test to answer them; they time out after 1 s of the fake clock. */
function make(url = BASE) {
  const calls: Call[] = []
  const clock = fakeClock()
  const bindings = fakeBindings()
  bindings.respond((req) => new Promise((resolve) => calls.push({ req, resolve })))
  const http = new InboxHttp(bindings, {
    baseUrl: () => url,
    uid: () => null,
    timeout: 1000,
    timers: clock,
  })
  const failures: unknown[] = []
  const store = createPreferencesStore(http, {
    url: () => url,
    onFailure: (error) => failures.push(error),
    timers: clock,
  })
  /** The requests of a method, in the order they were made. */
  const gets = () => calls.filter(({ req }) => req.method === 'get')
  return { store, calls, clock, failures, gets }
}

async function setup(initial: unknown = response({ inbox: true, mail: true })) {
  const made = make()
  const loading = made.store.load()
  made.calls[0].resolve(ok(initial))
  await loading
  const { store } = made
  const data = () => store.getState().data!
  const channels = (category: string) =>
    data().categories.find(({ key }) => key === category)!.channels
  const channel = (key: string) => data().channels.find((entry) => entry.key === key)!.enabled
  return { ...made, data, channels, channel }
}

test.group('preferences store', () => {
  test('loads the preferences from the inbox routes', async ({ assert }) => {
    const { store, calls } = await setup()

    assert.deepInclude(calls[0].req, { method: 'get', url: `${BASE}/preferences` })
    assert.equal(store.getState().status, 'ready')
    assert.deepEqual(
      store.getState().data!.channels.map(({ key }) => key),
      ['inbox', 'mail']
    )
    assert.deepEqual(
      store.getState().data!.categories.map(({ key, locked }) => [key, locked]),
      [
        ['billing', false],
        ['comments', false],
        ['security', true],
      ]
    )
  })

  test('starts idle, and shows loading while the first load runs', async ({ assert }) => {
    const { store, calls } = make()
    assert.deepEqual(store.getState(), { status: 'idle', data: null, reloading: false })

    const loading = store.load()
    assert.deepEqual(store.getState(), { status: 'loading', data: null, reloading: false })
    calls[0].resolve(ok(response({ inbox: true, mail: true })))
    await loading
    assert.equal(store.getState().status, 'ready')
  })

  test('shows an error without the URL of the inbox routes, or when loading fails', async ({
    assert,
  }) => {
    const empty = make('')
    await empty.store.load()
    assert.equal(empty.store.getState().status, 'error')
    assert.lengthOf(empty.calls, 0)

    const { store, calls } = make()
    const loading = store.load()
    calls[0].resolve(failed)
    await loading
    assert.equal(store.getState().status, 'error')

    // An answer that is not the table.
    const again = store.load()
    calls[1].resolve(ok({ channels: [] }))
    await again
    assert.deepEqual(store.getState(), { status: 'error', data: null, reloading: false })
  })

  test('reads a response without groups, from an older server, as no groups', async ({
    assert,
  }) => {
    const { groups: omitted, ...older } = response({ inbox: true, mail: true })
    assert.isArray(omitted)
    const { store, calls, data } = await setup(older)
    assert.deepEqual(data().groups, [])

    // The answer to a save is read the same way.
    const saving = store.setPreference('billing', 'mail', false)
    calls[1].resolve(ok(older))
    await saving
    assert.deepEqual(data().groups, [])

    const fresh = make()
    fresh.store.hydrate(older as PreferencesResponse)
    assert.deepEqual(fresh.store.getState().data!.groups, [])
  })

  test('hydrate shows the preferences a page passed, without a request', async ({ assert }) => {
    const { store, calls } = make()
    store.hydrate(response({ inbox: false, mail: true }))

    assert.equal(store.getState().status, 'ready')
    assert.deepEqual(store.getState().data!.categories[0].channels, { inbox: false, mail: true })
    assert.lengthOf(calls, 0)

    // A page prop that is not the table changes nothing.
    store.hydrate({ channels: 'nope' } as unknown as PreferencesResponse)
    assert.deepEqual(store.getState().data!.categories[0].channels, { inbox: false, mail: true })
  })

  test('hydrate shows the page prop while the first load runs; the load answers over it', async ({
    assert,
  }) => {
    const { store, calls } = make()

    const loading = store.load()
    store.hydrate(response({ inbox: false, mail: false }))
    assert.equal(store.getState().status, 'ready')
    assert.isTrue(store.getState().reloading)
    assert.deepEqual(store.getState().data!.categories[0].channels, { inbox: false, mail: false })

    // The load is not cancelled: its answer is newer than the page prop.
    calls[0].resolve(ok(response({ inbox: true, mail: true })))
    await loading
    assert.deepEqual(store.getState().data!.categories[0].channels, { inbox: true, mail: true })
    assert.equal(store.getState().status, 'ready')
    assert.isFalse(store.getState().reloading)
  })

  test("after a user switch, the new user's page prop shows at once though the auto-load already started", async ({
    assert,
  }) => {
    const { store, calls } = await setup()
    const unsubscribe = store.subscribe(() => {})
    store.reset()
    await tick()
    assert.deepEqual(store.getState(), { status: 'loading', data: null, reloading: false })

    store.hydrate(response({ inbox: false, mail: true }))
    assert.equal(store.getState().status, 'ready')
    assert.deepEqual(store.getState().data!.categories[0].channels, { inbox: false, mail: true })

    calls[1].resolve(ok(response({ inbox: true, mail: false })))
    await tick()
    assert.deepEqual(store.getState().data!.categories[0].channels, { inbox: true, mail: false })
    unsubscribe()
  })

  test('hydrate does nothing once the table loaded, as a page prop from history is stale', async ({
    assert,
  }) => {
    const { store, calls, channels } = await setup()

    const saving = store.setPreference('billing', 'mail', false)
    calls[1].resolve(ok(response({ inbox: true, mail: false })))
    await saving

    store.hydrate(response({ inbox: true, mail: true }, { inbox: false }))
    assert.deepEqual(channels('billing'), { inbox: true, mail: false })
    assert.deepEqual(channels('comments'), { inbox: true })

    // Nor after a failed reload that kept the table.
    const loading = store.load()
    calls[2].resolve(failed)
    await loading
    store.hydrate(response({ inbox: true, mail: true }, { inbox: false }))
    assert.equal(store.getState().status, 'error')
    assert.deepEqual(channels('comments'), { inbox: true })
  })

  test('hydrate shows the page prop after a failed first load: the store had no table', async ({
    assert,
  }) => {
    const failing = make()
    const loading = failing.store.load()
    failing.calls[0].resolve(failed)
    await loading
    failing.store.hydrate(response({ inbox: true, mail: true }))
    assert.equal(failing.store.getState().status, 'ready')
    assert.deepEqual(failing.store.getState().data!.categories[0].channels, {
      inbox: true,
      mail: true,
    })
  })

  test('shows a change at once and sends only that change', async ({ assert }) => {
    const { store, calls, channels } = await setup()

    const saving = store.setPreference('billing', 'mail', false)

    assert.deepEqual(channels('billing'), { inbox: true, mail: false })
    assert.deepInclude(calls[1].req, {
      method: 'post',
      url: `${BASE}/preferences`,
      data: { preferences: { billing: { mail: false } } },
    })

    calls[1].resolve(ok(response({ inbox: true, mail: false })))
    await saving

    assert.deepEqual(channels('billing'), { inbox: true, mail: false })
    assert.lengthOf(calls, 2)
  })

  test('ignores locked categories, unknown channels, and choices that change nothing', async ({
    assert,
  }) => {
    const { store, calls } = await setup()

    await store.setPreference('security', 'mail', false)
    await store.setPreference('comments', 'mail', false)
    await store.setPreference('unknown', 'mail', false)
    await store.setPreference('billing', 'mail', true)

    assert.lengthOf(calls, 1)
  })

  test('ignores changes before the preferences loaded', async ({ assert }) => {
    const { store, calls } = make()
    await store.setPreference('billing', 'mail', false)
    await store.setChannel('mail', false)
    assert.lengthOf(calls, 0)
    assert.deepEqual(store.getState(), { status: 'idle', data: null, reloading: false })
  })

  test('undoes a change that fails, and keeps the changes that are still being saved', async ({
    assert,
  }) => {
    const { store, calls, channels, failures } = await setup()

    const first = store.setPreference('billing', 'mail', false)
    const second = store.setPreference('comments', 'inbox', false)

    calls[1].resolve(failed)
    await first

    assert.deepEqual(channels('billing'), { inbox: true, mail: true })
    assert.deepEqual(channels('comments'), { inbox: false })
    assert.lengthOf(failures, 1)

    calls[2].resolve(ok(response({ inbox: true, mail: true }, { inbox: false })))
    await second

    assert.deepEqual(channels('comments'), { inbox: false })
    assert.lengthOf(failures, 1)
  })

  test('does not let the response to an earlier change undo a later one, in whichever order they arrive', async ({
    assert,
  }) => {
    const { store, calls, channels } = await setup()

    const first = store.setPreference('billing', 'mail', false)
    const second = store.setPreference('billing', 'inbox', false)

    // The second change was saved after the first, but its response arrives first.
    calls[2].resolve(ok(response({ inbox: false, mail: false })))
    await second
    calls[1].resolve(ok(response({ inbox: true, mail: false })))
    await first

    assert.deepEqual(channels('billing'), { inbox: false, mail: false })
  })

  test('saves one change of a switch at a time, so the server saves the newest choice last', async ({
    assert,
  }) => {
    const { store, calls, channels } = await setup()

    const first = store.setPreference('billing', 'mail', false)
    const second = store.setPreference('billing', 'mail', true)
    assert.lengthOf(calls, 2)
    assert.deepEqual(channels('billing'), { inbox: true, mail: true })

    calls[1].resolve(ok(response({ inbox: true, mail: false })))
    await tick()
    assert.deepEqual(calls[2].req.data, { preferences: { billing: { mail: true } } })
    assert.deepEqual(channels('billing'), { inbox: true, mail: true })

    calls[2].resolve(ok(response({ inbox: true, mail: true })))
    await Promise.all([first, second])
    assert.deepEqual(channels('billing'), { inbox: true, mail: true })
    assert.lengthOf(calls, 3)
  })

  test('sends nothing more when the user changed a switch back to what the server has', async ({
    assert,
  }) => {
    const { store, calls, channels, failures } = await setup()

    const first = store.setPreference('billing', 'mail', false)
    const second = store.setPreference('billing', 'mail', true)

    calls[1].resolve(failed)
    await Promise.all([first, second])

    assert.deepEqual(channels('billing'), { inbox: true, mail: true })
    assert.lengthOf(calls, 2)
    // The failed value is one the user had already given up: nothing to tell.
    assert.lengthOf(failures, 0)
  })

  test('shows what the server saved when the newest change of a switch fails', async ({
    assert,
  }) => {
    const { store, calls, channels, failures } = await setup()

    const first = store.setPreference('billing', 'mail', false)
    const second = store.setPreference('billing', 'mail', true)

    calls[1].resolve(ok(response({ inbox: true, mail: false })))
    await tick()
    calls[2].resolve(failed)
    await Promise.all([first, second])

    assert.deepEqual(channels('billing'), { inbox: true, mail: false })
    assert.lengthOf(failures, 1)
  })

  test('no failure for a change while a newer one of the same switch is queued; that one reports for itself', async ({
    assert,
  }) => {
    const { store, calls, clock, channels, failures } = await setup()

    // Off times out, on is queued; the re-read finds off applied, so on is sent.
    const first = store.setPreference('billing', 'mail', false)
    const second = store.setPreference('billing', 'mail', true)
    clock.advance(1000)
    await tick()
    calls[2].resolve(ok(response({ inbox: true, mail: false })))
    await tick()
    assert.deepEqual(channels('billing'), { inbox: true, mail: true })
    assert.lengthOf(failures, 0)

    // The newest one fails: it reports, once.
    calls[3].resolve(failed)
    await Promise.all([first, second])
    assert.deepEqual(channels('billing'), { inbox: true, mail: false })
    assert.lengthOf(failures, 1)
  })

  test('an answer that leaves the switch out goes back, with a failure', async ({ assert }) => {
    const { store, calls, channels, channel, failures } = await setup()

    // The server stopped offering mail for billing: it ignored the change.
    const saving = store.setPreference('billing', 'mail', false)
    calls[1].resolve(ok(response({ inbox: true })))
    await saving
    assert.deepEqual(channels('billing'), { inbox: true, mail: true })
    assert.lengthOf(failures, 1)

    // An answer that is not the table says nothing either.
    const switching = store.setChannel('mail', false)
    calls[2].resolve(ok({ saved: true }))
    await switching
    assert.isTrue(channel('mail'))
    assert.lengthOf(failures, 2)
  })

  test('an answer with another value than the one sent goes to it, with a failure', async ({
    assert,
  }) => {
    const { store, calls, channels, failures } = await setup()

    // The category became locked meanwhile: the server keeps it on.
    const saving = store.setPreference('billing', 'mail', false)
    calls[1].resolve(ok(response({ inbox: true, mail: true })))
    await saving
    assert.deepEqual(channels('billing'), { inbox: true, mail: true })
    assert.lengthOf(failures, 1)
  })

  test('keeps a change saved while the preferences loaded', async ({ assert }) => {
    const { store, calls, channels } = await setup()

    const loading = store.load()
    const saving = store.setPreference('billing', 'mail', false)
    calls[2].resolve(ok(response({ inbox: true, mail: false })))
    await saving

    // Read before the change was saved.
    calls[1].resolve(ok(response({ inbox: true, mail: true }, { inbox: false })))
    await loading

    assert.deepEqual(channels('billing'), { inbox: true, mail: false })
    assert.deepEqual(channels('comments'), { inbox: false })
  })

  test('a failed reload says error and keeps the table; saves still work; a later load is ready again', async ({
    assert,
  }) => {
    const { store, calls, channels } = await setup()

    const loading = store.load()
    assert.equal(store.getState().status, 'ready')
    assert.isTrue(store.getState().reloading)
    calls[1].resolve(failed)
    await loading
    assert.equal(store.getState().status, 'error')
    assert.isFalse(store.getState().reloading)
    assert.deepEqual(channels('billing'), { inbox: true, mail: true })

    const saving = store.setPreference('billing', 'mail', false)
    assert.deepEqual(channels('billing'), { inbox: true, mail: false })
    calls[2].resolve(ok(response({ inbox: true, mail: false })))
    await saving
    assert.deepEqual(channels('billing'), { inbox: true, mail: false })

    // A save that went through does not clear the error: the table was not read again.
    assert.equal(store.getState().status, 'error')

    // A retry says it runs, and the error stays until it answers.
    const again = store.load()
    assert.deepInclude(store.getState(), { status: 'error', reloading: true })
    calls[3].resolve(ok(response({ inbox: true, mail: false })))
    await again
    assert.deepInclude(store.getState(), { status: 'ready', reloading: false })

    // A retry that fails again stays an error, no longer reloading.
    const third = store.load()
    calls[4].resolve(failed)
    await third
    assert.deepInclude(store.getState(), { status: 'error', reloading: false })
  })

  test('turns a channel off for every category at once, and sends only that switch', async ({
    assert,
  }) => {
    const { store, calls, channels, channel } = await setup()

    const saving = store.setChannel('mail', false)

    assert.isFalse(channel('mail'))
    assert.deepInclude(calls[1].req, {
      method: 'post',
      url: `${BASE}/preferences`,
      data: { channels: { mail: false } },
    })

    calls[1].resolve(ok(response({ inbox: true, mail: true }, { inbox: true }, false)))
    await saving

    assert.isFalse(channel('mail'))
    assert.isTrue(channel('inbox'))
    assert.deepEqual(channels('billing'), { inbox: true, mail: true })
  })

  test('undoes a channel switch that fails', async ({ assert }) => {
    const { store, calls, channel, failures } = await setup()

    const saving = store.setChannel('mail', false)
    calls[1].resolve(failed)
    await saving

    assert.isTrue(channel('mail'))
    assert.lengthOf(failures, 1)
  })

  test('ignores channels without a switch for every category, and channel switches that change nothing', async ({
    assert,
  }) => {
    const { store, calls } = await setup(
      response({ inbox: true, mail: true }, { inbox: true }, true, false)
    )

    await store.setChannel('inbox', false)
    await store.setChannel('mail', true)
    await store.setChannel('slack', false)

    assert.lengthOf(calls, 1)
  })

  test('keeps a channel switch saved while the preferences loaded', async ({ assert }) => {
    const { store, calls, channel } = await setup()

    const loading = store.load()
    const saving = store.setChannel('mail', false)
    calls[2].resolve(ok(response({ inbox: true, mail: true }, { inbox: true }, false)))
    await saving

    // Read before the switch was saved.
    calls[1].resolve(ok(response({ inbox: true, mail: true })))
    await loading

    assert.isFalse(channel('mail'))
  })

  test('leaves out a channel the server stopped offering while it saved', async ({ assert }) => {
    const { store, calls, channels } = await setup()
    const offered = response({ inbox: true })

    const saving = store.setPreference('billing', 'mail', false)
    const loading = store.load()
    calls[2].resolve(ok(offered))
    await loading
    calls[1].resolve(ok(offered))
    await saving

    assert.deepEqual(channels('billing'), { inbox: true })
    assert.lengthOf(calls, 3)
  })

  test('a save without an answer in time reads the preferences again instead of undoing', async ({
    assert,
  }) => {
    const { store, calls, clock, channels, failures } = await setup()

    const saving = store.setPreference('billing', 'mail', false)
    clock.advance(1000)
    await tick()

    // The switch stays where the user put it while the truth is read.
    assert.deepInclude(calls[2].req, { method: 'get', url: `${BASE}/preferences` })
    assert.deepEqual(channels('billing'), { inbox: true, mail: false })

    // The server did apply it.
    calls[2].resolve(ok(response({ inbox: true, mail: false })))
    await saving
    assert.deepEqual(channels('billing'), { inbox: true, mail: false })
    assert.lengthOf(failures, 0)
    assert.equal(store.getState().status, 'ready')
  })

  test('a save without an answer in time still not applied at the second read goes back, with a failure', async ({
    assert,
  }) => {
    const { store, calls, clock, channels, failures } = await setup()

    const saving = store.setPreference('billing', 'mail', false)
    clock.advance(1000)
    await tick()
    calls[2].resolve(ok(response({ inbox: true, mail: true })))
    await tick()

    // Not applied yet: the slow request may still commit. The switch waits.
    assert.lengthOf(calls, 3)
    assert.deepEqual(channels('billing'), { inbox: true, mail: false })
    assert.lengthOf(failures, 0)

    clock.advance(SECOND_REREAD_MS)
    await tick()
    assert.deepInclude(calls[3].req, { method: 'get', url: `${BASE}/preferences` })
    calls[3].resolve(ok(response({ inbox: true, mail: true })))
    await saving

    assert.deepEqual(channels('billing'), { inbox: true, mail: true })
    assert.lengthOf(failures, 1)
    assert.instanceOf(failures[0], InboxTimeoutError)
  })

  test('a save without an answer in time that commits before the second read stays, without a failure', async ({
    assert,
  }) => {
    const { store, calls, clock, channels, failures } = await setup()

    const saving = store.setPreference('billing', 'mail', false)
    clock.advance(1000)
    await tick()
    calls[2].resolve(ok(response({ inbox: true, mail: true })))
    await tick()
    clock.advance(SECOND_REREAD_MS)
    await tick()
    calls[3].resolve(ok(response({ inbox: true, mail: false })))
    await saving

    assert.deepEqual(channels('billing'), { inbox: true, mail: false })
    assert.lengthOf(failures, 0)
    assert.equal(store.getState().status, 'ready')
  })

  test('a user switch between the two reads of a save without an answer discards both', async ({
    assert,
  }) => {
    const { store, calls, clock, failures } = await setup()

    const saving = store.setPreference('billing', 'mail', false)
    clock.advance(1000)
    await tick()
    calls[2].resolve(ok(response({ inbox: true, mail: true })))
    await tick()

    store.reset()
    clock.advance(SECOND_REREAD_MS)
    await saving
    await tick()

    assert.lengthOf(calls, 3)
    assert.lengthOf(failures, 0)
    assert.deepEqual(store.getState(), { status: 'idle', data: null, reloading: false })
    assert.equal(clock.pending(), 0)
  })

  test('saves timing out together share their re-reads: one more read after the one in flight, not one each', async ({
    assert,
  }) => {
    const { store, clock, channels, channel, failures, gets } = await setup()

    const saving = [
      store.setPreference('billing', 'mail', false),
      store.setPreference('comments', 'inbox', false),
      store.setChannel('mail', false),
    ]
    clock.advance(1000)
    await tick()
    assert.lengthOf(gets(), 2)

    const applied = ok(response({ inbox: true, mail: false }, { inbox: false }, false))
    gets()[1].resolve(applied)
    await tick()
    assert.lengthOf(gets(), 3)
    gets()[2].resolve(applied)
    await Promise.all(saving)

    assert.lengthOf(gets(), 3)
    assert.lengthOf(failures, 0)
    assert.deepEqual(channels('billing'), { inbox: true, mail: false })
    assert.deepEqual(channels('comments'), { inbox: false })
    assert.isFalse(channel('mail'))
  })

  test('a save without an answer in time whose re-read fails goes back, with a failure', async ({
    assert,
  }) => {
    const { store, calls, clock, channel, failures } = await setup()

    const saving = store.setChannel('mail', false)
    clock.advance(1000)
    await tick()
    calls[2].resolve(failed)
    await saving

    assert.isTrue(channel('mail'))
    assert.lengthOf(failures, 1)
    // The failed re-read is a failed reload: the table stays, with the error.
    assert.equal(store.getState().status, 'error')
  })

  test('a switch changed back during a save without an answer still reads the truth', async ({
    assert,
  }) => {
    const { store, calls, clock, channels, failures } = await setup()

    const first = store.setPreference('billing', 'mail', false)
    const second = store.setPreference('billing', 'mail', true)
    clock.advance(1000)
    await tick()

    // The server applied the first change: the newest choice is sent after the re-read.
    calls[2].resolve(ok(response({ inbox: true, mail: false })))
    await tick()
    assert.deepInclude(calls[3].req, {
      method: 'post',
      data: { preferences: { billing: { mail: true } } },
    })
    calls[3].resolve(ok(response({ inbox: true, mail: true })))
    await Promise.all([first, second])

    assert.deepEqual(channels('billing'), { inbox: true, mail: true })
    assert.lengthOf(failures, 0)
  })

  test('a user switch while re-reads are queued sends no more re-reads', async ({ assert }) => {
    const { store, clock, failures, gets } = await setup()

    const saving = [
      store.setPreference('billing', 'mail', false),
      store.setPreference('comments', 'inbox', false),
    ]
    clock.advance(1000)
    await tick()
    assert.lengthOf(gets(), 2)

    store.reset()
    gets()[1].resolve(ok(response({ inbox: true, mail: false })))
    await Promise.all(saving)
    await tick()

    assert.lengthOf(gets(), 2)
    assert.lengthOf(failures, 0)
  })

  test('forgets the preferences when the user changes, and ignores the answers for the previous user', async ({
    assert,
  }) => {
    const { store, calls, channels, failures } = await setup()
    const unsubscribe = store.subscribe(() => {})

    const saving = store.setPreference('billing', 'mail', false)
    const switching = store.setChannel('mail', false)
    const loading = store.load()
    store.reset()
    assert.deepEqual(store.getState(), { status: 'idle', data: null, reloading: false })

    calls[1].resolve(ok(response({ inbox: true, mail: false })))
    calls[2].resolve(failed)
    calls[3].resolve(ok(response({ inbox: false, mail: false })))
    await Promise.all([saving, switching, loading])
    assert.deepEqual(store.getState().data, null)
    assert.lengthOf(failures, 0)

    // A table on screen loads the new user's preferences.
    await tick()
    assert.deepInclude(calls[4].req, { method: 'get', url: `${BASE}/preferences` })
    calls[4].resolve(ok(response({ inbox: false, mail: true })))
    await tick()
    assert.deepEqual(channels('billing'), { inbox: false, mail: true })
    // Nothing of the previous user's saves is put on top.
    assert.isTrue(store.getState().data!.channels[1].enabled)

    unsubscribe()
  })

  test("a previous user's save that lands after the new user's table changes nothing", async ({
    assert,
  }) => {
    const { store, calls, channels, channel } = await setup()

    const saving = store.setPreference('billing', 'mail', false)
    const switching = store.setChannel('mail', false)
    store.reset()
    store.hydrate(response({ inbox: false, mail: true }))

    calls[1].resolve(ok(response({ inbox: true, mail: false })))
    calls[2].resolve(ok(response({ inbox: true, mail: true }, { inbox: true }, false)))
    await Promise.all([saving, switching])

    assert.deepEqual(channels('billing'), { inbox: false, mail: true })
    assert.isTrue(channel('mail'))
  })

  test('without anyone listening, a reset loads nothing', async ({ assert }) => {
    const { store, calls } = await setup()
    store.reset()
    await tick()
    assert.lengthOf(calls, 1)
  })

  test('tells its listeners of each change, until they unsubscribe', async ({ assert }) => {
    const { store } = make()
    let heard = 0
    const unsubscribe = store.subscribe(() => heard++)
    store.hydrate(response({ inbox: true, mail: true }))
    assert.equal(heard, 1)
    unsubscribe()
    store.reset()
    assert.equal(heard, 1)
  })
})

test.group('preferences helpers', () => {
  test('receives: a locked category always; otherwise the choice while the channel is on', ({
    assert,
  }) => {
    const on = response({ inbox: true, mail: false })
    assert.isTrue(receives(on, 'billing', 'inbox'))
    assert.isFalse(receives(on, 'billing', 'mail'))
    assert.isTrue(receives(on, 'security', 'mail'))

    const mailOff = response({ inbox: true, mail: true }, { inbox: true }, false)
    assert.isFalse(receives(mailOff, 'billing', 'mail'))
    // A locked category goes through a channel switched off.
    assert.isTrue(receives({ ...mailOff }, 'security', 'mail'))

    // What the preferences do not cover is always sent, as on the server.
    assert.isTrue(receives(on, 'unknown', 'mail'))
    assert.isTrue(receives(on, 'comments', 'mail'))
    assert.isTrue(receives(on, 'billing', 'slack'))
  })

  // Decision 15 of Stage 5, after REF/js/preferences.ts:251-270 (`inboxAllows`).
  test('receives: push needs the category on in the app (in-app off means no push)', ({
    assert,
  }) => {
    const channel = (key: string, marks: { inbox?: boolean; push?: boolean } = {}) => ({
      key,
      label: key,
      globalSwitch: true,
      enabled: true,
      digest: false as const,
      inbox: marks.inbox ?? false,
      push: marks.push ?? false,
    })
    const cat = (key: string, channels: Record<string, boolean>, locked = false) => ({
      key,
      label: key,
      description: null,
      group: null,
      locked,
      channels,
      frequency: null,
    })
    const data = {
      channels: [
        channel('inbox', { inbox: true }),
        channel('push', { push: true }),
        channel('mail'),
      ],
      groups: [],
      categories: [
        cat('billing', { inbox: false, push: true, mail: true }),
        cat('comments', { inbox: true, push: true }),
        cat('security', { inbox: false, push: true }, true),
        // Offers push but not the in-app channel: the server always lets it through.
        cat('deploys', { push: true }),
      ],
    }
    assert.isFalse(receives(data, 'billing', 'push'))
    // Only push depends on it: email does not.
    assert.isTrue(receives(data, 'billing', 'mail'))
    assert.isTrue(receives(data, 'comments', 'push'))
    assert.isTrue(receives(data, 'security', 'push'))
    assert.isTrue(receives(data, 'deploys', 'push'))

    // The in-app channel turned off at its own switch turns push off too.
    const inboxOff = {
      ...data,
      channels: [{ ...data.channels[0], enabled: false }, data.channels[1], data.channels[2]],
    }
    assert.isFalse(receives(inboxOff, 'comments', 'push'))
    // Without an in-app channel in the table, push follows its own choice.
    const noInbox = { ...data, channels: [data.channels[1], data.channels[2]] }
    assert.isTrue(receives(noInbox, 'billing', 'push'))
  })

  test('isLocked: only a locked category of the table', ({ assert }) => {
    const data = response({ inbox: true, mail: true })
    assert.isTrue(isLocked(data, 'security'))
    assert.isFalse(isLocked(data, 'billing'))
    assert.isFalse(isLocked(data, 'unknown'))
  })
})

test.group('initNotifications | preferences', (group) => {
  group.each.teardown(() => {
    getNotificationsClient()?.destroy()
    setTranslations({
      inbox_preferences_save_failed: DEFAULT_TRANSLATIONS.inbox_preferences_save_failed,
    })
  })

  /** A client on fake bindings: the table loads, and every save fails with a 500. */
  function client() {
    const bindings = fakeBindings()
    bindings.respond((req) => {
      if (req.url.endsWith('/preferences')) {
        return req.method === 'get' ? ok(response({ inbox: true, mail: true })) : failed
      }
      return { status: 404, headers: {}, data: {} }
    })
    const notifications = initNotifications(bindings, { crossTab: false })
    const toasts = () =>
      notifications.toast.store
        .getSnapshot()
        .toasts.filter((t) => t.state !== 'closing')
        .map((t) => ({ type: t.type, title: t.title }))
    return { bindings, notifications, toasts }
  }

  test("loads from the inbox's url", async ({ assert }) => {
    const { bindings, notifications } = client()
    await notifications.preferences.load()
    assert.equal(notifications.preferences.getState().status, 'error')
    assert.lengthOf(bindings.requests, 0)

    bindings.emitPage({ inbox: prop({ url: '/inbox' }) })
    await notifications.preferences.load()
    assert.deepInclude(bindings.requests[0], { method: 'get', url: '/inbox/preferences' })
    assert.equal(notifications.preferences.getState().status, 'ready')
  })

  test('a switch that cannot be saved goes back and shows an error toast', async ({ assert }) => {
    const { bindings, notifications, toasts } = client()
    bindings.emitPage({ inbox: prop({ url: '/inbox' }) })
    await notifications.preferences.load()

    await notifications.preferences.setPreference('billing', 'mail', false)
    await notifications.preferences.setChannel('mail', false)

    assert.deepEqual(notifications.preferences.getState().data!.categories[0].channels, {
      inbox: true,
      mail: true,
    })
    // One toast for failures in a row.
    assert.deepEqual(toasts(), [{ type: 'error', title: 'Your preferences could not be saved.' }])
  })

  test('the text is the translation at the time of the failure', async ({ assert }) => {
    const { bindings, notifications, toasts } = client()
    bindings.emitPage({ inbox: prop({ url: '/inbox' }) })
    await notifications.preferences.load()
    setTranslations({ inbox_preferences_save_failed: 'Não foi possível salvar.' })

    await notifications.preferences.setPreference('billing', 'mail', false)
    assert.equal(toasts()[0].title, 'Não foi possível salvar.')
  })

  test("another user's inbox forgets the preferences", async ({ assert }) => {
    const { bindings, notifications } = client()
    bindings.emitPage({ inbox: prop({ url: '/inbox', identity: 'user:1' }) })
    await notifications.preferences.load()
    assert.equal(notifications.preferences.getState().status, 'ready')

    bindings.emitPage({ inbox: prop({ url: '/inbox', identity: 'user:2' }) })
    assert.deepEqual(notifications.preferences.getState(), {
      status: 'idle',
      data: null,
      reloading: false,
    })
  })

  test('a logout forgets the preferences, and a destroyed client too', async ({ assert }) => {
    const { bindings, notifications } = client()
    bindings.emitPage({ inbox: prop({ url: '/inbox' }) })
    await notifications.preferences.load()

    bindings.emitPage({ inbox: null })
    assert.deepEqual(notifications.preferences.getState(), {
      status: 'idle',
      data: null,
      reloading: false,
    })

    // A table still on screen: the destroyed client loads nothing more.
    bindings.emitPage({ inbox: prop({ url: '/inbox' }) })
    notifications.preferences.hydrate(response({ inbox: true, mail: true }))
    const unsubscribe = notifications.preferences.subscribe(() => {})
    const before = bindings.requests.length
    notifications.destroy()
    assert.deepEqual(notifications.preferences.getState(), {
      status: 'idle',
      data: null,
      reloading: false,
    })
    await tick()
    assert.lengthOf(bindings.requests, before)
    unsubscribe()
  })
})
