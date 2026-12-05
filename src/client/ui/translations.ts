// Adapted from inertiaui/notifications (js/translations.ts), MIT, © Protone Media B.V.

export type TranslationParams = Record<string, unknown>

/** A string with `{name}` placeholders, or a function that receives the parameters, such as for plurals. */
export type TranslationValue = string | ((values: TranslationParams) => string)

/**
 * The English text of every built-in string. Each key starts with the part
 * of the package it belongs to. The notification center adds its keys
 * (`inbox_*`) as its parts land.
 */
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

  // The accessible name of the bell. `{count}` is the count as the badge
  // shows it, such as "99+"; a function value also receives `number`, the
  // count itself, for plurals.
  inbox_bell: 'Notifications',
  inbox_bell_new: 'Notifications, {count} new',
  // The bell while notifications are paused: `{label}` is its name above.
  inbox_bell_paused: '{label}, paused',

  // What a completed item shows when its result has no text (`result.message`
  // is null: completed by the server API without a message).
  inbox_result_done: 'Done',

  // An item. The controls' accessible names are `inbox_item_control` with
  // `{action}` (one of the control texts below) and `{title}`; their
  // tooltips show the control text alone.
  inbox_item_control: '{action}: {title}',
  inbox_mark_as_read: 'Mark as read',
  inbox_mark_as_unread: 'Mark as unread',
  inbox_archive: 'Archive',
  inbox_unarchive: 'Move to inbox',
  inbox_delete: 'Delete',
  inbox_select: 'Select: {title}',
  // Read by screen readers before the title of an unread item.
  inbox_unread_state: 'Unread',
  // An announcement (Stage 7): read by screen readers before its title,
  // and its delete control, which takes it out of this person's center only.
  inbox_announcement: 'Announcement',
  inbox_announcement_remove: 'Remove',
  // The relative time of an item less than a minute old.
  inbox_just_now: 'Just now',
  // The toggle of a group of items (`{count}`: the hidden ones).
  inbox_show_more: 'Show {count} more',
  inbox_show_less: 'Show less',
  // Snoozing an item: the controls, the name of the group of times
  // (`inbox_snooze_until`), the built-in times, and the line that replaces
  // the relative time of a snoozed item (`{time}`, such as "Tue 9:00 AM").
  inbox_snooze: 'Snooze',
  inbox_unsnooze: 'Unsnooze',
  inbox_snooze_until: 'Snooze until',
  inbox_snoozed_until: 'Snoozed until {time}',
  inbox_snooze_later_today: 'Later today',
  inbox_snooze_tomorrow: 'Tomorrow',
  inbox_snooze_next_week: 'Next week',
  // Said to screen readers when the times, open for a while, are counted
  // again at a click and replaced by fresh ones (the click snoozed nothing).
  inbox_snooze_times_updated: 'The times were updated',
  // Muting the thread (`group`) of an item, and the note of a muted one.
  inbox_mute: 'Mute thread',
  inbox_unmute: 'Unmute thread',
  inbox_muted: 'Thread muted',
  // The actors of an item that later ones collapsed into: the newest one's
  // `{name}` and the other's (`{other}`), or the number of the others
  // (`{count}`; a function value can pick a plural).
  inbox_actors_and_other: '{name} and {other}',
  inbox_actors_and_others: '{name} and {count} others',

  // The tab's title while notifications are unread (the `titleCount` alert):
  // `{count}` is the count as the badge shows it ("99+"), `{number}` the
  // count itself (for plurals), `{title}` the page's own title.
  inbox_title_count: '({count}) {title}',

  // The header of the panel and of the list page: its title (the panel's
  // name), the bulk actions, the tabs and the category chips.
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
  // Pausing notifications, in the "More actions" menu: the name of the group
  // of times, a time in minutes (`{duration}`, such as "30 minutes" or
  // "1 hour"; a function value also receives `minutes`), the time that ends
  // tomorrow morning, the line shown while paused (`{time}`, as the snooze
  // times show it), and its button; what a live region says when a pause
  // ends while the page is open.
  inbox_pause: 'Pause notifications',
  inbox_pause_for: 'For {duration}',
  inbox_pause_tomorrow: 'Until tomorrow',
  inbox_paused_until: 'Notifications paused until {time}',
  inbox_resume: 'Resume',
  inbox_resumed: 'Notifications resumed',

  // The selection bar (`{count}`: the selected items; a function value can
  // pick a plural).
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

  // The notification center's panel: its list states (`inbox_empty_*` by
  // tab), the button of the items that arrived while the list was scrolled
  // (`{count}`), the link to the full page, and a failed action.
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
  // The preferences table: its caption, the heading of its first column,
  // the badge of a locked category, the row of the channels' own switches,
  // a switch's accessible name (`{category}` and `{channel}`, their labels),
  // the text when nothing can be changed (every category is locked), and
  // its states. `inbox_preferences_reload_failed` shows above a table kept
  // on screen when loading it again failed.
  inbox_preferences_title: 'Notification preferences',
  inbox_preferences_category: 'Category',
  inbox_preferences_locked: 'Always on',
  inbox_preferences_global: 'All notifications',
  inbox_preferences_global_description:
    'Turn a channel off for every category, except those that are always on.',
  inbox_preferences_toggle: '{category}: {channel}',
  // A disabled switch's name adds why (`{label}` is the name above,
  // `{reason}` the locked badge's text or the channel off), so it is heard
  // when the switch takes focus. `{channel}` and `{global}` are labels.
  inbox_preferences_toggle_disabled: '{label}, {reason}',
  inbox_preferences_channel_off: '{channel} is turned off in {global}',
  // Why a push switch is disabled while the category is off in the app
  // (push only sends what the inbox stores): `{channel}` and `{inbox}` are
  // the labels of the push and in-app channels.
  inbox_preferences_needs_inbox: 'Turn on {inbox} to use {channel}',
  inbox_preferences_empty: 'There are no notification preferences you can change.',
  inbox_preferences_loading: 'Loading preferences…',
  inbox_preferences_error: 'The preferences could not be loaded.',
  inbox_preferences_reload_failed: 'The latest preferences could not be loaded.',
  inbox_preferences_retry: 'Try again',
  // A preference switch that could not be saved (it went back).
  inbox_preferences_save_failed: 'Your preferences could not be saved.',
  // The frequency column (only while the server offers digests): its
  // heading, a menu's accessible name (`{category}` is its label), the
  // options, why a menu is disabled while the user gets the category on no
  // digest channel (`{channel}` is the first digest channel's label), and a
  // frequency the server refused.
  inbox_preferences_frequency: 'Frequency',
  inbox_preferences_frequency_label: '{category}: frequency',
  inbox_preferences_frequency_instant: 'Instantly',
  inbox_preferences_frequency_hourly: 'Hourly digest',
  inbox_preferences_frequency_daily: 'Daily digest',
  inbox_preferences_frequency_weekly: 'Weekly digest',
  inbox_preferences_frequency_needs_digest_channel: 'Turn on {channel} to choose how often',
  inbox_preferences_frequency_invalid: 'This frequency is not offered any more.',
  // Why a menu is disabled when no digest channel can be named, and the
  // current frequency once it is no longer offered (`{frequency}` is its text).
  inbox_preferences_frequency_unavailable: 'No digest channel is on for this category',
  inbox_preferences_frequency_not_offered: '{frequency} (no longer offered)',
  // A browser zone the server refused, below the table when no hours
  // editor shows (the editor says it otherwise).
  inbox_preferences_zone_refused:
    'Your browser’s time zone could not be saved, so your digests keep the zone saved before.',
  // The notification hours editor (only while the server offers them):
  // its heading and description, a range's time fields, a day's switch
  // (`{day}` is the weekday's name in the locale), a day without hours, the
  // add and remove buttons and their names (`{start}`, `{end}`, `{day}`),
  // the end of the whole day and of a range past midnight (`{time}`), and
  // what the server's rules refuse (`{max}` is 4).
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
  // Why a control does nothing: the last day with hours (its switch, its
  // last range's remove) and an add without room before midnight; each
  // time field's name (`{number}` counts from 1); the zone the hours run
  // in, and a browser zone the server refused; the description in an app
  // without digests, where emails do not wait.
  inbox_preferences_hours_last_day: 'At least one day keeps its hours.',
  inbox_preferences_hours_no_room: 'No room for another range before midnight.',
  inbox_preferences_hours_start_label: '{day}, range {number}: from',
  inbox_preferences_hours_end_label: '{day}, range {number}: until',
  inbox_preferences_hours_zone: 'Times in {zone}',
  inbox_preferences_hours_zone_refused:
    'Your browser’s time zone could not be saved, so these times keep the zone saved before.',
  // While the hours are off (the days stay editable): they apply once on.
  inbox_preferences_hours_off_note: 'These hours apply once notification hours are on.',
  inbox_preferences_hours_load_failed: 'Your notification hours could not be loaded.',
  inbox_preferences_hours_description_no_digests:
    'Outside these hours, notifications arrive without a toast or a sound. Categories that are always on still send.',
  // Web push on this device, below the preferences table: the control's
  // name, its text per state, its button per state; then the user's other
  // devices (`{browser}`, `{platform}`, `{time}` such as "5 minutes ago",
  // `{device}` the name above), and the toast of a removal that failed.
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
  // The list page: its button of the next page, and its day headings.
  inbox_load_more: 'Load more',
  inbox_today: 'Today',
  inbox_yesterday: 'Yesterday',

  // The link of a notification's arrival toast when the notification has no
  // actions of its own, and what it tells screen readers.
  inbox_toast_view: 'View',
  inbox_toast_view_alt: 'Also in your notifications.',
} satisfies Record<string, string>

