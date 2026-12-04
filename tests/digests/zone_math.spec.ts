import { test } from '@japa/runner'
import * as luxon from 'luxon'

import { createZoneMath } from '../../src/digests/zone_math.ts'
import { WEEKDAYS } from '../../src/define_config.ts'
import type { InboxWeekday } from '../../src/wire.ts'

const math = createZoneMath(luxon)

const at = (iso: string) => new Date(iso)

/**
 * Luxon's own clock (`Settings.now`), which it uses to guess the offset
 * of a wall-clock time (C-1 of the Task 2 review): the real one, one in
 * New York's summer and one in its winter. Every table that turns a wall
 * clock into an instant runs under each, so no result depends on the
 * season it runs in.
 */
const SEASONS: Array<[string, (() => number) | null]> = [
  ['', null],
  [' (luxon clock in July)', () => Date.UTC(2027, 6, 1, 12)],
  [' (luxon clock in January)', () => Date.UTC(2027, 0, 15, 12)],
]

function underLuxonClock<T>(now: (() => number) | null, fn: () => T): T {
  if (now === null) return fn()
  const saved = luxon.Settings.now
  luxon.Settings.now = now
  try {
    return fn()
  } finally {
    luxon.Settings.now = saved
  }
}
const iso = (date: Date | null) => (date === null ? null : date.toISOString())

/** A week with no hours, for a table to fill in the days it needs. */
const NONE = Object.fromEntries(WEEKDAYS.map((day) => [day, []])) as unknown as Record<
  InboxWeekday,
  string[]
>
const EVERY_DAY = (ranges: string[]) =>
  Object.fromEntries(WEEKDAYS.map((day) => [day, ranges])) as unknown as Record<
    InboxWeekday,
    string[]
  >

// Stage 6, Task 2: what the time math leans on, run before anything
// depends on it (the survey's "Still unverified" block, Luxon 3.7).
test.group('digests | luxon on daylight saving edges', () => {
  const local = (zone: string, hour: number, minute: number, date: [number, number, number]) =>
    luxon.DateTime.fromObject(
      { year: date[0], month: date[1], day: date[2], hour, minute },
      { zone }
    )

  test('a time in the spring gap moves forward by the gap', ({ assert }) => {
    assert.equal(
      local('Europe/Amsterdam', 2, 30, [2026, 3, 29]).toISO(),
      '2026-03-29T03:30:00.000+02:00'
    )
    assert.equal(
      local('America/New_York', 2, 30, [2026, 3, 8]).toISO(),
      '2026-03-08T03:30:00.000-04:00'
    )
  })

  // Why `zone_math` resolves a repeated time itself: Luxon picks the
  // occurrence by the zone's offset at its own current time (C-1).
  test('Luxon resolves a time of the repeated fall hour by its clock’s season', ({ assert }) => {
    const utc = (now: () => number) =>
      underLuxonClock(now, () => local('America/New_York', 1, 30, [2026, 11, 1]).toUTC().toISO())
    assert.equal(utc(SEASONS[1][1]!), '2026-11-01T05:30:00.000Z')
    assert.equal(utc(SEASONS[2][1]!), '2026-11-01T06:30:00.000Z')
  })

  test('the full hour of Kolkata falls at :30 UTC', ({ assert }) => {
    const now = luxon.DateTime.fromISO('2026-11-16T15:10:00Z', { zone: 'Asia/Kolkata' })
    const next = now.startOf('hour').plus({ hours: 1 })
    assert.equal(next.toUTC().toISO(), '2026-11-16T15:30:00.000Z')
  })
})

