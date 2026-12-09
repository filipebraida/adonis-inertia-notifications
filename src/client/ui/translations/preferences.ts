/** The English texts of the preferences table and the notification hours editor. */
export const PREFERENCES_TRANSLATIONS = {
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
} satisfies Record<string, string>
