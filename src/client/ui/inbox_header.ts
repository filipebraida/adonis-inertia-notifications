// Adapted from inertiaui/notifications (js/notificationCenter.ts), MIT, © Protone Media B.V.
//
// Framework-free helpers for the header of the notification center (tabs,
// category chips, "mark all as read", the "More actions" menu with "archive
// all" and the pause times, the paused line) and for its selection:
// which tabs show and what each one loads, the keyboard of the tab list,
// the links of a list page and the scope a page reads back from its url.
// Pure: no DOM, so any framework (and a server render) shares them. The
// pause parts are adapted from js/inbox.ts (`pauseOptions`, `pauseTime`),
// js/notificationCenter.ts (`pausedText`, `pauseOptionTime`) and
// react/src/InboxHeader.tsx (the menu exists with archive or pause).

import { askedScope, INBOX_FILTERS, scopeFallback } from '../../inbox_scope.js'
import { pauseEnd, type InboxFilter } from '../core/inbox_reducers.js'
import type { InboxSharedState } from '../core/inbox_store.js'
import { snoozeTime } from './inbox_item.js'
import {
  formatTranslation,
  trans,
  type TranslationKey,
  type TranslationParams,
  type TranslationValue,
} from './translations.js'

/**
 * What a list shows: a filter, and optionally a configured tab and a
 * category. The three compose on the server (a tab narrows the filter, a
 * category narrows the tab); the header's tabs set `filter` and `tab`
 * together and keep the category.
 */
export interface InboxScope {
  filter: InboxFilter
  tab: string | null
  category: string | null
}

/** A tab of the header, as `renderTab` receives it. */
export interface InboxTabProps {
  /** `all`, `unread`, `snoozed`, `archived`, or the key of a configured tab. */
  key: string
  /** What selecting it loads: a built-in filter, or a configured tab over `all`. */
  filter: InboxFilter
  tab: string | null
  label: string
  selected: boolean
  /**
   * The unread count it shows: the total on the Unread tab, the tab's own
   * on a configured tab, `null` on All, Snoozed and Archived (the counts
   * have no snoozed number).
   */
  count: number | null
}

/** Texts of the header, in place of the `inbox_*` translations. */
export interface InboxHeaderLabels {
  /** The panel's title, which names the panel (`inbox_title`). */
  title?: TranslationValue
  all?: TranslationValue
  unread?: TranslationValue
  snoozed?: TranslationValue
  archived?: TranslationValue
  markAllAsRead?: TranslationValue
  archiveAll?: TranslationValue
  moreActions?: TranslationValue
  /** The accessible name of the category chips. */
  categories?: TranslationValue
  allCategories?: TranslationValue
  /** The name of the group of pause times in the menu. */
  pause?: TranslationValue
  /** A pause time in minutes: `{duration}` ("30 minutes", "1 hour"), and `minutes`. */
  pauseFor?: TranslationValue
  pauseTomorrow?: TranslationValue
  /** The line shown while paused; `{time}` (`pausedLine`). */
  pausedUntil?: TranslationValue
  /** The button of the paused line. */
  resume?: TranslationValue
  /** Announced when a pause ends while the page is open. */
  resumed?: TranslationValue
}

/** Texts of the selection bar, in place of the `inbox_*` translations. */
export interface SelectionBarLabels {
  /** The accessible name of the bar. */
  selection?: TranslationValue
  selectAll?: TranslationValue
  /** `{count}`: how many items are selected. */
  selected?: TranslationValue
  readSelected?: TranslationValue
  unreadSelected?: TranslationValue
  snoozeSelected?: TranslationValue
  unsnoozeSelected?: TranslationValue
  archiveSelected?: TranslationValue
  unarchiveSelected?: TranslationValue
  deleteSelected?: TranslationValue
  clearSelection?: TranslationValue
}

/** The translation key of each header and selection bar label. */
export const HEADER_LABEL_KEYS = {
  title: 'inbox_title',
  all: 'inbox_all',
  unread: 'inbox_unread',
  snoozed: 'inbox_snoozed',
  archived: 'inbox_archived',
  markAllAsRead: 'inbox_mark_all_as_read',
  archiveAll: 'inbox_archive_all',
  moreActions: 'inbox_more_actions',
  categories: 'inbox_categories',
  allCategories: 'inbox_all_categories',
  pause: 'inbox_pause',
  pauseFor: 'inbox_pause_for',
  pauseTomorrow: 'inbox_pause_tomorrow',
  pausedUntil: 'inbox_paused_until',
  resume: 'inbox_resume',
  resumed: 'inbox_resumed',
  selection: 'inbox_selection',
  selectAll: 'inbox_select_all',
  selected: 'inbox_selected',
  readSelected: 'inbox_read_selected',
  unreadSelected: 'inbox_unread_selected',
  snoozeSelected: 'inbox_snooze_selected',
  unsnoozeSelected: 'inbox_unsnooze_selected',
  archiveSelected: 'inbox_archive_selected',
  unarchiveSelected: 'inbox_unarchive_selected',
  deleteSelected: 'inbox_delete_selected',
  clearSelection: 'inbox_clear_selection',
} as const satisfies Record<keyof InboxHeaderLabels | keyof SelectionBarLabels, TranslationKey>

