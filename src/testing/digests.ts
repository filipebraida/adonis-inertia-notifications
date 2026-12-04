// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.: the digest
// and notification hours assertions (`assertDigestFrequency`,
// `assertHeldForDigest`, `assertNothingHeldForDigest`, `assertDigestSent`,
// `assertNoDigestSent`, `assertWithinNotificationHours`,
// `assertOutsideNotificationHours` in `src/Testing/InteractsWithNotificationCenter.php`).
import { digestOf } from '../digests/digest_mark.js'
import type { DigestManager } from '../digests/digest_manager.js'
import type { InboxManager } from '../inbox/inbox_manager.js'
import type {
  InboxDigest,
  InboxDigestEntry,
  InboxDigestFrequency,
  InboxDigestRun,
  InboxHeldItem,
  NotifiableRef,
  ResolvedInboxConfig,
} from '../types.js'
import type { TestChannel } from './channel.js'
import type { ToastAssert } from './toasts.js'

/**
 * The part of the manager the digest helpers read: any `InboxManager` fits,
 * such as the app's `adonis-inertia-notifications/services/main`. It is
 * passed in, not resolved here, so this entry imports no AdonisJS module.
 */
export type DigestAssertManager = {
  config: Pick<ResolvedInboxConfig, 'digests'>
  digests: Pick<DigestManager, 'held' | 'sendDue'>
}

/** What `assertDigestFrequency` reads. */
export type DigestFrequencyAssertManager = Pick<InboxManager, 'preferencesFor'> & {
  config: Pick<ResolvedInboxConfig, 'digests'>
}

/** What the notification hours helpers read. */
export type NotificationHoursAssertManager = Pick<InboxManager, 'quietState' | 'zoneMath'> & {
  config: Pick<ResolvedInboxConfig, 'notificationHours'>
}

/**
 * A title, or a test of a held item. A title matches the title as the
 * notification gave it (a translation key or a literal) or that title
 * formatted with its values, untranslated.
 */
export type HeldMatcher = string | ((item: InboxHeldItem) => boolean)

/**
 * A title, or a test of one entry of a digest (and the whole digest). A
 * title matches the entry's title as sent (translated), as the
 * notification gave it, or formatted with its values, untranslated.
 */
export type DigestMatcher = string | ((entry: InboxDigestEntry, digest: InboxDigest) => boolean)

const DIGESTS_OFF = 'digests are off (no "digests" in config/inbox.ts)'
const HOURS_OFF = 'notification hours are off (no "notificationHours" in config/inbox.ts)'

function fail(assert: ToastAssert, message: string): never {
  assert.fail(message)
  // `assert.fail` of @japa/assert throws; a plain object might not.
  throw new Error(message)
}

/** `users:1`, or `users:1 in tenant "org-9"`. */
function owner(target: { type: string; id: string | number; tenantId?: unknown }): string {
  const who = `${target.type}:${target.id}`
  return target.tenantId === null || target.tenantId === undefined || target.tenantId === ''
    ? who
    : `${who} in tenant "${String(target.tenantId)}"`
}

const tenantOf = (tenantId: unknown) =>
  tenantId === null || tenantId === undefined ? '' : String(tenantId)

/** The inbox's own formatting without a translator: `{name}` filled from the values. */
function interpolate(text: string, values: Record<string, unknown>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match
  )
}

/** The title of a held item, as given, and formatted with its values. */
function titlesOf(item: InboxHeldItem): { given: string; formatted: string } | null {
  const data = item.data as { title?: unknown; titleValues?: unknown; actor?: unknown } | null
  if (!data || typeof data.title !== 'string') return null
  const values = { ...((data.titleValues as Record<string, unknown> | undefined) ?? {}) }
  // A collapsed send names its actor: the held item has that one.
  const actor = data.actor as { name?: unknown } | null | undefined
  if (!Object.hasOwn(values, 'actors') && typeof actor?.name === 'string')
    values.actors = actor.name
  return { given: data.title, formatted: interpolate(data.title, values) }
}

