// Adapted from inertiaui/notifications (src/Listeners/ApplyDeliveryRules.php), MIT, © Protone Media B.V.
import app from '@adonisjs/core/services/app'
import type { Notification } from '@facteurjs/core/types'

import type { InboxTargets } from './inbox_channel.js'
import { inboxTargetOf } from './inbox_channel.js'
import type { InboxMessage } from './inbox_message.js'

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
 *   `inbox` targets and the send's tenant); a notifiable without one, or a
 *   class without `asInboxMessage()`, is sent as usual.
 */
export function withInboxRules<T extends NotificationBase>(Base: T): T {
  abstract class WithInboxRules extends Base {
    async shouldSend(): Promise<boolean> {
      if ((await super.shouldSend()) === false) return false

      const self = this as unknown as SendContext
      const build = self.asInboxMessage
      if (typeof build !== 'function') return true
      // Read lazily: tests boot several apps, and the manager comes with
      // the app's inbox config.
      const manager = await app.container.make('inbox.manager')
      const target = inboxTargetOf(
        manager,
        self.notifiable?.notificationTargets?.()?.inbox,
        self.tenantId
      )
      if (!target) return true

      const message = await build.call(this, {
        to: self.notifiable,
        params: self.params,
        tenantId: self.tenantId,
      })
      // The channel gets this same message: Facteur calls
      // `asInboxMessage()` on the instance, which now answers with it.
      Object.defineProperty(this, 'asInboxMessage', {
        value: () => message,
        configurable: true,
        writable: true,
      })
      if (!message) return true
      return manager.wouldStore(target, message)
    }
  }
  return WithInboxRules
}
