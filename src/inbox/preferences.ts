// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.: how stored
// choices resolve against the defaults (`src/StoredPreferences.php`), the
// verdict of a category on a channel (`src/Concerns/ChecksPreferences.php`),
// the listing (`src/Concerns/ListsPreferences.php`) and what a save keeps and
// changes (`src/Concerns/UpdatesPreferences.php`).
import {
  ANY,
  canonicalTimeZone,
  DIGEST_FREQUENCIES,
  hoursDayProblem,
  PUSH_CHANNEL,
  WEEKDAYS,
} from '../define_config.js'
import type { HoursDays } from '../digests/hours.js'
import { translate, type Translator } from '../i18n.js'
import type {
  InboxPreferencesChanged,
  NotifiableRef,
  PreferencesResponse,
  PreferencesUpdate,
  ResolvedInboxConfig,
  ResolvedInboxDigests,
  ResolvedInboxNotificationHours,
  ResolvedInboxPreferences,
  ResolvedPreferenceCategory,
  ResolvedPreferenceChannel,
} from '../types.js'
import type { InboxDigestFrequency, InboxNotificationHours } from '../wire.js'

/** The name of the package's inbox channel in Facteur (`InboxChannel.name`). */
export const INBOX_CHANNEL = 'inbox'

/** Whether the config marks the category `locked`: always sent, never a choice, whether or not preferences are on. */
export function isLockedCategory(
  categories: ResolvedInboxConfig['categories'],
  category: string | null
): boolean {
  if (category === null || !Object.hasOwn(categories, category)) return false
  return categories[category]?.locked === true
}

/**
 * One stored row, as read: `enabled` is `null` on a settings row. `settings`
 * and `tenant_id` are only read while digests or notification hours are on.
 */
export type PreferenceRow = {
  category: string
  channel: string
  enabled: unknown
  settings?: unknown
  tenant_id?: string
}

/** The features that add to the preferences, `null` each while off. */
export type PreferenceFeatures = {
  digests: ResolvedInboxDigests | null
  hours: ResolvedInboxNotificationHours | null
}

/** Digests and notification hours both off. */
export const NO_FEATURES: PreferenceFeatures = Object.freeze({ digests: null, hours: null })

/** Whether the person's settings (hours, zone) are read and written: either feature on. */
export function readsSettings(features: PreferenceFeatures): boolean {
  return features.digests !== null || features.hours !== null
}

/**
 * An owner's stored rows in one tenant, read once: the choices by category
 * then channel, and the channel switches. A row with a `null` value counts
 * as no row.
 */
export class StoredPreferences {
  #choices = new Map<string, Map<string, boolean>>()
  #switches = new Map<string, boolean>()
  #frequencies = new Map<string, unknown>()
  #categorySettings = new Map<string, Record<string, unknown>>()
  #person: Record<string, unknown> = {}

  constructor(rows: PreferenceRow[] = []) {
    for (const row of rows) {
      if (row.category === ANY && row.channel === ANY) {
        if (row.tenant_id === '') this.#person = readSettings(row.settings)
        continue
      }
      if (row.channel === ANY && row.settings !== undefined) {
        const settings = readSettings(row.settings)
        this.#categorySettings.set(row.category, settings)
        if (settings.frequency !== undefined)
          this.#frequencies.set(row.category, settings.frequency)
      }
      if (row.enabled === null || row.enabled === undefined) continue
      // MySQL and SQLite hand booleans back as 0/1.
      const enabled = Boolean(row.enabled)
      if (row.category === ANY) {
        if (row.channel !== ANY) this.#switches.set(row.channel, enabled)
        continue
      }
      if (row.channel === ANY) continue
      let byChannel = this.#choices.get(row.category)
      if (!byChannel) this.#choices.set(row.category, (byChannel = new Map()))
      byChannel.set(row.channel, enabled)
    }
  }

  /**
   * The choice of a category on a channel, without the channel's switch:
   * what is stored, else on (off for an opt-in category). Locked is always on.
   */
  choice(category: ResolvedPreferenceCategory, channel: string): boolean {
    if (category.locked) return true
    return this.#choices.get(category.key)?.get(channel) ?? !category.optIn
  }

  /** Whether a row holds the category's choice on the channel (`null` rows do not). */
  storesChoice(category: string, channel: string): boolean {
    return this.#choices.get(category)?.has(channel) ?? false
  }

  /** Whether a row holds the channel's switch. */
  storesSwitch(channel: string): boolean {
    return this.#switches.has(channel)
  }

