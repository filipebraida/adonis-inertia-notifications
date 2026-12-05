import { test } from '@japa/runner'
import { v7, validate, version } from 'uuid'

import { InboxAnnouncement } from '../../src/announcements/models/inbox_announcement.js'
import { E_INBOX_ANNOUNCEMENT_KEY_BUSY, E_INBOX_ANNOUNCEMENTS_OFF } from '../../src/errors.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { ToastAction } from '../../src/toast/toast_action.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import type { AnnouncementMessage } from '../../src/wire.js'
import { DIALECT, setupApp, teardownApp } from '../helpers.js'

/**
 * Publishing, editing and withdrawing an announcement (Stage 7, Task 1),
 * after the reference's `REF/src/Announcement.php:84-382` and the
 * publishing tests of `REF/tests/AnnouncementTest.php` (an audience that
 * is not defined, a parameter with a comma, an action with a result). The
 * reference has no edit nor withdrawal in its API (decision 9 adds them).
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }

/** A whole second, so every database keeps the stamps as written. */
const T0 = new Date('2027-03-01T10:00:00.000Z').getTime()

const CONFIG: InboxConfig = {
  announcements: {
    audiences: {
      role: () => true,
      staff: () => true,
    },
  },
}

/** The milliseconds a UUID v7 carries in its first 48 bits. */
function msecsOf(id: string): number {
  return Number.parseInt(id.replace(/-/g, '').slice(0, 12), 16)
}

async function setup(inbox: InboxConfig = CONFIG) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  let now = T0
  manager[INBOX_TEST_HOOKS]().setClock(() => now)
  const announced: Array<{ message: AnnouncementMessage; tenantId: string | null }> = []
  manager.announcements.useAnnouncer((message, tenantId) => {
    announced.push({ message, tenantId })
  })
  const rows = () => db.from('inbox_announcements').select('*').orderBy('id')
  const states = () => db.from('inbox_announcement_states').select('*')
  async function addState(announcementId: string, who: NotifiableRef, readAt: Date | null) {
    const client = db.connection()
    await db.table('inbox_announcement_states').insert({
      announcement_id: announcementId,
      notifiable_type: who.type,
      notifiable_id: who.id,
      read_at: readAt === null ? null : sqlDateTime(client, readAt),
      state_changed_at: sqlDateTime(client, new Date(now)),
    })
  }
  return {
    app,
    db,
    manager,
    announced,
    rows,
    states,
    addState,
    setNow: (time: number) => {
      now = time
    },
  }
}

/** Runs `fn` and answers the error it threw, failing the test if it did not throw. */
async function thrown(fn: () => Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await fn()
  } catch (error) {
    return error as { code?: string; message: string }
  }
  throw new Error('expected a throw')
}

test.group('announcements | uuid v7 with msecs', () => {
  test('ids minted for given times sort in time order as plain strings', ({ assert }) => {
    const a = v7({ msecs: Date.parse('2026-12-04T10:00:00.000Z') })
    const b = v7({ msecs: Date.parse('2026-12-04T10:00:00.001Z') })
    const c = v7({ msecs: Date.parse('2099-01-01T00:00:00.000Z') })
    assert.isTrue(a < b)
    assert.isTrue(b < c)
    assert.deepEqual([c, a, b].sort(), [a, b, c])
    for (const id of [a, b, c]) {
      assert.isTrue(validate(id))
      assert.equal(version(id), 7)
    }
  })
})

