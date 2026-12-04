import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { test } from '@japa/runner'
import { HttpContextFactory } from '@adonisjs/core/factories/http'
import type { HttpContext } from '@adonisjs/core/http'
import type { ProviderNode } from '@adonisjs/core/types/app'
import type { ApplicationService } from '@adonisjs/core/types'

import { shareInbox } from '../../src/http/shared_props.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import {
  ANNOUNCEMENT_CHANNEL_PATTERNS,
  CHANNEL_PATTERNS,
  announcementChannel,
  channelName,
} from '../../src/realtime/channels.js'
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

/** The slice of @boringnode/transmit's `Transmit` the real-instance test drives. */
interface RealTransmit extends TransmitLike {
  getManager(): { verifyAccess(channel: string, ctx: unknown): Promise<boolean> }
  shutdown(): Promise<void>
}

/**
 * @boringnode/transmit is what @adonisjs/transmit runs on, but only as its
 * own dependency (pnpm does not hoist it), so it is resolved from there.
 */
async function realTransmit(): Promise<RealTransmit> {
  const require = createRequire(import.meta.resolve('@adonisjs/transmit'))
  const { Transmit } = await import(pathToFileURL(require.resolve('@boringnode/transmit')).href)
  return new Transmit({ pingInterval: false, transport: null })
}
const counts = { unread: 2, unseen: 1, at: 0 }