  /** A channel's own switch: what is stored, else on; always on without a switch. */
  channelEnabled(channel: ResolvedPreferenceChannel): boolean {
    if (!channel.globalSwitch) return true
    return this.#switches.get(channel.key) ?? true
  }

  /**
   * How often the category's digest channels reach the owner: `null` for a
   * category without a digest; what is stored if the config still offers
   * it, else `instant`.
   */
  frequency(
    category: ResolvedPreferenceCategory,
    digests: ResolvedInboxDigests | null
  ): InboxDigestFrequency | null {
    if (!digests || !category.digest) return null
    const stored = this.#frequencies.get(category.key)
    return (digests.frequencies as unknown[]).includes(stored)
      ? (stored as InboxDigestFrequency)
      : 'instant'
  }

  /** The settings of the category's `(category, '*')` row as stored, even a frequency the config no longer offers; `undefined` without the row. */
  categorySettings(key: string): Record<string, unknown> | undefined {
    return this.#categorySettings.get(key)
  }

  /** The settings of the person's `('*', '*')` row of tenant `''`, when they were read. */
  get personSettings(): Record<string, unknown> {
    return this.#person
  }
}

/** The zone saved in the person's settings; `null` without one or when it is not a zone. */
export function savedZone(settings: Record<string, unknown>): string | null {
  return canonicalTimeZone(settings.timezone)
}

/** Whether two zones resolve to the same zone in `Intl`, so an alias pair (`Asia/Kolkata`, `Asia/Calcutta`) is no change. */
export function sameZone(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b
  const resolved = (zone: string) => {
    try {
      return new Intl.DateTimeFormat(undefined, { timeZone: zone }).resolvedOptions().timeZone
    } catch {
      return zone
    }
  }
  return resolved(a) === resolved(b)
}

/**
 * The person's notification hours as saved: off until turned on, each day
 * the config's until saved. An invalid stored day reads as the config's.
 */
export function savedHours(
  settings: Record<string, unknown>,
  defaults: HoursDays
): InboxNotificationHours {
  const raw = settings.notification_hours
  const saved =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as { enabled?: unknown; days?: unknown })
      : {}
  const days = (typeof saved.days === 'object' && saved.days !== null ? saved.days : {}) as Record<
    string,
    unknown
  >
  const week = {} as HoursDays
  for (const day of WEEKDAYS) {
    const ranges = days[day]
    week[day] =
      ranges !== undefined && hoursDayProblem(day, ranges) === null
        ? [...(ranges as string[])]
        : [...defaults[day]]
  }
  return { enabled: saved.enabled === true, days: week }
}

/** The frequencies a user is offered, `instant` first, in the canonical order. */
export function offeredFrequencies(digests: ResolvedInboxDigests): InboxDigestFrequency[] {
  return DIGEST_FREQUENCIES.filter(
    (frequency) => frequency === 'instant' || digests.frequencies.includes(frequency)
  )
}

const offWhilePushOff = new WeakMap<ResolvedInboxPreferences, ResolvedInboxPreferences>()

/**
 * The table a user is offered. While web push is off, a column that covers
 * only `push` would switch nothing, so it is left out of the channels and
 * categories, and a save to it is ignored. Its stored choices stay. With
 * push on, the table as configured.
 */
export function offeredPreferences(
  preferences: ResolvedInboxPreferences,
  pushOn: boolean
): ResolvedInboxPreferences {
  if (pushOn) return preferences
  let offered = offWhilePushOff.get(preferences)
  if (offered) return offered
  const hidden = new Set(
    preferences.channels
      .filter(
        (channel) => channel.via.length > 0 && channel.via.every((via) => via === PUSH_CHANNEL)
      )
      .map((channel) => channel.key)
  )
  offered =
    hidden.size === 0
      ? preferences
      : {
          ...preferences,
          channels: preferences.channels.filter((channel) => !hidden.has(channel.key)),
          categories: preferences.categories.map((category) => ({
            ...category,
            channels: category.channels.filter((channel) => !hidden.has(channel)),
          })),
        }
  offWhilePushOff.set(preferences, offered)
  return offered
}

/** The preference channel that covers a Facteur channel (the first one whose `via` names it). */
export function coveringChannel(
  preferences: ResolvedInboxPreferences,
  facteurChannel: string
): ResolvedPreferenceChannel | undefined {
  return preferences.channels.find((channel) => channel.via.includes(facteurChannel))
}

/** The Facteur channels the preferences cover, each once, in config order. */
export function coveredChannels(preferences: ResolvedInboxPreferences): string[] {
  return [...new Set(preferences.channels.flatMap((channel) => channel.via))]
}

