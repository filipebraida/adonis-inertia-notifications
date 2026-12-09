/** The English texts of the list: the header, the items, the selection bar and the panel. */
export const INBOX_TRANSLATIONS = {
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
  inbox_dismiss_error: 'Dismiss',
  inbox_load_more: 'Load more',
  inbox_today: 'Today',
  inbox_yesterday: 'Yesterday',
} satisfies Record<string, string>
