// Adapted from inertiaui/notifications (js/preferences.test.ts: notification hours; react/src/NotificationPreferences.test.tsx), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import {
  HOURS_RANGE_PATTERN,
  MAX_HOURS_RANGES,
  INBOX_WEEKDAYS,
} from '../../../src/client/core/preferences_store.ts'
import {
  addRange,
  dayProblem,
  hoursView,
  removeRange,
  setRange,
  toggleDay,
  weekdayName,
} from '../../../src/client/ui/notification_hours.ts'
import { DEFAULT_TRANSLATIONS, setTranslations } from '../../../src/client/ui/translations.ts'
import {
  HOURS_RANGE,
  MAX_HOURS_RANGES as SERVER_MAX,
  WEEKDAYS,
} from '../../../src/define_config.ts'
import type { InboxNotificationHours, InboxWeekday } from '../../../src/wire.ts'

type Days = Record<InboxWeekday, string[]>

const EMPTY: Days = {
  monday: [],
  tuesday: [],
  wednesday: [],
  thursday: [],
  friday: [],
  saturday: [],
  sunday: [],
}

const week = (over: Partial<Days> = {}): Days => ({ ...EMPTY, ...over })
const hours = (over: Partial<Days> = {}, enabled = true): InboxNotificationHours => ({
  enabled,
  days: week(over),
})

test.group('notification hours | rules', () => {
  // Fails if the browser's copy of the server's rules drifts from the server's.
  test("the range pattern, the 4 ranges a day and the week's days are the server's", ({
    assert,
  }) => {
    assert.equal(HOURS_RANGE_PATTERN.source, HOURS_RANGE.source)
    assert.equal(MAX_HOURS_RANGES, SERVER_MAX)
    assert.deepEqual([...INBOX_WEEKDAYS], [...WEEKDAYS])
  })

  // Fails if a day the server would refuse passes here, or one it takes is refused.
  test('a day: malformed ranges and a fifth range are problems; midnight and the whole day are not', ({
    assert,
  }) => {
    assert.isNull(dayProblem([]))
    assert.isNull(dayProblem(['09:00-17:00', '22:00-02:00']))
    assert.isNull(dayProblem(['00:00-00:00']))
    assert.equal(dayProblem(['9:00-17:00']), 'range')
    assert.equal(dayProblem(['09:00-']), 'range')
    assert.equal(dayProblem(['24:00-01:00']), 'range')
    assert.equal(
      dayProblem(['01:00-02:00', '03:00-04:00', '05:00-06:00', '07:00-08:00', '09:00-10:00']),
      'tooMany'
    )
  })
})

test.group('notification hours | editing', () => {
  // Fails if a day turned on gets a fixed range instead of the nearest
  // earlier day's first range (wrapping from Sunday to Monday), or no range.
  test("a day turned on copies the nearest earlier day's first range, else 09:00-17:00", ({
    assert,
  }) => {
    const days = week({ monday: ['08:00-12:00', '13:00-18:00'] })
    assert.deepEqual(toggleDay(days, 'wednesday').wednesday, ['08:00-12:00'])
    // From Sunday back to Monday... and Monday back to Sunday.
    assert.deepEqual(toggleDay(week({ sunday: ['22:00-02:00'] }), 'monday').monday, ['22:00-02:00'])
    assert.deepEqual(toggleDay(week({ tuesday: ['10:00-11:00'] }), 'sunday').sunday, [
      '10:00-11:00',
    ])
    assert.deepEqual(toggleDay(EMPTY, 'friday').friday, ['09:00-17:00'])
  })

  // Fails if the last day with hours can be turned off (the server refuses
  // a week without a range while on), or another day cannot.
  test('a day turned off loses its ranges, except the last day with hours', ({ assert }) => {
    const days = week({ monday: ['09:00-17:00'], tuesday: ['09:00-17:00'] })
    assert.deepEqual(toggleDay(days, 'monday').monday, [])
    const only = week({ monday: ['09:00-17:00'] })
    assert.strictEqual(toggleDay(only, 'monday'), only)
  })

  // Fails if a fifth range is added, or a range is added over a range that
  // runs past midnight (no room before the day ends).
  test('adds a range an hour after the latest, up to 4; a fifth is refused', ({ assert }) => {
    let days = week({ monday: ['09:00-10:00'] })
    days = addRange(days, 'monday')
    assert.deepEqual(days.monday, ['09:00-10:00', '11:00-12:00'])
    days = addRange(addRange(days, 'monday'), 'monday')
    assert.lengthOf(days.monday, 4)
    assert.strictEqual(addRange(days, 'monday'), days)
    const late = week({ monday: ['22:00-02:00'] })
    assert.strictEqual(addRange(late, 'monday'), late)
    assert.deepEqual(addRange(EMPTY, 'monday').monday, ['09:00-17:00'])
  })

  // Fails if removing the week's last range is allowed, or another range is not removed.
  test('removes a range, except the last one of the week', ({ assert }) => {
    const days = week({ monday: ['09:00-10:00', '11:00-12:00'] })
    assert.deepEqual(removeRange(days, 'monday', 0).monday, ['11:00-12:00'])
    const only = week({ monday: ['09:00-10:00'] })
    assert.strictEqual(removeRange(only, 'monday', 0), only)
  })

  // Fails if a time change touches another range or day, or reorders the day while typing.
  test('sets the start or the end of a range, keeping the order shown', ({ assert }) => {
    const days = week({ monday: ['09:00-10:00', '11:00-12:00'] })
    assert.deepEqual(setRange(days, 'monday', 1, { start: '08:00' }).monday, [
      '09:00-10:00',
      '08:00-12:00',
    ])
    assert.deepEqual(setRange(days, 'monday', 0, { end: '' }).monday, ['09:00-', '11:00-12:00'])
    assert.deepEqual(setRange(days, 'monday', 0, { end: '' }).tuesday, [])
  })
})

