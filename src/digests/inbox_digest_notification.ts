// Adapted from inertiaui/notifications (src/Notifications/NotificationDigest.php), MIT, © Protone
// Media B.V.
import { Notification } from '@facteurjs/core/types'
import type { DeliverByOptions, NotificationOptions } from '@facteurjs/core/types'

import type { InboxDigest } from '../types.js'
import { markDigest } from './digest_mark.js'
import { renderDigestMail } from './render.js'

const BUILDER = /^as[A-Z]\w*Message$/

/** Wraps every channel builder, the subclass's own included, so its message comes back marked with the digest. */
function markBuilders(notification: InboxDigestNotification): void {
  const names = new Set<string>()
  for (
    let source: object | null = notification;
    source !== null;
    source = Object.getPrototypeOf(source)
  ) {
    for (const name of Object.getOwnPropertyNames(source)) if (BUILDER.test(name)) names.add(name)
  }
  for (const name of names) {
    const build = (notification as unknown as Record<string, unknown>)[name]
    if (typeof build !== 'function') continue
    Object.defineProperty(notification, name, {
      configurable: true,
      writable: true,
      value: async (...input: unknown[]) =>
        markDigest(await build.apply(notification, input), notification.digest),
    })
  }
}

/** The class `sendDue()` sends with: a thin subclass whose constructor marks the builders once the app's class fields exist. It keeps the base class's name, which Facteur uses. */
export function markingDigestClass<C extends typeof InboxDigestNotification>(Base: C): C {
  const Marking = class extends (Base as typeof InboxDigestNotification) {
    constructor(...args: ConstructorParameters<typeof InboxDigestNotification>) {
      super(...args)
      markBuilders(this)
    }
  }
  Object.defineProperty(Marking, 'name', { value: Base.name })
  return Marking as unknown as C
}

/**
 * The digest of one owner in one tenant, sent by `inbox.digests.sendDue()` through Facteur with the
 * digest as its params. One send per channel.
 *
 * The package's mail is plain HTML and text (`renderMail()`). An app with its own layout extends
 * this class and names it in `digests.notification`; for another channel it adds
 * `as<Channel>Message()` and its `deliverBy` entry.
 */
export class InboxDigestNotification extends Notification<any, InboxDigest> {
  static options: NotificationOptions<any> = {
    name: 'inbox-digest',
    deliverBy: {
      mail: { if: ({ params }) => (params as InboxDigest).channels.includes('mail') },
    } as Record<string, DeliverByOptions<any>>,
  }

  get digest(): InboxDigest {
    return this.params
  }

  renderMail(): { subject: string; html: string; text: string } {
    return renderDigestMail(this.params)
  }

  /** Facteur's `MailMessage` from `renderMail()`. Imported on demand: only an app that sends mail through Facteur has it. */
  async asMailMessage(): Promise<unknown> {
    const { MailMessage } = await import('@facteurjs/adonisjs/channels/mail')
    const { subject, html, text } = this.renderMail()
    return MailMessage.create().subject(subject).html(html).text(text)
  }
}
