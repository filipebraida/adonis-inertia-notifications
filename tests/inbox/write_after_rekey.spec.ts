import { test } from '@japa/runner'

import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { InboxNotification } from '../../src/inbox/models/inbox_notification.js'
import { ToastAction } from '../../src/toast/toast_action.js'
import type { InboxBroadcaster, InboxChange, NotifiableRef } from '../../src/types.js'
import { DIALECT, setupApp, teardownApp } from '../helpers.js'

/**
 * The by-id and by-key actions when the row moves to the top under a new
 * id (a wake, a `key()` replacement, a collapse) between the moment they
 * read it and the moment they write it. They must act on the row under its
 * new id, or say they did nothing: never report a success for an UPDATE or
 * DELETE that hit no row, nor announce the id the row no longer has.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const pascal: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const pascalInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }
const owners = [pascal, sophie, pascalInOrg]
const ownerKey = (t: NotifiableRef) => `${t.type}/${t.id}/${t.tenantId ?? ''}`

type Changed = { target: NotifiableRef; change: InboxChange }

async function setup() {
  const { app, db } = await setupApp()
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const hooks = manager[INBOX_TEST_HOOKS]()
  const changed: Changed[] = []
  manager.setBroadcaster({
    arrived: () => {},
    changed: (target, payload) => {
      changed.push({ target, change: payload.change })
    },
  } satisfies InboxBroadcaster)

  const invite = () =>
    InboxMessage.make('Join the team')
      .type('invite')
      .action(ToastAction.make('Accept').url('/accept').result('Accepted'))
      .key('invite-1')

  /** Moves the row to the top in a transaction of its own, as a wake does. */
  const rekey = (id: string) =>
    db.transaction(async (trx) => {
      const row = await InboxNotification.query({ client: trx }).where('id', id).firstOrFail()
      return hooks.bump(trx, row, {})
    })

  /**
   * Moves the row `id` to the top the first time an action has read it;
   * resolves with its new id.
   */
  const rekeyOnFirstLookup = (id: string) => {
    let moved: Promise<string> | null = null
    hooks.setAfterLookup(async (ids) => {
      if (moved || !ids.includes(id)) return
      moved = rekey(id).then((result) => result.id)
      await moved
    })
    return () => {
      if (!moved) throw new Error('the action never read the row')
      return moved
    }
  }

  const byKey = (target: NotifiableRef, key = 'invite-1') =>
    InboxNotification.query()
      .where('notifiable_type', target.type)
      .where('notifiable_id', target.id)
      .where('tenant_id', target.tenantId ?? '')
      .where('unique_key', key)
      .firstOrFail()

  return { app, db, manager, hooks, changed, invite, rekeyOnFirstLookup, byKey }
}

