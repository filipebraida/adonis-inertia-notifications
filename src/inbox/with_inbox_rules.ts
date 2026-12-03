// Adapted from inertiaui/notifications (src/Listeners/ApplyDeliveryRules.php), MIT, © Protone Media B.V.
import app from '@adonisjs/core/services/app'
import type { Notification } from '@facteurjs/core/types'

import type { InboxTargets } from './inbox_channel.js'
import { inboxTargetOf } from './inbox_channel.js'
import { MARK_CRITICAL, MARK_INBOX_ALLOWED } from './internal.js'
import type { NotifiableRef } from '../types.js'
import { InboxMessage } from './inbox_message.js'

/** Any Facteur notification class, abstract ones included (an app's own base). */
type NotificationBase = abstract new (...args: any[]) => Notification<any, any>

/** What the mixin reads off an instance: Facteur's own fields, protected there. */
interface SendContext {
  notifiable:
    { id?: unknown; notificationTargets?(): { inbox?: Partial<InboxTargets> } } | undefined
  params: unknown
  tenantId: unknown
  asInboxMessage?: (ctx: unknown) => InboxMessage | null | Promise<InboxMessage | null>
  notificationCategory?: () => string | null | undefined
}

/** Facteur's static options the mixin reads. */
type NotificationOptions = { options?: { critical?: unknown; category?: unknown } }

/**
 * Makes a Facteur notification follow the inbox's rules on every channel:
 * a send the `inbox` channel would skip (a muted thread, a `once()` key
 * already sent, a `key()` held by a row stored with `once()` alone) is
 * skipped whole, mail and the others included; and a channel the
 * recipient switched off for the notification's category (preferences) is
 * skipped alone, the others still sent. The
 * reference does this with global listeners on Laravel's
 * `NotificationSending`; Facteur has no such hook, so it goes through each
 * class's `shouldSend()`. Without the mixin only the inbox channel skips.
 *
 * ```ts
 * export default class ReplyPosted extends withInboxRules(Notification<User, Params>) {
 *   asInboxMessage() { ... }
 *   asMailMessage() { ... }
 * }
 * ```
 *
 * - The base's own `shouldSend()` runs first, and its `false` wins. A
 *   class that defines `shouldSend()` itself must call `super.shouldSend()`.
 * - `asInboxMessage()` is called once per send: the message built here is
 *   kept on the instance (Facteur makes one per recipient and send) and
 *   handed to the `inbox` channel, so the builder must not depend on being
 *   called again.
 * - It is a check before the write (`manager.wouldStore()`): two sends
 *   racing can both pass it while the inbox keeps one, so the other
 *   channels may then send twice.
 * - The recipient is the one the channel would store for (the notifiable's
 *   `inbox` targets and the send's tenant, through the channel's own
 *   `inboxTargetOf`); a notifiable without one, or a class without
 *   `asInboxMessage()`, is sent as usual. Facteur calls `shouldSend()`
 *   before it resolves the channels, so a target given only through
 *   `.via({ inbox: {...} })` is not seen: such a send goes out on every
 *   channel, and only the inbox channel applies the rules.
 * - A class with Facteur's `critical` goes through a muted thread, whether
 *   or not its builder calls `.from(this)`; so does a category the config
 *   marks `locked`.
 * - Preferences (when the config has them), after the mute and `once()`
 *   checks: one read of the recipient's choices per send, then each
 *   `as<Channel>Message()` of a channel switched off for the category is
 *   replaced, on this instance only, by one that answers `null`, which
 *   Facteur takes as "skip this channel" (plain sends, `.via()` and
 *   `useDriverBatching()` alike). When every builder of the class is off,
 *   `shouldSend()` answers `false`. The `inbox` verdict is handed to the
 *   inbox channel on the message, so it does not read again.
 *   - The category is the class's own `notificationCategory()` when it
 *     defines one and it answers a string; else the inbox message's; else
 *     Facteur's `static options.category`. A class without an inbox (mail
 *     only) names its category either way.
 *   - Only categories of the preferences table are checked: no category, or
 *     one outside the config, always sends; so do a locked category and a
 *     class with Facteur's `critical`. Such a send reads nothing.
 *   - The recipient is the inbox target above; without one (a send whose
 *     inbox target comes only from `.via()`, or a class with no inbox), it
 *     is the notifiable's `id` with the configured `notifiableType`, in the
 *     send's tenant. A `.via()` naming another inbox than that one is then
 *     checked against the notifiable's choices on the other channels; the
 *     inbox channel checks its own target by itself.
 *   - While preferences are off nothing is read.
 * - It fails open: if a check throws (database down, the builder
 *   throws), the error is logged through the app's logger and the send
 *   goes on, on every channel; the inbox channel then fails, or checks, on
 *   its own.
 */
