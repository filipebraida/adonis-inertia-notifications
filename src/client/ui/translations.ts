// Adapted from inertiaui/notifications (js/translations.ts), MIT, © Protone Media B.V.

export type TranslationParams = Record<string, unknown>

/** A string with `{name}` placeholders, or a function that receives the parameters, such as for plurals. */
export type TranslationValue = string | ((values: TranslationParams) => string)

/** The English text of every built-in string. Each key starts with the part of the package it belongs to. */
export const DEFAULT_TRANSLATIONS = {
  toaster_label: 'Notifications',
  toaster_label_with_hotkey: '{label} ({hotkey})',
  toaster_hotkey_alt: 'Alt',
  toaster_hotkey_ctrl: 'Ctrl',
  toaster_hotkey_meta: 'Meta',
  toaster_hotkey_shift: 'Shift',
  toaster_hotkey_separator: '+',
  toast_dismiss: 'Dismiss: {title}',
  toast_count: '×{count}',
  toast_type_default: '',
  toast_type_success: 'Success',
  toast_type_info: 'Info',
  toast_type_warning: 'Warning',
  toast_type_error: 'Error',
  toast_type_loading: '',

  error_toast_403: 'This action is unauthorized.',
  error_toast_419: 'This page has expired.',
  error_toast_419_description: 'Refresh the page and try again.',
  error_toast_429: 'Too many requests.',
  error_toast_429_description: 'Wait a moment and try again.',
  error_toast_5xx: 'Something went wrong.',
  error_toast_5xx_description: 'Try again later.',
  error_toast_network: 'You appear to be offline.',
  error_toast_network_description: 'Check your connection and try again.',

  // The bell's accessible name. `{count}` is the badge text ("99+"); a
  // function value also gets `number`, the raw count, for plurals.
  inbox_bell: 'Notifications',
  inbox_bell_new: 'Notifications, {count} new',
  // `{label}` is the bell's name above.
  inbox_bell_paused: '{label}, paused',

  // Shown when a completed item's `result.message` is null.
  inbox_result_done: 'Done',

  // Controls are named `inbox_item_control` with `{action}` (a control text
  // below) and `{title}`; tooltips show the control text alone.
  inbox_item_control: '{action}: {title}',
  inbox_mark_as_read: 'Mark as read',
  inbox_mark_as_unread: 'Mark as unread',
  inbox_archive: 'Archive',
  inbox_unarchive: 'Move to inbox',
  inbox_delete: 'Delete',
  inbox_select: 'Select: {title}',
  // Read by screen readers before the title of an unread item.
  inbox_unread_state: 'Unread',
  // Read before an announcement's title; its delete control removes it from this person's center
  // only.
  inbox_announcement: 'Announcement',
  inbox_announcement_remove: 'Remove',
  inbox_just_now: 'Just now',
  // `{count}`: the hidden items.
  inbox_show_more: 'Show {count} more',
  inbox_show_less: 'Show less',
  // `{time}` is such as "Tue 9:00 AM".
  inbox_snooze: 'Snooze',
  inbox_unsnooze: 'Unsnooze',
  inbox_snooze_until: 'Snooze until',
  inbox_snoozed_until: 'Snoozed until {time}',
  inbox_snooze_later_today: 'Later today',
  inbox_snooze_tomorrow: 'Tomorrow',
  inbox_snooze_next_week: 'Next week',
  // Announced when the times are recomputed at a click and the click snoozed nothing.
  inbox_snooze_times_updated: 'The times were updated',
  inbox_mute: 'Mute thread',
  inbox_unmute: 'Unmute thread',
  inbox_muted: 'Thread muted',
  // `{name}` is the newest actor; `{other}` the second; `{count}` the others
  // (a function value can pick a plural).
  inbox_actors_and_other: '{name} and {other}',
  inbox_actors_and_others: '{name} and {count} others',

  // The tab title while unread (`titleCount`): `{count}` is the badge text
  // ("99+"), `{number}` the raw count, `{title}` the page's title.
  inbox_title_count: '({count}) {title}',

  inbox_title: 'Notifications',
  inbox_all: 'All',
  inbox_unread: 'Unread',
  inbox_snoozed: 'Snoozed',
  inbox_archived: 'Archived',
  inbox_mark_all_as_read: 'Mark all as read',
  inbox_archive_all: 'Archive all',
  inbox_more_actions: 'More actions',
  inbox_categories: 'Categories',
  inbox_all_categories: 'All categories',
  // Pause menu. `{duration}` is such as "30 minutes" (a function value also
  // gets `minutes`); `{time}` is formatted as the snooze times. The last
  // text is announced when a pause ends while the page is open.
  inbox_pause: 'Pause notifications',
  inbox_pause_for: 'For {duration}',
  inbox_pause_tomorrow: 'Until tomorrow',
  inbox_paused_until: 'Notifications paused until {time}',
  inbox_resume: 'Resume',
  inbox_resumed: 'Notifications resumed',

  // `{count}`: the selected items (a function value can pick a plural).
  inbox_selection: 'Selected notifications',
  inbox_select_all: 'Select all',
  inbox_selected: '{count} selected',
  inbox_read_selected: 'Mark selected as read',
  inbox_unread_selected: 'Mark selected as unread',
  inbox_snooze_selected: 'Snooze selected',
  inbox_unsnooze_selected: 'Unsnooze selected',
  inbox_archive_selected: 'Archive selected',
  inbox_unarchive_selected: 'Move selected to inbox',
  inbox_delete_selected: 'Delete selected',
  inbox_clear_selection: 'Clear selection',

  // `inbox_empty_*` are per tab; `inbox_show_new` is the button for items that arrived while
  // scrolled.
  inbox_loading: 'Loading notifications…',
  inbox_empty: 'You have no notifications.',
  inbox_empty_unread: 'You have no unread notifications.',
  inbox_empty_snoozed: 'You have no snoozed notifications.',
  inbox_empty_archived: 'You have no archived notifications.',
  inbox_error: 'The notifications could not be loaded.',
  inbox_retry: 'Try again',
  inbox_show_new: '{count} new',
  inbox_view_all: 'View all notifications',
  inbox_update_failed: 'The notification could not be updated.',
  // The preferences table. `inbox_preferences_reload_failed` shows above a
  // table kept on screen after a failed reload.
  inbox_preferences_title: 'Notification preferences',
  inbox_preferences_category: 'Category',
  inbox_preferences_locked: 'Always on',
  inbox_preferences_global: 'All notifications',
  inbox_preferences_global_description:
    'Turn a channel off for every category, except those that are always on.',
  inbox_preferences_toggle: '{category}: {channel}',
  // A disabled switch's name adds why: `{label}` is the name above, `{reason}` the locked or
  // channel-off text.
  inbox_preferences_toggle_disabled: '{label}, {reason}',
  inbox_preferences_channel_off: '{channel} is turned off in {global}',
  // Push only sends what the inbox stores. `{channel}` and `{inbox}` are the push and in-app
  // labels.
  inbox_preferences_needs_inbox: 'Turn on {inbox} to use {channel}',
  inbox_preferences_empty: 'There are no notification preferences you can change.',
  inbox_preferences_loading: 'Loading preferences…',
  inbox_preferences_error: 'The preferences could not be loaded.',
  inbox_preferences_reload_failed: 'The latest preferences could not be loaded.',
  inbox_preferences_retry: 'Try again',
  inbox_preferences_save_failed: 'Your preferences could not be saved.',
  // The frequency column, shown only when the server offers digests. `{channel}` is the first
  // digest channel's label.
  inbox_preferences_frequency: 'Frequency',
  inbox_preferences_frequency_label: '{category}: frequency',
  inbox_preferences_frequency_instant: 'Instantly',
  inbox_preferences_frequency_hourly: 'Hourly digest',
  inbox_preferences_frequency_daily: 'Daily digest',
  inbox_preferences_frequency_weekly: 'Weekly digest',
  inbox_preferences_frequency_needs_digest_channel: 'Turn on {channel} to choose how often',
  inbox_preferences_frequency_invalid: 'This frequency is not offered any more.',
  // `{frequency}` is the frequency's text.
  inbox_preferences_frequency_unavailable: 'No digest channel is on for this category',
  inbox_preferences_frequency_not_offered: '{frequency} (no longer offered)',
  // Shown below the table when no hours editor does.
  inbox_preferences_zone_refused:
    'Your browser’s time zone could not be saved, so your digests keep the zone saved before.',
  // The hours editor, shown only when the server offers hours. `{day}` is
  // the weekday name in the locale; `{max}` is 4.
  inbox_preferences_hours: 'Notification hours',
  inbox_preferences_hours_description:
    'Outside these hours, emails wait and notifications arrive without a toast or a sound. Categories that are always on still send.',
  inbox_preferences_hours_start: 'From',
  inbox_preferences_hours_end: 'Until',
  inbox_preferences_hours_day: 'Notification hours on {day}',
  inbox_preferences_hours_off: 'Notifications wait all day',
  inbox_preferences_hours_add: 'Add hours',
  inbox_preferences_hours_add_label: 'Add hours on {day}',
  inbox_preferences_hours_remove: 'Remove',
  inbox_preferences_hours_remove_label: 'Remove {start} to {end} on {day}',
  inbox_preferences_hours_all_day: 'All day',
  inbox_preferences_hours_next_day: '{time} the next day',
  inbox_preferences_hours_invalid: 'Enter a start and an end time for each range.',
  inbox_preferences_hours_too_many: 'A day can have at most {max} ranges.',
  inbox_preferences_hours_empty_week:
    'Keep hours on at least one day while notification hours are on.',
  inbox_preferences_hours_not_saved: 'Your notification hours could not be saved.',
  // `{number}` counts from 1.
  inbox_preferences_hours_last_day: 'At least one day keeps its hours.',
  inbox_preferences_hours_no_room: 'No room for another range before midnight.',
  inbox_preferences_hours_start_label: '{day}, range {number}: from',
  inbox_preferences_hours_end_label: '{day}, range {number}: until',
  inbox_preferences_hours_zone: 'Times in {zone}',
  inbox_preferences_hours_zone_refused:
    'Your browser’s time zone could not be saved, so these times keep the zone saved before.',
  inbox_preferences_hours_off_note: 'These hours apply once notification hours are on.',
  inbox_preferences_hours_load_failed: 'Your notification hours could not be loaded.',
  inbox_preferences_hours_description_no_digests:
    'Outside these hours, notifications arrive without a toast or a sound. Categories that are always on still send.',
  // Web push. `{time}` is such as "5 minutes ago"; `{device}` is the device name above.
  inbox_push_device: 'Push notifications on this device',
  inbox_push_off:
    'Off. Turn them on to get notifications on this device, even when the app is closed.',
  inbox_push_on: 'On. This device gets the categories you chose for push notifications.',
  inbox_push_turn_on: 'Turn on for this device',
  inbox_push_turn_off: 'Turn off',
  inbox_push_turning_on: 'Turning on…',
  inbox_push_turning_off: 'Turning off…',
  inbox_push_blocked:
    "Notifications are blocked for this site. Allow them in your browser's site settings to turn on push notifications.",
  inbox_push_home_screen:
    'On iPhone and iPad, push notifications only work from the Home Screen. Tap Share, choose Add to Home Screen, and open the app from there.',
  inbox_push_insecure:
    'Push notifications need a secure connection. Open this site over HTTPS to turn them on.',
  inbox_push_brave:
    'Brave blocks push notifications until you turn on "Use Google services for push messaging" in its privacy settings. Turn it on, then try again.',
  inbox_push_failed: 'Push notifications could not be turned on for this device.',
  inbox_push_failed_off: 'Push notifications could not be turned off for this device.',
  inbox_push_retry: 'Try again',
  inbox_push_devices: 'Other devices with push notifications',
  inbox_push_device_name: '{browser} on {platform}',
  inbox_push_device_unknown: 'Unknown browser',
  inbox_push_device_active: 'Active {time}',
  inbox_push_device_active_now: 'Active just now',
  inbox_push_device_remove: 'Remove',
  inbox_push_device_remove_label: 'Remove {device}',
  inbox_push_remove_failed: 'The device could not be removed.',
  inbox_dismiss_error: 'Dismiss',
  inbox_load_more: 'Load more',
  inbox_today: 'Today',
  inbox_yesterday: 'Yesterday',

  // The arrival toast's link when the notification has no actions.
  inbox_toast_view: 'View',
  inbox_toast_view_alt: 'Also in your notifications.',
} satisfies Record<string, string>

