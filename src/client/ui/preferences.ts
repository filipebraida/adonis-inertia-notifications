// Adapted from inertiaui/notifications (js/preferences.ts: `preferencesTable`,
// `preferenceSections`, `isDisabled`, `frequencyApplies`; react/src/NotificationPreferences.tsx),
// MIT, © Protone Media B.V.
//
// Framework-free view model of the preferences table. Pure (no DOM), so
// React, Vue and server rendering share it. Switch rules come from the
// preferences store (`receives`, `isLocked`).

import {
  frequencyApplies,
  isLocked,
  needsInbox,
  receives,
  type PreferencesInvalid,
  type PreferencesState,
} from '../core/preferences_store.js'
import type { InboxDigestFrequency, PreferencesResponse } from '../../wire.js'
import {
  registerDefaults,
  formatTranslation,
  trans,
  type TranslationKey,
  type TranslationParams,
  type TranslationValue,
} from './translations.js'
import { PREFERENCES_TRANSLATIONS } from './translations/preferences.js'

/** Texts of the preferences table, in place of the `inbox_preferences_*` translations. */
export interface PreferencesLabels {
  /** The table's caption (read by screen readers). */
  title?: TranslationValue
  /** The heading of the first column. */
  category?: TranslationValue
  /** The badge of a locked category. */
  locked?: TranslationValue
  /** The row of the channels' own switches, and its description. */
  global?: TranslationValue
  globalDescription?: TranslationValue
  /** A switch's accessible name: `{category}` and `{channel}`, their labels. */
  toggle?: TranslationValue
  /** A disabled switch's accessible name: `{label}` (the `toggle` text) and `{reason}`. */
  toggleDisabled?: TranslationValue
  /** Why a switch is disabled while its channel is off: `{channel}`, and `{global}` (the `global` text). */
  channelOff?: TranslationValue
  /** Why a push switch is disabled while the category is off in the app: `{channel}` and `{inbox}`. */
  needsInbox?: TranslationValue
  /** Shown in place of the table when nothing can be changed (every category is locked). */
  empty?: TranslationValue
  loading?: TranslationValue
  /** The first load failed. */
  error?: TranslationValue
  /** Loading the table again failed; the table stays. */
  reloadFailed?: TranslationValue
  retry?: TranslationValue
  /** The toast of a switch that could not be saved. */
  saveFailed?: TranslationValue
  /** The heading of the frequency column. */
  frequency?: TranslationValue
  /** A frequency menu's accessible name: `{category}`, its label. */
  frequencyLabel?: TranslationValue
  frequencyInstant?: TranslationValue
  frequencyHourly?: TranslationValue
  frequencyDaily?: TranslationValue
  frequencyWeekly?: TranslationValue
  /** Why a frequency menu is disabled: `{channel}`, the digest channel to turn on. */
  frequencyNeedsDigestChannel?: TranslationValue
  /** A frequency the server refused (it went back). */
  frequencyInvalid?: TranslationValue
  /** Why a frequency menu is disabled when no digest channel of the category can be named. */
  frequencyUnavailable?: TranslationValue
  /** The current frequency once the server no longer offers it: `{frequency}`, its text. */
  frequencyNotOffered?: TranslationValue
  /** A browser zone the server refused, said below the table when no hours editor shows. */
  zoneRefused?: TranslationValue
}

/** The translation key of each preferences label. */
export const PREFERENCES_LABEL_KEYS = {
  title: 'inbox_preferences_title',
  category: 'inbox_preferences_category',
  locked: 'inbox_preferences_locked',
  global: 'inbox_preferences_global',
  globalDescription: 'inbox_preferences_global_description',
  toggle: 'inbox_preferences_toggle',
  toggleDisabled: 'inbox_preferences_toggle_disabled',
  channelOff: 'inbox_preferences_channel_off',
  needsInbox: 'inbox_preferences_needs_inbox',
  empty: 'inbox_preferences_empty',
  loading: 'inbox_preferences_loading',
  error: 'inbox_preferences_error',
  reloadFailed: 'inbox_preferences_reload_failed',
  retry: 'inbox_preferences_retry',
  saveFailed: 'inbox_preferences_save_failed',
  frequency: 'inbox_preferences_frequency',
  frequencyLabel: 'inbox_preferences_frequency_label',
  frequencyInstant: 'inbox_preferences_frequency_instant',
  frequencyHourly: 'inbox_preferences_frequency_hourly',
  frequencyDaily: 'inbox_preferences_frequency_daily',
  frequencyWeekly: 'inbox_preferences_frequency_weekly',
  frequencyNeedsDigestChannel: 'inbox_preferences_frequency_needs_digest_channel',
  frequencyInvalid: 'inbox_preferences_frequency_invalid',
  frequencyUnavailable: 'inbox_preferences_frequency_unavailable',
  frequencyNotOffered: 'inbox_preferences_frequency_not_offered',
  zoneRefused: 'inbox_preferences_zone_refused',
} as const satisfies Record<keyof PreferencesLabels, TranslationKey>