export type TranslationKey = keyof typeof DEFAULT_TRANSLATIONS

/**
 * A key `setTranslations` accepts: a built-in one, or the word announced
 * before the title of a custom toast type, such as `toast_type_deployment`.
 */
export type TranslationOverrideKey = TranslationKey | `toast_type_${string}`

/**
 * Texts by translation key: what `setTranslations` takes for the whole app,
 * and what `NotificationsProvider`'s `labels` takes for one render (one
 * request, on a server).
 */
export type TranslationOverrides = Partial<Record<TranslationOverrideKey, TranslationValue>>

// Without a prototype, so a key such as __proto__ from a JSON file is stored like any other key.
const translations: Record<string, TranslationValue> = Object.assign(
  Object.create(null),
  DEFAULT_TRANSLATIONS
)

/**
 * Changes built-in strings for the whole app. Keys left out keep their
 * current text. With `replace`, the table is the English defaults and then
 * `overrides`: nothing of an earlier call stays (a language switch, where
 * the new table may be partial or `{}` for English).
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

/** Fills the `{name}` placeholders. Unknown ones stay as written, so a typo is easy to spot. */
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

/** A table's own entry for a key: never something inherited (`constructor`, `__proto__`). */
function ownEntry(
  table: TranslationOverrides | undefined,
  key: string
): TranslationValue | undefined {
  if (table === undefined || !Object.hasOwn(table, key)) return undefined
  return (table as Record<string, TranslationValue | undefined>)[key]
}

/** Resolves a key to its text, like `trans`. */
export type Translate = (key: TranslationOverrideKey, values?: TranslationParams) => string

/**
 * `trans` with a table in front of the global one: a key the table has is
 * formatted from it, any other falls through to `setTranslations` and the
 * defaults. For the texts that have no label prop of their own (the
 * Toaster's shortcut words).
 */
export function translatorFor(table: TranslationOverrides | undefined): Translate {
  if (table === undefined) return trans
  return (key, values = {}) => {
    const value = ownEntry(table, key)
    return value === undefined ? trans(key, values) : formatTranslation(value, values)
  }
}

/**
 * A component's `labels` with the gaps filled from a table of translations
 * (`keys` maps each label name to its translation key): the label given
 * wins, then the table's text; what neither has is left out, for the
 * global translations to answer. Returns `labels` itself when the table
 * adds nothing, so a memoized child sees no new object.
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
