/**
 * The clock math of digests and notification hours, on the person's wall
 * clock (decisions 5, 10 and 18 of Stage 6). Pure: every instant comes in
 * as a parameter, nothing reads `Date.now()`. Luxon is passed in (the
 * optional peer the provider loaded at boot, `luxon.ts`).
 *
 * Daylight saving, by one rule that never depends on the clock it runs
 * at (`wallClock`): a time the clock skips (`02:30` in a spring gap)
 * moves forward by the gap (`03:30`); a time the clock shows twice
 * (`01:30` as it falls back) is the second one. A daily digest at a
 * repeated time is so sent once. The hours open at the first instant
 * `withinHours` accepts, the first occurrence of a repeated start
 * included.
 *
 * Adapted from inertiaui/notifications (`src/Digest.php`,
 * `src/NotificationHours.php`, `src/DoNotDisturbSchedule.php`), MIT.
 */
import type { DateTime } from 'luxon'

import { WEEKDAYS } from '../define_config.js'
import type { InboxWeekday } from '../wire.js'
import { parseRange, type HoursDays } from './hours.js'
import type { LuxonModule } from './luxon.js'

/** The days to look through for the next range start, today included. */
const DAYS_TO_LOOK_AHEAD = 8

/** Every zone offset in use is a whole number of quarter hours. */
const QUARTER_HOUR_MS = 15 * 60_000

/** The minutes of a day, the end of a range that runs past midnight. */
const END_OF_DAY = 24 * 60

export type ZoneMath = {
  /**
   * The next digest of a frequency, strictly after `now`: hourly at the
   * next full hour of the person's clock, daily at `schedule.time`, weekly
   * at that time on `schedule.weekday`, in `zone`.
   */
  nextDigestAt(
    frequency: 'hourly' | 'daily' | 'weekly',
    schedule: { time: string; weekday: InboxWeekday },
    zone: string,
    now: Date
  ): Date
  /**
   * Whether `at` falls in the hours on the person's clock: today's ranges
   * plus the tail of yesterday's ranges that run past midnight. A start is
   * in, an end is out.
   */
  withinHours(days: HoursDays, zone: string, at: Date): boolean
  /**
   * `at` when it falls in the hours, else the first instant after it that
   * `withinHours` accepts (a range start, or a daylight-saving jump into a
   * range), looking 8 days ahead; `null` when the week has no range.
   */
  nextHoursStart(days: HoursDays, zone: string, at: Date): Date | null
  /**
   * When notifications reach the person again: `at` when nothing silences
   * them, else the end of the pause (when it is still ahead), moved to the
   * next hours. Hours with no range hold nothing (fail open).
   */
  quietEndsAt(
    state: { pausedUntil: Date | null; hours: HoursDays | null },
    zone: string,
    at: Date
  ): Date
}