test.group('notification hours | view', (group) => {
  group.each.teardown(() => setTranslations(DEFAULT_TRANSLATIONS))

  // Fails if the days are not Monday first, not named in the locale, or a
  // day's state, its names or its ranges are wrong.
  test('Monday first, named in the locale, each day with its ranges and controls', ({ assert }) => {
    const view = hoursView(
      hours({ monday: ['09:00-17:00'], friday: ['22:00-02:00'], sunday: ['00:00-00:00'] }),
      undefined,
      'en-US'
    )
    assert.isTrue(view.enabled)
    assert.equal(view.title, 'Notification hours')
    assert.deepEqual(
      view.days.map(({ day, name }) => [day, name]),
      [
        ['monday', 'Monday'],
        ['tuesday', 'Tuesday'],
        ['wednesday', 'Wednesday'],
        ['thursday', 'Thursday'],
        ['friday', 'Friday'],
        ['saturday', 'Saturday'],
        ['sunday', 'Sunday'],
      ]
    )
    const [monday, tuesday] = view.days
    assert.deepInclude(monday, {
      on: true,
      label: 'Notification hours on Monday',
      canTurnOff: true,
      canAdd: true,
      addLabel: 'Add hours on Monday',
      off: null,
      error: null,
    })
    assert.deepEqual(monday.ranges, [
      {
        start: '09:00',
        end: '17:00',
        overnight: false,
        wholeDay: false,
        endText: '17:00',
        canRemove: true,
        removeReason: null,
        removeLabel: 'Remove 09:00 to 17:00 on Monday',
        id: 'monday-0',
        startLabel: 'Monday, range 1: from',
        endLabel: 'Monday, range 1: until',
      },
    ])
    assert.deepInclude(tuesday, { on: false, off: 'Notifications wait all day', ranges: [] })
    // Past midnight, and the whole day.
    assert.deepInclude(view.days[4].ranges[0], {
      overnight: true,
      wholeDay: false,
      endText: '02:00 the next day',
    })
    assert.deepInclude(view.days[6].ranges[0], {
      overnight: false,
      wholeDay: true,
      endText: 'All day',
    })
  })

  // Fails if the weekday names do not follow the locale.
  test('weekday names in Portuguese', ({ assert }) => {
    assert.equal(weekdayName('monday', 'pt-BR'), 'segunda-feira')
    assert.equal(weekdayName('sunday', 'pt-BR'), 'domingo')
    assert.equal(
      hoursView(hours({ monday: ['09:00-17:00'] }), undefined, 'pt-BR').days[0].name,
      'segunda-feira'
    )
  })

  // Fails if the last day with hours shows a switch that turns it off, or
  // the week's last range a remove button.
  test('the last day with hours cannot be turned off, nor its last range removed', ({ assert }) => {
    const view = hoursView(hours({ monday: ['09:00-17:00'] }), undefined, 'en')
    assert.isFalse(view.days[0].canTurnOff)
    assert.isFalse(view.days[0].ranges[0].canRemove)
    assert.isTrue(view.days[1].canTurnOff)
    // Its switch says why it does nothing; the others have no reason.
    assert.equal(view.days[0].turnOffReason, 'At least one day keeps its hours.')
    // Task 9 review I-1: the week's last range says why it has no remove.
    assert.equal(view.days[0].ranges[0].removeReason, 'At least one day keeps its hours.')
    assert.isNull(view.days[1].turnOffReason)
    assert.isNull(
      hoursView(hours({ monday: ['09:00-17:00'], friday: ['09:00-17:00'] }), undefined, 'en')
        .days[0].turnOffReason
    )
  })

  // Task 10 review m-7: fails if, while the hours are off, nothing says
  // the days below apply only once they are on.
  test('while the hours are off, a note says the days apply once they are on', ({ assert }) => {
    const monday = { monday: ['09:00-17:00'] }
    assert.equal(
      hoursView(hours(monday, false), undefined, 'en').offNote,
      'These hours apply once notification hours are on.'
    )
    assert.isNull(hoursView(hours(monday, true), undefined, 'en').offNote)
    assert.equal(
      hoursView(hours(monday, false), { offNote: 'Off for now' }, 'en').offNote,
      'Off for now'
    )
  })

  // Task 10 review m-8: fails if the last day with hours is judged on the
  // days shown (a range being typed elsewhere) rather than the saved week
  // the store judges: its switch would look live and do nothing.
  test('the last day with hours is judged on the saved week, not on a draft', ({ assert }) => {
    // Shown: Tuesday has a range being typed. Saved: Monday alone.
    const shown = hours({ monday: ['09:00-17:00'], tuesday: ['09:00-'] })
    const saved = week({ monday: ['09:00-17:00'] })
    const view = hoursView(shown, undefined, 'en', undefined, { saved })
    assert.isFalse(view.days[0].canTurnOff)
    assert.equal(view.days[0].turnOffReason, 'At least one day keeps its hours.')
    // And the hours switch over a saved week without hours.
    const off = hoursView(hours({ tuesday: ['09:00-'] }, false), undefined, 'en', undefined, {
      saved: EMPTY,
    })
    assert.isFalse(off.canEnable)
  })

  // Fails if a day at 4 ranges still offers to add one.
  test('a day with 4 ranges cannot add a fifth', ({ assert }) => {
    const four = ['01:00-02:00', '03:00-04:00', '05:00-06:00', '07:00-08:00']
    assert.isFalse(hoursView(hours({ monday: four }), undefined, 'en').days[0].canAdd)
  })

  // Task 9 review I-1: fails if a control that does nothing has no reason
  // to give (a dead control): adding at 4 ranges, without room before
  // midnight, or over a range being typed; removing the week's last range.
  test('every control that does nothing says why; the others give no reason', ({ assert }) => {
    const four = ['01:00-02:00', '03:00-04:00', '05:00-06:00', '07:00-08:00']
    const view = hoursView(
      hours({
        monday: four,
        tuesday: ['22:30-23:30'],
        wednesday: ['22:00-02:00'],
        thursday: ['09:00-'],
        friday: ['09:00-17:00'],
      }),
      undefined,
      'en'
    )
    const reasons = view.days.map(({ canAdd, addReason }) => [canAdd, addReason])
    assert.deepEqual(reasons, [
      [false, 'A day can have at most 4 ranges.'],
      [false, 'No room for another range before midnight.'],
      [false, 'No room for another range before midnight.'],
      [false, 'Enter a start and an end time for each range.'],
      [true, null],
      // A day without hours is turned on by its switch: no add button, no reason.
      [false, null],
      [false, null],
    ])
    assert.isNull(view.days[4].ranges[0].removeReason)
    assert.isNull(view.days[4].turnOffReason)
  })

  // Task 9 review m-2: fails if a time field is named only "From" (heard
  // 56 times in a full week), or a range has no id that a component can key on.
  test('each time field is named by its day and range; each range has an id', ({ assert }) => {
    const view = hoursView(hours({ monday: ['09:00-12:00', '13:00-17:00'] }), undefined, 'en')
    assert.deepInclude(view.days[0].ranges[1], {
      id: 'monday-1',
      startLabel: 'Monday, range 2: from',
      endLabel: 'Monday, range 2: until',
    })
    assert.equal(view.days[0].ranges[0].id, 'monday-0')
  })

  // Task 9 review m-1: fails if the editor does not say which zone the
  // hours run in, or a browser zone the server refused goes unsaid.
  test('the zone the hours run in, and a browser zone the server refused', ({ assert }) => {
    const monday = hours({ monday: ['09:00-17:00'] })
    assert.equal(
      hoursView(monday, undefined, 'en', undefined, { timezone: 'America/Sao_Paulo' }).zone,
      'Times in America/Sao_Paulo'
    )
    // No zone saved yet (or an older server): nothing to say.
    assert.isNull(hoursView(monday, undefined, 'en', undefined, { timezone: null }).zone)
    assert.isNull(hoursView(monday, undefined, 'en').zone)
    assert.isNull(hoursView(monday, undefined, 'en').zoneError)
    const refused = hoursView(monday, undefined, 'en', {
      timezone: { problem: 'invalid', message: 'x' },
    })
    assert.equal(
      refused.zoneError,
      'Your browser’s time zone could not be saved, so these times keep the zone saved before.'
    )
    // Not the editor's error: the hours themselves were saved.
    assert.isNull(refused.error)
  })

  // Task 9 review m-8: fails if the description promises that emails wait
  // in an app without digests (they go at once there).
  test('the description says emails wait only while the app has digests', ({ assert }) => {
    const monday = hours({ monday: ['09:00-17:00'] })
    assert.equal(
      hoursView(monday, undefined, 'en', undefined, { digests: true }).description,
      'Outside these hours, emails wait and notifications arrive without a toast or a sound. Categories that are always on still send.'
    )
    const without =
      'Outside these hours, notifications arrive without a toast or a sound. Categories that are always on still send.'
    assert.equal(
      hoursView(monday, undefined, 'en', undefined, { digests: false }).description,
      without
    )
    assert.equal(hoursView(monday, undefined, 'en').description, without)
  })

  // Fails if an empty monday is refused while the hours are off (the server
  // keeps it), or the hours can be turned on over it without the reason.
  test('an empty monday: fine while off, but the hours cannot be turned on, with the reason', ({
    assert,
  }) => {
    const off = hoursView(hours({}, false), undefined, 'en')
    assert.isNull(off.error)
    assert.isFalse(off.canEnable)
    assert.equal(
      off.enableReason,
      'Keep hours on at least one day while notification hours are on.'
    )
    const on = hoursView(hours({ monday: ['09:00-17:00'] }, false), undefined, 'en')
    assert.isTrue(on.canEnable)
    assert.isNull(on.enableReason)
    // While on, the empty monday is the editor's error.
    assert.equal(
      hoursView(hours({}, true), undefined, 'en').error,
      'Keep hours on at least one day while notification hours are on.'
    )
  })

  // Fails if a day's own problem (being typed) or the server's refusal is
  // not shown by that day, or the editor's by the editor.
  test("a day's problem and the server's refusals by the day or the editor", ({ assert }) => {
    const draft = hours({ monday: ['09:00-'], tuesday: ['09:00-17:00'] })
    const view = hoursView(draft, undefined, 'en', {
      'hours:tuesday': { problem: 'tooMany', message: 'x' },
      'hours': { problem: 'invalid', message: 'y' },
      'frequency:billing': { problem: 'frequency', message: 'z' },
    })
    assert.equal(view.days[0].error, 'Enter a start and an end time for each range.')
    assert.equal(view.days[1].error, 'A day can have at most 4 ranges.')
    assert.isNull(view.days[2].error)
    assert.equal(view.error, 'Your notification hours could not be saved.')
  })

  // Fails if labels or the translations do not reach the view.
  test('labels in place of the translations', ({ assert }) => {
    const view = hoursView(hours({ monday: ['09:00-17:00'] }), { day: 'Horário de {day}' }, 'pt-BR')
    assert.equal(view.days[0].label, 'Horário de segunda-feira')
    setTranslations({ inbox_preferences_hours: 'Horário de notificação' })
    assert.equal(hoursView(hours({ monday: ['09:00-17:00'] })).title, 'Horário de notificação')
  })
})
