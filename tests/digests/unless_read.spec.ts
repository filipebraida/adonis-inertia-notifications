import { test } from '@japa/runner'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { parseSqlDateTime, sqlDateTime } from '../../src/inbox/inbox_query.js'
import { INBOX_TEST_HOOKS, MARK_CRITICAL } from '../../src/inbox/internal.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { pushApp, type PushApp } from '../push/push_app.js'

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