const heldMatches = (matcher: HeldMatcher) => (item: InboxHeldItem) => {
  if (typeof matcher !== 'string') return matcher(item) === true
  const titles = titlesOf(item)
  return titles !== null && (titles.given === matcher || titles.formatted === matcher)
}

/** `"Invoice {number} paid" (mail, sent at 2027-01-14T08:00:00.000Z)`. */
function heldText(item: InboxHeldItem): string {
  const title = titlesOf(item)?.given ?? `a ${item.kind} item`
  return `${JSON.stringify(title)} (${item.channel}, sent at ${item.sendAt.toISOString()})`
}

/** What is held for a digest (a pause or the hours too): not what waits for `unlessReadWithin()`. */
async function heldForDigest(
  assert: ToastAssert,
  inbox: DigestAssertManager,
  target: NotifiableRef,
  expected: string
): Promise<InboxHeldItem[]> {
  if (!inbox.config.digests) fail(assert, `${expected}, but ${DIGESTS_OFF}`)
  const items = await inbox.digests.held(target)
  return items.filter((item) => item.kind === 'digest')
}

/** The sends among the items: one per send id, whatever its channels. */
const sendsOf = (items: InboxHeldItem[]) => new Set(items.map((item) => item.sendId)).size

/**
 * Fails unless a mail (or another digest channel's message) of the target,
 * in its tenant, is held: for a digest, the end of a pause or the start of
 * the notification hours. It matches a title (as the notification gave it,
 * or formatted with its values, untranslated) or a predicate given the
 * held item (`InboxHeldItem`: `category`, `digestAt`, `sendAt`, `data`…).
 * `channel` narrows to one Facteur channel; `times` asks for that many
 * sends. A mail waiting for `unlessReadWithin()` is not held for a digest.
 * Fails while digests are off. The message lists what is held instead.
 *
 *   await assertHeldForDigest(assert, inbox, target, 'Invoice {number} paid')
 */
export async function assertHeldForDigest(
  assert: ToastAssert,
  inbox: DigestAssertManager,
  target: NotifiableRef,
  matcher: HeldMatcher,
  options: { channel?: string; times?: number } = {}
): Promise<void> {
  const what =
    typeof matcher === 'string' ? JSON.stringify(matcher) : 'a send matching the predicate'
  const on = options.channel === undefined ? '' : ` on "${options.channel}"`
  const times =
    options.times === undefined ? '' : ` ${options.times} ${options.times === 1 ? 'time' : 'times'}`
  const expected = `Expected ${what} to be held for a digest${on}${times} for ${owner(target)}`
  const all = await heldForDigest(assert, inbox, target, expected)
  const mine =
    options.channel === undefined ? all : all.filter((item) => item.channel === options.channel)
  const count = sendsOf(mine.filter(heldMatches(matcher)))
  if (options.times === undefined ? count > 0 : count === options.times) return
  if (all.length === 0) fail(assert, `${expected}, but nothing is held for ${owner(target)}`)
  if (options.times !== undefined && count > 0) {
    fail(assert, `${expected}, but it is held ${count} ${count === 1 ? 'time' : 'times'}`)
  }
  fail(
    assert,
    `${expected}, but it is not held. Held for ${owner(target)}: ${all.map(heldText).join(', ')}`
  )
}

/**
 * Fails if anything of the target, in its tenant, is held for a digest (a
 * pause or the hours). Fails while digests are off.
 */
export async function assertNothingHeldForDigest(
  assert: ToastAssert,
  inbox: DigestAssertManager,
  target: NotifiableRef
): Promise<void> {
  const expected = `Expected nothing to be held for a digest for ${owner(target)}`
  const all = await heldForDigest(assert, inbox, target, expected)
  if (all.length === 0) return
  fail(
    assert,
    `${expected}, but ${all.length} ${all.length === 1 ? 'is' : 'are'}: ${all.map(heldText).join(', ')}`
  )
}

/** The digests a test channel received, oldest first, with their tenant. */
function digestsIn(channel: TestChannel<any, any>) {
  const found: Array<{ digest: InboxDigest; tenantId: string }> = []
  for (const sent of channel.sent) {
    const digest = digestOf(sent.message)
    if (digest) found.push({ digest, tenantId: tenantOf(sent.tenantId ?? digest.owner.tenantId) })
  }
  return found
}