type LabelName = keyof typeof HEADER_LABEL_KEYS

/** The text of a header or selection label: the one given, else the translation. */
export function headerLabel(
  labels: Partial<Record<LabelName, TranslationValue>> | undefined,
  name: LabelName,
  params: TranslationParams = {}
): string {
  const given = labels?.[name]
  return given === undefined
    ? trans(HEADER_LABEL_KEYS[name], params)
    : formatTranslation(given, params)
}

type TabState = Pick<InboxSharedState, 'tabs' | 'allowedActions' | 'counts'>

/**
 * The tabs of the header, in order: All, Unread, Snoozed (only while the
 * server allows snoozing), Archived (only while it allows archiving), then
 * the configured tabs. A configured tab lists all of its items
 * (`filter: 'all'`), like the reference, where a configured tab takes the
 * place of the filter. The selected one is the view's configured tab when
 * it has one, else its built-in filter; a filter the app does not offer,
 * or a configured tab it no longer offers, selects All, the list it falls
 * back to (`fallbackScope`).
 */
export function inboxTabs(
  state: TabState,
  view: { filter: InboxFilter; tab: string | null },
  labels?: InboxHeaderLabels
): InboxTabProps[] {
  const builtIn: InboxFilter[] = ['all', 'unread']
  if (state.allowedActions.includes('snooze')) builtIn.push('snoozed')
  if (state.allowedActions.includes('archive')) builtIn.push('archived')
  // A configured tab the server no longer offers lists All as well.
  const onTab = view.tab !== null && state.tabs.some((tab) => tab.key === view.tab)
  const shown = builtIn.includes(view.filter) && (view.tab === null || onTab) ? view.filter : 'all'
  const tabs: InboxTabProps[] = builtIn.map((filter) => ({
    key: filter,
    filter,
    tab: null,
    label: headerLabel(labels, filter),
    selected: !onTab && shown === filter,
    count: filter === 'unread' ? state.counts.unread : null,
  }))
  for (const tab of state.tabs) {
    tabs.push({
      key: tab.key,
      filter: 'all',
      tab: tab.key,
      label: tab.label,
      selected: view.tab === tab.key,
      count: state.counts.tabs?.[tab.key] ?? tab.unread,
    })
  }
  return tabs
}

/**
 * The tab that a key press on a tab list selects: the arrow keys move to the
 * previous or next tab and wrap around, Home and End move to the first and
 * last. Returns `undefined` for other keys.
 */
export function tabForKey<T>(
  key: string,
  current: T,
  tabs: readonly T[],
  rtl = false
): T | undefined {
  const index = tabs.indexOf(current)
  const step = ({ ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 } as Record<string, number>)[
    key
  ]
  if (step !== undefined) return tabs[(index + step + tabs.length) % tabs.length]
  if (key === 'Home') return tabs[0]
  return key === 'End' ? tabs.at(-1) : undefined
}

/**
 * The unread items "mark all as read" would change in the view's scope, to
 * disable it at zero. The counts have one number per tab and per category,
 * none for both together: with both, the smaller one bounds it (zero when
 * either is zero).
 */
export function scopeUnread(
  state: Pick<InboxSharedState, 'counts' | 'tabs' | 'categories'>,
  scope: { tab: string | null; category: string | null }
): number {
  const tab =
    scope.tab === null
      ? undefined
      : (state.counts.tabs?.[scope.tab] ?? state.tabs.find((t) => t.key === scope.tab)?.unread ?? 0)
  const category =
    scope.category === null
      ? undefined
      : (state.counts.categories?.[scope.category] ??
        state.categories.find((c) => c.key === scope.category)?.unread ??
        0)
  if (tab !== undefined && category !== undefined) return Math.min(tab, category)
  return tab ?? category ?? state.counts.unread
}

