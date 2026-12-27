import { test } from '@japa/runner'
import { Facteur } from '@facteurjs/core'

import { inboxChannel } from '../../src/inbox/inbox_channel.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import type { InboxBroadcaster, InboxCounts, NotifiableRef } from '../../src/types.js'
import InvoicePaidNotification from '../fixtures/notifications/invoice_paid_notification.js'
import { setupApp, teardownApp } from '../helpers.js'

/** A raw json column comes back as text from SQLite and parsed from Postgres. */
const json = (value: unknown) => (typeof value === 'string' ? JSON.parse(value) : (value as any))

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const user = { id: 1, notificationTargets: () => ({ inbox: { notifiableId: '1' } }) }

async function setup() {
  const { app, db } = await setupApp()
  // Torn down by the group hook, so a failing assertion cannot leave the
  // app (and the process) hanging.
  apps.push(app)
  const channel = await inboxChannel().resolver(app)
  const facteur = new Facteur({
    channels: { inbox: channel },
    discoverer: { searchDirectory: new URL('../fixtures/notifications/', import.meta.url) },
  })
  const manager = await app.container.make('inbox.manager')
  const arrived: Array<{
    target: NotifiableRef
    payload: { id: string; counts: InboxCounts; quiet?: true }
  }> = []
  const broadcaster: InboxBroadcaster = {
    arrived: (target, payload) => {
      arrived.push({ target, payload })
    },
    changed: () => {},
  }
  const rows = () => db.from('inbox_notifications').select('*').orderBy('id')
  return { app, db, channel, facteur, manager, broadcaster, arrived, rows }
}

