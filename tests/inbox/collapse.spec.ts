import { test } from '@japa/runner'
import { v7 } from 'uuid'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { MARK_INBOX_VERDICT, MARK_SEND_ID } from '../../src/inbox/internal.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { serializeItem } from '../../src/inbox/serializer.js'
import type { InboxBroadcaster, NotifiableRef } from '../../src/types.js'
import { blockedOrSettled, setupApp, teardownApp } from '../helpers.js'

/**
 * Collapsing with actors, after the reference's `REF/tests/CollapseTest.php`.
 * Where the reference moves the collapsed row to the top by its
 * `created_at`, here it gets a new id (`replaces` names the old one).
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const meInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }

type Arrived = { id: string; replaces?: string; quiet?: true }
type ActorInput = string | { name: string; avatar?: string | null; key?: string }

/** A comment on issue #42 by `actor`, collapsing for 10 minutes. */
const comment = (actor?: ActorInput, issue = 42) => {
  const message = InboxMessage.make('{actors} commented on issue #{number}', { number: issue })
    .body('A comment by {author}.', { author: typeof actor === 'string' ? actor : actor?.name })
    .type('comment')
    .category('comments')
    .group(`issue:${issue}`)
    .collapse(10)
  if (actor !== undefined) message.actor(typeof actor === 'string' ? { name: actor } : actor)
  return message
}

async function setup() {
  const { app, db } = await setupApp()
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const arrived: Arrived[] = []
  const broadcaster: InboxBroadcaster = {
    arrived: (_target, payload) => {
      const { id, replaces, quiet } = payload
      arrived.push({ id, ...(replaces ? { replaces } : {}), ...(quiet ? { quiet } : {}) })
    },
    changed: () => {},
  }
  manager.setBroadcaster(broadcaster)
  const ids = async (target: NotifiableRef = me) => {
    const { rows } = await manager.list(target, { filter: 'all' })
    return rows.map((row) => row.id)
  }
  const rows = async (target: NotifiableRef = me) => {
    const { rows: list } = await manager.list(target, { filter: 'all' })
    return list
  }
  const item = async (target: NotifiableRef = me) => {
    const [row] = await rows(target)
    return serializeItem(row, null)
  }
  /** Ends every open window, as if its minutes had passed. */
  const closeWindows = () =>
    db
      .from('inbox_notifications')
      .update({ collapses_until: sqlDateTime(db.connection(), new Date(Date.now() - 1000)) })
  return { app, db, manager, arrived, ids, rows, item, closeWindows }
}