/**
 * Whether the header offers "mark all as read": outside the archive and the
 * Snoozed list. The bulk route leaves snoozed items alone, so in the
 * Snoozed list it would change rows the user is not looking at (the
 * reference keeps it there; a deliberate difference).
 */
export const canMarkAllRead = (view: { filter: InboxFilter }): boolean =>
  view.filter !== 'archived' && view.filter !== 'snoozed'

/**
 * Whether the header offers "archive all": in a list of every item (All, or
 * a configured tab, which the bulk route scopes), while the server allows
 * archiving. The Unread list would archive read items it does not show.
 */
export const canArchiveAll = (
  view: { filter: InboxFilter },
  allowedActions: readonly string[]
): boolean => view.filter === 'all' && allowedActions.includes('archive')

// ---- the "More actions" menu and the pause ---------------------------------

/** A preset of the pause menu: a number of minutes, or `'tomorrow'` (08:00 the next day). */
export type PausePreset = number | 'tomorrow'

/** A time of the pause menu. */
export interface PauseChoice {
  /** Stable, for a React key: the preset as text (`'30'`, `'tomorrow'`). */
  key: string
  /** What a click passes to `inbox.pause()`, which counts it from the click. */
  preset: PausePreset
  /** Its name, such as "For 30 minutes" or "Until tomorrow". */
  label: string
  /** When it would end, counted from `now`. */
  until: Date
  /** That end as the paused line shows it (`snoozeTime`), such as "10:30 AM". */
  time: string
}

/**
 * The times of the pause menu, one per preset (`pauseOptions.presets`), in
 * order: "For {duration}" for a number of minutes (in hours when they are
 * whole hours, in the locale), "Until tomorrow" for `'tomorrow'`. Presets
 * that are not a positive number of minutes are left out, and so is a
 * repeated one. Each shows its end counted from `now`: give it the store's
 * clock (`inbox.serverNow()`), the one `inbox.pause(preset)` counts from,
 * so the time shown is the time sent. A click on a number of minutes
 * passes the `preset`, so a menu left open counts from the click; one on
 * `'tomorrow'` passes `until`, the end it showed (recomputed when the menu
 * stayed open past it). In the browser's time zone, as `snoozeTime`.
 */
export function pauseChoices(
  presets: readonly PausePreset[],
  now: number | Date,
  labels?: InboxHeaderLabels,
  locale?: string
): PauseChoice[] {
  const from = new Date(now)
  const seen = new Set<string>()
  const choices: PauseChoice[] = []
  for (const preset of presets) {
    const valid = preset === 'tomorrow' || (Number.isFinite(preset) && preset > 0)
    const key = String(preset)
    if (!valid || seen.has(key)) continue
    seen.add(key)
    const until = pauseEnd(preset, from)
    choices.push({
      key,
      preset,
      label:
        preset === 'tomorrow'
          ? headerLabel(labels, 'pauseTomorrow')
          : pauseForLabel(preset, labels, locale),
      until,
      time: snoozeTime(until, from, locale),
    })
  }
  return choices
}

/** "For 30 minutes", "For 1 hour": hours when they are whole, in the locale. */
function pauseForLabel(
  minutes: number,
  labels: InboxHeaderLabels | undefined,
  locale?: string
): string {
  const hours = minutes % 60 === 0
  const options: Intl.NumberFormatOptions = {
    style: 'unit',
    unit: hours ? 'hour' : 'minute',
    unitDisplay: 'long',
  }
  let format: Intl.NumberFormat
  try {
    format = new Intl.NumberFormat(locale, options)
  } catch {
    format = new Intl.NumberFormat(undefined, options)
  }
  return headerLabel(labels, 'pauseFor', {
    duration: format.format(hours ? minutes / 60 : minutes),
    minutes,
  })
}

/**
 * The line shown while paused, such as "Notifications paused until 10:30
 * AM": the end as `snoozeTime` shows it from `now` (the time alone today,
 * the weekday within the week, the date beyond), in `timeZone` when given,
 * else in the browser's time zone. Give it the store's clock
 * (`inbox.serverNow()`).
 */
export function pausedLine(
  until: string | Date,
  now: number | Date,
  labels?: InboxHeaderLabels,
  locale?: string,
  timeZone?: string
): string {
  return headerLabel(labels, 'pausedUntil', { time: snoozeTime(until, now, locale, timeZone) })
}

/** What the header's "More actions" menu holds. */
export interface HeaderMenu {
  /** "Archive all" (`canArchiveAll`). */
  archiveAll: boolean
  /** The group of pause times, or `null` while the app does not offer pausing. */
  pause: null | { label: string; choices: PauseChoice[] }
}

