// Adapted from inertiaui/notifications (js/inbox.ts, js/notificationCenter.ts), MIT, © Protone Media B.V.
//
// Framework-free helpers for rendering an inbox item: which controls it
// offers, the one place where the `delete` of `allowedActions` meets the
// client's `remove()`, its times, its initials and its group. Pure: no DOM,
// so components of any framework (and server renders) share them.

import type { InboxItem } from '../../wire.js'
import type { InboxApi } from '../core/inbox_store.js'
import {
  formatTranslation,
  trans,
  type TranslationKey,
  type TranslationParams,
  type TranslationValue,
} from './translations.js'

/**
 * A control of an item, named as the server names it in `allowedActions`.
 * `delete` runs the client's `remove()` (see `runItemControl`).
 */
export type ItemControl = 'read' | 'unread' | 'archive' | 'unarchive' | 'delete'

/** The controls an item offers now: each toggle shows the change it would make, or `null`. */
export interface ItemControls {
  /** `read` for an unread item, `unread` for a read one; `null` when the server does not allow it. */
  read: 'read' | 'unread' | null
  /** `archive` outside the archive, `unarchive` in it; `null` when the server does not allow it. */
  archive: 'archive' | 'unarchive' | null
  delete: boolean
}

/**
 * Which controls an item shows, from `allowedActions` of the inbox state and
 * the item's state. Only names the server announced count, so a control the
 * server leaves out (or does not know yet, such as snoozing) never shows.
 */
export function itemControls(
  item: Pick<InboxItem, 'readAt' | 'archivedAt'>,
  allowedActions: readonly string[]
): ItemControls {
  const allows = (action: ItemControl) => allowedActions.includes(action)
  const read = item.readAt === null ? 'read' : 'unread'
  const archive = item.archivedAt === null ? 'archive' : 'unarchive'
  return {
    read: allows(read) ? read : null,
    archive: allows(archive) ? archive : null,
    delete: allows('delete'),
  }
}

/** The inbox methods the controls call. */
export type ItemControlActions = Pick<
  InboxApi,
  'read' | 'unread' | 'archive' | 'unarchive' | 'remove'
>

/**
 * Runs a control on an item. The server and `allowedActions` say `delete`;
 * the client's method is `remove()`, as `delete` is a reserved word in
 * plenty of places. This is the one place that maps them.
 */
export function runItemControl(
  actions: ItemControlActions,
  control: ItemControl,
  id: string
): Promise<void> {
  return control === 'delete' ? actions.remove(id) : actions[control](id)
}

/** The keys of a list of items: `group:` and the group key, or the item's id. */
export interface InboxGroup {
  /** The same while the group's items change, for React keys. */
  key: string
  /** The first (newest) item of the group, which shows. */
  item: InboxItem
  /** The others, in list order, behind the "Show N more" toggle. */
  others: InboxItem[]
}

/**
 * Groups the items of a list by their `group` key, at the place of the
 * first (newest) one. Items without a key stay alone, and so does every item
 * when `group` is false. Grouping happens in the browser: each item keeps
 * its own state and still counts on the bell.
 */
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

/**
 * One formatter per locale and kind, kept: an item list formats every row
 * each minute. A locale `Intl` rejects (a typo in a prop) falls back to the
 * default one instead of throwing during render.
 */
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
 * A time relative to `now`, such as "5 minutes ago" or "yesterday", in the
 * locale (the browser's when undefined). Under a minute, and any time ahead
 * of `now` (a server clock running ahead of the browser's), it is
 * `justNow`. An unreadable date is `''`.
 */
export function relativeTime(
  iso: string,
  now: number,
  locale: string | undefined,
  justNow: string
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
  for (const [unit, size] of UNITS) {
    if (-seconds >= size) return format.format(Math.round(seconds / size), unit)
  }
  return justNow
}

/** The date and time in full, for the title of the relative time. An unreadable date is `''`. */
export function absoluteTime(iso: string, locale: string | undefined): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return formatter(
    'absolute',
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

/**
 * Texts of an item and its group, in place of the app-wide translations
 * (`inbox_*` keys). Each is a string with `{placeholders}` or a function of
 * the parameters.
 */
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
} as const satisfies Record<keyof InboxItemLabels, TranslationKey>

/** The text of an item label: the one given, else the translation. */
export function itemLabel(
  labels: InboxItemLabels | undefined,
  name: keyof InboxItemLabels,
  params: TranslationParams = {}
): string {
  const given = labels?.[name]
  return given === undefined
    ? trans(ITEM_LABEL_KEYS[name], params)
    : formatTranslation(given, params)
}

/** The text of the control that makes a change, such as "Move to inbox". */
export function controlLabel(labels: InboxItemLabels | undefined, control: ItemControl): string {
  const names = {
    read: 'markAsRead',
    unread: 'markAsUnread',
    archive: 'archive',
    unarchive: 'unarchive',
    delete: 'delete',
  } as const
  return itemLabel(labels, names[control])
}

/**
 * The batch controls of the selection bar, in order, for a list of the given
 * filter: read, unread, archive (unarchive in the archive) and delete, each
 * only when `allowedActions` names it, like `itemControls`. Each runs as
 * `batch(control, ids)`: the batch route says `delete` too, so no mapping
 * to `remove()` is needed there.
 */
export function batchControls(
  filter: 'all' | 'unread' | 'snoozed' | 'archived',
  allowedActions: readonly string[]
): ItemControl[] {
  const archive = filter === 'archived' ? 'unarchive' : 'archive'
  const order: ItemControl[] = ['read', 'unread', archive, 'delete']
  return order.filter((control) => allowedActions.includes(control))
}
