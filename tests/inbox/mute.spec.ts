import { test } from '@japa/runner'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import type { InboxBroadcaster, InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * Muting a thread on the server, after the reference's `REF/tests/MuteTest.php`.
 * Here a mute is per tenant (decision 4 of the stage): every other read is.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }

class Breach {
  static options = { name: 'Breach', critical: true }
}

const reply = (thread = 7) =>
  InboxMessage.make(`Sophie replied in thread #${thread}`).type('reply').group(`thread:${thread}`)

async function setup(inbox?: InboxConfig) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const arrived: string[] = []
  const changed: Array<{ change: unknown; counts: unknown; exceptUid?: string }> = []
  const broadcaster: InboxBroadcaster = {
    arrived: (_t, payload) => {
      arrived.push(payload.id)
    },
    changed: (_t, payload, exceptUid) => {
      changed.push({ ...payload, exceptUid })
    },
  }
  manager.setBroadcaster(broadcaster)
  const groups = async (target: NotifiableRef) => {
    const { rows } = await manager.list(target)
    return rows.map((row) => row.groupKey).sort()
  }
  const mutes = () => db.from('inbox_mutes').select('*')

  /** The SQL of the queries `fn` runs on the default connection. */
  async function sqlOf(fn: () => Promise<unknown>) {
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
  return { app, db, manager, arrived, changed, groups, mutes, sqlOf }
}

