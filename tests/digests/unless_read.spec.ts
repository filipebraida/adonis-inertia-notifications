import { test } from '@japa/runner'
import { Facteur } from '@facteurjs/core'
import { v7 } from 'uuid'
import { Notification } from '@facteurjs/core/types'

import { inboxChannel } from '../../src/inbox/inbox_channel.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import { parseSqlDateTime, sqlDateTime } from '../../src/inbox/inbox_query.js'
import {
  INBOX_TEST_HOOKS,
  MARK_CRITICAL,
  MARK_INBOX_VERDICT,
  MARK_SEND_ID,
} from '../../src/inbox/internal.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { withInboxRules } from '../../src/inbox/with_inbox_rules.js'
import { redeliveryScope } from '../../src/digests/redelivery.js'
import { pushApp, type PushApp } from '../push/push_app.js'
import { closeHoldApps } from './hold_app.js'
import { Note, person, SEND, sendApp, sendConfig } from './send_app.js'

/**
 * `unlessReadWithin(minutes, channels)` (Task 8 of Stage 6, decision 8),
 * after the reference's `REF/tests/DeliveryTest.php:72-270` and
 * `REF/tests/DigestTest.php:260`: the inbox stores at once, and each
 * waiting channel goes out only if the row is still unread when the wait
 * ends. A push waits as a held `push` item that `inbox.digests.sendDue()`
 * hands to the push's job runner; a mail waits as a `redeliver` item, and
 * the app's own class is sent again through that channel only. The clock
 * is the manager's.
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
/** A Wednesday, 10:00 UTC. */
const TEN = Date.parse('2027-01-13T10:00:00.000Z')

/** Digests on, with the inbox, mail and push columns, a pause and hours. */
const PUSH_WAITS: InboxConfig = {
  categories: {
    comments: { label: 'Comments', digest: true },
    security: { label: 'Security', locked: true },
  },
  preferences: {
    channels: {
      inbox: { label: 'In the app' },
      mail: { label: 'Email' },
      push: { label: 'Push', via: ['push'] },
    },
  },
  pause: {},
  notificationHours: {},
  digests: { url: 'https://app.acme.test', notifiableOf: () => null },
}

const comment = (title = 'Sophie commented') =>
  InboxMessage.make(title).type('comment').category('comments').push()

const opened: PushApp[] = []

async function pushWaits(inbox: InboxConfig = PUSH_WAITS) {
  const made = await pushApp({ inbox })
  opened.push(made)
  const { manager, db } = made
  let now = TEN
  manager[INBOX_TEST_HOOKS]().setClock(() => now)
  // A push item needs no Facteur; `sendDue()` asks for one all the same.
  manager.digests.useFacteur(() => ({ notification: () => ({}) }))

  /** The held items, oldest first, times as ISO. */
  async function items() {
    const client = db.connection()
    const found = await client.from(manager.config.digestTable).orderBy('id').select('*')
    return found.map((row: any) => ({
      kind: row.kind as string,
      channel: row.channel as string,
      sendId: row.send_id as string,
      data: typeof row.data === 'string' ? JSON.parse(row.data) : row.data,
      sendAt: parseSqlDateTime(client, row.send_at)!.toISOString(),
      attempts: Number(row.attempts),
    }))
  }

  /** The SQL statements `fn` runs on the default connection. */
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

  /** A pause until `until`, written directly (`pause()` checks the real clock). */
  async function pauseUntil(until: string) {
    const stamp = sqlDateTime(db.connection(), new Date())
    await db.table('inbox_preferences').insert({
      notifiable_type: me.type,
      notifiable_id: me.id,
      tenant_id: '',
      category: '*',
      channel: '*',
      enabled: null,
      settings: JSON.stringify({ paused_until: new Date(until).toISOString() }),
      created_at: stamp,
      updated_at: stamp,
    })
  }

  return {
    ...made,
    items,
    pauseUntil,
    statements,
    setNow: (value: string) => {
      now = Date.parse(value)
    },
    sendDue: (at: string) => manager.digests.sendDue({ now: new Date(at) }),
  }
}

