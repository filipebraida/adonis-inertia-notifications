import { createHash } from 'node:crypto'
import { test } from '@japa/runner'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import { serializeItem } from '../../src/inbox/serializer.js'
import type { NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * The lists a row's `collapsed` state grows (`actorKeys` of a collapsed
 * row, `once` of a keyed one) keep their newest 200 entries, so the JSON
 * `findByAnyId` reads for 200 rows stays bounded. `actorTotal` keeps the
 * count of distinct actors exact; only the membership (who was already
 * counted) is limited to the newest 200.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }

/** The short hash a collapsed row keeps of an actor key (`actorHash`). */
const hash = (key: string) => createHash('sha1').update(key).digest('hex').slice(0, 16)

const comment = (actor: string) =>
  InboxMessage.make('{actors} commented')
    .type('comment')
    .group('issue:42')
    .actor({ name: actor, key: actor })
    .collapse(10)

const status = (once: string) =>
  InboxMessage.make(`Export ${once}`).type('export').key('export-7').once(once)

async function setup() {
  const { app, db } = await setupApp()
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const only = async () => {
    const rows = await InboxNotification.query().where('notifiable_id', me.id)
    if (rows.length !== 1) throw new Error(`expected one row, found ${rows.length}`)
    return rows[0]
  }
  /** Writes a state on the target's only row, as a long history would leave it. */
  const setState = async (state: Record<string, unknown>) => {
    const row = await only()
    await db
      .from('inbox_notifications')
      .where('id', row.id)
      .update({ collapsed: JSON.stringify(state) })
  }
  return { app, db, manager, only, setState }
}

test.group('InboxManager | collapsed state caps', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if actorKeys grows past 200, or the count reads the capped keys
  // (201 actors would show as 200).
  test('actorKeys keeps the newest 200, and actorCount stays exact', async ({ assert }) => {
    const { manager, only, setState } = await setup()
    await manager.store(me, comment('a0'))
    // A row from before actorTotal: 200 distinct actors, a0 the oldest.
    const keys = Array.from({ length: 200 }, (_, i) => hash(`a${i}`))
    await setState({ v: 1, actors: [], actorKeys: keys, total: 200 })

    await manager.store(me, comment('a200'))

    let row = await only()
    assert.lengthOf(row.collapsed!.actorKeys!, 200)
    assert.notInclude(row.collapsed!.actorKeys!, hash('a0'))
    assert.equal(row.collapsed!.actorKeys!.at(-1), hash('a200'))
    assert.equal(serializeItem(row, null).actorCount, 201)

    // An actor among the newest 200 is not counted again, and becomes the newest.
    await manager.store(me, comment('a150'))
    row = await only()
    assert.equal(serializeItem(row, null).actorCount, 201)
    assert.equal(row.collapsed!.actorKeys!.at(-1), hash('a150'))
    assert.lengthOf(row.collapsed!.actorKeys!, 200)

    // The documented approximation: one older than the newest 200 counts again.
    await manager.store(me, comment('a0'))
    row = await only()
    assert.equal(serializeItem(row, null).actorCount, 202)
    assert.equal(row.collapsed!.total, 203)
  })

  // Fails if `once` grows past 200 keys on a keyed row.
  test('a keyed row keeps its newest 200 once keys; an older one replaces again', async ({
    assert,
  }) => {
    const { manager, only, setState } = await setup()
    await manager.store(me, status('o0'))
    const sent = Array.from({ length: 200 }, (_, i) => `o${i}`)
    await setState({ v: 1, keyed: true, once: sent })

    assert.isNotNull(await manager.store(me, status('o200')))
    let row = await only()
    assert.lengthOf(row.collapsed!.once!, 200)
    assert.deepEqual(row.collapsed!.once!.slice(0, 1), ['o1'])
    assert.equal(row.collapsed!.once!.at(-1), 'o200')

    // Still among the newest 200: skipped as already sent.
    assert.isNull(await manager.store(me, status('o150')))
    // Older than the newest 200: forgotten, so it replaces the row again.
    assert.isNotNull(await manager.store(me, status('o0')))
    row = await only()
    assert.equal(row.data.title, 'Export o0')
    assert.lengthOf(row.collapsed!.once!, 200)
  })
})