test.group('InboxManager | mute', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a second mute inserts again (a unique violation) or unmute leaves a copy behind.
  test('muting twice mutes once, and one unmute ends it', async ({ assert }) => {
    const { manager, mutes } = await setup()
    await manager.mute(me, 'thread:7')
    await manager.mute(me, 'thread:7')
    assert.lengthOf(await mutes(), 1)
    assert.isTrue(await manager.isMuted(me, 'thread:7'))

    await manager.unmute(me, 'thread:7')
    assert.isFalse(await manager.isMuted(me, 'thread:7'))
    assert.lengthOf(await mutes(), 0)
  })

  // Fails if the insert does not ignore the unique conflict: the loser of the race throws.
  test('concurrent mutes of the same thread keep one row and never fail', async ({ assert }) => {
    const { manager, mutes } = await setup()
    await Promise.all([
      manager.mute(me, 'thread:7'),
      manager.mute(me, 'thread:7'),
      manager.mute(me, 'thread:7'),
    ])
    assert.lengthOf(await mutes(), 1)
  })

  // Fails if muting hides or changes what the user already has.
  test('the items the user already has stay as they were', async ({ assert }) => {
    const { manager } = await setup()
    const row = (await manager.store(me, reply()))!
    await manager.mute(me, 'thread:7')

    const found = await manager.find(me, row.id)
    assert.isNotNull(found)
    assert.isNull(found!.readAt)
    assert.isNull(found!.archivedAt)
  })

  // Fails if store() skips the mute check, or skips more than the muted thread.
  test('a new send in a muted thread is not stored; another thread is', async ({ assert }) => {
    const { manager, arrived, groups } = await setup()
    await manager.store(me, reply())
    await manager.mute(me, 'thread:7')
    arrived.length = 0

    assert.isNull(await manager.store(me, reply()))
    assert.isNotNull(await manager.store(me, reply(8)))
    assert.isNotNull(await manager.store(me, InboxMessage.make('Password changed').type('pw')))

    assert.deepEqual(await groups(me), [null, 'thread:7', 'thread:8'] as any)
    assert.lengthOf(arrived, 2)
  })

  // Fails if the mute check runs after the keyed or once paths: they would store anyway.
  test('keyed and once sends in a muted thread are skipped too', async ({ assert }) => {
    const { manager, groups } = await setup()
    await manager.mute(me, 'thread:7')
    assert.isNull(await manager.store(me, reply().key('build')))
    assert.isNull(await manager.store(me, reply().once('build')))
    assert.deepEqual(await groups(me), [])
  })

  // Fails if mention() or Facteur's `critical` stop going through a mute.
  test('a mention and a critical send reach a muted thread', async ({ assert }) => {
    const { manager, groups } = await setup()
    await manager.mute(me, 'thread:7')

    assert.isNotNull(await manager.store(me, reply().mention()))
    assert.isNotNull(await manager.store(me, reply().from(new Breach())))
    assert.deepEqual(await groups(me), ['thread:7', 'thread:7'])
    assert.isTrue(await manager.isMuted(me, 'thread:7'))
  })

  // Fails if a locked category stops at a mute (decision 6 of Stage 4: it
  // always reaches the user, like a mention or a critical send).
  test('a locked category reaches a muted thread', async ({ assert }) => {
    const { manager, groups } = await setup({
      categories: { account: { label: 'Account', locked: true }, billing: { label: 'Billing' } },
    })
    await manager.mute(me, 'thread:7')

    assert.isNotNull(await manager.store(me, reply().category('account')))
    assert.isNull(await manager.store(me, reply().category('billing')))
    assert.isTrue(await manager.wouldStore(me, reply().category('account')))
    assert.isFalse(await manager.wouldStore(me, reply().category('billing')))
    assert.deepEqual(await groups(me), ['thread:7'])
  })

  // Fails if mutes are not scoped by owner and tenant (decision 4: per tenant).
  test("a mute is the owner's, in its tenant only", async ({ assert }) => {
    const { manager, groups } = await setup()
    await manager.mute(me, 'thread:7')

    assert.isFalse(await manager.isMuted(sophie, 'thread:7'))
    assert.isFalse(await manager.isMuted(meInOrg, 'thread:7'))
    assert.isNotNull(await manager.store(sophie, reply()))
    assert.isNotNull(await manager.store(meInOrg, reply()))
    assert.deepEqual(await groups(meInOrg), ['thread:7'])

    await manager.mute(meInOrg, 'thread:8')
    assert.isFalse(await manager.isMuted(me, 'thread:8'))
    await manager.unmute(meInOrg, 'thread:7')
    assert.isTrue(await manager.isMuted(me, 'thread:7'))
  })

  // Fails if the mute check ignores `actions.mute`, or turning it off deletes the mutes.
  test('with muting off, sends are stored and the mutes are kept for later', async ({ assert }) => {
    const { manager, mutes, groups } = await setup({ actions: { mute: false } })
    await manager.mute(me, 'thread:7')

    assert.isNotNull(await manager.store(me, reply()))
    assert.deepEqual(await groups(me), ['thread:7'])
    assert.lengthOf(await mutes(), 1)
    assert.isTrue(await manager.isMuted(me, 'thread:7'))
  })

  // Fails if mutedGroups reads per group (or at all for no groups), or leaks another tenant's mutes.
  test('mutedGroups answers a page of groups with one query', async ({ assert }) => {
    const { manager, sqlOf } = await setup()
    await manager.mute(me, 'thread:7')
    await manager.mute(me, 'thread:9')
    await manager.mute(meInOrg, 'thread:8')

    let result!: Set<string>
    const queries = await sqlOf(async () => {
      result = await manager.mutedGroups(me, ['thread:7', 'thread:8', 'thread:9', 'thread:7'])
    })
    assert.deepEqual([...result].sort(), ['thread:7', 'thread:9'])
    assert.lengthOf(queries, 1)

    const none = await sqlOf(async () => {
      const empty = await manager.mutedGroups(me, [])
      assert.equal(empty.size, 0)
    })
    assert.lengthOf(none, 0)
  })

  // Fails if `#changed` still drops a change with no ids, or the change lacks its group.
  test('mute and unmute announce a change of the group with no ids', async ({ assert }) => {
    const { manager, changed } = await setup()
    await manager.store(me, reply())

    await manager.mute(me, 'thread:7', 'uid-1')
    await manager.unmute(me, 'thread:7')

    assert.deepEqual(
      changed.map((c) => c.change),
      [
        { action: 'mute', ids: [], group: 'thread:7' },
        { action: 'unmute', ids: [], group: 'thread:7' },
      ]
    )
    assert.equal(changed[0].exceptUid, 'uid-1')
    assert.containsSubset(changed[0].counts, { unread: 1 })
  })

  // Fails if the mute reads skip the owner check of the inbox (the 100-character columns).
  test('an owner too long for the columns is refused', async ({ assert }) => {
    const { manager } = await setup()
    const long: NotifiableRef = { type: 'users', id: 'x'.repeat(101), tenantId: null }
    await assert.rejects(() => manager.mute(long, 'thread:7'), /stores at most 100/)
    await assert.rejects(() => manager.isMuted(long, 'thread:7'), /stores at most 100/)
  })

  // Fails if the mute check reads outside the send's transaction: it would miss
  // a mute made in it (or, on SQLite's one connection, wait forever).
  test("a send in a transaction sees the transaction's mute", async ({ assert }) => {
    const { manager, db } = await setup()
    const stored = await db.transaction(async (trx) => {
      await trx
        .insertQuery()
        .table('inbox_mutes')
        .insert({
          notifiable_type: 'users',
          notifiable_id: '1',
          tenant_id: '',
          group_key: 'thread:7',
          created_at: sqlDateTime(trx, new Date()),
        })
      return manager.store(me, reply().useTransaction(trx))
    })
    assert.isNull(stored)
  })

  // Fails if wouldStore() disagrees with store() on a mute.
  test('wouldStore() says whether store() would skip the send for a mute', async ({ assert }) => {
    const { manager } = await setup()
    await manager.mute(me, 'thread:7')
    assert.isFalse(await manager.wouldStore(me, reply()))
    assert.isTrue(await manager.wouldStore(me, reply().mention()))
    assert.isTrue(await manager.wouldStore(me, reply(8)))
    assert.isTrue(await manager.wouldStore(me, InboxMessage.make('No group').type('t')))
  })

  // Fails if mute() lets a group longer than the column through: MySQL's
  // INSERT IGNORE would store it cut to 255 characters, a mute nothing matches.
  test('a group longer than 255 characters is refused by mute and unmute, and is never muted', async ({
    assert,
  }) => {
    const { manager, mutes, changed } = await setup()
    const long = 'g'.repeat(256)
    await assert.rejects(() => manager.mute(me, long), /255/)
    await assert.rejects(() => manager.unmute(me, long), /255/)
    assert.lengthOf(await mutes(), 0)
    assert.lengthOf(changed, 0)
    // A read answers: it can never be muted.
    assert.isFalse(await manager.isMuted(me, long))
    assert.deepEqual([...(await manager.mutedGroups(me, [long]))], [])
    // 255 is still fine.
    await manager.mute(me, 'g'.repeat(255))
    assert.isTrue(await manager.isMuted(me, 'g'.repeat(255)))
    // Counted in characters, as store() and MySQL count them.
    const emoji = '\u{1F600}'.repeat(200)
    await manager.mute(me, emoji)
    assert.isTrue(await manager.isMuted(me, emoji))
    await assert.rejects(() => manager.mute(me, long), /E_INBOX_FIELD_TOO_LONG|Inbox field "group"/)
  })
  // Fails if mute, unmute, isMuted or mutedGroups count UTF-16 units while store() counts
  // characters: a group of 128-255 astral characters would be stored but never muted.
  test('a group of astral characters store() takes can be muted, read and unmuted', async ({
    assert,
  }) => {
    const { manager } = await setup()
    for (const size of [128, 200, 255]) {
      const thread = '\u{1F600}'.repeat(size)
      const send = () => InboxMessage.make('Hi').type('reply').group(thread)
      assert.isNotNull(await manager.store(me, send()))
      await manager.mute(me, thread)
      assert.isTrue(await manager.isMuted(me, thread))
      assert.deepEqual([...(await manager.mutedGroups(me, [thread]))], [thread])
      assert.isNull(await manager.store(me, send()))
      await manager.unmute(me, thread)
      assert.isFalse(await manager.isMuted(me, thread))
    }
  })
})