/** The text of a preferences label: the one given, else the translation. */
export function preferencesLabel(
  labels: PreferencesLabels | undefined,
  name: keyof PreferencesLabels,
  params: TranslationParams = {}
): string {
  registerDefaults(PREFERENCES_TRANSLATIONS)
  const given = labels?.[name]
  return given === undefined
    ? trans(PREFERENCES_LABEL_KEYS[name], params)
    : formatTranslation(given, params)
}

/** A column of switches: a channel. */
export interface PreferencesColumn {
  key: string
  label: string
}

/** A channel's own switch, in the global row. */
export interface PreferencesGlobalCell {
  channel: string
  /** The channel is on. */
  checked: boolean
  ariaLabel: string
}

/** A category's switch on a channel. */
export interface PreferencesCell {
  channel: string
  /** The user receives the category on the channel (`receives`). */
  checked: boolean
  /** The switch does nothing. Shown with `aria-disabled`, kept in the tab order. */
  disabled: boolean
  /** Why it is disabled, or `null`. Precedence: locked, then channelOff, then needsInbox. */
  reason: null | 'locked' | 'channelOff' | 'needsInbox'
  /**
   * Such as "Comments: Email". A disabled switch adds why ("Account: Email,
   * Always on"). It is in the name, not a description, because screen
   * readers read descriptions late or not at all.
   */
  ariaLabel: string
}

/** A category. */
export interface PreferencesRow {
  key: string
  label: string
  description: string | null
  /** Always sent: the "Always on" badge, every switch on and disabled. */
  locked: boolean
  /** One per column, `null` where the category does not offer the channel. */
  cells: Array<PreferencesCell | null>
}

/** A group of categories; `group` is null for the categories outside any. */
export interface PreferencesSection {
  group: null | { key: string; label: string; description: string | null }
  rows: PreferencesRow[]
}

export interface PreferencesTable {
  /**
   * One column per channel, in order. A channel no category offers and
   * without a global switch has none. Every row's cells line up with these.
   */
  columns: PreferencesColumn[]
  /** The row of the channels' own switches, if any channel has one; one cell per column. */
  global: null | {
    label: string
    description: string
    cells: Array<PreferencesGlobalCell | null>
  }
  /**
   * Ungrouped categories first, then each group in the answer's order, then
   * groups a category names but the answer does not list (named by key).
   * No section is empty.
   */
  sections: PreferencesSection[]
}

