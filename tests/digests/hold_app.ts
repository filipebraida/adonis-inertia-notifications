import { Facteur } from '@facteurjs/core'
import { Notification } from '@facteurjs/core/types'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

import { inboxChannel } from '../../src/inbox/inbox_channel.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { parseSqlDateTime, sqlDateTime } from '../../src/inbox/inbox_query.js'
import { withInboxRules } from '../../src/inbox/with_inbox_rules.js'
import { TestChannel } from '../../src/testing/channel.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * A booted app whose Facteur has the inbox and a `TestChannel('mail')`,
 * for the tests of holding a mail (Task 5 of Stage 6): what the mail
 * channel received, the held items and the inbox rows, read back raw.
 */

export const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
export const member = {
  id: 1,
  notificationTargets: () => ({ inbox: { notifiableId: '1' }, mail: { to: 'me@x.test' } }),
}

/** A Wednesday, 10:00 UTC. */
export const WEDNESDAY_10 = Date.parse('2027-01-13T10:00:00.000Z')

export const HOLD: InboxConfig = {
  categories: {
    billing: { label: 'Billing', digest: true },
    product: { label: 'Product updates' },
    account: { label: 'Account', locked: true },
  },
  preferences: {
    channels: { inbox: { label: 'In the app' }, mail: { label: 'Email' } },
  },
  pause: {},
  notificationHours: {},
  digests: { url: 'https://app.acme.test', notifiableOf: () => null },
}

export interface HoldParams {
  category?: string
  key?: string
  once?: string
  group?: string
  collapse?: number
  trx?: TransactionClientContract
  noInbox?: boolean
}

function message(params: HoldParams, title: string) {
  const made = InboxMessage.make(title, { number: 'INV-7' }).type('invoice.paid')
  if (params.category) made.category(params.category)
  if (params.key) made.key(params.key)
  if (params.once) made.once(params.once)
  if (params.group) made.group(params.group)
  if (params.collapse) made.collapse(params.collapse)
  if (params.trx) made.useTransaction(params.trx)
  return made
}

/** `billing` (digest) unless the params name another category; inbox, then mail. */
export class InvoicePaid extends withInboxRules(Notification<any, HoldParams>) {
  static options = {
    name: 'InvoicePaid',
    category: 'billing',
    deliverBy: { inbox: true, mail: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    if (this.params.noInbox) return null
    return message(this.params, 'Invoice {number} paid').category(this.params.category ?? 'billing')
  }

  asMailMessage() {
    return { subject: 'Invoice INV-7 paid' }
  }
}

/** The same, mail listed before the inbox: Facteur builds them in that order. */
export class InvoicePaidMailFirst extends withInboxRules(Notification<any, HoldParams>) {
  static options = {
    name: 'InvoicePaidMailFirst',
    category: 'billing',
    deliverBy: { mail: true, inbox: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    return message(this.params, 'Invoice {number} paid').category('billing')
  }

  asMailMessage() {
    return { subject: 'Invoice INV-7 paid' }
  }
}

/** Without the mixin: only the inbox channel applies the rules. */
export class InvoicePaidWithoutRules extends Notification<any, HoldParams> {
  static options = {
    name: 'InvoicePaidWithoutRules',
    category: 'billing',
    deliverBy: { inbox: true, mail: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    return message(this.params, 'Invoice {number} paid').category('billing')
  }

  asMailMessage() {
    return { subject: 'Invoice INV-7 paid' }
  }
}

/** No category of its own: the one in the params, if any, only on the inbox message. */
export class Notice extends withInboxRules(Notification<any, HoldParams>) {
  static options = {
    name: 'Notice',
    deliverBy: { inbox: true, mail: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    const made = message(this.params, 'Maintenance tonight')
    return this.params.category ? made.category(this.params.category) : made
  }

  asMailMessage() {
    return { subject: 'Maintenance tonight' }
  }
}

/** Facteur's `critical`, in the digest category. */
export class CardDeclined extends withInboxRules(Notification<any, HoldParams>) {
  static options = {
    name: 'CardDeclined',
    category: 'billing',
    critical: true,
    deliverBy: { inbox: true, mail: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    return message(this.params, 'Card declined').category('billing')
  }

  asMailMessage() {
    return { subject: 'Card declined' }
  }
}

/** Mail only, in the digest category: no inbox message to put in a digest. */
export class MailOnly extends withInboxRules(Notification<any, HoldParams>) {
  static options = {
    name: 'MailOnly',
    deliverBy: { mail: true } as Record<string, boolean>,
  }

  notificationCategory() {
    return 'billing'
  }