test.group('unlessReadWithin | push', (group) => {
  group.each.teardown(async () => {
    for (const made of opened.splice(0)) await made.close()
  })

  // Fails if the push goes at once, or waits as anything but a `push` item
  // holding the job, due when the wait ends on the manager's clock.
  test('a waiting push is held as a push item with its job, due when the wait ends', async ({
    assert,
  }) => {
    const { manager, device, service, items } = await pushWaits()
    await device(me)
    const row = await manager.store(me, comment().unlessReadWithin(30, ['push']))
    await manager.push.settled()

    assert.lengthOf(service.received, 0)
    assert.deepEqual(await items(), [
      {
        kind: 'push',
        channel: 'push',
        sendId: row!.id,
        data: {
          kind: 'adonis-inertia-notifications:push',
          owner: { type: 'users', id: '1' },
          tenantId: null,
          id: row!.id,
          critical: false,
        },
        sendAt: '2027-01-13T10:30:00.000Z',
        attempts: 0,
      },
    ])
  })

  // The clock test of the plan. Fails if the push goes before the wait
  // ends, or not once it ended; or if it goes twice.
  test('still unread: nothing at 29 minutes, one push at 31, the item gone', async ({ assert }) => {
    const { manager, device, pushedTo, items, sendDue } = await pushWaits()
    const phone = await device(me)
    const row = await manager.store(me, comment().unlessReadWithin(30, ['push']))
    await manager.push.settled()

    assert.include(await sendDue('2027-01-13T10:29:00Z'), { owners: 0, sent: 0 })
    assert.lengthOf(pushedTo(phone), 0)

    assert.include(await sendDue('2027-01-13T10:31:00Z'), { owners: 1, sent: 1 })
    const pushed = pushedTo(phone)
    assert.lengthOf(pushed, 1)
    assert.equal(pushed[0].notification.data.id, row!.id)
    assert.deepEqual(await items(), [])

    assert.include(await sendDue('2027-01-13T10:45:00Z'), { owners: 0 })
    assert.lengthOf(pushedTo(phone), 1)
  })

  // REF DeliveryTest: fails if a push of a row read during the wait is sent.
  test('read before the wait ends: nothing pushed, the item gone', async ({ assert }) => {
    const { manager, device, service, items, sendDue } = await pushWaits()
    await device(me)
    const row = await manager.store(me, comment().unlessReadWithin(30, ['push']))
    await manager.push.settled()
    await manager.mark(me, [row!.id], 'read')

    await sendDue('2027-01-13T10:31:00Z')
    assert.lengthOf(service.received, 0)
    assert.deepEqual(await items(), [])
  })

  // Fails if a push of a row archived, or removed, during the wait is sent.
  test('archived or removed meanwhile: nothing pushed', async ({ assert }) => {
    const { manager, device, service, items, sendDue } = await pushWaits()
    await device(me)
    const archived = await manager.store(me, comment('a').unlessReadWithin(30, ['push']))
    const removed = await manager.store(me, comment('b').unlessReadWithin(30, ['push']))
    await manager.push.settled()
    await manager.mark(me, [archived!.id], 'archive')
    await manager.mark(me, [removed!.id], 'delete')

    await sendDue('2027-01-13T10:31:00Z')
    assert.lengthOf(service.received, 0)
    assert.deepEqual(await items(), [])
  })

  // Fails if the push of a row replaced by its key meanwhile is sent (the
  // later send pushes on its own).
  test('replaced by its key meanwhile: only the later push goes', async ({ assert }) => {
    const { manager, device, pushedTo, sendDue } = await pushWaits()
    const phone = await device(me)
    await manager.store(me, comment('first').key('k').unlessReadWithin(30, ['push']))
    const later = await manager.store(me, comment('second').key('k').unlessReadWithin(30, ['push']))
    await manager.push.settled()

    await sendDue('2027-01-13T10:31:00Z')
    const pushed = pushedTo(phone)
    assert.lengthOf(pushed, 1)
    assert.equal(pushed[0].notification.data.id, later!.id)
  })

  // Task 12 review M-3 (ruling). Fails if a later store of the key that
  // pushed nothing (quiet: the throttle, `.quiet()`, a pause) drops the
  // waiting push: the row is unread and nobody else pushes it.
  test('a later quiet store of its key keeps the waiting push', async ({ assert }) => {
    const { manager, device, pushedTo, sendDue } = await pushWaits()
    const phone = await device(me)
    await manager.store(me, comment('first').key('k').unlessReadWithin(30, ['push']))
    const later = await manager.store(me, comment('second').key('k').quiet())
    await manager.push.settled()
    assert.lengthOf(pushedTo(phone), 0)

    await sendDue('2027-01-13T10:31:00Z')
    const pushed = pushedTo(phone)
    assert.lengthOf(pushed, 1)
    assert.equal(pushed[0].notification.data.id, later!.id)
  })

  // Task 9 review m-5. Fails if two sends of one key, stored in the other
  // order than their send ids were minted (the row then takes a third id),
  // both push when their waits end: one push for the row, the later send's.
  test('two sends of one key stored in the other order: exactly one push', async ({ assert }) => {
    const { manager, device, pushedTo, sendDue } = await pushWaits()
    const phone = await device(me)
    const a = v7()
    const b = v7()
    const sent = (title: string, id: string) => {
      const message = comment(title).key('k').unlessReadWithin(30, ['push'])
      message[MARK_INBOX_VERDICT](me, true)
      message[MARK_SEND_ID](id)
      return message
    }
    // B (the later send) is stored first, then A.
    await manager.store(me, sent('B', b))
    const row = await manager.store(me, sent('A', a))
    assert.notEqual(row!.id, a)
    assert.notEqual(row!.id, b)
    await manager.push.settled()

    await sendDue('2027-01-13T10:31:00Z')
    const pushed = pushedTo(phone)
    assert.lengthOf(pushed, 1)
    assert.equal(pushed[0].notification.data.id, row!.id)
  })

  // Task 8 review I-1. Fails if a row woken from snooze during the wait
  // (a new id, no later send) loses its held push.
  test('snoozed and woken before the wait ends: the push goes, for the woken row', async ({
    assert,
  }) => {
    const { manager, db, device, pushedTo, items, sendDue } = await pushWaits()
    const phone = await device(me)
    const row = await manager.store(me, comment().unlessReadWithin(30, ['push']))
    await manager.push.settled()
    await manager.snooze(me, [row!.id], new Date('2027-01-13T10:10:00Z'))
    // The wake picks due rows by the real clock: the snooze is made due now.
    await db
      .from('inbox_notifications')
      .where('id', row!.id)
      .update({ snoozed_until: sqlDateTime(db.connection(), new Date('2020-01-01T00:00:00Z')) })
    assert.equal(await manager.wake(me), 1)
    const woken = await db.from('inbox_notifications').select('id').first()
    assert.notEqual(woken.id, row!.id)

    assert.include(await sendDue('2027-01-13T10:31:00Z'), { sent: 1 })
    const pushed = pushedTo(phone)
    assert.lengthOf(pushed, 1)
    assert.equal(pushed[0].notification.data.id, woken.id)
    assert.deepEqual(await items(), [])
  })

  // Task 8 review m-1 (ruling). Fails if a held push goes for a row still
  // snoozed when the wait ends.
  test('still snoozed when the wait ends: nothing pushed, the item gone', async ({ assert }) => {
    const { manager, device, service, items, sendDue } = await pushWaits()
    await device(me)
    const row = await manager.store(me, comment().unlessReadWithin(30, ['push']))
    await manager.push.settled()
    await manager.snooze(me, [row!.id], new Date('2027-01-13T12:00:00Z'))

    assert.include(await sendDue('2027-01-13T10:31:00Z'), { sent: 0, left: 1 })
    assert.lengthOf(service.received, 0)
    assert.deepEqual(await items(), [])
  })

  // Task 8 review m-1 (ruling). Fails if a held push goes in a thread
  // muted during the wait, or a mention there is held back.
  test('a thread muted meanwhile: nothing pushed, but a mention still goes', async ({ assert }) => {
    const { manager, device, pushedTo, items, sendDue } = await pushWaits()
    const phone = await device(me)
    await manager.store(me, comment('plain').group('thread-1').unlessReadWithin(30, ['push']))
    const mention = await manager.store(
      me,
      comment('mention').group('thread-1').mention().unlessReadWithin(30, ['push'])
    )
    await manager.push.settled()
    await manager.mute(me, 'thread-1')

    assert.include(await sendDue('2027-01-13T10:31:00Z'), { sent: 1, left: 1 })
    const pushed = pushedTo(phone)
    assert.lengthOf(pushed, 1)
    assert.equal(pushed[0].notification.data.id, mention!.id)
    assert.deepEqual(await items(), [])
  })

  // Task 8 review m-1 (ruling). Fails if a held push goes once the
  // category's push is switched off.
  test("the category's push switched off meanwhile: nothing pushed", async ({ assert }) => {
    const { manager, device, service, sendDue } = await pushWaits()
    await device(me)
    await manager.store(me, comment().unlessReadWithin(30, ['push']))
    await manager.push.settled()
    await manager.savePreferences(me, { preferences: { comments: { push: false } } })

    await sendDue('2027-01-13T10:31:00Z')
    assert.lengthOf(service.received, 0)
  })

  // Task 8 review m-6 (ruling). Fails if a `{ hold: false }` class still
  // holds its push: none of its channels wait, push included, said so.
  test('{ hold: false }: the push goes at once, and the logger says why', async ({ assert }) => {
    const { app, manager, device, pushedTo, items, logged } = await pushWaits()
    const phone = await device(me)
    class NoHold extends withInboxRules(Notification<any, Record<string, never>>, {
      hold: false,
    }) {
      static options = {
        name: 'no-hold',
        category: 'comments',
        deliverBy: { inbox: true } as Record<string, boolean>,
      }
      asInboxMessage() {
        return comment().unlessReadWithin(30, ['push'])
      }
    }
    const facteur = new Facteur({
      channels: { inbox: await inboxChannel().resolver(app) } as any,
      discoverer: { searchDirectory: new URL('../fixtures/notifications/', import.meta.url) },
    })
    await facteur.notification(NoHold).params({}).to(person('1')).send()
    await manager.push.settled()

    assert.lengthOf(pushedTo(phone), 1)
    assert.deepEqual(await items(), [])
    const warning = logged.find((entry) => String(entry.args[1]).includes('unlessReadWithin'))
    assert.exists(warning)
    assert.match(String(warning!.args[1]), /hold: false/)
    assert.deepInclude(warning!.args[0] as object, { channel: 'push' })
  })

  // Decision 25: fails if a quiet arrival (outside the hours) keeps a push for later.
  test('a quiet arrival holds no push', async ({ assert }) => {
    const { manager, device, service, items, setNow, sendDue } = await pushWaits()
    await device(me)
    await manager.savePreferences(me, { notificationHours: { enabled: true } })
    setNow('2027-01-13T23:30:00Z')
    await manager.store(me, comment().unlessReadWithin(30, ['push']))
    await manager.push.settled()

    assert.deepEqual(await items(), [])
    await sendDue('2027-01-14T08:00:00Z')
    assert.lengthOf(service.received, 0)
  })

  // Decision 25: fails if a push due during a pause is sent, or kept for its end.
  test('a pause running when the wait ends drops the push', async ({ assert }) => {
    const { manager, device, service, items, sendDue, pauseUntil } = await pushWaits()
    await device(me)
    await manager.store(me, comment().unlessReadWithin(30, ['push']))
    await manager.push.settled()
    await pauseUntil('2027-01-14T10:00:00Z')

    assert.include(await sendDue('2027-01-13T10:31:00Z'), { owners: 1, sent: 0, left: 1 })
    assert.lengthOf(service.received, 0)
    assert.deepEqual(await items(), [])
  })

  // Fails if a send that rolls back leaves a held push behind.
  test('a send that rolls back holds nothing', async ({ assert }) => {
    const { manager, device, db, items } = await pushWaits()
    await device(me)
    const trx = await db.transaction()
    await manager.store(me, comment().unlessReadWithin(30, ['push']).useTransaction(trx))
    await trx.rollback()
    await manager.push.settled()
    assert.deepEqual(await items(), [])
  })

  // Fails if a held push is written before the commit, or `settled()` does
  // not wait for it.
  test('in a transaction the item is written after the commit, and settled() waits for it', async ({
    assert,
  }) => {
    const { manager, device, db, items } = await pushWaits()
    await device(me)
    await db.transaction(async (trx) => {
      await manager.store(me, comment().unlessReadWithin(30, ['push']).useTransaction(trx))
    })
    await manager.push.settled()
    assert.lengthOf(await items(), 1)
  })

  // Fails if two senders at once push twice.
  test('two senders at once push once', async ({ assert }) => {
    const { manager, device, pushedTo } = await pushWaits()
    const phone = await device(me)
    await manager.store(me, comment().unlessReadWithin(30, ['push']))
    await manager.push.settled()

    const at = new Date('2027-01-13T10:31:00Z')
    await Promise.all([manager.digests.sendDue({ now: at }), manager.digests.sendDue({ now: at })])
    assert.lengthOf(pushedTo(phone), 1)
  })

  // Fails if a push whose sending fails is forgotten instead of tried again later.
  test('a push whose sending throws waits for its next try', async ({ assert }) => {
    const { manager, device, pushedTo, items, sendDue, logText } = await pushWaits()
    const phone = await device(me)
    await manager.store(me, comment().unlessReadWithin(30, ['push']))
    await manager.push.settled()
    const real = manager.push.deliverRow.bind(manager.push)
    manager.push.deliverRow = async () => {
      throw Object.assign(new Error('connection lost for 1@x.test'), { code: 'ECONNRESET' })
    }

    assert.include(await sendDue('2027-01-13T10:31:00Z'), { sent: 0, failed: 1 })
    const [waiting] = await items()
    assert.equal(waiting.sendAt, '2027-01-13T10:32:00.000Z')
    assert.equal(waiting.attempts, 1)
    assert.notInclude(logText(), '1@x.test')

    manager.push.deliverRow = real
    assert.include(await sendDue('2027-01-13T10:32:00Z'), { sent: 1 })
    assert.lengthOf(pushedTo(phone), 1)
    assert.deepEqual(await items(), [])
  })

  // Fails if a held push is written for someone without a device (it could never go).
  test('no device: nothing held', async ({ assert }) => {
    const { manager, items } = await pushWaits()
    await manager.store(me, comment().unlessReadWithin(30, ['push']))
    await manager.push.settled()
    assert.deepEqual(await items(), [])
  })

  // Fails if a critical message or a locked category waits (never held, Review Focus 4).
  test('critical and locked pushes never wait: pushed at once', async ({ assert }) => {
    const { manager, device, service, items } = await pushWaits()
    await device(me)
    await manager.store(me, comment()[MARK_CRITICAL]().unlessReadWithin(30, ['push']))
    await manager.store(
      me,
      InboxMessage.make('Sign-in')
        .type('signin')
        .category('security')
        .push()
        .unlessReadWithin(30, ['push'])
    )
    await manager.push.settled()
    assert.lengthOf(service.received, 2)
    assert.deepEqual(await items(), [])
  })

  // Decision 8: fails if, without digests, the push is lost or waits
  // silently: it goes at once and the logger says what to configure.
  test('without digests the push goes at once, and the logger says why', async ({ assert }) => {
    const withoutDigests: InboxConfig = { ...PUSH_WAITS, digests: false }
    const { manager, device, service, logged } = await pushWaits(withoutDigests)
    await device(me)
    await manager.store(me, comment().unlessReadWithin(30, ['push']))
    await manager.push.settled()
    assert.lengthOf(service.received, 1)
    const warning = logged.find((entry) => String(entry.args[1]).includes('unlessReadWithin'))
    assert.exists(warning)
    assert.match(String(warning!.args[1]), /digests/)
    assert.deepInclude(warning!.args[0] as object, { channel: 'push', type: 'comment' })
  })

  // Off = zero cost: fails if a push that does not wait touches the held items.
  test('a push that does not wait reads and writes nothing new', async ({ assert }) => {
    const { manager, device, service, statements, items } = await pushWaits()
    await device(me)
    const sql = await statements(async () => {
      await manager.store(me, comment())
      await manager.push.settled()
    })
    assert.lengthOf(service.received, 1)
    assert.deepEqual(
      sql.filter((query) => query.includes(manager.config.digestTable)),
      []
    )
    assert.deepEqual(await items(), [])
  })
})

