import { test } from '@japa/runner'
import { HttpContextFactory } from '@adonisjs/core/factories/http'
import { DateTime } from 'luxon'

import { InboxManager, type ListOptions } from '../../src/inbox/inbox_manager.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { matchingTabs } from '../../src/inbox/tab_match.js'
import type {
  InboxBroadcaster,
  InboxChange,
  InboxConfig,
  InboxCounts,
  NotifiableRef,
} from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }

type Changed = { target: NotifiableRef; change: InboxChange; counts: InboxCounts; except?: string }

async function setup(inbox?: InboxConfig) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const changed: Changed[] = []
  const broadcaster: InboxBroadcaster = {
    arrived: () => {},
    changed: (target, { change, counts }, except) => {
      changed.push({ target, change, counts, except })
    },
  }

  /** Stores `n` messages for the target and returns their ids, oldest first. */
  async function seed(
    target: NotifiableRef,
    n: number,
    build?: (m: InboxMessage, i: number) => void
  ) {
    const ids: string[] = []
    for (let i = 0; i < n; i++) {
      const message = InboxMessage.make(`Item ${i}`).type('test')
      build?.(message, i)
      const row = await manager.store(target, message)
      ids.push(row!.id)
    }
    return ids
  }

  const row = (id: string) => db.from('inbox_notifications').where('id', id).first()
  async function col(id: string, column: string) {
    const found = await row(id)
    return found?.[column]
  }
  async function listRows(target: NotifiableRef, opts: ListOptions) {
    const { rows } = await manager.list(target, opts)
    return rows
  }
  /** The ids a list returns, sorted, for order-free comparisons. */
  async function idsOf(target: NotifiableRef, opts: ListOptions) {
    const rows = await listRows(target, opts)
    return rows.map((r) => r.id).sort()
  }
  return { app, db, manager, broadcaster, changed, seed, row, col, listRows, idsOf }
}

function sqlDate(daysAgo: number) {
  return DateTime.now().minus({ days: daysAgo }).toFormat('yyyy-MM-dd HH:mm:ss')
}

