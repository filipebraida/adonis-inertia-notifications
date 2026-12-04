import { test } from '@japa/runner'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * Every identifier the package stores is compared exactly, on every
 * database: MySQL's default collation ignores case and accents (and
 * SQLite and Postgres do not), so on MySQL the tables are binary. Tenant
 * `Acme` never reads tenant `acme`'s inbox, and two keys or groups that
 * differ only by case are two.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const upper: NotifiableRef = { type: 'users', id: '1', tenantId: 'Acme' }
const lower: NotifiableRef = { type: 'users', id: '1', tenantId: 'acme' }
const accented: NotifiableRef = { type: 'users', id: '1', tenantId: 'acmé' }

const CONFIG: InboxConfig = {
  categories: { billing: { label: 'Billing' } },
  preferences: { channels: { mail: { label: 'Email' } } },
}

async function setup() {
  const { app, db } = await setupApp({ inbox: CONFIG })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const unread = (who: NotifiableRef) => manager.counts(who).then((counts) => counts.unread)
  return { db, manager, unread }
}

test.group('exact strings | tenants, keys, groups and owners', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('tenant Acme does not read tenant acme (or acmé): rows and counts', async ({ assert }) => {
    const { manager, unread } = await setup()
    await manager.store(lower, InboxMessage.make('for acme').type('test'))
    const { rows } = await manager.list(upper)
    assert.lengthOf(rows, 0)
    assert.equal(await unread(upper), 0)
    assert.equal(await unread(accented), 0)
    assert.equal(await unread(lower), 1)
  })

  test('preferences and mutes of tenant acme are not tenant Acme’s', async ({ assert }) => {
    const { manager } = await setup()
    await manager.setPreferences(lower, { preferences: { billing: { mail: false } } })
    assert.isFalse(await manager.allows(lower, 'billing', 'mail'))
    assert.isTrue(await manager.allows(upper, 'billing', 'mail'))
    await manager.mute(lower, 'thread')
    assert.isTrue(await manager.isMuted(lower, 'thread'))
    assert.isFalse(await manager.isMuted(upper, 'thread'))
    assert.isFalse(await manager.isMuted(lower, 'Thread'))
  })

  test('keys Order:1 and order:1 are two rows; groups by case are two threads', async ({
    assert,
  }) => {
    const { manager } = await setup()
    await manager.store(lower, InboxMessage.make('one').type('test').key('Order:1'))
    await manager.store(lower, InboxMessage.make('two').type('test').key('order:1'))
    const { rows } = await manager.list(lower)
    assert.lengthOf(rows, 2)
    await manager.mute(lower, 'Thread')
    await manager.mute(lower, 'thread')
    const mutes = await manager.mutes(lower)
    assert.lengthOf(mutes, 2)
  })

  test('owner ids differing by case are two owners', async ({ assert }) => {
    const { manager, unread } = await setup()
    const a: NotifiableRef = { type: 'teams', id: 'abc', tenantId: null }
    const b: NotifiableRef = { type: 'teams', id: 'ABC', tenantId: null }
    await manager.store(a, InboxMessage.make('for abc').type('test'))
    assert.equal(await unread(b), 0)
  })
})