test.group('Inbox channel', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('stores a row for the notifiable', async ({ assert }) => {
    const { facteur, rows } = await setup()
    await facteur.notification(InvoicePaidNotification).params({}).to(user).send()
    const [row, ...rest] = await rows()
    assert.lengthOf(rest, 0)
    assert.equal(row.type, 'InvoicePaidNotification')
    assert.equal(row.category, 'billing')
    assert.equal(row.notifiable_type, 'users')
    assert.equal(row.notifiable_id, '1')
    assert.equal(row.tenant_id, '')
    assert.equal(json(row.data).title, 'Invoice paid')
    assert.match(row.id, /^[0-9a-f]{8}-[0-9a-f]{4}-7/)
  })

  test('stores the tenant as a string', async ({ assert }) => {
    const { facteur, rows } = await setup()
    await facteur.notification(InvoicePaidNotification).params({}).to(user).tenant('org-9').send()
    const [row] = await rows()
    assert.equal(row.tenant_id, 'org-9')
  })

  test('uses the notifiableType from the targets when given', async ({ assert }) => {
    const { facteur, rows } = await setup()
    const admin = {
      id: 2,
      notificationTargets: () => ({ inbox: { notifiableId: '2', notifiableType: 'admins' } }),
    }
    await facteur.notification(InvoicePaidNotification).params({}).to(admin).send()
    const [row] = await rows()
    assert.equal(row.notifiable_type, 'admins')
  })

  test('fails with E_INBOX_MISSING_TYPE and stores nothing', async ({ assert }) => {
    const { facteur, rows } = await setup()
    try {
      await facteur.notification(InvoicePaidNotification).params({ untyped: true }).to(user).send()
      assert.fail('send should have failed')
    } catch (error) {
      const inner = (error as AggregateError).errors[0]
      assert.equal(inner.code, 'E_INBOX_MISSING_TYPE')
      assert.include(inner.message, '.from(this)')
      assert.include(inner.message, '.type(')
    }
    assert.lengthOf(await rows(), 0)
  })

  test('fails with E_INBOX_MISSING_TARGET when there are no targets', async ({ assert }) => {
    const { channel, rows } = await setup()
    // Facteur skips channels without targets, so the guard is hit when the
    // channel is called directly (or by an adapter that does not skip).
    await assert.rejects(
      () => channel.send({ message: InboxMessage.make('x').type('t') }),
      /notificationTargets/
    )
    assert.lengthOf(await rows(), 0)
  })

  test('once(k) twice keeps a single row', async ({ assert }) => {
    const { facteur, manager, broadcaster, arrived, rows } = await setup()
    manager.setBroadcaster(broadcaster)
    await facteur.notification(InvoicePaidNotification).params({ once: 'k' }).to(user).send()
    await facteur
      .notification(InvoicePaidNotification)
      .params({ once: 'k', title: 'Second' })
      .to(user)
      .send()
    const all = await rows()
    assert.lengthOf(all, 1)
    assert.equal(json(all[0].data).title, 'Invoice paid')
    assert.lengthOf(arrived, 1)
  })

  test('concurrent once(k) sends store one row and announce it once', async ({ assert }) => {
    const { manager, broadcaster, arrived, rows } = await setup()
    manager.setBroadcaster(broadcaster)
    const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
    const send = (title: string) => manager.store(me, InboxMessage.make(title).type('t').once('k'))

    // Both lookups run before either insert, so both see "no row yet": the
    // second insert hits the unique index and must count as already sent.
    const results = await Promise.all([send('First'), send('Second')])
    assert.lengthOf(
      results.filter((row) => row !== null),
      1
    )
    assert.lengthOf(await rows(), 1)
    assert.lengthOf(arrived, 1)
  })

  test('once(k) racing inside a transaction keeps the transaction usable', async ({ assert }) => {
    const { db, manager, rows } = await setup()
    const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
    await db.transaction(async (trx) => {
      const send = () =>
        manager.store(me, InboxMessage.make('x').type('t').once('k').useTransaction(trx))
      const results = await Promise.all([send(), send()])
      assert.lengthOf(
        results.filter((row) => row !== null),
        1
      )
      // Still usable after the conflict.
      await manager.store(me, InboxMessage.make('y').type('t').useTransaction(trx))
    })
    assert.lengthOf(await rows(), 2)
  })

  test('once(k) for another tenant is a different row', async ({ assert }) => {
    const { facteur, rows } = await setup()
    await facteur.notification(InvoicePaidNotification).params({ once: 'k' }).to(user).send()
    await facteur
      .notification(InvoicePaidNotification)
      .params({ once: 'k' })
      .to(user)
      .tenant('org-9')
      .send()
    assert.lengthOf(await rows(), 2)
  })

  // Fails if a keyed re-send keeps the row in place (the upsert of the
  // first release): it now comes back on top, under a new id.
  test('key(k) twice replaces the row under a new id, as new', async ({ assert }) => {
    const { db, facteur, rows } = await setup()
    await facteur
      .notification(InvoicePaidNotification)
      .params({ key: 'k', title: 'First' })
      .to(user)
      .send()
    const [first] = await rows()
    await db.from('inbox_notifications').update({
      read_at: '2026-12-01 00:00:00',
      seen_at: '2026-12-01 00:00:00',
      archived_at: '2026-12-01 00:00:00',
      result: JSON.stringify({ action: 0, message: null, completedAt: 'x' }),
    })
    await facteur
      .notification(InvoicePaidNotification)
      .params({ key: 'k', title: 'Second' })
      .to(user)
      .send()
    const all = await rows()
    assert.lengthOf(all, 1)
    assert.notEqual(all[0].id, first.id)
    assert.equal(json(all[0].data).title, 'Second')
    assert.isNull(all[0].read_at)
    assert.isNull(all[0].seen_at)
    assert.isNull(all[0].archived_at)
    assert.isNull(all[0].result)
  })

  test('two concurrent key(k) sends settle on one row', async ({ assert }) => {
    const { facteur, rows } = await setup()
    // Both sends can miss each other's row, so the unique index has to
    // settle it: neither may fail, and one of the two titles wins.
    await Promise.all(
      ['First', 'Second'].map((title) =>
        facteur.notification(InvoicePaidNotification).params({ key: 'k', title }).to(user).send()
      )
    )
    const all = await rows()
    assert.lengthOf(all, 1)
    assert.include(['First', 'Second'], json(all[0].data).title)
  })

  // Fails if a quiet() message is announced loudly, or not at all (it arrives quietly).
  test('publishes arrived with counts, quietly for quiet messages', async ({ assert }) => {
    const { facteur, manager, broadcaster, arrived, rows } = await setup()
    manager.setBroadcaster(broadcaster)
    await facteur.notification(InvoicePaidNotification).params({ quiet: true }).to(user).send()
    assert.lengthOf(arrived, 1)
    assert.isTrue(arrived[0].payload.quiet)
    const [quietRow] = await rows()
    assert.isTrue(Boolean(quietRow.quiet))

    await facteur.notification(InvoicePaidNotification).params({}).to(user).send()
    assert.lengthOf(arrived, 2)
    const all = await rows()
    assert.deepEqual(arrived[1].target, { type: 'users', id: '1', tenantId: null })
    assert.equal(arrived[1].payload.id, all[1].id)
    assert.notProperty(arrived[1].payload, 'quiet')
    assert.containsSubset(arrived[1].payload.counts, { unread: 2, unseen: 2 })
  })

  test('counts ignores archived, read and seen rows and other scopes', async ({ assert }) => {
    const { db, facteur, manager } = await setup()
    for (let i = 0; i < 4; i++) {
      await facteur.notification(InvoicePaidNotification).params({}).to(user).send()
    }
    await facteur.notification(InvoicePaidNotification).params({}).to(user).tenant('org-9').send()
    const own = await db.from('inbox_notifications').where('tenant_id', '').orderBy('id')
    const ids = own.map((r) => r.id)
    await db.from('inbox_notifications').where('id', ids[0]).update({ archived_at: '2026-12-01' })
    await db.from('inbox_notifications').where('id', ids[1]).update({ read_at: '2026-12-01' })
    await db.from('inbox_notifications').where('id', ids[2]).update({ seen_at: '2026-12-01' })
    assert.containsSubset(await manager.counts({ type: 'users', id: '1', tenantId: null }), {
      unread: 2,
      unseen: 2,
    })
    assert.containsSubset(await manager.counts({ type: 'users', id: '1', tenantId: 'org-9' }), {
      unread: 1,
      unseen: 1,
    })
  })

  test('inside a transaction, arrived fires only after commit', async ({ assert }) => {
    const { db, facteur, manager, broadcaster, arrived, rows } = await setup()
    manager.setBroadcaster(broadcaster)
    await db.transaction(async (trx) => {
      await facteur.notification(InvoicePaidNotification).params({ trx }).to(user).send()
      await facteur.notification(InvoicePaidNotification).params({ trx, once: 'k' }).to(user).send()
      await facteur.notification(InvoicePaidNotification).params({ trx, key: 'j' }).to(user).send()
      assert.lengthOf(arrived, 0)
    })
    assert.lengthOf(arrived, 3)
    assert.containsSubset(arrived[2].payload.counts, { unread: 3, unseen: 3 })
    assert.lengthOf(await rows(), 3)
  })

  test('counts announced after a transaction are read once it committed', async ({ assert }) => {
    // Read inside the transaction, they would be stamped before the commit
    // and miss whatever others committed meanwhile: a reading taken in
    // between would then outrank them in the browser and hide the arrival.
    const { db, facteur, manager, broadcaster, arrived } = await setup()
    manager.setBroadcaster(broadcaster)
    const trx = await db.transaction()
    await facteur.notification(InvoicePaidNotification).params({ trx }).to(user).send()
    await new Promise((resolve) => setTimeout(resolve, 15))
    const beforeCommit = Date.now()
    await trx.commit()
    assert.lengthOf(arrived, 1)
    assert.isAtLeast(arrived[0].payload.counts.at, beforeCommit)
    assert.containsSubset(arrived[0].payload.counts, { unread: 1, unseen: 1 })
  })

  test('inside a savepoint, the counts still include the new row', async ({ assert }) => {
    // Before Lucid 22.6 the hook of a nested transaction runs when the
    // savepoint is released, with the outer one still open: only it can see
    // the row. Later versions run it once the outer one committed.
    const { db, facteur, manager, broadcaster, arrived } = await setup()
    manager.setBroadcaster(broadcaster)
    await db.transaction(async (outer) => {
      await outer.transaction(async (trx) => {
        await facteur.notification(InvoicePaidNotification).params({ trx }).to(user).send()
      })
    })
    assert.lengthOf(arrived, 1)
    assert.containsSubset(arrived[0].payload.counts, { unread: 1, unseen: 1 })
  })

  test('inside a transaction, nothing is published on rollback', async ({ assert }) => {
    const { db, facteur, manager, broadcaster, arrived, rows } = await setup()
    manager.setBroadcaster(broadcaster)
    const trx = await db.transaction()
    await facteur.notification(InvoicePaidNotification).params({ trx }).to(user).send()
    await trx.rollback()
    assert.lengthOf(arrived, 0)
    assert.lengthOf(await rows(), 0)
  })
})
