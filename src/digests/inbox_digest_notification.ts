// Adapted from inertiaui/notifications (src/Notifications/NotificationDigest.php), MIT, © Protone Media B.V.
import { Notification } from '@facteurjs/core/types'
import type { DeliverByOptions, NotificationOptions } from '@facteurjs/core/types'

import type { InboxDigest } from '../types.js'
import { markDigest } from './digest_mark.js'
import { renderDigestMail } from './render.js'

/** A channel builder's name: `asMailMessage`, `asSmsMessage`... */
const BUILDER = /^as[A-Z]\w*Message$/

/**
 * Wraps every channel builder of a digest notification, the subclass's own
 * included (a method or a class field), so it hands back its message
 * marked with the digest: the testing helpers tell a digest and its owner
 * among a `TestChannel`'s sends by it.
 */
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

/**
 * The class `sendDue()` sends with: a thin subclass of the app's (or the
 * package's) whose constructor marks the builders once the app's class
 * fields exist (Task 11 review m-6). It keeps the class's name, which
 * Facteur names a class without an identifier by.
 */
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