export function withInboxRules<T extends NotificationBase>(Base: T): T {
  abstract class WithInboxRules extends Base {
    async shouldSend(): Promise<boolean> {
      if ((await super.shouldSend()) === false) return false
      const seen: Seen = { target: null }
      try {
        return await applyRules(this, seen)
      } catch (error) {
        // Fail open (the stage's ruling): losing a critical notification to
        // a database hiccup is worse than one mail too many in a muted
        // thread. The inbox channel then runs, and fails, on its own.
        await report(this, seen.target, error)
        return true
      }
    }
  }
  return WithInboxRules
}

/** A builder that answered with something else than an `InboxMessage` (or null). */
class NotAnInboxMessage extends Error {
  constructor(got: string) {
    super(`asInboxMessage() must return an InboxMessage or null, it returned: ${got}`)
    this.name = 'NotAnInboxMessage'
  }
}

/**
 * The getters `manager.wouldStore()` and the preference check read. With
 * two copies of the package installed (an app and a library each with its
 * own), the builder's `InboxMessage` is another class and `instanceof` is
 * false: such a message is taken by its shape, so the mute still holds on
 * every channel.
 */
const INBOX_MESSAGE_GETTERS = [
  'getCategory',
  'getCollapseMinutes',
  'toData',
  'getGroup',
  'getKey',
  'getOnce',
  'isMention',
  'isCritical',
  'getTransaction',
] as const

function isInboxMessage(value: unknown): value is InboxMessage {
  if (value instanceof InboxMessage) return true
  if (typeof value !== 'object' || value === null) return false
  const shape = value as Record<string, unknown>
  return INBOX_MESSAGE_GETTERS.every((name) => typeof shape[name] === 'function')
}

/** What the check got to before failing, for its log. */
type Seen = { target: NotifiableRef | null }

/**
 * The rules for one send: `false` when the inbox would skip it whole (mute,
 * `once()`), else the preferences, which switch channels off one by one.
 */
async function applyRules(notification: object, seen: Seen): Promise<boolean> {
  const self = notification as unknown as SendContext
  const options = (notification.constructor as NotificationOptions).options
  const critical = options?.critical === true
  // Read lazily: tests boot several apps, and the manager comes with the
  // app's inbox config.
  const manager = await app.container.make('inbox.manager')
  const { preferences } = manager.config
  // The target the channel takes when the send has no `.via()`: Facteur
  // calls `shouldSend()` before it resolves the channels and never hands
  // `.via()` to the notification, so a via target is out of sight here.
  const target = inboxTargetOf(
    manager,
    self.notifiable?.notificationTargets?.()?.inbox,
    self.tenantId
  )
  const checksPreferences = preferences !== null && !critical
  const named = checksPreferences ? namedCategory(self) : null

  // The message is built once: for the inbox rules when there is a target,
  // and for its category when the preferences need it.
  let message: InboxMessage | null = null
  const needed = target !== null || (checksPreferences && named === null)
  if (needed && typeof self.asInboxMessage === 'function') {
    message = await buildOnce(notification, self, critical)
  }
  if (target && message) {
    seen.target = target
    if (!(await manager.wouldStore(target, message))) return false
  }
  if (!checksPreferences || message?.isCritical()) return true

  const id = idOf(self)
  const owner =
    target ?? (id === null ? null : inboxTargetOf(manager, { notifiableId: id }, self.tenantId))
  if (!owner) return true
  seen.target = owner
  const category =
    named ??
    message?.getCategory() ??
    (typeof options?.category === 'string' ? options.category : null)
  const verdicts = await manager.channelVerdicts(owner, category, message?.getTransaction() ?? null)
  return switchOff(notification, verdicts, message, owner)
}

/** What `notificationCategory()` answers, when the class defines it and it names one. */
function namedCategory(self: SendContext): string | null {
  if (typeof self.notificationCategory !== 'function') return null
  const category = self.notificationCategory()
  return typeof category === 'string' ? category : null
}

