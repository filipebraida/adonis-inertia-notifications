import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { DIALECT, replicaBehind, setupApp, teardownApp } from '../helpers.js'

/**
 * The routes that read announcements (Stage 7, Task 2): the list and
 * `GET /:id`, which finds an announcement the person sees and says
 * whether its alerts are quiet now (decision 6), after the reference's
 * `REF/src/Concerns/ReadsInboxWithSummary.php:59-61`.
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const PREFIX = '/_notifications'
const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** A Wednesday, 10:00 UTC: within the default hours (07:00-22:00). */
const WEDNESDAY_10 = Date.parse('2027-01-13T10:00:00Z')

const admins = new Set<string>()

const CONFIG: InboxConfig = {
  categories: { comments: { label: 'Comments' } },
  preferences: { channels: { mail: { label: 'Email' } } },
  pause: {},
  notificationHours: {},
  announcements: { audiences: { admins: (owner) => admins.has(owner.id) } },
}

async function fakeAuth(ctx: HttpContext, next: NextFn) {
  const id = ctx.request.header('x-user-id')
  ;(ctx as any).auth = { user: id ? { id: Number(id) } : null }
  return next()
}

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

async function setup(inbox: InboxConfig = CONFIG, opts: { realClock?: boolean } = {}) {
  admins.clear()
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  manager.resolveContextUsing((ctx) => ctx.request.header('x-tenant') ?? null)
  // `realClock`: a day back, where notifications can be imported at it.
  let now = opts.realClock ? Date.now() - 24 * HOUR : WEDNESDAY_10
  manager[INBOX_TEST_HOOKS]().setClock(() => now)
  const router = await app.container.make('router')
  router.notifications({ middleware: [fakeAuth] })
  const server = await app.container.make('server')
  server.use([() => import('@adonisjs/core/bodyparser_middleware')])
  await server.boot()
  const httpServer = createServer(server.handle.bind(server))
  servers.push(httpServer)
  const request = supertest(httpServer)
  const get = (url: string, tenant?: string) => {
    const r = request.get(PREFIX + url).set('x-user-id', '1')
    return tenant ? r.set('x-tenant', tenant) : r
  }

  /** Turns the person's hours on (the default 07:00-22:00), as a save would. */
  async function hoursOn() {
    const stamp = sqlDateTime(db.connection(), new Date(now))
    await db.table('inbox_preferences').insert({
      notifiable_type: 'users',
      notifiable_id: '1',
      tenant_id: '',
      category: '*',
      channel: '*',
      enabled: null,
      settings: JSON.stringify({ notification_hours: { enabled: true } }),
      created_at: stamp,
      updated_at: stamp,
    })
  }

  const publish = async (
    title: string,
    options?: Parameters<typeof manager.announcements.publish>[1]
  ) => {
    now += 1
    return await manager.announcements.publish(InboxMessage.make(title), options).then((r) => r.id)
  }
  /**
   * A notification at the clock: imported with the realClock (its id then
   * follows the clock as an announcement's does), stored otherwise.
   */
  let source = 0
  const notify = async (title: string) => {
    now += 1
    const message = InboxMessage.make(title).type('test')
    const row = opts.realClock
      ? await manager.import(me, message, { sourceId: `s${source++}`, sentAt: new Date(now) })
      : await manager.store(me, message)
    return row!.id
  }
  const post = (url: string, body: object = {}, tenant?: string) => {
    const r = request
      .post(PREFIX + url)
      .set('x-user-id', '1')
      .send(body)
    return tenant ? r.set('x-tenant', tenant) : r
  }
  /** My state rows. */
  const states = () =>
    db.from('inbox_announcement_states').where('notifiable_id', '1').orderBy('announcement_id')
  return {
    app,
    db,
    manager,
    get,
    post,
    states,
    publish,
    notify,
    hoursOn,
    setNow: (time: number) => {
      now = time
    },
  }
}