test.group('InboxManager | writing a row that moved to the top meanwhile', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if complete({ key }) writes by the id it read: the UPDATE hits no
  // row, yet it answers true and announces the old id.
  test('complete({ key }) completes the row under its new id', async ({ assert }) => {
    const { manager, changed, invite, rekeyOnFirstLookup, byKey } = await setup()
    const stored = (await manager.store(pascal, invite()))!
    changed.length = 0
    const newId = rekeyOnFirstLookup(stored.id)

    assert.isTrue(await manager.complete(pascal, { key: 'invite-1' }, { action: 0 }))

    const row = await byKey(pascal)
    assert.equal(row.id, await newId())
    assert.equal(row.result?.action, 0)
    assert.deepEqual(
      changed.map((c) => c.change),
      [{ action: 'complete', ids: [row.id] }]
    )
  })

  // Fails if complete({ id }) answers true for an UPDATE by an id the row no longer has.
  test('complete({ id }) of a row that moved meanwhile is reported as not applied', async ({
    assert,
  }) => {
    const { manager, changed, invite, rekeyOnFirstLookup, byKey } = await setup()
    const stored = (await manager.store(pascal, invite()))!
    changed.length = 0
    rekeyOnFirstLookup(stored.id)

    assert.isFalse(await manager.complete(pascal, { id: stored.id }, { action: 0 }))

    const row = await byKey(pascal)
    assert.isNull(row.result)
    assert.deepEqual(changed, [])
  })

  // Fails if update(key) saves by the id it read (a no-op), answering true.
  for (const form of ['message', 'function'] as const) {
    test(`update(key) with a ${form} rewrites the row under its new id`, async ({ assert }) => {
      const { manager, changed, invite, rekeyOnFirstLookup, byKey } = await setup()
      const stored = (await manager.store(pascal, invite()))!
      changed.length = 0
      const newId = rekeyOnFirstLookup(stored.id)

      const done = await manager.update(
        pascal,
        'invite-1',
        form === 'message'
          ? InboxMessage.make('Invite expired').type('invite')
          : (data) => ({ ...data, title: 'Invite expired' })
      )

      assert.isTrue(done)
      const row = await byKey(pascal)
      assert.equal(row.id, await newId())
      assert.equal(row.data.title, 'Invite expired')
      assert.deepEqual(
        changed.map((c) => c.change),
        [{ action: 'update', ids: [row.id] }]
      )
    })
  }

  // Fails if retract(key) deletes by the id it read: the row stays, yet it answers true.
  test('retract(key) removes the row under its new id', async ({ assert }) => {
    const { manager, changed, invite, rekeyOnFirstLookup } = await setup()
    const stored = (await manager.store(pascal, invite()))!
    changed.length = 0
    const newId = rekeyOnFirstLookup(stored.id)

    assert.isTrue(await manager.retract(pascal, 'invite-1'))

    const left = await InboxNotification.query().where('unique_key', 'invite-1')
    assert.lengthOf(left, 0)
    assert.deepEqual(
      changed.map((c) => c.change),
      [{ action: 'retract', ids: [await newId()] }]
    )
  })

  // Fails if revertResult({ key }) gives up (or writes nothing) when the row it read moved.
  test('revertResult({ key }) reverts the row under its new id', async ({ assert }) => {
    const { manager, changed, invite, rekeyOnFirstLookup, byKey } = await setup()
    const stored = (await manager.store(pascal, invite()))!
    await manager.complete(pascal, { key: 'invite-1' }, { action: 0 })
    changed.length = 0
    const newId = rekeyOnFirstLookup(stored.id)

    assert.isTrue(await manager.revertResult(pascal, { key: 'invite-1' }))

    const row = await byKey(pascal)
    assert.equal(row.id, await newId())
    assert.isNull(row.result)
    assert.deepEqual(
      changed.map((c) => c.change),
      [{ action: 'update', ids: [row.id] }]
    )
  })

  // Fails if revertResult({ id }) answers true for a row that is no longer under that id.
  test('revertResult({ id }) of a row that moved meanwhile is reported as not applied', async ({
    assert,
  }) => {
    const { manager, changed, invite, rekeyOnFirstLookup, byKey } = await setup()
    const stored = (await manager.store(pascal, invite()))!
    await manager.complete(pascal, { key: 'invite-1' }, { action: 0 })
    changed.length = 0
    rekeyOnFirstLookup(stored.id)

    assert.isFalse(await manager.revertResult(pascal, { id: stored.id }))

    const row = await byKey(pascal)
    assert.isNotNull(row.result)
    assert.deepEqual(changed, [])
  })
})