test.group('InboxManager | collapse', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a collapsing send stores a row of its own, keeps the old id
  // (no move to the top), keeps it read, or announces no `replaces`.
  test('a second send in the window becomes one row with two actors, on top and unread', async ({
    assert,
  }) => {
    const { manager, arrived, ids, item } = await setup()
    const first = await manager.store(me, comment('Sophie'))
    const plain = await manager.store(me, InboxMessage.make('Invoice paid').type('invoice'))
    await manager.mark(me, [first!.id], 'read')
    await manager.mark(me, [first!.id], 'seen')
    arrived.length = 0

    const second = await manager.store(me, comment('Maria'))

    assert.notEqual(second!.id, first!.id)
    assert.deepEqual(await ids(), [second!.id, plain!.id])
    assert.isNull(second!.readAt)
    assert.isNull(second!.seenAt)
    assert.deepEqual(arrived, [{ id: second!.id, replaces: first!.id }])
    assert.deepEqual(second!.collapsed?.ids, [first!.id])
    assert.equal(second!.collapsed?.total, 2)
    assert.isUndefined(second!.collapsed?.keyed)

    const shown = await item()
    assert.deepEqual(shown.actors, [
      { name: 'Maria', avatar: null },
      { name: 'Sophie', avatar: null },
    ])
    assert.equal(shown.actorCount, 2)
    assert.equal(shown.total, 2)
    assert.equal(shown.title, 'Maria and Sophie commented on issue #42')
    assert.equal(shown.body, 'A comment by Maria.')
    assert.deepEqual(shown.actor, { name: 'Maria', avatar: null })
    const counts = await manager.counts(me)
    assert.equal(counts.unread, 2)
  })

  // Fails if an actor seen before is added again instead of moved to the front.
  test('the same actor twice counts once, newest first', async ({ assert }) => {
    const { manager, item } = await setup()
    await manager.store(me, comment('Sophie'))
    await manager.store(me, comment('Maria'))
    await manager.store(me, comment('Sophie'))

    const shown = await item()
    assert.deepEqual(
      shown.actors.map((a) => a.name),
      ['Sophie', 'Maria']
    )
    assert.equal(shown.actorCount, 2)
    assert.equal(shown.total, 3)
    assert.equal(shown.title, 'Sophie and Maria commented on issue #42')
  })

  // Fails if `actors` is not capped at 5 or `actorCount` reads the capped list.
  test('a sixth actor keeps 5 in actors and counts 6', async ({ assert }) => {
    const { manager, rows, item } = await setup()
    for (let n = 1; n <= 6; n++) await manager.store(me, comment(`Author ${n}`))

    const shown = await item()
    assert.deepEqual(
      shown.actors.map((a) => a.name),
      ['Author 6', 'Author 5', 'Author 4', 'Author 3', 'Author 2']
    )
    assert.equal(shown.actorCount, 6)
    assert.equal(shown.total, 6)
    assert.equal(shown.title, 'Author 6 and 5 others commented on issue #42')
    // Short hashes, so the JSON stays small whatever the keys.
    const [row] = await rows()
    assert.lengthOf(row.collapsed!.actorKeys!, 6)
    for (const key of row.collapsed!.actorKeys!) assert.match(key, /^[0-9a-f]{16}$/)
  })

  // Fails if actors are told apart by name instead of by key.
  test('the same key under a new name is one actor, with the newest name and avatar', async ({
    assert,
  }) => {
    const { manager, item } = await setup()
    await manager.store(me, comment({ name: 'Sophie', key: 'user:2' }))
    await manager.store(me, comment({ name: 'Sophie', key: 'user:3' }))
    await manager.store(me, comment({ name: 'Sophie B.', avatar: '/s.png', key: 'user:2' }))

    const shown = await item()
    assert.deepEqual(shown.actors, [
      { name: 'Sophie B.', avatar: '/s.png' },
      { name: 'Sophie', avatar: null },
    ])
    assert.equal(shown.actorCount, 2)
  })

  // Fails if a later send extends the window (it does not slide, as in the
  // reference), or a send after the window collapses into the old row.
  test('the window is set by the first send; after it, a new row', async ({ assert }) => {
    const { manager, rows, closeWindows } = await setup()
    const first = await manager.store(me, comment('Sophie'))
    const opened = first!.collapsesUntil!.toMillis()
    assert.closeTo(opened, Date.now() + 10 * 60_000, 5_000)

    const second = await manager.store(me, comment('Maria'))
    assert.equal(second!.collapsesUntil!.toMillis(), opened)

    await closeWindows()
    await manager.store(me, comment('Liam'))
    await manager.store(me, comment('Noah'))

    const list = await rows()
    assert.deepEqual(
      list.map((row) => row.collapsed?.total),
      [2, 2]
    )
  })

  // Fails if the lookup reaches a row out of the inbox, another tenant's or another group's.
  test('no collapse into an archived or snoozed row, another tenant or another group', async ({
    assert,
  }) => {
    const { manager, db, rows } = await setup()
    const archived = await manager.store(me, comment('Sophie'))
    await manager.mark(me, [archived!.id], 'archive')
    const fresh = await manager.store(me, comment('Maria'))
    assert.notEqual(fresh!.id, archived!.id)
    assert.equal(fresh!.collapsed?.total, 1)

    await manager.snooze(me, [fresh!.id], new Date(Date.now() + 3_600_000))
    const third = await manager.store(me, comment('Liam'))
    assert.equal(third!.collapsed?.total, 1)

    const elsewhere = await manager.store(meInOrg, comment('Noah'))
    assert.equal(elsewhere!.collapsed?.total, 1)
    const otherIssue = await manager.store(me, comment('Noah', 43))
    assert.equal(otherIssue!.collapsed?.total, 1)

    // Every row, archived and snoozed ones included.
    const stored = await db.from('inbox_notifications').select('tenant_id')
    assert.lengthOf(
      stored.filter((r: { tenant_id: string }) => r.tenant_id === ''),
      4
    )
    assert.lengthOf(await rows(meInOrg), 1)
  })

  // Fails if a send without collapse() joins a window, or a plain row of the group opens one.
  test('without collapse() each send keeps its own row', async ({ assert }) => {
    const { manager, rows } = await setup()
    const plain = () => InboxMessage.make('Comment').type('comment').group('issue:42')
    await manager.store(me, plain())
    await manager.store(me, comment('Sophie'))
    await manager.store(me, plain())

    const list = await rows()
    assert.lengthOf(list, 3)
    assert.deepEqual(
      list.map((row) => serializeItem(row, null).total),
      [1, 1, 1]
    )
  })

  // Fails if the collapse keeps the previous result (the new message brings its own actions).
  test('a collapse clears the result of an earlier action', async ({ assert }) => {
    const { manager } = await setup()
    const first = await manager.store(me, comment('Sophie'))
    await manager.complete(me, { id: first!.id }, { message: 'Replied' })

    const second = await manager.store(me, comment('Maria'))
    assert.isNull(second!.result)
  })

  // Fails if a send without an actor is dropped or opens a row of its own.
  test('a collapsing send without an actor still collapses', async ({ assert }) => {
    const { manager, item } = await setup()
    await manager.store(me, comment('Sophie'))
    await manager.store(me, comment())

    const shown = await item()
    assert.equal(shown.total, 2)
    assert.equal(shown.actorCount, 1)
    assert.deepEqual(
      shown.actors.map((a) => a.name),
      ['Sophie']
    )
  })

  // Fails if quiet() is not honoured on either path (insert or collapse):
  // each delivery arrives quietly.
  test('a quiet collapsing send arrives quietly', async ({ assert }) => {
    const { manager, arrived, rows } = await setup()
    const first = await manager.store(me, comment('Sophie').quiet())
    const joined = await manager.store(me, comment('Maria').quiet())
    assert.deepEqual(arrived, [
      { id: first!.id, quiet: true },
      { id: joined!.id, replaces: first!.id, quiet: true },
    ])
    assert.lengthOf(await rows(), 1)
  })

  // Fails if the validity check is missing or comes after the write.
  test('collapse() without a group, or with key() or once(), throws', async ({ assert }) => {
    const { manager, rows } = await setup()
    const bare = InboxMessage.make('Comment').type('comment').collapse()
    await assert.rejects(() => manager.store(me, bare), /group/)
    const keyed = comment('Sophie').key('comment-9')
    await assert.rejects(() => manager.store(me, keyed), /key\(\)/)
    const once = comment('Sophie').once('comment-9')
    await assert.rejects(() => manager.store(me, once), /once\(\)/)
    try {
      await manager.store(me, keyed)
    } catch (error) {
      assert.equal((error as { code?: string }).code, 'E_INBOX_INVALID_MESSAGE')
    }
    // The pre-check leaves the throwing to store().
    assert.isTrue(await manager.wouldStore(me, bare))
    assert.isTrue(await manager.wouldStore(me, keyed))
    assert.lengthOf(await rows(), 0)
  })

  // Fails if the mute check does not come before the collapse path.
  test('a muted group takes no collapsing send', async ({ assert }) => {
    const { manager, rows } = await setup()
    await manager.store(me, comment('Sophie'))
    await manager.mute(me, 'issue:42')
    assert.isNull(await manager.store(me, comment('Maria')))
    const [kept] = await rows()
    assert.equal(kept.collapsed?.total, 1)
  })

  // Fails if the collapse path reads or writes outside the caller's transaction
  // (on SQLite's one connection it would wait forever).
  test("collapses in the caller's transaction, announced after commit", async ({ assert }) => {
    const { manager, db, arrived, item } = await setup()
    const first = await manager.store(me, comment('Sophie'))
    arrived.length = 0
    const second = await db.transaction(async (trx) => {
      const row = await manager.store(me, comment('Maria').useTransaction(trx))
      assert.deepEqual(arrived, [])
      return row
    })
    assert.deepEqual(arrived, [{ id: second!.id, replaces: first!.id }])
    const shown = await item()
    assert.equal(shown.total, 2)
  })

  // Fails if concurrent deliveries into an open window lose one (no lock, or
  // a delivery that met a moved row gives up instead of looking again).
  test('concurrent deliveries into an open window all count', async ({ assert }) => {
    const { manager, rows } = await setup()
    await manager.store(me, comment('Sophie'))
    await Promise.all(['Maria', 'Liam', 'Noah', 'Emma'].map((n) => manager.store(me, comment(n))))

    const list = await rows()
    assert.lengthOf(list, 1)
    assert.equal(list[0].collapsed?.total, 5)
    assert.lengthOf(list[0].collapsed!.actorKeys!, 5)
  })

  // Fails if the previous id is not kept: an old link would no longer open.
  test('the previous id of a collapsed row still resolves', async ({ assert }) => {
    const { manager } = await setup()
    const first = await manager.store(me, comment('Sophie'))
    const second = await manager.store(me, comment('Maria'))
    const found = await manager.findByAnyId(me, first!.id)
    assert.equal(found?.id, second!.id)
  })

  // Fails if a collapsing send in the app's transaction takes a locking read
  // that can match nothing: on MySQL its gap lock blocks the other first
  // delivery's insert, and this one's next insert then deadlocks (InnoDB
  // rolls back one of the app's transactions).
  test("first deliveries in the app's transactions, for different recipients, all commit", async ({
    assert,
  }) => {
    const { db, manager } = await setup()
    const you: NotifiableRef = { type: 'users', id: '2', tenantId: null }
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    let firstDone!: () => void
    const first = new Promise<void>((resolve) => (firstDone = resolve))

    const mine = db.transaction(async (trx) => {
      await manager.store(me, comment('Sophie').useTransaction(trx))
      firstDone()
      await held
      await manager.store(me, comment('Liam', 43).useTransaction(trx))
    })
    await first
    const yours = db.transaction((trx) => manager.store(you, comment('Maria').useTransaction(trx)))
    await blockedOrSettled(db, yours)
    release()

    const results = await Promise.allSettled([mine, yours])
    assert.deepEqual(
      results.map((r) => r.status),
      ['fulfilled', 'fulfilled']
    )
    const stored = await db.from('inbox_notifications').count('* as n')
    assert.equal(Number(stored[0].n), 3)
  })

  // Fails if a delivery that lost every attempt opens a window of its own
  // instead of waiting for the newest one (contention splits the item).
  test('many concurrent deliveries never split off a second window', async ({ assert }) => {
    const { manager, rows } = await setup()
    await manager.store(me, comment('Sophie'))
    const names = Array.from({ length: 16 }, (_, n) => `Author ${n}`)
    await Promise.all(names.map((n) => manager.store(me, comment(n))))

    const list = await rows()
    assert.lengthOf(list, 1)
    assert.equal(list[0].collapsed?.total, 17)
  })

  // Fails if the window lookup matches rows that never opened one (no
  // `collapses_until`): a keyed or once-only row of the group.
  test('a keyed row and a once-only row of the group are never joined', async ({ assert }) => {
    const { manager, db } = await setup()
    const keyed = await manager.store(
      me,
      InboxMessage.make('Keyed').type('comment').group('issue:42').key('k')
    )
    const once = await manager.store(
      me,
      InboxMessage.make('Once').type('comment').group('issue:42').once('o')
    )
    const joined = await manager.store(me, comment('Sophie'))

    assert.notInclude([keyed!.id, once!.id], joined!.id)
    assert.equal(joined!.collapsed?.total, 1)
    const stored = await db.from('inbox_notifications').count('* as n')
    assert.equal(Number(stored[0].n), 3)
  })

  // Fails if the collapse leaves an ended (not yet woken) snooze on the row,
  // which a later read would then wake, moving the row once more.
  test('a delivery clears the ended snooze of the row it joins', async ({ assert }) => {
    const { manager, db } = await setup()
    const first = await manager.store(me, comment('Sophie'))
    await db
      .from('inbox_notifications')
      .where('id', first!.id)
      .update({ snoozed_until: sqlDateTime(db.connection(), new Date(Date.now() - 60_000)) })

    const second = await manager.store(me, comment('Maria'))
    assert.equal(second!.collapsed?.total, 2)
    assert.isNull(second!.snoozedUntil)
  })

  // Fails if a delivery that ran out of attempts opens a second window
  // silently (no warning), or warns on every such delivery.
  test('running out of attempts opens a second window and warns once', async ({ assert }) => {
    const { manager, db, rows } = await setup()
    await manager.store(me, comment('Sophie'))
    const warned: unknown[][] = []
    const internals = manager as any
    internals.logger = { ...internals.logger, warn: (...args: unknown[]) => warned.push(args) }
    // Every attempt's transaction ends in a deadlock, which the loop retries.
    const transaction = db.transaction.bind(db)
    let failing = true
    ;(db as any).transaction = (...args: unknown[]) =>
      failing
        ? Promise.reject(Object.assign(new Error('deadlock'), { code: 'ER_LOCK_DEADLOCK' }))
        : (transaction as any)(...args)
    try {
      await manager.store(me, comment('Maria'))
      await manager.store(me, comment('Ana'))
    } finally {
      failing = false
      ;(db as any).transaction = transaction
    }

    assert.lengthOf(await rows(), 3)
    assert.lengthOf(warned, 1)
    assert.match(String(warned[0][1]), /collapse/)
  })

  // Decision 4 of Stage 6: the window opens under the first send's id, and
  // each delivery that joins moves it to its own send id.
  test('a window opens and moves under the send ids, the earlier ones in collapsed.ids', async ({
    assert,
  }) => {
    const { manager } = await setup()
    const ann = v7()
    const bob = v7()
    const mark = (message: InboxMessage, id: string) =>
      message[MARK_INBOX_VERDICT](me, true)[MARK_SEND_ID](id)
    const opened = await manager.store(me, mark(comment('Ann'), ann))
    assert.equal(opened!.id, ann)
    const joined = await manager.store(me, mark(comment('Bob'), bob))
    assert.equal(joined!.id, bob)
    assert.deepEqual(joined!.collapsed?.ids, [ann])
  })
})
