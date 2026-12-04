import { createServer, type Server as HttpServer } from 'node:http'
import { test } from '@japa/runner'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import supertest from 'supertest'

import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * The preference routes, after the reference's `REF/tests/PreferencesTest.php`
 * (listing, saving, validation). Unlike the reference, the routes answer 404
 * while preferences are off (decision 7 of the stage), like a disabled action.
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const PREFIX = '/_notifications'

const PREFERENCES: InboxConfig = {
  categories: {
    billing: { label: 'inbox.billing', description: 'Invoices and payments.' },
    comments: { label: 'Comments', channels: ['inbox'] },
    security: { label: 'Security', locked: true },
  },
  preferences: {
    channels: { inbox: { label: 'In the app' }, mail: { label: 'Email' } },
  },
}

async function fakeAuth(ctx: HttpContext, next: NextFn) {
  const id = ctx.request.header('x-user-id')
  ;(ctx as any).auth = { user: id ? { id: Number(id) } : null }
  // Stands in for the i18n middleware: only the keys below exist.
  const messages: Record<string, string> = { 'inbox.billing': 'Cobrança' }
  ;(ctx as any).i18n = {
    hasMessage: (key: string) => Object.hasOwn(messages, key),
    formatMessage: (key: string) => messages[key],
    formatRawMessage: (text: string) => text,
  }
  return next()
}

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const servers: HttpServer[] = []

async function status(req: PromiseLike<{ status: number }>) {
  const res = await req
  return res.status
}

async function setup(inbox: InboxConfig = PREFERENCES) {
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
  const request = supertest(httpServer)
  const api = {
    get: (url: string, user = '1') => request.get(PREFIX + url).set('x-user-id', user),
    post: (url: string, user = '1') => request.post(PREFIX + url).set('x-user-id', user),
  }
  const count = async () => {
    const row = await db.from('inbox_preferences').count('* as n').first()
    return Number(row.n)
  }
  return { app, db, manager, api, count, request }
}

