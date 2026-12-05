import { test } from '@japa/runner'

import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { TransmitBroadcaster, type TransmitLike } from '../../src/realtime/transmit_broadcaster.js'
import type { InboxBroadcaster, InboxConfig } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * Telling the open pages about an announcement (Stage 7, Task 4, decision
 * 10), after the reference's `REF/src/Events/AnnouncementPublished.php`:
 * with `announcements.broadcast`, a publication, an edit and a withdrawal
 * send one message, id and action only, on everyone's channel or the
 * tenant's, once committed. Off by default.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const T0 = new Date('2027-03-01T10:00:00.000Z').getTime()

const ON: InboxConfig = {
  announcements: { broadcast: true, audiences: { staff: () => true } },
}

/** Records what reaches Transmit. */
class FakeTransmit implements TransmitLike {
  broadcasts: Array<{ channel: string; payload: any }> = []
  broadcast(channel: string, payload: any) {
    this.broadcasts.push({ channel, payload })
  }
  broadcastExcept(channel: string, payload: any) {
    this.broadcasts.push({ channel, payload })
  }
  authorize() {}
}

async function setup(inbox: InboxConfig = ON) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  manager[INBOX_TEST_HOOKS]().setClock(() => T0)
  const transmit = new FakeTransmit()
  manager.setBroadcaster(new TransmitBroadcaster(transmit))
  const announcements = () =>
    transmit.broadcasts.filter((entry) => entry.payload.event === 'announcement')
  return { app, db, manager, transmit, announcements }
}