  asMailMessage() {
    return { subject: 'Mail only' }
  }
}

export type HeldRow = {
  sendId: string
  kind: string
  channel: string
  category: string | null
  itemKey: string | null
  itemGroup: string | null
  data: Record<string, unknown>
  unlessRead: boolean
  rowStored: boolean
  inInbox: boolean
  digestAt: string | null
  sendAt: string
  tenantId: string
  owner: string
}

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

export async function closeHoldApps() {
  for (const app of apps.splice(0)) await teardownApp(app)
}

/**
 * `realClock` leaves the manager on its own clock (the process's), as an
 * app runs it: `setNow()` then does nothing.
 */
export async function holdApp(
  inbox: InboxConfig = HOLD,
  options: { now?: number; realClock?: boolean } = {}
) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  let now = options.now ?? WEDNESDAY_10
  if (!options.realClock) manager[INBOX_TEST_HOOKS]().setClock(() => now)
  const mail = new TestChannel<{ subject: string }, { to: string }>('mail')
  const facteur = new Facteur({
    channels: { inbox: await inboxChannel().resolver(app), mail } as any,
    discoverer: { searchDirectory: new URL('../fixtures/notifications/', import.meta.url) },
    // The app's emitter, as @facteurjs/adonisjs gives it: the mixin reads
    // the targets Facteur resolved from its "sending" event.
    emitter: (await app.container.make('emitter')) as any,
  })

  const logged: Array<{ level: string; args: unknown[] }> = []
  const logger = await app.container.make('logger')
  for (const level of ['warn', 'error'] as const) {
    logger[level] = ((...args: unknown[]) => {
      logged.push({ level, args })
    }) as any
  }

  /** The held items, oldest first, times as ISO. */
  async function items(): Promise<HeldRow[]> {
    const client = db.connection()
    const found = await client.from(manager.config.digestTable).orderBy('id').select('*')
    const iso = (value: unknown) => parseSqlDateTime(client, value)?.toISOString() ?? null
    return found.map((row: any) => ({
      sendId: row.send_id,
      kind: row.kind,
      channel: row.channel,
      category: row.category,
      itemKey: row.item_key,
      itemGroup: row.item_group,
      data: typeof row.data === 'string' ? JSON.parse(row.data) : row.data,
      unlessRead: Boolean(row.unless_read),
      rowStored: Boolean(row.row_stored),
      inInbox: Boolean(row.in_inbox),
      digestAt: iso(row.digest_at),
      sendAt: iso(row.send_at)!,
      tenantId: row.tenant_id,
      owner: `${row.notifiable_type}:${row.notifiable_id}`,
    }))
  }

  /** The inbox rows, oldest first. */
  async function rows() {
    const found = await db
      .from('inbox_notifications')
      .orderBy('id')
      .select('id', 'type', 'quiet', 'unique_key', 'group_key')
    return found.map((row: any) => ({ ...row, quiet: Boolean(row.quiet) }))
  }

  /** Merges `value` into the person's settings row (tenant `''`), as a save would. */
  async function writeSettings(value: Record<string, unknown>, target: NotifiableRef = me) {
    const where = {
      notifiable_type: target.type,
      notifiable_id: target.id,
      tenant_id: '',
      category: '*',
      channel: '*',
    }
    const row = await db.from('inbox_preferences').where(where).select('settings').first()
    const stamp = sqlDateTime(db.connection(), new Date())
    if (!row) {
      await db.table('inbox_preferences').insert({
        ...where,
        enabled: null,
        settings: JSON.stringify(value),
        created_at: stamp,
        updated_at: stamp,
      })
      return
    }
    const current = typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings
    await db
      .from('inbox_preferences')
      .where(where)
      .update({ settings: JSON.stringify({ ...current, ...value }), updated_at: stamp })
  }

  /** A pause until `until` (written directly: `pause()` checks the real clock). */
  async function pauseUntil(until: string, target: NotifiableRef = me) {
    await writeSettings({ paused_until: new Date(until).toISOString() }, target)
  }

  /** Turns the person's notification hours on, with the config's days unless given. */
  async function hoursOn(days?: Record<string, string[]>) {
    await manager.savePreferences(me, {
      notificationHours: { enabled: true, ...(days ? { days } : {}) },
    })
  }

  /** The SQL of the statements `fn` runs on the default connection. */
  async function statements(fn: () => Promise<unknown>) {
    const queries: string[] = []
    const listener = (query: { sql: string }) => queries.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      await fn()
    } finally {
      knex.off('query', listener)
    }
    return queries
  }

  return {
    app,
    db,
    manager,
    facteur,
    mail,
    logged,
    items,
    rows,
    writeSettings,
    pauseUntil,
    hoursOn,
    statements,
    setNow: (value: string | number) => {
      now = typeof value === 'number' ? value : Date.parse(value)
    },
  }
}