test.group('HTTP | announcements', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('GET / lists the announcement in its place, serialized, and counts it', async ({
    assert,
  }) => {
    const { get, publish, notify } = await setup(CONFIG, { realClock: true })
    const n1 = await notify('n1')
    const a = await publish('welcome')
    const n2 = await notify('n2')

    const res = await get('/?per_page=2')
    assert.equal(res.status, 200)
    assert.deepEqual(
      res.body.items.map((item: { id: string }) => item.id),
      [n2, a]
    )
    const [notification, announcement] = res.body.items
    assert.include(announcement, {
      id: a,
      type: 'announcement',
      title: 'welcome',
      announcement: true,
      expiresAt: null,
      group: null,
      tag: a,
    })
    assert.include(notification, { announcement: false, expiresAt: null })
    assert.equal(res.body.nextCursor, a)
    // Imported notifications are unread.
    assert.equal(res.body.counts.unread, 3)

    const next = await get(`/?per_page=2&cursor=${a}`)
    assert.deepEqual(
      next.body.items.map((item: { id: string }) => item.id),
      [n1]
    )
  })

  test('GET /:id finds an announcement the person sees, with the counts', async ({ assert }) => {
    const { get, publish } = await setup()
    const a = await publish('welcome')
    const res = await get(`/${a}`)
    assert.equal(res.status, 200)
    assert.equal(res.body.item.id, a)
    assert.isTrue(res.body.item.announcement)
    assert.equal(res.body.counts.unread, 1)
    assert.notProperty(res.body, 'quiet')
  })

  test('GET /:id is a 404 outside the audience, in another tenant, expired and withdrawn', async ({
    assert,
  }) => {
    const { get, publish, manager, setNow } = await setup()
    const forAdmins = await publish('admins', { audience: 'admins' })
    const inA = await publish('in a', { tenantId: 'org-a' })
    const end = WEDNESDAY_10 + HOUR
    const expiring = await publish('expiring', { expiresAt: new Date(end) })
    const withdrawn = await publish('withdrawn')

    assert.equal(await get(`/${forAdmins}`).then((r) => r.status), 404)
    admins.add('1')
    assert.equal(await get(`/${forAdmins}`).then((r) => r.status), 200)
    assert.equal(await get(`/${inA}`).then((r) => r.status), 404)
    assert.equal(await get(`/${inA}`, 'org-b').then((r) => r.status), 404)
    assert.equal(await get(`/${inA}`, 'org-a').then((r) => r.status), 200)
    assert.equal(await get(`/${expiring}`).then((r) => r.status), 200)
    await manager.announcements.withdraw(withdrawn)
    assert.equal(await get(`/${withdrawn}`).then((r) => r.status), 404)
    setNow(end)
    assert.equal(await get(`/${expiring}`).then((r) => r.status), 404)
  })

  test('GET /:id says quiet for an announcement while paused, not for a notification', async ({
    assert,
  }) => {
    const { get, publish, notify, manager } = await setup()
    const a = await publish('welcome')
    const n = await notify('n')
    await manager.pause(me, new Date(WEDNESDAY_10 + HOUR))
    const res = await get(`/${a}`)
    assert.equal(res.status, 200)
    assert.isTrue(res.body.quiet)
    assert.notProperty(await get(`/${n}`).then((r) => r.body), 'quiet')
    await manager.resume(me)
    assert.notProperty(await get(`/${a}`).then((r) => r.body), 'quiet')
  })

  test('GET /:id says quiet for an announcement outside the hours, and not within them', async ({
    assert,
  }) => {
    const { get, publish, hoursOn, setNow } = await setup()
    const a = await publish('welcome')
    await hoursOn()
    assert.notProperty(await get(`/${a}`).then((r) => r.body), 'quiet')
    setNow(Date.parse('2027-01-13T23:30:00Z'))
    assert.isTrue(await get(`/${a}`).then((r) => r.body.quiet))
  })

  test('with announcements off, the items carry no announcement keys', async ({ assert }) => {
    const { get, notify } = await setup({ ...CONFIG, announcements: undefined })
    const n = await notify('n')
    const list = await get('/')
    assert.notProperty(list.body.items[0], 'announcement')
    assert.notProperty(list.body.items[0], 'expiresAt')
    const one = await get(`/${n}`)
    assert.notProperty(one.body.item, 'announcement')
    assert.notProperty(one.body, 'quiet')
  })
})

