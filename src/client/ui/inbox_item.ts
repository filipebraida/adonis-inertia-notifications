// Adapted from inertiaui/notifications (js/inbox.ts, js/notificationCenter.ts), MIT, © Protone
// Media B.V.
// Framework-free, DOM-free helpers for rendering an inbox item: controls,
// times, snooze times, actors, initials and groups.

import type { InboxActor, InboxItem } from '../../wire.js'
import { isSnoozed, type InboxFilter } from '../core/inbox_reducers.js'
import type { InboxApi } from '../core/inbox_store.js'
import {
  registerDefaults,
  formatTranslation,
  trans,
  type TranslationKey,
  type TranslationParams,
  type TranslationValue,
} from './translations.js'
import { INBOX_TRANSLATIONS } from './translations/inbox.js'

/**
 * A control of an item, named as the server names it in `allowedActions`.
 * `delete` runs the client's `remove()`, `snooze` needs a time and `mute`
 * the item (see `runItemControl`).
 */
export type ItemControl =
  'read' | 'unread' | 'snooze' | 'unsnooze' | 'mute' | 'unmute' | 'archive' | 'unarchive' | 'delete'

/** A control of the selection bar: every item control but mute, which is the thread's. */
export type BatchControl = Exclude<ItemControl, 'mute' | 'unmute'>

/** The controls an item offers: each toggle names the change it would make, or `null`. */
export interface ItemControls {
  /** `read` for an unread item, `unread` for a read one; `null` when the server does not allow it. */
  read: 'read' | 'unread' | null
  /** `unsnooze` in the Snoozed view or while snoozed, else `snooze`; `null` when archived or not allowed. */
  snooze: 'snooze' | 'unsnooze' | null
  /** `mute`/`unmute` for an item with a `group`; `null` without one or when not allowed. */
  mute: 'mute' | 'unmute' | null
  /** `archive` outside the archive, `unarchive` in it; `null` when the server does not allow it. */
  archive: 'archive' | 'unarchive' | null
  delete: boolean
}

/** Where an item shows, for `itemControls`. */
export interface ItemControlsOptions {
  /** The filter of the list it shows in: in the Snoozed list, snooze becomes unsnooze. */
  filter?: InboxFilter
  /** The list's minute clock, to tell whether the item is snoozed. */
  now: Date
}

/** Which controls an item shows, from the inbox's `allowedActions` and the item's state. */
export function itemControls(
  item: Pick<InboxItem, 'readAt' | 'archivedAt' | 'snoozedUntil' | 'group' | 'muted'> &
    Partial<Pick<InboxItem, 'announcement'>>,
  allowedActions: readonly string[],
  options: ItemControlsOptions
): ItemControls {
  const allows = (action: ItemControl) => allowedActions.includes(action)
  const read = item.readAt === null ? 'read' : 'unread'
  const archive = item.archivedAt === null ? 'archive' : 'unarchive'
  const snooze =
    item.archivedAt !== null
      ? null
      : options.filter === 'snoozed' || isSnoozed(item, options.now)
        ? 'unsnooze'
        : 'snooze'
  // An announcement has no thread to mute.
  const mute =
    item.group === null || item.announcement === true ? null : item.muted ? 'unmute' : 'mute'
  return {
    read: allows(read) ? read : null,
    snooze: snooze !== null && allows(snooze) ? snooze : null,
    mute: mute !== null && allows(mute) ? mute : null,
    archive: allows(archive) ? archive : null,
    delete: allows('delete'),
  }
}

/** The inbox methods the controls call. */
export type ItemControlActions = Pick<
  InboxApi,
  'read' | 'unread' | 'archive' | 'unarchive' | 'remove' | 'snooze' | 'unsnooze' | 'mute' | 'unmute'
>

/**
 * Runs a control on an item, given by id or itself. Maps the server's
 * `delete` to the client's `remove()`. `snooze` needs `until` and
 * `mute`/`unmute` need the item itself; without them it rejects with a
 * `TypeError` before any request.
 */
