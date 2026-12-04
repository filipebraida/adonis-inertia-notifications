import { test } from '@japa/runner'

import {
  DEFAULT_HOURS,
  isValidZone,
  normalizeDays,
  parseRange,
  validateDays,
} from '../../src/digests/hours.ts'
import { WEEKDAYS } from '../../src/define_config.ts'
import type { InboxWeekday } from '../../src/wire.ts'

/** A week with no hours, for a table to fill in the days it needs. */
const NONE = Object.fromEntries(WEEKDAYS.map((day) => [day, []])) as unknown as Record<
  InboxWeekday,
  string[]
>

// Stage 6, Task 2 (decision 18): the notification hours without luxon.
test.group('digests | hours', () => {
  test('parseRange: minutes of the day, the end as written', ({ assert }) => {
    assert.deepEqual(parseRange('09:00-17:00'), { start: 540, end: 1020 })
    assert.deepEqual(parseRange('00:00-23:59'), { start: 0, end: 1439 })
    // Ends before it starts: runs past midnight, read by the caller.
    assert.deepEqual(parseRange('22:00-02:00'), { start: 1320, end: 120 })
    // The whole day.
    assert.deepEqual(parseRange('00:00-00:00'), { start: 0, end: 0 })
  })

  test('parseRange: anything but HH:MM-HH:MM in 24 h is null', ({ assert }) => {
    for (const range of [
      '',
      '9:00-17:00',
      '24:00-01:00',
      '09:60-10:00',
      '09:00 - 17:00',
      '09:00-17:00 ',
      '09:00',
      '09:00-17:00-18:00',
    ]) {
      assert.isNull(parseRange(range), JSON.stringify(range))
    }
  })

  test('DEFAULT_HOURS: 07:00-22:00 every day, not shared with a caller', ({ assert }) => {
    assert.deepEqual(Object.keys(DEFAULT_HOURS), [...WEEKDAYS])
    for (const day of WEEKDAYS) assert.deepEqual(DEFAULT_HOURS[day], ['07:00-22:00'])
    assert.isTrue(Object.isFrozen(DEFAULT_HOURS))
    assert.isTrue(Object.isFrozen(DEFAULT_HOURS.monday))
  })

  test('normalizeDays: given days replace the base, sorted by start; others keep it', ({
    assert,
  }) => {
    const result = normalizeDays(
      { tuesday: ['14:00-18:00', '08:00-10:00'], sunday: [] },
      DEFAULT_HOURS
    )
    assert.deepEqual(result, {
      ...DEFAULT_HOURS,
      tuesday: ['08:00-10:00', '14:00-18:00'],
      sunday: [],
    })
    assert.deepEqual(Object.keys(result), [...WEEKDAYS])
    // A copy: changing it changes neither the base nor the input.
    result.monday.push('23:00-23:30')
    assert.deepEqual(DEFAULT_HOURS.monday, ['07:00-22:00'])
  })

  test('normalizeDays: a day given as undefined keeps the base; unknown keys are dropped', ({
    assert,
  }) => {
    const result = normalizeDays(
      { monday: undefined, funday: ['09:00-10:00'] } as unknown as Partial<
        Record<InboxWeekday, string[]>
      >,
      { ...NONE, monday: ['09:00-17:00'] }
    )
    assert.deepEqual(result, { ...NONE, monday: ['09:00-17:00'] })
  })

  test('validateDays: a valid week is null', ({ assert }) => {
    assert.isNull(validateDays(DEFAULT_HOURS))
    assert.isNull(validateDays({ ...NONE, monday: ['22:00-02:00', '00:00-00:00'] }))
    assert.isNull(
      validateDays({
        ...NONE,
        friday: ['01:00-02:00', '03:00-04:00', '05:00-06:00', '07:00-08:00'],
      })
    )
  })

  test('validateDays: says what is wrong, naming the day', ({ assert }) => {
    const cases: Array<[unknown, string]> = [
      [null, '"notificationHours.days" must be an object of ranges by day'],
      [['09:00-17:00'], '"notificationHours.days" must be an object of ranges by day'],
      [
        { ...NONE, funday: ['09:00-17:00'] },
        '"notificationHours.days" has the day "funday": use "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"',
      ],
      [
        { ...NONE, monday: '09:00-17:00' },
        '"notificationHours.days.monday" must be a list of "HH:MM-HH:MM" ranges',
      ],
      [
        { ...NONE, monday: ['9-17'] },
        '"notificationHours.days.monday" has the range "9-17": write it "HH:MM-HH:MM" in 24 h',
      ],
      [
        {
          ...NONE,
          monday: ['01:00-02:00', '03:00-04:00', '05:00-06:00', '07:00-08:00', '09:00-10:00'],
        },
        '"notificationHours.days.monday" lists 5 ranges: at most 4 a day',
      ],
      [NONE, '"notificationHours.days" must have at least one range in the week'],
      // A missing day counts as a day without hours.
      [{}, '"notificationHours.days" must have at least one range in the week'],
    ]
    for (const [days, message] of cases) {
      assert.equal(validateDays(days), message, JSON.stringify(days))
    }
  })

  test('isValidZone: IANA names and UTC in any case', ({ assert }) => {
    for (const zone of [
      'UTC',
      'utc',
      'Etc/GMT+3',
      'America/Sao_Paulo',
      'Asia/Calcutta',
      'Asia/Kathmandu',
      'Australia/Lord_Howe',
    ]) {
      assert.isTrue(isValidZone(zone), zone)
    }
  })

  test('isValidZone: fixed offsets, unknown names and empty are refused', ({ assert }) => {
    for (const zone of ['+03:00', '-05:00', '−03:00', '0', 'Foo/Bar', '', ' ']) {
      assert.isFalse(isValidZone(zone), JSON.stringify(zone))
    }
  })
})
