import { test } from '@japa/runner'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * `counts.latest`: the newest id on top of the inbox (not archived, not
 * snoozed past now), which a client without realtime compares with the one
 * its lists were read with to tell that something arrived.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }

const HOUR = 3_600_000

/** A time `offset` ms from now, on a whole second (what every database keeps). */
function from(offset: number) {
  const date = new Date(Date.now() + offset)
  date.setMilliseconds(0)
  return date
}

async function setup(inbox?: InboxConfig) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  async function seed(target: NotifiableRef, n: number, build?: (m: InboxMessage) => void) {
    const ids: string[] = []
    for (let i = 0; i < n; i++) {
      const message = InboxMessage.make(`Item ${i}`).type('test')
      build?.(message)
      ids.push((await manager.store(target, message))!.id)
    }
    return ids
  }
  const top = async (target: NotifiableRef) => {
    const { rows } = await manager.list(target)
    return rows[0]?.id ?? null
  }
  const latestOf = async (target: NotifiableRef) => {
    const counts = await manager.counts(target)
    return counts.latest
  }
  return { db, manager, seed, top, latestOf }
}

test.group('InboxManager | counts.latest', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if `latest` is left out when there is nothing (the client tells
  // "no item" from "an older server" by null against absent).
  test('is null for an empty inbox', async ({ assert }) => {
    const { manager } = await setup()
    const counts = await manager.counts(me)
    assert.property(counts, 'latest')
    assert.isNull(counts.latest)
  })

  // Fails if it is not the newest id, or is read from read state.
  test('is the newest id, read or not', async ({ assert }) => {
    const { manager, seed, latestOf } = await setup()
    const ids = await seed(me, 3)
    await manager.mark(me, [ids[2]], 'read')
    assert.equal(await latestOf(me), ids[2])
  })

  // Fails if archived rows are read: an archived top is not in the inbox.
  test('leaves an archived top out, and is null when everything is archived', async ({
    assert,
  }) => {
    const { manager, seed, top, latestOf } = await setup()
    const ids = await seed(me, 2)
    await manager.mark(me, [ids[1]], 'archive')
    assert.equal(await latestOf(me), ids[0])
    assert.equal(await top(me), ids[0])
    await manager.mark(me, [ids[0]], 'archive')
    assert.isNull(await latestOf(me))
  })

  // Fails if a running snooze is read: the snoozed top is not on the list,
  // so a later arrival under it would not be newer than what the list shows.
  test('leaves a running snooze out, like the list does', async ({ assert }) => {
    const { manager, seed, top } = await setup()
    const ids = await seed(me, 2)
    await manager.snooze(me, [ids[1]], from(HOUR))
    const counts = await manager.counts(me)
    assert.equal(counts.latest, ids[0])
    assert.equal(counts.latest, await top(me))
  })

  // Task 12 review nit: fails if the counts judge a snooze by the process
  // clock instead of the manager's (`setClock` would not drive them).
  test('judge a running snooze by the manager clock', async ({ assert }) => {
    const { manager, seed } = await setup()
    const ids = await seed(me, 2)
    await manager.snooze(me, [ids[1]], from(HOUR))
    const later = Date.now() + 2 * HOUR
    manager[INBOX_TEST_HOOKS]().setClock(() => later)
    const counts = await manager.counts(me, { wake: false })
    assert.equal(counts.latest, ids[1])
  })

  // Fails if the wake's new id is not what the counts say: a snooze that
  // ended comes back on top, which is an arrival.
  test('is the new id of a snooze that ended', async ({ assert }) => {
    const { manager, seed, top } = await setup()
    const ids = await seed(me, 2)
    await manager.snooze(me, [ids[0]], from(-30_000))
    const counts = await manager.counts(me)
    const back = await top(me)
    assert.notEqual(back, ids[0])
    assert.notEqual(back, ids[1])
    assert.equal(counts.latest, back)
    assert.isTrue(counts.latest! > ids[1])
  })

  // Fails if a keyed send that replaces a row does not move the mark: it
  // comes back on top under a new id.
  test('is the new id of a row a keyed send replaced', async ({ assert }) => {
    const { manager, seed, top } = await setup()
    const [keyed] = await seed(me, 1, (m) => m.key('build'))
    const [plain] = await seed(me, 1)
    const [again] = await seed(me, 1, (m) => m.key('build'))
    assert.notEqual(again, keyed)
    const counts = await manager.counts(me)
    assert.equal(counts.latest, again)
    assert.isTrue(counts.latest! > plain)
    assert.equal(await top(me), again)
  })

  // Fails if another owner's or another tenant's rows are read.
  test('reads only the owner in the tenant', async ({ assert }) => {
    const { seed, latestOf } = await setup()
    const [mine] = await seed(me, 1)
    const [theirs] = await seed(other, 1)
    const [inOrg] = await seed(meInOrg, 1)
    assert.equal(await latestOf(me), mine)
    assert.equal(await latestOf(other), theirs)
    assert.equal(await latestOf(meInOrg), inOrg)
    assert.isNull(await latestOf({ type: 'users', id: '3', tenantId: null }))
  })

  // Fails if the mark costs a query of its own.
  test('comes in the same statement as the other counts', async ({ assert }) => {
    const { db, manager, seed } = await setup()
    await seed(me, 2)
    const queries: string[] = []
    const listener = (query: { sql: string }) => queries.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      await manager.counts(me)
    } finally {
      knex.off('query', listener)
    }
    assert.lengthOf(queries, 1)
  })
})