test.group('HTTP | preferences', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the route is missing, answers another user's choices, or
  // skips the request's translator.
  test('GET /preferences lists the table of the user', async ({ assert }) => {
    const { api, manager } = await setup()
    await manager.setPreferences(me, { preferences: { billing: { mail: false } } })
    await manager.setPreferences(
      { type: 'users', id: '2', tenantId: null },
      { preferences: { comments: { inbox: false } } }
    )

    const res = await api.get('/preferences')
    assert.equal(res.status, 200)
    assert.deepEqual(
      res.body.channels.map((c: { key: string }) => c.key),
      ['inbox', 'mail']
    )
    assert.deepEqual(res.body.groups, [])
    assert.deepEqual(res.body.categories[0], {
      key: 'billing',
      label: 'Cobrança',
      description: 'Invoices and payments.',
      group: null,
      locked: false,
      channels: { inbox: true, mail: false },
      frequency: null,
    })
    assert.deepEqual(res.body.categories[1].channels, { inbox: true })
  })

  // Fails if a save is not answered with the new state, or lands on someone else.
  test('POST /preferences saves the choices of the user', async ({ assert }) => {
    const { api, manager } = await setup()
    const res = await api
      .post('/preferences')
      .send({ preferences: { billing: { mail: false }, comments: { inbox: false } } })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.categories[0].channels, { inbox: true, mail: false })
    assert.deepEqual(res.body.categories[1].channels, { inbox: false })
    assert.equal(res.body.categories[0].label, 'Cobrança')

    const switched = await api.post('/preferences').send({ channels: { mail: false } })
    assert.equal(switched.status, 200)
    assert.isFalse(switched.body.channels[1].enabled)
    assert.isFalse(await manager.allows(me, 'billing', 'mail'))
    assert.isTrue(await manager.allows({ ...me, id: '2' }, 'billing', 'mail'))
  })

  // Fails if a listener that throws turns a committed save into a 500: the
  // client would then undo a switch that was in fact saved.
  test('POST /preferences answers 200 with the saved state when a listener throws', async ({
    assert,
  }) => {
    const { app, api, manager } = await setup()
    const logger = await app.container.make('logger')
    let logged = 0
    logger.error = (() => {
      logged++
    }) as typeof logger.error
    const emitter = await app.container.make('emitter')
    emitter.on('inbox:preferences_changed', () => {
      throw new Error('listener failed')
    })

    const res = await api.post('/preferences').send({ preferences: { billing: { mail: false } } })

    assert.equal(res.status, 200)
    assert.deepEqual(res.body.categories[0].channels, { inbox: true, mail: false })
    assert.isFalse(await manager.allows(me, 'billing', 'mail'))
    assert.equal(logged, 1)
  })

  // Final review B, m-8: fails if a save that kept conflicting (nothing
  // written) is not answered 503 as JSON, which the client retries.
  test('POST /preferences answers 503 as JSON when the save stays busy', async ({ assert }) => {
    const { api, manager } = await setup()
    const { E_INBOX_PREFERENCES_BUSY } = await import('../../src/errors.js')
    manager.setPreferences = async () => {
      throw new E_INBOX_PREFERENCES_BUSY()
    }
    const res = await api
      .post('/preferences')
      .set('accept', 'application/json')
      .send({ preferences: { billing: { mail: false } } })
    assert.equal(res.status, 503)
    assert.match(res.headers['content-type'], /application\/json/)
    assert.include(res.body.message, 'Try again')
  })

  // Fails if locked, unknown or unoffered entries are refused instead of ignored.
  test('POST /preferences ignores what it cannot change', async ({ assert }) => {
    const { api, count } = await setup()
    const res = await api.post('/preferences').send({
      preferences: {
        comments: { mail: false },
        security: { inbox: false },
        marketing: { x: false },
      },
      channels: { sms: false },
    })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.categories[2].channels, { inbox: true, mail: true })
    assert.equal(await count(), 0)
  })

  // Fails if a choice that is not a boolean, or an empty body, is accepted.
  test('POST /preferences validates the body', async ({ assert }) => {
    const { api, count } = await setup()
    const fields = async (body: object) => {
      const res = await api.post('/preferences').send(body)
      assert.equal(res.status, 422, JSON.stringify(body))
      return res.body.errors.map((e: { field: string }) => e.field).sort()
    }
    assert.deepEqual(await fields({ preferences: { billing: { mail: 'maybe' } } }), [
      'preferences.billing.mail',
    ])
    assert.deepEqual(await fields({ preferences: { billing: { mail: 1 } } }), [
      'preferences.billing.mail',
    ])
    assert.deepEqual(await fields({ channels: { mail: 'maybe' } }), ['channels.mail'])
    assert.deepEqual(await fields({ preferences: { billing: true } }), ['preferences.billing'])
    assert.deepEqual(await fields({ preferences: ['billing'] }), ['preferences'])
    assert.deepEqual(await fields({}), ['channels', 'preferences'])
    assert.equal(await count(), 0)
  })

  // Fails if a guest reaches the table.
  test('answers 401 without a user', async ({ assert }) => {
    const { request } = await setup()
    assert.equal(await status(request.get(`${PREFIX}/preferences`)), 401)
    assert.equal(
      await status(request.post(`${PREFIX}/preferences`).send({ channels: { mail: false } })),
      401
    )
  })

  // Fails if the routes answer, or validate, while preferences are off.
  test('answers 404 while preferences are off', async ({ assert }) => {
    const { api, count } = await setup({ categories: { billing: { label: 'Billing' } } })
    assert.equal(await status(api.get('/preferences')), 404)
    assert.equal(await status(api.post('/preferences').send({ channels: { mail: false } })), 404)
    assert.equal(await status(api.post('/preferences').send({})), 404)
    assert.equal(await count(), 0)
  })
})

/** Task 3 of Stage 6: digests, notification hours and the time zone on the routes. */
const DIGESTS: InboxConfig = {
  ...PREFERENCES,
  categories: {
    ...PREFERENCES.categories,
    billing: { ...PREFERENCES.categories!.billing, digest: true },
  },
  digests: {
    url: 'https://app.acme.test',
    notifiableOf: () => null,
    frequencies: ['daily', 'weekly'],
  },
  notificationHours: {},
}

const WEEK = Object.fromEntries(
  ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) => [
    day,
    ['07:00-22:00'],
  ])
)

