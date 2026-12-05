// Adapted from inertiaui/notifications (react/src/NotificationPreferences.tsx: the notification hours editor, behaviour), MIT, © Protone Media B.V.
import { test } from '@japa/runner'
import { fireEvent } from '@testing-library/dom'

import {
  getNotificationsClient,
  initNotifications as initCore,
} from '../../../src/client/core/init.ts'
import type { HttpResponseLike } from '../../../src/client/core/inertia.ts'
import { TYPED_SAVE_DELAY_MS } from '../../../src/client/ui/hours_editor.ts'
import type { InboxSharedProp, PreferencesResponse } from '../../../src/wire.ts'
import { fakeAdapter } from '../fake_adapter.ts'
import { fakeBindings, type RecordedRequest } from '../helpers.ts'
import { BASE, ok, prop, tick } from '../inbox_setup.ts'
import { EMPTY_WEEK, digestTable, hours } from '../react/digest_fixtures.ts'
import { cleanupFrameworks, frameworks, type Framework } from './driver.ts'
import { markupOf } from './dom.ts'

/**
 * `NotificationHoursEditor` (and the editor below `NotificationPreferences`),
 * run once per framework through the driver: every scenario of
 * `tests/client/react/notification_hours_editor.spec.tsx`. A time field
 * gets the `input` event a browser sends while the user types (React's
 * `onChange` is that event and `change`; Vue listens to both, `change` only
 * when it brings another value than the one shown).
 */

interface Call {
  req: RecordedRequest
  resolve(res: HttpResponseLike): void
}

/** A client whose preferences requests wait for the test; the inbox's answer at once. */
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
  const posts = () => calls.filter(({ req }) => req.method === 'post')
  return { client, calls, answer, posts }
}

/** What the user types into a time field: its value, then the `input` event. */
const type = (input: HTMLInputElement, value: string) =>
  fireEvent.input(input, { target: { value } })

/** Mounts a component (the editor alone by default) under a provider; the table answered. */
async function editor(
  fw: Framework,
  table: PreferencesResponse,
  {
    component = 'NotificationHoursEditor',
    locale,
    labels,
    props = {},
    dir,
    beforeRender,
  }: {
    component?: string
    locale?: string
    labels?: Record<string, string>
    props?: Record<string, unknown>
    /** The `dir` of the element around it. */
    dir?: string
    beforeRender?: (client: Awaited<ReturnType<typeof boot>>['client']) => void
  } = {}
) {
  const booted = await boot(fw)
  beforeRender?.(booted.client)
  const into = document.body.appendChild(document.createElement('div'))
  if (dir) into.setAttribute('dir', dir)
  const view = await fw.mount(
    component,
    props,
    {
      page: { url: '/settings', props: { inbox: prop({ preferences: true }) } },
      locale,
      labels,
    },
    { into }
  )
  await booted.answer(0, ok(table))
  const root = view.container
  const $ = <E extends Element = HTMLElement>(selector: string) => root.querySelector<E>(selector)
  const day = (name: string) => $(`[data-inbox-hours-day="${name}"]`)!
  const inDay = <E extends Element = HTMLElement>(name: string, selector: string) => [
    ...day(name).querySelectorAll<E>(selector),
  ]
  const daySwitch = (name: string) =>
    inDay<HTMLButtonElement>(name, '[data-inbox-hours-day-switch]')[0]
  const starts = (name: string) => inDay<HTMLInputElement>(name, '[data-inbox-hours-start]')
  const ends = (name: string) => inDay<HTMLInputElement>(name, '[data-inbox-hours-end]')
  const add = (name: string) => inDay<HTMLButtonElement>(name, '[data-inbox-hours-add]')[0]
  const removes = (name: string) => inDay<HTMLButtonElement>(name, '[data-inbox-hours-remove]')
  const main = () => $<HTMLButtonElement>('[data-inbox-hours-switch]')!
  return { ...booted, view, root, $, day, daySwitch, starts, ends, add, removes, main }
}

/** The texts of the elements an element's `aria-describedby` names. */
const describedBy = (element: Element) =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent)

const refused = (...fields: string[]): HttpResponseLike => ({
  status: 422,
  headers: {},
  data: { errors: fields.map((field) => ({ field, message: `${field} is invalid`, rule: 'x' })) },
})

const hoursBody = (data: unknown) => (data as { notificationHours: unknown }).notificationHours

/** The element's markup without a framework's comments. */
const html = (element: Element) => element.innerHTML.replace(/<!--[\s\S]*?-->/g, '')

function teardown() {
  cleanupFrameworks()
  getNotificationsClient()?.destroy()
  document.body.innerHTML = ''
}

