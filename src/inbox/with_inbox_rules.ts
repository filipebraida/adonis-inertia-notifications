// Adapted from inertiaui/notifications (src/Listeners/ApplyDeliveryRules.php), MIT, © Protone Media B.V.
import app from '@adonisjs/core/services/app'
import type { Notification } from '@facteurjs/core/types'

import type { InboxTargets } from './inbox_channel.js'
import { inboxTargetOf } from './inbox_channel.js'
import { MARK_CRITICAL } from './internal.js'
import type { NotifiableRef } from '../types.js'
import { InboxMessage } from './inbox_message.js'

/** Any Facteur notification class, abstract ones included (an app's own base). */
type NotificationBase = abstract new (...args: any[]) => Notification<any, any>

/** What the mixin reads off an instance: Facteur's own fields, protected there. */
interface SendContext {
  notifiable: { notificationTargets?(): { inbox?: Partial<InboxTargets> } } | undefined
  params: unknown
  tenantId: unknown
  asInboxMessage?: (ctx: unknown) => InboxMessage | null | Promise<InboxMessage | null>
}

/**
 * Makes a Facteur notification follow the inbox's rules on every channel:
 * a send the `inbox` channel would skip (a muted thread, a `once()` key
 * already sent, a `key()` held by a row stored with `once()` alone) is
 * skipped whole, mail and the others included. The
 * reference does this with a global listener on Laravel's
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
 *   or not its builder calls `.from(this)`.
 * - It fails open: if the check throws (database down, the builder
 *   throws), the error is logged through the app's logger and the send
 *   goes on, on every channel; the inbox channel then fails on its own.
 */
export function withInboxRules<T extends NotificationBase>(Base: T): T {
  abstract class WithInboxRules extends Base {
    async shouldSend(): Promise<boolean> {
      if ((await super.shouldSend()) === false) return false
      const seen: Seen = { target: null }
      try {
        return await inboxAllows(this, seen)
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
 * The getters `manager.wouldStore()` reads. With two copies of the package
 * installed (an app and a library each with its own), the builder's
 * `InboxMessage` is another class and `instanceof` is false: such a message
 * is taken by its shape, so the mute still holds on every channel.
 */
const INBOX_MESSAGE_GETTERS = [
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

/** The inbox's verdict for one send: false when `store()` would skip it. */
async function inboxAllows(notification: object, seen: Seen): Promise<boolean> {
  const self = notification as unknown as SendContext
  const build = self.asInboxMessage
  if (typeof build !== 'function') return true
  // Read lazily: tests boot several apps, and the manager comes with the
  // app's inbox config.
  const manager = await app.container.make('inbox.manager')
  // The target the channel takes when the send has no `.via()`: Facteur
  // calls `shouldSend()` before it resolves the channels and never hands
  // `.via()` to the notification, so a via target is out of sight here.
  const target = inboxTargetOf(
    manager,
    self.notifiable?.notificationTargets?.()?.inbox,
    self.tenantId
  )
  if (!target) return true
  seen.target = target

  const message = await build.call(notification, {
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
  const ctor = notification.constructor as { options?: { critical?: unknown } }
  // A message of another copy of the package has the mark under the same
  // registered symbol; one without it (an older copy) is left unmarked.
  if (message && ctor.options?.critical === true && typeof message[MARK_CRITICAL] === 'function') {
    message[MARK_CRITICAL]()
  }
  // The channel gets this same message: Facteur calls `asInboxMessage()`
  // on the instance, which now answers with it.
  Object.defineProperty(notification, 'asInboxMessage', {
    value: () => message,
    configurable: true,
    writable: true,
  })
  if (!message) return true
  return manager.wouldStore(target, message)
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