const digestOwnedBy =
  (target: NotifiableRef) =>
  ({ digest, tenantId }: { digest: InboxDigest; tenantId: string }) =>
    digest.owner.type === target.type &&
    digest.owner.id === String(target.id) &&
    tenantId === tenantOf(target.tenantId)

const entriesOf = (digest: InboxDigest) => digest.sections.flatMap((section) => section.items)

const entryMatches = (matcher: DigestMatcher, digest: InboxDigest) => (entry: InboxDigestEntry) =>
  typeof matcher === 'string'
    ? entry.title === matcher ||
      entry.source?.title === matcher ||
      entry.source?.untranslatedTitle === matcher
    : matcher(entry, digest) === true

const digestOwnerText = ({ digest, tenantId }: { digest: InboxDigest; tenantId: string }) =>
  `to ${owner({ ...digest.owner, tenantId })}`

/**
 * Fails unless the test channel received a digest for the target, in its
 * tenant: any digest, or one with an entry that matches a title (as sent,
 * as the notification gave it, or formatted with its values, untranslated)
 * or a predicate given the entry and the digest. A digest is what
 * `InboxDigestNotification` (or the app's subclass) built; a mail sent at
 * once is not one. Send the due digests first (`sendDueDigests`).
 *
 *   assertDigestSent(assert, sentMail, target, 'Invoice INV-7 paid')
 */
export function assertDigestSent(
  assert: ToastAssert,
  channel: TestChannel<any, any>,
  target: NotifiableRef,
  matcher?: DigestMatcher
): void {
  const all = digestsIn(channel)
  const mine = all.filter(digestOwnedBy(target))
  const ok =
    matcher === undefined
      ? mine.length > 0
      : mine.some(({ digest }) => entriesOf(digest).some(entryMatches(matcher, digest)))
  if (ok) return
  const what =
    matcher === undefined
      ? ''
      : typeof matcher === 'string'
        ? ` with ${JSON.stringify(matcher)}`
        : ' with an item matching the predicate'
  const expected = `Expected a digest to ${owner(target)} on "${channel.name}"${what}`
  if (all.length === 0) {
    const others = channel.sent.length
    fail(
      assert,
      `${expected}, but no digest was sent${others === 0 ? '' : ` (${others} other ${others === 1 ? 'send' : 'sends'} on "${channel.name}")`}`
    )
  }
  if (mine.length === 0) {
    fail(
      assert,
      `${expected}, but no digest was sent to ${owner(target)}. Digests sent: ${all.map(digestOwnerText).join(', ')}`
    )
  }
  const titles = [
    ...new Set(
      mine.flatMap(({ digest }) => entriesOf(digest).map((entry) => JSON.stringify(entry.title)))
    ),
  ]
  fail(
    assert,
    `${expected}, but the ${mine.length === 1 ? 'digest sent lists' : 'digests sent list'}: ${titles.join(', ')}`
  )
}

/**
 * Fails if the test channel received a digest for the target in its tenant
 * or, without a target, for anyone.
 */
export function assertNoDigestSent(
  assert: ToastAssert,
  channel: TestChannel<any, any>,
  target?: NotifiableRef
): void {
  const all = digestsIn(channel)
  const found = target === undefined ? all : all.filter(digestOwnedBy(target))
  if (found.length === 0) return
  const to = target === undefined ? '' : ` to ${owner(target)}`
  fail(
    assert,
    `Expected no digest${to} on "${channel.name}", but ${found.length} ${found.length === 1 ? 'was' : 'were'}: ${found.map(digestOwnerText).join(', ')}`
  )
}

/**
 * Sends the digests (and what waits for `unlessReadWithin()`) due at `at`,
 * as the scheduled `inbox:digests:send` would, and answers what it did.
 * Throws while digests are off, so a test cannot pass for want of them.
 */
export async function sendDueDigests(
  inbox: DigestAssertManager,
  at: Date
): Promise<InboxDigestRun> {
  if (!inbox.config.digests) throw new Error(`sendDueDigests(): ${DIGESTS_OFF}`)
  return inbox.digests.sendDue({ now: at })
}

