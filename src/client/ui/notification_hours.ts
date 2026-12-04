// Adapted from inertiaui/notifications (js/preferences.ts: `weekdayName`, `rangeTimes`, `isOnlyDayWithHours`, `rangeForDay`, `nextRange`, `notificationHoursDays`, `editNotificationHours`; react/src/NotificationPreferences.tsx), MIT, © Protone Media B.V.
//
// Framework-free logic of the notification hours editor: what each day
// shows, and the edits as pure functions that return the next week. The
// rules are the server's (`HH:MM-HH:MM` in 24 h, at most 4 ranges a day,
// a range that ends at or before its start runs past midnight,
// `00:00-00:00` is the whole day, a week with no range is refused only
// while the hours are on). No DOM, no zone read: safe on the server.

import {
  INBOX_WEEKDAYS,
  MAX_HOURS_RANGES,
  isHoursRange,
  weekHasHours,
  type PreferencesInvalid,
  type PreferencesProblem,
} from '../core/preferences_store.js'
import type { InboxNotificationHours, InboxWeekday } from '../../wire.js'
import {
  formatTranslation,
  trans,
  type TranslationKey,
  type TranslationParams,
  type TranslationValue,
} from './translations.js'

/** The ranges of each day, as the hours hold them. */
export type HoursDays = Record<InboxWeekday, string[]>

/** Texts of the notification hours editor, in place of the `inbox_preferences_hours*` translations. */
export interface NotificationHoursLabels {
  /** The editor's heading, and its switch's name. */
  title?: TranslationValue
  description?: TranslationValue
  /** The names of a range's two time fields. */
  start?: TranslationValue
  end?: TranslationValue
  /** A day's switch: `{day}`, the weekday's name. */
  day?: TranslationValue
  /** A day without hours. */
  off?: TranslationValue
  /** The add button, and its accessible name (`{day}`). */
  add?: TranslationValue
  addLabel?: TranslationValue
  /** The remove button, and its accessible name (`{start}`, `{end}`, `{day}`). */
  remove?: TranslationValue
  removeLabel?: TranslationValue
  /** The end of `00:00-00:00`. */
  allDay?: TranslationValue
  /** The end of a range past midnight: `{time}`. */
  nextDay?: TranslationValue
  /** A malformed range. */
  invalidRange?: TranslationValue
  /** More than 4 ranges in a day: `{max}`. */
  tooMany?: TranslationValue
  /** A week without a range while the hours are on. */
  emptyWeek?: TranslationValue
  /** Any other refusal of the hours by the server. */
  notSaved?: TranslationValue
  /** Why the last day with hours cannot turn off, nor its last range go. */
  lastDay?: TranslationValue
  /** Why a range cannot be added: no hour-long range fits before midnight. */
  noRoom?: TranslationValue
  /** A range's time fields' names: `{day}`, `{number}` (from 1). */
  startLabel?: TranslationValue
  endLabel?: TranslationValue
  /** The zone the hours run in: `{zone}`. */
  zone?: TranslationValue
  /** The server refused the browser's zone (the hours were saved without it). */
  zoneRefused?: TranslationValue
  /** The description in an app without digests, where emails do not wait. */
  descriptionNoDigests?: TranslationValue
  /** While the hours are off: the days below apply only once they are on. */
  offNote?: TranslationValue
  /** The standalone editor's table could not be loaded. */
  loadFailed?: TranslationValue
  /** Its button that loads it again. */
  retry?: TranslationValue
}

/** The translation key of each notification hours label. */
export const NOTIFICATION_HOURS_LABEL_KEYS = {
  title: 'inbox_preferences_hours',
  description: 'inbox_preferences_hours_description',
  start: 'inbox_preferences_hours_start',
  end: 'inbox_preferences_hours_end',
  day: 'inbox_preferences_hours_day',
  off: 'inbox_preferences_hours_off',
  add: 'inbox_preferences_hours_add',
  addLabel: 'inbox_preferences_hours_add_label',
  remove: 'inbox_preferences_hours_remove',
  removeLabel: 'inbox_preferences_hours_remove_label',
  allDay: 'inbox_preferences_hours_all_day',
  nextDay: 'inbox_preferences_hours_next_day',
  invalidRange: 'inbox_preferences_hours_invalid',
  tooMany: 'inbox_preferences_hours_too_many',
  emptyWeek: 'inbox_preferences_hours_empty_week',
  notSaved: 'inbox_preferences_hours_not_saved',
  lastDay: 'inbox_preferences_hours_last_day',
  noRoom: 'inbox_preferences_hours_no_room',
  startLabel: 'inbox_preferences_hours_start_label',
  endLabel: 'inbox_preferences_hours_end_label',
  zone: 'inbox_preferences_hours_zone',
  zoneRefused: 'inbox_preferences_hours_zone_refused',
  descriptionNoDigests: 'inbox_preferences_hours_description_no_digests',
  offNote: 'inbox_preferences_hours_off_note',
  loadFailed: 'inbox_preferences_hours_load_failed',
  retry: 'inbox_preferences_retry',
} as const satisfies Record<keyof NotificationHoursLabels, TranslationKey>