test.group('HTTP | preferences with digests and hours', (group) => {
  group.each.teardown(async () => {
    for (const s of servers.splice(0)) s.close()
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if a new key is missing from the listing or the answer to a save.
  test('GET and POST carry the frequencies, the hours and the zone', async ({ assert }) => {
    const { api } = await setup(DIGESTS)
    const listed = await api.get('/preferences')
    assert.equal(listed.status, 200)
    assert.deepEqual(listed.body.frequencies, ['instant', 'daily', 'weekly'])
    assert.deepEqual(listed.body.notificationHours, { enabled: false, days: WEEK })
    assert.isNull(listed.body.timezone)
    assert.equal(listed.body.categories[0].frequency, 'instant')
    assert.isNull(listed.body.categories[1].frequency)
    assert.deepEqual(
      listed.body.channels.map((c: { digest: boolean }) => c.digest),
      [false, true]
    )

    const saved = await api.post('/preferences').send({
      frequencies: { billing: 'daily' },
      notificationHours: { enabled: true, days: { sunday: [] } },
      timezone: 'europe/amsterdam',
    })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.categories[0].frequency, 'daily')
    assert.deepEqual(saved.body.notificationHours, { enabled: true, days: { ...WEEK, sunday: [] } })
    assert.equal(saved.body.timezone, 'Europe/Amsterdam')
  })

  // Fails if a value the server cannot save answers 200 (or 500), or a
  // refused body saves part of itself.
  test('POST answers 422 for what it cannot save', async ({ assert }) => {
    const { api, count } = await setup(DIGESTS)
    const fields = async (body: object) => {
      const res = await api.post('/preferences').send(body)
      assert.equal(res.status, 422, JSON.stringify(body))
      return res.body.errors.map((e: { field: string }) => e.field).sort()
    }
    assert.deepEqual(await fields({ frequencies: { billing: 'hourly' } }), ['frequencies.billing'])
    assert.deepEqual(await fields({ timezone: 'Mars/Olympus' }), ['timezone'])
    assert.deepEqual(await fields({ timezone: '+03:00' }), ['timezone'])
    assert.deepEqual(await fields({ notificationHours: { days: { monday: ['7-22'] } } }), [
      'notificationHours.days.monday.0',
    ])
    const five = ['01:00-02:00', '03:00-04:00', '05:00-06:00', '07:00-08:00', '09:00-10:00']
    assert.deepEqual(await fields({ notificationHours: { days: { monday: five } } }), [
      'notificationHours.days.monday',
    ])
    const empty = Object.fromEntries(Object.keys(WEEK).map((day) => [day, []]))
    assert.deepEqual(
      await fields({
        notificationHours: { enabled: true, days: empty },
        frequencies: { billing: 'daily' },
      }),
      ['notificationHours.days']
    )
    assert.equal(await count(), 0)
  })

  // Fails if a key of a feature that is off is accepted, while the rest of
  // the route works as in Stage 5.
  test('POST refuses the keys of a feature that is off with 422', async ({ assert }) => {
    const { api, count } = await setup()
    for (const [body, field] of [
      [{ frequencies: { billing: 'daily' } }, 'frequencies'],
      [{ notificationHours: { enabled: true } }, 'notificationHours'],
      [{ timezone: 'UTC' }, 'timezone'],
    ] as const) {
      const res = await api.post('/preferences').send(body)
      assert.equal(res.status, 422)
      assert.deepEqual(
        res.body.errors.map((e: { field: string }) => e.field),
        [field]
      )
    }
    assert.equal(await count(), 0)
  })

  // Fails if an app without digests and hours sees any change in the
  // answers (off = zero cost; Review Focus 6): the Stage 5 table exactly.
  test('without digests and hours, the answers are those of Stage 5', async ({ assert }) => {
    const { api } = await setup()
    const stage5 = (mail: boolean) => ({
      channels: [
        {
          key: 'inbox',
          label: 'In the app',
          globalSwitch: true,
          enabled: true,
          digest: false,
          inbox: true,
          push: false,
        },
        {
          key: 'mail',
          label: 'Email',
          globalSwitch: true,
          enabled: true,
          digest: false,
          inbox: false,
          push: false,
        },
      ],
      groups: [],
      categories: [
        {
          key: 'billing',
          label: 'Cobrança',
          description: 'Invoices and payments.',
          group: null,
          locked: false,
          channels: { inbox: true, mail },
          frequency: null,
        },
        {
          key: 'comments',
          label: 'Comments',
          description: null,
          group: null,
          locked: false,
          channels: { inbox: true },
          frequency: null,
        },
        {
          key: 'security',
          label: 'Security',
          description: null,
          group: null,
          locked: true,
          channels: { inbox: true, mail: true },
          frequency: null,
        },
      ],
    })
    const listed = await api.get('/preferences')
    assert.deepEqual(listed.body, stage5(true))
    const saved = await api.post('/preferences').send({ preferences: { billing: { mail: false } } })
    assert.deepEqual(saved.body, stage5(false))
  })
})
