// Adapted from inertiaui/notifications (src/Notifications/NotificationDigest.php), MIT, © Protone Media B.V.
import { Notification } from '@facteurjs/core/types'
import type { DeliverByOptions, NotificationOptions } from '@facteurjs/core/types'

import type { InboxDigest } from '../types.js'
import { markDigest } from './digest_mark.js'
import { renderDigestMail } from './render.js'

/** A channel builder's name: `asMailMessage`, `asSmsMessage`... */
const BUILDER = /^as[A-Z]\w*Message$/

/**
 * The digest of one owner in one tenant, sent by `inbox.digests.sendDue()`
 * through Facteur with the digest as its params (`InboxDigest`, plain JSON,
 * already translated). One send per channel: `params.channels` names it.
 *
 * The package's mail is plain HTML and text (`renderMail()`). An app with
 * its own layout extends this class and replaces `renderMail()` or
 * `asMailMessage()`, then names it in `digests.notification`; for a digest
 * channel other than mail it adds `as<Channel>Message()` and its
 * `deliverBy` entry (checked at boot).
 */
export class InboxDigestNotification extends Notification<any, InboxDigest> {
  static options: NotificationOptions<any> = {
    name: 'inbox-digest',
    deliverBy: {
      mail: { if: ({ params }) => (params as InboxDigest).channels.includes('mail') },
    } as Record<string, DeliverByOptions<any>>,
  }

  constructor(...args: ConstructorParameters<typeof Notification<any, InboxDigest>>) {
    super(...args)
    // Every channel builder, the subclass's own included, hands back its
    // message marked with the digest, so the testing helpers can tell a
    // digest and its owner among a `TestChannel`'s sends.
    const names = new Set<string>()
    for (
      let proto = Object.getPrototypeOf(this);
      proto !== null;
      proto = Object.getPrototypeOf(proto)
    ) {
      for (const name of Object.getOwnPropertyNames(proto)) if (BUILDER.test(name)) names.add(name)
    }
    for (const name of names) {
      const build = (this as unknown as Record<string, unknown>)[name]
      if (typeof build !== 'function') continue
      Object.defineProperty(this, name, {
        configurable: true,
        writable: true,
        value: async (...input: unknown[]) =>
          markDigest(await build.apply(this, input), this.params),
      })
    }
  }

  /** The digest, as `sendDue()` built it. */
  get digest(): InboxDigest {
    return this.params
  }

  /** The subject, the HTML and the text of the package's mail. */
  renderMail(): { subject: string; html: string; text: string } {
    return renderDigestMail(this.params)
  }

  /**
   * Facteur's `MailMessage` with the subject, HTML and text of
   * `renderMail()`. Imported on demand (decision 24): an app that sends
   * mail through Facteur has it; nothing loads it otherwise.
   */
  async asMailMessage(): Promise<unknown> {
    const { MailMessage } = await import('@facteurjs/adonisjs/channels/mail')
    const { subject, html, text } = this.renderMail()
    return MailMessage.create().subject(subject).html(html).text(text)
  }
}