test.group('InboxManager | the *All walk meets a row that moved to the top', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  async function seedAll(manager: Awaited<ReturnType<typeof setup>>['manager']) {
    const rows: InboxNotification[] = []
    for (const owner of owners) {
      const message = InboxMessage.make('Build #42 is running')
        .type('build')
        .action(ToastAction.make('Approve').url('/approve').result('Approved'))
        .key('build-42')
      rows.push((await manager.store(owner, message))!)
    }
    return rows
  }

  const cases = {
    completeAll: {
      action: 'complete',
      run: (m: any) => m.completeAll('build-42', { message: 'Approved' }),
      check: (row: InboxNotification) => row.result?.message === 'Approved',
    },
    updateAll: {
      action: 'update',
      run: (m: any) => m.updateAll('build-42', InboxMessage.make('Build #42 passed').type('build')),
      check: (row: InboxNotification) => row.data.title === 'Build #42 passed',
    },
    revertResultAll: {
      action: 'update',
      prepare: (m: any) => m.completeAll('build-42', { message: 'Approved' }),
      run: (m: any) => m.revertResultAll('build-42'),
      check: (row: InboxNotification) => row.result === null,
    },
  } as const

  for (const [name, spec] of Object.entries(cases)) {
    // Fails if the walk writes a moved row by the id it read (skipping it,
    // so that owner keeps the old state), or counts it, or later finds it
    // again under its new id and writes (and counts) it twice.
    test(`${name} writes the moved row under its new id, once`, async ({ assert }) => {
      const { manager, changed, rekeyOnFirstLookup, byKey } = await setup()
      const rows = await seedAll(manager)
      if ('prepare' in spec) await spec.prepare(manager)
      changed.length = 0
      const newId = rekeyOnFirstLookup(rows[0].id)

      assert.equal(await spec.run(manager), 3)

      for (const owner of owners) assert.isTrue(spec.check(await byKey(owner, 'build-42')))
      const moved = await newId()
      assert.lengthOf(changed, 3)
      assert.sameMembers(
        changed.map((c) => ownerKey(c.target)),
        owners.map(ownerKey)
      )
      const pascals = changed.find((c) => ownerKey(c.target) === ownerKey(pascal))!
      assert.deepEqual(pascals.change, { action: spec.action, ids: [moved] })
    })
  }

  // Fails without the owners remembered by the walk: past a full batch, the
  // row that moved (its new id sorts last) is met again and completed and
  // counted a second time.
  test('a row moved during a walk of more than one batch is counted once', async ({ assert }) => {
    const { manager, changed, rekeyOnFirstLookup } = await setup()
    const first = (await manager.store(
      { type: 'users', id: '0', tenantId: null },
      InboxMessage.make('Build #42').type('build').key('build-42')
    ))!
    // One more than a batch (BY_KEY_BATCH = 200), so the walk reads a second one.
    for (let i = 1; i <= 200; i++) {
      await manager.store(
        { type: 'users', id: String(i), tenantId: null },
        InboxMessage.make('Build #42').type('build').key('build-42')
      )
    }
    changed.length = 0
    const newId = rekeyOnFirstLookup(first.id)

    assert.equal(await manager.completeAll('build-42', { message: 'Approved' }), 201)

    const firsts = changed.filter((c) => c.target.id === '0')
    assert.deepEqual(
      firsts.map((c) => c.change),
      [{ action: 'complete', ids: [await newId()] }]
    )
    assert.lengthOf(changed, 201)
  })

  // Fails if retractAll deletes by the id it read: the moved row stays.
  test('retractAll removes the moved row under its new id, once', async ({ assert }) => {
    const { manager, changed, rekeyOnFirstLookup } = await setup()
    const rows = await seedAll(manager)
    changed.length = 0
    const newId = rekeyOnFirstLookup(rows[0].id)

    assert.equal(await manager.retractAll('build-42'), 3)

    assert.lengthOf(await InboxNotification.query().where('unique_key', 'build-42'), 0)
    const pascals = changed.filter((c) => ownerKey(c.target) === ownerKey(pascal))
    assert.deepEqual(
      pascals.map((c) => c.change),
      [{ action: 'retract', ids: [await newId()] }]
    )
  })

  // MySQL (REPEATABLE READ): a plain read inside the batch's transaction
  // fixes its snapshot. A second row that moves after the first one was
  // looked up again would be looked up under its old id in that snapshot,
  // lock nothing and be skipped: in the last batch, never written nor
  // counted. Fails if #lockByKey looks a moved row up inside the batch's
  // transaction instead of on a connection of its own.
  test('two rows moved during one batch are both written under their new ids (MySQL)', async ({
    assert,
  }) => {
    if (DIALECT !== 'mysql') return
    const { manager, hooks, rekeyOnFirstLookup, byKey, db } = await setup()
    const rows = await seedAll(manager)
    rekeyOnFirstLookup(rows[0].id)
    let second: Promise<string> | null = null
    // Once the batch has looked up and locked the first (moved) row, the
    // second one moves, from another connection, inside the same batch.
    hooks.setAfterLock(async () => {
      if (second) return
      second = db
        .transaction(async (trx) => {
          const row = await InboxNotification.query({ client: trx })
            .where('id', rows[1].id)
            .firstOrFail()
          return hooks.bump(trx, row, {})
        })
        .then((result) => result.id)
      await second
    })

    assert.equal(await manager.completeAll('build-42', { message: 'Approved' }), 3)

    const sophies = await byKey(sophie, 'build-42')
    assert.equal(sophies.id, await second!)
    assert.equal(sophies.result?.message, 'Approved')
    for (const owner of owners) {
      const row = await byKey(owner, 'build-42')
      assert.equal(row.result?.message, 'Approved')
    }
  })
})