test.group('TransmitBroadcaster', () => {
  test('publishes arrived on the notifiable channel', async ({ assert }) => {
    const transmit = new FakeTransmit()
    await new TransmitBroadcaster(transmit).arrived(me, { id: 'abc', counts })
    assert.deepEqual(transmit.broadcasts, [
      { channel: 'notifications/users/7', payload: { event: 'arrived', id: 'abc', counts } },
    ])
  })

  // Fails if the broadcaster drops `replaces` or `quiet` on the way to the wire.
  test('publishes replaces and quiet with an arrival when given', async ({ assert }) => {
    const transmit = new FakeTransmit()
    const broadcaster = new TransmitBroadcaster(transmit)
    await broadcaster.arrived(me, { id: 'new', counts, replaces: 'old' })
    await broadcaster.arrived(me, { id: 'calm', counts, quiet: true })
    assert.deepEqual(
      transmit.broadcasts.map((b) => b.payload),
      [
        { event: 'arrived', id: 'new', counts, replaces: 'old' },
        { event: 'arrived', id: 'calm', counts, quiet: true },
      ]
    )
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
  test('publishes nothing and names no channel when a segment is empty', async ({ assert }) => {
    const transmit = new FakeTransmit()
    const broadcaster = new TransmitBroadcaster(transmit)
    const blank: NotifiableRef = { type: 'users', id: '', tenantId: null }
    const change = { action: 'read' as const, ids: ['abc'] }
    await broadcaster.arrived(blank, { id: 'abc', counts })
    await broadcaster.changed(blank, { change, counts })
    await broadcaster.changed({ ...me, tenantId: '' }, { change, counts }, 'uid-1')
    assert.deepEqual(transmit.broadcasts, [])
    assert.deepEqual(transmit.excepts, [])
    assert.isNull(broadcaster.channelFor(blank))
  })

  // Stage 7: an id-only message on everyone's channel or the tenant's.
  // Fails if it goes elsewhere, or carries more than the event, id and action.
  test("announced publishes an id-only message on everyone's or the tenant's channel", async ({
    assert,
  }) => {
    const transmit = new FakeTransmit()
    const broadcaster = new TransmitBroadcaster(transmit)
    await broadcaster.announced({ id: 'a1', action: 'published', tenantId: null })
    await broadcaster.announced({ id: 'a2', action: 'updated', tenantId: 'org/1' })
    await broadcaster.announced({ id: 'a3', action: 'withdrawn', tenantId: '' })
    assert.deepEqual(transmit.broadcasts, [
      {
        channel: 'notifications/announcements',
        payload: { event: 'announcement', id: 'a1', action: 'published' },
      },
      {
        channel: 'notifications/tenants/org%2F1/announcements',
        payload: { event: 'announcement', id: 'a2', action: 'updated' },
      },
    ])
    assert.deepEqual(transmit.excepts, [])
  })

  test('names the announcement channels of a person', ({ assert }) => {
    const broadcaster = new TransmitBroadcaster(new FakeTransmit())
    assert.deepEqual(broadcaster.announcementChannelsFor(me), ['notifications/announcements'])
    assert.deepEqual(broadcaster.announcementChannelsFor({ ...me, tenantId: 'acme' }), [
      'notifications/announcements',
      'notifications/tenants/acme/announcements',
    ])
  })
})

/** Announcements told in real time: their channels are open to whom they fit. */
const BROADCASTING: InboxConfig = { announcements: { broadcast: true } }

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
  async function setup(opts: { throwing?: boolean; inbox?: InboxConfig } = {}) {
    ;({ app } = await setupApp({ inbox: opts.inbox ?? BROADCASTING }))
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
      pattern: (typeof CHANNEL_PATTERNS)[number] | (typeof ANNOUNCEMENT_CHANNEL_PATTERNS)[number],
      params: Record<string, string>
    ) => {
      const ctx = new HttpContextFactory().create()
      ;(ctx as any).auth = { user }
      ;(ctx as any).tenant = tenant
      return transmit.authorized.get(pattern)!(ctx, params)
    }
  }

  test('registers the owner and announcement channel patterns', async ({ assert }) => {
    ;({ app } = await setupApp())
    const transmit = new FakeTransmit()
    authorizeInboxChannels(transmit, await app.container.make('inbox.manager'))
    assert.deepEqual(
      [...transmit.authorized.keys()],
      [...CHANNEL_PATTERNS, ...ANNOUNCEMENT_CHANNEL_PATTERNS]
    )
  })

  // Stage 7, security: Transmit lets anyone into a channel no pattern
  // secures. Fails if a guest may listen to everyone's announcements.
  test("everyone's announcement channel: any resolved owner, never a guest", async ({ assert }) => {
    const check = await setup()
    const pattern = ANNOUNCEMENT_CHANNEL_PATTERNS[0]
    assert.isTrue(await check({ id: 7 }, null, pattern, {}))
    assert.isTrue(await check({ id: 8 }, 'acme', pattern, {}))
    assert.isFalse(await check(null, null, pattern, {}))
    assert.isFalse(await check(null, 'acme', pattern, {}))
  })

  // Fails if a member of tenant A (or someone without a tenant, or a guest)
  // may listen to tenant B's announcements.
  test("a tenant's announcement channel: only an owner of that tenant", async ({ assert }) => {
    const check = await setup()
    const pattern = ANNOUNCEMENT_CHANNEL_PATTERNS[1]
    assert.isTrue(await check({ id: 7 }, 'org/1', pattern, { tenant: 'org%2F1' }))
    assert.isTrue(await check({ id: 8 }, 'org/1', pattern, { tenant: 'org%2F1' }))
    assert.isFalse(await check({ id: 7 }, 'acme', pattern, { tenant: 'org%2F1' }))
    assert.isFalse(await check({ id: 7 }, null, pattern, { tenant: 'org%2F1' }))
    assert.isFalse(await check(null, 'org/1', pattern, { tenant: 'org%2F1' }))
    assert.isFalse(await check({ id: 7 }, '%E0', pattern, { tenant: '%E0' }))
  })

  // Task 4 review m-1. Fails if, with announcements or their broadcast off,
  // the registered patterns let anyone in: off, the channels are nobody's.
  test('announcement channels refuse everyone while announcements or broadcast are off', async ({
    assert,
  }) => {
    for (const inbox of [{}, { announcements: {} }, { announcements: { broadcast: false } }]) {
      const check = await setup({ inbox })
      assert.isFalse(await check({ id: 7 }, null, ANNOUNCEMENT_CHANNEL_PATTERNS[0], {}))
      assert.isFalse(
        await check({ id: 7 }, 'acme', ANNOUNCEMENT_CHANNEL_PATTERNS[1], { tenant: 'acme' })
      )
      // The owner's own channel is not touched.
      assert.isTrue(await check({ id: 7 }, null, CHANNEL_PATTERNS[0], { type: 'users', id: '7' }))
      await teardownApp(app!)
      app = null
    }
  })

  // Task 4 review m-3. Fails if a resolver answering a number for the
  // tenant is refused its own tenant's channel (or let into another).
  test("a numeric tenant reads as its string on the tenant's channel", async ({ assert }) => {
    const check = await setup()
    const pattern = ANNOUNCEMENT_CHANNEL_PATTERNS[1]
    assert.isTrue(await check({ id: 7 }, 42 as never, pattern, { tenant: '42' }))
    assert.isFalse(await check({ id: 7 }, 42 as never, pattern, { tenant: '43' }))
  })

  test('announcement channels refuse when the resolver throws', async ({ assert }) => {
    const check = await setup({ throwing: true })
    assert.isFalse(await check({ id: 7 }, null, ANNOUNCEMENT_CHANNEL_PATTERNS[0], {}))
    assert.isFalse(
      await check({ id: 7 }, 'acme', ANNOUNCEMENT_CHANNEL_PATTERNS[1], { tenant: 'acme' })
    )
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

  test('a real Transmit lets the owner into the channel channelName builds, nobody else', async ({
    assert,
  }) => {
    ;({ app } = await setupApp({ inbox: BROADCASTING }))
    const manager = await app.container.make('inbox.manager')
    manager.resolveContextUsing((ctx) => (ctx as any).tenant ?? null)
    const transmit = await realTransmit()
    authorizeInboxChannels(transmit, manager)

    // What Transmit's subscribe route runs: match the channel against the
    // registered patterns and call the callback with the raw params.
    const allowed = (
      channel: string | null,
      user: { id: number | string } | null,
      tenant: string | null
    ) => {
      const ctx = new HttpContextFactory().create()
      ;(ctx as any).auth = { user }
      ;(ctx as any).tenant = tenant
      return transmit.getManager().verifyAccess(channel!, ctx)
    }

    try {
      const tenanted = channelName({ type: 'users', id: '7', tenantId: 'org/1' })
      assert.isTrue(await allowed(tenanted, { id: 7 }, 'org/1'))
      assert.isFalse(await allowed(tenanted, { id: 8 }, 'org/1'))
      assert.isFalse(await allowed(tenanted, { id: 7 }, 'org'))
      assert.isFalse(await allowed(tenanted, { id: 7 }, null))
      assert.isFalse(await allowed(tenanted, null, 'org/1'))

      const plain = channelName({ type: 'users', id: 'a b', tenantId: null })
      assert.isTrue(await allowed(plain, { id: 'a b' }, null))
      assert.isFalse(await allowed(plain, { id: 'a' }, null))
      assert.isFalse(await allowed(plain, { id: 'a b' }, 'org/1'))

      // Why channelName refuses empty segments: an empty trailing segment
      // matches no pattern, and Transmit lets anyone into such a channel.
      assert.isTrue(await allowed('notifications/users/', null, null))

      // Stage 7: the announcement channels are secured.
      const everyone = announcementChannel(null)
      assert.isTrue(await allowed(everyone, { id: 7 }, null))
      assert.isTrue(await allowed(everyone, { id: 7 }, 'org/1'))
      assert.isFalse(await allowed(everyone, null, null))
      const ofTenant = announcementChannel('org/1')
      assert.isTrue(await allowed(ofTenant, { id: 7 }, 'org/1'))
      assert.isFalse(await allowed(ofTenant, { id: 7 }, 'org'))
      assert.isFalse(await allowed(ofTenant, { id: 7 }, null))
      assert.isFalse(await allowed(ofTenant, null, 'org/1'))
    } finally {
      await transmit.shutdown()
    }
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
    return { manager, channel: value.channel, announcements: value.announcements }
  }

  // Stage 7 Task 4. Fails if the provider's broadcaster does not tell
  // announcements while broadcast is on, or the prop does not name the channels.
  test('with announcements.broadcast, the provider tells announcements and the prop names their channels', async ({
    assert,
  }) => {
    const transmit = new FakeTransmit()
    const { manager, announcements } = await boot({
      transmit,
      inbox: { announcements: { broadcast: true, audiences: {} } },
    })
    assert.deepEqual(announcements, { channels: ['notifications/announcements'], spread: 1000 })
    const published = await manager.announcements.publish(InboxMessage.make('Hello all'))
    assert.deepEqual(transmit.broadcasts, [
      {
        channel: 'notifications/announcements',
        payload: { event: 'announcement', id: published.id, action: 'published' },
      },
    ])
  })

  test('plugs the Transmit broadcaster in when transmit is bound', async ({ assert }) => {
    const transmit = new FakeTransmit()
    const { manager, channel } = await boot({ transmit })
    assert.equal(channel, 'notifications/users/1')
    assert.deepEqual(
      [...transmit.authorized.keys()],
      [...CHANNEL_PATTERNS, ...ANNOUNCEMENT_CHANNEL_PATTERNS]
    )

    const row = await manager.store(
      { type: 'users', id: '1', tenantId: null },
      InboxMessage.make('Hi').type('test')
    )
    assert.containsSubset(transmit.broadcasts, [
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