function editorScenarios(fw: Framework) {
  // Task 6 review m2: fails if a field that sends only `change` (a picker
  // that commits that way) is not an edit, or if the `change` a browser
  // sends after the `input` of the same value saves (or waits) again.
  test(`${fw.name}: a time field that sends only change is saved; the change after an input adds nothing`, async ({
    assert,
  }) => {
    const { ends, posts, calls, answer } = await editor(fw, digestTable())
    await fw.act(() => {
      fireEvent.change(ends('monday')[0], { target: { value: '16:00' } })
    })
    assert.equal(ends('monday')[0].value, '16:00')
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    assert.lengthOf(posts(), 1)
    assert.deepEqual(hoursBody(posts()[0].req.data), { days: { monday: ['09:00-16:00'] } })
    await answer(
      calls.indexOf(posts()[0]),
      ok(digestTable({ notificationHours: hours({ monday: ['09:00-16:00'] }) }))
    )

    await fw.act(() => {
      type(ends('monday')[0], '15:00')
    })
    await fw.act(() => {
      fireEvent.change(ends('monday')[0])
    })
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    assert.lengthOf(posts(), 2)
    assert.deepEqual(hoursBody(posts()[1].req.data), { days: { monday: ['09:00-15:00'] } })
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    assert.lengthOf(posts(), 2)
  })

  // A feature that is off is an absent key: fails if the editor shows for
  // an older server or an app without notification hours.
  test(`${fw.name}: renders nothing without notificationHours in the table, or without preferences`, async ({
    assert,
  }) => {
    const { root } = await editor(fw, digestTable({ notificationHours: null }))
    assert.equal(html(root), '')

    teardown()
    const { calls } = await boot(fw, {})
    const off = await fw.mount('NotificationHoursEditor', {})
    await fw.act(async () => await tick())
    assert.equal(html(off.container), '')
    assert.lengthOf(calls, 0)
  })

  // Fails if the editor lacks its switch, its days in order with their
  // names, or its ranges as time fields named by day and range.
  test(`${fw.name}: the switch, Monday first, each day with its switch and its ranges`, async ({
    assert,
  }) => {
    const { $, root, main, daySwitch, starts, ends } = await editor(fw, digestTable())
    const section = $('[data-inbox-hours]')!
    assert.equal(section.getAttribute('role'), 'group')
    assert.equal(section.getAttribute('data-state'), 'off')
    assert.equal(
      document.getElementById(section.getAttribute('aria-labelledby')!)!.textContent,
      'Notification hours'
    )
    // The switch is named by the same title.
    assert.equal(main().getAttribute('aria-labelledby'), section.getAttribute('aria-labelledby'))
    assert.equal(main().getAttribute('role'), 'switch')
    assert.equal(main().getAttribute('aria-checked'), 'false')
    assert.isNull(main().getAttribute('aria-disabled'))
    // The digests text: this table offers digests.
    assert.equal(
      $('[data-inbox-hours-description]')!.textContent,
      'Outside these hours, emails wait and notifications arrive without a toast or a sound. Categories that are always on still send.'
    )
    assert.deepEqual(
      [...root.querySelectorAll('[data-inbox-hours-day]')].map((day) => [
        day.getAttribute('data-inbox-hours-day'),
        day.getAttribute('role'),
        day.getAttribute('data-state'),
      ]),
      [
        ['monday', 'group', 'on'],
        ['tuesday', 'group', 'on'],
        ['wednesday', 'group', 'on'],
        ['thursday', 'group', 'on'],
        ['friday', 'group', 'on'],
        ['saturday', 'group', 'off'],
        ['sunday', 'group', 'off'],
      ]
    )
    assert.equal(daySwitch('monday').getAttribute('aria-label'), 'Notification hours on Monday')
    assert.equal(daySwitch('monday').getAttribute('aria-checked'), 'true')
    assert.equal(daySwitch('saturday').getAttribute('aria-checked'), 'false')
    const [start] = starts('monday')
    const [end] = ends('monday')
    assert.equal(start.type, 'time')
    assert.equal(start.value, '09:00')
    assert.equal(end.value, '17:00')
    assert.equal(start.getAttribute('aria-label'), 'Monday, range 1: from')
    assert.equal(end.getAttribute('aria-label'), 'Monday, range 1: until')
    assert.include(
      root.querySelector('[data-inbox-hours-day="saturday"] [data-inbox-hours-off]')!.textContent,
      'Notifications wait all day'
    )
    // An app without digests: the description promises no waiting email.
    teardown()
    const plain = await editor(fw, digestTable({ frequencies: null }))
    assert.equal(
      plain.$('[data-inbox-hours-description]')!.textContent,
      'Outside these hours, notifications arrive without a toast or a sound. Categories that are always on still send.'
    )
  })

  // Fails if the switch waits for the server, or sends more than `enabled`.
  test(`${fw.name}: the switch turns the hours on and off, at once`, async ({ assert }) => {
    const { main, posts, $ } = await editor(fw, digestTable())
    await fw.act(async () => fireEvent.click(main()))
    assert.equal(main().getAttribute('aria-checked'), 'true')
    assert.equal($('[data-inbox-hours]')!.getAttribute('data-state'), 'on')
    assert.deepEqual(hoursBody(posts()[0].req.data), { enabled: true })
    await fw.act(async () => {
      posts()[0].resolve(ok(digestTable({ notificationHours: hours({}, true) })))
      await tick()
    })
    await fw.act(async () => fireEvent.click(main()))
    assert.equal(main().getAttribute('aria-checked'), 'false')
    assert.deepEqual(hoursBody(posts()[1].req.data), { enabled: false })
  })

  // Task 9 review I-1: fails if the switch over an empty week does nothing
  // without saying why (the server would refuse it).
  test(`${fw.name}: an empty week while off: the switch says why it cannot turn on`, async ({
    assert,
  }) => {
    // What the editor asks the store: the store refuses this change too, so
    // only a spy shows the editor itself does not ask (Task 11).
    const asked: unknown[] = []
    const { main, posts } = await editor(
      fw,
      digestTable({ notificationHours: { enabled: false, days: EMPTY_WEEK } }),
      {
        beforeRender: (client) => {
          const store = client.preferences
          const original = store.setNotificationHours
          store.setNotificationHours = (change) => {
            asked.push(change)
            return original(change)
          }
        },
      }
    )
    assert.equal(main().getAttribute('aria-disabled'), 'true')
    assert.isFalse(main().disabled)
    assert.deepEqual(describedBy(main()).slice(1), [
      'Keep hours on at least one day while notification hours are on.',
    ])
    await fw.act(async () => fireEvent.click(main()))
    assert.lengthOf(posts(), 0)
    assert.deepEqual(asked, [])
  })

  // Fails if a day turned on does not copy the nearest earlier day's
  // range, or a day's change sends the whole week.
  test(`${fw.name}: a day turns on with the nearest earlier day’s range, and off, saving that day only`, async ({
    assert,
  }) => {
    const { daySwitch, starts, posts } = await editor(fw, digestTable())
    await fw.act(async () => fireEvent.click(daySwitch('saturday')))
    assert.equal(daySwitch('saturday').getAttribute('aria-checked'), 'true')
    assert.equal(starts('saturday')[0].value, '09:00')
    assert.deepEqual(hoursBody(posts()[0].req.data), { days: { saturday: ['09:00-17:00'] } })
    await fw.act(async () => {
      posts()[0].resolve(
        ok(digestTable({ notificationHours: hours({ saturday: ['09:00-17:00'] }) }))
      )
      await tick()
    })
    await fw.act(async () => fireEvent.click(daySwitch('monday')))
    assert.equal(daySwitch('monday').getAttribute('aria-checked'), 'false')
    assert.deepEqual(hoursBody(posts()[1].req.data), { days: { monday: [] } })
  })

  // Fails if the last day with hours can be turned off, or its switch does
  // nothing without the reason.
  test(`${fw.name}: the last day with hours does not turn off, and says why`, async ({
    assert,
  }) => {
    const { daySwitch, posts, removes } = await editor(
      fw,
      digestTable({
        notificationHours: { enabled: true, days: { ...EMPTY_WEEK, monday: ['09:00-17:00'] } },
      })
    )
    const monday = daySwitch('monday')
    assert.equal(monday.getAttribute('aria-disabled'), 'true')
    assert.deepEqual(describedBy(monday), ['At least one day keeps its hours.'])
    await fw.act(async () => fireEvent.click(monday))
    assert.equal(monday.getAttribute('aria-checked'), 'true')
    assert.lengthOf(posts(), 0)
    // One range: no remove button (the switch turns a day off).
    assert.lengthOf(removes('monday'), 0)
  })

  // Fails if adding a range sends the wrong range, loses the focus, or a
  // day at 4 ranges offers a fifth without saying why.
  test(`${fw.name}: adds a range an hour after the latest, up to 4, the focus on the new one`, async ({
    assert,
  }) => {
    const { add, starts, posts } = await editor(fw, digestTable())
    assert.equal(add('monday').getAttribute('aria-label'), 'Add hours on Monday')
    assert.equal(add('monday').textContent, 'Add hours')
    await fw.act(async () => fireEvent.click(add('monday')))
    assert.deepEqual(hoursBody(posts()[0].req.data), {
      days: { monday: ['09:00-17:00', '18:00-19:00'] },
    })
    assert.lengthOf(starts('monday'), 2)
    assert.strictEqual(document.activeElement, starts('monday')[1])
    assert.equal(starts('monday')[1].getAttribute('aria-label'), 'Monday, range 2: from')

    teardown()
    const four = ['01:00-02:00', '03:00-04:00', '05:00-06:00', '07:00-08:00']
    const full = await editor(fw, digestTable({ notificationHours: hours({ monday: four }) }))
    const button = full.add('monday')
    assert.equal(button.getAttribute('aria-disabled'), 'true')
    assert.deepEqual(describedBy(button), ['A day can have at most 4 ranges.'])
    await fw.act(async () => fireEvent.click(button))
    assert.lengthOf(full.posts(), 0)
    assert.lengthOf(full.starts('monday'), 4)
  })

  // Fails if removing a range sends the wrong day, names the range
  // vaguely, or drops the focus on the page.
  test(`${fw.name}: removes a range, named by its times and day; the focus stays in the day`, async ({
    assert,
  }) => {
    const { removes, add, posts } = await editor(
      fw,
      digestTable({ notificationHours: hours({ monday: ['09:00-12:00', '13:00-17:00'] }) })
    )
    const [, second] = removes('monday')
    assert.equal(second.getAttribute('aria-label'), 'Remove 13:00 to 17:00 on Monday')
    assert.equal(second.textContent, 'Remove')
    second.focus()
    await fw.act(async () => fireEvent.click(second))
    assert.deepEqual(hoursBody(posts()[0].req.data), { days: { monday: ['09:00-12:00'] } })
    assert.lengthOf(removes('monday'), 0)
    assert.strictEqual(document.activeElement, add('monday'))
  })

  // Task 10 review m-9: fails if the focus after removing a middle range
  // does not go to the remove button now in its place.
  test(`${fw.name}: removing a middle range of three: the focus on the remove now in its place`, async ({
    assert,
  }) => {
    const { removes } = await editor(
      fw,
      digestTable({
        notificationHours: hours({ monday: ['08:00-09:00', '10:00-11:00', '12:00-13:00'] }),
      })
    )
    removes('monday')[1].focus()
    await fw.act(async () => fireEvent.click(removes('monday')[1]))
    assert.lengthOf(removes('monday'), 2)
    assert.strictEqual(document.activeElement, removes('monday')[1])
    assert.equal(removes('monday')[1].getAttribute('aria-label'), 'Remove 12:00 to 13:00 on Monday')
  })

  // Task 10 review m-9: fails if the typed order outlives the focus leaving
  // the day (the server's order never shows), is lost while the focus moves
  // within the day, or a range being typed is lost when the focus leaves.
  test(`${fw.name}: the typed order holds while the focus is in the day, the saved one once it leaves`, async ({
    assert,
  }) => {
    const { starts, ends, posts, daySwitch } = await editor(
      fw,
      digestTable({ notificationHours: hours({ monday: ['09:00-12:00', '13:00-17:00'] }) })
    )
    const shown = () => starts('monday').map((input) => input.value)
    await fw.act(async () => type(starts('monday')[1], '08:00'))
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    await fw.act(async () => {
      posts()[0].resolve(
        ok(digestTable({ notificationHours: hours({ monday: ['08:00-17:00', '09:00-12:00'] }) }))
      )
      await tick()
    })
    // Within the day: kept as typed.
    await fw.act(async () =>
      fireEvent.focusOut(starts('monday')[1], { relatedTarget: ends('monday')[1] })
    )
    assert.deepEqual(shown(), ['09:00', '08:00'])
    // Out of the day: the saved order.
    await fw.act(async () =>
      fireEvent.focusOut(ends('monday')[1], { relatedTarget: daySwitch('friday') })
    )
    assert.deepEqual(shown(), ['08:00', '09:00'])

    // A range being typed stays, with its error, when the focus leaves.
    await fw.act(async () => type(ends('monday')[0], ''))
    await fw.act(async () => fireEvent.focusOut(ends('monday')[0], { relatedTarget: null }))
    assert.equal(ends('monday')[0].value, '')
    assert.equal(ends('monday')[0].getAttribute('aria-invalid'), 'true')
  })

  // Fails if a typed time is not saved, or the range moves while typed.
  test(`${fw.name}: a typed time saves the day, the ranges kept in the order shown`, async ({
    assert,
  }) => {
    const { starts, posts } = await editor(
      fw,
      digestTable({ notificationHours: hours({ monday: ['09:00-12:00', '13:00-17:00'] }) })
    )
    await fw.act(async () => type(starts('monday')[1], '08:00'))
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    // Sorted in the request, as the store sends it…
    assert.deepEqual(hoursBody(posts()[0].req.data), {
      days: { monday: ['08:00-17:00', '09:00-12:00'] },
    })
    await fw.act(async () => {
      posts()[0].resolve(
        ok(digestTable({ notificationHours: hours({ monday: ['08:00-17:00', '09:00-12:00'] }) }))
      )
      await tick()
    })
    // …but the field being typed in stays where it was.
    assert.deepEqual(
      starts('monday').map((input) => input.value),
      ['09:00', '08:00']
    )
  })

  // Fails if a range being typed (an emptied field) is sent, or its error
  // is not announced and tied to the fields.
  test(`${fw.name}: an invalid range is not sent; its error is announced by its day`, async ({
    assert,
  }) => {
    const { ends, starts, posts, day } = await editor(fw, digestTable())
    await fw.act(async () => type(ends('monday')[0], ''))
    assert.lengthOf(posts(), 0)
    const error = day('monday').querySelector('[data-inbox-hours-day-error]')!
    assert.equal(error.getAttribute('role'), 'alert')
    assert.equal(error.textContent, 'Enter a start and an end time for each range.')
    assert.equal(ends('monday')[0].getAttribute('aria-invalid'), 'true')
    assert.deepEqual(describedBy(starts('monday')[0]), [
      'Enter a start and an end time for each range.',
    ])
    // Fixed: saved, and the error gone.
    await fw.act(async () => type(ends('monday')[0], '18:00'))
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    assert.deepEqual(hoursBody(posts()[0].req.data), { days: { monday: ['09:00-18:00'] } })
    assert.isNull(day('monday').querySelector('[data-inbox-hours-day-error]'))
    assert.isNull(ends('monday')[0].getAttribute('aria-invalid'))
  })

  // Fails if a range past midnight or the whole day reads like any range.
  test(`${fw.name}: a range past midnight ends "the next day"; 00:00-00:00 is all day`, async ({
    assert,
  }) => {
    const { ends } = await editor(
      fw,
      digestTable({
        notificationHours: hours({ friday: ['22:00-02:00'], saturday: ['00:00-00:00'] }),
      })
    )
    assert.deepEqual(describedBy(ends('friday')[0]), ['02:00 the next day'])
    assert.deepEqual(describedBy(ends('saturday')[0]), ['All day'])
    assert.isNull(ends('monday')[0].getAttribute('aria-describedby'))
  })

  // Fails if a refused day stays, or the refusal is not told: the toast,
  // and the error by that day; then the table is read again.
  test(`${fw.name}: a 422 for a day: back, the toast, the error by the day, the table read again`, async ({
    assert,
  }) => {
    const { client, add, starts, posts, calls, day, answer } = await editor(fw, digestTable())
    await fw.act(async () => fireEvent.click(add('monday')))
    await fw.act(async () => {
      posts()[0].resolve(refused('notificationHours.days.monday.1'))
      await tick()
    })
    assert.lengthOf(starts('monday'), 1)
    assert.equal(
      day('monday').querySelector('[data-inbox-hours-day-error]')!.textContent,
      'Enter a start and an end time for each range.'
    )
    assert.equal(starts('monday')[0].getAttribute('aria-invalid'), 'true')
    assert.equal(client.toast.store.getSnapshot().toasts[0].type, 'error')
    const reads = calls.filter(({ req }) => req.method === 'get')
    assert.lengthOf(reads, 2)
    await answer(calls.indexOf(reads[1]), ok(digestTable()))
    assert.lengthOf(starts('monday'), 1)
  })

  // Task 10 review m-1, m-9: fails if the refusal of a day that is off is
  // shown but tied to no control (its switch is the only one there).
  test(`${fw.name}: a refused day left off: its error is its switch’s description`, async ({
    assert,
  }) => {
    const { daySwitch, posts, day } = await editor(fw, digestTable())
    await fw.act(async () => fireEvent.click(daySwitch('saturday')))
    await fw.act(async () => {
      posts()[0].resolve(refused('notificationHours.days.saturday'))
      await tick()
    })
    assert.equal(daySwitch('saturday').getAttribute('aria-checked'), 'false')
    const error = day('saturday').querySelector('[data-inbox-hours-day-error]')!
    assert.equal(error.getAttribute('role'), 'alert')
    assert.include(describedBy(daySwitch('saturday')), error.textContent)
  })

  // Task 10 review m-1, m-9: fails if the editor's own error (hours on over
  // an empty week) or a refused browser zone is not rendered, announced and
  // tied to the hours switch.
  test(`${fw.name}: the editor error and a refused zone: shown, announced, the switch’s description`, async ({
    assert,
  }) => {
    const empty = await editor(
      fw,
      digestTable({ notificationHours: { enabled: true, days: EMPTY_WEEK } })
    )
    const error = empty.$('[data-inbox-hours-error]')!
    assert.equal(error.getAttribute('role'), 'alert')
    assert.equal(
      error.textContent,
      'Keep hours on at least one day while notification hours are on.'
    )
    assert.include(describedBy(empty.main()), error.textContent)
    teardown()

    const { daySwitch, posts, $, main } = await editor(fw, { ...digestTable(), timezone: 'UTC' })
    await fw.act(async () => fireEvent.click(daySwitch('saturday')))
    assert.property(posts()[0].req.data as object, 'timezone')
    await fw.act(async () => {
      posts()[0].resolve(refused('timezone'))
      await tick()
    })
    // Sent again without the zone, and the editor says the zone was kept.
    assert.notProperty(posts()[1].req.data as object, 'timezone')
    await fw.act(async () => {
      posts()[1].resolve(
        ok({
          ...digestTable({ notificationHours: hours({ saturday: ['09:00-17:00'] }) }),
          timezone: 'UTC',
        })
      )
      await tick()
    })
    const zone = $('[data-inbox-hours-zone-error]')!
    assert.equal(zone.getAttribute('role'), 'alert')
    assert.include(describedBy(main()), zone.textContent)
  })

  // Task 10 review m-7: fails if, while the hours are off, nothing on the
  // editor says the days below apply only once they are on.
  test(`${fw.name}: while off, the editor says its days apply once the hours are on`, async ({
    assert,
  }) => {
    const { $, main, posts } = await editor(fw, digestTable())
    const note = $('[data-inbox-hours-off-note]')!
    assert.equal(note.textContent, 'These hours apply once notification hours are on.')
    assert.include(describedBy($('[data-inbox-hours]')!), note.textContent)
    await fw.act(async () => fireEvent.click(main()))
    await fw.act(async () => {
      posts()[0].resolve(ok(digestTable({ notificationHours: hours({}, true) })))
      await tick()
    })
    assert.isNull($('[data-inbox-hours-off-note]'))
  })

  // Task 10 review m-8: fails if the last saved day's switch looks live
  // because another day shows a range being typed that the store never
  // saved (a click would then do nothing).
  test(`${fw.name}: the last saved day with hours stays disabled while another day is a draft`, async ({
    assert,
  }) => {
    const { daySwitch, ends, posts } = await editor(
      fw,
      digestTable({
        notificationHours: { enabled: true, days: { ...EMPTY_WEEK, monday: ['09:00-17:00'] } },
      })
    )
    await fw.act(async () => fireEvent.click(daySwitch('tuesday')))
    await fw.act(async () => type(ends('tuesday')[0], ''))
    await fw.act(async () => {
      posts()[0].resolve({ status: 500, headers: {}, data: {} })
      await tick()
    })
    // Tuesday still shows its range being typed; Monday is the saved week's only day.
    assert.lengthOf(ends('tuesday'), 1)
    assert.equal(daySwitch('monday').getAttribute('aria-disabled'), 'true')
    assert.deepEqual(describedBy(daySwitch('monday')), ['At least one day keeps its hours.'])
  })

  // Task 10 review I-2: fails if a typed range the server refused (or a
  // save that failed) keeps showing while the focus stays in its day, is
  // sent again with the next edit, or goes back without a word.
  test(`${fw.name}: a typed range that is refused or fails goes back at once, said by its day`, async ({
    assert,
  }) => {
    const { starts, ends, posts, day } = await editor(fw, digestTable())
    const error = () => day('monday').querySelector('[data-inbox-hours-day-error]')
    ends('monday')[0].focus()
    await fw.act(async () => type(ends('monday')[0], '18:00'))
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    await fw.act(async () => {
      posts()[0].resolve(refused('notificationHours.days.monday.0'))
      await tick()
    })
    // Back, with the focus still in the day, and the server's reason by it.
    assert.isTrue(day('monday').contains(document.activeElement))
    assert.equal(ends('monday')[0].value, '17:00')
    assert.equal(error()!.textContent, 'Enter a start and an end time for each range.')

    // The next edit builds on what is saved, not on the refused time.
    await fw.act(async () => type(starts('monday')[0], '10:00'))
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    assert.deepEqual(hoursBody(posts()[1].req.data), { days: { monday: ['10:00-17:00'] } })
    await fw.act(async () => {
      posts()[1].resolve({ status: 500, headers: {}, data: {} })
      await tick()
    })
    assert.isTrue(day('monday').contains(document.activeElement))
    assert.deepEqual([starts('monday')[0].value, ends('monday')[0].value], ['09:00', '17:00'])
    assert.equal(error()!.getAttribute('role'), 'alert')
    assert.equal(error()!.textContent, 'Your notification hours could not be saved.')
    assert.deepEqual(describedBy(starts('monday')[0]), [
      'Your notification hours could not be saved.',
    ])

    // A new change of the day clears it.
    await fw.act(async () => type(starts('monday')[0], '08:00'))
    assert.isNull(error())
  })

  // Task 12 review M-8: fails if a day switch whose save fails is told
  // twice (the store's onFailure once, one error toast under its stable id).
  // GREEN from the start: the real kit page also shows one toast (Task 13,
  // X6a), and the story that showed two passes with exactly one.
  test(`${fw.name}: a day switch whose save fails: back, one error toast`, async ({ assert }) => {
    const { client, daySwitch, posts } = await editor(fw, digestTable())
    await fw.act(async () => fireEvent.click(daySwitch('saturday')))
    await fw.act(async () => {
      posts()[0].resolve({ status: 500, headers: {}, data: {} })
      await tick()
    })
    assert.equal(daySwitch('saturday').getAttribute('aria-checked'), 'false')
    assert.deepEqual(
      client.toast.store.getSnapshot().toasts.map((toast) => [toast.type, toast.title]),
      [['error', 'Your preferences could not be saved.']]
    )
  })

  // Task 9 review m-1: fails if the editor does not say the zone the hours
  // run in, or a browser zone the server refused.
  test(`${fw.name}: the zone the hours run in`, async ({ assert }) => {
    const { $ } = await editor(fw, { ...digestTable(), timezone: 'America/Sao_Paulo' })
    assert.equal($('[data-inbox-hours-zone]')!.textContent, 'Times in America/Sao_Paulo')
    teardown()
    const none = await editor(fw, { ...digestTable(), timezone: null })
    assert.isNull(none.$('[data-inbox-hours-zone]'))
  })

  // Fails if a control is out of the tab order, out of the order shown, or
  // a switch toggles on a key by itself (the browser's click does it).
  test(`${fw.name}: keyboard: every control a native one, in the order shown; Space reaches the switch`, async ({
    assert,
  }) => {
    const { $, main, posts } = await editor(
      fw,
      digestTable({ notificationHours: hours({ monday: ['09:00-12:00', '13:00-17:00'] }) })
    )
    const focusables = [
      ...$('[data-inbox-hours]')!.querySelectorAll<HTMLElement>('button, input, select'),
    ]
    assert.isTrue(focusables.every((element) => !element.hasAttribute('tabindex')))
    assert.isTrue(focusables.every((element) => !(element as HTMLButtonElement).disabled))
    const names = focusables
      .slice(0, 9)
      .map(
        (element) =>
          element.getAttribute('aria-label') ??
          element.getAttribute('data-inbox-hours-switch') ??
          element.tagName
      )
    assert.deepEqual(names, [
      '',
      'Notification hours on Monday',
      'Monday, range 1: from',
      'Monday, range 1: until',
      'Remove 09:00 to 12:00 on Monday',
      'Monday, range 2: from',
      'Monday, range 2: until',
      'Remove 13:00 to 17:00 on Monday',
      'Add hours on Monday',
    ])
    main().focus()
    assert.strictEqual(document.activeElement, main())
    await fw.act(async () => {
      fireEvent.keyDown(main(), { key: ' ' })
    })
    assert.lengthOf(posts(), 0)
    await fw.act(async () => fireEvent.click(main()))
    assert.lengthOf(posts(), 1)
  })

  // Fails if a class sets a side by left or right: in a right-to-left page
  // the editor must mirror (logical properties only, and the switch thumb's
  // rtl variant).
  test(`${fw.name}: right to left: only logical sides, the switch mirrors`, async ({ assert }) => {
    const { root, main } = await editor(fw, digestTable(), {
      dir: 'rtl',
    })
    const classes = [...root.querySelectorAll('[class]')].map((element) => element.className)
    for (const name of classes) {
      assert.notMatch(name, /(^|\s)(-?m[lr]|p[lr]|left|right|text-left|text-right)-/, name)
    }
    assert.include(main().querySelector('span')!.className, 'rtl:')
  })

  // Fails if the weekday names ignore the locale, or the labels do not
  // reach the editor (the prop, then the provider, then English).
  test(`${fw.name}: weekday names in the locale; labels from the prop, the provider, else English`, async ({
    assert,
  }) => {
    const { $, daySwitch, starts, add } = await editor(fw, digestTable(), {
      locale: 'pt-BR',
      labels: { inbox_preferences_hours_start_label: '{day}, faixa {number}: de' },
      props: { labels: { title: 'Horário de notificação' } },
    })
    assert.equal($('[data-inbox-hours-title]')!.textContent, 'Horário de notificação')
    assert.equal(starts('monday')[0].getAttribute('aria-label'), 'segunda-feira, faixa 1: de')
    // Not given anywhere: English, with the day in the locale.
    assert.equal(
      daySwitch('monday').getAttribute('aria-label'),
      'Notification hours on segunda-feira'
    )
    assert.equal(add('monday').textContent, 'Add hours')
  })

  // Final review B, m-1: fails if every value a typed field passes through
  // is saved (an end of "17" passing through 01:00, a range past midnight),
  // instead of the value the user stops on, or if leaving the day or the
  // page loses the last one.
  test(`${fw.name}: a typed time is saved after a short pause, at once when the focus leaves the day`, async ({
    assert,
  }) => {
    const { ends, posts, daySwitch } = await editor(fw, digestTable())
    ends('monday')[0].focus()
    await fw.act(async () => type(ends('monday')[0], '01:00'))
    await fw.act(async () => type(ends('monday')[0], '17:30'))
    // Shown at once, not sent yet, and not said to have failed.
    assert.equal(ends('monday')[0].value, '17:30')
    assert.lengthOf(posts(), 0)
    assert.isNull(ends('monday')[0].getAttribute('aria-invalid'))
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    assert.lengthOf(posts(), 1)
    assert.deepEqual(hoursBody(posts()[0].req.data), { days: { monday: ['09:00-17:30'] } })
    await fw.act(async () => {
      posts()[0].resolve(ok(digestTable({ notificationHours: hours({ monday: ['09:00-17:30'] }) })))
      await tick()
    })

    // Leaving the day sends what waits, at once, and only once.
    await fw.act(async () => type(ends('monday')[0], '18:00'))
    assert.lengthOf(posts(), 1)
    await fw.act(async () =>
      fireEvent.focusOut(ends('monday')[0], { relatedTarget: daySwitch('friday') })
    )
    assert.lengthOf(posts(), 2)
    assert.deepEqual(hoursBody(posts()[1].req.data), { days: { monday: ['09:00-18:00'] } })
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    assert.lengthOf(posts(), 2)
  })

  // Final review B, m-1: fails if a typed time waiting for its pause is
  // lost when the editor unmounts (the user navigates away).
  test(`${fw.name}: a typed time still waiting is saved when the editor unmounts`, async ({
    assert,
  }) => {
    const { ends, posts, view } = await editor(fw, digestTable())
    await fw.act(async () => type(ends('monday')[0], '16:00'))
    assert.lengthOf(posts(), 0)
    await view.unmount()
    assert.lengthOf(posts(), 1)
    assert.deepEqual(hoursBody(posts()[0].req.data), { days: { monday: ['09:00-16:00'] } })
  })

  // Re-review Minor 6: fails if a typed time waiting for its pause is lost
  // when the page goes away without a React unmount (a closed tab, a
  // reload, a plain link): sent on `pagehide`, and when the page is hidden.
  test(`${fw.name}: a typed time still waiting is saved when the page is hidden or left`, async ({
    assert,
  }) => {
    const { ends, posts } = await editor(fw, digestTable())
    await fw.act(async () => type(ends('monday')[0], '16:00'))
    assert.lengthOf(posts(), 0)
    await fw.act(async () => {
      window.dispatchEvent(new window.Event('pagehide'))
    })
    assert.lengthOf(posts(), 1)
    assert.deepEqual(hoursBody(posts()[0].req.data), { days: { monday: ['09:00-16:00'] } })
    await fw.act(async () => {
      posts()[0].resolve(ok(digestTable({ notificationHours: hours({ monday: ['09:00-16:00'] }) })))
      await tick()
    })

    await fw.act(async () => type(ends('monday')[0], '15:00'))
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    try {
      await fw.act(async () => {
        document.dispatchEvent(new window.Event('visibilitychange'))
      })
    } finally {
      delete (document as any).visibilityState
    }
    assert.lengthOf(posts(), 2)
    assert.deepEqual(hoursBody(posts()[1].req.data), { days: { monday: ['09:00-15:00'] } })
    // Nothing waits any more: the pause sends nothing.
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    assert.lengthOf(posts(), 2)
  })

  // Final review B, m-1: fails if a valid value typed on the way to an
  // invalid one is saved after the pause (only the last value counts).
  test(`${fw.name}: a typed time that ends invalid sends nothing`, async ({ assert }) => {
    const { ends, posts } = await editor(fw, digestTable())
    await fw.act(async () => type(ends('monday')[0], '16:00'))
    await fw.act(async () => type(ends('monday')[0], ''))
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    assert.lengthOf(posts(), 0)
  })

  // Final review B, m-2: fails if the switch's description (what the hours
  // do) is tied to nothing, so a screen reader hears only its name.
  test(`${fw.name}: the switch is described by what the hours do`, async ({ assert }) => {
    const { main } = await editor(fw, digestTable())
    assert.include(
      describedBy(main()),
      'Outside these hours, emails wait and notifications arrive without a toast or a sound. Categories that are always on still send.'
    )
  })

  // Final review B, m-3: fails if a day says "could not be saved" because
  // the table was read again with another device's change of that day,
  // while nothing of this editor failed.
  test(`${fw.name}: a day changed elsewhere and read again is shown without an error`, async ({
    assert,
  }) => {
    const { client, starts, ends, posts, calls, day } = await editor(fw, digestTable())
    ends('monday')[0].focus()
    await fw.act(async () => type(ends('monday')[0], '18:00'))
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    await fw.act(async () => {
      posts()[0].resolve(ok(digestTable({ notificationHours: hours({ monday: ['09:00-18:00'] }) })))
      await tick()
    })
    // Another device saves Monday as 10:00-12:00; this table reads it.
    await fw.act(async () => {
      void client.preferences.load()
      await tick()
    })
    const read = calls.filter(({ req }) => req.method === 'get').at(-1)!
    await fw.act(async () => {
      read.resolve(ok(digestTable({ notificationHours: hours({ monday: ['10:00-12:00'] }) })))
      await tick()
    })
    assert.deepEqual([starts('monday')[0].value, ends('monday')[0].value], ['10:00', '12:00'])
    assert.isNull(day('monday').querySelector('[data-inbox-hours-day-error]'))
  })

  // Final review B, m-12: fails if the window losing the focus (alt-tab)
  // counts as leaving the day, re-sorting the ranges under the field the
  // focus comes back to.
  test(`${fw.name}: the window losing the focus keeps the typed order`, async ({
    assert,
    cleanup: after,
  }) => {
    const { starts, posts } = await editor(
      fw,
      digestTable({ notificationHours: hours({ monday: ['09:00-12:00', '13:00-17:00'] }) })
    )
    await fw.act(async () => type(starts('monday')[1], '08:00'))
    await fw.act(async () => await tick(TYPED_SAVE_DELAY_MS + 50))
    await fw.act(async () => {
      posts()[0].resolve(
        ok(digestTable({ notificationHours: hours({ monday: ['08:00-17:00', '09:00-12:00'] }) }))
      )
      await tick()
    })
    const hasFocus = document.hasFocus
    document.hasFocus = () => false
    after(() => {
      document.hasFocus = hasFocus
    })
    await fw.act(async () => fireEvent.focusOut(starts('monday')[1], { relatedTarget: null }))
    assert.deepEqual(
      starts('monday').map((input) => input.value),
      ['09:00', '08:00']
    )
  })

  // Final review B, m-9: fails if a standalone editor whose first load
  // failed leaves the page blank, with no word and no way to try again.
  test(`${fw.name}: standalone, a failed first load says so, with a retry`, async ({ assert }) => {
    const booted = await boot(fw)
    const view = await fw.mount(
      'NotificationHoursEditor',
      {},
      { page: { url: '/settings', props: { inbox: prop({ preferences: true }) } } }
    )
    await booted.answer(0, { status: 500, headers: {}, data: {} })
    const error = view.container.querySelector('[data-inbox-hours-load-error]')!
    assert.equal(
      error.querySelector('[role="alert"]')!.textContent,
      'Your notification hours could not be loaded.'
    )
    const retry = error.querySelector<HTMLButtonElement>('[data-inbox-hours-retry]')!
    assert.equal(retry.textContent, 'Try again')
    await fw.act(async () => fireEvent.click(retry))
    assert.lengthOf(booted.calls, 2)
    await booted.answer(1, ok(digestTable()))
    assert.isNull(view.container.querySelector('[data-inbox-hours-load-error]'))
    assert.isNotNull(view.container.querySelector('[data-inbox-hours]'))
  })

  // Fails if the editor needs a load to render on the server.
  test(`${fw.name}: renders on the server from initial, without a load`, async ({ assert }) => {
    const page = { url: '/', props: { inbox: prop({ preferences: true }) } }
    const server = await fw.renderToString(
      'NotificationHoursEditor',
      { initial: digestTable() },
      { page, locale: 'en' }
    )
    assert.include(server, 'data-inbox-hours')
    assert.include(server, 'Monday')
  })

  test(`${fw.name}: the server's editor hydrates without a warning, weekday names in the locale`, async ({
    assert,
  }) => {
    const page = { url: '/', props: { inbox: prop({ preferences: true }) } }
    const initial = digestTable()
    const server = await fw.renderToString(
      'NotificationHoursEditor',
      { initial },
      { page, locale: 'pt-BR' }
    )
    assert.include(server, 'segunda-feira')
    const { calls, answer, posts } = await boot(fw)
    const hydrated = await fw.hydrate(
      server,
      'NotificationHoursEditor',
      { initial },
      { page, locale: 'pt-BR' }
    )
    assert.deepEqual(hydrated.warnings, [])
    assert.lengthOf(calls, 1)
    await answer(0, ok(initial))
    // Live after hydration: a typed time waits for its pause.
    const end = document.querySelector<HTMLInputElement>(
      '[data-inbox-hours-day="monday"] [data-inbox-hours-end]'
    )!
    await fw.act(() => type(end, '16:00'))
    assert.equal(end.value, '16:00')
    await fw.act(() => tick(TYPED_SAVE_DELAY_MS + 50))
    assert.deepEqual(hoursBody(posts()[0].req.data), { days: { monday: ['09:00-16:00'] } })
    hydrated.unmount()
  })
}