test.group('announcements | publish', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('stores one row with the type announcement, the message data and an id of the clock', async ({
    assert,
  }) => {
    const { manager, rows, announced } = await setup()
    const message = InboxMessage.make('announcements.maintenance', { day: 'Sunday' })
      .body('announcements.maintenance_body', { hours: 2 })
      .url('/status')
      .icon('wrench')
      .category('product')
      .with({ level: 'info' })
      .action(ToastAction.make('announcements.read_more').url('/status'))

    const announcement = await manager.announcements.publish(message)

    assert.equal(announcement.type, 'announcement')
    assert.equal(msecsOf(announcement.id), T0)
    assert.isNull(announcement.audience)
    assert.isNull(announcement.tenantId)
    assert.isNull(announcement.uniqueKey)
    assert.isNull(announcement.expiresAt)
    assert.equal(announcement.category, 'product')
    assert.deepEqual(announcement.data, message.toData())
    assert.equal(announcement.createdAt.toMillis(), T0)

    const stored = await rows()
    assert.lengthOf(stored, 1)
    assert.equal(stored[0].id, announcement.id)
    assert.equal(stored[0].type, 'announcement')
    assert.equal(stored[0].category, 'product')
    const data = typeof stored[0].data === 'string' ? JSON.parse(stored[0].data) : stored[0].data
    assert.deepEqual(data, message.toData())
    assert.deepEqual(announced, [
      {
        message: { event: 'announcement', id: announcement.id, action: 'published' },
        tenantId: null,
      },
    ])
  })

  test('stores the audience as name:params, the tenant as a string and the expiry', async ({
    assert,
  }) => {
    const { manager, announced } = await setup()
    const expiresAt = new Date(T0 + 3 * 86_400_000)
    const announcement = await manager.announcements.publish(InboxMessage.make('hello'), {
      audience: ['role', 'admin', 'owner'],
      // Final review B, m-11: `tenantId`, as everywhere else in the package.
      tenantId: 42,
      expiresAt,
      key: 'maintenance-2027-03',
    })
    assert.equal(announcement.audience, 'role:admin,owner')
    assert.equal(announcement.tenantId, '42')
    assert.equal(announcement.uniqueKey, 'maintenance-2027-03')
    assert.equal(announcement.expiresAt!.toMillis(), expiresAt.getTime())
    assert.deepEqual(announced[0].tenantId, '42')

    const named = await manager.announcements.publish(InboxMessage.make('hello'), {
      audience: 'staff',
    })
    assert.equal(named.audience, 'staff')
    const bare = await manager.announcements.publish(InboxMessage.make('hello'), {
      audience: ['staff'],
    })
    assert.equal(bare.audience, 'staff')
  })

  test('refuses {$self}, naming the method')
    .with([
      { method: 'key()', build: (m: InboxMessage) => m.key('k') },
      { method: 'once()', build: (m: InboxMessage) => m.once('o') },
      { method: 'group()', build: (m: InboxMessage) => m.group('g') },
      { method: 'collapse()', build: (m: InboxMessage) => m.group('g').collapse(5) },
      { method: 'unlessReadWithin()', build: (m: InboxMessage) => m.unlessReadWithin(5, ['mail']) },
      { method: 'push()', build: (m: InboxMessage) => m.push() },
      { method: 'toast()', build: (m: InboxMessage) => m.toast('success') },
      { method: 'quiet()', build: (m: InboxMessage) => m.quiet() },
      { method: 'mention()', build: (m: InboxMessage) => m.mention() },
      {
        method: 'result()',
        build: (m: InboxMessage) => m.action(ToastAction.make('ok').post('/x').result('done')),
      },
      { method: 'actor()', build: (m: InboxMessage) => m.actor({ name: 'Sophie' }) },
      { method: 'type()', build: (m: InboxMessage) => m.type('custom') },
      { method: 'from()', build: (m: InboxMessage) => m.from(new (class Note {})()) },
    ])
    .run(async ({ assert }, { method, build }) => {
      const { manager, rows, announced } = await setup()
      const message = InboxMessage.make('hello')
      build(message)
      const error = await thrown(() => manager.announcements.publish(message))
      assert.equal(error.code, 'E_INBOX_INVALID_MESSAGE')
      assert.include(error.message, method)
      assert.lengthOf(await rows(), 0)
      assert.lengthOf(announced, 0)
    })

  test('refuses an expiry in the past, exactly now, or not a valid date', async ({ assert }) => {
    const { manager, rows } = await setup()
    for (const expiresAt of [
      new Date(T0 - 1),
      new Date(T0),
      new Date(Number.NaN),
      '2030-01-01' as unknown as Date,
    ]) {
      const error = await thrown(() =>
        manager.announcements.publish(InboxMessage.make('hello'), { expiresAt })
      )
      assert.equal(error.code, 'E_INBOX_INVALID_MESSAGE')
      assert.include(error.message, 'expiresAt')
    }
    assert.lengthOf(await rows(), 0)
    // 1 ms ahead is accepted.
    await manager.announcements.publish(InboxMessage.make('hello'), {
      expiresAt: new Date(T0 + 1),
    })
    assert.lengthOf(await rows(), 1)
  })

  // Task 6 review m-10. Fails if an end past the year 9999 reaches the
  // database: a DATETIME refuses it there with a raw driver error.
  test('refuses an end after the year 9999, on publish and update', async ({ assert }) => {
    const { manager, rows } = await setup()
    const far = new Date(Date.UTC(10_000, 0, 2))
    const error = await thrown(() =>
      manager.announcements.publish(InboxMessage.make('hello'), { expiresAt: far })
    )
    assert.equal(error.code, 'E_INBOX_INVALID_MESSAGE')
    assert.include(error.message, 'year 9999')
    assert.lengthOf(await rows(), 0)
    const published = await manager.announcements.publish(InboxMessage.make('hello'))
    const edit = await thrown(() =>
      manager.announcements.update(published.id, null, { expiresAt: far })
    )
    assert.equal(edit.code, 'E_INBOX_INVALID_MESSAGE')
    // The last day of 9999 (in UTC) is kept, as written.
    const last = new Date(Date.UTC(9999, 11, 30))
    const edited = await manager.announcements.update(published.id, null, { expiresAt: last })
    assert.equal(edited!.expiresAt!.toMillis(), last.getTime())
  })

  test('refuses an unknown audience, a parameter with a comma and an audience over 255', async ({
    assert,
  }) => {
    const { manager, rows } = await setup()
    const publish = (audience: any) =>
      thrown(() => manager.announcements.publish(InboxMessage.make('hello'), { audience }))

    const unknown = await publish(['admins'])
    assert.equal(unknown.code, 'E_INBOX_UNKNOWN_AUDIENCE')
    assert.include(unknown.message, '"admins"')
    // Not an own key of the config's object.
    const inherited = await publish('toString')
    assert.equal(inherited.code, 'E_INBOX_UNKNOWN_AUDIENCE')
    // A string is the name: its colon is not a parameter list.
    const colon = await publish('role:admin')
    assert.equal(colon.code, 'E_INBOX_UNKNOWN_AUDIENCE')

    const comma = await publish(['role', 'admin,owner'])
    assert.equal(comma.code, 'E_INBOX_INVALID_MESSAGE')
    assert.include(comma.message, ',')

    const notString = await publish(['role', 7])
    assert.equal(notString.code, 'E_INBOX_INVALID_MESSAGE')

    const long = await publish(['role', 'x'.repeat(251)])
    assert.equal(long.code, 'E_INBOX_INVALID_MESSAGE')
    assert.include(long.message, '255')
    assert.lengthOf(await rows(), 0)

    // 255 exactly fits: 'role:' and 250 characters.
    await manager.announcements.publish(InboxMessage.make('hello'), {
      audience: ['role', 'x'.repeat(250)],
    })
    assert.lengthOf(await rows(), 1)
  })

  test('refuses a key, a category or a tenant longer than its column', async ({ assert }) => {
    const { manager, rows } = await setup()
    const key = await thrown(() =>
      manager.announcements.publish(InboxMessage.make('hello'), { key: 'k'.repeat(256) })
    )
    assert.equal(key.code, 'E_INBOX_FIELD_TOO_LONG')
    assert.include(key.message, '"key"')
    const category = await thrown(() =>
      manager.announcements.publish(InboxMessage.make('hello').category('c'.repeat(256)))
    )
    assert.equal(category.code, 'E_INBOX_FIELD_TOO_LONG')
    assert.include(category.message, '"category"')
    const tenant = await thrown(() =>
      manager.announcements.publish(InboxMessage.make('hello'), { tenantId: 't'.repeat(101) })
    )
    assert.equal(tenant.code, 'E_INBOX_FIELD_TOO_LONG')
    assert.include(tenant.message, '"tenantId"')
    const empty = await thrown(() =>
      manager.announcements.publish(InboxMessage.make('hello'), { tenantId: '' })
    )
    assert.equal(empty.code, 'E_INBOX_INVALID_MESSAGE')
    assert.lengthOf(await rows(), 0)
  })

  // Final review A, m-4. Fails if an empty key (an optional form field
  // posted as '') is stored: every later publish with it would answer the
  // first one, silently.
  test('refuses an empty or blank key, writing nothing', async ({ assert }) => {
    const { manager, rows, announced } = await setup()
    for (const key of ['', '   ', '\t']) {
      const error = await thrown(() =>
        manager.announcements.publish(InboxMessage.make('hello'), { key })
      )
      assert.equal(error.code, 'E_INBOX_INVALID_MESSAGE', JSON.stringify(key))
      assert.include(error.message, 'key')
    }
    assert.lengthOf(await rows(), 0)
    assert.lengthOf(announced, 0)
  })

  // Final re-review m-4. Fails if an option the method does not know is
  // ignored: a leftover `tenant:` (spread from a form, or JavaScript)
  // published to every tenant, and an edit's `key:` was dropped silently.
  test('refuses an option it does not know, naming it, writing nothing', async ({ assert }) => {
    const { manager, rows, announced } = await setup()
    const options = { tenant: 'org-9' } as Record<string, unknown>
    const published = await thrown(() =>
      manager.announcements.publish(InboxMessage.make('hello'), options as never)
    )
    assert.equal(published.code, 'E_INBOX_INVALID_MESSAGE')
    assert.include(published.message, '"tenant"')
    assert.include(published.message, 'tenantId')
    assert.lengthOf(await rows(), 0)

    const stored = await manager.announcements.publish(InboxMessage.make('hello'))
    for (const extra of [{ tenant: 'org-9' }, { key: 'k' }, { expires: null }]) {
      const edited = await thrown(() =>
        manager.announcements.update(stored.id, InboxMessage.make('edited'), extra as never)
      )
      assert.equal(edited.code, 'E_INBOX_INVALID_MESSAGE')
      assert.include(edited.message, `"${Object.keys(extra)[0]}"`)
    }
    const [row] = await rows()
    assert.isNull(row.tenant_id)
    const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data
    assert.equal(data.title, 'hello')
    assert.lengthOf(announced, 1)
  })

  test('a repeated key answers the stored announcement without writing or announcing', async ({
    assert,
  }) => {
    const { manager, rows, announced, setNow } = await setup()
    const first = await manager.announcements.publish(InboxMessage.make('first'), { key: 'k' })
    setNow(T0 + 5000)
    const second = await manager.announcements.publish(InboxMessage.make('second'), { key: 'k' })
    assert.equal(second.id, first.id)
    assert.equal(second.data.title, 'first')
    assert.lengthOf(await rows(), 1)
    assert.lengthOf(announced, 1)
  })

  // Task 0 review M-1: the key is global across tenants, so a loop that
  // publishes one key per tenant fails loudly instead of handing tenant B
  // the announcement of tenant A.
  test('a key already used in another tenant (or for every tenant) throws', async ({ assert }) => {
    const { manager, rows, announced } = await setup()
    await manager.announcements.publish(InboxMessage.make('a'), { key: 'k', tenantId: 'org-a' })
    await manager.announcements.publish(InboxMessage.make('all'), { key: 'all' })
    for (const [key, tenant] of [
      ['k', 'org-b'],
      ['k', null],
      ['all', 'org-a'],
    ] as const) {
      const error = await thrown(() =>
        manager.announcements.publish(InboxMessage.make('b'), { key, tenantId: tenant })
      )
      assert.equal(error.code, 'E_INBOX_INVALID_MESSAGE')
      assert.include(error.message, `"${key}"`)
      assert.include(error.message, 'tenant')
      assert.notInclude(error.message, 'org-a')
    }
    // The same tenant, even given as a number, is the same publication.
    await manager.announcements.publish(InboxMessage.make('n'), { key: 'n', tenantId: 42 })
    const again = await manager.announcements.publish(InboxMessage.make('n'), {
      key: 'n',
      tenantId: '42',
    })
    assert.equal(again.tenantId, '42')
    assert.lengthOf(await rows(), 3)
    assert.lengthOf(announced, 3)
  })

  test('a repeated key in a transaction answers the stored announcement too', async ({
    assert,
  }) => {
    const { db, manager, rows, announced } = await setup()
    const first = await manager.announcements.publish(InboxMessage.make('first'), { key: 'k' })
    const trx = await db.transaction()
    const second = await manager.announcements.publish(
      InboxMessage.make('second').useTransaction(trx),
      { key: 'k' }
    )
    await trx.commit()
    assert.equal(second.id, first.id)
    assert.lengthOf(await rows(), 1)
    assert.lengthOf(announced, 1)
  })

  // Task 1 review m-1: the unique index settles two publishes of one key at once.
  test('two publishes of one key at once store one row and announce it once', async ({
    assert,
  }) => {
    const { manager, rows, announced } = await setup()
    const [a, b] = await Promise.all([
      manager.announcements.publish(InboxMessage.make('a'), { key: 'k' }),
      manager.announcements.publish(InboxMessage.make('b'), { key: 'k' }),
    ])
    assert.equal(a.id, b.id)
    assert.lengthOf(await rows(), 1)
    assert.lengthOf(announced, 1)
  })

  // Task 1 review m-2: in an app's transaction whose snapshot predates the other publish
  // (MySQL's REPEATABLE READ), the key's row is read with a lock, so it is seen.
  test('a key published elsewhere after the transaction read is answered, not a 500', async ({
    assert,
  }) => {
    const { db, manager, rows, announced } = await setup()
    const trx = await db.transaction()
    try {
      // Fixes the transaction's snapshot (InnoDB takes it at the first read).
      await trx.from('inbox_announcements').select('id')
      const first = await manager.announcements.publish(InboxMessage.make('first'), { key: 'k' })
      const second = await manager.announcements.publish(
        InboxMessage.make('second').useTransaction(trx),
        { key: 'k' }
      )
      await trx.commit()
      assert.equal(second.id, first.id)
    } finally {
      if (!trx.isCompleted) await trx.rollback()
    }
    assert.lengthOf(await rows(), 1)
    assert.lengthOf(announced, 1)
  }).skip(DIALECT === 'sqlite', 'SQLite has one writer: the publish outside would wait on it')

  test('useTransaction: a rollback leaves no row and announces nothing', async ({ assert }) => {
    const { db, manager, rows, announced } = await setup()
    const trx = await db.transaction()
    await manager.announcements.publish(InboxMessage.make('hello').useTransaction(trx))
    assert.lengthOf(announced, 0)
    await trx.rollback()
    assert.lengthOf(await rows(), 0)
    assert.lengthOf(announced, 0)
  })

  test('useTransaction: announced only once committed', async ({ assert }) => {
    const { db, manager, rows, announced } = await setup()
    const trx = await db.transaction()
    const announcement = await manager.announcements.publish(
      InboxMessage.make('hello').useTransaction(trx)
    )
    assert.lengthOf(announced, 0)
    await trx.commit()
    assert.lengthOf(await rows(), 1)
    assert.deepEqual(
      announced.map((entry) => entry.message),
      [{ event: 'announcement', id: announcement.id, action: 'published' }]
    )
  })

  // Task 2 review m-10. Fails if the key read that finds nothing (the key's
  // row committed after the transaction's snapshot) throws an error an app
  // can only match by its text: it must carry a code to retry on.
  test('a key taken by a row the read cannot see throws E_INBOX_ANNOUNCEMENT_KEY_BUSY', async ({
    assert,
  }) => {
    const { manager, announced } = await setup()
    const query = InboxAnnouncement.query
    InboxAnnouncement.query = function (this: typeof InboxAnnouncement, ...args: any[]) {
      const built = (query as any).apply(this, args)
      built.first = async () => null
      return built
    } as typeof query
    let error: { code?: string; message: string }
    try {
      error = await thrown(() =>
        manager.announcements.publish(InboxMessage.make('hello'), { key: 'k' })
      )
    } finally {
      InboxAnnouncement.query = query
    }
    assert.instanceOf(error, E_INBOX_ANNOUNCEMENT_KEY_BUSY)
    assert.equal(error.code, 'E_INBOX_ANNOUNCEMENT_KEY_BUSY')
    assert.include(error.message, '"k"')
    assert.lengthOf(announced, 0)
  })

  test('an announcer that throws does not fail the publish', async ({ assert }) => {
    const { app, manager, rows } = await setup()
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error
    manager.announcements.useAnnouncer(() => {
      throw new Error('boom')
    })
    await manager.announcements.publish(InboxMessage.make('hello'))
    assert.lengthOf(await rows(), 1)
    assert.lengthOf(logged, 1)
  })
})