/** The text of a notification hours label: the one given, else the translation. */
export function notificationHoursLabel(
  labels: NotificationHoursLabels | undefined,
  name: keyof NotificationHoursLabels,
  params: TranslationParams = {}
): string {
  const given = labels?.[name]
  return given === undefined
    ? trans(NOTIFICATION_HOURS_LABEL_KEYS[name], params)
    : formatTranslation(given, params)
}

/** The name of a weekday in the locale, such as "Monday" or "segunda-feira". */
export const weekdayName = (day: InboxWeekday, locale?: string): string =>
  // 1 January 2024 was a Monday.
  new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(
    Date.UTC(2024, 0, 1 + INBOX_WEEKDAYS.indexOf(day))
  )

/** The start and end of a range, such as `['09:00', '17:00']`. */
const rangeTimes = (range: string): [start: string, end: string] => {
  const [start = '', end = ''] = range.split('-')
  return [start, end]
}

const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))

const timeOf = (minutes: number): string =>
  [Math.floor(minutes / 60) % 24, minutes % 60]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')

/** What is wrong with a day's ranges, as the server would say; `null` when nothing. */
export function dayProblem(
  ranges: readonly string[]
): Extract<PreferencesProblem, 'range' | 'tooMany'> | null {
  if (!ranges.every(isHoursRange)) return 'range'
  return ranges.length > MAX_HOURS_RANGES ? 'tooMany' : null
}

/** The day is the only one with hours: it cannot lose its last range. */
const onlyDayWithHours = (
  days: Readonly<Record<InboxWeekday, readonly string[]>>,
  day: InboxWeekday
): boolean =>
  days[day].length > 0 && INBOX_WEEKDAYS.every((other) => other === day || days[other].length === 0)

/** The range a day gets when turned on: the first range of the nearest day before it with hours, or 09:00-17:00. */
function rangeForDay(days: HoursDays, day: InboxWeekday): string {
  const index = INBOX_WEEKDAYS.indexOf(day)
  for (let back = 1; back < INBOX_WEEKDAYS.length; back++) {
    const [range] =
      days[INBOX_WEEKDAYS[(index + INBOX_WEEKDAYS.length - back) % INBOX_WEEKDAYS.length]]
    if (range !== undefined) return range
  }
  return '09:00-17:00'
}

/**
 * The range that adding one gives: an hour long, an hour after the day's
 * latest range ends; `undefined` without room before midnight (after a
 * range past midnight, among others) or with a malformed range.
 */
function nextRange(ranges: readonly string[]): string | undefined {
  if (!ranges.every(isHoursRange)) return undefined
  const spans = ranges.map((range) => rangeTimes(range).map(minutesOf))
  if (spans.length === 0 || spans.some(([start, end]) => end <= start)) return undefined
  const end = Math.max(...spans.map(([, until]) => until))
  return end + 120 <= 24 * 60 ? `${timeOf(end + 60)}-${timeOf(end + 120)}` : undefined
}

const withDay = (days: HoursDays, day: InboxWeekday, ranges: string[]): HoursDays => ({
  ...days,
  [day]: ranges,
})

/**
 * Turns a day on (with the nearest earlier day's first range, wrapping
 * from Monday to Sunday, or 09:00-17:00) or off. The last day with hours
 * does not turn off: the same `days` come back.
 */
export function toggleDay(days: HoursDays, day: InboxWeekday): HoursDays {
  if (days[day].length === 0) return withDay(days, day, [rangeForDay(days, day)])
  return onlyDayWithHours(days, day) ? days : withDay(days, day, [])
}

/**
 * Adds a range to a day: one an hour after its latest (a day without
 * hours is turned on). The same `days` come back at 4 ranges, or without
 * room before midnight.
 */