export type TranslationKey = keyof typeof DEFAULT_TRANSLATIONS

/** A key `setTranslations` accepts: a built-in one, or `toast_type_<name>` for a custom toast type. */
export type TranslationOverrideKey = TranslationKey | `toast_type_${string}`

/** Texts by key: what `setTranslations` takes for the app and `NotificationsProvider`'s `labels` for one render. */
export type TranslationOverrides = Partial<Record<TranslationOverrideKey, TranslationValue>>

// No prototype, so a key such as __proto__ from JSON is stored like any other.
const translations: Record<string, TranslationValue> = Object.assign(
  Object.create(null),
  DEFAULT_TRANSLATIONS
)

/**
 * Changes built-in strings for the whole app. Keys left out keep their
 * text. With `replace`, the table resets to the English defaults plus
 * `overrides` (for a language switch).
 */
export function setTranslations(
  overrides: TranslationOverrides,
  opts: { replace?: boolean } = {}
): void {
  if (opts.replace) {
    for (const key of Object.keys(translations)) delete translations[key]
    Object.assign(translations, DEFAULT_TRANSLATIONS)
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) translations[key] = value
  }
}

/** Fills the `{name}` placeholders. Unknown ones stay as written. */
function replacePlaceholders(template: string, values: TranslationParams): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match
  )
}