test.group('digests | nextDigestAt', () => {
  const schedule = (time: string, weekday: InboxWeekday = 'monday') => ({ time, weekday })

  const table: Array<{
    name: string
    frequency: 'hourly' | 'daily' | 'weekly'
    time?: string
    weekday?: InboxWeekday
    zone: string
    now: string
    next: string
  }> = [
    // Hourly: the next full hour on the person's clock.
    {
      name: 'hourly, UTC',
      frequency: 'hourly',
      zone: 'UTC',
      now: '2026-11-16T10:15:00Z',
      next: '2026-11-16T11:00:00.000Z',
    },
    {
      name: 'hourly, exactly on the hour is the next one',
      frequency: 'hourly',
      zone: 'UTC',
      now: '2026-11-16T11:00:00Z',
      next: '2026-11-16T12:00:00.000Z',
    },
    {
      name: 'hourly, a millisecond before the hour',
      frequency: 'hourly',
      zone: 'UTC',
      now: '2026-11-16T10:59:59.999Z',
      next: '2026-11-16T11:00:00.000Z',
    },
    {
      name: 'hourly, 10:15 in New York',
      frequency: 'hourly',
      zone: 'America/New_York',
      now: '2026-11-16T15:15:00Z',
      next: '2026-11-16T16:00:00.000Z',
    },
    {
      name: 'hourly, 10:15 in Kolkata',
      frequency: 'hourly',
      zone: 'Asia/Kolkata',
      now: '2026-11-16T04:45:00Z',
      next: '2026-11-16T05:30:00.000Z',
    },
    {
      name: 'hourly, 11:00 in Kolkata',
      frequency: 'hourly',
      zone: 'Asia/Kolkata',
      now: '2026-11-16T05:30:00Z',
      next: '2026-11-16T06:30:00.000Z',
    },
    {
      name: 'hourly, 20:40 in Kolkata',
      frequency: 'hourly',
      zone: 'Asia/Kolkata',
      now: '2026-11-16T15:10:00Z',
      next: '2026-11-16T15:30:00.000Z',
    },
    {
      name: 'hourly, 10:30 in Kathmandu (+05:45)',
      frequency: 'hourly',
      zone: 'Asia/Kathmandu',
      now: '2026-11-16T04:45:00Z',
      next: '2026-11-16T05:15:00.000Z',
    },
    {
      name: 'hourly, Lord Howe in summer (+11)',
      frequency: 'hourly',
      zone: 'Australia/Lord_Howe',
      now: '2026-11-16T04:45:00Z',
      next: '2026-11-16T05:00:00.000Z',
    },
    {
      name: 'hourly, Lord Howe in winter (+10:30)',
      frequency: 'hourly',
      zone: 'Australia/Lord_Howe',
      now: '2026-07-16T04:45:00Z',
      next: '2026-07-16T05:30:00.000Z',
    },
    // 01:40 (+10:30); 02:00 does not exist (the clock jumps to 02:30 +11), so 03:00.
    {
      name: 'hourly, Lord Howe across its 30-minute spring gap',
      frequency: 'hourly',
      zone: 'Australia/Lord_Howe',
      now: '2026-10-03T15:10:00Z',
      next: '2026-10-03T16:00:00.000Z',
    },
    // 01:40 (+11); the clock goes back to 01:30 (+10:30), so the next 02:00 is +10:30.
    {
      name: 'hourly, Lord Howe across its 30-minute fall back',
      frequency: 'hourly',
      zone: 'Australia/Lord_Howe',
      now: '2027-04-03T14:40:00Z',
      next: '2027-04-03T15:30:00.000Z',
    },
    // 01:10 EDT: the next full hour is 01:00 EST, one hour later in UTC.
    {
      name: 'hourly, in the first of the repeated hours of New York',
      frequency: 'hourly',
      zone: 'America/New_York',
      now: '2026-11-01T05:10:00Z',
      next: '2026-11-01T06:00:00.000Z',
    },
    {
      name: 'hourly, in the second of the repeated hours of New York',
      frequency: 'hourly',
      zone: 'America/New_York',
      now: '2026-11-01T06:10:00Z',
      next: '2026-11-01T07:00:00.000Z',
    },
    {
      name: 'hourly, across the spring gap of New York',
      frequency: 'hourly',
      zone: 'America/New_York',
      now: '2026-03-08T06:30:00Z',
      next: '2026-03-08T07:00:00.000Z',
    },
    {
      name: 'hourly, the turn of the year',
      frequency: 'hourly',
      zone: 'UTC',
      now: '2026-12-31T23:30:00Z',
      next: '2027-01-01T00:00:00.000Z',
    },

    // Daily: the time on the person's clock, today if still ahead.
    {
      name: 'daily, before the time',
      frequency: 'daily',
      time: '08:00',
      zone: 'UTC',
      now: '2026-11-16T07:59:00Z',
      next: '2026-11-16T08:00:00.000Z',
    },
    {
      name: 'daily, at the time is tomorrow',
      frequency: 'daily',
      time: '08:00',
      zone: 'UTC',
      now: '2026-11-16T08:00:00Z',
      next: '2026-11-17T08:00:00.000Z',
    },
    {
      name: 'daily, after the time',
      frequency: 'daily',
      time: '08:00',
      zone: 'UTC',
      now: '2026-11-16T08:01:00Z',
      next: '2026-11-17T08:00:00.000Z',
    },
    {
      name: 'daily, in New York',
      frequency: 'daily',
      time: '08:00',
      zone: 'America/New_York',
      now: '2026-11-16T12:00:00Z',
      next: '2026-11-16T13:00:00.000Z',
    },
    {
      name: 'daily, in Kolkata',
      frequency: 'daily',
      time: '08:00',
      zone: 'Asia/Kolkata',
      now: '2026-11-16T03:00:00Z',
      next: '2026-11-17T02:30:00.000Z',
    },
    {
      name: 'daily, in Kathmandu',
      frequency: 'daily',
      time: '08:00',
      zone: 'Asia/Kathmandu',
      now: '2026-11-16T00:00:00Z',
      next: '2026-11-16T02:15:00.000Z',
    },
    // 02:30 does not exist on 2026-03-08 in New York: 03:30 EDT.
    {
      name: 'daily, inside the spring gap of New York',
      frequency: 'daily',
      time: '02:30',
      zone: 'America/New_York',
      now: '2026-03-08T05:00:00Z',
      next: '2026-03-08T07:30:00.000Z',
    },
    {
      name: 'daily, the day after the spring gap',
      frequency: 'daily',
      time: '02:30',
      zone: 'America/New_York',
      now: '2026-03-08T07:30:00Z',
      next: '2026-03-09T06:30:00.000Z',
    },
    {
      name: 'daily, inside the spring gap of Amsterdam',
      frequency: 'daily',
      time: '02:30',
      zone: 'Europe/Amsterdam',
      now: '2026-03-28T23:00:00Z',
      next: '2026-03-29T01:30:00.000Z',
    },
    // 01:30 happens twice on 2026-11-01 in New York: once only, at the second.
    {
      name: 'daily, before the repeated hour',
      frequency: 'daily',
      time: '01:30',
      zone: 'America/New_York',
      now: '2026-11-01T04:00:00Z',
      next: '2026-11-01T06:30:00.000Z',
    },
    {
      name: 'daily, just after the first 01:30',
      frequency: 'daily',
      time: '01:30',
      zone: 'America/New_York',
      now: '2026-11-01T05:31:00Z',
      next: '2026-11-01T06:30:00.000Z',
    },
    {
      name: 'daily, called again at the digest sent at the second 01:30',
      frequency: 'daily',
      time: '01:30',
      zone: 'America/New_York',
      now: '2026-11-01T06:30:00Z',
      next: '2026-11-02T06:30:00.000Z',
    },
    {
      name: 'daily, called again just after it',
      frequency: 'daily',
      time: '01:30',
      zone: 'America/New_York',
      now: '2026-11-01T06:31:00Z',
      next: '2026-11-02T06:30:00.000Z',
    },
    {
      name: 'daily, the turn of the year',
      frequency: 'daily',
      time: '08:00',
      zone: 'UTC',
      now: '2026-12-31T09:00:00Z',
      next: '2027-01-01T08:00:00.000Z',
    },
    // Already 2027-01-01 08:30 in Tokyo.
    {
      name: 'daily, the year turned on the person clock first',
      frequency: 'daily',
      time: '08:00',
      zone: 'Asia/Tokyo',
      now: '2026-12-31T23:30:00Z',
      next: '2027-01-01T23:00:00.000Z',
    },
    // São Paulo has had no daylight saving since 2019: -03:00 all year.
    {
      name: 'daily, São Paulo in its old summer',
      frequency: 'daily',
      time: '08:00',
      zone: 'America/Sao_Paulo',
      now: '2026-11-16T10:00:00Z',
      next: '2026-11-16T11:00:00.000Z',
    },
    {
      name: 'daily, São Paulo in January',
      frequency: 'daily',
      time: '08:00',
      zone: 'America/Sao_Paulo',
      now: '2027-01-15T10:00:00Z',
      next: '2027-01-15T11:00:00.000Z',
    },
    {
      name: 'daily, São Paulo in winter',
      frequency: 'daily',
      time: '08:00',
      zone: 'America/Sao_Paulo',
      now: '2026-07-15T12:00:00Z',
      next: '2026-07-16T11:00:00.000Z',
    },

    // Weekly: the time on the weekday, on the person's clock.
    {
      name: 'weekly, on the day before the time',
      frequency: 'weekly',
      time: '08:00',
      weekday: 'monday',
      zone: 'UTC',
      now: '2026-11-16T07:00:00Z',
      next: '2026-11-16T08:00:00.000Z',
    },
    {
      name: 'weekly, on the day at the time',
      frequency: 'weekly',
      time: '08:00',
      weekday: 'monday',
      zone: 'UTC',
      now: '2026-11-16T08:00:00Z',
      next: '2026-11-23T08:00:00.000Z',
    },
    {
      name: 'weekly, on the day after the time',
      frequency: 'weekly',
      time: '08:00',
      weekday: 'monday',
      zone: 'UTC',
      now: '2026-11-16T09:00:00Z',
      next: '2026-11-23T08:00:00.000Z',
    },
    {
      name: 'weekly, mid-week',
      frequency: 'weekly',
      time: '08:00',
      weekday: 'monday',
      zone: 'UTC',
      now: '2026-11-18T12:00:00Z',
      next: '2026-11-23T08:00:00.000Z',
    },
    {
      name: 'weekly, on a Sunday that is already Monday in Tokyo, past the time',
      frequency: 'weekly',
      time: '08:00',
      weekday: 'monday',
      zone: 'Asia/Tokyo',
      now: '2026-11-22T23:30:00Z',
      next: '2026-11-29T23:00:00.000Z',
    },
    {
      name: 'weekly, on a Sunday that is already Monday in Tokyo, before the time',
      frequency: 'weekly',
      time: '08:00',
      weekday: 'monday',
      zone: 'Asia/Tokyo',
      now: '2026-11-22T22:00:00Z',
      next: '2026-11-22T23:00:00.000Z',
    },
    {
      name: 'weekly, Sunday evening across the turn of the year',
      frequency: 'weekly',
      time: '20:00',
      weekday: 'sunday',
      zone: 'America/New_York',
      now: '2026-12-28T12:00:00Z',
      next: '2027-01-04T01:00:00.000Z',
    },
    {
      name: 'weekly, the Monday after New York falls back',
      frequency: 'weekly',
      time: '08:00',
      weekday: 'monday',
      zone: 'America/New_York',
      now: '2026-10-28T12:00:00Z',
      next: '2026-11-02T13:00:00.000Z',
    },
  ]

  for (const [season, clock] of SEASONS) {
    for (const row of table) {
      test(row.name + season, ({ assert }) => {
        const next = underLuxonClock(clock, () =>
          math.nextDigestAt(
            row.frequency,
            schedule(row.time ?? '08:00', row.weekday ?? 'monday'),
            row.zone,
            at(row.now)
          )
        )
        assert.equal(iso(next), row.next)
      })
    }
  }

  // Fails if a daily digest at a repeated time goes out at both of them
  // (C-1): once the first is sent, the next is the following day.
  for (const [season, clock] of SEASONS) {
    test('a daily digest at a repeated time is scheduled once' + season, ({ assert }) => {
      underLuxonClock(clock, () => {
        const ny = 'America/New_York'
        const first = math.nextDigestAt('daily', schedule('01:30'), ny, at('2026-10-31T12:00:00Z'))
        assert.equal(iso(first), '2026-11-01T06:30:00.000Z')
        // An item held between the two 01:30, and one held after the digest went.
        for (const now of ['2026-11-01T05:45:00Z', '2026-11-01T06:30:00Z']) {
          const after = math.nextDigestAt('daily', schedule('01:30'), ny, at(now))
          assert.equal(
            iso(after),
            now.startsWith('2026-11-01T05') ? iso(first) : '2026-11-02T06:30:00.000Z'
          )
        }
        // Lord Howe repeats 01:30-02:00 (+11 then +10:30); Amsterdam 02:00-03:00.
        assert.equal(
          iso(
            math.nextDigestAt(
              'daily',
              schedule('01:45'),
              'Australia/Lord_Howe',
              at('2027-04-03T12:00:00Z')
            )
          ),
          '2027-04-03T15:15:00.000Z'
        )
        assert.equal(
          iso(
            math.nextDigestAt(
              'daily',
              schedule('02:30'),
              'Europe/Amsterdam',
              at('2026-10-24T12:00:00Z')
            )
          ),
          '2026-10-25T01:30:00.000Z'
        )
      })
    })
  }

  test('an unknown zone throws, for the caller to fail open', ({ assert }) => {
    assert.throws(
      () => math.nextDigestAt('daily', schedule('08:00'), 'Foo/Bar', at('2026-11-16T00:00:00Z')),
      /Foo\/Bar/
    )
  })
})

