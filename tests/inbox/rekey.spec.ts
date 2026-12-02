import { test } from '@japa/runner'

import { INBOX_TEST_HOOKS, InboxRowGoneError } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import type { InboxBroadcaster, InboxCounts, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }

/** The id of the row `findByAnyId` finds, or `undefined`. */
async function idFound(
  manager: { findByAnyId(t: NotifiableRef, id: string): Promise<{ id: string } | null> },
  target: NotifiableRef,
  id: string
) {
  const found = await manager.findByAnyId(target, id)
  return found?.id
}

type Arrived = { id: string; counts: InboxCounts; replaces?: string; quiet?: true }

async function setup() {
  const { app, db } = await setupApp()
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const hooks = manager[INBOX_TEST_HOOKS]()
  const arrived: Arrived[] = []
  const broadcaster: InboxBroadcaster = {
    arrived: (_target, payload) => {
      arrived.push(payload)
    },
    changed: () => {},
  }

  async function seed(target: NotifiableRef, n: number) {
    const ids: string[] = []
    for (let i = 0; i < n; i++) {
      const row = await manager.store(target, InboxMessage.make(`Item ${i}`).type('test'))
      ids.push(row!.id)
    }
    return ids
  }

  /** Moves a row to the top in a transaction of its own, as the callers of `#bump` will. */
  function bump(id: string, patch: Record<string, unknown> = {}) {
    return db.transaction(async (trx) => {
      const row = await InboxNotification.query({ client: trx }).where('id', id).firstOrFail()
      return hooks.bump(trx, row, patch)
    })
  }

  const row = (id: string) => db.from('inbox_notifications').where('id', id).first()
  const collapsedOf = async (id: string) => {
    const found = await InboxNotification.find(id)
    return found?.collapsed ?? null
  }
  return { app, db, manager, hooks, arrived, broadcaster, seed, bump, row, collapsedOf }
}

test.group('InboxManager | moving a row to the top under a new id', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if #bump keeps the id (or does not move created_at): the row would stay in its place.
  test('the row gets a new id that sorts first, with its content and a fresh created_at', async ({
    assert,
  }) => {
    const { manager, seed, bump, row } = await setup()
    const ids = await seed(me, 3)
    const before = await InboxNotification.findOrFail(ids[0])

    const moved = await bump(ids[0])

    assert.equal(moved.replaces, ids[0])
    assert.notEqual(moved.id, ids[0])
    assert.isTrue(moved.id > ids[2])
    assert.isNull(await row(ids[0]))
    const { rows } = await manager.list(me)
    assert.deepEqual(
      rows.map((r) => r.id),
      [moved.id, ids[2], ids[1]]
    )
    const after = await InboxNotification.findOrFail(moved.id)
    assert.equal(after.data.title, 'Item 0')
    assert.isTrue(after.createdAt.toMillis() >= before.createdAt.toMillis())
  })

  // Fails if the patch is not written with the new id (a second statement, or ignored).
  test('the patch is written together with the new id', async ({ assert }) => {
    const { manager, seed, bump, row } = await setup()
    const [id] = await seed(me, 1)
    await manager.mark(me, [id], 'read')
    const read = await row(id)
    assert.isNotNull(read.read_at)

    const moved = await bump(id, { read_at: null, seen_at: null })

    const after = await row(moved.id)
    assert.isNull(after.read_at)
    assert.isNull(after.seen_at)
  })

  // Fails if the previous ids are not kept, kept oldest first, or not capped at 20.
  test('collapsed.ids keeps the 20 newest previous ids, newest first, and the rest of the state', async ({
    assert,
  }) => {
    const { db, seed, bump, collapsedOf } = await setup()
    const [first] = await seed(me, 1)
    await db
      .from('inbox_notifications')
      .where('id', first)
      .update({ collapsed: JSON.stringify({ v: 1, total: 3 }) })

    const previous: string[] = []
    let current = first
    for (let i = 0; i < 21; i++) {
      const moved = await bump(current)
      previous.unshift(moved.replaces)
      current = moved.id
    }

    const state = await collapsedOf(current)
    assert.equal(state?.total, 3)
    assert.equal(state?.v, 1)
    assert.deepEqual(state?.ids, previous.slice(0, 20))
    assert.notInclude(state?.ids ?? [], first)
  })

  // Fails if the patch's own `collapsed` is dropped, or replaces the previous ids.
  test('a collapsed state in the patch is written with the previous ids added', async ({
    assert,
  }) => {
    const { seed, bump, collapsedOf } = await setup()
    const [id] = await seed(me, 1)
    const once = await bump(id)

    const twice = await bump(once.id, { collapsed: { v: 1, total: 7 } })

    assert.deepEqual(await collapsedOf(twice.id), { v: 1, total: 7, ids: [once.id, id] })
  })

  // Fails if the UPDATE is keyed by id alone: a row handed in with another owner would move.
  test('never moves a row of another owner or tenant', async ({ assert }) => {
    const { db, hooks, seed, row } = await setup()
    const [mine] = await seed(me, 1)
    const [inOrg] = await seed(meInOrg, 1)
    await seed(other, 1)

    for (const forge of [
      (r: InboxNotification) => (r.notifiableId = other.id),
      (r: InboxNotification) => (r.tenantId = 'org-9'),
    ]) {
      const attempt = db.transaction(async (trx) => {
        const found = await InboxNotification.query({ client: trx }).where('id', mine).firstOrFail()
        forge(found)
        return hooks.bump(trx, found, {})
      })
      await assert.rejects(() => attempt, InboxRowGoneError)
    }

    assert.isNotNull(await row(mine))
    assert.isNotNull(await row(inOrg))
    const total = await db.from('inbox_notifications').count('* as n').first()
    assert.equal(Number(total.n), 3)
  })

  // Fails if #bump writes outside the caller's transaction.
  test('runs in the transaction it is given: a rollback keeps the old id', async ({ assert }) => {
    const { db, hooks, seed, row } = await setup()
    const [id] = await seed(me, 1)

    const trx = await db.transaction()
    const found = await InboxNotification.query({ client: trx }).where('id', id).firstOrFail()
    const moved = await hooks.bump(trx, found, {})
    await trx.rollback()

    assert.isNotNull(await row(id))
    assert.isNull(await row(moved.id))
  })
})