/** A category of the preferences table, by key; `undefined` for any other value. */
export function preferenceCategory(
  preferences: ResolvedInboxPreferences,
  category: string | null
): ResolvedPreferenceCategory | undefined {
  if (category === null) return undefined
  return preferences.categories.find((entry) => entry.key === category)
}

/**
 * Tells whether a send of `category` through `facteurChannel` needs a read:
 * `true` when the preferences cannot refuse it (category not in the table
 * or locked, channel not covered or not offered), otherwise the preference
 * channel whose choice decides.
 */
export function undecided(
  preferences: ResolvedInboxPreferences,
  category: ResolvedPreferenceCategory | undefined,
  facteurChannel: string
): ResolvedPreferenceChannel | true {
  if (!category || category.locked) return true
  const channel = coveringChannel(preferences, facteurChannel)
  if (!channel || !category.channels.includes(channel.key)) return true
  return channel
}

/** The verdict once read: off when the channel's switch is off, else the choice. */
export function verdict(
  stored: StoredPreferences,
  category: ResolvedPreferenceCategory,
  channel: ResolvedPreferenceChannel
): boolean {
  return stored.channelEnabled(channel) && stored.choice(category, channel.key)
}

/**
 * The listing of the table for one owner, with its texts translated.
 * `hookZone` is the app's `timezoneOf` answer, if any; it outranks the saved
 * zone, so `timezone` is the zone hours and digests really run in.
 */
export function preferencesResponse(
  preferences: ResolvedInboxPreferences | null,
  stored: StoredPreferences,
  translator: Translator,
  features: PreferenceFeatures = NO_FEATURES,
  hookZone: string | null = null
): PreferencesResponse {
  if (!preferences) return { channels: [], groups: [], categories: [] }
  const text = (value: string) => translate(value, {}, translator)
  const used = new Set(preferences.categories.map((category) => category.group))
  const { digests, hours } = features
  const person = stored.personSettings
  return {
    channels: preferences.channels.map((channel) => ({
      key: channel.key,
      label: text(channel.label),
      globalSwitch: channel.globalSwitch,
      enabled: stored.channelEnabled(channel),
      digest: digests !== null && digests.channels.includes(channel.key),
      inbox: channel.via.includes(INBOX_CHANNEL),
      push: channel.via.includes(PUSH_CHANNEL),
    })),
    groups: preferences.groups
      .filter((group) => used.has(group.key))
      .map((group) => ({
        key: group.key,
        label: text(group.label),
        description: group.description === null ? null : text(group.description),
      })),
    categories: preferences.categories.map((category) => ({
      key: category.key,
      label: text(category.label),
      description: category.description === null ? null : text(category.description),
      group: category.group,
      locked: category.locked,
      channels: Object.fromEntries(
        category.channels.map((channel) => [channel, stored.choice(category, channel)])
      ),
      frequency: stored.frequency(category, digests),
    })),
    // Absent, not null, while the feature is off.
    ...(digests ? { frequencies: offeredFrequencies(digests) } : {}),
    ...(hours ? { notificationHours: savedHours(person, hours.days) } : {}),
    ...(readsSettings(features) ? { timezone: hookZone ?? savedZone(person) } : {}),
  }
}

/**
 * The frequencies a save changes: a category with a digest, a frequency the
 * config offers (`instant` included), different from the effective one. The
 * rest is ignored.
 */
export function frequencyChangesOf(
  preferences: ResolvedInboxPreferences,
  stored: StoredPreferences,
  update: PreferencesUpdate,
  digests: ResolvedInboxDigests | null
): Record<string, InboxDigestFrequency> {
  const changes: Record<string, InboxDigestFrequency> = {}
  if (!digests || typeof update.frequencies !== 'object' || update.frequencies === null) {
    return changes
  }
  const offered = offeredFrequencies(digests)
  for (const [key, frequency] of Object.entries(update.frequencies)) {
    const category = preferenceCategory(preferences, key)
    if (!category || !offered.includes(frequency)) continue
    const current = stored.frequency(category, digests)
    if (current === null || current === frequency) continue
    changes[key] = frequency
  }
  return changes
}

/**
 * The frequencies a save writes: each one it may set that differs from the
 * stored one, not only from the effective one, so `instant` over a frequency
 * the config no longer offers is written. Without the row, it is written even
 * at the default: a concurrent save may be inserting the row, and the last
 * save must win.
 */