export function runItemControl(
  actions: ItemControlActions,
  control: ItemControl,
  item: string | InboxItem,
  until?: Date
): Promise<void> {
  const id = typeof item === 'string' ? item : item.id
  switch (control) {
    case 'delete':
      return actions.remove(id)
    case 'snooze':
      return until === undefined
        ? Promise.reject(new TypeError('runItemControl: snooze needs a time (`until`)'))
        : actions.snooze(id, until)
    case 'mute':
    case 'unmute':
      return typeof item === 'string'
        ? Promise.reject(new TypeError(`runItemControl: ${control} needs the item, not its id`))
        : actions[control](item)
    default:
      return actions[control](id)
  }
}

/** A group of items in a list, keyed by `group:` and the group key, or by the item's id. */
export interface InboxGroup {
  /** The same while the group's items change, for React keys. */
  key: string
  /** The first (newest) item of the group, which shows. */
  item: InboxItem
  /** The others, in list order, behind the "Show N more" toggle. */
  others: InboxItem[]
}

/** Groups items by `group` key at the place of the first (newest) one. Items without a key, or all items when `group` is false, stay alone. */
export function groupItems(items: readonly InboxItem[], group = true): InboxGroup[] {
  const groups: InboxGroup[] = []
  const byKey = new Map<string, InboxGroup>()
  for (const item of items) {
    const groupKey = group ? item.group : null
    const existing = groupKey === null ? undefined : byKey.get(groupKey)
    if (existing) {
      existing.others.push(item)
      continue
    }
    const created = { key: groupKey === null ? item.id : `group:${groupKey}`, item, others: [] }
    groups.push(created)
    if (groupKey !== null) byKey.set(groupKey, created)
  }
  return groups
}

const UNITS: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
]

/** Cached formatters, as a list formats every row each minute. A locale `Intl` rejects falls back to the default. */
const formatters = new Map<string, Intl.RelativeTimeFormat | Intl.DateTimeFormat>()

function formatter<T extends Intl.RelativeTimeFormat | Intl.DateTimeFormat>(
  kind: string,
  locale: string | undefined,
  create: (locale: string | undefined) => T
): T {
  const key = `${kind}:${locale ?? ''}`
  let cached = formatters.get(key) as T | undefined
  if (!cached) {
    try {
      cached = create(locale)
    } catch {
      cached = create(undefined)
    }
    formatters.set(key, cached)
  }
  return cached
}

/**
 * A time relative to `now`, such as "5 minutes ago", in the locale (the
 * browser's when undefined). Under a minute or ahead of `now`, it is `justNow`.
 * Days count by the calendar of `timeZone` (the zone in effect when undefined
 * or unknown): "yesterday" is the day before today there. An unreadable date
 * is `''`.
 */
export function relativeTime(
  iso: string,
  now: number,
  locale: string | undefined,
  justNow: string,
  timeZone?: string
): string {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return ''
  const seconds = (time - now) / 1000
  if (seconds > 0) return justNow
  const format = formatter(
    'relative',
    locale,
    (tag) => new Intl.RelativeTimeFormat(tag, { numeric: 'auto' })
  )
  for (const [index, [unit, size]] of UNITS.entries()) {
    if (-seconds < size) continue
    const count = Math.round(-seconds / size)
    // 59.7 minutes round to 60: read as the next unit, "1 hour ago".
    const larger = UNITS[index - 1]
    const [amount, shown] = larger && count * size >= larger[1] ? [1, larger[0]] : [count, unit]
    if (shown !== 'day') return format.format(-amount, shown)
    const zone = timeZone === undefined ? undefined : knownZone(timeZone)
    const days = Math.round(
      (calendarDay(new Date(now), zone).time - calendarDay(new Date(time), zone).time) / 86_400_000
    )
    if (days >= 7) return format.format(-1, 'week')
    if (days >= 1) return format.format(-days, 'day')
    return format.format(-Math.round(-seconds / 3600), 'hour')
  }
  return justNow
}

