/**
 * Compile-only (`pnpm typecheck`, tsconfig.types.json): the preferences and
 * pause options are typed for an app's `config/inbox.ts` without a cast, and
 * what they resolve to can be read without one. It is never executed.
 */
import { defineConfig } from 'adonis-inertia-notifications'
import type {
  InboxConfig,
  ResolvedInboxConfig,
  ResolvedPreferenceCategory,
  ResolvedPreferenceChannel,
  ResolvedPreferenceGroup,
} from 'adonis-inertia-notifications'

export const config = defineConfig({
  categories: {
    // Only a label, as before preferences existed.
    billing: { label: 'notifications.categories.billing' },
    account: { label: 'Account', locked: true, group: 'you' },
    team: { label: 'Team', description: 'Invites', channels: ['inbox'], optIn: true },
  },
  preferences: {
    channels: {
      inbox: { label: 'notifications.channels.inbox' },
      mail: { label: 'Email', via: ['mail'], globalSwitch: true },
    },
    groups: { you: { label: 'You', description: 'About your account' } },
  },
  pause: { presets: [30, 60, 'tomorrow'] },
})

export const off: InboxConfig = { pause: false }

export function read(resolved: ResolvedInboxConfig) {
  const channels: ResolvedPreferenceChannel[] = resolved.preferences?.channels ?? []
  const groups: ResolvedPreferenceGroup[] = resolved.preferences?.groups ?? []
  const categories: ResolvedPreferenceCategory[] = resolved.preferences?.categories ?? []
  const presets: Array<number | 'tomorrow'> = resolved.pause?.presets ?? []
  return { channels, groups, categories, presets }
}

export function rejects() {
  // @ts-expect-error a preset is minutes or 'tomorrow'
  defineConfig({ pause: { presets: ['later'] } })
  // @ts-expect-error pause is false or an object, never true
  defineConfig({ pause: true })
  // @ts-expect-error a channel's via is a list of channel names
  defineConfig({ preferences: { channels: { mail: { via: 'mail' } } } })
  // @ts-expect-error a typo in a channel's options (defineConfig takes a union)
  defineConfig({ preferences: { channels: { mail: { globalSwich: false } } } })
  // @ts-expect-error a typo in a group's options
  defineConfig({ preferences: { channels: {}, groups: { you: { label: 'You', descripton: '' } } } })
  // @ts-expect-error a typo in a category's options
  defineConfig({ categories: { team: { label: 'Team', optin: true } } })
}