test.group('InboxManager | queries', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('list paginates by cursor, newest first', async ({ assert }) => {
    const { manager, seed } = await setup()
    const ids = await seed(me, 25)
    const newest = [...ids].reverse()

    const first = await manager.list(me, { perPage: 10 })
    assert.deepEqual(
      first.rows.map((r) => r.id),
      newest.slice(0, 10)
    )
    assert.equal(first.nextCursor, newest[9])

    const second = await manager.list(me, { perPage: 10, cursor: first.nextCursor! })
    assert.deepEqual(
      second.rows.map((r) => r.id),
      newest.slice(10, 20)
    )
    assert.equal(second.nextCursor, newest[19])

    const third = await manager.list(me, { perPage: 10, cursor: second.nextCursor! })
    assert.deepEqual(
      third.rows.map((r) => r.id),
      newest.slice(20)
    )
    assert.isNull(third.nextCursor)
  })

  test('list has no cursor when the page ends exactly at the last item', async ({ assert }) => {
    const { manager, seed } = await setup()
    await seed(me, 10)
    const page = await manager.list(me, { perPage: 10 })
    assert.lengthOf(page.rows, 10)
    assert.isNull(page.nextCursor)
  })

  test('list caps perPage at maxPerPage and defaults to perPage', async ({ assert }) => {
    const { seed, listRows } = await setup({ perPage: 3, maxPerPage: 5 })
    await seed(me, 7)
    assert.lengthOf(await listRows(me, { perPage: 500 }), 5)
    assert.lengthOf(await listRows(me, {}), 3)
  })

  test('list falls back to perPage when perPage is not a number', async ({ assert }) => {
    const { seed, listRows } = await setup({ perPage: 3 })
    await seed(me, 5)
    assert.lengthOf(await listRows(me, { perPage: Number.NaN }), 3)
    assert.lengthOf(await listRows(me, { perPage: 2.7 }), 2)
  })

  test('list caps perPage at 100 by default', async ({ assert }) => {
    const { manager, seed } = await setup()
    await seed(me, 101)
    const page = await manager.list(me, { perPage: 500 })
    assert.lengthOf(page.rows, 100)
    assert.isNotNull(page.nextCursor)
  })

  test('list filters by unread, archived and category', async ({ assert }) => {
    const { db, seed, listRows } = await setup()
    const ids = await seed(me, 4, (m, i) => {
      if (i % 2 === 0) m.category('billing')
    })
    await db
      .from('inbox_notifications')
      .where('id', ids[0])
      .update({ read_at: sqlDate(0) })
    await db
      .from('inbox_notifications')
      .where('id', ids[1])
      .update({ archived_at: sqlDate(0) })

    const sorted = (rows: { id: string }[]) => rows.map((r) => r.id).sort()
    assert.deepEqual(sorted(await listRows(me, {})), [ids[0], ids[2], ids[3]])
    assert.deepEqual(sorted(await listRows(me, { filter: 'all' })), [ids[0], ids[2], ids[3]])
    assert.deepEqual(sorted(await listRows(me, { filter: 'unread' })), [ids[2], ids[3]])
    assert.deepEqual(sorted(await listRows(me, { filter: 'archived' })), [ids[1]])
    assert.deepEqual(sorted(await listRows(me, { category: 'billing' })), [ids[0], ids[2]])
  })

  test('items of another user or tenant never leak', async ({ assert }) => {
    const { manager, seed, listRows } = await setup()
    await seed(me, 2)
    const [foreign] = await seed(other, 1)
    const [inOrg] = await seed(meInOrg, 1)

    assert.lengthOf(await listRows(me, {}), 2)
    assert.lengthOf(await listRows(meInOrg, {}), 1)
    assert.isNull(await manager.find(me, foreign))
    assert.isNull(await manager.find(me, inOrg))
    assert.isNotNull(await manager.find(meInOrg, inOrg))
    const before = Date.now()
    const stamped = await manager.counts(me)
    assert.containsSubset(stamped, { unread: 2, unseen: 2 })
    // Stamped with the server clock, read before the queries ran.
    assert.isAtLeast(stamped.at, before)
    assert.isAtMost(stamped.at, Date.now())
    assert.deepEqual(await manager.mark(me, [foreign, inOrg], 'read'), [])
    assert.isNull((await manager.find(other, foreign))!.readAt)
    assert.isNull((await manager.find(meInOrg, inOrg))!.readAt)
  })

  test('query is scoped to the target', async ({ assert }) => {
    const { manager, seed } = await setup()
    await seed(me, 2)
    await seed(other, 1)
    await seed(meInOrg, 1)
    assert.lengthOf(await manager.query(me), 2)
    assert.lengthOf(await manager.query(meInOrg), 1)
  })
})

const CENTER: InboxConfig = {
  categories: {
    billing: { label: 'Billing' },
    security: { label: 'Security' },
    deploys: { label: 'Deploys' },
  },
  tabs: [
    { key: 'production', label: 'Production', category: 'deploys', meta: { env: 'prod' } },
    { key: 'money', label: 'Money', category: ['billing', 'security'] },
    { key: 'big', label: 'Big', meta: { size: 3, urgent: true } },
  ],
}

