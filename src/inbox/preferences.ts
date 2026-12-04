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

/**
 * Whether the config marks the category `locked` (always sent, never a
 * choice): it goes through a mute and every preference, whether or not
 * preferences are on.
 */
export function isLockedCategory(
  categories: ResolvedInboxConfig['categories'],
  category: string | null
): boolean {
  if (category === null || !Object.hasOwn(categories, category)) return false
  return categories[category]?.locked === true
}

/**
 * One stored row, as read: `enabled` is `null` on a settings row or a row
 * without a value. `settings` and `tenant_id` are only read while digests
 * or notification hours are on.
 */
export type PreferenceRow = {
  category: string
  channel: string
  enabled: unknown
  settings?: unknown
  tenant_id?: string
}

/**
 * The features that add to the preferences (Stage 6): `null` each while
 * off. Both off, the listing and the saves are those of Stage 5.
 */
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
 * An owner's stored rows in one tenant, read once: the choices by
 * `category` then `channel`, and the channel switches. A row without a
 * value (`null`) counts as no row: the default applies.
 */
export class StoredPreferences {
  #choices = new Map<string, Map<string, boolean>>()
  #switches = new Map<string, boolean>()
  #frequencies = new Map<string, unknown>()
  #categorySettings = new Map<string, Record<string, unknown>>()
  #person: Record<string, unknown> = {}

  constructor(rows: PreferenceRow[] = []) {
    for (const row of rows) {
      // The person's row (tenant `''`) is read along when its settings are.
      if (row.category === ANY && row.channel === ANY) {
        if (row.tenant_id === '') this.#person = readSettings(row.settings)
        continue
      }
      // A category's settings row in the owner's tenant: its frequency.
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
   * what is stored, else on (off for an opt-in category). A locked category
   * is always on.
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
   * How often the category's digest channels reach the owner: `null` for
   * a category without a digest (not `digest: true`, locked, or digests
   * off); what is stored when the config still offers it, else `instant`
   * (REF `ChecksPreferences.php:83-90`).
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

  /**
   * The settings of the category's `(category, '*')` row as stored (the
   * frequency there whether or not the config still offers it), when they
   * were read; `undefined` without the row.
   */
  categorySettings(key: string): Record<string, unknown> | undefined {
    return this.#categorySettings.get(key)
  }

  /** The settings of the person's `('*', '*')` row of tenant `''`, when they were read. */
  get personSettings(): Record<string, unknown> {
    return this.#person
  }
}

/**
 * The zone saved in the person's settings, in its spelling; `null`
 * without one, or for a value that is not a zone.
 */
export function savedZone(settings: Record<string, unknown>): string | null {
  return canonicalTimeZone(settings.timezone)
}

/**
 * Whether two zones are the same zone: what `Intl` resolves each to, so an
 * alias pair (`Asia/Kolkata`, `Asia/Calcutta`) is not a change.
 */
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
 * The person's notification hours as saved: off until turned on, and each
 * day the config's until saved. A stored day that is not a valid list of
 * ranges reads as the config's day.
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
 * The table a user is offered: while web push is off (its keys unset), a
 * column that covers only `push` would be a switch that does nothing, so it
 * is left out of the channels and of every category, and a save to it is
 * ignored as for any channel not offered. Its stored choices stay, and
 * apply again once push is on. A column that also covers a Facteur channel
 * stays. With push on (keys, or a test's `fakePush()`), the table as
 * configured.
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
 * What a send of `category` through `facteurChannel` needs to know before
 * reading anything: `true` when the preferences cannot refuse it (a
 * category that is not in the table or is locked, a channel no preference
 * channel covers, or one the category does not offer), otherwise the
 * preference channel whose choice decides.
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
 * The listing of the table, for one owner, with its texts translated.
 * `hookZone` is what the app's `timezoneOf` answers for the owner (`null`
 * without a hook or an answer): it outranks the zone saved, so `timezone`
 * names the zone the hours and digests really run in (final review B, I-1).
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
      // `push` in `via` is web push (decision 14 of Stage 5), only accepted while configured.
      push: channel.via.includes(PUSH_CHANNEL),
    })),
    // Only groups that have categories, in the order of the config.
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
    // Each key only while its feature is on (off = absent, not null).
    ...(digests ? { frequencies: offeredFrequencies(digests) } : {}),
    ...(hours ? { notificationHours: savedHours(person, hours.days) } : {}),
    ...(readsSettings(features) ? { timezone: hookZone ?? savedZone(person) } : {}),
  }
}

/**
 * The frequencies a save changes: a category with a digest, a frequency
 * the config offers (`instant` included), different from the effective
 * one. The rest is ignored, as in the reference
 * (`UpdatesPreferences.php:157-167`); the route refuses an unoffered
 * frequency first.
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
 * The frequencies a save writes: each one it may set whose value differs
 * from the one stored on the row (Task 3 review m-3), not only from the
 * effective one: `instant` over a frequency the config no longer offers
 * is written, so offering that frequency again does not silently bring
 * it back. Without the row, the frequency is written even when it is the
 * default: a save running alongside may be inserting the row, and the
 * last save must win.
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
 * What a save changes: the choices and switches it may set (a category in
 * the table, not locked, on a channel it offers; a channel with a switch)
 * whose value differs from the effective one. The rest is ignored, not
 * refused, as in the reference.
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
 * The cells a save writes: what changes (`changesOf`), and what it asks
 * for where no row holds a value yet, even at the default (Task 5 review
 * m-1): a save running alongside may be inserting that row, and the
 * write makes the two conflict, so the later save wins. Only what
 * `changesOf` returns is a change (the event).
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

/**
 * The owner of a pause: the person, in no tenant. Preferences are per owner
 * and tenant, but a pause is read and written on the owner's `('*', '*')`
 * row of tenant `''`, whatever tenant it is asked from (decision 2 of
 * Stage 4).
 */
export function pauseOwner(target: NotifiableRef): NotifiableRef {
  return { type: target.type, id: target.id, tenantId: null }
}

/**
 * The settings of a `('*', '*')` row as read: drivers hand JSON back parsed
 * (pg, mysql2) or as a string (SQLite). Anything that is not an object,
 * including a string that does not parse, reads as no settings.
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

/**
 * The end of a pause still running at `now`, from the settings
 * (`paused_until`, ISO in UTC); `null` without one, or when its end has
 * come: there is no job that ends a pause (decision 16 of Stage 4).
 */
export function activePause(settings: Record<string, unknown>, now: number): Date | null {
  const value = settings.paused_until
  if (typeof value !== 'string') return null
  const time = Date.parse(value)
  if (Number.isNaN(time) || time <= now) return null
  return new Date(time)
}