test.group('InboxManager | counts.visible', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  const visibleOf = async (
    manager: { counts: (t: NotifiableRef) => Promise<{ visible?: number }> },
    target: NotifiableRef
  ) => {
    const counts = await manager.counts(target)
    return counts.visible
  }

  // Fails if `visible` is left out when there is nothing: 0, not absent (absent is an
  // older server).
  test('is 0 for an empty inbox', async ({ assert }) => {
    const { manager } = await setup()
    assert.strictEqual(await visibleOf(manager, me), 0)
  })

  // Fails if it counts read state, archived rows or running snoozes: it is the number of
  // rows the visible list holds.
  test('counts the rows of the visible list, read or not', async ({ assert }) => {
    const { manager, seed } = await setup()
    const ids = await seed(me, 5)
    await manager.mark(me, [ids[0]], 'read')
    await manager.mark(me, [ids[1]], 'archive')
    await manager.snooze(me, [ids[2]], from(HOUR))
    assert.strictEqual(await visibleOf(manager, me), 3)
    const { rows } = await manager.list(me)
    assert.lengthOf(rows, 3)
  })

  // Fails if unarchiving or ending a snooze by hand (which keep the id) does not move it.
  test('moves with an unarchive and a snooze ended by hand', async ({ assert }) => {
    const { manager, seed } = await setup()
    const ids = await seed(me, 3)
    await manager.mark(me, [ids[0]], 'archive')
    await manager.snooze(me, [ids[1]], from(HOUR))
    assert.strictEqual(await visibleOf(manager, me), 1)
    await manager.mark(me, [ids[0]], 'unarchive')
    assert.strictEqual(await visibleOf(manager, me), 2)
    await manager.unsnooze(me, [ids[1]])
    assert.strictEqual(await visibleOf(manager, me), 3)
  })

  // Fails if a snooze that ended is counted twice (old row and woken row) or not at all.
  test('counts a snooze that ended once', async ({ assert }) => {
    const { manager, seed } = await setup()
    const ids = await seed(me, 2)
    await manager.snooze(me, [ids[0]], from(-30_000))
    assert.strictEqual(await visibleOf(manager, me), 2)
    const { rows } = await manager.list(me)
    assert.lengthOf(rows, 2)
  })

  // Fails if another owner's or another tenant's rows are counted.
  test('counts only the owner in the tenant', async ({ assert }) => {
    const { manager, seed } = await setup()
    await seed(me, 2)
    await seed(other, 1)
    await seed(meInOrg, 3)
    assert.strictEqual(await visibleOf(manager, me), 2)
    assert.strictEqual(await visibleOf(manager, other), 1)
    assert.strictEqual(await visibleOf(manager, meInOrg), 3)
  })
})

test.group('InboxManager | counts.pausedUntil', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  const pausedOf = async (
    manager: { counts: (t: NotifiableRef) => Promise<{ pausedUntil?: string | null }> },
    target: NotifiableRef
  ) => {
    const counts = await manager.counts(target)
    return counts.pausedUntil
  }

  /** The queries `fn` runs on the default connection. */
  async function queriesOf(db: { connection: () => any }, fn: () => Promise<unknown>) {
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

  // Fails if the end is missing while paused, or is not null while not paused
  // (null is "not paused"; absent is a server without pausing).
  test('is the end of the pause while pausing is on, else null', async ({ assert }) => {
    const { manager } = await setup({ pause: {} })
    assert.isNull(await pausedOf(manager, me))
    const until = from(HOUR)
    await manager.pause(meInOrg, until)
    assert.equal(await pausedOf(manager, me), until.toISOString())
    assert.equal(await pausedOf(manager, meInOrg), until.toISOString())
    assert.isNull(await pausedOf(manager, other))
    await manager.resume(me)
    assert.isNull(await pausedOf(manager, meInOrg))
  })

  // Fails if pausing off still reads the pause or sends the field (off = zero cost).
  test('is absent, and nothing is read, while pausing is off', async ({ assert }) => {
    const { db, manager, seed } = await setup()
    await seed(me, 1)
    await manager.pause(me, from(HOUR))
    const queries = await queriesOf(db, async () => {
      assert.notProperty(await manager.counts(me), 'pausedUntil')
    })
    assert.lengthOf(queries, 1)
  })

  // Fails if the pause costs more than one small query, or is read before
  // the stamp (an older pause could then win over a newer reading).
  test('costs one small query, after the counts', async ({ assert }) => {
    const { db, manager, seed } = await setup({ pause: {} })
    await seed(me, 1)
    const queries = await queriesOf(db, () => manager.counts(me))
    assert.lengthOf(queries, 2)
    assert.include(queries[0], 'inbox_notifications')
    assert.include(queries[1], 'inbox_preferences')
  })
})