/** The full date and time, in `timeZone` when `Intl` knows it, else the zone in effect. An unreadable date is `''`. */
export function absoluteTime(iso: string, locale: string | undefined, timeZone?: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const zone = timeZone === undefined ? undefined : knownZone(timeZone)
  if (zone !== undefined) {
    return formatter(
      `absolute:${zone}`,
      locale,
      (tag) =>
        new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone })
    ).format(date)
  }
  // A formatter keeps its zone, so cache by the offset in effect at that date.
  return formatter(
    `absolute@${date.getTimezoneOffset()}`,
    locale,
    (tag) => new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeStyle: 'short' })
  ).format(date)
}

/** Up to two initials of a name, for an actor without an avatar. */
export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]?.toLocaleUpperCase() ?? '')
    .join('')
}

/** Texts of an item and its group, in place of the `inbox_*` translations. Each is a string with `{placeholders}` or a function of the parameters. */
export interface InboxItemLabels {
  /** A control's accessible name (`inbox_item_control`): `{action}` is the control's text, `{title}` the item's. */
  itemControl?: TranslationValue
  markAsRead?: TranslationValue
  markAsUnread?: TranslationValue
  archive?: TranslationValue
  unarchive?: TranslationValue
  delete?: TranslationValue
  /** The selection checkbox's accessible name; `{title}`. */
  select?: TranslationValue
  /** Read before the title of an unread item. */
  unreadState?: TranslationValue
  /** The relative time under a minute. */
  justNow?: TranslationValue
  /** A completed item's text when its result has none. */
  resultDone?: TranslationValue
  /** The group toggle; `{count}` is the number of hidden items. */
  showMore?: TranslationValue
  showLess?: TranslationValue
  snooze?: TranslationValue
  unsnooze?: TranslationValue
  /** The accessible name of the group of snooze times. */
  snoozeUntil?: TranslationValue
  /** The line of a snoozed item in place of its relative time; `{time}` (`snoozeTime`). */
  snoozedUntil?: TranslationValue
  /** The built-in snooze times (`snoozeOptions`). */
  snoozeLaterToday?: TranslationValue
  snoozeTomorrow?: TranslationValue
  snoozeNextWeek?: TranslationValue
  /** Announced when the snooze times are counted again at a click and replaced by fresh ones. */
  snoozeTimesUpdated?: TranslationValue
  mute?: TranslationValue
  unmute?: TranslationValue
  /** The note of an item whose thread is muted. */
  muted?: TranslationValue
  /** Read by screen readers before the title of an announcement. */
  announcement?: TranslationValue
  /** The delete control of an announcement: it leaves this person's center only. */
  announcementRemove?: TranslationValue
  /** Two actors (`actorsText`): `{name}` the newest one's, `{other}` the other's. */
  actorsAndOther?: TranslationValue
  /** More actors: `{name}` the newest one's, `{count}` how many others. */
  actorsAndOthers?: TranslationValue
}

/** The translation key of each item label. */
export const ITEM_LABEL_KEYS = {
  itemControl: 'inbox_item_control',
  markAsRead: 'inbox_mark_as_read',
  markAsUnread: 'inbox_mark_as_unread',
  archive: 'inbox_archive',
  unarchive: 'inbox_unarchive',
  delete: 'inbox_delete',
  select: 'inbox_select',
  unreadState: 'inbox_unread_state',
  justNow: 'inbox_just_now',
  resultDone: 'inbox_result_done',
  showMore: 'inbox_show_more',
  showLess: 'inbox_show_less',
  snooze: 'inbox_snooze',
  unsnooze: 'inbox_unsnooze',
  snoozeUntil: 'inbox_snooze_until',
  snoozedUntil: 'inbox_snoozed_until',
  snoozeLaterToday: 'inbox_snooze_later_today',
  snoozeTomorrow: 'inbox_snooze_tomorrow',
  snoozeNextWeek: 'inbox_snooze_next_week',
  snoozeTimesUpdated: 'inbox_snooze_times_updated',
  mute: 'inbox_mute',
  unmute: 'inbox_unmute',
  muted: 'inbox_muted',
  announcement: 'inbox_announcement',
  announcementRemove: 'inbox_announcement_remove',
  actorsAndOther: 'inbox_actors_and_other',
  actorsAndOthers: 'inbox_actors_and_others',
} as const satisfies Record<keyof InboxItemLabels, TranslationKey>

