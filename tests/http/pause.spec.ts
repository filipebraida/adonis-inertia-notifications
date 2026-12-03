import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'

import type { InboxBroadcaster, InboxConfig, NotifiableRef } from '../../src/types.js'
import { TRANSMIT_UID_HEADER } from '../../src/wire.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * The pause routes, after the reference's `REF/tests/PauseTest.php`
 * (:491 endpoints, :517 validation, :531 404 while off, :547 broadcast).
 * Unlike the reference, both answer a `ChangeResponse` whose change is
 * `{ action: 'pause' | 'resume', ids: [] }` (the end travels in
 * `counts.pausedUntil`), and the end is capped at 366 days.
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const PREFIX = '/_notifications'
const HOUR = 3_600_000
const DAY = 24 * HOUR

async function fakeAuth(ctx: HttpContext, next: NextFn) {
  const id = ctx.request.header('x-user-id')
  ;(ctx as any).auth = { user: id ? { id: Number(id) } : null }
  return next()
}

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

async function setup(inbox: InboxConfig = { pause: {} }) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const router = await app.container.make('router')
  router.notifications({ middleware: [fakeAuth] })
  const server = await app.container.make('server')
  server.use([() => import('@adonisjs/core/bodyparser_middleware')])
  await server.boot()
  const httpServer = createServer(server.handle.bind(server))
  servers.push(httpServer)
  const manager = await app.container.make('inbox.manager')

  const changed: Array<{ change: unknown; pausedUntil: unknown; exceptUid?: string }> = []
  const broadcaster: InboxBroadcaster = {
    arrived: () => {},
    changed: (_t, payload, exceptUid) => {
      changed.push({ change: payload.change, pausedUntil: payload.counts.pausedUntil, exceptUid })
    },
  }
  manager.setBroadcaster(broadcaster)

  const request = supertest(httpServer)
  const api = {
    post: (url: string, user = '1') => request.post(PREFIX + url).set('x-user-id', user),
  }
  const settingsRows = async () => {
    const row = await db
      .from('inbox_preferences')
      .where({ category: '*', channel: '*' })
      .count('* as n')
      .first()
    return Number(row.n)
  }
  return { app, db, manager, api, request, changed, settingsRows }
}

const from = (offset: number) => new Date(Date.now() + offset)

async function status(req: PromiseLike<{ status: number }>) {
  const res = await req
  return res.status
}

/** The end of a pause as ISO, or null. */
async function endOf(read: Promise<Date | null>) {
  const until = await read
  return until ? until.toISOString() : null
}

test.group('HTTP | pause', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a route is missing, answers another shape, or pauses someone else.
  test('POST /pause and POST /resume pause and resume the user', async ({ assert }) => {
    const { api, manager } = await setup()
    const until = from(HOUR)
    // Any zone: stored and answered in UTC.
    const local = new Date(until.getTime() - 5 * HOUR).toISOString().replace('Z', '-05:00')
    assert.equal(new Date(local).getTime(), until.getTime())

    const paused = await api.post('/pause').send({ until: local })
    assert.equal(paused.status, 200)
    assert.deepEqual(paused.body.change, { action: 'pause', ids: [] })
    assert.equal(paused.body.counts.pausedUntil, until.toISOString())
    assert.containsSubset(paused.body.counts, { unread: 0, unseen: 0 })
    assert.equal(await endOf(manager.pausedUntil(me)), until.toISOString())
    assert.isNull(await manager.pausedUntil({ type: 'users', id: '2', tenantId: null }))

    const resumed = await api.post('/resume')
    assert.equal(resumed.status, 200)
    assert.deepEqual(resumed.body.change, { action: 'resume', ids: [] })
    assert.isNull(resumed.body.counts.pausedUntil)
    assert.isNull(await manager.pausedUntil(me))
  })

  // Fails if a resume without a pause is refused: it answers the real state.
  test('POST /resume without a pause answers the state as it is', async ({ assert }) => {
    const { api, changed } = await setup()
    const res = await api.post('/resume')
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.change, { action: 'resume', ids: [] })
    assert.isNull(res.body.counts.pausedUntil)
    assert.deepEqual(changed, [])
  })

  // Fails if a time that is missing, not a date, not ahead or past the cap
  // is saved, or answered with anything but a 422 on `until` (REF :517).
  test('POST /pause validates until', async ({ assert }) => {
    const { api, settingsRows } = await setup()
    for (const body of [
      {},
      { until: 'later' },
      { until: 12 },
      { until: '2026-11-16T15:00:00' },
      { until: new Date().toISOString() },
      { until: from(-60_000).toISOString() },
      { until: from(367 * DAY).toISOString() },
    ]) {
      const res = await api.post('/pause').send(body)
      assert.equal(res.status, 422, JSON.stringify(body))
      assert.deepEqual(
        res.body.errors.map((e: { field: string }) => e.field),
        ['until'],
        JSON.stringify(body)
      )
    }
    assert.equal(await settingsRows(), 0)
  })

  // Fails if the other tabs are not told, or the tab that paused is told too (REF :547).
  test('announces the pause and the resume to the other tabs of the user', async ({ assert }) => {
    const { api, changed } = await setup()
    const until = from(HOUR)
    await api.post('/pause').set(TRANSMIT_UID_HEADER, 'uid-1').send({ until: until.toISOString() })
    await api.post('/resume')
    assert.deepEqual(changed, [
      {
        change: { action: 'pause', ids: [] },
        pausedUntil: until.toISOString(),
        exceptUid: 'uid-1',
      },
      { change: { action: 'resume', ids: [] }, pausedUntil: null, exceptUid: undefined },
    ])
  })

  // Fails if a guest can pause.
  test('answers 401 without a user', async ({ assert }) => {
    const { request } = await setup()
    const res = await request.post(`${PREFIX}/pause`).send({ until: from(HOUR).toISOString() })
    assert.equal(res.status, 401)
    assert.equal(await status(request.post(`${PREFIX}/resume`)), 401)
  })

  // Fails if the routes answer, or validate, while pausing is off (REF :531).
  test('answers 404 while pausing is off', async ({ assert }) => {
    const { api, settingsRows, manager } = await setup({})
    assert.equal(await status(api.post('/pause').send({ until: from(HOUR).toISOString() })), 404)
    assert.equal(await status(api.post('/pause').send({ until: 'later' })), 404)
    await manager.pause(me, from(HOUR))
    assert.equal(await status(api.post('/resume')), 404)
    // The pause saved through the manager is still there.
    assert.equal(await settingsRows(), 1)
  })
})
