import { test } from '@japa/runner'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import type { HttpResponseLike } from '../../../src/client/core/inertia.ts'
import { NotificationHoursEditor, NotificationsProvider } from '../../../src/client/react/index.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, type RecordedRequest } from '../helpers.ts'
import { BASE, ok, prop, tick } from '../inbox_setup.ts'
import { digestTable, hours } from './digest_fixtures.ts'

interface Call {
  req: RecordedRequest
  resolve(res: HttpResponseLike): void
}

/** A client whose preferences requests wait for the test (its page not given yet). */
function create() {
  const bindings = fakeBindings()
  const calls: Call[] = []
  bindings.respond((req) => {
    if (req.url.startsWith(`${BASE}/preferences`)) {
      return new Promise((resolve) => calls.push({ req, resolve }))
    }
    return ok({ items: [], nextCursor: null, counts: { unread: 0, unseen: 0, at: 1 } })
  })
  const client = initCore(bindings, { realtime: fakeAdapter(), crossTab: false })
  const answer = async (call: Call, res: HttpResponseLike) => {
    await act(async () => {
      call.resolve(res)
      await tick()
    })
  }
  return { client, bindings, calls, answer }
}

async function boot() {
  const booted = create()
  await act(async () => {
    booted.bindings.emitPage({ inbox: prop({ preferences: true }) })
  })
  return booted
}

/**
 * What a hot reload of the app entry does: the old client destroyed and a
 * new one started in the same task, before anything renders again.
 */
async function hotReload(first: ReturnType<typeof create>, rerender: () => void) {
  let second!: ReturnType<typeof create>
  await act(async () => {
    first.client.destroy()
    second = create()
    second.bindings.emitPage({ inbox: prop({ preferences: true }) })
    // The app renders again with its page props (a new object each render).
    rerender()
    await tick()
  })
  return second
}

const page = { url: '/settings', props: { inbox: prop({ preferences: true }) } }
// The table as a page prop, a new object at each render: the new client's
// store starts from it at once, so the editor stays mounted across the reload.
const tree = () => (
  <NotificationsProvider page={page}>
    <NotificationHoursEditor initial={digestTable()} />
  </NotificationsProvider>
)

test.group('NotificationHoursEditor after a hot reload (React)', (group) => {
  group.each.teardown(() => {
    cleanup()
    getNotificationsClient()?.destroy()
  })

  // Task 6 review m1, the other side: a save the new client's store took
  // says nothing.
  test('a save after initNotifications() again is judged by the new store', async ({ assert }) => {
    const first = await boot()
    const view = render(tree())
    await act(async () => await tick())

    // HMR: the app entry runs again with a new client.
    const second = await hotReload(first, () => view.rerender(tree()))

    const day = () => view.container.querySelector('[data-inbox-hours-day="saturday"]')!
    const daySwitch = day().querySelector<HTMLButtonElement>('[data-inbox-hours-day-switch]')!
    await act(async () => fireEvent.click(daySwitch))
    const post = second.calls.find(({ req }) => req.method === 'post')!
    const saturday = (post.req.data as { notificationHours: { days: { saturday: string[] } } })
      .notificationHours.days.saturday
    await second.answer(post, ok(digestTable({ notificationHours: hours({ saturday }) })))

    assert.isNull(day().querySelector('[data-inbox-hours-day-error]'))
  })

  // Task 6 review m1: fails if a settled save is judged against the store of
  // the client that was there at the editor's first render. That client's
  // store was reset by its destroy(), so a save the server answered with the
  // day put back was never said to be unsaved.
  test('a save put back after initNotifications() again says it was not saved', async ({
    assert,
  }) => {
    const first = await boot()
    const view = render(tree())
    await act(async () => await tick())

    const editorBefore = view.container.querySelector('[data-inbox-hours]')
    const second = await hotReload(first, () => view.rerender(tree()))
    // The same editor, not a new one mounted under the new client.
    assert.strictEqual(view.container.querySelector('[data-inbox-hours]'), editorBefore)

    const day = () => view.container.querySelector('[data-inbox-hours-day="saturday"]')!
    const daySwitch = day().querySelector<HTMLButtonElement>('[data-inbox-hours-day-switch]')!
    await act(async () => fireEvent.click(daySwitch))
    const post = second.calls.find(({ req }) => req.method === 'post')!
    // Answered, but the server kept Saturday as it was.
    await second.answer(post, ok(digestTable()))

    assert.equal(
      day().querySelector('[data-inbox-hours-day-error]')?.textContent,
      'Your notification hours could not be saved.'
    )
  })
})
