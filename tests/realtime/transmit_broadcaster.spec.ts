import { test } from '@japa/runner'
import { HttpContextFactory } from '@adonisjs/core/factories/http'
import type { HttpContext } from '@adonisjs/core/http'
import type { ProviderNode } from '@adonisjs/core/types/app'
import type { ApplicationService } from '@adonisjs/core/types'

import { shareInbox } from '../../src/http/shared_props.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { CHANNEL_PATTERNS } from '../../src/realtime/channels.js'
import {
  TransmitBroadcaster,
  authorizeInboxChannels,
  type TransmitLike,
} from '../../src/realtime/transmit_broadcaster.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

type Callback = (ctx: HttpContext, params: Record<string, string>) => boolean | Promise<boolean>

/** Records what the broadcaster and the authorization hand to Transmit. */
class FakeTransmit implements TransmitLike {
  broadcasts: Array<{ channel: string; payload: any }> = []
  excepts: Array<{ channel: string; payload: any; uid: string | string[] }> = []
  authorized = new Map<string, Callback>()

  broadcast(channel: string, payload: any) {
    this.broadcasts.push({ channel, payload })
  }
  broadcastExcept(channel: string, payload: any, uid: string | string[]) {
    this.excepts.push({ channel, payload, uid })
  }
  authorize<P extends Record<string, string>>(
    channel: string,
    cb: (ctx: HttpContext, params: P) => boolean | Promise<boolean>
  ) {
    this.authorized.set(channel, cb as unknown as Callback)
  }
}

const me: NotifiableRef = { type: 'users', id: '7', tenantId: null }
const counts = { unread: 2, unseen: 1 }

test.group('TransmitBroadcaster', () => {
  test('publishes arrived on the notifiable channel', async ({ assert }) => {
    const transmit = new FakeTransmit()
    await new TransmitBroadcaster(transmit).arrived(me, { id: 'abc', counts })
    assert.deepEqual(transmit.broadcasts, [
      { channel: 'notifications/users/7', payload: { event: 'arrived', id: 'abc', counts } },
    ])
  })

  test('publishes changed to everyone but the tab that made it', async ({ assert }) => {
    const transmit = new FakeTransmit()
    const change = { action: 'read' as const, ids: ['abc'] }
    await new TransmitBroadcaster(transmit).changed(
      { ...me, tenantId: 'org/1' },
      { change, counts },
      'uid-1'
    )
    assert.deepEqual(transmit.broadcasts, [])
    assert.deepEqual(transmit.excepts, [
      {
        channel: 'notifications/tenants/org%2F1/users/7',
        payload: { event: 'changed', change, counts },
        uid: 'uid-1',
      },
    ])
  })

  test('publishes changed to everyone without a uid', async ({ assert }) => {
    const transmit = new FakeTransmit()
    const change = { action: 'delete' as const, ids: ['abc'] }
    await new TransmitBroadcaster(transmit).changed(me, { change, counts })
    assert.deepEqual(transmit.excepts, [])
    assert.deepEqual(transmit.broadcasts, [
      { channel: 'notifications/users/7', payload: { event: 'changed', change, counts } },
    ])
  })

  test('names the channel for the shared prop', ({ assert }) => {
    const broadcaster = new TransmitBroadcaster(new FakeTransmit())
    assert.equal(broadcaster.channelFor(me), 'notifications/users/7')
  })
})

