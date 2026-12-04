/**
 * Compile-only (`pnpm typecheck`, tsconfig.types.json): the digests and
 * notification hours options are typed for an app's `config/inbox.ts`
 * without a cast, what they resolve to can be read without one, and the
 * wire types of Stage 6 are public from the root entry and `./wire`. It is
 * never executed.
 */
import { defineConfig, InboxDigestNotification } from 'adonis-inertia-notifications'
import type {
  InboxDigestFrequency,
  InboxDigestsConfig,
  InboxNotificationHours,
  InboxWeekday,
  PreferencesResponse,
  PreferencesUpdate,
  ResolvedInboxConfig,
  ResolvedInboxDigests,
  ResolvedInboxNotificationHours,
} from 'adonis-inertia-notifications'
import type * as wire from 'adonis-inertia-notifications/wire'

declare const env: { get(key: string): string | undefined }
declare const User: { find(id: string): Promise<{ id: number; timezone: string | null } | null> }

export const config = defineConfig({
  categories: {
    team: { label: 'Team', digest: true },
    account: { label: 'Account', locked: true },
  },
  preferences: { channels: { inbox: {}, mail: { label: 'Email' } } },
  digestTable: 'inbox_digest_items',
  timezoneOf: async (owner) => {
    const user = await User.find(owner.id)
    return user?.timezone
  },
  notificationHours: { days: { saturday: [], sunday: ['10:00-18:00'] } },
  digests: {
    channels: ['mail'],
    frequencies: ['daily', 'weekly'],
    time: '08:00',
    weekday: 'monday',
    timezone: 'UTC',
    url: env.get('APP_URL') ?? 'http://localhost:3333',
    inboxUrl: '/notifications',
    preferencesUrl: null,
    notification: async () => ({
      default: class Digest extends InboxDigestNotification {
        renderMail() {
          return { subject: this.digest.subject, html: '<p>branded</p>', text: 'branded' }
        }
      },
    }),
    notifiableOf: (owner) => User.find(owner.id),
    redeliver: { invite: async () => ({ default: class Invite {} }) },
    lease: 600,
    batch: 100,
  },
})

export const off = defineConfig({ notificationHours: false })

export function read(resolved: ResolvedInboxConfig) {
  const digests: ResolvedInboxDigests | null = resolved.digests
  const hours: ResolvedInboxNotificationHours | null = resolved.notificationHours
  const monday: string[] | undefined = hours?.days.monday
  const table: string = resolved.digestTable
  const digest: boolean | undefined = resolved.preferences?.categories[0].digest
  const zone = resolved.timezoneOf?.({ type: 'users', id: '1' })
  return { digests, monday, table, digest, zone }
}

export const block: InboxDigestsConfig = { url: 'https://acme.test', notifiableOf: () => null }

const frequency: InboxDigestFrequency = 'hourly'
const day: InboxWeekday = 'sunday'
const hours: InboxNotificationHours = {
  enabled: true,
  days: {
    monday: ['07:00-22:00'],
    tuesday: [],
    wednesday: [],
    thursday: [],
    friday: [],
    saturday: [],
    sunday: ['22:00-02:00'],
  },
}

// A Stage 5 answer, without the new keys, is still a response.
export const before: PreferencesResponse = {
  channels: [
    {
      key: 'mail',
      label: 'Email',
      globalSwitch: true,
      enabled: true,
      digest: false,
      inbox: false,
      push: false,
    },
  ],
  groups: [],
  categories: [
    {
      key: 'team',
      label: 'Team',
      description: null,
      group: null,
      locked: false,
      channels: { mail: true },
      frequency: null,
    },
  ],
}

// With digests and hours on.
export const after: wire.PreferencesResponse = {
  ...before,
  channels: [{ ...before.channels[0], digest: true }],
  categories: [{ ...before.categories[0], frequency }],
  frequencies: ['instant', 'hourly', 'daily', 'weekly'],
  notificationHours: hours,
  timezone: 'America/Sao_Paulo',
}

export const update: PreferencesUpdate = {
  frequencies: { team: 'daily' },
  timezone: 'America/Sao_Paulo',
  notificationHours: { enabled: true, days: { [day]: ['09:00-17:00'] } },
}
