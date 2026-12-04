import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { test } from '@japa/runner'
import { v7 } from 'uuid'

import { MARK_INBOX_VERDICT, MARK_SEND_ID } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import type { InboxManager } from '../../src/inbox/inbox_manager.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { blockedOrSettled, replicaBehind, setupApp, teardownApp } from '../helpers.js'

/**
 * The send id (decision 4 of Stage 6): `withInboxRules()` mints one per
 * send, `store()` uses it as the new row's id or as the new id of a move
 * (key, collapse), and `linkHeld()` finds the row a held item belongs to
 * from it, its previous ids, or the live row of its key or group.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }

/** Marks `message` as `withInboxRules()` does for `owner`: its verdict, then a send id. */
function sent(message: InboxMessage, id: string = v7(), owner: NotifiableRef = me) {
  message[MARK_INBOX_VERDICT](owner, true)
  message[MARK_SEND_ID](id)
  return message
}

const plain = (title = 'Hello') => InboxMessage.make(title).type('test')
const keyed = (title = 'Exporting', key = 'export-7') => plain(title).key(key)
const comment = (actor: string, issue = 42) =>
  InboxMessage.make('{actors} commented', {})
    .type('comment')
    .group(`issue:${issue}`)
    .collapse(10)
    .actor({ name: actor })

/** What `linkHeld()` answers for one link. */
async function linkOf(
  manager: InboxManager,
  target: NotifiableRef,
  link: { sendId: string; key: string | null; group: string | null },
  client?: QueryClientContract
) {
  const links = await manager.linkHeld(target, [link], client)
  return links.get(link.sendId)!
}

async function setup(inbox?: InboxConfig) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')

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
  const rows = (target: NotifiableRef = me) =>
    db
      .from('inbox_notifications')
      .where('notifiable_type', target.type)
      .where('notifiable_id', target.id)
      .where('tenant_id', target.tenantId ?? '')
      .orderBy('id', 'asc')
  const row = (id: string) => manager.find(me, id)
  /** `n` plain rows of `target`, newer than anything stored before. */
  const filler = async (n: number, target: NotifiableRef = me) => {
    const stamp = sqlDateTime(db.connection(), new Date())
    const records = Array.from({ length: n }, (_, i) => ({
      id: v7(),
      notifiable_type: target.type,
      notifiable_id: target.id,
      tenant_id: target.tenantId ?? '',
      type: 'test',
      data: JSON.stringify(plain(`Filler ${i}`).toData()),
      quiet: false,
      created_at: stamp,
      updated_at: stamp,
    }))
    await db.table('inbox_notifications').multiInsert(records)
  }
  return { app, db, manager, sqlOf, rows, row, filler }
}

