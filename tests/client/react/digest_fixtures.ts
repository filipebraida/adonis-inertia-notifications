import type {
  InboxDigestFrequency,
  InboxNotificationHours,
  InboxWeekday,
  PreferencesResponse,
} from '../../../src/wire.ts'

export type Days = Record<InboxWeekday, string[]>

/** A week: Monday to Friday 09:00-17:00 unless given, the weekend without hours. */
export const week = (over: Partial<Days> = {}): Days => ({
  monday: ['09:00-17:00'],
  tuesday: ['09:00-17:00'],
  wednesday: ['09:00-17:00'],
  thursday: ['09:00-17:00'],
  friday: ['09:00-17:00'],
  saturday: [],
  sunday: [],
  ...over,
})

/** No day with hours. */
export const EMPTY_WEEK: Days = {
  monday: [],
  tuesday: [],
  wednesday: [],
  thursday: [],
  friday: [],
  saturday: [],
  sunday: [],
}

export const hours = (over: Partial<Days> = {}, enabled = false): InboxNotificationHours => ({
  enabled,
  days: week(over),
})

/**
 * A table with digests: the inbox, and email (with its own switch) as the digest
 * channel; `billing` offers both and has a frequency, `comments` only the
 * inbox (no frequency) in the `social` group, `security` is locked. The
 * notification hours are off with the week above, unless given (`null`
 * leaves the key out, as with the hours off). No `timezone` key, so the
 * saves carry no zone.
 */
export function digestTable({
  frequency = 'daily',
  mail = true,
  mailSwitch = true,
  frequencies = ['instant', 'hourly', 'daily', 'weekly'],
  notificationHours = hours(),
  allLocked = false,
}: {
  frequency?: InboxDigestFrequency
  /** The billing category's email choice. */
  mail?: boolean
  /** Email's own switch. */
  mailSwitch?: boolean
  frequencies?: InboxDigestFrequency[] | null
  notificationHours?: InboxNotificationHours | null
  /** Every category locked: the table is "empty". */
  allLocked?: boolean
} = {}): PreferencesResponse {
  return {
    channels: [
      {
        key: 'inbox',
        label: 'In the app',
        globalSwitch: false,
        enabled: true,
        digest: false,
        inbox: true,
        push: false,
      },
      {
        key: 'mail',
        label: 'Email',
        globalSwitch: true,
        enabled: mailSwitch,
        digest: true,
        inbox: false,
        push: false,
      },
    ],
    groups: [{ key: 'social', label: 'Social', description: 'People you work with.' }],
    categories: [
      {
        key: 'billing',
        label: 'Billing',
        description: 'Invoices and receipts.',
        group: null,
        locked: allLocked,
        channels: { inbox: true, mail },
        frequency: allLocked ? null : frequency,
      },
      {
        key: 'comments',
        label: 'Comments',
        description: null,
        group: 'social',
        locked: allLocked,
        channels: { inbox: true },
        frequency: null,
      },
      {
        key: 'security',
        label: 'Security',
        description: null,
        group: null,
        locked: true,
        channels: { inbox: true, mail: true },
        frequency: null,
      },
    ],
    ...(frequencies === null ? {} : { frequencies }),
    ...(notificationHours === null ? {} : { notificationHours }),
  }
}