test.group('InboxManager | announcing a moved row', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if #announce drops `replaces`, or sends `quiet`/`replaces` keys when not asked to.
  test('arrived carries replaces and quiet only when given, after the commit', async ({
    assert,
  }) => {
    const { db, manager, hooks, arrived, broadcaster, seed } = await setup()
    const [id] = await seed(me, 1)
    manager.setBroadcaster(broadcaster)

    await db.transaction(async (trx) => {
      const found = await InboxNotification.query({ client: trx }).where('id', id).firstOrFail()
      const moved = await hooks.bump(trx, found, {})
      await hooks.announce(me, moved.id, trx, { replaces: moved.replaces })
      // Not before the commit.
      assert.lengthOf(arrived, 0)
    })
    await hooks.announce(me, id, null, { quiet: true })
    await hooks.announce(me, id, null)

    assert.lengthOf(arrived, 3)
    assert.deepEqual(Object.keys(arrived[0]).sort(), ['counts', 'id', 'replaces'])
    assert.equal(arrived[0].replaces, id)
    assert.equal(arrived[0].counts.unread, 1)
    assert.deepEqual(Object.keys(arrived[1]).sort(), ['counts', 'id', 'quiet'])
    assert.isTrue(arrived[1].quiet)
    assert.deepEqual(Object.keys(arrived[2]).sort(), ['counts', 'id'])
  })

  // Fails if a quiet() send announces nothing, or loudly (it arrives quietly).
  test('a quiet() send arrives quietly', async ({ assert }) => {
    const { manager, arrived, broadcaster } = await setup()
    manager.setBroadcaster(broadcaster)
    const row = await manager.store(me, InboxMessage.make('Shh').type('test').quiet())
    assert.lengthOf(arrived, 1)
    assert.equal(arrived[0].id, row!.id)
    assert.isTrue(arrived[0].quiet)
  })
})

test.group('InboxManager | findByAnyId', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if only the current id is looked up: a link to an older id would be lost.
  test('finds a row by its current id or by any id it had before', async ({ assert }) => {
    const { manager, seed, bump } = await setup()
    const [id] = await seed(me, 1)
    const once = await bump(id)
    const twice = await bump(once.id)

    assert.equal(await idFound(manager, me, twice.id), twice.id)
    assert.equal(await idFound(manager, me, once.id), twice.id)
    assert.equal(await idFound(manager, me, id), twice.id)
  })

  // Fails if the scan of previous ids is not scoped to the owner and tenant.
  test("never finds another owner's or tenant's row", async ({ assert }) => {
    const { manager, seed, bump } = await setup()
    const [id] = await seed(me, 1)
    const moved = await bump(id)

    assert.isNull(await manager.findByAnyId(other, id))
    assert.isNull(await manager.findByAnyId(meInOrg, id))
    assert.isNull(await manager.findByAnyId(other, moved.id))
    assert.isNull(await manager.findByAnyId(me, '0192f1c0-7a3b-7c1e-9d4f-000000000000'))
  })

  // Fails if the scan of the 200 rows reads whole rows (`data` and all) instead of id and collapsed.
  test('the scan reads only id and collapsed, then the row it found', async ({ assert }) => {
    const { manager, seed, bump, db } = await setup()
    const [id] = await seed(me, 1)
    const moved = await bump(id)

    const queries: string[] = []
    const listener = (query: { sql: string }) => queries.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    let found
    try {
      found = await manager.findByAnyId(me, id)
    } finally {
      knex.off('query', listener)
    }
    assert.equal(found?.id, moved.id)
    assert.equal(found?.data.title, 'Item 0')
    const scan = queries.find((sql) => /order by/i.test(sql))!
    assert.match(scan, /^select [`"]id[`"], [`"]collapsed[`"] from/i)
  })

  // Fails if the scan reads more than the owner's 200 most recent rows.
  test('looks for previous ids among the 200 most recent rows only', async ({ assert }) => {
    const { manager, seed, bump } = await setup()
    const [id] = await seed(me, 1)
    const moved = await bump(id)
    await seed(me, 200)

    assert.isNull(await manager.findByAnyId(me, id))
    assert.equal(await idFound(manager, me, moved.id), moved.id)
  })
})