/** What the preferences table shows, from the answer of `GET /preferences`. */
export function preferencesTable(
  data: PreferencesResponse,
  labels?: PreferencesLabels
): PreferencesTable {
  const toggle = (category: string, channel: string) =>
    preferencesLabel(labels, 'toggle', { category, channel })
  const globalLabel = preferencesLabel(labels, 'global')
  const channels = data.channels.filter(
    (channel) =>
      channel.globalSwitch ||
      data.categories.some((category) => Object.hasOwn(category.channels, channel.key))
  )
  const columns = channels.map(({ key, label }) => ({ key, label }))
  const inboxLabel = data.channels.find((channel) => channel.inbox)?.label ?? ''

  let global: PreferencesTable['global'] = null
  if (channels.some((channel) => channel.globalSwitch)) {
    global = {
      label: globalLabel,
      description: preferencesLabel(labels, 'globalDescription'),
      cells: channels.map((channel) =>
        channel.globalSwitch
          ? {
              channel: channel.key,
              checked: channel.enabled,
              ariaLabel: toggle(globalLabel, channel.label),
            }
          : null
      ),
    }
  }

  const row = (category: PreferencesResponse['categories'][number]): PreferencesRow => {
    const locked = isLocked(data, category.key)
    return {
      key: category.key,
      label: category.label,
      description: category.description,
      locked,
      cells: channels.map((channel) => {
        if (!Object.hasOwn(category.channels, channel.key)) return null
        const reason = locked
          ? 'locked'
          : !channel.enabled
            ? 'channelOff'
            : needsInbox(data, category.key, channel.key)
              ? 'needsInbox'
              : null
        const name = toggle(category.label, channel.label)
        return {
          channel: channel.key,
          checked: receives(data, category.key, channel.key),
          disabled: reason !== null,
          reason,
          ariaLabel:
            reason === null
              ? name
              : preferencesLabel(labels, 'toggleDisabled', {
                  label: name,
                  reason:
                    reason === 'locked'
                      ? preferencesLabel(labels, 'locked')
                      : reason === 'channelOff'
                        ? preferencesLabel(labels, 'channelOff', {
                            channel: channel.label,
                            global: globalLabel,
                          })
                        : preferencesLabel(labels, 'needsInbox', {
                            channel: channel.label,
                            inbox: inboxLabel,
                          }),
                }),
        }
      }),
    }
  }

  const listed = new Set(data.groups.map(({ key }) => key))
  const ungrouped = data.categories.filter(({ group }) => group === null)
  const sections: PreferencesSection[] = []
  if (ungrouped.length > 0) sections.push({ group: null, rows: ungrouped.map(row) })
  for (const group of data.groups) {
    const rows = data.categories.filter((category) => category.group === group.key).map(row)
    if (rows.length > 0) {
      sections.push({
        group: { key: group.key, label: group.label, description: group.description },
        rows,
      })
    }
  }
  // Groups the answer does not list, in the order their first category comes.
  const unlisted = new Map<string, PreferencesRow[]>()
  for (const category of data.categories) {
    if (category.group === null || listed.has(category.group)) continue
    const rows = unlisted.get(category.group) ?? []
    rows.push(row(category))
    unlisted.set(category.group, rows)
  }
  for (const [key, rows] of unlisted) {
    sections.push({ group: { key, label: key, description: null }, rows })
  }

  return { columns, global, sections }
}

/** What a preferences component shows, by the store's state. */
export type PreferencesView =
  /** Before the first table (`role="status"`). */
  | { kind: 'loading'; text: string }
  /** The first load failed: the message and a button that loads again. */
  | { kind: 'error'; text: string; retry: string }
  /** Nothing can be changed: no category, or all locked. `error` as in a table. */
  | { kind: 'empty'; text: string; error: null | { text: string; retry: string } }
  | {
      kind: 'table'
      table: PreferencesTable
      /** The caption. */
      title: string
      /** The heading of the first column. */
      category: string
      /** The badge of a locked row. */
      locked: string
      /** Reloading failed: the table stays, with this message and a retry button. */
      error: null | { text: string; retry: string }
    }

/**
 * Which state a preferences component is in. `null` when `enabled` is false
 * (the app has no preferences): render nothing. A table the store holds
 * shows whatever the status.
 */
export function preferencesView(
  enabled: boolean,
  state: PreferencesState,
  labels?: PreferencesLabels
): PreferencesView | null {
  if (!enabled) return null
  const { data, status } = state
  if (data === null) {
    return status === 'error'
      ? {
          kind: 'error',
          text: preferencesLabel(labels, 'error'),
          retry: preferencesLabel(labels, 'retry'),
        }
      : { kind: 'loading', text: preferencesLabel(labels, 'loading') }
  }
  const error =
    status === 'error'
      ? {
          text: preferencesLabel(labels, 'reloadFailed'),
          retry: preferencesLabel(labels, 'retry'),
        }
      : null
  if (data.categories.every((category) => isLocked(data, category.key))) {
    return { kind: 'empty', text: preferencesLabel(labels, 'empty'), error }
  }
  return {
    kind: 'table',
    table: preferencesTable(data, labels),
    title: preferencesLabel(labels, 'title'),
    category: preferencesLabel(labels, 'category'),
    locked: preferencesLabel(labels, 'locked'),
    error,
  }
}