export function addRange(days: HoursDays, day: InboxWeekday): HoursDays {
  const ranges = days[day]
  if (ranges.length === 0) return toggleDay(days, day)
  if (ranges.length >= MAX_HOURS_RANGES) return days
  const range = nextRange(ranges)
  return range === undefined ? days : withDay(days, day, [...ranges, range])
}

/** Removes a range; the week's last range stays (the same `days` come back). */
export function removeRange(days: HoursDays, day: InboxWeekday, index: number): HoursDays {
  const ranges = days[day]
  if (index < 0 || index >= ranges.length) return days
  if (ranges.length === 1 && onlyDayWithHours(days, day)) return days
  return withDay(
    days,
    day,
    ranges.filter((_, position) => position !== index)
  )
}

/**
 * Changes the start or the end of a range, keeping the order shown (the
 * store sorts what it saves). An emptied field makes a malformed range
 * (`dayProblem` says `range`), which the store does not send.
 */
export function setRange(
  days: HoursDays,
  day: InboxWeekday,
  index: number,
  times: { start?: string; end?: string }
): HoursDays {
  const ranges = days[day]
  if (index < 0 || index >= ranges.length) return days
  const [start, end] = rangeTimes(ranges[index])
  const range = `${times.start ?? start}-${times.end ?? end}`
  return withDay(
    days,
    day,
    ranges.map((other, position) => (position === index ? range : other))
  )
}

/** A range as a day shows it. */
export interface HoursRangeView {
  start: string
  end: string
  /** It ends at or before it starts: it ends the next day. */
  overnight: boolean
  /** `00:00-00:00`. */
  wholeDay: boolean
  /** The end as text: the time, "02:00 the next day", or "All day". */
  endText: string
  /** Not the week's last range. */
  canRemove: boolean
  /** Such as "Remove 09:00 to 17:00 on Monday". */
  removeLabel: string
  /**
   * `<day>-<index>`: unique in the editor, for keys and element ids. The
   * index is the place shown, and the store sorts what it saves: an editor
   * that keeps focus in a range while saving keeps its own order meanwhile.
   */
  id: string
  /** The time fields' names, such as "Monday, range 2: from". */
  startLabel: string
  endLabel: string
}

/** A day of the editor. */
export interface HoursDayView {
  day: InboxWeekday
  /** The weekday's name in the locale. */
  name: string
  /** The day has hours. */
  on: boolean
  /** Its switch's name, such as "Notification hours on Monday". */
  label: string
  /** Not the last day with hours (that one's switch is disabled). */
  canTurnOff: boolean
  /** Why its switch does nothing (the last day with hours: `lastDay`); `null` while it can turn off or on. */
  turnOffReason: string | null
  ranges: HoursRangeView[]
  /** A range can be added: fewer than 4, and room before midnight. */
  canAdd: boolean
  /**
   * Why a day with hours cannot add one: 4 ranges (`tooMany`), no room
   * before midnight (`noRoom`), or a range being typed (`invalidRange`);
   * `null` while it can, and for a day without hours (its switch turns it on).
   */
  addReason: string | null
  addLabel: string
  /** "Notifications wait all day" for a day without hours; `null` otherwise. */
  off: string | null
  /** What is wrong with the day: its own ranges, else the server's refusal of it. */
  error: string | null
}

export interface HoursView {
  enabled: boolean
  title: string
  description: string
  /** The time fields' names, and the buttons' texts. */
  start: string
  end: string
  add: string
  remove: string
  /** The hours can be turned on: they are, or the week has a range. */
  canEnable: boolean
  /** Why they cannot (`emptyWeek`); `null` while they can. */
  enableReason: string | null
  /** The editor's error: an empty week while on, else the server's refusal of the hours. */
  error: string | null
  /** "Times in America/Sao_Paulo": the zone the hours run in (the app's hook, else the one saved); `null` while none is (or an older server). */
  zone: string | null
  /** The server refused the browser's zone, and saved the hours without it; else `null`. */
  zoneError: string | null
  /** While the hours are off: the days below apply once they are on; `null` while on. */
  offNote: string | null
  /** Monday first. */
  days: HoursDayView[]
}

/**
 * What the editor's texts depend on: its labels and locale, the store's
 * refusals, and what of the preferences answer matters.
 */