/** The text of a translation value given in place of a key, such as a component prop. */
export function formatTranslation(value: TranslationValue, values: TranslationParams = {}): string {
  return typeof value === 'function' ? value(values) : replacePlaceholders(value, values)
}

/** Whether a key has a translation: a built-in one, or one the app registered. */
export function hasTranslation(key: string): boolean {
  return Object.hasOwn(translations, key)
}

/** The text of a key with its values. A key without a translation renders as the key. */
export function trans(key: TranslationOverrideKey, values: TranslationParams = {}): string {
  const value = Object.hasOwn(translations, key) ? translations[key] : undefined
  if (value === undefined) return key
  return formatTranslation(value, values)
}

/** A table's own entry for a key, never an inherited one. */
function ownEntry(
  table: TranslationOverrides | undefined,
  key: string
): TranslationValue | undefined {
  if (table === undefined || !Object.hasOwn(table, key)) return undefined
  return (table as Record<string, TranslationValue | undefined>)[key]
}

/** Resolves a key to its text, like `trans`. */
export type Translate = (key: TranslationOverrideKey, values?: TranslationParams) => string

/** `trans` with a table in front of the global one; keys the table lacks fall through. */
export function translatorFor(table: TranslationOverrides | undefined): Translate {
  if (table === undefined) return trans
  return (key, values = {}) => {
    const value = ownEntry(table, key)
    return value === undefined ? trans(key, values) : formatTranslation(value, values)
  }
}

/**
 * A component's `labels` with gaps filled from a translations table
 * (`keys` maps label names to translation keys). The given label wins.
 * Returns `labels` itself when nothing is added, so memoized children see
 * the same object.
 */
export function labelsFrom<Labels extends object>(
  labels: Labels | undefined,
  table: TranslationOverrides | undefined,
  keys: Readonly<Record<string, TranslationOverrideKey>>
): Labels | undefined {
  if (table === undefined) return labels
  let filled: Record<string, unknown> | undefined
  const given = labels as Record<string, unknown> | undefined
  for (const name of Object.keys(keys)) {
    if (given?.[name] !== undefined) continue
    const value = ownEntry(table, keys[name])
    if (value === undefined) continue
    filled ??= { ...given }
    filled[name] = value
  }
  return filled === undefined ? labels : (filled as Labels)
}