test.group('InboxManager | send id in store()', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if store() ignores the send id on a new row.
  test('a new row takes the send id', async ({ assert }) => {
    const { manager, rows } = await setup()
    const id = v7()
    const stored = await manager.store(me, sent(plain(), id))
    assert.equal(stored!.id, id)
    const all = await rows()
    assert.deepEqual(
      all.map((r) => r.id),
      [id]
    )
  })

  // Off = zero cost: the plain send without a send id runs what it ran
  // before Stage 6 (an insert and the reads of the delivery), no lookup by id.
  test('without a send id, a row gets an id of its own and nothing more is read', async ({
    assert,
  }) => {
    const { manager, sqlOf } = await setup()
    // Warms the connection and the model, so the count is the store's alone.
    await manager.store(me, plain('warm'))
    let stored: Awaited<ReturnType<typeof manager.store>> = null
    const sql = await sqlOf(async () => {
      stored = await manager.store(me, plain())
    })
    assert.isNotNull(stored)
    assert.lengthOf(sql, BASELINE_PLAIN_STORE_QUERIES)
  })

  // Fails if the verdict's owner is not checked: the same message stored for
  // another target (a `.via()` inbox) would reuse the id and clash.
  test('the send id is used only for the owner withInboxRules() decided for', async ({
    assert,
  }) => {
    const { manager } = await setup()
    const id = v7()
    const message = sent(plain(), id, me)
    const forOther = await manager.store(other, message)
    assert.notEqual(forOther!.id, id)
    const forMe = await manager.store(me, message)
    assert.equal(forMe!.id, id)
  })

  // A message of another copy of the package has no `getSendId`.
  test('a message without getSendId stores as before', async ({ assert }) => {
    const { manager } = await setup()
    const message = plain()
    message[MARK_INBOX_VERDICT](me, true)
    Object.defineProperty(message, 'getSendId', { value: undefined })
    const stored = await manager.store(me, message)
    assert.isNotNull(stored)
  })

  // Facteur may run the inbox channel again with the same message: the
  // send id is already a row, and no second row is stored.
  test('a repeated send id stores nothing again (plain, once, key, collapse)', async ({
    assert,
  }) => {
    const { manager, rows } = await setup()
    const one = sent(plain())
    assert.isNotNull(await manager.store(me, one))
    assert.isNull(await manager.store(me, one))

    const once = sent(plain('Once').once('welcome'))
    assert.isNotNull(await manager.store(me, once))
    assert.isNull(await manager.store(me, once))

    const first = sent(keyed('One'))
    assert.isNotNull(await manager.store(me, first))
    assert.isNull(await manager.store(me, first))
    // Moved since by another send: the id is a previous one, still not stored again.
    assert.isNotNull(await manager.store(me, sent(keyed('Two'))))
    assert.isNull(await manager.store(me, first))

    const ann = sent(comment('Ann'))
    assert.isNotNull(await manager.store(me, ann))
    assert.isNull(await manager.store(me, ann))
    assert.isNotNull(await manager.store(me, sent(comment('Bob'))))
    assert.isNull(await manager.store(me, ann))

    const all = await rows()
    assert.lengthOf(all, 4)
    const comments = all.find((r) => r.type === 'comment')
    const state =
      typeof comments.collapsed === 'string' ? JSON.parse(comments.collapsed) : comments.collapsed
    assert.equal(state.total, 2)
  })

  // A repeated send id within the app's transaction is caught the same way.
  test('a repeated send id in a transaction stores nothing again', async ({ assert }) => {
    const { db, manager, rows } = await setup()
    await db.transaction(async (trx) => {
      const message = sent(keyed('One'))
      message.useTransaction(trx)
      assert.isNotNull(await manager.store(me, message))
      assert.isNull(await manager.store(me, message))
    })
    assert.lengthOf(await rows(), 1)
  })

  // Task 4 review M-5: two runs of one send at once (a queue delivering a
  // job twice). The second meets the first's row on the primary key: it
  // stores nothing and fails nothing, and a caller's transaction goes on.
  test('the same send run twice at once stores one row and fails nothing', async ({ assert }) => {
    const { db, manager, rows } = await setup()
    const messages = [plain, keyed, () => comment('Ana'), () => plain().once('trial-7')] as Array<
      () => InboxMessage
    >
    for (const [index, make] of messages.entries()) {
      for (const second of ['alone', 'in a transaction'] as const) {
        const id = v7()
        let racing: Promise<unknown> = Promise.resolve()
        let answer: unknown = 'unset'
        await db.transaction(async (trx) => {
          const first = sent(make(), id)
          first.useTransaction(trx)
          assert.isNotNull(await manager.store(me, first))
          racing =
            second === 'alone'
              ? manager.store(me, sent(make(), id)).then((row) => (answer = row))
              : db.transaction(async (trx2) => {
                  const again = sent(make(), id)
                  again.useTransaction(trx2)
                  answer = await manager.store(me, again)
                  // The transaction is still usable (Postgres aborts it on an error).
                  await trx2.from('inbox_notifications').count('* as n')
                })
          await blockedOrSettled(db, racing)
        })
        await racing
        assert.isNull(answer, `${index} ${second}`)
        const all = await rows()
        assert.lengthOf(
          all.filter((row) => row.id === id),
          1,
          `${index} ${second}`
        )
        await db.from('inbox_notifications').delete()
      }
    }
  })

  // Task 4 review M-1: two sends of one key or group minted A < B but
  // stored B then A must not move the row down to A (it would not come
  // back on top, `latest` would go down, and the previous ids would lose
  // their newest-first order, which linkHeld()'s fallback relies on).
  test('a send id older than the row it moves gets a fresh id, its own kept among the previous', async ({
    assert,
  }) => {
    const { manager, rows } = await setup()
    for (const message of [keyed, () => comment('Ana')] as Array<() => InboxMessage>) {
      const older = v7()
      const newer = v7()
      const first = await manager.store(me, sent(message(), newer))
      assert.equal(first!.id, newer)
      const moved = await manager.store(me, sent(message(), older))
      assert.isNotNull(moved)
      assert.isTrue(moved!.id > newer, `${moved!.id} must sort above ${newer}`)
      const all = await rows()
      const [row] = all.filter((r) => r.id === moved!.id)
      const collapsed =
        typeof row.collapsed === 'string' ? JSON.parse(row.collapsed) : row.collapsed
      assert.deepEqual(collapsed.ids.slice(0, 2), [newer, older])
      const sorted = [...collapsed.ids].sort().reverse()
      assert.deepEqual(collapsed.ids, sorted)
      const link = await linkOf(manager, me, { sendId: older, key: null, group: null })
      assert.equal(link.state, 'row')
    }
  })
})