test.group('InboxManager | categories and tabs', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('counts leave categories and tabs out when none are configured', async ({ assert }) => {
    const { manager, seed } = await setup()
    await seed(me, 1, (m) => m.category('billing'))
    assert.sameMembers(Object.keys(await manager.counts(me)), [
      'unread',
      'unseen',
      'at',
      'latest',
      'visible',
    ])
  })

  test('counts unread per category, ignoring read and archived items', async ({ assert }) => {
    const { manager, seed } = await setup(CENTER)
    const billing = await seed(me, 4, (m) => m.category('billing'))
    await seed(me, 1, (m) => m.category('security'))
    await seed(me, 2) // no category
    await seed(me, 1, (m) => m.category('unlisted'))
    await manager.mark(me, [billing[0]], 'read')
    await manager.mark(me, [billing[1]], 'archive')

    const counts = await manager.counts(me)
    assert.equal(counts.unread, 6)
    assert.deepEqual(counts.categories, { billing: 2, security: 1, deploys: 0 })
    // Insertion order follows the config, which is the display order.
    assert.deepEqual(Object.keys(counts.categories!), ['billing', 'security', 'deploys'])
  })

  test('a tab matches its category (one or several) and its meta values', async ({ assert }) => {
    const { manager, seed, idsOf } = await setup(CENTER)
    const [prod] = await seed(me, 1, (m) => m.category('deploys').with({ env: 'prod' }))
    await seed(me, 1, (m) => m.category('deploys').with({ env: 'staging' }))
    // Right meta, wrong category.
    const [billingProd] = await seed(me, 1, (m) => m.category('billing').with({ env: 'prod' }))
    const money = await seed(me, 2, (m, i) => m.category(i ? 'security' : 'billing'))
    const [big] = await seed(me, 1, (m) => m.with({ size: 3, urgent: true, other: 'x' }))
    // Same values with other JSON types never match: equality is typed.
    await seed(me, 1, (m) => m.with({ size: '3', urgent: true }))
    await seed(me, 1, (m) => m.with({ size: 3, urgent: 1 }))
    await seed(me, 1, (m) => m.with({ size: 3, urgent: 'true' }))
    await seed(me, 1, (m) => m.with({ size: 3 }))

    const ids = (opts: ListOptions) => idsOf(me, opts)
    assert.deepEqual(await ids({ tab: 'production' }), [prod])
    assert.deepEqual(await ids({ tab: 'money' }), [...money, billingProd].sort())
    assert.deepEqual(await ids({ tab: 'big' }), [big])

    const counts = await manager.counts(me)
    assert.deepEqual(counts.tabs, { production: 1, money: 3, big: 1 })
  })

  test('matchingTabs agrees with the SQL of every tab', async ({ assert }) => {
    const { seed, listRows } = await setup(CENTER)
    await seed(me, 1, (m) => m.category('deploys').with({ env: 'prod' }))
    await seed(me, 1, (m) => m.category('deploys').with({ env: 'staging' }))
    await seed(me, 1, (m) => m.category('deploys'))
    await seed(me, 1, (m) => m.category('billing').with({ env: 'prod' }))
    await seed(me, 1, (m) => m.category('security'))
    await seed(me, 1, (m) => m.with({ size: 3, urgent: true, other: 'x' }))
    await seed(me, 1, (m) => m.with({ size: 3.0, urgent: true }))
    await seed(me, 1, (m) => m.with({ size: '3', urgent: true }))
    await seed(me, 1, (m) => m.with({ size: 3, urgent: 1 }))
    await seed(me, 1, (m) => m.with({ size: 3, urgent: 'true' }))
    await seed(me, 1, (m) => m.with({ size: [3], urgent: true }))
    await seed(me, 1, (m) => m.with({ size: { n: 3 }, urgent: true }))
    await seed(me, 1, (m) => m.with({ size: null, urgent: true }))
    await seed(me, 1, (m) => m.with({ size: 3 }))
    await seed(me, 1)

    const all = await listRows(me, { perPage: 100 })
    assert.lengthOf(all, 15)
    for (const tab of CENTER.tabs!) {
      const listed = await listRows(me, { tab: tab.key, perPage: 100 })
      const bySql = listed.map((r) => r.id).sort()
      const byJs = all
        .filter((r) => matchingTabs(r, CENTER.tabs!).includes(tab.key))
        .map((r) => r.id)
        .sort()
      assert.deepEqual(byJs, bySql, `tab ${tab.key}`)
      assert.isAbove(bySql.length, 0)
    }
    assert.deepEqual(matchingTabs(all[0], []), [])
  })

  test('markAll narrows to a tab, with the category, for this notifiable only', async ({
    assert,
  }) => {
    const { manager, seed, col } = await setup(CENTER)
    const build = (m: InboxMessage) => m.category('deploys').with({ env: 'prod' })
    const prod = await seed(me, 2, build)
    const [staging] = await seed(me, 1, (m) => m.category('deploys').with({ env: 'staging' }))
    const [bill] = await seed(me, 1, (m) => m.category('billing'))
    const [foreign] = await seed(other, 1, build)
    const [inOrg] = await seed(meInOrg, 1, build)

    assert.deepEqual(
      await manager.markAll(me, 'read', { tab: 'production', before: prod[1] }),
      prod
    )
    for (const id of [staging, bill, foreign, inOrg]) assert.isNull(await col(id, 'read_at'))
    // Tab AND category: billing is not in the production tab.
    assert.deepEqual(
      await manager.markAll(me, 'seen', { tab: 'production', category: 'billing' }),
      []
    )
    assert.deepEqual(await manager.markAll(me, 'archive', { tab: 'money' }), [bill])
    assert.isNull(await col(staging, 'archived_at'))
    await assert.rejects(() => manager.markAll(me, 'read', { tab: 'nope' }), /Unknown inbox tab/)
  })

  test('tab, category and filter compose', async ({ assert }) => {
    const { manager, seed, idsOf } = await setup(CENTER)
    const [read, unread, archived] = await seed(me, 3, (m) =>
      m.category('deploys').with({ env: 'prod' })
    )
    await manager.mark(me, [read], 'read')
    await manager.mark(me, [archived], 'archive')

    const ids = (opts: ListOptions) => idsOf(me, opts)
    assert.deepEqual(await ids({ tab: 'production' }), [read, unread].sort())
    assert.deepEqual(await ids({ tab: 'production', filter: 'unread' }), [unread])
    assert.deepEqual(await ids({ tab: 'production', filter: 'archived' }), [archived])
    assert.deepEqual(await ids({ tab: 'production', category: 'deploys' }), [read, unread].sort())
    assert.deepEqual(await ids({ tab: 'production', category: 'billing' }), [])
    const counts = await manager.counts(me)
    assert.deepEqual(counts.tabs, { production: 1, money: 0, big: 0 })
  })

  test('category and tab filters and counts never reach other users or tenants', async ({
    assert,
  }) => {
    const { manager, seed, idsOf } = await setup(CENTER)
    const build = (m: InboxMessage) => m.category('deploys').with({ env: 'prod' })
    const [mine] = await seed(me, 1, build)
    await seed(other, 2, build)
    const [inOrg] = await seed(meInOrg, 3, build)

    assert.deepEqual(await idsOf(me, { tab: 'production' }), [mine])
    assert.deepEqual(await idsOf(me, { category: 'deploys' }), [mine])
    const orgIds = await idsOf(meInOrg, { tab: 'production' })
    assert.notInclude(orgIds, mine)
    assert.include(orgIds, inOrg)
    assert.lengthOf(orgIds, 3)

    const counts = await manager.counts(me)
    assert.equal(counts.categories!.deploys, 1)
    assert.equal(counts.tabs!.production, 1)
    const orgCounts = await manager.counts(meInOrg)
    assert.equal(orgCounts.categories!.deploys, 3)
    assert.equal(orgCounts.tabs!.production, 3)
  })

  test('list refuses a tab the config does not have', async ({ assert }) => {
    const { manager } = await setup(CENTER)
    await assert.rejects(() => manager.list(me, { tab: 'nope' }), /Unknown inbox tab "nope"/)
  })

  test('the realtime counts carry the category and tab counts', async ({ assert }) => {
    const { manager, seed, changed, broadcaster } = await setup(CENTER)
    const arrived: InboxCounts[] = []
    broadcaster.arrived = (_target, { counts }) => {
      arrived.push(counts)
    }
    manager.setBroadcaster(broadcaster)
    const [id] = await seed(me, 1, (m) => m.category('deploys').with({ env: 'prod' }))
    assert.deepEqual(arrived[0].categories, { billing: 0, security: 0, deploys: 1 })
    assert.deepEqual(arrived[0].tabs, { production: 1, money: 0, big: 0 })

    await manager.mark(me, [id], 'read')
    assert.deepEqual(changed[0].counts.categories, { billing: 0, security: 0, deploys: 0 })
    assert.deepEqual(changed[0].counts.tabs, { production: 0, money: 0, big: 0 })
  })
})

