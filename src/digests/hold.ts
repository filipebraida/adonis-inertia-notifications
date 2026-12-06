// Adapted from inertiaui/notifications (src/Listeners/HoldForDigest.php, src/Digest.php), MIT, ©
// Protone Media B.V.
import { preferenceCategory, undecided, type StoredPreferences } from '../inbox/preferences.js'
import type { NotifiableRef, ResolvedInboxDigests, ResolvedInboxPreferences } from '../types.js'
import type { InboxDigestFrequency, InboxWeekday } from '../wire.js'
import type { HoursDays } from './hours.js'
import type { ZoneMath } from './zone_math.js'

/**
 * Why and until when one channel of a send is held: the next digest of the category's frequency
 * (`null` for `instant`, held only by a pause or the hours), and the instant it may go out.
 *
 * A channel waiting for `unlessReadWithin()` is either in the first digest after the wait (`kind:
 * 'digest'`, `unlessRead`), or sent again on its own (`kind: 'redeliver'`).
 */
export type HoldDecision = {
  kind: 'digest' | 'redeliver'
  digestAt: Date | null
  sendAt: Date
  unlessRead?: true
  waitUntil?: Date
}

export type HeldItemInput = {
  sendId: string
  kind: 'digest' | 'redeliver' | 'push'
  channel: string
  category: string | null
  data: unknown
  key: string | null
  /** The group of a `collapse()` message only (`linkHeld()` matches it against collapse windows). */
  group: string | null
  unlessRead: boolean
  inInbox: boolean
  /** A mention: it passed a mute when sent, so the sender's mute check leaves it in (`false` by default). */
  mention?: boolean
  digestAt: Date | null
  sendAt: Date
  waitUntil?: Date | null
}

export type QuietNow = { pausedUntil: Date | null; hours: HoursDays | null }

/** Whether the person is not to be disturbed at `now`: paused, or outside their notification hours. The zone is read only when hours are on. */
export function silencedAt(quiet: QuietNow, zone: string, math: ZoneMath, now: Date): boolean {
  if (quiet.pausedUntil !== null && quiet.pausedUntil.getTime() > now.getTime()) return true
  return quiet.hours !== null && !math.withinHours(quiet.hours, zone, now)
}

/** Whether a channel of a category is held, and until when: held when the person gets the category in a digest (`null` reads as `instant`), or is paused or outside their hours now. */
export function holdDecision(input: {
  frequency: InboxDigestFrequency | null
  quiet: QuietNow
  zone: string
  schedule: { time: string; weekday: InboxWeekday }
  math: ZoneMath
  now: Date
}): HoldDecision | null {
  const { quiet, zone, schedule, math, now } = input
  const frequency = input.frequency ?? 'instant'
  if (frequency === 'instant' && !silencedAt(quiet, zone, math, now)) return null
  const digestAt = digestAtOf(frequency, schedule, zone, math, now)
  return { kind: 'digest', digestAt, sendAt: sendAtOf(quiet, zone, math, digestAt, now) }
}

/** The frequency a held channel follows: the category's digest frequency where it offers that channel, else `null`. */
export function heldFrequency(
  preferences: ResolvedInboxPreferences,
  digests: ResolvedInboxDigests,
  stored: StoredPreferences,
  category: string | null,
  channel: string
): InboxDigestFrequency | null {
  const entry = preferenceCategory(preferences, category)
  if (entry === undefined || undecided(preferences, entry, channel) === true) return null
  return stored.frequency(entry, digests)
}

/** How a channel that waits `minutes` for `unlessReadWithin()` is held: in the first digest after the wait ends, or, without a digest frequency, on its own at the end of the wait. */
export function waitDecision(input: {
  frequency: InboxDigestFrequency | null
  minutes: number
  quiet: QuietNow
  zone: string
  schedule: { time: string; weekday: InboxWeekday }
  math: ZoneMath
  now: Date
}): HoldDecision {
  const { quiet, zone, schedule, math, now } = input
  const ends = new Date(now.getTime() + input.minutes * 60_000)
  const digestAt = digestAtOf(input.frequency, schedule, zone, math, ends)
  if (digestAt === null) {
    return {
      kind: 'redeliver',
      digestAt: ends,
      sendAt: sendAtOf(quiet, zone, math, ends, now),
      waitUntil: ends,
    }
  }
  return {
    kind: 'digest',
    digestAt,
    sendAt: sendAtOf(quiet, zone, math, digestAt, now),
    unlessRead: true,
    waitUntil: ends,
  }
}

export function digestAtOf(
  frequency: InboxDigestFrequency | null,
  schedule: { time: string; weekday: InboxWeekday },
  zone: string,
  math: ZoneMath,
  now: Date
): Date | null {
  if (frequency === null || frequency === 'instant') return null
  return math.nextDigestAt(frequency, schedule, zone, now)
}

/** When a held item may go out: its digest (or now), moved past the pause and into the hours. A digest that came due during a pause goes when the pause ends. */
export function sendAtOf(
  quiet: QuietNow,
  zone: string,
  math: ZoneMath,
  digestAt: Date | null,
  now: Date
): Date {
  const from = digestAt !== null && digestAt.getTime() > now.getTime() ? digestAt : now
  return math.quietEndsAt(quiet, zone, from)
}

export function whoOf(target: NotifiableRef) {
  return { type: target.type, id: target.id, tenantId: target.tenantId ?? null }
}

/** An error as a log names it: name and code, never the message (a driver's error quotes the SQL and its values). */
export function errorIds(error: unknown): { name: string; code?: string } {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown }
  return {
    name: typeof name === 'string' ? name : 'Error',
    ...(typeof code === 'string' || typeof code === 'number' ? { code: String(code) } : {}),
  }
}
