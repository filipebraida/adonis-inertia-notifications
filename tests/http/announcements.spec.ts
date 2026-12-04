import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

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
  return {
    db,
    manager,
    get,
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
