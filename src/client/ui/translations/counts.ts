/** The English texts of the counts: the bell's name and the unread count in the tab title. */
export const COUNTS_TRANSLATIONS = {
  // The bell's accessible name. `{count}` is the badge text ("99+"); a
  // function value also gets `number`, the raw count, for plurals.
  inbox_bell: 'Notifications',
  inbox_bell_new: 'Notifications, {count} new',
  // `{label}` is the bell's name above.
  inbox_bell_paused: '{label}, paused',
  // The tab title while unread (`titleCount`): `{count}` is the badge text
  // ("99+"), `{number}` the raw count, `{title}` the page's title.
  inbox_title_count: '({count}) {title}',
} satisfies Record<string, string>