test.group('InboxManager | linkHeld', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('the current id answers the row, current, in one query', async ({ assert }) => {
    const { manager, sqlOf } = await setup()
    const a = v7()
    const b = v7()
    await manager.store(me, sent(plain('A'), a))
    await manager.store(me, sent(plain('B'), b))
    let links: Awaited<ReturnType<typeof manager.linkHeld>> = new Map()
    const sql = await sqlOf(async () => {
      links = await manager.linkHeld(me, [
        { sendId: a, key: null, group: null },
        { sendId: b, key: null, group: null },
      ])
    })
    assert.lengthOf(sql, 1)
    const linkA = links.get(a)!
    assert.equal(linkA.state, 'row')
    assert.isTrue(linkA.state === 'row' && linkA.current)
    assert.equal(linkA.state === 'row' && linkA.row.id, a)
    assert.equal(linkA.state === 'row' && linkA.row.data.title, 'A')
    assert.equal(links.get(b)!.state === 'row' && (links.get(b) as any).row.id, b)
  })

  test('no links reads nothing', async ({ assert }) => {
    const { manager, sqlOf } = await setup()
    const sql = await sqlOf(() => manager.linkHeld(me, []))
    assert.lengthOf(sql, 0)
  })

  test('replaced by key: the previous id answers the row with its current data', async ({
    assert,
  }) => {
    const { manager } = await setup()
    const first = v7()
    const second = v7()
    await manager.store(me, sent(keyed('Exporting'), first))
    await manager.store(me, sent(keyed('Ready'), second))
    const links = await manager.linkHeld(me, [
      { sendId: first, key: 'export-7', group: null },
      { sendId: second, key: 'export-7', group: null },
    ])
    const old = links.get(first)!
    assert.equal(old.state, 'row')
    assert.isFalse(old.state === 'row' && old.current)
    assert.equal(old.state === 'row' && old.row.id, second)
    assert.equal(old.state === 'row' && old.row.data.title, 'Ready')
    const now = links.get(second)!
    assert.isTrue(now.state === 'row' && now.current)
  })

  test('grouped: an earlier delivery answers the collapsed row', async ({ assert }) => {
    const { manager } = await setup()
    const ann = v7()
    const bob = v7()
    await manager.store(me, sent(comment('Ann'), ann))
    const joined = await manager.store(me, sent(comment('Bob'), bob))
    assert.equal(joined!.id, bob)
    assert.deepEqual(joined!.collapsed?.ids, [ann])
    const links = await manager.linkHeld(me, [{ sendId: ann, key: null, group: 'issue:42' }])
    const link = links.get(ann)!
    assert.isTrue(link.state === 'row' && !link.current && link.row.id === bob)
  })

  test('woken from snooze: the previous id answers the woken row', async ({ assert }) => {
    const { manager } = await setup()
    const id = v7()
    await manager.store(me, sent(plain('Later'), id))
    const past = new Date(Date.now() - 30_000)
    past.setMilliseconds(0)
    await manager.snooze(me, [id], past)
    assert.equal(await manager.wake(me), 1)
    const { rows: listed } = await manager.list(me)
    const [back] = listed
    assert.notEqual(back.id, id)
    const link = await linkOf(manager, me, { sendId: id, key: null, group: null })
    assert.isTrue(link.state === 'row' && !link.current && link.row.id === back.id)
  })

  test('deleted: gone, with or without a key', async ({ assert }) => {
    const { manager } = await setup()
    const a = v7()
    const b = v7()
    await manager.store(me, sent(plain(), a))
    await manager.store(me, sent(keyed(), b))
    await manager.mark(me, [a, b], 'delete')
    const links = await manager.linkHeld(me, [
      { sendId: a, key: null, group: null },
      { sendId: b, key: 'export-7', group: null },
    ])
    assert.deepEqual(links.get(a), { state: 'gone' })
    assert.deepEqual(links.get(b), { state: 'gone' })
  })

  test('retracted by key: gone, even after a later send under the key', async ({ assert }) => {
    const { manager } = await setup()
    const first = v7()
    await manager.store(me, sent(keyed('Invite'), first))
    assert.isTrue(await manager.retract(me, 'export-7'))
    let link = await linkOf(manager, me, { sendId: first, key: 'export-7', group: null })
    assert.deepEqual(link, { state: 'gone' })
    // A new row under the key is another send's: the retracted item stays gone.
    await manager.store(me, sent(keyed('Invite again')))
    // Moved once since: one previous id, newer than the send, is not "pushed out".
    await manager.store(me, sent(keyed('Invite once more')))
    link = await linkOf(manager, me, { sendId: first, key: 'export-7', group: null })
    assert.deepEqual(link, { state: 'gone' })
  })

  test('25 replacements of a keyed row: the oldest answers the row by its key', async ({
    assert,
  }) => {
    const { manager } = await setup()
    const ids = Array.from({ length: 26 }, () => v7())
    for (const [i, id] of ids.entries()) await manager.store(me, sent(keyed(`v${i}`), id))
    const [oldest] = ids
    const current = await manager.find(me, ids[25])
    assert.notInclude(current!.collapsed?.ids ?? [], oldest)
    const link = await linkOf(manager, me, { sendId: oldest, key: 'export-7', group: null })
    assert.isTrue(link.state === 'row' && !link.current && link.row.id === ids[25])
    assert.equal(link.state === 'row' && link.row.data.title, 'v25')
  })

  test('25 deliveries collapsed in a group: the oldest answers the row by its group', async ({
    assert,
  }) => {
    const { manager } = await setup()
    const ids = Array.from({ length: 26 }, () => v7())
    for (const [i, id] of ids.entries()) await manager.store(me, sent(comment(`A${i}`), id))
    const [oldest] = ids
    const link = await linkOf(manager, me, { sendId: oldest, key: null, group: 'issue:42' })
    assert.isTrue(link.state === 'row' && !link.current && link.row.id === ids[25])
  })

  test('the group fallback picks the window the send was pushed out of', async ({ assert }) => {
    const { db, manager } = await setup()
    const early = Array.from({ length: 22 }, () => v7())
    for (const [i, id] of early.entries()) await manager.store(me, sent(comment(`A${i}`), id))
    // Ends the window: the next deliveries open a second one.
    await db
      .from('inbox_notifications')
      .update({ collapses_until: sqlDateTime(db.connection(), new Date(Date.now() - 1000)) })
    const late = Array.from({ length: 22 }, () => v7())
    for (const [i, id] of late.entries()) await manager.store(me, sent(comment(`B${i}`), id))

    const links = await manager.linkHeld(me, [
      { sendId: early[0], key: null, group: 'issue:42' },
      { sendId: late[0], key: null, group: 'issue:42' },
    ])
    const a = links.get(early[0])!
    const b = links.get(late[0])!
    assert.isTrue(a.state === 'row' && a.row.id === early[21])
    assert.isTrue(b.state === 'row' && b.row.id === late[21])
  })

  test('a keyed row past the 200 newest is still found by its key', async ({ assert }) => {
    const { manager, filler } = await setup()
    const first = v7()
    const second = v7()
    await manager.store(me, sent(keyed('One'), first))
    await manager.store(me, sent(keyed('Two'), second))
    await filler(201)
    const link = await linkOf(manager, me, { sendId: first, key: 'export-7', group: null })
    assert.isTrue(link.state === 'row' && !link.current && link.row.id === second)
  })

  test('a send without key or group whose row went away is gone', async ({ assert }) => {
    const { manager } = await setup()
    const id = v7()
    await manager.store(me, sent(plain(), id))
    await manager.mark(me, [id], 'delete')
    await manager.store(me, sent(plain('Other')))
    const link = await linkOf(manager, me, { sendId: id, key: null, group: null })
    assert.deepEqual(link, { state: 'gone' })
  })

  test('imported rows: a key send over an import links; an import over a deleted send does not', async ({
    assert,
  }) => {
    const { manager } = await setup()
    await manager.import(me, keyed('Imported', 'imp-1'), {
      sourceId: 'old-1',
      sentAt: new Date(Date.now() - 86_400_000),
    })
    const over = v7()
    await manager.store(me, sent(keyed('Fresh', 'imp-1'), over))
    let link = await linkOf(manager, me, { sendId: over, key: 'imp-1', group: null })
    assert.isTrue(link.state === 'row' && link.current)

    const gone = v7()
    await manager.store(me, sent(keyed('Sent', 'imp-2'), gone))
    await manager.mark(me, [gone], 'delete')
    await manager.import(me, keyed('Imported', 'imp-2'), {
      sourceId: 'old-2',
      sentAt: new Date(Date.now() - 86_400_000),
    })
    link = await linkOf(manager, me, { sendId: gone, key: 'imp-2', group: null })
    assert.deepEqual(link, { state: 'gone' })
  })

  test('another owner or tenant is never found, by id, previous id, key or group', async ({
    assert,
  }) => {
    const { manager } = await setup()
    const ids = Array.from({ length: 23 }, () => v7())
    for (const [i, id] of ids.entries()) await manager.store(me, sent(keyed(`v${i}`), id))
    const c = Array.from({ length: 23 }, () => v7())
    for (const [i, id] of c.entries()) await manager.store(me, sent(comment(`A${i}`), id))
    for (const target of [other, meInOrg]) {
      const links = await manager.linkHeld(target, [
        { sendId: ids[22], key: null, group: null },
        { sendId: ids[1], key: null, group: null },
        { sendId: ids[0], key: 'export-7', group: null },
        { sendId: c[0], key: null, group: 'issue:42' },
      ])
      for (const id of [ids[22], ids[1], ids[0], c[0]]) {
        assert.deepEqual(links.get(id), { state: 'gone' })
      }
    }
  })

  // The `in_inbox = false` case: the inbox took nothing, so the held item
  // has no row to look for, and asking says gone (the sender must not ask).
  test('inbox switched off for the category: nothing is stored under the send id', async ({
    assert,
  }) => {
    const { manager, rows } = await setup({
      categories: { billing: { label: 'Billing' } },
      preferences: { channels: { inbox: { label: 'In the app' } } },
    })
    await manager.setPreferences(me, { preferences: { billing: { inbox: false } } })
    const id = v7()
    const message = plain().category('billing').once('welcome')
    message[MARK_INBOX_VERDICT](me, false, true)
    message[MARK_SEND_ID](id)
    assert.isNull(await manager.store(me, message))
    // The hidden row holding the once() key never takes the send id.
    const all = await rows()
    assert.lengthOf(all, 1)
    assert.notEqual(all[0].id, id)
    const link = await linkOf(manager, me, { sendId: id, key: null, group: null })
    assert.deepEqual(link, { state: 'gone' })
  })

  test('reads on the write connection, past a replica that is behind', async ({ assert }) => {
    const { db, manager } = await setup()
    const id = v7()
    await manager.store(me, sent(plain(), id))
    const replica = replicaBehind(db, ['inbox_notifications'])
    try {
      const link = await linkOf(manager, me, { sendId: id, key: null, group: null })
      assert.isTrue(link.state === 'row' && link.current)
    } finally {
      replica.restore()
    }
  })

  test('in a transaction it reads through it', async ({ assert }) => {
    const { db, manager } = await setup()
    await db.transaction(async (trx) => {
      const id = v7()
      const message = sent(plain(), id)
      message.useTransaction(trx)
      await manager.store(me, message)
      const link = await linkOf(manager, me, { sendId: id, key: null, group: null }, trx)
      assert.isTrue(link.state === 'row' && link.current)
    })
  })
})

/** The queries of a plain `store()` today: pinned so a send id costs nothing when absent. */
const BASELINE_PLAIN_STORE_QUERIES = 1