export interface ReplyParams {
  n: number
  wait?: number
  key?: string
  category?: string
  at?: unknown
  fail?: boolean
}

/** The app's own class: the inbox at once, the mail only if still unread after `wait` minutes. */
export class Reply extends withInboxRules(Notification<any, ReplyParams>) {
  static options = {
    name: 'reply',
    category: 'billing',
    deliverBy: { inbox: true, mail: true } as Record<string, boolean>,
  }

  static built = 0
  /** The app's own `shouldSend()` answer, for the tests of a refused send again. */
  static refuse = false

  async shouldSend(): Promise<boolean> {
    if (Reply.refuse) return false
    return super.shouldSend()
  }

  asInboxMessage() {
    const message = InboxMessage.make('Reply {n}', { n: this.params.n })
      .type('reply')
      .category(this.params.category ?? 'billing')
      .unlessReadWithin(this.params.wait ?? 30, ['mail'])
    if (this.params.key) message.key(this.params.key)
    return message
  }

  /** Runs while a mail is built, for the tests of a slow send. */
  static whileBuilding: (() => Promise<void>) | null = null

  async asMailMessage() {
    await Reply.whileBuilding?.()
    Reply.built++
    if (this.params.fail) throw new Error(`SMTP refused for 1@x.test: Reply ${this.params.n}`)
    return { subject: `Reply ${this.params.n}` }
  }
}