export function frequencyWritesOf(
  preferences: ResolvedInboxPreferences,
  stored: StoredPreferences,
  update: PreferencesUpdate,
  digests: ResolvedInboxDigests | null
): Record<string, InboxDigestFrequency> {
  const writes: Record<string, InboxDigestFrequency> = {}
  if (!digests || typeof update.frequencies !== 'object' || update.frequencies === null) {
    return writes
  }
  const offered = offeredFrequencies(digests)
  for (const [key, frequency] of Object.entries(update.frequencies)) {
    const category = preferenceCategory(preferences, key)
    if (!category || !offered.includes(frequency)) continue
    if (stored.frequency(category, digests) === null) continue
    if (stored.categorySettings(key)?.frequency === frequency) continue
    writes[key] = frequency
  }
  return writes
}

/**
 * What a save changes: the choices and switches it may set (a category in the
 * table, not locked, on a channel it offers; a channel with a switch) that
 * differ from the effective value. The rest is ignored.
 */
export function changesOf(
  preferences: ResolvedInboxPreferences,
  stored: StoredPreferences,
  update: PreferencesUpdate
): Omit<InboxPreferencesChanged, 'target'> {
  const categories: InboxPreferencesChanged['categories'] = {}
  for (const [key, byChannel] of Object.entries(update.preferences ?? {})) {
    const category = preferenceCategory(preferences, key)
    if (!category || category.locked || typeof byChannel !== 'object' || byChannel === null) {
      continue
    }
    for (const [channel, enabled] of Object.entries(byChannel)) {
      if (typeof enabled !== 'boolean' || !category.channels.includes(channel)) continue
      if (stored.choice(category, channel) === enabled) continue
      categories[key] = { ...categories[key], [channel]: enabled }
    }
  }
  const channels: InboxPreferencesChanged['channels'] = {}
  for (const [key, enabled] of Object.entries(update.channels ?? {})) {
    const channel = preferences.channels.find((entry) => entry.key === key)
    if (!channel || !channel.globalSwitch || typeof enabled !== 'boolean') continue
    if (stored.channelEnabled(channel) !== enabled) channels[key] = enabled
  }
  return { categories, channels }
}

/**
 * The cells a save writes: what changes (`changesOf`), plus what it asks for
 * where no row holds a value yet, even at the default, so a concurrent insert
 * conflicts and the later save wins. Only `changesOf` is a change (the event).
 */
export function cellWritesOf(
  preferences: ResolvedInboxPreferences,
  stored: StoredPreferences,
  update: PreferencesUpdate
): Omit<InboxPreferencesChanged, 'target'> {
  const { categories, channels } = changesOf(preferences, stored, update)
  const writes = {
    categories: Object.fromEntries(
      Object.entries(categories).map(([key, byChannel]) => [key, { ...byChannel }])
    ),
    channels: { ...channels },
  }
  for (const [key, byChannel] of Object.entries(update.preferences ?? {})) {
    const category = preferenceCategory(preferences, key)
    if (!category || category.locked || typeof byChannel !== 'object' || byChannel === null) {
      continue
    }
    for (const [channel, enabled] of Object.entries(byChannel)) {
      if (typeof enabled !== 'boolean' || !category.channels.includes(channel)) continue
      if (stored.storesChoice(key, channel)) continue
      writes.categories[key] = { ...writes.categories[key], [channel]: enabled }
    }
  }
  for (const [key, enabled] of Object.entries(update.channels ?? {})) {
    const channel = preferences.channels.find((entry) => entry.key === key)
    if (!channel || !channel.globalSwitch || typeof enabled !== 'boolean') continue
    if (!stored.storesSwitch(key)) writes.channels[key] = enabled
  }
  return writes
}

/** The owner of a pause: the person, in no tenant. A pause lives on the `('*', '*')` row of tenant `''`, whatever tenant it is asked from. */
export function pauseOwner(target: NotifiableRef): NotifiableRef {
  return { type: target.type, id: target.id, tenantId: null }
}

/**
 * The settings of a `('*', '*')` row: pg and mysql2 hand JSON back parsed,
 * SQLite as a string. Anything that is not an object reads as no settings.
 */
export function readSettings(raw: unknown): Record<string, unknown> {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return {}
    }
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** The end of a pause still running at `now` (`paused_until`, ISO in UTC); `null` without one or once it has ended. */
export function activePause(settings: Record<string, unknown>, now: number): Date | null {
  const value = settings.paused_until
  if (typeof value !== 'string') return null
  const time = Date.parse(value)
  if (Number.isNaN(time) || time <= now) return null
  return new Date(time)
}