/**
 * The routes that act on an announcement (Stage 7, Task 3): each action
 * route takes an announcement id the person sees, writes their state and
 * answers the change like a notification's; complete, mute and unmute
 * answer 404 (decision 8), and so does every route for an announcement
 * they do not see (decision 20). After the reference's
 * `REF/src/Concerns/RunsBatchActions.php:76,123-127`.
 */
test.group('HTTP | acting on announcements', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('each action route changes the announcement for me and answers its id', async ({
    assert,
  }) => {
    const { post, get, publish, states, manager } = await setup()
    const a = await publish('welcome')
    for (const action of ['read', 'unread', 'archive', 'unarchive', 'delete']) {
      const res = await post(`/${a}/${action}`)
      assert.equal(res.status, 200, action)
      assert.deepEqual(res.body.change, { action, ids: [a] }, action)
      assert.property(res.body.counts, 'unread')
    }
    const [row] = await states()
    assert.isNotNull(row.dismissed_at)
    // Removed for me: any later route is a 404, and so is reading it.
    assert.equal(await post(`/${a}/read`).then((r) => r.status), 404)
    assert.equal(await get(`/${a}`).then((r) => r.status), 404)
    // Another person still has it.
    const theirs = await manager.counts({ type: 'users', id: '2', tenantId: null })
    assert.equal(theirs.unread, 1)
  })

  test('an action already in effect answers 200 with no ids', async ({ assert }) => {
    const { post, publish } = await setup()
    const a = await publish('welcome')
    await post(`/${a}/read`)
    const again = await post(`/${a}/read`)
    assert.equal(again.status, 200)
    assert.deepEqual(again.body.change.ids, [])
  })

  // Stage 7, Task 5. Fails if the list sends an ended snooze: the client
  // would hold the announcement as snoozed in the inbox list.
  test('an ended snooze is not sent: the announcement is back, unsnoozed', async ({ assert }) => {
    const { get, post, publish, setNow } = await setup(CONFIG, { realClock: true })
    const a = await publish('welcome')
    // The route wants a time ahead of the real clock; the manager's is a day back.
    const until = new Date(Math.floor((Date.now() + HOUR) / 1000) * 1000)
    const snooze = await post(`/${a}/snooze`, { until: until.toISOString() })
    assert.equal(snooze.status, 200)
    const snoozed = await get('/?filter=snoozed')
    assert.equal(snoozed.body.items[0].snoozedUntil, until.toISOString())
    setNow(until.getTime() + 1000)
    const back = await get('/')
    assert.deepEqual(
      back.body.items.map((i: { id: string }) => i.id),
      [a]
    )
    assert.isNull(back.body.items[0].snoozedUntil)
    const one = await get(`/${a}`)
    assert.isNull(one.body.item.snoozedUntil)
  })

  test('snooze and unsnooze an announcement', async ({ assert }) => {
    const { post, publish } = await setup(CONFIG, { realClock: true })
    const a = await publish('welcome')
    const until = new Date(Math.floor((Date.now() + HOUR) / 1000) * 1000)
    const res = await post(`/${a}/snooze`, { until: until.toISOString() })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.change, { action: 'snooze', ids: [a], until: until.toISOString() })
    assert.equal(res.body.counts.visible, 0)
    const back = await post(`/${a}/unsnooze`)
    assert.deepEqual(back.body.change, { action: 'unsnooze', ids: [a] })
    assert.equal(back.body.counts.visible, 1)
  })

  test('complete, mute and unmute answer 404 for an announcement', async ({ assert }) => {
    const { post, publish, states } = await setup()
    const a = await publish('welcome', undefined)
    assert.equal(await post(`/${a}/complete`, { action: 0 }).then((r) => r.status), 404)
    assert.equal(await post(`/${a}/mute`).then((r) => r.status), 404)
    assert.equal(await post(`/${a}/unmute`).then((r) => r.status), 404)
    assert.lengthOf(await states(), 0)
  })

  test('a mixed batch and /seen/items change both, in one change', async ({ assert }) => {
    const { post, publish, notify, states } = await setup(CONFIG, { realClock: true })
    const n = await notify('n')
    const a = await publish('a')
    // Imported notifications are seen already.
    const seen = await post('/seen/items', { ids: [n, a] })
    assert.equal(seen.status, 200)
    assert.deepEqual(seen.body.change.ids, [a])
    const read = await post('/batch', { action: 'read', ids: [n, a] })
    assert.sameMembers(read.body.change.ids, [n, a])
    const batch = await post('/batch', { action: 'archive', ids: [n, a] })
    assert.equal(batch.status, 200)
    assert.sameMembers(batch.body.change.ids, [n, a])
    assert.equal(batch.body.counts.visible, 0)
    const [row] = await states()
    assert.isNotNull(row.seen_at)
    assert.isNotNull(row.archived_at)
    const removed = await post('/batch', { action: 'unarchive', ids: [n, a] })
    assert.sameMembers(removed.body.change.ids, [n, a])
  })

  test('mark all reads the announcements too', async ({ assert }) => {
    const { post, publish, notify } = await setup(CONFIG, { realClock: true })
    const n = await notify('n')
    const a = await publish('a')
    const later = await publish('later')
    const res = await post('/read', { before: a })
    assert.equal(res.status, 200)
    assert.sameMembers(res.body.change.ids, [n, a])
    assert.equal(res.body.counts.unread, 1)
    assert.deepEqual(await post('/read').then((r) => r.body.change.ids), [later])
  })

  test('open marks an announcement read for me and redirects to its safe url', async ({
    assert,
  }) => {
    const { get, publish, states, manager } = await setup()
    const a = await manager.announcements
      .publish(InboxMessage.make('welcome').url('/news/1'))
      .then((r) => r.id)
    const opened = await get(`/${a}/open`).redirects(0)
    assert.equal(opened.status, 302)
    assert.equal(opened.headers.location, '/news/1')
    const [row] = await states()
    assert.isNotNull(row.read_at)
    const unsafe = await manager.announcements
      .publish(InboxMessage.make('unsafe').url('javascript:alert(1)'))
      .then((r) => r.id)
    const res = await get(`/${unsafe}/open`).redirects(0)
    assert.equal(res.headers.location, '/')
    const forAdmins = await publish('admins', { audience: 'admins' })
    assert.equal(
      await get(`/${forAdmins}/open`)
        .redirects(0)
        .then((r) => r.status),
      404
    )
  })

  test('an announcement I do not see is a 404 on every route, and nothing is written', async ({
    assert,
  }) => {
    const { post, get, publish, states, manager, setNow } = await setup()
    const forAdmins = await publish('admins', { audience: 'admins' })
    const inA = await publish('in a', { tenantId: 'org-a' })
    const expiring = await publish('expiring', { expiresAt: new Date(WEDNESDAY_10 + HOUR) })
    const withdrawn = await publish('withdrawn')
    await manager.announcements.withdraw(withdrawn)
    setNow(WEDNESDAY_10 + HOUR)
    for (const id of [forAdmins, inA, expiring, withdrawn]) {
      for (const action of ['read', 'unread', 'archive', 'unarchive', 'delete', 'unsnooze']) {
        assert.equal(await post(`/${id}/${action}`).then((r) => r.status), 404, action)
      }
      assert.equal(
        await get(`/${id}/open`)
          .redirects(0)
          .then((r) => r.status),
        404
      )
    }
    assert.equal(await post(`/${inA}/read`, {}, 'org-b').then((r) => r.status), 404)
    const batch = await post('/batch', { action: 'read', ids: [forAdmins, inA, expiring] })
    assert.deepEqual(batch.body.change.ids, [])
    assert.lengthOf(await states(), 0)
  })

  // Carried item (a), through the route: fails with a 500 (foreign key) or a 200 if the write does not see the withdrawal.
  test('an action on an announcement withdrawn after the lookup answers 404', async ({
    assert,
  }) => {
    const { post, publish, states, manager } = await setup()
    const a = await publish('welcome')
    manager[INBOX_TEST_HOOKS]().setAfterLookup(async (ids) => {
      if (ids.includes(a)) await manager.announcements.withdraw(a)
    })
    const res = await post(`/${a}/read`)
    manager[INBOX_TEST_HOOKS]().setAfterLookup(null)
    assert.equal(res.status, 404)
    assert.lengthOf(await states(), 0)
  }).skip(DIALECT === 'sqlite', 'SQLite runs one writer: the withdrawal would wait for the action')
})

