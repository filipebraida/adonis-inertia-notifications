// Adapted from inertiaui/notifications (js/preferences.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import { InboxHttp, InboxTimeoutError } from '../../src/client/core/http.ts'
import { SECOND_REREAD_MS } from '../../src/client/core/inbox_store.ts'
import { getNotificationsClient } from '../../src/client/core/init.ts'
import { setTranslations } from '../../src/client/ui/translations.ts'
import { DEFAULT_TRANSLATIONS } from '../../src/client/ui/translations/all.ts'
import type { HttpResponseLike } from '../../src/client/core/inertia.ts'
import {
  BUSY_RETRIES,
  BUSY_RETRY_MS,
  createPreferencesStore,
  isLocked,
  receives,
} from '../../src/client/core/preferences_store.ts'
import type { PreferencesResponse } from '../../src/wire.ts'
import { fakeBindings, fakeClock, type RecordedRequest, initAll } from './helpers.ts'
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
function make(url = BASE, timeZone: () => string | undefined = () => 'Europe/Lisbon') {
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
    timeZone,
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

  // Fails if two components mounting together (the
  // table and a standalone hours editor) make two requests, or if a later
  // mount or a new user reuses a read that is done or belongs to another.
  test('loadOnce shares the load on its way; a finished one or a reset reads again', async ({
    assert,
  }) => {
    const { store, gets } = make()
    const first = store.loadOnce()
    const second = store.loadOnce()
    assert.lengthOf(gets(), 1)
    gets()[0].resolve(ok(response({ inbox: true, mail: true })))
    await Promise.all([first, second])
    assert.equal(store.getState().status, 'ready')

    void store.loadOnce()
    assert.lengthOf(gets(), 2)
    store.reset()
    void store.loadOnce()
    assert.lengthOf(gets(), 3)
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

  // `inboxAllows`.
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
    const notifications = initAll(bindings, { crossTab: false })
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

  test('a save answered 401 signs the inbox out, with no toast', async ({ assert }) => {
    const { bindings, notifications, toasts } = client()
    bindings.emitPage({ inbox: prop({ url: '/inbox' }) })
    await notifications.preferences.load()
    bindings.respond(() => ({ status: 401, headers: {}, data: {} }))

    await notifications.preferences.setPreference('billing', 'mail', false)

    assert.isTrue(notifications.inbox.store.getSnapshot().signedOut)
    assert.deepEqual(toasts(), [])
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

// ---- Digest frequency, notification hours and the browser's zone ----

const WEEK = {
  monday: ['07:00-22:00'],
  tuesday: ['07:00-22:00'],
  wednesday: ['07:00-22:00'],
  thursday: ['07:00-22:00'],
  friday: ['07:00-22:00'],
  saturday: ['07:00-22:00'],
  sunday: ['07:00-22:00'],
}

type Week = typeof WEEK

/**
 * The table of a server with digests and notification hours on: mail is a
 * digest channel, `billing` (inbox and mail) has a frequency, `comments`
 * (inbox only) and the locked `security` have none.
 */
function digestResponse(
  over: {
    frequency?: 'instant' | 'hourly' | 'daily' | 'weekly'
    enabled?: boolean
    days?: Partial<Week>
    billing?: Record<string, boolean>
    timezone?: string | null
  } = {}
): PreferencesResponse {
  const base = response(over.billing ?? { inbox: true, mail: true })
  return {
    ...base,
    channels: base.channels.map((channel) =>
      channel.key === 'mail' ? { ...channel, digest: true } : channel
    ),
    categories: base.categories.map((category) =>
      category.key === 'billing'
        ? { ...category, frequency: over.frequency ?? 'instant' }
        : category
    ),
    frequencies: ['instant', 'daily', 'weekly'],
    notificationHours: { enabled: over.enabled ?? false, days: { ...WEEK, ...over.days } },
    timezone: over.timezone === undefined ? null : over.timezone,
  }
}

const refused = (...errors: Array<{ field: string; message?: string }>): HttpResponseLike => ({
  status: 422,
  headers: {},
  data: {
    errors: errors.map(({ field, message }) => ({
      field,
      message: message ?? `The ${field} field is invalid`,
      rule: 'x',
    })),
  },
})

const busy: HttpResponseLike = {
  status: 503,
  headers: {},
  data: { errors: [{ message: 'busy', code: 'E_INBOX_PREFERENCES_BUSY' }] },
}

test.group('preferences store | an older server', () => {
  // Fails if the store adds a key an older server (or this one with digests
  // and hours off) did not send, so the table would gain a column it did not have.
  test('reads an answer without digests or hours as it is: no frequencies, no hours, no zone', async ({
    assert,
  }) => {
    const stage5 = response({ inbox: true, mail: true })
    const { data } = await setup(stage5)
    assert.deepEqual(data(), stage5)
    assert.notProperty(data(), 'frequencies')
    assert.notProperty(data(), 'notificationHours')
    assert.notProperty(data(), 'timezone')
  })

  // Fails if a server that predates the keys `digest` and `frequency`
  // breaks the reading, or a value of the wrong kind is kept.
  test('a channel without `digest` is not one; a category without a valid `frequency` has none', async ({
    assert,
  }) => {
    const old = response({ inbox: true, mail: true }) as unknown as {
      channels: Array<Record<string, unknown>>
      categories: Array<Record<string, unknown>>
    }
    for (const channel of old.channels) delete channel.digest
    old.categories[0].frequency = 'monthly'
    delete old.categories[1].frequency
    const { data } = await setup(old)
    assert.deepEqual(
      data().channels.map(({ digest }) => digest),
      [false, false]
    )
    assert.deepEqual(
      data().categories.map(({ frequency }) => frequency),
      [null, null, null]
    )
  })

  // Fails if a frequency or an hours change reaches a server that did not
  // offer them: it would answer 422 or drop them.
  test('setFrequency and setNotificationHours send nothing', async ({ assert }) => {
    const { store, calls } = await setup()
    await store.setFrequency('billing', 'daily')
    await store.setNotificationHours({ enabled: true })
    await store.setNotificationHours({ days: { monday: ['09:00-17:00'] } })
    assert.lengthOf(calls, 1)
  })

  // Fails if a switch's save gains a key (the zone) with the features on.
  test('a switch saves as without digests, with digests and hours on too', async ({ assert }) => {
    const { store, calls } = await setup(digestResponse())
    const saving = store.setPreference('billing', 'mail', false)
    assert.deepEqual(calls[1].req.data, { preferences: { billing: { mail: false } } })
    calls[1].resolve(ok(digestResponse({ billing: { inbox: true, mail: false } })))
    await saving
  })
})

test.group('preferences store | frequency', () => {
  // Fails if the new keys are not read, an unknown frequency is offered, or
  // the order is not instant first.
  test('reads the digest channels, the frequencies offered, the hours and the zone', async ({
    assert,
  }) => {
    const answer = {
      ...digestResponse({ timezone: 'America/Sao_Paulo' }),
      frequencies: ['weekly', 'monthly', 'instant', 'daily'],
      notificationHours: {
        enabled: true,
        days: { monday: ['13:00-17:00', '09:00-12:00', '9-17'], funday: ['01:00-02:00'] },
      },
    }
    const { data } = await setup(answer)
    assert.deepEqual(
      data().channels.map(({ digest }) => digest),
      [false, true]
    )
    assert.equal(data().categories[0].frequency, 'instant')
    assert.deepEqual(data().frequencies, ['instant', 'daily', 'weekly'])
    assert.deepEqual(data().notificationHours, {
      enabled: true,
      days: {
        monday: ['09:00-12:00', '13:00-17:00'],
        tuesday: [],
        wednesday: [],
        thursday: [],
        friday: [],
        saturday: [],
        sunday: [],
      },
    })
    assert.equal(data().timezone, 'America/Sao_Paulo')
  })

  // Fails if the change waits for the server, or the body lacks the zone
  //  or carries more than the frequency.
  test('shows a frequency at once and sends it with the browser zone', async ({ assert }) => {
    const { store, calls, data, failures } = await setup(digestResponse())
    const saving = store.setFrequency('billing', 'daily')
    assert.equal(data().categories[0].frequency, 'daily')
    assert.deepInclude(calls[1].req, {
      method: 'post',
      url: `${BASE}/preferences`,
      data: { frequencies: { billing: 'daily' }, timezone: 'Europe/Lisbon' },
    })
    calls[1].resolve(ok(digestResponse({ frequency: 'daily', timezone: 'Europe/Lisbon' })))
    await saving
    assert.equal(data().categories[0].frequency, 'daily')
    assert.equal(data().timezone, 'Europe/Lisbon')
    assert.lengthOf(failures, 0)
  })

  // Fails if, when a frequency
  // answer and an hours answer arrive in the other order, the later one
  // undoes the other's cell, or the zone both carry is lost.
  test('a frequency and an hours answer in the other order: each keeps its cell and the zone', async ({
    assert,
  }) => {
    const { store, calls, data, failures } = await setup(digestResponse({ timezone: 'UTC' }))
    const frequency = store.setFrequency('billing', 'daily')
    const hours = store.setNotificationHours({ enabled: true })
    assert.equal((calls[1].req.data as { timezone?: string }).timezone, 'Europe/Lisbon')
    assert.equal((calls[2].req.data as { timezone?: string }).timezone, 'Europe/Lisbon')
    // The hours answer first: it was read before the frequency committed.
    calls[2].resolve(ok(digestResponse({ enabled: true, timezone: 'Europe/Lisbon' })))
    await hours
    // Then the frequency's, read before the hours committed.
    calls[1].resolve(ok(digestResponse({ frequency: 'daily', timezone: 'Europe/Lisbon' })))
    await frequency
    assert.equal(data().categories[0].frequency, 'daily')
    assert.isTrue(data().notificationHours!.enabled)
    assert.equal(data().timezone, 'Europe/Lisbon')
    assert.lengthOf(failures, 0)
  })

  // Fails if a browser without a zone sends `timezone: undefined` or an empty one.
  test('a browser without a zone sends the frequency alone', async ({ assert }) => {
    const made = make(BASE, () => undefined)
    const loading = made.store.load()
    made.calls[0].resolve(ok(digestResponse()))
    await loading
    void made.store.setFrequency('billing', 'weekly')
    assert.deepEqual(made.calls[1].req.data, { frequencies: { billing: 'weekly' } })
    assert.notProperty(made.calls[1].req.data as object, 'timezone')
  })

  // Fails if a frequency not offered, a category without one, an unknown
  // category or the shown value is sent.
  test('ignores frequencies not offered, categories without one, and no change', async ({
    assert,
  }) => {
    const { store, calls } = await setup(digestResponse())
    await store.setFrequency('billing', 'hourly')
    await store.setFrequency('comments', 'daily')
    await store.setFrequency('security', 'daily')
    await store.setFrequency('unknown', 'daily')
    await store.setFrequency('billing', 'instant')
    await store.setFrequency('billing', 'yearly' as never)
    assert.lengthOf(calls, 1)
  })

  // Fails if a refused frequency stays on screen, or the server's error is
  // not placed by the control it names.
  test('a 422 puts the frequency back and places the error by its control; a new change clears it', async ({
    assert,
  }) => {
    const { store, calls, data, failures } = await setup(digestResponse())
    const saving = store.setFrequency('billing', 'daily')
    calls[1].resolve(refused({ field: 'frequencies.billing', message: 'not offered' }))
    await saving
    assert.equal(data().categories[0].frequency, 'instant')
    assert.lengthOf(failures, 1)
    assert.deepEqual(store.getState().invalid, {
      'frequency:billing': { problem: 'frequency', message: 'not offered' },
    })

    void store.setFrequency('billing', 'weekly')
    assert.isUndefined(store.getState().invalid)
  })

  // Fails if a browser zone the server does not know makes the frequency
  // impossible to save: the zone is only a bonus.
  test('a 422 on the zone alone saves again without it', async ({ assert }) => {
    const { store, calls, data, failures } = await setup(digestResponse())
    const saving = store.setFrequency('billing', 'daily')
    calls[1].resolve(refused({ field: 'timezone' }))
    await tick()
    assert.deepEqual(calls[2].req.data, { frequencies: { billing: 'daily' } })
    calls[2].resolve(ok(digestResponse({ frequency: 'daily' })))
    await saving
    assert.equal(data().categories[0].frequency, 'daily')
    assert.lengthOf(failures, 0)
    // not silent. The refusal is kept, by the zone, for
    // the editor to say; the next frequency or hours change clears it.
    assert.deepEqual(store.getState().invalid, {
      timezone: { problem: 'invalid', message: 'The timezone field is invalid' },
    })
    void store.setNotificationHours({ enabled: true })
    assert.isUndefined(store.getState().invalid)
  })

  // Fails if a 503 E_INBOX_PREFERENCES_BUSY (nothing written, safe to try
  // again) goes back at once instead of being tried again.
  test('a busy server (503) is tried again after a moment, the change kept meanwhile', async ({
    assert,
  }) => {
    const { store, calls, clock, data, failures } = await setup(digestResponse())
    const saving = store.setFrequency('billing', 'daily')
    calls[1].resolve(busy)
    await tick()
    assert.lengthOf(calls, 2)
    assert.equal(data().categories[0].frequency, 'daily')
    clock.advance(BUSY_RETRY_MS)
    await tick()
    assert.deepEqual(calls[2].req.data, calls[1].req.data)
    calls[2].resolve(ok(digestResponse({ frequency: 'daily' })))
    await saving
    assert.equal(data().categories[0].frequency, 'daily')
    assert.lengthOf(failures, 0)
  })

  // Fails if a server that stays busy is tried forever, or the change stays.
  test('a server still busy after the retries puts the change back, with a failure', async ({
    assert,
  }) => {
    const { store, calls, clock, data, failures } = await setup(digestResponse())
    const saving = store.setFrequency('billing', 'daily')
    for (let attempt = 0; attempt <= BUSY_RETRIES; attempt++) {
      calls[1 + attempt].resolve(busy)
      await tick()
      clock.advance(BUSY_RETRY_MS)
      await tick()
    }
    await saving
    assert.lengthOf(calls, 2 + BUSY_RETRIES)
    assert.equal(data().categories[0].frequency, 'instant')
    assert.lengthOf(failures, 1)
  })

  // Fails if a timed-out frequency save goes back without reading the truth
  // (the rule for switches).
  test('a frequency save without an answer in time reads the preferences again', async ({
    assert,
  }) => {
    const { store, calls, clock, data, failures } = await setup(digestResponse())
    const saving = store.setFrequency('billing', 'daily')
    clock.advance(1000)
    await tick()
    assert.deepInclude(calls[2].req, { method: 'get' })
    assert.equal(data().categories[0].frequency, 'daily')
    calls[2].resolve(ok(digestResponse({ frequency: 'daily' })))
    await saving
    assert.equal(data().categories[0].frequency, 'daily')
    assert.lengthOf(failures, 0)
  })

  // Fails if a load that read before the save puts the old frequency back.
  test('keeps a frequency saved while the preferences loaded', async ({ assert }) => {
    const { store, calls, data } = await setup(digestResponse())
    const loading = store.load()
    const saving = store.setFrequency('billing', 'weekly')
    calls[2].resolve(ok(digestResponse({ frequency: 'weekly' })))
    await saving
    calls[1].resolve(ok(digestResponse()))
    await loading
    assert.equal(data().categories[0].frequency, 'weekly')
  })

  // Fails if the previous user's frequency answer lands on the new user's table.
  test("a previous user's frequency answer changes nothing after a user switch", async ({
    assert,
  }) => {
    const { store, calls, data, failures } = await setup(digestResponse())
    const saving = store.setFrequency('billing', 'daily')
    store.reset()
    store.hydrate(digestResponse())
    calls[1].resolve(refused({ field: 'frequencies.billing' }))
    await saving
    assert.equal(data().categories[0].frequency, 'instant')
    assert.isUndefined(store.getState().invalid)
    assert.lengthOf(failures, 0)
  })

  // Fails if two quick choices race: the newest must be saved last.
  test('saves one frequency change at a time, the newest last', async ({ assert }) => {
    const { store, calls, data } = await setup(digestResponse())
    const first = store.setFrequency('billing', 'daily')
    const second = store.setFrequency('billing', 'weekly')
    assert.lengthOf(calls, 2)
    calls[1].resolve(ok(digestResponse({ frequency: 'daily' })))
    await tick()
    assert.deepEqual(calls[2].req.data, {
      frequencies: { billing: 'weekly' },
      timezone: 'Europe/Lisbon',
    })
    calls[2].resolve(ok(digestResponse({ frequency: 'weekly' })))
    await Promise.all([first, second])
    assert.equal(data().categories[0].frequency, 'weekly')
  })
})

test.group('preferences store | notification hours', () => {
  // Fails if turning the hours on waits for the server, or the body carries
  // the days (another tab's days would be overwritten) or lacks the zone.
  test('turns the hours on at once, sending only `enabled` and the zone', async ({ assert }) => {
    const { store, calls, data } = await setup(digestResponse())
    const saving = store.setNotificationHours({ enabled: true })
    assert.isTrue(data().notificationHours!.enabled)
    assert.deepEqual(calls[1].req.data, {
      notificationHours: { enabled: true },
      timezone: 'Europe/Lisbon',
    })
    calls[1].resolve(ok(digestResponse({ enabled: true })))
    await saving
    assert.isTrue(data().notificationHours!.enabled)
  })

  // Fails if a day's change sends the whole week, or the ranges are not sorted.
  test("changes a day at once, sending only that day's ranges, sorted", async ({ assert }) => {
    const { store, calls, data } = await setup(digestResponse({ enabled: true }))
    const saving = store.setNotificationHours({
      days: { monday: ['13:00-17:00', '09:00-12:00'] },
    })
    assert.deepEqual(data().notificationHours!.days.monday, ['09:00-12:00', '13:00-17:00'])
    assert.deepEqual(calls[1].req.data, {
      notificationHours: { days: { monday: ['09:00-12:00', '13:00-17:00'] } },
      timezone: 'Europe/Lisbon',
    })
    calls[1].resolve(
      ok(digestResponse({ enabled: true, days: { monday: ['09:00-12:00', '13:00-17:00'] } }))
    )
    await saving
    assert.deepEqual(data().notificationHours!.days.monday, ['09:00-12:00', '13:00-17:00'])
  })

  // Fails if the store sends what the server refuses (its rules mirrored):
  // a malformed range, a fifth range, a week left without a range while on,
  // or an unknown day; or refuses an empty week while the hours are off.
  test('mirrors the server: malformed ranges, a fifth range, an empty week while on are not sent', async ({
    assert,
  }) => {
    const empty = {
      monday: [],
      tuesday: [],
      wednesday: [],
      thursday: [],
      friday: [],
      saturday: [],
      sunday: [],
    }
    const on = await setup(digestResponse({ enabled: true }))
    await on.store.setNotificationHours({ days: { monday: ['7-22'] } })
    await on.store.setNotificationHours({ days: { monday: ['24:00-01:00'] } })
    await on.store.setNotificationHours({
      days: { monday: ['01:00-02:00', '03:00-04:00', '05:00-06:00', '07:00-08:00', '09:00-10:00'] },
    })
    await on.store.setNotificationHours({ days: empty })
    await on.store.setNotificationHours({ days: { funday: ['09:00-10:00'] } as never })
    await on.store.setNotificationHours({ enabled: 'yes' as never })
    assert.lengthOf(on.calls, 1)
    assert.deepEqual(on.data().notificationHours, { enabled: true, days: WEEK })

    // While off, an empty week is the server's to keep.
    const off = await setup(digestResponse())
    void off.store.setNotificationHours({ days: empty })
    assert.deepEqual(off.calls[1].req.data, {
      notificationHours: { days: empty },
      timezone: 'Europe/Lisbon',
    })
    // And turning the hours on over it is refused.
    const emptyOff = await setup(digestResponse({ days: empty }))
    await emptyOff.store.setNotificationHours({ enabled: true })
    assert.lengthOf(emptyOff.calls, 1)
  })

  // Fails if a range that crosses midnight or the whole day is refused.
  test('a range past midnight and the whole day are ranges like any other', async ({ assert }) => {
    const { store, calls } = await setup(digestResponse({ enabled: true }))
    void store.setNotificationHours({ days: { friday: ['22:00-02:00'], sunday: ['00:00-00:00'] } })
    assert.deepEqual(calls[1].req.data, {
      notificationHours: { days: { friday: ['22:00-02:00'], sunday: ['00:00-00:00'] } },
      timezone: 'Europe/Lisbon',
    })
  })

  // Fails if a refused day stays on screen, or its error is not placed by
  // the day (or the week) the server names.
  test('a 422 puts the hours back and places each error by its day or the editor', async ({
    assert,
  }) => {
    const { store, calls, data, failures } = await setup(digestResponse({ enabled: true }))
    const saving = store.setNotificationHours({ days: { monday: ['09:00-10:00'] } })
    calls[1].resolve(
      refused(
        { field: 'notificationHours.days.monday.0', message: 'bad range' },
        { field: 'notificationHours.days.tuesday', message: 'too many' },
        { field: 'notificationHours.days', message: 'empty week' },
        { field: 'notificationHours.enabled', message: 'not a boolean' }
      )
    )
    await saving
    assert.deepEqual(data().notificationHours, { enabled: true, days: WEEK })
    assert.lengthOf(failures, 1)
    assert.deepEqual(store.getState().invalid, {
      'hours:monday': { problem: 'range', message: 'bad range' },
      'hours:tuesday': { problem: 'tooMany', message: 'too many' },
      'hours': { problem: 'invalid', message: 'not a boolean' },
    })
    // The table is read again.
    assert.deepInclude(calls[2].req, { method: 'get' })
    calls[2].resolve(ok(digestResponse({ enabled: true })))
    await tick()
    // The empty week was replaced by the later error of the editor; alone it is `emptyWeek`.
    const second = store.setNotificationHours({ days: { monday: ['09:00-11:00'] } })
    // A new change of the hours clears the editor's errors and the day's own.
    assert.deepEqual(store.getState().invalid, {
      'hours:tuesday': { problem: 'tooMany', message: 'too many' },
    })
    calls[3].resolve(refused({ field: 'notificationHours.days', message: 'empty week' }))
    await second
    assert.deepEqual(store.getState().invalid, {
      'hours:tuesday': { problem: 'tooMany', message: 'too many' },
      'hours': { problem: 'emptyWeek', message: 'empty week' },
    })
  })

  // Fails if a queued change of the hours sends again what the first one
  // saved (it would undo another tab's change of that day meanwhile).
  test('a change queued behind another sends only what is still not saved', async ({ assert }) => {
    const { store, calls, data } = await setup(digestResponse({ enabled: true }))
    const first = store.setNotificationHours({ days: { monday: ['09:00-17:00'] } })
    const second = store.setNotificationHours({ days: { tuesday: ['10:00-18:00'] } })
    assert.lengthOf(calls, 2)
    assert.deepEqual(data().notificationHours!.days.tuesday, ['10:00-18:00'])
    calls[1].resolve(ok(digestResponse({ enabled: true, days: { monday: ['09:00-17:00'] } })))
    await tick()
    assert.deepEqual(calls[2].req.data, {
      notificationHours: { days: { tuesday: ['10:00-18:00'] } },
      timezone: 'Europe/Lisbon',
    })
    calls[2].resolve(
      ok(
        digestResponse({
          enabled: true,
          days: { monday: ['09:00-17:00'], tuesday: ['10:00-18:00'] },
        })
      )
    )
    await Promise.all([first, second])
    assert.deepEqual(data().notificationHours!.days.monday, ['09:00-17:00'])
    assert.deepEqual(data().notificationHours!.days.tuesday, ['10:00-18:00'])
    assert.lengthOf(calls, 3)
  })

  // Fails if a day changed back to what the server had while its save was
  // on its way is not saved again (the server now has the other value).
  test('a day changed back during its save is saved again', async ({ assert }) => {
    const { store, calls, data } = await setup(digestResponse({ enabled: true }))
    const first = store.setNotificationHours({ days: { monday: ['09:00-17:00'] } })
    const second = store.setNotificationHours({ days: { monday: ['07:00-22:00'] } })
    calls[1].resolve(ok(digestResponse({ enabled: true, days: { monday: ['09:00-17:00'] } })))
    await tick()
    assert.deepEqual(calls[2].req.data, {
      notificationHours: { days: { monday: ['07:00-22:00'] } },
      timezone: 'Europe/Lisbon',
    })
    calls[2].resolve(ok(digestResponse({ enabled: true })))
    await Promise.all([first, second])
    assert.deepEqual(data().notificationHours!.days.monday, ['07:00-22:00'])
  })

  // Fails if a 503 on the hours goes back at once.
  test('a busy server (503) is tried again for the hours too', async ({ assert }) => {
    const { store, calls, clock, data, failures } = await setup(digestResponse())
    const saving = store.setNotificationHours({ enabled: true })
    calls[1].resolve(busy)
    await tick()
    clock.advance(BUSY_RETRY_MS)
    await tick()
    calls[2].resolve(ok(digestResponse({ enabled: true })))
    await saving
    assert.isTrue(data().notificationHours!.enabled)
    assert.lengthOf(failures, 0)
  })
})

test.group('preferences store | two tabs', () => {
  // Fails if a tab with a stale table overwrites what another tab saved:
  // each save carries only its own change, and the answer (the server's
  // truth) shows the other tab's change without calling it a failure.
  test("a stale tab's save carries only its change, and shows the other tab's on answer", async ({
    assert,
  }) => {
    const a = await setup(digestResponse())
    const b = await setup(digestResponse())

    // Tab A turns the hours on and changes Tuesday.
    const savingA = a.store.setNotificationHours({ enabled: true })
    a.calls[1].resolve(ok(digestResponse({ enabled: true })))
    await savingA
    const tuesdayA = a.store.setNotificationHours({ days: { tuesday: ['10:00-12:00'] } })
    a.calls[2].resolve(ok(digestResponse({ enabled: true, days: { tuesday: ['10:00-12:00'] } })))
    await tuesdayA

    // Tab B still shows the hours off with the old Tuesday, and changes Monday.
    const savingB = b.store.setNotificationHours({ days: { monday: ['08:00-09:00'] } })
    assert.deepEqual(b.calls[1].req.data, {
      notificationHours: { days: { monday: ['08:00-09:00'] } },
      timezone: 'Europe/Lisbon',
    })
    b.calls[1].resolve(
      ok(
        digestResponse({
          enabled: true,
          days: { monday: ['08:00-09:00'], tuesday: ['10:00-12:00'] },
        })
      )
    )
    await savingB
    assert.deepEqual(b.data().notificationHours, {
      enabled: true,
      days: { ...WEEK, monday: ['08:00-09:00'], tuesday: ['10:00-12:00'] },
    })
    assert.lengthOf(b.failures, 0)

    // A frequency from tab B carries no hours.
    void b.store.setFrequency('billing', 'daily')
    assert.deepEqual(b.calls[2].req.data, {
      frequencies: { billing: 'daily' },
      timezone: 'Europe/Lisbon',
    })
  })

  // Fails if the answer to a frequency save from a stale tab is called a
  // failure because another tab changed something else.
  test("another tab's frequency in the answer is shown, without a failure", async ({ assert }) => {
    const b = await setup(digestResponse({ frequency: 'weekly' }))
    const saving = b.store.setNotificationHours({ enabled: true })
    b.calls[1].resolve(ok(digestResponse({ enabled: true, frequency: 'daily' })))
    await saving
    // Only the hours are taken from the answer (as for switches): the
    // frequency is read on the next load.
    assert.equal(b.data().categories[0].frequency, 'weekly')
    assert.isTrue(b.data().notificationHours!.enabled)
    assert.lengthOf(b.failures, 0)
  })
})

test.group('preferences store | hours, refusals and stale tabs', () => {
  // Fails if a stale tab keeps its stale week after the server
  // refused a change made on it (the error would contradict the screen).
  test('a 422 on the hours reads the table again, so a stale week is replaced', async ({
    assert,
  }) => {
    const { store, calls, data } = await setup(
      digestResponse({
        enabled: true,
        days: { ...EMPTY_DAYS, monday: ['09:00-17:00'], tuesday: ['09:00-17:00'] },
      })
    )
    // Another tab turned Tuesday off; this one turns Monday off.
    const saving = store.setNotificationHours({ days: { monday: [] } })
    calls[1].resolve(refused({ field: 'notificationHours.days', message: 'empty week' }))
    await saving
    assert.deepInclude(calls[2].req, { method: 'get', url: `${BASE}/preferences` })
    calls[2].resolve(
      ok(digestResponse({ enabled: true, days: { ...EMPTY_DAYS, monday: ['09:00-17:00'] } }))
    )
    await tick()
    assert.deepEqual(data().notificationHours!.days, { ...EMPTY_DAYS, monday: ['09:00-17:00'] })
    // The error stays until the next change: it explains why Monday is back.
    assert.equal(store.getState().invalid?.hours?.problem, 'emptyWeek')
  })

  // Fails if any refused save makes a read (a switch's 422 does not).
  test('a refused frequency reads nothing again', async ({ assert }) => {
    const { store, calls } = await setup(digestResponse())
    const saving = store.setFrequency('billing', 'daily')
    calls[1].resolve(refused({ field: 'frequencies.billing' }))
    await saving
    await tick()
    assert.lengthOf(calls, 2)
  })

  // Fails if the part of the hours the server refused is merged into a
  // later valid change and sent again (both would go back).
  test('a refused part is not sent again with a later change; one changed since is', async ({
    assert,
  }) => {
    const { store, calls, data, failures } = await setup(digestResponse({ enabled: true }))
    const first = store.setNotificationHours({ days: { monday: ['09:00-10:00'] } })
    const second = store.setNotificationHours({ days: { tuesday: ['10:00-18:00'] } })
    calls[1].resolve(refused({ field: 'notificationHours.days.monday.0', message: 'bad' }))
    await tick()
    const posts = () => calls.filter(({ req }) => req.method === 'post')
    assert.deepEqual(posts()[1].req.data, {
      notificationHours: { days: { tuesday: ['10:00-18:00'] } },
      timezone: 'Europe/Lisbon',
    })
    posts()[1].resolve(ok(digestResponse({ enabled: true, days: { tuesday: ['10:00-18:00'] } })))
    await Promise.all([first, second])
    assert.deepEqual(data().notificationHours!.days.monday, WEEK.monday)
    assert.deepEqual(data().notificationHours!.days.tuesday, ['10:00-18:00'])
    // The refused Monday is told (nothing newer of it), with its place.
    assert.lengthOf(failures, 1)
    assert.equal(store.getState().invalid?.['hours:monday']?.problem, 'range')

    // A day changed again after the refused save is the user's new choice: sent.
    const third = store.setNotificationHours({ days: { monday: ['09:00-10:00'] } })
    const fourth = store.setNotificationHours({ days: { monday: ['11:00-12:00'] } })
    posts()[2].resolve(refused({ field: 'notificationHours.days.monday.0' }))
    await tick()
    assert.deepEqual(posts()[3].req.data, {
      notificationHours: { days: { monday: ['11:00-12:00'] } },
      timezone: 'Europe/Lisbon',
    })
    posts()[3].resolve(
      ok(
        digestResponse({
          enabled: true,
          days: { monday: ['11:00-12:00'], tuesday: ['10:00-18:00'] },
        })
      )
    )
    await Promise.all([third, fourth])
    assert.deepEqual(data().notificationHours!.days.monday, ['11:00-12:00'])
  })

  // Fails if an hours save that fails (not a 422) with a newer change
  // queued tells the failure, or drops the queued change.
  test('an hours save that fails with a newer change queued: the newer one is saved', async ({
    assert,
  }) => {
    const { store, calls, data, failures } = await setup(digestResponse({ enabled: true }))
    const first = store.setNotificationHours({ days: { monday: ['09:00-10:00'] } })
    const second = store.setNotificationHours({ days: { tuesday: ['10:00-18:00'] } })
    calls[1].resolve(failed)
    await tick()
    // The merged change (a 500 wrote nothing, and the user still wants Monday).
    assert.deepEqual(calls[2].req.data, {
      notificationHours: { days: { monday: ['09:00-10:00'], tuesday: ['10:00-18:00'] } },
      timezone: 'Europe/Lisbon',
    })
    calls[2].resolve(
      ok(
        digestResponse({
          enabled: true,
          days: { monday: ['09:00-10:00'], tuesday: ['10:00-18:00'] },
        })
      )
    )
    await Promise.all([first, second])
    assert.deepEqual(data().notificationHours!.days.monday, ['09:00-10:00'])
    assert.lengthOf(failures, 0)
  })

  // Fails if a 503 retry sends the newer edit early (two saves at once
  // for one cell) or drops it.
  test('a 503 retry with a newer edit queued: the retry, then the newer edit', async ({
    assert,
  }) => {
    const { store, calls, clock, data, failures } = await setup(digestResponse({ enabled: true }))
    const first = store.setNotificationHours({ days: { monday: ['09:00-10:00'] } })
    calls[1].resolve(busy)
    await tick()
    const second = store.setNotificationHours({ days: { tuesday: ['10:00-18:00'] } })
    assert.lengthOf(calls, 2)
    clock.advance(BUSY_RETRY_MS)
    await tick()
    assert.deepEqual(calls[2].req.data, calls[1].req.data)
    calls[2].resolve(ok(digestResponse({ enabled: true, days: { monday: ['09:00-10:00'] } })))
    await tick()
    assert.deepEqual(calls[3].req.data, {
      notificationHours: { days: { tuesday: ['10:00-18:00'] } },
      timezone: 'Europe/Lisbon',
    })
    calls[3].resolve(
      ok(
        digestResponse({
          enabled: true,
          days: { monday: ['09:00-10:00'], tuesday: ['10:00-18:00'] },
        })
      )
    )
    await Promise.all([first, second])
    assert.deepEqual(data().notificationHours!.days.tuesday, ['10:00-18:00'])
    assert.lengthOf(failures, 0)
  })

  // Fails if a previous user's hours answer, or a busy wait, outlives a reset.
  test('a reset during an hours save, and during a busy wait with a change queued', async ({
    assert,
  }) => {
    const one = await setup(digestResponse())
    const saving = one.store.setNotificationHours({ enabled: true })
    one.store.reset()
    one.store.hydrate(digestResponse())
    one.calls[1].resolve(refused({ field: 'notificationHours.days', message: 'empty week' }))
    await saving
    assert.isFalse(one.data().notificationHours!.enabled)
    assert.isUndefined(one.store.getState().invalid)
    assert.lengthOf(one.failures, 0)

    const two = await setup(digestResponse({ enabled: true }))
    const first = two.store.setNotificationHours({ days: { monday: ['09:00-10:00'] } })
    two.calls[1].resolve(busy)
    await tick()
    const second = two.store.setNotificationHours({ days: { tuesday: ['10:00-18:00'] } })
    two.store.reset()
    await Promise.all([first, second])
    two.clock.advance(BUSY_RETRY_MS * 4)
    await tick()
    assert.lengthOf(
      two.calls.filter(({ req }) => req.method === 'post'),
      1
    )
    assert.lengthOf(two.failures, 0)
  })

  // Fails if an hours save without an answer in time goes back without
  // reading the truth, or a read with every part of the change is not "applied".
  test('an hours save without an answer in time reads the preferences again', async ({
    assert,
  }) => {
    const { store, calls, clock, data, failures } = await setup(digestResponse())
    const saving = store.setNotificationHours({ enabled: true, days: { monday: ['09:00-10:00'] } })
    clock.advance(1000)
    await tick()
    assert.deepInclude(calls[2].req, { method: 'get' })
    assert.isTrue(data().notificationHours!.enabled)
    calls[2].resolve(ok(digestResponse({ enabled: true, days: { monday: ['09:00-10:00'] } })))
    await saving
    assert.deepEqual(data().notificationHours!.days.monday, ['09:00-10:00'])
    assert.lengthOf(failures, 0)
  })
})

const EMPTY_DAYS = {
  monday: [] as string[],
  tuesday: [] as string[],
  wednesday: [] as string[],
  thursday: [] as string[],
  friday: [] as string[],
  saturday: [] as string[],
  sunday: [] as string[],
}