/** The notifiable's `id`, or `null` (an anonymous send, or no id). */
function idOf(self: SendContext): string | null {
  const id = self.notifiable?.id
  return typeof id === 'string' || typeof id === 'number' || typeof id === 'bigint'
    ? String(id)
    : null
}

/**
 * Calls `asInboxMessage()` and keeps its answer on the instance, so the
 * channel gets this same message and the builder runs once per send.
 */
async function buildOnce(
  notification: object,
  self: SendContext,
  critical: boolean
): Promise<InboxMessage | null> {
  const message = await self.asInboxMessage!.call(notification, {
    to: self.notifiable,
    params: self.params,
    tenantId: self.tenantId,
  })
  // Facteur's `critical` read off the class itself, so the bypass holds
  // whether or not the builder called `.from(this)`; the inbox channel
  // gets the marked message too.
  if (message !== null && message !== undefined && !isInboxMessage(message)) {
    // Left to the inbox channel, which fails on it; said plainly here
    // rather than as a TypeError from the lines below.
    throw new NotAnInboxMessage(typeof message)
  }
  // A message of another copy of the package has the mark under the same
  // registered symbol; one without it (an older copy) is left unmarked.
  if (message && critical && typeof message[MARK_CRITICAL] === 'function') {
    message[MARK_CRITICAL]()
  }
  // The channel gets this same message: Facteur calls `asInboxMessage()`
  // on the instance, which now answers with it.
  replaceBuilder(notification, 'asInboxMessage', () => message)
  return message ?? null
}

function replaceBuilder(notification: object, name: string, value: () => unknown) {
  Object.defineProperty(notification, name, { value, configurable: true, writable: true })
}

/** Facteur's own `capitalizeFirstLetter`: a channel's builder is `as<Channel>Message`. */
function builderOf(channel: string): string {
  return `as${channel.charAt(0).toUpperCase()}${channel.slice(1)}Message`
}

/** Every `as<Channel>Message` builder the instance has, own or inherited. */
function buildersOf(notification: object): string[] {
  const names = new Set<string>()
  for (
    let level: object | null = notification;
    level !== null && level !== Object.prototype;
    level = Object.getPrototypeOf(level)
  ) {
    for (const name of Object.getOwnPropertyNames(level)) {
      if (/^as.+Message$/.test(name) && typeof (notification as any)[name] === 'function') {
        names.add(name)
      }
    }
  }
  return [...names]
}

/**
 * Turns each builder whose channels are all off into one answering `null`
 * (Facteur then skips that channel alone), and hands the inbox verdict to
 * the inbox channel on the message. `false` when no builder is left on.
 */
function switchOff(
  notification: object,
  verdicts: Record<string, boolean>,
  message: InboxMessage | null,
  owner: NotifiableRef
): boolean {
  // Two channels may build through one method (`sms`, `Sms`): it is off
  // only when every channel of it is.
  const on = new Map<string, boolean>()
  for (const [channel, allowed] of Object.entries(verdicts)) {
    const name = builderOf(channel)
    on.set(name, (on.get(name) ?? false) || allowed)
  }
  const builders = buildersOf(notification)
  let left = false
  for (const name of builders) {
    if (on.get(name) === false) replaceBuilder(notification, name, () => null)
    else left = true
  }
  if (message && on.get('asInboxMessage') !== false) {
    // An older copy of the package's message has no such mark: its inbox
    // channel then reads on its own.
    const mark = (message as Partial<Record<typeof MARK_INBOX_ALLOWED, unknown>>)[
      MARK_INBOX_ALLOWED
    ]
    if (typeof mark === 'function') mark.call(message, owner)
  }
  return left || builders.length === 0
}

async function report(notification: object, target: NotifiableRef | null, error: unknown) {
  try {
    const logger = await app.container.make('logger')
    const message =
      error instanceof NotAnInboxMessage
        ? `adonis-inertia-notifications: withInboxRules() check skipped, ${error.message}; sending anyway`
        : 'adonis-inertia-notifications: withInboxRules() check failed, sending anyway'
    logger.error({ err: error, notification: notification.constructor.name, target }, message)
  } catch {
    // No logger either: nothing more to do, the send goes on.
  }
}
