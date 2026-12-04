/**
 * Notification hours without luxon (decision 18 of Stage 6): reading a
 * range, filling and checking a week, and checking a time zone. The
 * clock math over them is in `zone_math.ts`.
 *
 * Adapted from inertiaui/notifications (`src/NotificationHours.php`), MIT.
 */
import {
  DEFAULT_HOURS_RANGES,
  HOURS_RANGE,
  WEEKDAYS,
  hoursWeekProblems,
  isTimeZone,
} from '../define_config.js'
import type { InboxWeekday } from '../wire.js'

/** A week of notification hours: `HH:MM-HH:MM` ranges by weekday. */
export type HoursDays = Record<InboxWeekday, string[]>

/**
 * The notification hours a person starts from: `07:00-22:00` every day.
 * Frozen: copy it (`normalizeDays`) before changing a day.
 */
export const DEFAULT_HOURS: HoursDays = Object.freeze(
  Object.fromEntries(WEEKDAYS.map((day) => [day, Object.freeze([...DEFAULT_HOURS_RANGES])]))
) as unknown as HoursDays

/**
 * A range in minutes of the day, `null` unless it is `HH:MM-HH:MM` in
 * 24 h. The end is as written: an end at or before the start runs past
 * midnight, and `00:00-00:00` is the whole day.
 */
export function parseRange(range: string): { start: number; end: number } | null {
  if (!HOURS_RANGE.test(range)) return null
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
  return { start: minutes(range.slice(0, 5)), end: minutes(range.slice(6, 11)) }
}

/**
 * A full week: each day `days` gives replaces that day of `base`, its
 * ranges sorted by start (as the reference saves them); the others keep
 * `base`. Unknown keys are dropped, so check the input first with
 * `validateDays({ ...base, ...days })`. Always a copy.
 */
export function normalizeDays(days: Partial<HoursDays>, base: HoursDays): HoursDays {
  const week = {} as HoursDays
  for (const day of WEEKDAYS) {
    const given = days[day]
    week[day] = given === undefined ? [...base[day]] : [...given].sort()
  }
  return week
}

/**
 * What is wrong with a week of notification hours, or `null`: an object
 * of known days, each a list of up to 4 `HH:MM-HH:MM` ranges, with at
 * least one range in the week. A missing day counts as a day without
 * hours, so pass the whole week (`{ ...current, ...change }`). The same
 * messages as the config's.
 */
export function validateDays(days: unknown): string | null {
  return hoursWeekProblems(days, []).problems[0] ?? null
}

/**
 * Whether a zone is one a person can live in (decision 5): an IANA name
 * the runtime's `Intl` knows, `UTC` in any case included, and never a
 * fixed offset such as `+03:00`, which has no daylight saving.
 */
export function isValidZone(zone: string): boolean {
  return isTimeZone(zone)
}