test.group('announcements | update, withdraw, find', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('update keeps the id and the states and moves updated_at', async ({ assert }) => {
    const { manager, states, addState, announced, setNow } = await setup()
    const published = await manager.announcements.publish(InboxMessage.make('first'), {
      audience: ['role', 'admin'],
      tenantId: 'org-9',
    })
    await addState(published.id, me, new Date(T0))
    setNow(T0 + 60_000)
    const updated = await manager.announcements.update(
      published.id,
      InboxMessage.make('second').category('billing')
    )
    assert.isNotNull(updated)
    assert.equal(updated!.id, published.id)
    assert.equal(updated!.data.title, 'second')
    assert.equal(updated!.category, 'billing')
    // Absent options keep what the announcement had.
    assert.equal(updated!.audience, 'role:admin')
    assert.equal(updated!.tenantId, 'org-9')
    assert.equal(updated!.createdAt.toMillis(), T0)
    assert.equal(updated!.updatedAt.toMillis(), T0 + 60_000)
    assert.lengthOf(await states(), 1)
    assert.deepEqual(announced.at(-1), {
      message: { event: 'announcement', id: published.id, action: 'updated' },
      tenantId: 'org-9',
    })
  })

  test('update replaces the options it is given, by id and by key', async ({ assert }) => {
    const { manager, setNow } = await setup()
    const published = await manager.announcements.publish(InboxMessage.make('first'), {
      audience: ['role', 'admin'],
      tenantId: 'org-9',
      expiresAt: new Date(T0 + 86_400_000),
      key: 'k',
    })
    setNow(T0 + 1000)
    const byKey = await manager.announcements.update('k', null, {
      audience: null,
      tenantId: null,
      expiresAt: null,
    })
    assert.equal(byKey!.id, published.id)
    assert.equal(byKey!.data.title, 'first')
    assert.isNull(byKey!.audience)
    assert.isNull(byKey!.tenantId)
    assert.isNull(byKey!.expiresAt)
    assert.equal(byKey!.uniqueKey, 'k')

    const byId = await manager.announcements.update(published.id, null, {
      audience: 'staff',
      expiresAt: new Date(T0 + 7200_000),
    })
    assert.equal(byId!.audience, 'staff')
    assert.equal(byId!.expiresAt!.toMillis(), T0 + 7200_000)
  })

  // Task 1 review I-1: an option passed as `undefined` (an optional form field) keeps the
  // stored value; only `null` clears it, so an edit never widens who sees it by accident.
  test('update keeps {$self} when it is passed as undefined')
    .with(['audience', 'tenantId', 'expiresAt'] as const)
    .run(async ({ assert }, option) => {
      const { manager, setNow } = await setup()
      const published = await manager.announcements.publish(InboxMessage.make('first'), {
        audience: ['role', 'admin'],
        tenantId: 'org-9',
        expiresAt: new Date(T0 + 86_400_000),
      })
      setNow(T0 + 1000)
      const edited = await manager.announcements.update(published.id, InboxMessage.make('text'), {
        [option]: undefined,
      })
      assert.equal(edited!.data.title, 'text')
      assert.equal(edited!.audience, 'role:admin')
      assert.equal(edited!.tenantId, 'org-9')
      assert.equal(edited!.expiresAt!.toMillis(), T0 + 86_400_000)
    })

  test('update validates as publish does and answers null when nothing is found', async ({
    assert,
  }) => {
    const { manager, rows } = await setup()
    const published = await manager.announcements.publish(InboxMessage.make('first'))
    assert.isNull(await manager.announcements.update('missing', InboxMessage.make('x')))
    const refused = await thrown(() =>
      manager.announcements.update(published.id, InboxMessage.make('x').key('k'))
    )
    assert.equal(refused.code, 'E_INBOX_INVALID_MESSAGE')
    const past = await thrown(() =>
      manager.announcements.update(published.id, null, { expiresAt: new Date(T0) })
    )
    assert.equal(past.code, 'E_INBOX_INVALID_MESSAGE')
    const unknown = await thrown(() =>
      manager.announcements.update(published.id, null, { audience: 'admins' })
    )
    assert.equal(unknown.code, 'E_INBOX_UNKNOWN_AUDIENCE')
    const [row] = await rows()
    const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data
    assert.equal(data.title, 'first')
  })

  test('update in a transaction that rolls back changes nothing and announces nothing', async ({
    assert,
  }) => {
    const { db, manager, rows, announced } = await setup()
    const published = await manager.announcements.publish(InboxMessage.make('first'))
    const trx = await db.transaction()
    await manager.announcements.update(published.id, InboxMessage.make('x').useTransaction(trx))
    await trx.rollback()
    const [row] = await rows()
    const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data
    assert.equal(data.title, 'first')
    assert.lengthOf(announced, 1)
  })

  // Fails if withdraw leaves the states to the foreign key's cascade: on
  // SQLite the pragma is turned off here, as an app on the `sqlite3` driver
  // runs (better-sqlite3, this suite's driver, turns it on).
  test('withdraw deletes the states, then the announcement, by id and by key', async ({
    assert,
  }) => {
    const { db, manager, rows, states, addState, announced } = await setup()
    if (DIALECT === 'sqlite') await db.rawQuery('PRAGMA foreign_keys = OFF')
    const one = await manager.announcements.publish(InboxMessage.make('one'), { tenantId: 'org-9' })
    const two = await manager.announcements.publish(InboxMessage.make('two'), { key: 'two' })
    await addState(one.id, me, new Date(T0))
    await addState(one.id, { type: 'users', id: '2', tenantId: null }, null)
    await addState(two.id, me, null)

    assert.isTrue(await manager.announcements.withdraw(one.id))
    const left = await rows()
    assert.deepEqual(
      left.map((row) => row.id),
      [two.id]
    )
    const leftStates = await states()
    assert.deepEqual(
      leftStates.map((row) => row.announcement_id),
      [two.id]
    )
    assert.deepEqual(announced.at(-1), {
      message: { event: 'announcement', id: one.id, action: 'withdrawn' },
      tenantId: 'org-9',
    })

    assert.isTrue(await manager.announcements.withdraw('two'))
    assert.lengthOf(await rows(), 0)
    assert.lengthOf(await states(), 0)

    const count = announced.length
    assert.isFalse(await manager.announcements.withdraw('two'))
    assert.lengthOf(announced, count)
  })

  // Task 4's note for Task 6. Fails if withdraw locks a read by the key
  // (or by an id that is not there): on MySQL a locking read that finds
  // nothing locks the gap, and holds every publish up for the withdrawal.
  // Final review A, m-5. Fails if withdraw deletes every state of an
  // announcement in one statement under the row's lock (500 000 readers:
  // one long delete holding next-key locks), as prune no longer does.
  test('withdraw deletes the states in bounded batches, each after the lock on the row', async ({
    assert,
  }) => {
    const { db, manager, rows, states, addState } = await setup()
    const gone = await manager.announcements.publish(InboxMessage.make('gone'))
    const kept = await manager.announcements.publish(InboxMessage.make('kept'))
    for (const id of ['1', '2', '3', '4', '5']) {
      await addState(gone.id, { type: 'users', id, tenantId: null }, null)
    }
    await addState(kept.id, me, null)
    manager.announcements[INBOX_TEST_HOOKS]().setStateBatch(2)
    const queries: string[] = []
    const listener = (query: { sql: string }) => queries.push(query.sql)
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      assert.isTrue(await manager.announcements.withdraw(gone.id))
    } finally {
      knex.off('query', listener)
    }
    const left = await rows()
    assert.deepEqual(
      left.map((row) => row.id),
      [kept.id]
    )
    const leftStates = await states()
    assert.deepEqual(
      leftStates.map((row) => row.announcement_id),
      [kept.id]
    )
    const deletes = queries.filter((sql) => /^delete from .inbox_announcement_states. /i.test(sql))
    assert.lengthOf(deletes, 3, queries.join('\n'))
    if (DIALECT === 'sqlite') return
    let locked = false
    for (const sql of queries) {
      if (/from .inbox_announcements. .*for update/i.test(sql)) locked = true
      if (/^delete from .inbox_announcement_states. /i.test(sql)) {
        assert.isTrue(locked, queries.join('\n'))
        locked = false
      }
    }
  })

  // Final re-review I-1. Fails if the batches delete states while the
  // announcement is still live: a person whose state went sees it again,
  // unread (archived and removed undone), and for good when the withdrawal
  // stops midway; or if the half-withdrawn one is still found, edited back
  // to life, holds its key or is never told withdrawn.
  test('a withdrawal interrupted after its first batch shows it to nobody; prune removes the rest', async ({
    assert,
  }) => {
    const { manager, rows, states, addState, announced } = await setup()
    const gone = await manager.announcements.publish(InboxMessage.make('gone'), { key: 'gone' })
    const people = ['1', '2', '3', '4', '5'].map((id) => ({ type: 'users', id, tenantId: null }))
    for (const who of people) await addState(gone.id, who, new Date(T0))
    const hooks = manager.announcements[INBOX_TEST_HOOKS]()
    hooks.setStateBatch(2)
    hooks.setAfterStateBatch(async () => {
      throw new Error('interrupted')
    })
    await assert.rejects(() => manager.announcements.withdraw(gone.id), 'interrupted')
    hooks.setAfterStateBatch(null)
    assert.lengthOf(await states(), 3)

    for (const who of people) {
      assert.lengthOf(await manager.announcements.visibleTo(who), 0, `seen by ${who.id}`)
    }
    assert.deepEqual(announced.at(-1), {
      message: { event: 'announcement', id: gone.id, action: 'withdrawn' },
      tenantId: null,
    })
    assert.isNull(await manager.announcements.find(gone.id))
    assert.isNull(await manager.announcements.find('gone'))
    assert.isNull(
      await manager.announcements.update(gone.id, InboxMessage.make('back'), {
        expiresAt: new Date(T0 + 86_400_000),
      })
    )
    for (const who of people) assert.lengthOf(await manager.announcements.visibleTo(who), 0)
    assert.isFalse(await manager.announcements.withdraw(gone.id))
    const again = await manager.announcements.publish(InboxMessage.make('again'), { key: 'gone' })
    assert.notEqual(again.id, gone.id)

    // Final re-review 2, m-4: told once, and the prune that finishes it
    // tells nothing.
    const told = () =>
      announced.filter(
        (entry) => entry.message.id === gone.id && entry.message.action === 'withdrawn'
      )
    assert.lengthOf(told(), 1)

    assert.equal(await manager.announcements.prune(), 1)
    const left = await rows()
    assert.deepEqual(
      left.map((row) => row.id),
      [again.id]
    )
    assert.lengthOf(await states(), 0)
    assert.lengthOf(told(), 1)
  })

  // Final re-review 2, m-4. Fails if a withdrawal over several batches of
  // states tells it withdrawn more than once (or not at all), or if a
  // later prune tells it again.
  test('a withdrawal over three batches is told once; a later prune tells nothing', async ({
    assert,
  }) => {
    const { manager, rows, states, addState, announced } = await setup()
    const gone = await manager.announcements.publish(InboxMessage.make('gone'))
    for (const id of ['1', '2', '3', '4', '5']) {
      await addState(gone.id, { type: 'users', id, tenantId: null }, null)
    }
    manager.announcements[INBOX_TEST_HOOKS]().setStateBatch(2)
    assert.isTrue(await manager.announcements.withdraw(gone.id))
    assert.lengthOf(await rows(), 0)
    assert.lengthOf(await states(), 0)
    const told = () => announced.filter((entry) => entry.message.action === 'withdrawn')
    assert.deepEqual(told(), [
      { message: { event: 'announcement', id: gone.id, action: 'withdrawn' }, tenantId: null },
    ])
    await manager.announcements.prune()
    assert.lengthOf(told(), 1)
  })

  test('withdraw by key locks the row found, by its id only', async ({ assert }) => {
    const { db, manager } = await setup()
    const keyed = await manager.announcements.publish(InboxMessage.make('keyed'), { key: 'k' })
    const locking: unknown[][] = []
    const listener = (query: { sql: string; bindings?: unknown[] }) => {
      if (/for update/i.test(query.sql)) locking.push(query.bindings ?? [])
    }
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      assert.isTrue(await manager.announcements.withdraw('k'))
      assert.isFalse(await manager.announcements.withdraw('missing'))
    } finally {
      knex.off('query', listener)
    }
    assert.isAbove(locking.length, 0)
    for (const bindings of locking) assert.include(bindings, keyed.id)
    for (const bindings of locking) assert.notInclude(bindings, 'k')
  }).skip(DIALECT === 'sqlite', 'SQLite has no row locks')

  test('find looks up the id first, then the key', async ({ assert }) => {
    const { manager } = await setup()
    const keyed = await manager.announcements.publish(InboxMessage.make('keyed'), { key: 'k' })
    // A key that is another announcement's id: the id wins.
    const other = await manager.announcements.publish(InboxMessage.make('other'), {
      key: keyed.id,
    })
    assert.equal((await manager.announcements.find(keyed.id))!.id, keyed.id)
    assert.equal((await manager.announcements.find('k'))!.id, keyed.id)
    assert.equal((await manager.announcements.find(other.id))!.id, other.id)
    assert.isNull(await manager.announcements.find('missing'))
  })

  test('with announcements off, writes throw E_INBOX_ANNOUNCEMENTS_OFF and find answers null', async ({
    assert,
  }) => {
    const { manager } = await setup({})
    for (const write of [
      () => manager.announcements.publish(InboxMessage.make('x')),
      () => manager.announcements.update('x', null),
      () => manager.announcements.withdraw('x'),
    ]) {
      const error = await thrown(write)
      assert.instanceOf(error, E_INBOX_ANNOUNCEMENTS_OFF)
      assert.equal(error.code, 'E_INBOX_ANNOUNCEMENTS_OFF')
    }
    assert.isNull(await manager.announcements.find('x'))
  })
})