test.group('InboxManager | operations', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('read fills seen_at, unread clears only read_at', async ({ assert }) => {
    const { manager, seed, row } = await setup()
    const [id] = await seed(me, 1)

    assert.deepEqual(await manager.mark(me, [id], 'read'), [id])
    let current = await row(id)
    assert.isNotNull(current.read_at)
    assert.isNotNull(current.seen_at)

    assert.deepEqual(await manager.mark(me, [id], 'unread'), [id])
    current = await row(id)
    assert.isNull(current.read_at)
    assert.isNotNull(current.seen_at)
  })

  test('seen, archive and unarchive set their columns', async ({ assert }) => {
    const { manager, seed, col } = await setup()
    const [id] = await seed(me, 1)

    await manager.mark(me, [id], 'seen')
    assert.isNotNull(await col(id, 'seen_at'))
    assert.isNull(await col(id, 'read_at'))

    await manager.mark(me, [id], 'archive')
    assert.isNotNull(await col(id, 'archived_at'))
    await manager.mark(me, [id], 'unarchive')
    assert.isNull(await col(id, 'archived_at'))
  })

  test('mark returns only the ids it changed', async ({ assert }) => {
    const { manager, seed } = await setup()
    const [a, b] = await seed(me, 2)
    await manager.mark(me, [a], 'read')
    assert.deepEqual(await manager.mark(me, [a, b], 'read'), [b])
    assert.deepEqual(await manager.mark(me, [a, b], 'read'), [])
  })

  test('mark delete removes the rows', async ({ assert }) => {
    const { manager, seed, row } = await setup()
    const [a, b] = await seed(me, 2)
    assert.deepEqual(await manager.mark(me, [a], 'delete'), [a])
    assert.isNull(await row(a))
    assert.isNotNull(await row(b))
  })

  test('mark broadcasts the change with fresh counts', async ({ assert }) => {
    const { manager, broadcaster, changed, seed } = await setup()
    manager.setBroadcaster(broadcaster)
    const [a, b] = await seed(me, 2)

    await manager.mark(me, [a, b], 'read', 'tab-1')
    assert.lengthOf(changed, 1)
    assert.containsSubset(changed[0], {
      target: me,
      change: { action: 'read', ids: [a, b] },
      counts: { unread: 0, unseen: 0 },
      except: 'tab-1',
    })

    // Nothing changed, so nothing is announced.
    await manager.mark(me, [a, b], 'read')
    assert.lengthOf(changed, 1)

    await manager.mark(me, [a], 'delete')
    assert.deepEqual(changed[1].change, { action: 'delete', ids: [a] })
  })

  test('a failing broadcaster never fails the operation', async ({ assert }) => {
    const { app, db, manager: base, col } = await setup()
    const logged: string[] = []
    const logger = { error: (_: unknown, message: string) => logged.push(message) }
    const emitter = await app.container.make('emitter')
    const manager = new InboxManager(base.config, db, emitter, logger as any)

    manager.setBroadcaster({
      arrived: () => {
        throw new Error('arrived down')
      },
      changed: async () => {
        throw new Error('changed down')
      },
    })

    // Sending keeps working.
    const row = await manager.store(me, InboxMessage.make('x').type('test'))
    assert.isNotNull(row)
    assert.lengthOf(logged, 1)

    assert.deepEqual(await manager.mark(me, [row!.id], 'read'), [row!.id])
    assert.isNotNull(await col(row!.id, 'read_at'))
    assert.lengthOf(logged, 2)
  })

  test('markAll with before leaves newer items alone', async ({ assert }) => {
    const { manager, broadcaster, changed, seed, col } = await setup()
    manager.setBroadcaster(broadcaster)
    const ids = await seed(me, 5)
    const [foreign] = await seed(other, 1)

    assert.deepEqual(await manager.markAll(me, 'read', { before: ids[2] }), ids.slice(0, 3))
    for (const id of ids.slice(0, 3)) assert.isNotNull(await col(id, 'read_at'))
    for (const id of ids.slice(3)) assert.isNull(await col(id, 'read_at'))
    assert.isNull(await col(foreign, 'read_at'))
    assert.deepEqual(changed[0].change, { action: 'read', ids: ids.slice(0, 3) })
    assert.containsSubset(changed[0].counts, { unread: 2, unseen: 2 })

    // Only what is still unread counts as changed.
    assert.deepEqual(await manager.markAll(me, 'read', {}), ids.slice(3))
    assert.deepEqual(await manager.markAll(me, 'read', {}), [])
    assert.lengthOf(changed, 2)
  })

  test('markAll filters by category and supports seen and archive', async ({ assert }) => {
    const { manager, seed, col } = await setup()
    const ids = await seed(me, 3, (m, i) => {
      if (i < 2) m.category('billing')
    })
    assert.deepEqual(await manager.markAll(me, 'seen', { category: 'billing' }), ids.slice(0, 2))
    assert.isNotNull(await col(ids[0], 'seen_at'))
    assert.isNull(await col(ids[2], 'seen_at'))

    assert.lengthOf(await manager.markAll(me, 'archive', {}), 3)
    assert.containsSubset(await manager.counts(me), { unread: 0, unseen: 0 })
  })

  test('complete by id and by key stores the result and marks read', async ({ assert }) => {
    const { manager, broadcaster, changed, seed, col } = await setup()
    manager.setBroadcaster(broadcaster)
    const [byId] = await seed(me, 1)
    const [byKey] = await seed(me, 1, (m) => m.key('invite-1'))

    assert.isTrue(await manager.complete(me, { id: byId }, { action: 0 }))
    assert.isTrue(await manager.complete(me, { key: 'invite-1' }, { action: 1, message: 'Done' }))

    const first = await manager.find(me, byId)
    assert.deepInclude(first!.result!, { action: 0, message: null })
    assert.equal(DateTime.fromISO(first!.result!.completedAt).isValid, true)
    assert.isNotNull(await col(byId, 'read_at'))
    assert.isNotNull(await col(byId, 'seen_at'))

    const second = await manager.find(me, byKey)
    assert.deepInclude(second!.result!, { action: 1, message: 'Done' })
    assert.deepEqual(changed[1].change, { action: 'complete', ids: [byKey] })
  })

  test('complete ignores items of other notifiables', async ({ assert }) => {
    const { manager, broadcaster, changed, seed, col } = await setup()
    manager.setBroadcaster(broadcaster)
    const [foreign] = await seed(other, 1, (m) => m.key('k'))
    assert.isFalse(await manager.complete(me, { id: foreign }, {}))
    assert.isFalse(await manager.complete(me, { key: 'k' }, {}))
    assert.isNull(await col(foreign, 'result'))
    assert.lengthOf(changed, 0)
  })

  test('update with a function changes data without touching state', async ({ assert }) => {
    const { manager, broadcaster, changed, seed, col } = await setup()
    manager.setBroadcaster(broadcaster)
    const [id] = await seed(me, 1, (m) => m.key('k'))
    await manager.mark(me, [id], 'read')
    const readAt = await col(id, 'read_at')

    assert.isTrue(await manager.update(me, 'k', (data) => ({ ...data, title: 'Changed' })))
    const current = await manager.find(me, id)
    assert.equal(current!.data.title, 'Changed')
    assert.deepEqual(await col(id, 'read_at'), readAt)
    assert.deepEqual(changed[1].change, { action: 'update', ids: [id] })

    assert.isFalse(await manager.update(me, 'missing', (data) => data))
    assert.lengthOf(changed, 2)
  })

  test('update with a message replaces data and the set columns', async ({ assert }) => {
    const { manager, seed } = await setup()
    const [id] = await seed(me, 1, (m) => m.key('k').category('billing'))
    await manager.update(me, 'k', InboxMessage.make('New title').group('g'))
    const current = await manager.find(me, id)
    assert.equal(current!.data.title, 'New title')
    assert.equal(current!.groupKey, 'g')
    // Not set on the new message, so it keeps the stored value.
    assert.equal(current!.category, 'billing')
    assert.equal(current!.type, 'test')
  })

  test('retract deletes by key', async ({ assert }) => {
    const { manager, broadcaster, changed, seed, row } = await setup()
    manager.setBroadcaster(broadcaster)
    const [id] = await seed(me, 1, (m) => m.key('k'))
    const [foreign] = await seed(other, 1, (m) => m.key('k'))

    assert.isTrue(await manager.retract(me, 'k'))
    assert.isNull(await row(id))
    assert.isNotNull(await row(foreign))
    assert.deepEqual(changed[0].change, { action: 'retract', ids: [id] })
    assert.isFalse(await manager.retract(me, 'k'))
    assert.lengthOf(changed, 1)
  })

  test('prune deletes only items read or archived longer ago', async ({ assert }) => {
    const { db, manager, seed, row } = await setup()
    const ids = await seed(me, 3)
    const [otherOld] = await seed(other, 1)
    const [fresh, unread] = await seed(me, 2)
    await db
      .from('inbox_notifications')
      .where('id', ids[0])
      .update({ read_at: sqlDate(31) })
    await db
      .from('inbox_notifications')
      .where('id', ids[1])
      .update({ archived_at: sqlDate(40) })
    await db
      .from('inbox_notifications')
      .where('id', ids[2])
      .update({ read_at: sqlDate(29) })
    await db
      .from('inbox_notifications')
      .where('id', otherOld)
      .update({ read_at: sqlDate(31) })
    await db
      .from('inbox_notifications')
      .where('id', fresh)
      .update({ read_at: sqlDate(0) })

    assert.equal(await manager.prune(30), 3)
    assert.isNull(await row(ids[0]))
    assert.isNull(await row(ids[1]))
    assert.isNull(await row(otherOld))
    assert.isNotNull(await row(ids[2]))
    assert.isNotNull(await row(fresh))
    assert.isNotNull(await row(unread))
  })

  // Task 12 review nit: fails if prune reads the process clock instead of
  // the manager's (`setClock` would not drive it).
  test('prune judges age by the manager clock', async ({ assert }) => {
    const { db, manager, seed } = await setup()
    const [a] = await seed(me, 1)
    await db
      .from('inbox_notifications')
      .where('id', a)
      .update({ read_at: sqlDate(0) })
    const later = Date.now() + 31 * 24 * 60 * 60 * 1000
    manager[INBOX_TEST_HOOKS]().setClock(() => later)
    assert.equal(await manager.prune(30), 1)
  })

  // Task 6 review m-4. Fails if a day count that is not positive reaches
  // the cutoff: 0 deletes every read item, NaN fails on the date.
  test('prune refuses days that are not a positive number, deleting nothing', async ({
    assert,
  }) => {
    const { db, manager, seed } = await setup()
    const [a] = await seed(me, 1)
    await db
      .from('inbox_notifications')
      .where('id', a)
      .update({ read_at: sqlDate(1) })
    // Final review A, m-3: a count that overflows a Date (SQLite deleted every row).
    for (const days of [
      0,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      365_001,
      400_000,
      100_000_001,
    ]) {
      await assert.rejects(() => manager.prune(days), /positive number/)
    }
    assert.equal(await manager.prune(), 0)
    assert.equal(await manager.prune(0.5), 1)
  })

  test('prune defaults to pruneAfterDays', async ({ assert }) => {
    const { db, manager, seed } = await setup({ pruneAfterDays: 10 })
    const [a, b] = await seed(me, 2)
    await db
      .from('inbox_notifications')
      .where('id', a)
      .update({ read_at: sqlDate(11) })
    await db
      .from('inbox_notifications')
      .where('id', b)
      .update({ read_at: sqlDate(9) })
    assert.equal(await manager.prune(), 1)
  })
})