test.group('authorizeInboxChannels', (group) => {
  let app: Awaited<ReturnType<typeof setupApp>>['app'] | null = null
  group.each.teardown(async () => {
    if (app) await teardownApp(app)
    app = null
  })

  /**
   * Registers the callbacks against a real manager whose notifiable comes
   * from `ctx.auth.user` and whose tenant from `ctx.tenant`, then returns a
   * check that runs the callback the way Transmit does: params straight from
   * the channel, still URL-encoded.
   */
  async function setup(opts: { throwing?: boolean } = {}) {
    ;({ app } = await setupApp())
    const manager = await app.container.make('inbox.manager')
    if (opts.throwing) {
      manager.resolveNotifiableUsing(() => {
        throw new Error('boom')
      })
    }
    manager.resolveContextUsing((ctx) => (ctx as any).tenant ?? null)
    const transmit = new FakeTransmit()
    authorizeInboxChannels(transmit, manager)

    return async (
      user: { id: number | string } | null,
      tenant: string | null,
      pattern: (typeof CHANNEL_PATTERNS)[number],
      params: Record<string, string>
    ) => {
      const ctx = new HttpContextFactory().create()
      ;(ctx as any).auth = { user }
      ;(ctx as any).tenant = tenant
      return transmit.authorized.get(pattern)!(ctx, params)
    }
  }

  test('registers both channel patterns', async ({ assert }) => {
    ;({ app } = await setupApp())
    const transmit = new FakeTransmit()
    authorizeInboxChannels(transmit, await app.container.make('inbox.manager'))
    assert.deepEqual([...transmit.authorized.keys()], [...CHANNEL_PATTERNS])
  })

  test('lets a user into their own channel without tenant', async ({ assert }) => {
    const check = await setup()
    assert.isTrue(await check({ id: 7 }, null, CHANNEL_PATTERNS[0], { type: 'users', id: '7' }))
  })

  test('refuses another id, another type or no user', async ({ assert }) => {
    const check = await setup()
    const pattern = CHANNEL_PATTERNS[0]
    assert.isFalse(await check({ id: 7 }, null, pattern, { type: 'users', id: '8' }))
    assert.isFalse(await check({ id: 7 }, null, pattern, { type: 'admins', id: '7' }))
    assert.isFalse(await check(null, null, pattern, { type: 'users', id: '7' }))
  })

  test('refuses the untenanted channel to a user inside a tenant', async ({ assert }) => {
    const check = await setup()
    assert.isFalse(await check({ id: 7 }, 'acme', CHANNEL_PATTERNS[0], { type: 'users', id: '7' }))
  })

  test('lets a user into their own tenant channel, decoding the params', async ({ assert }) => {
    const check = await setup()
    const pattern = CHANNEL_PATTERNS[1]
    assert.isTrue(
      await check({ id: 7 }, 'org/1', pattern, { tenant: 'org%2F1', type: 'users', id: '7' })
    )
    assert.isTrue(
      await check({ id: 'a b' }, 'org 1', pattern, {
        tenant: 'org%201',
        type: 'users',
        id: 'a%20b',
      })
    )
  })

  test('refuses the same user in another tenant', async ({ assert }) => {
    const check = await setup()
    const pattern = CHANNEL_PATTERNS[1]
    assert.isFalse(
      await check({ id: 7 }, 'acme', pattern, { tenant: 'other', type: 'users', id: '7' })
    )
    assert.isFalse(
      await check({ id: 7 }, null, pattern, { tenant: 'acme', type: 'users', id: '7' })
    )
    assert.isFalse(
      await check({ id: 8 }, 'acme', pattern, { tenant: 'acme', type: 'users', id: '7' })
    )
  })

  test('refuses malformed params', async ({ assert }) => {
    const check = await setup()
    assert.isFalse(
      await check({ id: 7 }, '%E0', CHANNEL_PATTERNS[1], { tenant: '%E0', type: 'users', id: '7' })
    )
  })

  test('refuses when the resolver throws', async ({ assert }) => {
    const check = await setup({ throwing: true })
    assert.isFalse(await check({ id: 7 }, null, CHANNEL_PATTERNS[0], { type: 'users', id: '7' }))
  })
})

test.group('provider wiring', (group) => {
  let app: Awaited<ReturnType<typeof setupApp>>['app'] | null = null
  group.each.teardown(async () => {
    if (app) await teardownApp(app)
    app = null
  })

  /** A provider that binds a fake under the key @adonisjs/transmit uses. */
  function fakeTransmitProvider(transmit: FakeTransmit): ProviderNode['file'] {
    return () =>
      Promise.resolve({
        default: class {
          constructor(protected application: ApplicationService) {}
          register() {
            this.application.container.singleton('transmit' as any, () => transmit)
          }
        },
      })
  }

  async function boot(opts: { transmit?: FakeTransmit; inbox?: InboxConfig } = {}) {
    ;({ app } = await setupApp({
      inbox: opts.inbox,
      providers: opts.transmit ? [fakeTransmitProvider(opts.transmit)] : [],
    }))
    const manager = await app.container.make('inbox.manager')
    const ctx = new HttpContextFactory().create()
    ;(ctx as any).auth = { user: { id: 1 } }
    const prop: any = shareInbox(ctx).inbox
    const value = typeof prop.value === 'function' ? await prop.value() : prop.value
    return { manager, channel: value.channel }
  }

  test('plugs the Transmit broadcaster in when transmit is bound', async ({ assert }) => {
    const transmit = new FakeTransmit()
    const { manager, channel } = await boot({ transmit })
    assert.equal(channel, 'notifications/users/1')
    assert.deepEqual([...transmit.authorized.keys()], [...CHANNEL_PATTERNS])

    const row = await manager.store(
      { type: 'users', id: '1', tenantId: null },
      InboxMessage.make('Hi').type('test')
    )
    assert.deepEqual(transmit.broadcasts, [
      {
        channel: 'notifications/users/1',
        payload: { event: 'arrived', id: row!.id, counts: { unread: 1, unseen: 1 } },
      },
    ])
  })

  test('stays offline without a transmit binding', async ({ assert }) => {
    const { channel } = await boot()
    assert.isNull(channel)
  })

  test('stays offline with realtime: false, even with transmit bound', async ({ assert }) => {
    const transmit = new FakeTransmit()
    const { channel } = await boot({ transmit, inbox: { realtime: false } })
    assert.isNull(channel)
    assert.equal(transmit.authorized.size, 0)
  })
})