/** The text of an item label: the one given, else the translation. */
export function itemLabel(
  labels: InboxItemLabels | undefined,
  name: keyof InboxItemLabels,
  params: TranslationParams = {}
): string {
  registerDefaults(INBOX_TRANSLATIONS)
  const given = labels?.[name]
  return given === undefined
    ? trans(ITEM_LABEL_KEYS[name], params)
    : formatTranslation(given, params)
}

/** The text of the control that makes a change, such as "Move to inbox". */
export function controlLabel(
  labels: InboxItemLabels | undefined,
  control: ItemControl,
  item?: Partial<Pick<InboxItem, 'announcement'>>
): string {
  // Deleting an announcement removes it from this person's center only.
  if (control === 'delete' && item?.announcement === true) {
    return itemLabel(labels, 'announcementRemove')
  }
  const names = {
    read: 'markAsRead',
    unread: 'markAsUnread',
    snooze: 'snooze',
    unsnooze: 'unsnooze',
    mute: 'mute',
    unmute: 'unmute',
    archive: 'archive',
    unarchive: 'unarchive',
    delete: 'delete',
  } as const satisfies Record<ItemControl, keyof InboxItemLabels>
  return itemLabel(labels, names[control])
}

/**
 * The batch controls of the selection bar for a filter, in order: read,
 * unread, snooze (unsnooze in Snoozed, none in the archive), archive
 * (unarchive in the archive) and delete, each only when `allowedActions`
 * names it. Mute is not a batch action.
 */
export function batchControls(
  filter: InboxFilter,
  allowedActions: readonly string[]
): BatchControl[] {
  const archive = filter === 'archived' ? 'unarchive' : 'archive'
  const snooze = filter === 'archived' ? [] : [filter === 'snoozed' ? 'unsnooze' : 'snooze']
  const order = ['read', 'unread', ...snooze, archive, 'delete'] as BatchControl[]
  return order.filter((control) => allowedActions.includes(control))
}

/** The inbox method the batch controls call. */
export type BatchControlActions = Pick<InboxApi, 'batch'>

/**
 * Runs a batch control on the ids. `snooze` needs `until`, else it rejects
 * with a `TypeError` before any request. Resolves with the ids the server took.
 */
export function runBatchControl(
  actions: BatchControlActions,
  control: BatchControl,
  ids: string[],
  until?: Date
): Promise<string[]> {
  if (control === 'snooze') {
    return until === undefined
      ? Promise.reject(new TypeError('runBatchControl: snooze needs a time (`until`)'))
      : actions.batch('snooze', ids, { until })
  }
  return actions.batch(control, ids)
}

/** A snooze time to offer: `key` is stable (a React key), `label` its text. */
export interface SnoozeOption {
  key: string
  label: string
  until: Date
}

/**
 * The built-in snooze times from `now`, in local time: "Later today" in three
 * hours while still today, "Tomorrow" at 9:00, and "Next week" next Monday at
 * 9:00 (left out when Monday is tomorrow). Days are calendar days, so 9:00
 * survives a clock change.
 */
export function snoozeOptions(labels: InboxItemLabels | undefined, now: Date): SnoozeOption[] {
  const at9 = (days: number): Date => {
    const date = new Date(now.getTime())
    date.setDate(date.getDate() + days)
    date.setHours(9, 0, 0, 0)
    return date
  }
  const options: SnoozeOption[] = []
  const laterToday = new Date(now.getTime() + 3 * 3_600_000)
  if (laterToday.toDateString() === now.toDateString()) {
    options.push({
      key: 'laterToday',
      label: itemLabel(labels, 'snoozeLaterToday'),
      until: laterToday,
    })
  }
  options.push({ key: 'tomorrow', label: itemLabel(labels, 'snoozeTomorrow'), until: at9(1) })
  // Days to next Monday: 1 on Sunday, 7 on Monday itself.
  const toMonday = (8 - now.getDay()) % 7 || 7
  if (toMonday > 1) {
    options.push({
      key: 'nextWeek',
      label: itemLabel(labels, 'snoozeNextWeek'),
      until: at9(toMonday),
    })
  }
  return options
}