/**
 * Fails unless the target gets the category, in its tenant, with that
 * frequency: what it saved, else `instant`. Fails for a category that is
 * not in the preferences table, or offers no digest (no `digest: true`,
 * locked, or no digest channel), and while digests are off.
 */
export async function assertDigestFrequency(
  assert: ToastAssert,
  inbox: DigestFrequencyAssertManager,
  target: NotifiableRef,
  category: string,
  frequency: InboxDigestFrequency
): Promise<void> {
  const expected = `Expected "${category}" to be sent ${frequency} for ${owner(target)}`
  if (!inbox.config.digests) fail(assert, `${expected}, but ${DIGESTS_OFF}`)
  const table = await inbox.preferencesFor(target)
  const entry = table.categories.find((candidate) => candidate.key === category)
  if (!entry) {
    const known = table.categories.map((candidate) => candidate.key).join(', ')
    fail(
      assert,
      `${expected}, but the category "${category}" is not in the preferences table (it has: ${known})`
    )
  }
  if (entry.frequency === null) {
    fail(
      assert,
      `${expected}, but the category "${category}" offers no digest (it needs "digest: true", no lock, and a channel of "digests.channels")`
    )
  }
  if (entry.frequency === frequency) return
  fail(assert, `${expected}, but it is sent ${entry.frequency}`)
}

/** `Wednesday 23:00 in UTC; Wednesday: 07:00-22:00`: the local time and that day's hours. */
function localText(at: Date, zone: string, days: Record<string, string[]>): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    weekday: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at)
  const part = (type: string) => parts.find((one) => one.type === type)?.value ?? ''
  const weekday = part('weekday')
  const ranges = days[weekday.toLowerCase()] ?? []
  return `${weekday} ${part('hour')}:${part('minute')} in ${zone}; ${weekday}: ${ranges.length === 0 ? 'no hours' : ranges.join(', ')}`
}

async function withinHours(
  assert: ToastAssert,
  inbox: NotificationHoursAssertManager,
  target: NotifiableRef,
  at: Date,
  expected: string
): Promise<{ within: boolean; detail: string } | null> {
  if (!inbox.config.notificationHours) fail(assert, `${expected}, but ${HOURS_OFF}`)
  const state = await inbox.quietState(target)
  if (state.hours === null) return null
  const math = inbox.zoneMath
  if (math === null)
    fail(assert, `${expected}, but the time math is not loaded (is luxon installed?)`)
  return {
    within: math.withinHours(state.hours, state.timezone, at),
    detail: localText(at, state.timezone, state.hours),
  }
}

/**
 * Fails unless `at` (now by default) is within the target person's
 * notification hours, in their zone. Hours the person never turned on are
 * no limit: it passes. Fails while notification hours are off.
 */
export async function assertWithinNotificationHours(
  assert: ToastAssert,
  inbox: NotificationHoursAssertManager,
  target: NotifiableRef,
  at: Date = new Date()
): Promise<void> {
  const expected = `Expected ${at.toISOString()} to be within the notification hours of ${owner(target)}`
  const result = await withinHours(assert, inbox, target, at, expected)
  if (result === null || result.within) return
  fail(assert, `${expected}, but it is outside them (${result.detail})`)
}

/**
 * Fails unless `at` (now by default) is outside the target person's
 * notification hours, in their zone: a notification then arrives quietly
 * and a mail waits. Fails while the person has not turned their hours on,
 * and while notification hours are off.
 */
export async function assertOutsideNotificationHours(
  assert: ToastAssert,
  inbox: NotificationHoursAssertManager,
  target: NotifiableRef,
  at: Date = new Date()
): Promise<void> {
  const expected = `Expected ${at.toISOString()} to be outside the notification hours of ${owner(target)}`
  const result = await withinHours(assert, inbox, target, at, expected)
  if (result === null) {
    fail(assert, `${expected}, but ${owner(target)} has not turned their notification hours on`)
  }
  if (!result.within) return
  fail(assert, `${expected}, but it is within them (${result.detail})`)
}