test.group('InboxManager | listing mutes', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if mutes() reads another owner's or tenant's mutes, or misorders them.
  test('mutes() lists the target own mutes in its tenant, newest first', async ({ assert }) => {
    const { manager, db } = await setup()
    await manager.mute(me, 'thread:1')
    await manager.mute(me, 'thread:2')
    await manager.mute(sophie, 'thread:3')
    await manager.mute(meInOrg, 'thread:4')
    // An older mute of mine, to check the order by date (not by insertion).
    await db.table('inbox_mutes').insert({
      notifiable_type: 'users',
      notifiable_id: '1',
      tenant_id: '',
      group_key: 'thread:0',
      created_at: sqlDateTime(db.connection(), new Date('2026-01-02T03:04:05Z')),
    })

    const mine = await manager.mutes(me)

    assert.deepEqual(
      mine.map((m) => m.group),
      ['thread:2', 'thread:1', 'thread:0']
    )
    assert.equal(mine[2].mutedAt, '2026-01-02T03:04:05.000Z')
    assert.isTrue(mine.every((m) => !Number.isNaN(Date.parse(m.mutedAt))))
    const inOrg = await manager.mutes(meInOrg)
    const sophies = await manager.mutes(sophie)
    assert.deepEqual(
      inOrg.map((m) => m.group),
      ['thread:4']
    )
    assert.deepEqual(
      sophies.map((m) => m.group),
      ['thread:3']
    )
  })

  // Fails if mutes() is unbounded: a user with thousands of mutes would read them all.
  test('mutes() lists at most 500', async ({ assert }) => {
    const { manager, db } = await setup()
    const stamp = sqlDateTime(db.connection(), new Date())
    // By hundreds: SQLite caps the compound SELECT a multi-row insert becomes.
    for (let start = 0; start <= 500; start += 100) {
      await db.table('inbox_mutes').multiInsert(
        Array.from({ length: Math.min(100, 501 - start) }, (_, i) => ({
          notifiable_type: 'users',
          notifiable_id: '1',
          tenant_id: '',
          group_key: `thread:${start + i}`,
          created_at: stamp,
        }))
      )
    }

    const listed = await manager.mutes(me)

    assert.lengthOf(listed, 500)
    // Same date: the latest muted first, so the first one is the one left out.
    assert.equal(listed[0].group, 'thread:500')
    assert.notInclude(
      listed.map((m) => m.group),
      'thread:0'
    )
  })
})