test.group('digests | withinHours', () => {
  const NY = 'America/New_York'
  // The reference's table (NotificationHoursTest.php:101-131), in New York.
  const table: Array<[string, Partial<Record<InboxWeekday, string[]>>, string, string, boolean]> = [
    ['at the start of a range', { monday: ['09:00-17:00'] }, NY, '2026-11-16T14:00:00Z', true],
    [
      'just before the start of a range',
      { monday: ['09:00-17:00'] },
      NY,
      '2026-11-16T13:59:00Z',
      false,
    ],
    [
      'just before the end of a range',
      { monday: ['09:00-17:00'] },
      NY,
      '2026-11-16T21:59:00Z',
      true,
    ],
    ['at the end of a range', { monday: ['09:00-17:00'] }, NY, '2026-11-16T22:00:00Z', false],
    ['on a day without hours', { monday: ['09:00-17:00'] }, NY, '2026-11-17T15:00:00Z', false],
    [
      'in the second range of a day',
      { monday: ['08:00-10:00', '14:00-18:00'] },
      NY,
      '2026-11-16T20:00:00Z',
      true,
    ],
    [
      'between two ranges of a day',
      { monday: ['08:00-10:00', '14:00-18:00'] },
      NY,
      '2026-11-16T17:00:00Z',
      false,
    ],
    [
      'late in a range past midnight',
      { monday: ['22:00-02:00'] },
      NY,
      '2026-11-17T04:00:00Z',
      true,
    ],
    [
      'early on the next day of a range past midnight',
      { monday: ['22:00-02:00'] },
      NY,
      '2026-11-17T06:59:00Z',
      true,
    ],
    [
      'at the end of a range past midnight',
      { monday: ['22:00-02:00'] },
      NY,
      '2026-11-17T07:00:00Z',
      false,
    ],
    [
      'early on the day of a range past midnight',
      { monday: ['22:00-02:00'] },
      NY,
      '2026-11-16T06:00:00Z',
      false,
    ],
    [
      'at the start of a whole day',
      { wednesday: ['00:00-00:00'] },
      NY,
      '2026-11-18T05:00:00Z',
      true,
    ],
    [
      'at the last minute of a whole day',
      { wednesday: ['00:00-00:00'] },
      NY,
      '2026-11-19T04:59:00Z',
      true,
    ],
    [
      'on the day after a whole day',
      { wednesday: ['00:00-00:00'] },
      NY,
      '2026-11-19T05:00:00Z',
      false,
    ],
    ['just before a whole day', { wednesday: ['00:00-00:00'] }, NY, '2026-11-18T04:59:59Z', false],
    // Ours.
    [
      'seconds count: the last second of a range',
      { monday: ['09:00-17:00'] },
      'UTC',
      '2026-11-16T16:59:59.999Z',
      true,
    ],
    [
      'Sunday past midnight into Monday',
      { sunday: ['22:00-02:00'] },
      'UTC',
      '2026-11-23T01:59:00Z',
      true,
    ],
    [
      'Sunday past midnight, at its end on Monday',
      { sunday: ['22:00-02:00'] },
      'UTC',
      '2026-11-23T02:00:00Z',
      false,
    ],
    [
      'Sunday past midnight, on Sunday night',
      { sunday: ['22:00-02:00'] },
      'UTC',
      '2026-11-22T23:00:00Z',
      true,
    ],
    [
      'the year turns inside a range past midnight',
      { thursday: ['22:00-02:00'] },
      'UTC',
      '2027-01-01T01:00:00Z',
      true,
    ],
    ['an empty day', { monday: [] }, 'UTC', '2026-11-16T12:00:00Z', false],
    ['Kathmandu', { monday: ['09:00-17:00'] }, 'Asia/Kathmandu', '2026-11-16T03:15:00Z', true],
    [
      'Kathmandu, a minute before',
      { monday: ['09:00-17:00'] },
      'Asia/Kathmandu',
      '2026-11-16T03:14:00Z',
      false,
    ],
    [
      'Lord Howe in summer',
      { monday: ['09:00-17:00'] },
      'Australia/Lord_Howe',
      '2026-11-15T22:00:00Z',
      true,
    ],
    [
      'Lord Howe in winter',
      { monday: ['09:00-17:00'] },
      'Australia/Lord_Howe',
      '2026-07-12T22:00:00Z',
      false,
    ],
    [
      'São Paulo in November',
      { monday: ['09:00-17:00'] },
      'America/Sao_Paulo',
      '2026-11-16T12:00:00Z',
      true,
    ],
    [
      'São Paulo in November, a minute before',
      { monday: ['09:00-17:00'] },
      'America/Sao_Paulo',
      '2026-11-16T11:59:00Z',
      false,
    ],
    // Daylight saving: the wall clock decides.
    [
      'Amsterdam, the morning after it springs forward',
      EVERY_DAY(['09:00-17:00']),
      'Europe/Amsterdam',
      '2026-03-29T07:00:00Z',
      true,
    ],
    [
      'Amsterdam, just before, after it springs forward',
      EVERY_DAY(['09:00-17:00']),
      'Europe/Amsterdam',
      '2026-03-29T06:59:00Z',
      false,
    ],
    [
      'New York, the morning after it falls back',
      EVERY_DAY(['09:00-17:00']),
      NY,
      '2026-11-01T14:00:00Z',
      true,
    ],
    [
      'New York, just before, after it falls back',
      EVERY_DAY(['09:00-17:00']),
      NY,
      '2026-11-01T13:59:00Z',
      false,
    ],
    [
      'a range inside the spring gap never holds',
      { sunday: ['02:00-03:00'] },
      'Europe/Amsterdam',
      '2026-03-29T01:00:00Z',
      false,
    ],
    [
      'a range inside the spring gap, just before',
      { sunday: ['02:00-03:00'] },
      'Europe/Amsterdam',
      '2026-03-29T00:59:00Z',
      false,
    ],
    [
      'the repeated hour, first time',
      { sunday: ['01:00-02:00'] },
      NY,
      '2026-11-01T05:30:00Z',
      true,
    ],
    [
      'the repeated hour, second time',
      { sunday: ['01:00-02:00'] },
      NY,
      '2026-11-01T06:30:00Z',
      true,
    ],
    ['the repeated hour, after it', { sunday: ['01:00-02:00'] }, NY, '2026-11-01T07:00:00Z', false],
  ]

  for (const [name, days, zone, time, within] of table) {
    test(name, ({ assert }) => {
      assert.equal(math.withinHours({ ...NONE, ...days }, zone, at(time)), within)
    })
  }
})

