// Adapted from inertiaui/notifications (src/Listeners/HoldForDigest.php, src/Digest.php), MIT, © Protone Media B.V.
import { preferenceCategory, undecided, type StoredPreferences } from '../inbox/preferences.js'
import type { NotifiableRef, ResolvedInboxDigests, ResolvedInboxPreferences } from '../types.js'
import type { InboxDigestFrequency, InboxWeekday } from '../wire.js'
import type { HoursDays } from './hours.js'
import type { ZoneMath } from './zone_math.js'

/**
 * Why and until when one channel of a send is held (Task 5 of Stage 6):
 * the next digest of the category's frequency (`null` for `instant`, held
 * only because the person is paused or outside their hours), and the
 * instant it may go out, past the pause and into the hours.
 *
 * A channel that waits for `unlessReadWithin()` (Task 8): in a digest
 * (`kind: 'digest'`, `unlessRead: true`, the first digest after the wait
 * ends), else sent again on its own (`kind: 'redeliver'`, `digestAt` =
 * the end of the wait, `sendAt` that, past the pause and into the hours).
 */
export type HoldDecision = {
  kind: 'digest' | 'redeliver'
  digestAt: Date | null
  sendAt: Date
  unlessRead?: true
  /** The end of an `unlessReadWithin()` wait (Task 8 review m-2). */
  waitUntil?: Date
}

/** One held message, as `manager.hold()` writes it (one row per send and channel). */
export type HeldItemInput = {
  /** The id the send's inbox row is stored under (decision 4). */
  sendId: string
  kind: 'digest' | 'redeliver' | 'push'
  /** The Facteur channel held. */
  channel: string
  category: string | null
  /** The inbox message's `toData()`, the digest's content. */
  data: unknown
  key: string | null
  /** The group of a `collapse()` message only (`linkHeld()` matches it against collapse windows). */
  group: string | null
  unlessRead: boolean
  /** Whether the inbox stores this send for the owner (its verdict allowed it). */
  inInbox: boolean
  /** A mention: it passed a mute when sent, so the sender's mute check leaves it in (`false` by default). */
  mention?: boolean
  digestAt: Date | null
  sendAt: Date
  /** The end of an `unlessReadWithin()` wait: a reschedule never sends it before (Task 8 review m-2). */
  waitUntil?: Date | null
}

/** What quiets the person now: a running pause, their hours while they turned them on. */
export type QuietNow = { pausedUntil: Date | null; hours: HoursDays | null }

/**
 * Whether the person is not to be disturbed at `now` (REF `DoNotDisturb`):
 * paused, or outside their notification hours in their zone. The zone is
 * read only when hours are on.
 */
export function silencedAt(quiet: QuietNow, zone: string, math: ZoneMath, now: Date): boolean {
  if (quiet.pausedUntil !== null && quiet.pausedUntil.getTime() > now.getTime()) return true
  return quiet.hours !== null && !math.withinHours(quiet.hours, zone, now)
}

/**
 * Whether a channel of a category is held, and until when (REF
 * `HoldForDigest::digestAt`, `Digest::hold`): held when the person gets
 * the category in a digest (`frequency` other than `instant`; `null` reads
 * as `instant`, a category without a digest), or is paused or outside
 * their hours now. `digestAt` is the next digest (or `null`), `sendAt`
 * that time, or now, moved past the pause and into the hours.
 */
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

/**
 * The frequency a held channel of a category follows: the category's
 * digest frequency where it offers that channel's column, else `null`
 * (held only by a pause or the hours, as `instant`). The rule of
 * `holdPlan()` at hold time and of `reschedule()` after a change.
 */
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

/**
 * How a channel that waits `minutes` for `unlessReadWithin()` is held
 * (Task 8, decision 8): with a digest frequency, in the first digest after
 * the wait ends, left out if read by then; otherwise (`instant`, or no
 * digest for the category) on its own, at the end of the wait, past the
 * pause and into the hours.
 */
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

/** The next digest of `frequency` after `now`; `null` for `instant` (or `null`). */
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

/**
 * When a held item may go out: its digest (`now` once that came, or
 * without one), moved past the pause and into the hours (REF
 * `DoNotDisturbSchedule::endsAt`). A digest that came due during a pause
 * goes when the pause ends, not at the next digest.
 */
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

/** The owner as a log names it: identifiers only. */
export function whoOf(target: NotifiableRef) {
  return { type: target.type, id: target.id, tenantId: target.tenantId ?? null }
}

/**
 * An error as a log of the send path names it: its name and code, never
 * its message (a driver's error quotes the SQL, and the values in it).
 */
export function errorIds(error: unknown): { name: string; code?: string } {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown }
  return {
    name: typeof name === 'string' ? name : 'Error',
    ...(typeof code === 'string' || typeof code === 'number' ? { code: String(code) } : {}),
  }
}