const FREQUENCY_LABELS = {
  instant: 'frequencyInstant',
  hourly: 'frequencyHourly',
  daily: 'frequencyDaily',
  weekly: 'frequencyWeekly',
} as const satisfies Record<InboxDigestFrequency, keyof PreferencesLabels>

/** Whether the table has a frequency column: the server offers `frequencies` and some category has a frequency. */
export function frequencyColumn(data: PreferencesResponse): boolean {
  return (
    Array.isArray(data.frequencies) && data.categories.some(({ frequency }) => frequency !== null)
  )
}

/** A category's frequency menu. */
export interface FrequencyCell {
  /** The frequency chosen. */
  value: InboxDigestFrequency
  /** The frequencies offered, `instant` first; then the current one, marked, if no longer offered. */
  options: Array<{ value: InboxDigestFrequency; label: string }>
  /** The user gets the category on no digest channel, so the menu changes nothing. Shown disabled, with `reason`. */
  disabled: boolean
  /** Why it is disabled (`inbox_preferences_frequency_needs_digest_channel`); `null` while it is not. */
  reason: string | null
  /** The menu's name alone, such as "Billing: frequency". */
  name: string
  /** The accessible name; a disabled menu adds `reason`. */
  label: string
  /** What the server refused of the last change, from the store's `invalid`; else `null`. */
  error: string | null
}

/**
 * A category's frequency menu, or `null` if there is no frequency column,
 * the category is unknown, or it has no frequency. `invalid` is the store
 * state's.
 */
export function frequencyCell(
  category: string,
  data: PreferencesResponse,
  labels?: PreferencesLabels,
  invalid?: Readonly<Record<string, PreferencesInvalid>>
): FrequencyCell | null {
  const entry = data.categories.find(({ key }) => key === category)
  if (!Array.isArray(data.frequencies) || !entry || entry.frequency === null) return null
  const name = preferencesLabel(labels, 'frequencyLabel', { category: entry.label })
  const disabled = !frequencyApplies(data, category)
  const digest = data.channels.find(
    (channel) => channel.digest && Object.hasOwn(entry.channels, channel.key)
  )
  const reason = !disabled
    ? null
    : digest?.label
      ? preferencesLabel(labels, 'frequencyNeedsDigestChannel', { channel: digest.label })
      : preferencesLabel(labels, 'frequencyUnavailable')
  const frequencyText = (value: InboxDigestFrequency) =>
    preferencesLabel(labels, FREQUENCY_LABELS[value])
  // Keep a value the server no longer offers, so the menu always has one.
  const options = data.frequencies.map((value) => ({ value, label: frequencyText(value) }))
  if (!data.frequencies.includes(entry.frequency)) {
    options.push({
      value: entry.frequency,
      label: preferencesLabel(labels, 'frequencyNotOffered', {
        frequency: frequencyText(entry.frequency),
      }),
    })
  }
  const refused = invalid?.[`frequency:${category}`]
  return {
    value: entry.frequency,
    options,
    disabled,
    reason,
    name,
    label:
      reason === null ? name : preferencesLabel(labels, 'toggleDisabled', { label: name, reason }),
    error:
      refused === undefined
        ? null
        : preferencesLabel(
            labels,
            refused.problem === 'frequency' ? 'frequencyInvalid' : 'saveFailed'
          ),
  }
}

/**
 * The ids of a category's frequency reason and error, from the component's
 * `useId` base, and the menu's `aria-describedby` (`undefined` with
 * neither). The key is escaped to be safe in an IDREF list.
 */
export function frequencyMenuIds(
  base: string,
  category: string,
  cell: Pick<FrequencyCell, 'reason' | 'error'>
): { reasonId: string; errorId: string; describedBy: string | undefined } {
  const part = category.replace(/[^\w-]/g, (c) => `_${c.codePointAt(0)!.toString(16)}_`)
  const reasonId = `${base}-frequency-${part}-reason`
  const errorId = `${base}-frequency-${part}-error`
  const described = [cell.reason && reasonId, cell.error && errorId].filter(Boolean).join(' ')
  return { reasonId, errorId, describedBy: described || undefined }
}
