/**
 * Compile-only mirror of the README's digests configuration example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the README block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
interface UserRow {
  id: number
  locale: string | null
  timezone: string | null
  notificationTargets(): Record<string, unknown>
}
declare const User: { find(id: string): Promise<UserRow | null> }
declare const env: { get(key: 'APP_URL'): string }

// #region readme
// config/inbox.ts
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  categories: {
    comments: { label: 'Comments', digest: true }, // the user picks how often its mail comes
    billing: { label: 'Billing', digest: true },
    account: { label: 'Account and security', locked: true }, // never held
  },
  // Digests need the preferences table: the frequency is one of its columns.
  preferences: {
    channels: { inbox: { label: 'In the app' }, mail: { label: 'Email' } },
  },
  // Each user may turn on hours they accept notifications in (07:00-22:00 to start).
  notificationHours: { days: { saturday: [], sunday: [] } },
  digests: {
    url: env.get('APP_URL'), // the absolute base of the links in a digest
    // Who Facteur sends an owner's digest to; null forgets their held mail.
    notifiableOf: (owner) => User.find(owner.id),
    inboxUrl: '/notifications',
    preferencesUrl: '/settings/notifications',
    // time: '08:00', weekday: 'monday', timezone: 'UTC', channels: ['mail'],
  },
  // Optional: each person's zone and language, from your own users table.
  timezoneOf: (owner) => User.find(owner.id).then((user) => user?.timezone),
  localeOf: (owner) => User.find(owner.id).then((user) => user?.locale),
})
// #endregion