/**
 * When a snooze ends, for "Snoozed until …": the time alone today, else the
 * weekday and time ("Tue 9:00 AM"); a week or more ahead, the date too, and
 * the year when it is not this one. In the locale (the browser's when
 * undefined) and `timeZone` when `Intl` knows it, else the zone in effect.
 * An unreadable time is `''`.
 */
export function snoozeTime(
  until: string | Date,
  now: number | Date,
  locale: string | undefined,
  timeZone?: string
): string {
  const date = new Date(until)
  if (Number.isNaN(date.getTime())) return ''
  const from = new Date(now)
  const zone = timeZone === undefined ? undefined : knownZone(timeZone)
  const [day, today] = [calendarDay(date, zone), calendarDay(from, zone)]
  const sameDay = day.time === today.time
  // A bare weekday misleads from six days ahead, or on a later day with
  // today's weekday. Rounded: a day across DST is 23 or 25 hours.
  const days = Math.round((day.time - today.time) / 86_400_000)
  const far = days >= 6 || (days > 0 && day.weekday === today.weekday)
  const options: Intl.DateTimeFormatOptions = sameDay
    ? { hour: 'numeric', minute: '2-digit' }
    : far
      ? {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          ...(day.year === today.year ? {} : { year: 'numeric' }),
          hour: 'numeric',
          minute: '2-digit',
        }
      : { weekday: 'short', hour: 'numeric', minute: '2-digit' }
  if (zone !== undefined) options.timeZone = zone
  // Not cached: the zone in effect can change while the page is open.
  // 24-hour locales pad the hour only next to a weekday; force two digits for both.
  const make = (tag: string | undefined) => {
    const cycle = new Intl.DateTimeFormat(tag, { hour: 'numeric' }).resolvedOptions().hourCycle
    const hour = cycle === 'h23' || cycle === 'h24' ? '2-digit' : 'numeric'
    return new Intl.DateTimeFormat(tag, { ...options, hour })
  }
  let format: Intl.DateTimeFormat
  try {
    format = make(locale)
  } catch {
    format = make(undefined)
  }
  return format.format(date)
}

/** `timeZone` when `Intl` knows it, else `undefined` (the zone in effect). */
function knownZone(timeZone: string): string | undefined {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return timeZone
  } catch {
    return undefined
  }
}

/** The calendar day of `date` in `zone` (the zone in effect when `undefined`): year, weekday (0 is Sunday) and midnight as a UTC time. */
function calendarDay(
  date: Date,
  zone: string | undefined
): { year: number; weekday: number; time: number } {
  let year = date.getFullYear()
  let month = date.getMonth()
  let dayOfMonth = date.getDate()
  if (zone !== undefined) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(date)
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value)
    year = part('year')
    month = part('month') - 1
    dayOfMonth = part('day')
  }
  const time = Date.UTC(year, month, dayOfMonth)
  return { year, weekday: new Date(time).getUTCDay(), time }
}

/** The avatars to stack for a collapsed item: its three newest actors. */
export const stackedActors = (item: Pick<InboxItem, 'actors'>): InboxActor[] =>
  // `actors` may be missing from older servers.
  (item.actors ?? []).slice(0, 3)

/**
 * The actors of a collapsed item, such as "Sophie and Maria" or "Sophie and 3
 * others". `undefined` with fewer than two actors or unknown names.
 */
export function actorsText(
  labels: InboxItemLabels | undefined,
  item: Pick<InboxItem, 'actors' | 'actorCount'>
): string | undefined {
  // Both fields may be missing from older servers.
  const actors = item.actors ?? []
  const count = item.actorCount ?? actors.length
  const [newest, other] = actors
  if (count < 2 || !newest?.name) return undefined
  if (count > 2) {
    return itemLabel(labels, 'actorsAndOthers', { name: newest.name, count: count - 1 })
  }
  return other?.name
    ? itemLabel(labels, 'actorsAndOther', { name: newest.name, other: other.name })
    : undefined
}