test.group('digests | nextHoursStart', () => {
  const NY = 'America/New_York'
  const table: Array<
    [string, Partial<Record<InboxWeekday, string[]>>, string, string, string | null]
  > = [
    // The reference's table (NotificationHoursTest.php:133-162), in New York.
    [
      'at the time itself within them',
      { monday: ['09:00-17:00'] },
      NY,
      '2026-11-16T15:00:00Z',
      '2026-11-16T15:00:00.000Z',
    ],
    [
      'in the first range of the next week',
      { monday: ['09:00-17:00'] },
      NY,
      '2026-11-16T23:00:00Z',
      '2026-11-23T14:00:00.000Z',
    ],
    [
      'in the earlier of two ranges',
      { tuesday: ['14:00-18:00', '08:00-10:00'] },
      NY,
      '2026-11-16T23:00:00Z',
      '2026-11-17T13:00:00.000Z',
    ],
    [
      'in the later range of the same day',
      { tuesday: ['08:00-10:00', '14:00-18:00'] },
      NY,
      '2026-11-17T16:00:00Z',
      '2026-11-17T19:00:00.000Z',
    ],
    [
      'at the start of a whole day',
      { wednesday: ['00:00-00:00'] },
      NY,
      '2026-11-17T16:00:00Z',
      '2026-11-18T05:00:00.000Z',
    ],
    [
      'at a time in the middle of a whole day',
      { wednesday: ['00:00-00:00'] },
      NY,
      '2026-11-18T16:00:00Z',
      '2026-11-18T16:00:00.000Z',
    ],
    [
      '10:00 in New York',
      { monday: ['09:00-17:00'] },
      NY,
      '2026-11-16T15:00:00Z',
      '2026-11-16T15:00:00.000Z',
    ],
    // The reference's daylight saving table (NotificationHoursTest.php:182-203).
    [
      'as Amsterdam moves its clocks forward',
      EVERY_DAY(['09:00-17:00']),
      'Europe/Amsterdam',
      '2026-03-28T20:00:00Z',
      '2026-03-29T07:00:00.000Z',
    ],
    [
      'as New York moves its clocks back',
      EVERY_DAY(['09:00-17:00']),
      NY,
      '2026-11-01T02:00:00Z',
      '2026-11-01T14:00:00.000Z',
    ],
    // Ours.
    [
      'at the exact start',
      { monday: ['09:00-17:00'] },
      'UTC',
      '2026-11-16T09:00:00Z',
      '2026-11-16T09:00:00.000Z',
    ],
    [
      'at the exact end',
      { monday: ['09:00-17:00'] },
      'UTC',
      '2026-11-16T17:00:00Z',
      '2026-11-23T09:00:00.000Z',
    ],
    [
      'within the tail of a Sunday range past midnight',
      { sunday: ['22:00-02:00'] },
      'UTC',
      '2026-11-23T01:00:00Z',
      '2026-11-23T01:00:00.000Z',
    ],
    [
      'after the tail of a Sunday range past midnight',
      { sunday: ['22:00-02:00'] },
      'UTC',
      '2026-11-23T03:00:00Z',
      '2026-11-29T22:00:00.000Z',
    ],
    [
      'across the turn of the year',
      { friday: ['09:00-17:00'] },
      'UTC',
      '2026-12-31T20:00:00Z',
      '2027-01-01T09:00:00.000Z',
    ],
    [
      'a start inside the spring gap: the hours open as the clock jumps into them',
      { sunday: ['02:30-04:00'] },
      'Europe/Amsterdam',
      '2026-03-28T20:00:00Z',
      '2026-03-29T01:00:00.000Z',
    ],
    [
      'a start in the repeated hour: the hours open at its first occurrence',
      { sunday: ['01:30-03:00'] },
      NY,
      '2026-11-01T04:00:00Z',
      '2026-11-01T05:30:00.000Z',
    ],
    // Task 2 review I-1: never a start outside the hours, never past one.
    [
      'a range that starts in the gap and ends just after it',
      { sunday: ['02:30-03:15'] },
      'Europe/Amsterdam',
      '2026-03-28T12:00:00Z',
      '2026-03-29T01:00:00.000Z',
    ],
    [
      'a range wholly inside the gap holds the week after',
      { sunday: ['02:10-02:40'] },
      NY,
      '2026-03-07T12:00:00Z',
      '2026-03-15T06:10:00.000Z',
    ],
    [
      'an overnight tail that reopens as the clock falls back',
      { saturday: ['22:00-01:30'] },
      NY,
      '2026-11-01T05:40:00Z',
      '2026-11-01T06:00:00.000Z',
    ],
    [
      'Kathmandu',
      { tuesday: ['09:00-17:00'] },
      'Asia/Kathmandu',
      '2026-11-16T12:00:00Z',
      '2026-11-17T03:15:00.000Z',
    ],
    [
      'Kolkata',
      { tuesday: ['09:00-17:00'] },
      'Asia/Kolkata',
      '2026-11-16T12:00:00Z',
      '2026-11-17T03:30:00.000Z',
    ],
    [
      'Lord Howe on the morning it springs forward',
      { sunday: ['09:00-17:00'] },
      'Australia/Lord_Howe',
      '2026-10-03T12:00:00Z',
      '2026-10-03T22:00:00.000Z',
    ],
    [
      'São Paulo',
      { tuesday: ['09:00-17:00'] },
      'America/Sao_Paulo',
      '2026-11-16T22:00:00Z',
      '2026-11-17T12:00:00.000Z',
    ],
    [
      'the same weekday a week later',
      { monday: ['09:00-10:00'] },
      'UTC',
      '2026-11-16T10:30:00Z',
      '2026-11-23T09:00:00.000Z',
    ],
    ['no range in the week', {}, 'UTC', '2026-11-16T10:30:00Z', null],
  ]

  for (const [season, clock] of SEASONS) {
    for (const [name, days, zone, time, next] of table) {
      test(name + season, ({ assert }) => {
        const result = underLuxonClock(clock, () =>
          math.nextHoursStart({ ...NONE, ...days }, zone, at(time))
        )
        assert.equal(iso(result), next)
        // The property (I-1): the result is within the hours, and no earlier
        // instant after `time` is (by the minute for a day, then by 5).
        if (result !== null) {
          const week = { ...NONE, ...days }
          assert.isTrue(math.withinHours(week, zone, result), 'within')
          const from = at(time).getTime()
          for (let t = from; t < result.getTime();) {
            assert.isFalse(math.withinHours(week, zone, new Date(t)), new Date(t).toISOString())
            t += t - from < 86_400_000 ? 60_000 : 5 * 60_000
          }
        }
        // A start found is within the hours half an hour later (the reference checks it too).
        if (result !== null && name.startsWith('as ')) {
          assert.isTrue(
            math.withinHours({ ...NONE, ...days }, zone, new Date(result.getTime() + 30 * 60_000))
          )
        }
      })
    }
  }

  test('the instant given is never changed', ({ assert }) => {
    const time = at('2026-11-16T15:00:00Z')
    const result = math.nextHoursStart({ ...NONE, monday: ['09:00-17:00'] }, NY, time)
    assert.notStrictEqual(result, time)
    assert.equal(time.toISOString(), '2026-11-16T15:00:00.000Z')
  })
})