test.group('announcements | told on the announcement channels', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test("publish, update and withdraw send one id-only message on everyone's channel", async ({
    assert,
  }) => {
    const { manager, announcements } = await setup()
    const message = InboxMessage.make('Maintenance tonight').body('Secret body').category('product')
    const published = await manager.announcements.publish(message, { audience: 'staff' })
    await manager.announcements.update(published.id, InboxMessage.make('Maintenance tomorrow'))
    await manager.announcements.withdraw(published.id)

    assert.deepEqual(announcements(), [
      {
        channel: 'notifications/announcements',
        payload: { event: 'announcement', id: published.id, action: 'published' },
      },
      {
        channel: 'notifications/announcements',
        payload: { event: 'announcement', id: published.id, action: 'updated' },
      },
      {
        channel: 'notifications/announcements',
        payload: { event: 'announcement', id: published.id, action: 'withdrawn' },
      },
    ])
    // Never the title, the body, the audience, the category or counts.
    const sent = JSON.stringify(announcements())
    for (const word of ['Maintenance', 'Secret', 'staff', 'product', 'counts', 'unread']) {
      assert.notInclude(sent, word)
    }
  })

  test("a tenant's announcement goes on the tenant's channel; moved, on both", async ({
    assert,
  }) => {
    const { manager, announcements } = await setup()
    const published = await manager.announcements.publish(InboxMessage.make('Hi'), {
      tenantId: 'org/1',
    })
    await manager.announcements.update(published.id, null, { tenantId: null })
    assert.deepEqual(
      announcements().map((entry) => [entry.channel, entry.payload.action]),
      [
        ['notifications/tenants/org%2F1/announcements', 'published'],
        ['notifications/tenants/org%2F1/announcements', 'updated'],
        ['notifications/announcements', 'updated'],
      ]
    )
  })

  test("in the app's transaction: sent after the commit, nothing on a rollback", async ({
    assert,
  }) => {
    const { db, manager, announcements } = await setup()
    const trx = await db.transaction()
    const published = await manager.announcements.publish(
      InboxMessage.make('Committed').useTransaction(trx)
    )
    assert.lengthOf(announcements(), 0)
    await trx.commit()
    assert.deepEqual(
      announcements().map((entry) => entry.payload),
      [{ event: 'announcement', id: published.id, action: 'published' }]
    )

    const rolled = await db.transaction()
    await manager.announcements.publish(InboxMessage.make('Rolled back').useTransaction(rolled))
    await manager.announcements.update(
      published.id,
      InboxMessage.make('Edit rolled back').useTransaction(rolled)
    )
    await rolled.rollback()
    assert.lengthOf(announcements(), 1)
  })

  // Task 4 review I-1. Fails if a savepoint's release tells the pages: they
  // would fetch before the outer commit, get a 404 and drop it for good.
  test('in a nested transaction: sent after the outermost commit, never at the release', async ({
    assert,
  }) => {
    const { db, manager, announcements } = await setup()
    const outer = await db.transaction()
    // An assertion failing with the transaction open would hang the teardown.
    let sentAtRelease: number
    let published: { id: string }
    try {
      const inner = await outer.transaction()
      published = await manager.announcements.publish(
        InboxMessage.make('Nested').useTransaction(inner)
      )
      await inner.commit()
      await new Promise((r) => setTimeout(r, 0))
      sentAtRelease = announcements().length
    } catch (error) {
      await outer.rollback()
      throw error
    }
    await outer.commit()
    assert.equal(sentAtRelease, 0)
    await new Promise((r) => setTimeout(r, 0))
    assert.deepEqual(
      announcements().map((entry) => entry.payload),
      [{ event: 'announcement', id: published.id, action: 'published' }]
    )
  })

  test('in a nested transaction whose outer one rolls back: nothing is sent', async ({
    assert,
  }) => {
    const { db, manager, announcements } = await setup()
    const kept = await manager.announcements.publish(InboxMessage.make('Kept'))
    const before = announcements().length
    const outer = await db.transaction()
    const inner = await outer.transaction()
    await manager.announcements.publish(InboxMessage.make('Nested').useTransaction(inner))
    await manager.announcements.update(kept.id, InboxMessage.make('Edit').useTransaction(inner))
    await inner.commit()
    await outer.rollback()
    await new Promise((r) => setTimeout(r, 0))
    assert.lengthOf(announcements(), before)
  })

  // Task 5 review m-2. Fails if each nested write adds its own listener on
  // the root (past 10, Node warns MaxListenersExceededWarning), or if one is
  // left behind once the root settles.
  for (const end of ['commit', 'rollback'] as const) {
    test(`twelve nested publishes under one root share one listener (${end})`, async ({
      assert,
    }) => {
      const { db, manager, announcements } = await setup()
      const outer = await db.transaction()
      const root = outer.knexClient as unknown as { listenerCount(event: string): number }
      const start = root.listenerCount('query')
      let during: number
      try {
        for (let i = 0; i < 12; i++) {
          const inner = await outer.transaction()
          await manager.announcements.publish(
            InboxMessage.make(`Nested ${i}`).useTransaction(inner)
          )
          await inner.commit()
        }
        during = root.listenerCount('query')
      } catch (error) {
        await outer.rollback()
        throw error
      }
      await outer[end]()
      await new Promise((r) => setTimeout(r, 0))
      assert.equal(during - start, 1)
      assert.equal(root.listenerCount('query'), start)
      assert.lengthOf(announcements(), end === 'commit' ? 12 : 0)
    })
  }

  test('a key published again sends nothing more', async ({ assert }) => {
    const { manager, announcements } = await setup()
    await manager.announcements.publish(InboxMessage.make('Once'), { key: 'k' })
    await manager.announcements.publish(InboxMessage.make('Once'), { key: 'k' })
    assert.lengthOf(announcements(), 1)
  })

  test('broadcast off (the default): nothing is sent', async ({ assert }) => {
    const { manager, transmit } = await setup({
      announcements: { audiences: { staff: () => true } },
    })
    const published = await manager.announcements.publish(InboxMessage.make('Quiet'))
    await manager.announcements.update(published.id, InboxMessage.make('Quiet still'))
    await manager.announcements.withdraw(published.id)
    assert.deepEqual(transmit.broadcasts, [])
  })

  test('a broadcaster without announced() tells nothing, and a broadcaster taken out neither', async ({
    assert,
  }) => {
    const { manager, transmit } = await setup()
    const calls: string[] = []
    const plain: InboxBroadcaster = {
      arrived: () => {
        calls.push('arrived')
      },
      changed: () => {
        calls.push('changed')
      },
    }
    manager.setBroadcaster(plain)
    await manager.announcements.publish(InboxMessage.make('Nobody hears'))
    manager.setBroadcaster(null)
    await manager.announcements.publish(InboxMessage.make('Nobody hears either'))
    assert.deepEqual(calls, [])
    assert.deepEqual(transmit.broadcasts, [])
  })

  test('an announced() that throws is logged and never fails the write', async ({ assert }) => {
    const { app, manager, db } = await setup()
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error
    manager.setBroadcaster({
      arrived() {},
      changed() {},
      announced() {
        throw new Error('transport down')
      },
    })
    await manager.announcements.publish(InboxMessage.make('Still stored'))
    const rows = await db.from('inbox_announcements').select('id')
    assert.lengthOf(rows, 1)
    assert.lengthOf(logged, 1)
  })
})