test.group('HTTP | acting on announcements (Task 3 review)', (group) => {
  group.each.teardown(async () => {
    for (const server of servers.splice(0)) server.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  /** The SQL `fn` runs on the database, by any client. */
  async function sqlOf(db: Awaited<ReturnType<typeof setup>>['db'], fn: () => Promise<unknown>) {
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

  // m-5. Fails if opening a notification reads the announcements' scope for nothing.
  test('open of a notification reads nothing of the announcements', async ({ assert }) => {
    const { db, get, publish, notify } = await setup()
    await publish('live')
    const n = await notify('n')
    const sql = await sqlOf(db, () => get(`/${n}/open`).redirects(0))
    assert.isAbove(sql.length, 0)
    assert.notInclude(sql.join('\n'), 'inbox_announcement')
  })

  // m-7. Fails if snooze or /seen/items reach an announcement the person does not see.
  test('snooze and /seen/items leave an announcement I do not see alone', async ({ assert }) => {
    const { post, publish, states } = await setup()
    const forAdmins = await publish('admins', { audience: 'admins' })
    const inA = await publish('in a', { tenantId: 'org-a' })
    const until = new Date(WEDNESDAY_10 + HOUR).toISOString()
    for (const id of [forAdmins, inA]) {
      assert.equal(await post(`/${id}/snooze`, { until }).then((r) => r.status), 404)
    }
    const seen = await post('/seen/items', { ids: [forAdmins, inA] })
    assert.equal(seen.status, 200)
    assert.deepEqual(seen.body.change.ids, [])
    assert.lengthOf(await states(), 0)
  })

  // m-7. Fails if two actions at once on the same announcements error out
  // (a duplicate key, a deadlock) or leave more than one state row each.
  test('actions at once on the same announcements: one state row each, no error', async ({
    assert,
  }) => {
    const { manager, publish, states } = await setup()
    const ids = [await publish('a'), await publish('b'), await publish('c')]
    await Promise.all([
      manager.markAll(me, 'read', {}),
      manager.mark(me, ids, 'read'),
      manager.mark(me, ids, 'seen'),
      manager.markAll(me, 'seen', {}),
      manager.mark(me, [ids[1]], 'read'),
    ])
    const rows = await states()
    assert.deepEqual(
      rows.map((row: { announcement_id: string }) => row.announcement_id),
      ids
    )
    for (const row of rows) assert.isNotNull(row.read_at)
  })

  // m-8. Fails if a failing scope read fails an action on a notification.
  // Final re-review m-5: an announcement is then a 503, not a 404 (which
  // the client takes as "gone" and drops), and so is its GET /:id.
  test('a scope read that fails: a notification is still acted on, an announcement is a 503, logged once', async ({
    assert,
  }) => {
    const { app, get, post, publish, notify, manager } = await setup()
    const a = await publish('live')
    const n = await notify('n')
    const logged: unknown[][] = []
    const logger = await app.container.make('logger')
    logger.error = ((...args: unknown[]) => {
      logged.push(args)
    }) as typeof logger.error
    manager.announcements.scopeFor = async () => {
      throw Object.assign(new Error('no such table'), { code: 'ER_NO_SUCH_TABLE' })
    }
    const read = await post(`/${n}/read`)
    assert.equal(read.status, 200)
    assert.deepEqual(read.body.change.ids, [n])
    assert.equal(await post(`/${n}/unread`).then((r) => r.status), 200)
    assert.equal(await post('/seen/items', { ids: [n] }).then((r) => r.status), 200)
    assert.equal(await post(`/${a}/read`).then((r) => r.status), 503)
    assert.equal(await get(`/${a}`).then((r) => r.status), 503)
    const failures = logged.filter(([, text]) => String(text).includes('scope'))
    assert.lengthOf(failures, 1)
    assert.notInclude(JSON.stringify(failures), 'live')
  })

  // Final re-review m-5. Fails if an audience that could not answer (it
  // threw, or timed out) is taken as "not for you": the action and the
  // client's read again answered 404, the row left the lists and "Remove"
  // counted as done though nothing was written. A definite `false` stays
  // a 404.
  test('an audience that failed answers 503 on an action and on GET /:id; a definite no stays 404', async ({
    assert,
  }) => {
    const { get, post, publish, states } = await setup({
      ...CONFIG,
      announcements: {
        audiences: {
          admins: (owner) => admins.has(owner.id),
          broken: () => {
            throw new Error('the team service is down')
          },
          hangs: () => new Promise<boolean>(() => {}),
        },
        audienceTimeout: 20,
      },
    })
    const broken = await publish('broken', { audience: 'broken' })
    const hangs = await publish('hangs', { audience: 'hangs' })
    const forAdmins = await publish('admins', { audience: 'admins' })
    for (const id of [broken, hangs]) {
      assert.equal(await post(`/${id}/read`).then((r) => r.status), 503, id)
      assert.equal(await post(`/${id}/archive`).then((r) => r.status), 503, id)
      assert.equal(await get(`/${id}`).then((r) => r.status), 503, id)
    }
    assert.equal(await post(`/${forAdmins}/read`).then((r) => r.status), 404)
    assert.equal(await get(`/${forAdmins}`).then((r) => r.status), 404)
    assert.equal(
      await post('/01890000-0000-7000-8000-000000000000/read').then((r) => r.status),
      404
    )
    assert.lengthOf(await states(), 0)
  })

  // Final re-review 2, m-2. Fails if an id that is a definite "no" (ended,
  // half withdrawn, removed by the person, its category switched off)
  // answers 503 while its audience fails: only one the person might see is
  // undecided. The client took the 503 as a failure and kept the row.
  test('while an audience fails, an ended, withdrawn, removed or switched-off one stays 404', async ({
    assert,
  }) => {
    const { db, get, post, publish } = await setup({
      categories: CONFIG.categories,
      preferences: { channels: { inbox: { label: 'In the app' } } },
      announcements: {
        audiences: {
          broken: () => {
            throw new Error('the team service is down')
          },
        },
      },
    })
    const live = await publish('live', { audience: 'broken' })
    const ended = await publish('ended', { audience: 'broken' })
    const withdrawn = await publish('withdrawn', { audience: 'broken' })
    const removed = await publish('removed', { audience: 'broken' })
    const off = await publish('off', { audience: 'broken' })
    const stamp = sqlDateTime(db.connection(), new Date(WEDNESDAY_10))
    await db.from('inbox_announcements').where('id', ended).update({ expires_at: WEDNESDAY_10 })
    // A withdrawal stopped midway (`#end`): marked and ended, rows still there.
    await db
      .from('inbox_announcements')
      .where('id', withdrawn)
      .update({ type: 'withdrawn', expires_at: WEDNESDAY_10 })
    await db.table('inbox_announcement_states').insert({
      announcement_id: removed,
      notifiable_type: 'users',
      notifiable_id: '1',
      dismissed_at: stamp,
      state_changed_at: stamp,
    })
    await db.from('inbox_announcements').where('id', off).update({ category: 'comments' })
    await db.table('inbox_preferences').insert({
      notifiable_type: 'users',
      notifiable_id: '1',
      tenant_id: '',
      category: 'comments',
      channel: 'inbox',
      enabled: false,
      settings: null,
      created_at: stamp,
      updated_at: stamp,
    })
    assert.equal(await post(`/${live}/read`).then((r) => r.status), 503)
    assert.equal(await get(`/${live}`).then((r) => r.status), 503)
    for (const id of [ended, withdrawn, removed, off]) {
      assert.equal(await post(`/${id}/read`).then((r) => r.status), 404, id)
      assert.equal(await get(`/${id}`).then((r) => r.status), 404, id)
    }
  })

  // m-9. Fails if an action looks the announcement up on a replica that
  // has not seen it yet: published a moment ago, it would answer 404.
  test('an action reads the scope and the announcement on the primary', async ({ assert }) => {
    const { db, post, publish, states } = await setup()
    const a = await publish('just now')
    const replica = replicaBehind(db, ['inbox_announcements'])
    try {
      const res = await post(`/${a}/read`)
      assert.equal(res.status, 200)
      assert.deepEqual(res.body.change.ids, [a])
      const seen = await post('/seen/items', { ids: [a] })
      assert.equal(seen.status, 200)
    } finally {
      replica.restore()
    }
    const [row] = await states()
    assert.isNotNull(row.read_at)
  })
})

test.group('HTTP | GET /:id right after a write (Task 4 review m-2, m-3)', (group) => {
  group.each.teardown(async () => {
    for (const server of servers.splice(0)) server.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // m-2. Fails if the fetch a realtime message triggers reads the scope or
  // the announcement on a replica that has not replayed the publish yet: the
  // tab would take the 404 as "not for me" and drop it for good.
  test('an announcement is read on the primary', async ({ assert }) => {
    const { db, get, publish } = await setup()
    const a = await publish('just published')
    const replica = replicaBehind(db, ['inbox_announcements'])
    try {
      const res = await get(`/${a}`)
      assert.equal(res.status, 200)
      assert.equal(res.body.item.id, a)
    } finally {
      replica.restore()
    }
  })

  // m-2. Fails if the plain notification path pays a read on the primary.
  test('a notification asks for no write connection', async ({ assert }) => {
    const { db, get, notify, publish } = await setup()
    await publish('live')
    const n = await notify('mine')
    const original = db.connection
    let writes = 0
    ;(db as any).connection = function (name?: string, options?: { mode?: string }) {
      if (options?.mode === 'write') writes++
      return original.call(db, name, options as never)
    }
    try {
      const res = await get(`/${n}`)
      assert.equal(res.status, 200)
      assert.equal(writes, 0)
    } finally {
      delete (db as any).connection
    }
  })

  // m-4. Fails if `open` of an unknown id builds a write client while
  // announcements are off (nothing to read there).
  test('open of an unknown id with announcements off asks for no write connection', async ({
    assert,
  }) => {
    const { db, get } = await setup({ ...CONFIG, announcements: false })
    const original = db.connection
    let writes = 0
    ;(db as any).connection = function (name?: string, options?: { mode?: string }) {
      if (options?.mode === 'write') writes++
      return original.call(db, name, options as never)
    }
    try {
      const res = await get('/0192f1c0-7a3b-7c1e-9d4f-000000000077/open')
      assert.equal(res.status, 404)
      assert.equal(writes, 0)
    } finally {
      delete (db as any).connection
    }
  })

  // m-3. Fails if an edit that moves an announcement to another tenant
  // still answers the old tenant's people (who are told on their channel
  // exactly so they fetch it and drop it).
  test('moved to another tenant: a 404 to the old one, found in the new one', async ({
    assert,
  }) => {
    const { get, manager, publish } = await setup()
    const a = await publish('tenant news', { tenantId: 'acme' })
    const before = await get(`/${a}`, 'acme')
    assert.equal(before.status, 200)
    await manager.announcements.update(a, null, { tenantId: 'beta' })
    const old = await get(`/${a}`, 'acme')
    assert.equal(old.status, 404)
    const moved = await get(`/${a}`, 'beta')
    assert.equal(moved.status, 200)
  })
})

test.group('HTTP | GET /:id builds one scope (Task 5 review I-1, m-1)', (group) => {
  group.each.teardown(async () => {
    for (const server of servers.splice(0)) server.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // I-1. Fails if the fetch every open tab makes within a second of a
  // publish runs an audience's predicate, or reads the preferences, twice
  // (decision 19: one scope per entry point).
  test('an announcement fetch calls each audience once and reads the preferences once', async ({
    assert,
  }) => {
    const calls: string[] = []
    // No pause nor hours: their settings live in the same table.
    const { db, get, publish } = await setup({
      categories: CONFIG.categories,
      preferences: { channels: { inbox: { label: 'In the app' } } },
      announcements: {
        audiences: {
          staff: () => {
            calls.push('staff')
            return true
          },
          admins: (owner) => {
            calls.push('admins')
            return admins.has(owner.id)
          },
        },
      },
    })
    admins.add('1')
    await publish('for staff', { audience: 'staff' })
    const a = await publish('for admins', { audience: 'admins' })
    await db.from('inbox_announcements').where('id', a).update({ category: 'comments' })
    const reads: string[] = []
    const listener = (query: { sql: string }) => {
      if (query.sql.includes('inbox_preferences')) reads.push(query.sql)
    }
    const knex = db.connection().getWriteClient()
    knex.on('query', listener)
    try {
      const res = await get(`/${a}`)
      assert.equal(res.status, 200)
    } finally {
      knex.off('query', listener)
    }
    assert.sameMembers(calls, ['staff', 'admins'])
    assert.lengthOf(reads, 1)
  })

  // m-1. Fails if the counts answered with an announcement found on the
  // primary are read on a replica that may not have it yet (the bell one
  // too low): they are read again on the primary.
  test('an announcement found on the primary is counted on the primary', async ({ assert }) => {
    const { get, manager, publish } = await setup()
    await publish('older, live')
    const a = await publish('just published')
    const original = manager.counts.bind(manager)
    const modes: Array<string | undefined> = []
    manager.counts = (target, opts) => {
      modes.push((opts?.client as { mode?: string } | undefined)?.mode)
      return original(target, opts)
    }
    const res = await get(`/${a}`)
    assert.equal(res.status, 200)
    assert.equal(modes.at(-1), 'write')
    assert.equal(res.body.counts.unread, 2)
  })

  // Task 6 review m-8. Fails if the counts are read on the replica first,
  // then thrown away for the primary's: the fetch every open tab makes
  // within the spread of a broadcast pays one counts read, not two.
  test('an announcement fetch reads the counts once', async ({ assert }) => {
    const { get, manager, publish } = await setup()
    const a = await publish('just published')
    const original = manager.counts.bind(manager)
    let reads = 0
    manager.counts = (target, opts) => {
      reads++
      return original(target, opts)
    }
    const res = await get(`/${a}`)
    assert.equal(res.status, 200)
    assert.equal(reads, 1)
    assert.equal(res.body.counts.unread, 1)
  })

  // Task 6 review m-7. Fails if the preferences read on a replica that has
  // not replayed a switch-off decide what the primary's scope shows.
  test('the preferences of an announcement fetch are read on the primary', async ({ assert }) => {
    const { db, get, publish } = await setup({
      categories: CONFIG.categories,
      preferences: { channels: { inbox: { label: 'In the app' } } },
      announcements: {},
    })
    const a = await publish('comments news')
    await db.from('inbox_announcements').where('id', a).update({ category: 'comments' })
    const stamp = sqlDateTime(db.connection(), new Date(WEDNESDAY_10))
    await db.table('inbox_preferences').insert({
      notifiable_type: 'users',
      notifiable_id: '1',
      tenant_id: '',
      category: 'comments',
      channel: 'inbox',
      enabled: false,
      settings: null,
      created_at: stamp,
      updated_at: stamp,
    })
    const replica = replicaBehind(db, ['inbox_preferences'])
    try {
      const res = await get(`/${a}`)
      assert.equal(res.status, 404)
    } finally {
      replica.restore()
    }
  })

  // Final review A, m-8. Fails if `GET /:id` of a notification whose snooze
  // is still running looks it up twice (only a due snooze can be woken by
  // the counts read): with announcements off, it costs what it did before
  // them, the same statements as a notification without a snooze.
  test('a notification snoozed ahead costs no second lookup, announcements off', async ({
    assert,
  }) => {
    const { db, get, manager, notify } = await setup({ ...CONFIG, announcements: false })
    const plain = await notify('plain')
    const snoozed = await notify('snoozed')
    await manager.snooze(me, [snoozed], new Date(WEDNESDAY_10 + HOUR))
    const statements = async (id: string) => {
      const queries: string[] = []
      const listener = (query: { sql: string }) => queries.push(query.sql)
      const knex = db.connection().getWriteClient()
      knex.on('query', listener)
      try {
        const res = await get(`/${id}`)
        assert.equal(res.status, 200)
      } finally {
        knex.off('query', listener)
      }
      return queries.length
    }
    assert.equal(await statements(snoozed), await statements(plain))
  })
})