/** The class under `reply`, without `withInboxRules()`, sending nothing. */
export class PlainReply extends Notification<any, ReplyParams> {
  static options = { name: 'reply', deliverBy: { mail: true } as Record<string, boolean> }

  async shouldSend(): Promise<boolean> {
    return false
  }

  asMailMessage() {
    return { subject: `Reply ${this.params.n}` }
  }
}

/** The class under `reply`, whose `shouldSend()` never calls `super`. */
export class SkipsSuperReply extends withInboxRules(Notification<any, ReplyParams>) {
  static options = { name: 'reply', deliverBy: { mail: true } as Record<string, boolean> }

  async shouldSend(): Promise<boolean> {
    return true
  }

  asMailMessage() {
    return { subject: `Reply ${this.params.n}` }
  }
}

/** Calls `super.shouldSend()`, then refuses: the app's own decision (re-review Minor 3). */
export class RefusesAfterSuperReply extends withInboxRules(Notification<any, ReplyParams>) {
  static options = { name: 'reply', deliverBy: { mail: true } as Record<string, boolean> }

  async shouldSend(): Promise<boolean> {
    return (await super.shouldSend()) && false
  }

  asMailMessage() {
    return { subject: `Reply ${this.params.n}` }
  }
}

/** A `reply` mail waiting to be sent again, written directly, due at 10:30. */
function waitingReply() {
  return {
    sendId: v7(),
    kind: 'redeliver' as const,
    channel: 'mail',
    category: 'billing',
    data: { notification: 'reply', params: { n: 1 }, tenantId: null },
    key: null,
    group: null,
    unlessRead: true,
    inInbox: false,
    digestAt: null,
    sendAt: new Date('2027-01-13T10:30:00Z'),
  }
}

/** A class of the same key with no mail channel: the inbox only. */
export class InboxOnlyReply extends withInboxRules(Notification<any, ReplyParams>) {
  static options = {
    name: 'inbox-only-reply',
    category: 'billing',
    deliverBy: { inbox: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    const message = InboxMessage.make('Reply {n}', { n: this.params.n })
      .type('reply')
      .category('billing')
    if (this.params.key) message.key(this.params.key)
    return message
  }
}

/** Mail only when `urgent`: Facteur leaves the mail out of the other sends (`deliverBy.mail.if`). */
export class MaybeMailReply extends withInboxRules(
  Notification<any, ReplyParams & { urgent?: boolean }>
) {
  static options = {
    name: 'maybe-mail-reply',
    category: 'billing',
    deliverBy: {
      inbox: true,
      mail: { if: ({ params }: { params: { urgent?: boolean } }) => params.urgent === true },
    },
  }

  asInboxMessage() {
    const message = InboxMessage.make('Reply {n}', { n: this.params.n })
      .type('reply')
      .category('billing')
      .unlessReadWithin(30, ['mail'])
    if (this.params.key) message.key(this.params.key)
    return message
  }

  asMailMessage() {
    return { subject: `Reply ${this.params.n}` }
  }
}

/** Mail decided by an `if` that throws for a send that is not urgent, counting its calls. */
export class ThrowingIfReply extends withInboxRules(
  Notification<any, ReplyParams & { urgent?: boolean }>
) {
  static options = {
    name: 'throwing-if-reply',
    category: 'billing',
    deliverBy: {
      inbox: true,
      mail: {
        if: ({ params }: { params: { urgent?: boolean } }) => {
          ThrowingIfReply.asked++
          if (params.urgent !== true) throw new Error('preferences unreadable')
          return true
        },
      },
    },
  }

  asInboxMessage() {
    const message = InboxMessage.make('Reply {n}', { n: this.params.n })
      .type('reply')
      .category('billing')
      .unlessReadWithin(30, ['mail'])
    if (this.params.key) message.key(this.params.key)
    return message
  }

  static asked = 0

  asMailMessage() {
    return { subject: `Reply ${this.params.n}` }
  }
}

/** No `deliverBy`: the channels come from `.via()` alone. */
export class ViaOnlyReply extends withInboxRules(Notification<any, ReplyParams>) {
  // Typed as Facteur's options, which require a `deliverBy` the class leaves out.
  static options = { name: 'via-only-reply', category: 'billing' } as never

  asInboxMessage() {
    const message = InboxMessage.make('Reply {n}', { n: this.params.n })
      .type('reply')
      .category('billing')
      .unlessReadWithin(30, ['mail'])
    if (this.params.key) message.key(this.params.key)
    return message
  }

  asMailMessage() {
    return { subject: `Reply ${this.params.n}` }
  }
}

/** The same, under a name `digests.redeliver` does not list. */
export class Unlisted extends Reply {
  static options = { ...Reply.options, name: 'unlisted' }
}

/** A subclass: it inherits `options.name` ('reply'), which `digests.redeliver` maps to `Reply`. */
export class TeamReply extends Reply {}

/** Facteur's `critical`: never waits. */
export class UrgentReply extends Reply {
  static options = { ...Reply.options, name: 'urgent-reply', critical: true }
}

const REDELIVER = sendConfig({ redeliver: { reply: async () => ({ default: Reply }) } })
const mine = { type: 'users', id: '1', tenantId: null }

async function mailWaits(config = REDELIVER) {
  const app = await sendApp(config, { now: TEN })
  const send = (params: ReplyParams, Class: typeof Reply = Reply) =>
    app.facteur.notification(Class).params(params).to(person('1')).send()
  const subjects = () => app.mail.sent.map((sent) => (sent.message as { subject: string }).subject)
  const logText = () => app.logged.map((entry) => JSON.stringify(entry.args)).join('\n')
  return { ...app, send, subjects, logText }
}

test.group('unlessReadWithin | mail', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if the mail goes at once, or waits as anything but a `redeliver`
  // item naming the class, its params and tenant, due when the wait ends.
  test('a waiting mail is held as a redeliver item, due when the wait ends', async ({ assert }) => {
    const app = await mailWaits()
    await app.send({ n: 1 })
    assert.deepEqual(app.subjects(), [])
    const [row] = await app.rows()
    const items = await app.items()
    assert.lengthOf(items, 1)
    assert.deepInclude(items[0], {
      sendId: row.id,
      kind: 'redeliver',
      channel: 'mail',
      category: 'billing',
      unlessRead: true,
      inInbox: true,
      rowStored: true,
      data: { notification: 'reply', params: { n: 1 }, tenantId: null },
      sendAt: '2027-01-13T10:30:00.000Z',
    })
  })

  // The clock test of the plan. Fails if the mail goes before the wait
  // ends; if it is not the app's own class, sent once, through mail only;
  // or if the inbox gets it again or it is held again.
  test('still unread: nothing at 29 minutes; at 31 the class goes once, by mail only', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.send({ n: 1 })
    Reply.built = 0

    assert.include(await app.sendDue('2027-01-13T10:29:00Z'), { owners: 0 })
    assert.deepEqual(app.subjects(), [])

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { owners: 1, sent: 1 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
    assert.equal(Reply.built, 1)
    assert.deepEqual((app.mail.sent[0].targets as { to: string }).to, '1@x.test')
    assert.lengthOf(await app.rows(), 1)
    assert.deepEqual(await app.items(), [])
    assert.deepEqual(app.digests(), [])

    assert.include(await app.sendDue('2027-01-13T11:00:00Z'), { owners: 0 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
  })

  // Task 8 review m-10. Fails if the send again stores or announces
  // anything in the inbox: no second row, no arrival, no `inbox:*` event.
  test('the send again stores no row, announces no arrival and emits no inbox event', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.send({ n: 1 })
    const arrived: unknown[] = []
    app.manager.setBroadcaster({
      arrived: (...args) => {
        arrived.push(args)
      },
      changed: () => {},
    })
    const emitter = await app.app.container.make('emitter')
    const events: string[] = []
    const listener = (name: unknown) => {
      if (String(name).startsWith('inbox:')) events.push(String(name))
    }
    emitter.onAny(listener)
    try {
      assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 1 })
    } finally {
      emitter.offAny(listener)
      app.manager.setBroadcaster(null)
    }
    assert.deepEqual(app.subjects(), ['Reply 1'])
    assert.lengthOf(await app.rows(), 1)
    assert.deepEqual(arrived, [])
    assert.deepEqual(events, [])
  })