function tableScenarios(fw: Framework) {
  // Fails if the table does not bring the editor below it, or an older
  // server's table does.
  test(`${fw.name}: below the table, only with notificationHours`, async ({ assert }) => {
    const { root } = await editor(fw, digestTable(), { component: 'NotificationPreferences' })
    const table = root.querySelector('table')!
    const hoursEditor = root.querySelector('[data-inbox-hours]')!
    assert.equal(
      table.compareDocumentPosition(hoursEditor) & Node.DOCUMENT_POSITION_FOLLOWING,
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    teardown()
    const without = await editor(fw, digestTable({ notificationHours: null }), {
      component: 'NotificationPreferences',
    })
    assert.isNull(without.root.querySelector('[data-inbox-hours]'))
  })

  // Fails if a table with every category locked (the "empty" text) hides
  // the hours, which still apply to the user.
  test(`${fw.name}: every category locked: the empty text, and the editor all the same`, async ({
    assert,
  }) => {
    const { root } = await editor(fw, digestTable({ allLocked: true }), {
      component: 'NotificationPreferences',
    })
    assert.isNotNull(root.querySelector('[data-inbox-preferences-empty]'))
    assert.isNotNull(root.querySelector('[data-inbox-hours]'))
  })

  // Fails if the component's `hoursLabels` do not reach the editor.
  test(`${fw.name}: hoursLabels reach the editor`, async ({ assert }) => {
    const { $ } = await editor(fw, digestTable(), {
      component: 'NotificationPreferences',
      props: { hoursLabels: { title: 'Quiet hours' } },
    })
    assert.equal($('[data-inbox-hours-title]')!.textContent, 'Quiet hours')
  })
}

test.group('NotificationHoursEditor | parity', (group) => {
  group.each.teardown(teardown)
  for (const fw of frameworks) editorScenarios(fw)
})

test.group('NotificationPreferences | parity | notification hours', (group) => {
  group.each.teardown(teardown)
  for (const fw of frameworks) tableScenarios(fw)
})

test.group('NotificationHoursEditor | parity | markup', (group) => {
  group.each.teardown(teardown)

  async function markupIn(steps: (fw: Framework) => Promise<Element>): Promise<string[]> {
    const markup: string[] = []
    for (const fw of frameworks) {
      // The component's root: the driver's container differs (Vue marks its app's).
      const element = await steps(fw)
      markup.push(markupOf(element.firstElementChild!))
      teardown()
    }
    return markup
  }

  test('the same markup: off over the week, with the zone and classes', async ({ assert }) => {
    const [react, vue] = await markupIn(async (fw) => {
      const { root } = await editor(
        fw,
        { ...digestTable(), timezone: 'America/Sao_Paulo' },
        {
          props: {
            classes: {
              hours: 'my-hours',
              label: 'my-label',
              description: 'my-description',
              switch: 'my-switch',
              time: 'my-time',
              error: 'my-error',
            },
          },
        }
      )
      return root
    })
    assert.include(react, 'my-time')
    assert.equal(vue, react)
  })

  test('the same markup: ranges past midnight, a draft with its error, a refused day', async ({
    assert,
  }) => {
    const [react, vue] = await markupIn(async (fw) => {
      const { root, ends, daySwitch, add, posts } = await editor(
        fw,
        digestTable({
          notificationHours: hours(
            {
              friday: ['22:00-02:00'],
              saturday: ['00:00-00:00'],
              monday: ['09:00-12:00', '13:00-17:00'],
            },
            true
          ),
        })
      )
      await fw.act(() => type(ends('tuesday')[0], ''))
      await fw.act(() => fireEvent.click(daySwitch('sunday')))
      await fw.act(async () => {
        posts()[0].resolve(refused('notificationHours.days.sunday'))
        await tick()
      })
      void add
      return root
    })
    assert.include(react, 'data-inbox-hours-day-error')
    assert.include(react, 'data-inbox-hours-end-text')
    assert.equal(vue, react)
  })

  test('the same markup: an empty week while on (the editor error), a standalone load error', async ({
    assert,
  }) => {
    const [react, vue] = await markupIn(async (fw) => {
      const { root } = await editor(
        fw,
        digestTable({ notificationHours: { enabled: true, days: EMPTY_WEEK } })
      )
      return root
    })
    assert.include(react, 'data-inbox-hours-error')
    assert.equal(vue, react)
    const [reactError, vueError] = await markupIn(async (fw) => {
      const booted = await boot(fw)
      const view = await fw.mount(
        'NotificationHoursEditor',
        { classes: { error: 'my-error' } },
        { page: { url: '/settings', props: { inbox: prop({ preferences: true }) } } }
      )
      await booted.answer(0, { status: 500, headers: {}, data: {} })
      return view.container
    })
    assert.include(reactError, 'data-inbox-hours-load-error')
    assert.equal(vueError, reactError)
  })

  test('the same server markup, in pt-BR', async ({ assert }) => {
    const page = { url: '/', props: { inbox: prop({ preferences: true }) } }
    const markup: string[] = []
    for (const fw of frameworks) {
      const server = await fw.renderToString(
        'NotificationHoursEditor',
        { initial: digestTable({ notificationHours: hours({ friday: ['22:00-02:00'] }) }) },
        { page, locale: 'pt-BR' }
      )
      const element = document.createElement('div')
      element.innerHTML = server
      markup.push(markupOf(element))
    }
    assert.equal(markup[1], markup[0])
  })
})