test.group('InboxManager | context', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('targetFor returns null without a user', async ({ assert }) => {
    const { manager } = await setup()
    const ctx = new HttpContextFactory().create()
    assert.isNull(await manager.targetFor(ctx))
  })

  test('targetFor uses the user id and no tenant by default', async ({ assert }) => {
    const { manager } = await setup({ notifiableType: 'members' })
    const ctx = new HttpContextFactory().create()
    ;(ctx as any).auth = { user: { id: 1 } }
    assert.deepEqual(await manager.targetFor(ctx), { type: 'members', id: '1', tenantId: null })
  })

  test('targetFor uses the tenant resolver', async ({ assert }) => {
    const { manager } = await setup()
    const ctx = new HttpContextFactory().create()
    ;(ctx as any).auth = { user: { id: 1 } }

    manager.resolveContextUsing(() => 7)
    assert.deepEqual(await manager.targetFor(ctx), { type: 'users', id: '1', tenantId: '7' })

    manager.resolveContextUsing(async () => 'org-9')
    assert.equal((await manager.targetFor(ctx))!.tenantId, 'org-9')

    manager.resolveContextUsing(() => undefined)
    assert.isNull((await manager.targetFor(ctx))!.tenantId)
  })

  test('targetFor uses the notifiable resolver before the default', async ({ assert }) => {
    const { manager } = await setup()
    const ctx = new HttpContextFactory().create()
    ;(ctx as any).auth = { user: { id: 1 } }
    manager.resolveContextUsing(() => 'org-9')

    manager.resolveNotifiableUsing(() => ({ type: 'admins', id: 5 }))
    assert.deepEqual(await manager.targetFor(ctx), {
      type: 'admins',
      id: '5',
      tenantId: 'org-9',
    })

    manager.resolveNotifiableUsing(async (c) => ({
      type: 'admins',
      id: String((c as any).auth.user.id),
    }))
    assert.equal((await manager.targetFor(ctx))!.id, '1')

    // null means "nobody": the default (auth.user) is not used as a fallback.
    manager.resolveNotifiableUsing(() => null)
    assert.isNull(await manager.targetFor(ctx))
  })

  test('an owner field over 100 characters fails early, naming the field', async ({ assert }) => {
    const { manager, db } = await setup()
    const long = 'x'.repeat(101)
    const owners: Array<[NotifiableRef, string]> = [
      [{ type: long, id: '1', tenantId: null }, 'notifiable_type'],
      [{ type: 'users', id: long, tenantId: null }, 'notifiable_id'],
      [{ type: 'users', id: '1', tenantId: long }, 'tenant_id'],
    ]
    const sends = [
      () => InboxMessage.make('Hi').type('test'),
      () => InboxMessage.make('Hi').type('test').key('k'),
      () => InboxMessage.make('Hi').type('test').once('o'),
    ]
    for (const [owner, field] of owners) {
      const tooLong = new RegExp(`"${field}" is 101 characters long.*at most 100`)
      for (const message of sends) {
        await assert.rejects(() => manager.store(owner, message()), tooLong)
      }
      // Reads fail the same way: such an owner can never have a row.
      await assert.rejects(() => manager.counts(owner), tooLong)
      await assert.rejects(() => manager.list(owner, {}), tooLong)
    }
    assert.lengthOf(await db.from('inbox_notifications'), 0)

    // Exactly at the limit is fine.
    const edge = 'y'.repeat(100)
    const row = await manager.store(
      { type: edge, id: edge, tenantId: edge },
      InboxMessage.make('Hi').type('test')
    )
    assert.equal(row!.notifiableId, edge)
  })

  test('the notifiable resolver works without auth.user', async ({ assert }) => {
    const { manager } = await setup()
    const ctx = new HttpContextFactory().create()
    manager.resolveNotifiableUsing(() => ({ type: 'devices', id: 'abc' }))
    assert.deepEqual(await manager.targetFor(ctx), { type: 'devices', id: 'abc', tenantId: null })
  })
})
