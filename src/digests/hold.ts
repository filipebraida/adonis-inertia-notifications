// Adapted from inertiaui/notifications (src/Listeners/HoldForDigest.php, src/Digest.php), MIT, © Protone Media B.V.
import type { NotifiableRef } from '../types.js'
import type { InboxDigestFrequency, InboxWeekday } from '../wire.js'
import type { HoursDays } from './hours.js'
import type { ZoneMath } from './zone_math.js'

/**
 * Why and until when one channel of a send is held (Task 5 of Stage 6):
 * the next digest of the category's frequency (`null` for `instant`, held
 * only because the person is paused or outside their hours), and the
 * instant it may go out, past the pause and into the hours.
 */
export type HoldDecision = { kind: 'digest'; digestAt: Date | null; sendAt: Date }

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
  digestAt: Date | null
  sendAt: Date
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
  const digestAt =
    frequency === 'instant' ? null : math.nextDigestAt(frequency, schedule, zone, now)
  return { kind: 'digest', digestAt, sendAt: math.quietEndsAt(quiet, zone, digestAt ?? now) }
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
