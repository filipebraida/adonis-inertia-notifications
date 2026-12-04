import { Notification } from '@facteurjs/core/types'

import { InboxDigestNotification } from '../../src/digests/inbox_digest_notification.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { parseSqlDateTime, sqlDateTime } from '../../src/inbox/inbox_query.js'
import { withInboxRules } from '../../src/inbox/with_inbox_rules.js'
import type { InboxConfig, InboxDigest, InboxDigestSent, NotifiableRef } from '../../src/types.js'
import { holdApp } from './hold_app.js'

/**
 * A booted app for the tests of the sender (Task 6 of Stage 6): the hold
 * app's Facteur (the inbox and a `TestChannel('mail')`) handed to
 * `inbox.digests`, people 1 to 4 as notifiables, and a digest class that
 * hands the mail channel its digest along with the mail.
 */

/** A person as Facteur's notifiable: the inbox target and a mail address. */
export function person(id: string) {
  return {
    id: Number(id),
    notificationTargets: () => ({ inbox: { notifiableId: id }, mail: { to: `${id}@x.test` } }),
  }
}

export const owner = (id: string, tenantId: string | null = null): NotifiableRef => ({
  type: 'users',
  id,
  tenantId,
})

/** What the recording digest class hands the mail channel. */
export type DigestMail = { digest: InboxDigest; subject: string; html: string; text: string }

/** The package's class, recording its params: the tests read the digest it built. */
export class RecordingDigest extends InboxDigestNotification {
  asMailMessage(): Promise<unknown> {
    return Promise.resolve({ digest: this.digest, ...this.renderMail() })
  }
}

export interface NoteParams {
  category?: string
  title?: string
  body?: string
  url?: string
  actor?: string
  key?: string
  group?: string
  collapse?: number
  mention?: boolean
}

/** A notification in `billing` unless the params say otherwise; inbox, then mail. */
export class Note extends withInboxRules(Notification<any, NoteParams>) {
  static options = {
    name: 'Note',
    category: 'billing',
    deliverBy: { inbox: true, mail: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    const p = this.params
    const message = InboxMessage.make(p.title ?? 'Invoice {number} paid', { number: 'INV-7' })
      .type('note')
      .category(p.category ?? 'billing')
    if (p.body) message.body(p.body)
    if (p.url) message.url(p.url)
    if (p.actor) message.actor({ name: p.actor })
    if (p.key) message.key(p.key)
    if (p.group) message.group(p.group)
    if (p.collapse) message.collapse(p.collapse)
    if (p.mention) message.mention()
    return message
  }

  asMailMessage() {
    return { subject: 'A note, sent at once' }
  }
}

/** Three digest categories, the inbox and mail columns, pause and hours on. */
export const SEND: InboxConfig = {
  categories: {
    billing: { label: 'Billing', digest: true },
    team: { label: 'Team', digest: true },
    product: { label: 'Product updates', digest: true },
    account: { label: 'Account', locked: true },
  },
  preferences: {
    channels: { inbox: { label: 'In the app' }, mail: { label: 'Email' } },
  },
  pause: {},
  notificationHours: {},
  digests: {
    url: 'https://app.acme.test',
    inboxUrl: '/notifications',
    preferencesUrl: '/settings/notifications',
    notification: async () => ({ default: RecordingDigest }),
    notifiableOf: (who) => person(who.id),
  },
}

/** `SEND` with some digests options replaced. */
export function sendConfig(
  digests: Partial<Exclude<InboxConfig['digests'], false | undefined>> = {},
  rest: Partial<InboxConfig> = {}
): InboxConfig {
  return {
    ...SEND,
    ...rest,
    digests: { ...(SEND.digests as object), ...digests } as InboxConfig['digests'],
  }
}

export async function sendApp(
  config: InboxConfig = SEND,
  options: { now?: number; realClock?: boolean } = {}
) {
  const app = await holdApp(config, options)
  app.manager.digests.useFacteur(() => app.facteur)
  const emitter = await app.app.container.make('emitter')
  const events: InboxDigestSent[] = []
  emitter.on('inbox:digest_sent', (event) => {
    events.push(event)
  })

  /** The digests the mail channel received, oldest first (not the mails sent at once). */
  function digests() {
    return app.mail.sent
      .filter((sent) => (sent.message as Partial<DigestMail>)?.digest !== undefined)
      .map((sent) => ({
        ...(sent.message as unknown as DigestMail),
        to: (sent.targets as { to?: string } | undefined)?.to,
        tenantId: sent.tenantId,
      }))
  }

  /** The held items' claims and times, raw, oldest first. */
  async function claims() {
    const client = app.db.connection()
    const rows = await client
      .from(app.manager.config.digestTable)
      .orderBy('id')
      .select('id', 'claimed_by', 'claimed_until', 'send_at')
    return rows.map((row: any) => ({
      id: Number(row.id),
      claimedBy: row.claimed_by as string | null,
      claimedUntil: parseSqlDateTime(client, row.claimed_until)?.toISOString() ?? null,
      sendAt: parseSqlDateTime(client, row.send_at)!.toISOString(),
    }))
  }

  /** Claims every held item for another sender until `until`. */
  async function claimAll(token: string, until: string) {
    const client = app.db.connection()
    await client
      .from(app.manager.config.digestTable)
      .update({ claimed_by: token, claimed_until: sqlDateTime(client, new Date(until)) })
  }

  return {
    ...app,
    events,
    digests,
    claims,
    claimAll,
    sendDue: (now: string, limit?: number) =>
      app.manager.digests.sendDue({ now: new Date(now), ...(limit ? { limit } : {}) }),
  }
}
