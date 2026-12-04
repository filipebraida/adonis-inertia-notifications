import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { DIALECT, setupApp, teardownApp } from '../helpers.js'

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
    const inA = await publish('in a', { tenant: 'org-a' })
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
    const inA = await publish('in a', { tenant: 'org-a' })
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