  // Decision 8: fails if the re-sent class is held again (here the person
  // switched the category to a daily digest during the wait).
  test('the class sent again is not held again', async ({ assert }) => {
    const app = await mailWaits()
    await app.send({ n: 1 })
    await app.manager.savePreferences(mine, { frequencies: { billing: 'daily' } })

    await app.sendDue('2027-01-13T10:31:00Z')
    assert.deepEqual(app.subjects(), ['Reply 1'])
    assert.deepEqual(await app.items(), [])
  })

  // REF DeliveryTest: fails if the mail of a row read during the wait goes.
  test('read before the wait ends: nothing sent, the item gone', async ({ assert }) => {
    const app = await mailWaits()
    await app.send({ n: 1 })
    const [row] = await app.rows()
    await app.manager.mark(mine, [row.id], 'read')

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 0, left: 1 })
    assert.deepEqual(app.subjects(), [])
    assert.deepEqual(await app.items(), [])
  })

  // REF sending-notifications.md:114: seeing or archiving is no reading.
  // Fails if an archived, seen or snoozed row stops its mail.
  test('archived, seen or snoozed meanwhile: the mail still goes', async ({ assert }) => {
    const app = await mailWaits()
    await app.send({ n: 1 })
    await app.send({ n: 2 })
    await app.send({ n: 3 })
    const [one, two, three] = await app.rows()
    await app.manager.mark(mine, [one.id], 'archive')
    await app.manager.mark(mine, [two.id], 'seen')
    await app.manager.snooze(mine, [three.id], new Date('2027-01-13T12:00:00Z'))

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 3 })
    assert.sameMembers(app.subjects(), ['Reply 1', 'Reply 2', 'Reply 3'])
  })

  // REF ApplyDeliveryRules:80-87: fails if the mail of a removed row goes.
  test('removed or retracted meanwhile: nothing sent', async ({ assert }) => {
    const app = await mailWaits()
    await app.send({ n: 1 })
    await app.send({ n: 2, key: 'k' })
    // The unkeyed row: two sends in one millisecond are in no set id order.
    const stored = await app.rows()
    const one = stored.find((row) => row.unique_key === null)!
    await app.manager.mark(mine, [one.id], 'delete')
    await app.manager.retract(mine, 'k')

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 0, left: 2 })
    assert.deepEqual(app.subjects(), [])
  })

  // REF ApplyDeliveryRules: a later send with the key supersedes. Fails if
  // the first mail goes, or the later one does not go at its own time.
  test('replaced by its key meanwhile: only the later mail goes, at its time', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.send({ n: 1, key: 'k' })
    app.setNow('2027-01-13T10:10:00Z')
    await app.send({ n: 2, key: 'k' })
    assert.lengthOf(await app.rows(), 1)

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 0, left: 1 })
    assert.deepEqual(app.subjects(), [])
    assert.include(await app.sendDue('2027-01-13T10:41:00Z'), { sent: 1 })
    assert.deepEqual(app.subjects(), ['Reply 2'])
  })

  // Task 9 review m-4. Fails if a later store of the same key that mails
  // nothing (a direct `store()`, or a class without a mail channel) counts
  // as "a later send took over": nobody else mails, and the mail is lost.
  test('a later store of its key that mails nothing keeps the waiting mail', async ({ assert }) => {
    const app = await mailWaits()
    await app.send({ n: 1, key: 'k' })
    app.setNow('2027-01-13T10:10:00Z')
    await app.manager.store(
      mine,
      InboxMessage.make('Direct').type('reply').category('billing').key('k')
    )
    app.setNow('2027-01-13T10:20:00Z')
    await app.facteur.notification(InboxOnlyReply).params({ n: 3, key: 'k' }).to(person('1')).send()
    assert.lengthOf(await app.rows(), 1)

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 1, left: 0 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
  })

  // Task 10 review m-3. Fails if a later send of the key whose mail
  // Facteur leaves out (`deliverBy.mail.if` false) counts as "a later
  // mail took over": nothing mails, and the waiting mail is lost.
  test('a later send of its key that does not mail (deliverBy if) keeps the waiting mail', async ({
    assert,
  }) => {
    const app = await mailWaits(
      sendConfig({ redeliver: { 'maybe-mail-reply': async () => ({ default: MaybeMailReply }) } })
    )
    const send = (params: ReplyParams & { urgent?: boolean }) =>
      app.facteur.notification(MaybeMailReply).params(params).to(person('1')).send()
    await send({ n: 1, key: 'k', urgent: true })
    assert.lengthOf(await app.items(), 1)
    app.setNow('2027-01-13T10:10:00Z')
    await send({ n: 2, key: 'k' })
    assert.deepEqual(app.subjects(), [])
    assert.lengthOf(await app.rows(), 1)

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 1, left: 0 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
  })

  // Task 11 review I-1. Fails if a later send of the key whose mail never
  // ran (`.via()` left it out, or Facteur's own preferences did) counts
  // as "a later mail took over": nothing would mail. Superseded needs the
  // later send's own held mail as evidence.
  test('a later send of its key through .via({ inbox: true }) keeps the waiting mail', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.send({ n: 1, key: 'k' })
    app.setNow('2027-01-13T10:10:00Z')
    await app.facteur
      .notification(Reply)
      .params({ n: 2, key: 'k' })
      .to(person('1'))
      .via({ inbox: true })
      .send()
    assert.lengthOf(await app.rows(), 1)
    assert.lengthOf(await app.items(), 1)

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 1, left: 0 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
  })

  // Task 12 review M-1. Fails if a third send that mails nothing (here
  // `.via({ inbox: true })`) hides the second send, whose mail waits: the
  // evidence is the held rows, not the row's newest send, so S1 is dropped
  // and only S2 goes.
  test('a third send that mails nothing: the second send still takes over, one mail', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.send({ n: 1, key: 'k' })
    app.setNow('2027-01-13T10:10:00Z')
    await app.send({ n: 2, key: 'k' })
    app.setNow('2027-01-13T10:20:00Z')
    await app.facteur
      .notification(Reply)
      .params({ n: 3, key: 'k' })
      .to(person('1'))
      .via({ inbox: true })
      .send()
    assert.lengthOf(await app.rows(), 1)
    assert.lengthOf(await app.items(), 2)

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 0, left: 1 })
    assert.deepEqual(app.subjects(), [])
    assert.include(await app.sendDue('2027-01-13T10:41:00Z'), { sent: 1 })
    assert.deepEqual(app.subjects(), ['Reply 2'])
  })

  // Task 11 review I-1, the documented cost. Fails if a later send of the
  // key that mailed at once (here `critical`, which never waits) drops the
  // waiting mail: without a held mail of that send as evidence, both go.
  test('a later send of its key that mailed at once: the waiting mail still goes, two mails', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.send({ n: 1, key: 'k' })
    app.setNow('2027-01-13T10:10:00Z')
    await app.send({ n: 2, key: 'k' }, UrgentReply)
    assert.deepEqual(app.subjects(), ['Reply 2'])
    assert.lengthOf(await app.rows(), 1)

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 1, left: 0 })
    assert.deepEqual(app.subjects(), ['Reply 2', 'Reply 1'])
  })

  // Task 10 review m-3 (nit of Task 11's review). Fails if the mixin asks
  // `deliverBy.mail.if` again (Facteur asks it, without awaiting), or if a
  // later send whose `if` throws, which fails in Facteur, loses the
  // waiting mail.
  test('a later send whose deliverBy if throws fails; the waiting mail still goes', async ({
    assert,
  }) => {
    const app = await mailWaits(
      sendConfig({ redeliver: { 'throwing-if-reply': async () => ({ default: ThrowingIfReply }) } })
    )
    const send = (params: ReplyParams & { urgent?: boolean }) =>
      app.facteur.notification(ThrowingIfReply).params(params).to(person('1')).send()
    ThrowingIfReply.asked = 0
    await send({ n: 1, key: 'k', urgent: true })
    assert.equal(ThrowingIfReply.asked, 1)
    app.setNow('2027-01-13T10:10:00Z')
    await assert.rejects(() => send({ n: 2, key: 'k' }), 'preferences unreadable')

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 1, left: 0 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
  })

  // Task 10 review m-3 (nit of Task 11's review). Fails if a class without
  // `deliverBy` (its channels from `.via()`) loses a waiting mail to a later
  // send of its key that mails nothing.
  test('no deliverBy: a later .via({ inbox: true }) send keeps the waiting mail', async ({
    assert,
  }) => {
    const app = await mailWaits(
      sendConfig({ redeliver: { 'via-only-reply': async () => ({ default: ViaOnlyReply }) } })
    )
    const send = (params: ReplyParams, via: Record<string, boolean>) =>
      app.facteur.notification(ViaOnlyReply).params(params).to(person('1')).via(via).send()
    await send({ n: 1, key: 'k' }, { inbox: true, mail: true })
    assert.lengthOf(await app.items(), 1)
    app.setNow('2027-01-13T10:10:00Z')
    await send({ n: 2, key: 'k' }, { inbox: true })

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 1, left: 0 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
  })

  // Task 8 review I-1. Fails if a row that changed id without a later
  // send (a wake from snooze) counts as superseded: the unread row's mail
  // would never go.
  test('snoozed and woken before the wait ends: the mail still goes, once', async ({ assert }) => {
    const app = await mailWaits()
    await app.send({ n: 1 })
    const [row] = await app.rows()
    await app.manager.snooze(mine, [row.id], new Date('2027-01-13T10:10:00Z'))
    // The wake picks due rows by the real clock: the snooze is made due now.
    await app.db
      .from('inbox_notifications')
      .where('id', row.id)
      .update({ snoozed_until: sqlDateTime(app.db.connection(), new Date('2020-01-01T00:00:00Z')) })
    assert.equal(await app.manager.wake(mine), 1)
    const [woken] = await app.rows()
    assert.notEqual(woken.id, row.id)

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 1, left: 0 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
    assert.deepEqual(await app.items(), [])
  })

  // Task 8 review I-1. Fails if two sends of one key stored in the other
  // order than their ids (the row then takes a third id) send no mail at
  // all, or both: exactly the later send's mail goes.
  test('two sends of one key stored in the other order: exactly the later send mails', async ({
    assert,
  }) => {
    const app = await mailWaits()
    // Send A's id is minted first, but B is stored first.
    const a = v7()
    await app.send({ n: 2, key: 'k' })
    const [b] = await app.rows()
    await app.manager.hold(mine, {
      sendId: a,
      kind: 'redeliver',
      channel: 'mail',
      category: 'billing',
      data: { notification: 'reply', params: { n: 1, key: 'k' }, tenantId: null } as never,
      key: 'k',
      group: null,
      unlessRead: true,
      inInbox: true,
      digestAt: new Date('2027-01-13T10:30:00Z'),
      sendAt: new Date('2027-01-13T10:30:00Z'),
    })
    const hooks = app.manager[INBOX_TEST_HOOKS]()
    await app.db.transaction(async (trx) => {
      const row = await InboxNotification.query({ client: trx }).where('id', b.id).firstOrFail()
      await hooks.bump(trx, row, {}, a)
    })
    const [third] = await app.rows()
    assert.notEqual(third.id, b.id)
    assert.notEqual(third.id, a)

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 1, left: 1 })
    assert.deepEqual(app.subjects(), ['Reply 2'])
  })

  // Review Focus 5: fails if a mail due during a pause goes, or does not
  // go when the pause ends.
  test('a pause during the wait pushes the mail to its end', async ({ assert }) => {
    const app = await mailWaits()
    await app.send({ n: 1 })
    await app.pauseUntil('2027-01-13T12:00:00Z')

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 0, moved: 1 })
    assert.include(await app.sendDue('2027-01-13T11:59:00Z'), { owners: 0 })
    assert.include(await app.sendDue('2027-01-13T12:00:00Z'), { sent: 1 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
  })

  // Fails if a mail sent during a pause waits only for its minutes, not
  // also for the end of the pause.
  test('sent during a pause: the item waits for the later of the wait and the pause', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.pauseUntil('2027-01-13T12:00:00Z')
    await app.send({ n: 1 })
    const [item] = await app.items()
    assert.equal(item.kind, 'redeliver')
    assert.equal(item.sendAt, '2027-01-13T12:00:00.000Z')
  })

  // Review Focus 5, Task 7's reschedule: fails if a resume during the wait
  // leaves the mail at the old pause end instead of the end of its wait,
  // or if a frequency change sends it into a digest.
  test('a resume during the wait brings the mail back to the end of its wait', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.pauseUntil('2027-01-13T12:00:00Z')
    await app.send({ n: 1 })
    app.setNow('2027-01-13T10:10:00Z')
    await app.manager.resume(mine)
    await app.manager.setPreferences(mine, { frequencies: { billing: 'daily' } })
    const [item] = await app.items()
    assert.deepInclude(item, {
      kind: 'redeliver',
      digestAt: '2027-01-13T10:30:00.000Z',
      sendAt: '2027-01-13T10:30:00.000Z',
    })
    assert.include(await app.sendDue('2027-01-13T10:30:00Z'), { sent: 1 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
  })

  // Decision 8: fails if an unregistered class waits (it could never be
  // sent again) or goes silently; the log names the class and the channel only.
  test('a class missing from digests.redeliver mails at once, and the logger says how to fix it', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.send({ n: 1 }, Unlisted)
    assert.deepEqual(app.subjects(), ['Reply 1'])
    assert.deepEqual(await app.items(), [])
    const warning = app.logged.find((entry) => String(entry.args[1]).includes('unlessReadWithin'))
    assert.exists(warning)
    assert.match(String(warning!.args[1]), /digests\.redeliver/)
    assert.match(String(warning!.args[1]), /"unlisted"/)
    assert.deepInclude(warning!.args[0] as object, { notification: 'Unlisted', channel: 'mail' })
    assert.notInclude(app.logText(), 'Reply 1')
  })

  // Task 8 review I-2. Fails if a subclass that inherits its parent's
  // `options.name` is held: it would come back as the parent with its params.
  test("a subclass under its parent's name mails at once, and the logger says why", async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.send({ n: 1 }, TeamReply)
    assert.deepEqual(app.subjects(), ['Reply 1'])
    assert.deepEqual(await app.items(), [])
    const warning = app.logged.find((entry) => String(entry.args[1]).includes('unlessReadWithin'))
    assert.exists(warning)
    assert.match(String(warning!.args[1]), /"reply"/)
    assert.match(String(warning!.args[1]), /another class/)
    assert.deepInclude(warning!.args[0] as object, { notification: 'TeamReply', channel: 'mail' })
    assert.notInclude(app.logText(), 'Reply 1')
  })

  // Task 9 review m-7. Fails if a loader that throws when the mail is held
  // logs the subclass message, which sends the developer to the wrong fix.
  test('a registry loader that throws at hold time mails at once, and the logger says the loader failed', async ({
    assert,
  }) => {
    const app = await mailWaits(
      sendConfig({
        redeliver: {
          reply: async () => {
            throw Object.assign(new Error('Cannot find module /secret/path'), {
              code: 'ERR_MODULE_NOT_FOUND',
            })
          },
        },
      })
    )
    await app.send({ n: 1 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
    assert.deepEqual(await app.items(), [])
    const warning = app.logged.find((entry) => String(entry.args[1]).includes('unlessReadWithin'))
    assert.exists(warning)
    const text = String(warning!.args[1])
    assert.notMatch(text, /another class/)
    assert.match(text, /the loader of "digests\.redeliver\["reply"\]" failed/)
    assert.match(text, /ERR_MODULE_NOT_FOUND/)
    // The error's name and code only, never its message.
    assert.notInclude(app.logText(), '/secret/path')
    assert.deepInclude(warning!.args[0] as object, { notification: 'Reply', channel: 'mail' })
  })

  // Task 8 review m-5. Fails if the scope of a send again skips the rules
  // for more than the one instance it is for: another send made inside it
  // (by the class's builder, or a listener) must keep its rules.
  test('inside a send again, only that class is let through once; another send keeps its rules', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await redeliveryScope.run({ sendId: 'x', notification: Reply }, async () => {
      // The re-sent instance: no rule, so not held again.
      await app.send({ n: 1 })
      // A second send in the same scope: held as any other.
      await app.send({ n: 2 })
    })
    assert.deepEqual(app.subjects(), ['Reply 1'])
    const items = await app.items()
    assert.lengthOf(items, 1)
    assert.deepInclude(items[0].data as object, { params: { n: 2 } })
  })

  // Task 8 review m-7 (ruling). Fails if a name that no longer resolves
  // when the wait ends is tried again until prune, with an error each time:
  // it is forgotten, with one error naming the class and the channel.
  test('a name no longer in digests.redeliver when the wait ends: forgotten, one error', async ({
    assert,
  }) => {
    const app = await mailWaits(
      sendConfig({ redeliver: { reply: async () => ({ default: Reply }) } })
    )
    await app.send({ n: 1 })
    delete (app.manager.config.digests!.redeliver as Record<string, unknown>).reply

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 0, failed: 0, left: 1 })
    assert.deepEqual(await app.items(), [])
    const errors = app.logged.filter((entry) => entry.level === 'error')
    assert.lengthOf(errors, 1)
    assert.deepInclude(errors[0].args[0] as object, { notification: 'reply', channel: 'mail' })
    assert.match(String(errors[0].args[1]), /digests\.redeliver/)
    assert.notInclude(app.logText(), 'Reply 1')
  })

  // Task 8 review m-7 (ruling). Fails if the app's own `shouldSend()`
  // refusing the send again is retried or logged: the app decided.
  test("the app's shouldSend() refusing the send again: forgotten quietly", async ({ assert }) => {
    const app = await mailWaits()
    await app.send({ n: 1 })
    Reply.refuse = true
    try {
      assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 0, failed: 0, left: 1 })
    } finally {
      Reply.refuse = false
    }
    assert.deepEqual(app.subjects(), [])
    assert.deepEqual(await app.items(), [])
    assert.deepEqual(app.logged, [])
  })

  // Final review Minor 2. Fails if a send again that ran no channel, by a
  // class that is no `withInboxRules()` class any more, is forgotten without
  // a word: nothing tells the app's refusal from a configuration slip.
  test('a class without withInboxRules() that sends nothing again: forgotten, warned', async ({
    assert,
  }) => {
    const app = await mailWaits(
      sendConfig({ redeliver: { reply: async () => ({ default: PlainReply }) } })
    )
    await app.manager.hold(me, waitingReply(), null)

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 0, failed: 0, left: 1 })
    assert.deepEqual(await app.items(), [])
    const [warning] = app.logged
    assert.equal(warning?.level, 'warn')
    assert.deepInclude(warning.args[0] as object, { notification: 'reply', channel: 'mail' })
    assert.match(String(warning.args[1]), /withInboxRules\(\)/)
    assert.notInclude(app.logText(), 'x.test')
  })

  // Final review Minor 2. Fails if an override of shouldSend() that skips
  // `super` (the mixin never runs) and a notifiable without a mail target
  // are taken for the app's refusal: the send went through, no channel ran,
  // so it waits and warns as any send again that ran no channel.
  test('an override that skips super, without a mail target: kept and warned', async ({
    assert,
  }) => {
    const app = await mailWaits(
      sendConfig({
        redeliver: { reply: async () => ({ default: SkipsSuperReply }) },
        notifiableOf: (who) => ({
          id: Number(who.id),
          notificationTargets: () => ({ inbox: { notifiableId: who.id } }),
        }),
      })
    )
    await app.manager.hold(me, waitingReply(), null)

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 0, failed: 1, left: 0 })
    assert.lengthOf(await app.items(), 1)
    const [warning] = app.logged
    assert.equal(warning?.level, 'warn')
    assert.match(String(warning.args[1]), /no channel/)
  })

  // Re-review Minor 3. Fails if an override that calls `super.shouldSend()`
  // and then refuses is retried until prune: Facteur never went past
  // shouldSend() (no afterSend), so it is the app's refusal.
  test('an override that refuses after super: forgotten quietly', async ({ assert }) => {
    const app = await mailWaits(
      sendConfig({ redeliver: { reply: async () => ({ default: RefusesAfterSuperReply }) } })
    )
    await app.manager.hold(me, waitingReply(), null)

    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 0, failed: 0, left: 1 })
    assert.deepEqual(await app.items(), [])
    assert.deepEqual(app.logged, [])
  })

  // Task 8 review m-8. Fails if an owner's sends again run past the lease
  // without renewing it before each: an item another run took over
  // meanwhile would be sent by both.
  test('each send again renews the lease first; an item taken over meanwhile is left', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.send({ n: 1 })
    await app.send({ n: 2 })
    const other = v7()
    let first = true
    Reply.whileBuilding = async () => {
      if (!first) return
      first = false
      // The first send takes past the lease, and another run takes the second.
      app.setNow('2027-01-13T10:42:00Z')
      const [, second] = await app.claims()
      await app.db
        .from(app.manager.config.digestTable)
        .where('id', second.id)
        .update({ claimed_by: other })
    }
    try {
      await app.sendDue('2027-01-13T10:31:00Z')
    } finally {
      Reply.whileBuilding = null
    }
    assert.deepEqual(app.subjects(), ['Reply 1'])
    const [left] = await app.claims()
    assert.equal(left.claimedBy, other)
  })

  // Decision 8: fails if params that JSON changes are held (the class
  // would be sent again with other params) or logged.
  test('params that do not survive JSON mail at once, and the logger says why', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.send({ n: 1, at: new Date('2027-01-13T09:00:00Z') })
    assert.deepEqual(app.subjects(), ['Reply 1'])
    assert.deepEqual(await app.items(), [])
    const warning = app.logged.find((entry) => String(entry.args[1]).includes('JSON'))
    assert.exists(warning)
    assert.notInclude(app.logText(), '2027-01-13T09')
  })

  // Decision 8 and decision 3: fails if, without digests, the mail is held
  // or goes silently.
  test('without digests the mail goes at once, and the logger says why', async ({ assert }) => {
    const app = await mailWaits({ ...SEND, digests: false })
    await app.send({ n: 1 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
    const warning = app.logged.find((entry) => String(entry.args[1]).includes('unlessReadWithin'))
    assert.exists(warning)
    assert.match(String(warning!.args[1]), /"digests"/, String(warning!.args[1]))
  })

  // Review Focus 4: fails if a critical class waits.
  test('a critical class never waits', async ({ assert }) => {
    const app = await mailWaits()
    await app.send({ n: 1 }, UrgentReply)
    assert.deepEqual(app.subjects(), ['Reply 1'])
    assert.deepEqual(await app.items(), [])
  })

  // Fails if a category's daily digest does not take the waiting mail,
  // marked unless_read, at the first digest after the wait; or keeps it once read.
  test('a daily digest takes the waiting mail, and leaves it out once read', async ({ assert }) => {
    const app = await mailWaits()
    await app.manager.savePreferences(mine, { frequencies: { billing: 'daily' } })
    await app.send({ n: 1 })
    await app.send({ n: 2 })
    const items = await app.items()
    assert.deepEqual(
      items.map((item) => [item.kind, item.unlessRead, item.digestAt]),
      [
        ['digest', true, '2027-01-14T08:00:00.000Z'],
        ['digest', true, '2027-01-14T08:00:00.000Z'],
      ]
    )
    const [one] = await app.rows()
    await app.manager.mark(mine, [one.id], 'read')

    assert.include(await app.sendDue('2027-01-14T08:00:00Z'), { sent: 1, left: 1 })
    const [digest] = app.digests()
    assert.equal(digest.digest.count, 1)
  })

  // Task 8 review m-2. Fails if the person's own change of frequency
  // during the wait lets a digest item that waits to be read go before the
  // wait ends (instant: at once; hourly from daily: the next hour).
  test('a frequency change during the wait never sends a waiting digest item before the wait ends', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.manager.savePreferences(mine, { frequencies: { billing: 'hourly' } })
    app.setNow('2027-01-13T10:10:00Z')
    await app.send({ n: 1, wait: 60 })
    const [held] = await app.items()
    assert.deepInclude(held, { kind: 'digest', digestAt: '2027-01-13T12:00:00.000Z' })

    app.setNow('2027-01-13T10:15:00Z')
    await app.manager.savePreferences(mine, { frequencies: { billing: 'instant' } })
    const [moved] = await app.items()
    assert.equal(moved.sendAt, '2027-01-13T11:10:00.000Z')
    assert.include(await app.sendDue('2027-01-13T10:16:00Z'), { owners: 0 })
    assert.include(await app.sendDue('2027-01-13T11:10:00Z'), { sent: 1 })

    // Daily then hourly: the next hour (11:00) is before the end of the wait.
    const again = await mailWaits()
    await again.manager.savePreferences(mine, { frequencies: { billing: 'daily' } })
    again.setNow('2027-01-13T10:10:00Z')
    await again.send({ n: 1, wait: 60 })
    await again.manager.savePreferences(mine, { frequencies: { billing: 'hourly' } })
    const [hourly] = await again.items()
    assert.equal(hourly.sendAt, '2027-01-13T11:10:00.000Z')
  })

  // Fails if a wait longer than the time to the next digest lets the digest
  // take the mail before the wait ends.
  test('a wait past the next digest takes the digest after it', async ({ assert }) => {
    const app = await mailWaits()
    await app.manager.savePreferences(mine, { frequencies: { billing: 'hourly' } })
    app.setNow('2027-01-13T10:10:00Z')
    await app.send({ n: 1, wait: 60 })
    const [item] = await app.items()
    assert.equal(item.digestAt, '2027-01-13T12:00:00.000Z')
  })

  // Fails if two senders at once send the mail twice.
  test('two senders at once send it once', async ({ assert }) => {
    const app = await mailWaits()
    await app.send({ n: 1 })
    const at = new Date('2027-01-13T10:31:00Z')
    await Promise.all([
      app.manager.digests.sendDue({ now: at }),
      app.manager.digests.sendDue({ now: at }),
    ])
    assert.deepEqual(app.subjects(), ['Reply 1'])
  })

  // Fails if a class that throws when sent again loses the mail, or keeps
  // it claimed; the log carries identifiers only.
  test('the class throwing when sent again: kept, tried again 1 minute later', async ({
    assert,
  }) => {
    const app = await mailWaits()
    await app.send({ n: 1, fail: true })
    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { sent: 0, failed: 1 })
    const [claim] = await app.claims()
    assert.deepEqual(
      { by: claim.claimedBy, at: claim.sendAt },
      { by: null, at: '2027-01-13T10:32:00.000Z' }
    )
    assert.notInclude(app.logText(), '1@x.test')
    assert.notInclude(app.logText(), 'Reply 1')
  })

  // Fails if a registry entry that cannot be loaded loses the mail.
  test('a registry entry that fails to load: kept and tried again', async ({ assert }) => {
    // It loads when the mail is held (the class is checked then, Task 8
    // review I-2), and fails when the wait ends.
    let broken = false
    const app = await mailWaits(
      sendConfig({
        redeliver: {
          reply: async () => {
            if (broken) throw new Error('cannot find module')
            return { default: Reply }
          },
        },
      })
    )
    await app.send({ n: 1 })
    broken = true
    assert.include(await app.sendDue('2027-01-13T10:31:00Z'), { failed: 1 })
    broken = false
    assert.include(await app.sendDue('2027-01-13T10:32:00Z'), { sent: 1 })
    assert.deepEqual(app.subjects(), ['Reply 1'])
  })

  // Off = zero cost: fails if a send that does not wait touches the held items.
  test('a mail that does not wait reads and writes nothing new', async ({ assert }) => {
    const app = await mailWaits()
    const sql = await app.statements(() =>
      app.facteur.notification(Note).params({}).to(person('1')).send()
    )
    assert.deepEqual(app.subjects(), ['A note, sent at once'])
    assert.deepEqual(
      sql.filter((query) => query.includes(app.manager.config.digestTable)),
      []
    )
  })
})