/**
 * The header's "More actions" menu: "Archive all" when `canArchiveAll`,
 * and the pause times while the app offers pausing (`pauseOptions`, with
 * at least one usable preset), also while already paused (a choice
 * moves the end). `null` when it would hold neither: no menu button.
 */
export function headerMenu(
  state: Pick<InboxSharedState, 'allowedActions' | 'pauseOptions'>,
  view: { filter: InboxFilter },
  now: number | Date,
  labels?: InboxHeaderLabels,
  locale?: string
): HeaderMenu | null {
  const archiveAll = canArchiveAll(view, state.allowedActions)
  const choices =
    state.pauseOptions === null ? [] : pauseChoices(state.pauseOptions.presets, now, labels, locale)
  const pause = choices.length > 0 ? { label: headerLabel(labels, 'pause'), choices } : null
  return archiveAll || pause !== null ? { archiveAll, pause } : null
}

/**
 * The url of a list page with another scope, which the page's tabs and
 * chips link to: `?filter=` (left out for `all`), `?tab=` and `?category=`.
 * The page's other query parameters stay; `pageName`, the cursor of the
 * old list, leaves, so the new list starts at its newest items. Without
 * `url`, only the query (`?…`), which resolves against the current path.
 */
export function listHref(scope: InboxScope, url?: string, pageName?: string): string {
  const target = new URL(url ?? '', 'http://localhost')
  const query = url === undefined ? new URLSearchParams() : target.searchParams
  query.delete('filter')
  query.delete('tab')
  query.delete('category')
  if (pageName !== undefined) query.delete(pageName)
  if (scope.filter !== 'all') query.set('filter', scope.filter)
  if (scope.tab !== null) query.set('tab', scope.tab)
  if (scope.category !== null) query.set('category', scope.category)
  const search = query.toString()
  if (url === undefined) return `?${search}`
  return `${target.pathname}${search ? `?${search}` : ''}`
}

export { INBOX_FILTERS }

/**
 * The scope a list page shows, read from its url (what `listHref` links
 * to). A filter that does not exist reads as `all`. Once the shared prop is
 * known (`ready`, true when left out), a scope the app does not offer falls
 * back by the header's rule (`fallbackScope`): a removed tab or the archive
 * without archiving moves to every item, keeping a valid category; a
 * dropped category alone is cleared. So the page and its header always ask
 * for the same list. Without configured categories, any non-empty category
 * is kept, as the server lists any stored value. Before the prop, the url
 * as it asks.
 */
export function listScope(
  url: string,
  state: Pick<InboxSharedState, 'tabs' | 'allowedActions' | 'categories'> & { ready?: boolean }
): InboxScope {
  const query = new URL(url, 'http://localhost').searchParams
  const asked: InboxScope = askedScope({
    filter: query.get('filter'),
    tab: query.get('tab'),
    category: query.get('category'),
  })
  if (state.ready === false) return asked
  return fallbackScope(state, asked) ?? asked
}

/** The selection after the checkbox of an item changed: it moves to the end, or leaves. */
export function toggleSelected(
  selected: readonly string[],
  id: string,
  checked: boolean
): string[] {
  const others = selected.filter((other) => other !== id)
  return checked ? [...others, id] : others
}

/**
 * The element id of a header tab, from a prefix the parent owns (the
 * header's `idPrefix`), so the list it controls can be the tabpanel named
 * by the selected tab: `aria-labelledby={inboxTabId(prefix, view)}`. A view
 * on a configured tab is that tab, whatever its filter; a configured tab
 * never shares an id with a built-in one, even with the same key.
 */
export function inboxTabId(
  prefix: string,
  tab: { filter: InboxFilter; tab: string | null }
): string {
  return tab.tab === null ? `${prefix}-${tab.filter}` : `${prefix}-tab-${tab.tab}`
}

/**
 * The scope to load instead when the view's is no longer offered (a tab
 * removed from the config, the archive without archiving, a category the
 * config dropped): every item, keeping a category that is still valid.
 * `null` when the view's scope is fine.
 */
export function fallbackScope(
  state: Pick<InboxSharedState, 'tabs' | 'allowedActions' | 'categories'>,
  scope: InboxScope
): InboxScope | null {
  // The same rule as `inbox.page()` on the server.
  return scopeFallback(
    {
      tabs: state.tabs.map((t) => t.key),
      categories: state.categories.map((c) => c.key),
      archive: state.allowedActions.includes('archive'),
      snooze: state.allowedActions.includes('snooze'),
    },
    scope
  )
}