export interface HoursViewOptions {
  /** Texts, in place of the `inbox_preferences_hours*` translations. */
  labels?: NotificationHoursLabels
  /** The language of the weekday names. */
  locale?: string
  /**
   * The store state's `invalid`: the server's refusals, by day or for the
   * editor, and of the browser's zone (`timezone`).
   */
  invalid?: Readonly<Record<string, PreferencesInvalid>>
  /** The answer's `timezone`: the zone the hours run in, `null` while none is known. */
  timezone?: string | null
  /** The app has digests (the answer has `frequencies`): emails wait outside the hours. */
  digests?: boolean
  /**
   * The week as saved (the store's), when the hours shown carry ranges
   * being typed: what the store judges a change by, so "the last day with
   * hours" and "can turn on" are judged on it too. The hours shown otherwise.
   */
  saved?: Readonly<Record<InboxWeekday, readonly string[]>>
}

/**
 * What the notification hours editor shows, for the hours (the store's,
 * or a draft being typed); see {@link HoursViewOptions}.
 */
export function hoursView(
  hours: InboxNotificationHours,
  options: HoursViewOptions = {}
): HoursView {
  const { labels, locale, invalid } = options
  const context = options
  const t = (name: keyof NotificationHoursLabels, params?: TranslationParams) =>
    notificationHoursLabel(labels, name, params)
  const problemText = (problem: PreferencesProblem): string =>
    problem === 'range'
      ? t('invalidRange')
      : problem === 'tooMany'
        ? t('tooMany', { max: MAX_HOURS_RANGES })
        : problem === 'emptyWeek'
          ? t('emptyWeek')
          : t('notSaved')
  const days = hours.days
  const judged = context.saved ?? days
  const hasHours = weekHasHours(judged)
  const editorProblem: PreferencesProblem | null =
    hours.enabled && !hasHours ? 'emptyWeek' : (invalid?.hours?.problem ?? null)
  return {
    enabled: hours.enabled,
    title: t('title'),
    description: t(context.digests ? 'description' : 'descriptionNoDigests'),
    start: t('start'),
    end: t('end'),
    add: t('add'),
    remove: t('remove'),
    canEnable: hours.enabled || hasHours,
    enableReason: hours.enabled || hasHours ? null : t('emptyWeek'),
    error: editorProblem === null ? null : problemText(editorProblem),
    zone: typeof context.timezone === 'string' ? t('zone', { zone: context.timezone }) : null,
    zoneError: invalid?.timezone === undefined ? null : t('zoneRefused'),
    offNote: hours.enabled ? null : t('offNote'),
    days: INBOX_WEEKDAYS.map((day): HoursDayView => {
      const name = weekdayName(day, locale)
      const ranges = days[day] ?? []
      const only = onlyDayWithHours(judged, day)
      const problem = dayProblem(ranges) ?? invalid?.[`hours:${day}`]?.problem ?? null
      const canAdd =
        ranges.length > 0 && ranges.length < MAX_HOURS_RANGES && nextRange(ranges) !== undefined
      return {
        day,
        name,
        on: ranges.length > 0,
        label: t('day', { day: name }),
        canTurnOff: !only,
        turnOffReason: only ? t('lastDay') : null,
        ranges: ranges.map((range, index): HoursRangeView => {
          const [start, end] = rangeTimes(range)
          const valid = isHoursRange(range)
          const wholeDay = start === '00:00' && end === '00:00'
          const overnight = valid && !wholeDay && minutesOf(end) <= minutesOf(start)
          const canRemove = !(only && ranges.length === 1)
          return {
            start,
            end,
            overnight,
            wholeDay,
            endText: wholeDay ? t('allDay') : overnight ? t('nextDay', { time: end }) : end,
            canRemove,
            removeLabel: t('removeLabel', { start, end, day: name }),
            id: `${day}-${index}`,
            startLabel: t('startLabel', { day: name, number: index + 1 }),
            endLabel: t('endLabel', { day: name, number: index + 1 }),
          }
        }),
        canAdd,
        addReason:
          canAdd || ranges.length === 0
            ? null
            : ranges.length >= MAX_HOURS_RANGES
              ? t('tooMany', { max: MAX_HOURS_RANGES })
              : ranges.every(isHoursRange)
                ? t('noRoom')
                : t('invalidRange'),
        addLabel: t('addLabel', { day: name }),
        off: ranges.length === 0 ? t('off') : null,
        error: problem === null ? null : problemText(problem),
      }
    }),
  }
}