export function createZoneMath(luxon: LuxonModule): ZoneMath {
  const { DateTime } = luxon

  /** `at` on the clock of `zone`; an unknown zone throws, for the caller to fail open. */
  function local(zone: string, at: Date): DateTime {
    const time = DateTime.fromJSDate(at, { zone })
    if (!time.isValid) {
      throw new Error(`adonis-inertia-notifications: unknown time zone ${JSON.stringify(zone)}`)
    }
    return time
  }

  /** The calendar date `offset` days after `time`'s, free of any zone. */
  function dateAfter(time: DateTime, offset: number) {
    const date = DateTime.utc(time.year, time.month, time.day).plus({ days: offset })
    return { year: date.year, month: date.month, day: date.day, weekday: date.weekday }
  }

  /** The zone's offset at an instant, in minutes. */
  const offsetAt = (zone: string, ms: number) => DateTime.fromMillis(ms, { zone }).offset

  /**
   * A wall-clock time of a date in `zone`, as an instant, by one rule that
   * never reads a clock (C-1 of the Task 2 review: Luxon's `fromObject`
   * picks a repeated time by the zone's offset at its own current time).
   * The candidates are the time under the zone's offsets a day before and
   * a day after; of those that show this wall clock, the later one (a
   * repeated time is the second). None does in a spring gap: the time
   * moves forward by the gap (`02:30` becomes `03:30`).
   */
  function wallClock(
    zone: string,
    date: { year: number; month: number; day: number },
    minutes: number
  ): number {
    const found = occurrences(zone, date, minutes)
    if (found.length > 0) return found[found.length - 1]
    const asUtc = Date.UTC(
      date.year,
      date.month - 1,
      date.day,
      Math.floor(minutes / 60),
      minutes % 60
    )
    const offsets = [-1, 1].map((days) => offsetAt(zone, asUtc + days * 86_400_000))
    return asUtc - Math.min(...offsets) * 60_000
  }

  const weekdayOf = (isoWeekday: number): InboxWeekday => WEEKDAYS[isoWeekday - 1]

  function nextDigestAt(
    frequency: 'hourly' | 'daily' | 'weekly',
    schedule: { time: string; weekday: InboxWeekday },
    zone: string,
    now: Date
  ): Date {
    const clock = local(zone, now)
    if (frequency === 'hourly') {
      // The next quarter hour of UTC whose local minute is 0: right across
      // every offset (Kathmandu's :45, Lord Howe's half-hour DST) and both
      // repeated hours of a fall back.
      let candidate = Math.floor(now.getTime() / QUARTER_HOUR_MS) * QUARTER_HOUR_MS
      for (let step = 0; step < 16; step++) {
        candidate += QUARTER_HOUR_MS
        const time = DateTime.fromMillis(candidate, { zone })
        if (time.minute === 0) return new Date(candidate)
      }
      return clock.startOf('hour').plus({ hours: 1 }).toJSDate()
    }
    const minutes = Number(schedule.time.slice(0, 2)) * 60 + Number(schedule.time.slice(3, 5))
    for (let offset = 0; offset <= DAYS_TO_LOOK_AHEAD; offset++) {
      const date = dateAfter(clock, offset)
      if (frequency === 'weekly' && weekdayOf(date.weekday) !== schedule.weekday) continue
      const candidate = wallClock(zone, date, minutes)
      if (candidate > now.getTime()) return new Date(candidate)
    }
    // Unreachable: a week holds every weekday, each with the time ahead.
    throw new Error('adonis-inertia-notifications: no digest time in the next 8 days')
  }

  function withinHours(days: HoursDays, zone: string, when: Date): boolean {
    const clock = local(zone, when)
    const minute = clock.hour * 60 + clock.minute
    const today = weekdayOf(clock.weekday)
    const yesterday = weekdayOf(((clock.weekday + 5) % 7) + 1)
    for (const text of days[yesterday] ?? []) {
      const range = parseRange(text)
      if (range !== null && range.end <= range.start && minute < range.end) return true
    }
    for (const text of days[today] ?? []) {
      const range = parseRange(text)
      if (range === null) continue
      const end = range.end <= range.start ? END_OF_DAY : range.end
      if (minute >= range.start && minute < end) return true
    }
    return false
  }

  /**
   * Every instant that shows a wall-clock time of a date in `zone`: none
   * in a spring gap, two in a repeated hour (earlier first), else one.
   */
  function occurrences(
    zone: string,
    date: { year: number; month: number; day: number },
    minutes: number
  ): number[] {
    const hour = Math.floor(minutes / 60)
    const minute = minutes % 60
    const asUtc = Date.UTC(date.year, date.month - 1, date.day, hour, minute)
    const found = new Set<number>()
    for (const days of [-1, 1]) {
      const candidate = asUtc - offsetAt(zone, asUtc + days * 86_400_000) * 60_000
      const shown = DateTime.fromMillis(candidate, { zone })
      if (
        shown.year === date.year &&
        shown.month === date.month &&
        shown.day === date.day &&
        shown.hour === hour &&
        shown.minute === minute
      ) {
        found.add(candidate)
      }
    }
    return [...found].sort((a, b) => a - b)
  }

  /** The instants in `[from, to)` where the zone's offset changes (one a day at most). */
  function transitions(zone: string, from: number, to: number): number[] {
    const found: number[] = []
    for (let day = from; day < to; day += 86_400_000) {
      let low = day
      let high = Math.min(day + 86_400_000, to)
      if (offsetAt(zone, low) === offsetAt(zone, high)) continue
      // The first millisecond of the new offset.
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2)
        if (offsetAt(zone, middle) === offsetAt(zone, low)) low = middle
        else high = middle
      }
      found.push(high)
    }
    return found
  }

  /**
   * The first instant after `when` that `withinHours` accepts (I-1 of the
   * Task 2 review). The hours can only open where the local clock reaches
   * a range start (each real occurrence of it) or jumps (a daylight-saving
   * transition: into a range whose start the gap skipped, or back into a
   * range as the clock falls back), so those are the candidates, checked
   * in order with `withinHours`.
   */
  function nextHoursStart(days: HoursDays, zone: string, when: Date): Date | null {
    if (withinHours(days, zone, when)) return new Date(when.getTime())
    if (WEEKDAYS.every((day) => (days[day] ?? []).every((text) => parseRange(text) === null))) {
      return null
    }
    const clock = local(zone, when)
    const from = when.getTime()
    const candidates = new Set<number>()
    for (let offset = 0; offset <= DAYS_TO_LOOK_AHEAD; offset++) {
      const date = dateAfter(clock, offset)
      for (const text of days[weekdayOf(date.weekday)] ?? []) {
        const range = parseRange(text)
        if (range === null) continue
        for (const start of occurrences(zone, date, range.start)) candidates.add(start)
      }
    }
    const horizon = from + (DAYS_TO_LOOK_AHEAD + 1) * 86_400_000
    for (const instant of transitions(zone, from, horizon)) candidates.add(instant)
    for (const instant of [...candidates].sort((a, b) => a - b)) {
      if (instant > from && withinHours(days, zone, new Date(instant))) return new Date(instant)
    }
    return null
  }

  function quietEndsAt(
    state: { pausedUntil: Date | null; hours: HoursDays | null },
    zone: string,
    when: Date
  ): Date {
    const paused = state.pausedUntil !== null && state.pausedUntil.getTime() > when.getTime()
    const from = paused ? state.pausedUntil! : when
    if (state.hours === null) return new Date(from.getTime())
    return nextHoursStart(state.hours, zone, from) ?? new Date(from.getTime())
  }

  return { nextDigestAt, withinHours, nextHoursStart, quietEndsAt }
}