test.group('digests | quietEndsAt', () => {
  const hours = EVERY_DAY(['09:00-17:00'])
  const table: Array<[string, Date | null, Record<InboxWeekday, string[]> | null, string, string]> =
    [
      ['nothing silences', null, null, '2026-11-16T20:00:00Z', '2026-11-16T20:00:00.000Z'],
      [
        'no pause, within the hours',
        null,
        hours,
        '2026-11-16T10:00:00Z',
        '2026-11-16T10:00:00.000Z',
      ],
      [
        'no pause, outside the hours',
        null,
        hours,
        '2026-11-16T20:00:00Z',
        '2026-11-17T09:00:00.000Z',
      ],
      [
        'a pause that ends within the hours',
        at('2026-11-16T12:00:00Z'),
        hours,
        '2026-11-16T10:00:00Z',
        '2026-11-16T12:00:00.000Z',
      ],
      [
        'a pause that ends outside the hours',
        at('2026-11-16T20:00:00Z'),
        hours,
        '2026-11-16T10:00:00Z',
        '2026-11-17T09:00:00.000Z',
      ],
      [
        'a pause without hours',
        at('2026-11-16T20:00:00Z'),
        null,
        '2026-11-16T10:00:00Z',
        '2026-11-16T20:00:00.000Z',
      ],
      [
        'a pause that ended, within the hours',
        at('2026-11-16T09:30:00Z'),
        hours,
        '2026-11-16T10:00:00Z',
        '2026-11-16T10:00:00.000Z',
      ],
      [
        'a pause that ended, outside the hours',
        at('2026-11-16T19:30:00Z'),
        hours,
        '2026-11-16T20:00:00Z',
        '2026-11-17T09:00:00.000Z',
      ],
      [
        'a pause that ends at this instant is over',
        at('2026-11-16T10:00:00Z'),
        null,
        '2026-11-16T10:00:00Z',
        '2026-11-16T10:00:00.000Z',
      ],
      [
        'a pause of 366 days',
        at('2027-11-17T20:00:00Z'),
        hours,
        '2026-11-16T20:00:00Z',
        '2027-11-18T09:00:00.000Z',
      ],
      [
        'a pause of 366 days ending within the hours',
        at('2027-11-17T10:00:00Z'),
        hours,
        '2026-11-16T10:00:00Z',
        '2027-11-17T10:00:00.000Z',
      ],
      // Hours with no range at all (never valid): nothing to wait for, fail open.
      [
        'hours with no range',
        at('2026-11-16T20:00:00Z'),
        NONE,
        '2026-11-16T10:00:00Z',
        '2026-11-16T20:00:00.000Z',
      ],
    ]

  for (const [name, pausedUntil, days, time, ends] of table) {
    test(name, ({ assert }) => {
      assert.equal(iso(math.quietEndsAt({ pausedUntil, hours: days }, 'UTC', at(time))), ends)
    })
  }

  test('in the zone of the person', ({ assert }) => {
    // Paused until 20:00 UTC = 15:00 in New York: within 09:00-17:00 there.
    assert.equal(
      iso(
        math.quietEndsAt(
          { pausedUntil: at('2026-11-16T20:00:00Z'), hours },
          'America/New_York',
          at('2026-11-16T10:00:00Z')
        )
      ),
      '2026-11-16T20:00:00.000Z'
    )
    // Paused until 23:00 UTC = 18:00 there: the next morning, 09:00 EST.
    assert.equal(
      iso(
        math.quietEndsAt(
          { pausedUntil: at('2026-11-16T23:00:00Z'), hours },
          'America/New_York',
          at('2026-11-16T10:00:00Z')
        )
      ),
      '2026-11-17T14:00:00.000Z'
    )
  })
})
