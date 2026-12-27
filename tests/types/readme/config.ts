/**
 * Compile-only mirror of the documentation's configuration example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  table: 'inbox_notifications',
  notifiableType: 'users',
  routePrefix: '/_notifications',
  sharedProp: 'inbox',
  flashKey: 'notifications',
  perPage: 20,
  maxPerPage: 100,
  pruneAfterDays: 90,
  actions: { unread: true, archive: true, delete: true, complete: true, snooze: true, mute: true },
  // false: toast and inbox texts are sent as written, never through ctx.i18n
  translate: true,
  categories: {},
  // true: a chip per category; or a chosen subset: ['billing', { key: 'deploys', label: 'Releases' }]
  categoryFilter: false,
  tabs: [],
  selectable: true,
  // findNotifiable: (search) => User.find(search), who `inbox:send` sends to (see "Try a notification out")
  // the table of muted threads (see "Mute a thread")
  mutesTable: 'inbox_mutes',
  // the table of the preferences and the pause (see "Preferences")
  preferencesTable: 'inbox_preferences',
  // the table of the web push devices (see "Web push")
  pushTable: 'inbox_push_subscriptions',
  // { comments: { limit: 5, seconds: 60 } }: needs @adonisjs/limiter (see "Throttle a category")
  throttle: {},
  throttleStore: null,
  // { channels: { inbox: { label: 'In the app' } } } turns preferences on (see "Preferences")
  // {} or { presets: [30, 60, 120, 'tomorrow'] } turns pausing on (see "Pause notifications")
  pause: false,
  // push: { publicKey, privateKey, subject } turns web push on (see "Web push")
  // localeOf: async (owner) => locale, each person's language (see "Push texts in the user's language")
  // timezoneOf: async (owner) => zone, each person's time zone (see "Time zones")
  // notificationHours: {} turns notification hours on (see "Notification hours")
  // digests: { url, notifiableOf } turns digests on (see "Digests"); needs preferences
  // the table of the held mail (see "Digests")
  digestTable: 'inbox_digest_items',
  // announcements: { audiences: {...} } turns announcements on (see "Announcements")
  // the tables of the announcements and of each person's state of them
  announcementsTable: 'inbox_announcements',
  announcementStatesTable: 'inbox_announcement_states',
})
// #endregion
