import { test } from '@japa/runner'
import type { ApplicationService } from '@adonisjs/core/types'
import { LimiterManager } from '@adonisjs/limiter'
import LimiterMemoryStore from '@adonisjs/limiter/stores/memory'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { throttleKey, type LimiterManagerLike } from '../../src/inbox/throttle.js'
import type { InboxBroadcaster, InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * The per-category throttle, after the reference's delivery tests
 * (`REF/tests/DeliveryTest.php`, "stores the notifications over the
 * throttle of their category without broadcasting them" and the two after
 * it, and `REF/tests/CollapseTest.php`, each collapsed delivery counts).
 * Where the reference announces nothing for a throttled notification, here
 * it arrives quietly (`arrived { quiet: true }`): counted and listed, with
 * no toast.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []
const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }

type Arrived = { id: string; replaces?: string; quiet?: true }
type Options = { requests: number; duration: number | string }

/**
 * A limiter manager with the shape of `@adonisjs/limiter`'s: `use()` hands
 * a limiter whose `increment` counts per key and never throws over the
 * limit. `reset()` ends every window, as if their seconds had passed.
 */
class FakeLimiter implements LimiterManagerLike {
  counts = new Map<string, number>()
  calls: Array<{ store: string | null; key: string } & Options> = []
  failing = false
  config = { default: 'memory', stores: { memory: {}, redis: {} } }

  use(storeOrOptions: string | Options, maybe?: Options) {
    const [store, options] =
      typeof storeOrOptions === 'string'
        ? [storeOrOptions, maybe as Options]
        : [null, storeOrOptions]
    return {
      increment: async (key: string) => {
        if (this.failing) throw new Error('limiter store down')
        this.calls.push({ store, key, ...options })
        const consumed = (this.counts.get(key) ?? 0) + 1
        this.counts.set(key, consumed)
        const remaining = Math.max(0, options.requests - consumed)
        return { limit: options.requests, consumed, remaining, availableIn: 60 }
      },
    }
  }

  reset() {
    this.counts.clear()
  }
}

/** A provider that binds `limiter.manager`, as `@adonisjs/limiter`'s does. */
function limiterProvider(limiter: unknown) {
  return () =>
    Promise.resolve({
      default: class {
        constructor(protected app: ApplicationService) {}
        register() {
          this.app.container.singleton('limiter.manager' as any, () => limiter)
        }
      },
    })
}

async function setup(inbox: InboxConfig = {}, limiter: unknown = new FakeLimiter()) {
  const { app, db } = await setupApp({
    inbox: { throttle: { comments: { limit: 2, seconds: 60 } }, ...inbox },
    providers: [limiterProvider(limiter)],
  })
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
  /** The `throttled` flags of the target's rows, oldest first. */
  const flags = async (target: NotifiableRef = me) => {
    const rows = await db
      .from('inbox_notifications')
      .where('notifiable_id', target.id)
      .orderBy('id', 'asc')
    return rows.map((row) => Boolean(row.throttled))
  }
  return { app, db, manager, arrived, flags, limiter: limiter as FakeLimiter }
}

const comment = (title = 'A comment') =>
  InboxMessage.make(title).type('comment').category('comments')

const collapsing = (actor: string) =>
  InboxMessage.make('{actors} commented')
    .type('comment')
    .category('comments')
    .group('issue:42')
    .actor({ name: actor })
    .collapse(10)

test.group('InboxManager | throttle', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the throttle is not counted, or a throttled row is dropped or announced loudly.
  test('the send over the limit is stored throttled and arrives quietly', async ({ assert }) => {
    const { manager, arrived, flags } = await setup()

    await manager.store(me, comment('1'))
    await manager.store(me, comment('2'))
    const third = await manager.store(me, comment('3'))

    assert.deepEqual(await flags(), [false, false, true])
    assert.isTrue(third!.throttled)
    assert.lengthOf(arrived, 3)
    assert.notProperty(arrived[0], 'quiet')
    assert.notProperty(arrived[1], 'quiet')
    assert.deepEqual(arrived[2], { id: third!.id, quiet: true })
  })

  // Fails if the throttle counts across owners or tenants (one key for all).
  test('each owner and tenant has a count of its own', async ({ assert }) => {
    const { manager, flags } = await setup({ throttle: { comments: { limit: 1, seconds: 60 } } })
    const tenant: NotifiableRef = { ...me, tenantId: 'org-9' }

    await manager.store(me, comment())
    await manager.store(other, comment())
    await manager.store(tenant, comment())
    await manager.store(me, comment())

    assert.deepEqual(await flags(me), [false, false, true])
    assert.deepEqual(await flags(other), [false])
  })

  // Fails if a category without a rule (or no category) reaches the limiter.
  test('a category without a throttle is never counted', async ({ assert }) => {
    const { manager, flags, limiter } = await setup()

    for (let i = 0; i < 3; i++) {
      await manager.store(me, InboxMessage.make('Paid').type('invoice').category('billing'))
      await manager.store(me, InboxMessage.make('Plain').type('plain'))
    }

    assert.lengthOf(limiter.calls, 0)
    assert.deepEqual(await flags(), [false, false, false, false, false, false])
  })

  // Fails if the limiter is asked with other numbers than the rule's, or the store is ignored.
  test('asks the configured store for { requests: limit, duration: seconds }', async ({
    assert,
  }) => {
    const { manager, limiter } = await setup({
      throttle: { comments: { limit: 3, seconds: 90 } },
      throttleStore: 'redis',
    })
    await manager.store(me, comment())
    assert.deepEqual(limiter.calls, [
      { store: 'redis', key: throttleKey(me, 'comments'), requests: 3, duration: 90 },
    ])
  })

  // Fails if a collapsed delivery is not counted, or counted per attempt.
  test('each collapsed delivery counts, and the throttled one arrives quietly', async ({
    assert,
  }) => {
    const { manager, arrived, flags, limiter } = await setup()

    await manager.store(me, collapsing('Sophie'))
    await manager.store(me, collapsing('Maria'))
    const third = await manager.store(me, collapsing('Ana'))

    assert.lengthOf(limiter.calls, 3)
    assert.deepEqual(await flags(), [true])
    assert.isTrue(third!.throttled)
    assert.deepEqual(arrived[2], { id: third!.id, replaces: arrived[1].id, quiet: true })
    assert.notProperty(arrived[1], 'quiet')
  })

  // Fails if the row keeps an older flag: the flag is the one of its latest delivery.
  test('a key() replacement counts, and the latest delivery sets the flag', async ({ assert }) => {
    const { manager, arrived, flags, limiter } = await setup({
      throttle: { comments: { limit: 1, seconds: 60 } },
    })
    const keyed = () => comment('Progress').key('export-7')

    await manager.store(me, keyed())
    const replaced = await manager.store(me, keyed())
    assert.deepEqual(await flags(), [true])
    assert.isTrue(replaced!.throttled)
    assert.deepEqual(arrived[1], { id: replaced!.id, replaces: arrived[0].id, quiet: true })

    // The window passed: the next replacement is not throttled, and says so.
    limiter.reset()
    const again = await manager.store(me, keyed())
    assert.deepEqual(await flags(), [false])
    assert.isFalse(again!.throttled)
    assert.deepEqual(arrived[2], { id: again!.id, replaces: replaced!.id })
  })

  // Fails if the collapse bump keeps an older flag (drop `throttled: false` from `#collapseInto`).
  test('a collapsed delivery under the limit after a throttled one clears the flag', async ({
    assert,
  }) => {
    const { manager, arrived, flags, limiter } = await setup({
      throttle: { comments: { limit: 1, seconds: 60 } },
    })

    await manager.store(me, collapsing('Sophie'))
    const throttled = await manager.store(me, collapsing('Maria'))
    assert.isTrue(throttled!.throttled)
    assert.deepEqual(await flags(), [true])

    // The window passed: the next delivery is under the limit again.
    limiter.reset()
    const again = await manager.store(me, collapsing('Ana'))
    assert.isFalse(again!.throttled)
    assert.deepEqual(await flags(), [false])
    assert.deepEqual(arrived[2], { id: again!.id, replaces: throttled!.id })
  })

  // Fails if a wake keeps an older flag (drop `throttled: false` from
  // `#wakeRow`): a wake moves the row to the top as a new arrival, like a
  // key() replacement or a collapse, and is not itself throttled.
  test('a throttled row that wakes from a snooze loses the flag', async ({ assert }) => {
    const { manager, arrived, flags } = await setup({
      throttle: { comments: { limit: 1, seconds: 60 } },
    })

    await manager.store(me, comment('1'))
    const throttled = await manager.store(me, comment('2'))
    assert.deepEqual(await flags(), [false, true])
    await manager.snooze(me, [throttled!.id], new Date(Date.now() - 30_000))

    arrived.length = 0
    await manager.wake(me)
    assert.lengthOf(arrived, 1)
    assert.deepEqual(arrived[0], { id: arrived[0].id, replaces: throttled!.id })
    assert.deepEqual(await flags(), [false, false])
  })

  // Fails if a send that stored nothing is counted (muted, once repeated, key held by once).
  test('skipped sends are never counted', async ({ assert }) => {
    const { manager, limiter } = await setup({ throttle: { comments: { limit: 1, seconds: 60 } } })

    assert.isNotNull(await manager.store(me, comment().once('welcome')))
    assert.isNull(await manager.store(me, comment().once('welcome')))
    assert.isNull(await manager.store(me, comment().key('welcome')))
    await manager.mute(me, 'issue:42')
    assert.isNull(await manager.store(me, comment().group('issue:42')))

    assert.lengthOf(limiter.calls, 1)
  })

  // Fails if the loser of a once() race is counted (the reference counts after the claim).
  test('two once() sends racing count once', async ({ assert }) => {
    const { manager, limiter, flags } = await setup({
      throttle: { comments: { limit: 1, seconds: 60 } },
    })
    const stored = await Promise.all([
      manager.store(me, comment().once('k')),
      manager.store(me, comment().once('k')),
    ])
    assert.lengthOf(
      stored.filter((row) => row !== null),
      1
    )
    assert.lengthOf(limiter.calls, 1)
    assert.deepEqual(await flags(), [false])
  })

  // Fails if a send in the caller's transaction is counted before it
  // commits, or not flagged and announced quietly once it has.
  test("in the caller's transaction it is counted, flagged and announced after commit", async ({
    assert,
  }) => {
    const { manager, db, arrived, flags, limiter } = await setup({
      throttle: { comments: { limit: 1, seconds: 60 } },
    })
    await manager.store(me, comment())
    await db.transaction(async (trx) => {
      const row = await manager.store(me, comment().useTransaction(trx))
      // Not counted yet: the flag is unknown until the commit.
      assert.isFalse(row!.throttled)
      assert.lengthOf(limiter.calls, 1)
      assert.lengthOf(arrived, 1)
    })
    assert.lengthOf(limiter.calls, 2)
    assert.deepEqual(await flags(), [false, true])
    assert.isTrue(arrived[1].quiet)
  })

  // Fails if a delivery in a transaction that rolls back still counts: the
  // next real send would arrive quietly, throttled by a notification nobody got.
  test("a delivery in the caller's transaction that rolls back is not counted", async ({
    assert,
  }) => {
    const { manager, db, arrived, flags, limiter } = await setup({
      throttle: { comments: { limit: 1, seconds: 60 } },
    })
    await assert.rejects(() =>
      db.transaction(async (trx) => {
        await manager.store(me, comment().useTransaction(trx))
        throw new Error('the app gave up')
      })
    )
    assert.lengthOf(limiter.calls, 0)

    const row = await manager.store(me, comment())

    assert.isFalse(row!.throttled)
    assert.deepEqual(await flags(), [false])
    assert.isUndefined(arrived[0].quiet)
  })

  // A savepoint's commit hook runs when it is released, with the outer
  // transaction still open: counted there, before the outer commit (and
  // so still counted if the outer one rolls back, as documented). Fails
  // if the nested case waits for a commit that never comes to it, or
  // reads on another connection while the outer one holds it (SQLite).
  test('in a nested transaction it is counted and flagged in it', async ({ assert }) => {
    const { manager, db, arrived, flags, limiter } = await setup({
      throttle: { comments: { limit: 1, seconds: 60 } },
    })
    await manager.store(me, comment())
    await db.transaction(async (outer) => {
      await outer.transaction(async (inner) => {
        const row = await manager.store(me, comment().useTransaction(inner))
        assert.isTrue(row!.throttled)
      })
    })
    assert.lengthOf(limiter.calls, 2)
    assert.deepEqual(await flags(), [false, true])
    assert.isTrue(arrived[1].quiet)
  })

  // Fails if a limiter failure loses the notification, or floods the log.
  test('a failing limiter stores the notification unthrottled and logs once', async ({
    assert,
  }) => {
    const { manager, arrived, flags, limiter } = await setup()
    const errors: unknown[] = []
    const logger = (manager as any).logger
    ;(manager as any).logger = { ...logger, error: (...args: unknown[]) => errors.push(args) }
    limiter.failing = true

    await manager.store(me, comment())
    await manager.store(me, comment())
    await manager.store(me, comment())

    assert.deepEqual(await flags(), [false, false, false])
    assert.lengthOf(arrived, 3)
    assert.isUndefined(arrived[2].quiet)
    assert.lengthOf(errors, 1)
  })

  // Fails if a limiter that never answers holds the send forever: the call has a timeout.
  test('a limiter that hangs times out as a failure: stored unthrottled, logged once', async ({
    assert,
  }) => {
    const { manager, arrived, flags, limiter } = await setup()
    const errors: unknown[] = []
    const logger = (manager as any).logger
    ;(manager as any).logger = { ...logger, error: (...args: unknown[]) => errors.push(args) }
    manager[INBOX_TEST_HOOKS]().setThrottleTimeout(20)
    limiter.use = () => ({ increment: () => new Promise<never>(() => {}) })

    await manager.store(me, comment())
    await manager.store(me, comment())

    assert.deepEqual(await flags(), [false, false])
    assert.lengthOf(arrived, 2)
    assert.isUndefined(arrived[1].quiet)
    assert.lengthOf(errors, 1)
  })

  // Fails if the abandoned call's late rejection goes unhandled, or the timer outlives the call.
  test('a late answer of a timed-out limiter is ignored, and no timer is left behind', async ({
    assert,
  }) => {
    const { manager, flags, limiter } = await setup()
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      manager[INBOX_TEST_HOOKS]().setThrottleTimeout(10)
      limiter.use = () => ({
        increment: () =>
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('late')), 40)),
      })
      await manager.store(me, comment())
      await new Promise((resolve) => setTimeout(resolve, 80))
      assert.deepEqual(unhandled, [])
      assert.deepEqual(await flags(), [false])

      // An answer in time clears its timer: none of the (long) timeouts stays armed.
      const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length
      manager[INBOX_TEST_HOOKS]().setThrottleTimeout(60_000)
      limiter.use = new FakeLimiter().use.bind(new FakeLimiter())
      const before = timers()
      for (let i = 0; i < 5; i++) await manager.store(me, comment())
      assert.isAtMost(timers(), before)
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  // Fails if `throttle: {}` still resolves or asks the limiter (the provider returns early).
  test('throttle: {} with a limiter installed never makes nor asks it', async ({ assert }) => {
    let made = 0
    const limiter = new FakeLimiter()
    const { app, db } = await setupApp({
      inbox: { throttle: {} },
      providers: [
        () =>
          Promise.resolve({
            default: class {
              constructor(protected application: ApplicationService) {}
              register() {
                this.application.container.singleton('limiter.manager' as any, () => {
                  made++
                  return limiter
                })
              }
            },
          }),
      ],
    })
    apps.push(app)
    const manager = await app.container.make('inbox.manager')
    await manager.store(me, comment())
    await manager.store(me, collapsing('Sophie'))

    assert.equal(made, 0)
    assert.lengthOf(limiter.calls, 0)
    const rows = await db.from('inbox_notifications').where('throttled', true)
    assert.lengthOf(rows, 0)
  })

  // Fails if a failing limiter is asked on every send (each paying its timeout) instead of
  // resting for the cool-down, or is never asked again after it.
  test('a failing limiter is left alone for 30 s, then asked again', async ({ assert }) => {
    const { manager, flags, limiter } = await setup()
    const logger = (manager as any).logger
    const errors: unknown[] = []
    ;(manager as any).logger = { ...logger, error: (...args: unknown[]) => errors.push(args) }
    let clock = 1_000_000
    manager[INBOX_TEST_HOOKS]().setClock(() => clock)
    let asked = 0
    const use = limiter.use.bind(limiter)
    limiter.use = (...args: Parameters<typeof use>) => {
      const counter = use(...args)
      return {
        increment: (key: string) => {
          asked++
          return counter.increment(key)
        },
      }
    }
    limiter.failing = true

    await manager.store(me, comment())
    assert.equal(asked, 1)
    clock += 10_000
    await manager.store(me, comment())
    clock += 19_000
    await manager.store(me, comment())
    assert.equal(asked, 1)

    // The cool-down is over: asked again, still failing, and resting again.
    clock += 1_001
    await manager.store(me, comment())
    assert.equal(asked, 2)
    await manager.store(me, comment())
    assert.equal(asked, 2)
    assert.lengthOf(errors, 1)

    // Back up: counted again from the next try on.
    limiter.failing = false
    clock += 30_001
    await manager.store(me, comment())
    await manager.store(me, comment())
    assert.equal(asked, 4)
    assert.deepEqual(await flags(), [false, false, false, false, false, false, false])
  })

  // Fails if the "failed at" stamp is written only after the probe: every send that starts
  // while the probe waits for its timeout would probe (and wait) too.
  test('when the cool-down ends, concurrent sends probe the limiter once', async ({ assert }) => {
    const { manager, flags, limiter } = await setup()
    ;(manager as any).logger = { ...(manager as any).logger, error: () => {} }
    let clock = 1_000_000
    manager[INBOX_TEST_HOOKS]().setClock(() => clock)
    manager[INBOX_TEST_HOOKS]().setThrottleTimeout(50)
    let asked = 0
    limiter.failing = true
    const use = limiter.use.bind(limiter)
    limiter.use = (...args: Parameters<typeof use>) => {
      const counter = use(...args)
      return {
        increment: (key: string) => {
          asked++
          // After the first failure the limiter hangs: the probe waits for its timeout.
          return asked === 1 ? counter.increment(key) : new Promise<never>(() => {})
        },
      }
    }

    await manager.store(me, comment())
    assert.equal(asked, 1)

    clock += 30_001
    await Promise.all([manager.store(me, comment()), manager.store(me, comment())])
    assert.equal(asked, 2)
    assert.deepEqual(await flags(), [false, false, false])
  })

  // Fails if the response fields are misread: the real limiter's `increment` does not throw over the limit.
  test('works with the memory store of @adonisjs/limiter', async ({ assert }) => {
    const limiter = new LimiterManager({
      default: 'memory',
      stores: { memory: (options: any) => new LimiterMemoryStore(options) },
    })
    const { manager, flags, arrived } = await setup({}, limiter)

    for (let i = 0; i < 4; i++) await manager.store(me, comment())

    assert.deepEqual(await flags(), [false, false, true, true])
    assert.deepEqual(
      arrived.map((a) => a.quiet ?? false),
      [false, false, true, true]
    )
  })
})

test.group('InboxManager | quiet arrivals', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if quiet() still announces nothing on any path (plain, once, key, collapse).
  test('a quiet() send arrives quietly on every path, without a throttle', async ({ assert }) => {
    const { manager, arrived } = await setup({ throttle: {} })

    const plain = await manager.store(me, InboxMessage.make('Shh').type('test').quiet())
    const once = await manager.store(me, InboxMessage.make('Once').type('test').once('o').quiet())
    const keyed = await manager.store(me, InboxMessage.make('Key').type('test').key('k').quiet())
    const replaced = await manager.store(
      me,
      InboxMessage.make('Key 2').type('test').key('k').quiet()
    )
    const window = await manager.store(me, collapsing('Sophie').quiet())
    const joined = await manager.store(me, collapsing('Maria').quiet())

    assert.deepEqual(arrived, [
      { id: plain!.id, quiet: true },
      { id: once!.id, quiet: true },
      { id: keyed!.id, quiet: true },
      { id: replaced!.id, replaces: keyed!.id, quiet: true },
      { id: window!.id, quiet: true },
      { id: joined!.id, replaces: window!.id, quiet: true },
    ])
  })
})

test.group('InboxManager | throttle and pause', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  // Fails if the throttle and a pause together make an arrival loud again,
  // or if a paused arrival stops counting against the throttle.
  test('an arrival over the throttle during a pause stays quiet and is counted', async ({
    assert,
  }) => {
    const { manager, arrived, flags } = await setup({ pause: {} })
    await manager.pause(me, new Date(Date.now() + 3_600_000))
    await manager.store(me, comment())
    await manager.store(me, comment())
    const third = await manager.store(me, comment())
    assert.deepEqual(await flags(), [false, false, true])
    assert.deepEqual(
      arrived.map(({ quiet }) => quiet),
      [true, true, true]
    )
    assert.equal(arrived[2].id, third!.id)

    await manager.resume(me)
    await manager.store(me, comment())
    assert.equal(arrived[3].quiet, true)
    assert.deepEqual(await flags(), [false, false, true, true])
  })
})

test.group('throttleKey', () => {
  // Fails if the key is not the documented readable one.
  test('is inbox:<type>:<id>:<tenant>:<category>', ({ assert }) => {
    assert.equal(throttleKey(me, 'comments'), 'inbox:users:1::comments')
    assert.equal(
      throttleKey({ ...me, tenantId: 'org-9' }, 'comments'),
      'inbox:users:1:org-9:comments'
    )
  })

  // Fails if owners whose parts join the same way share a count, or a long key passes uncut.
  test('hashes a key that is long or whose parts hold a colon', ({ assert }) => {
    const a = throttleKey({ type: 'a:b', id: 'c', tenantId: null }, 'x')
    const b = throttleKey({ type: 'a', id: 'b:c', tenantId: null }, 'x')
    assert.notEqual(a, b)
    assert.match(a, /^inbox:h:[0-9a-f]{64}$/)
    const long = throttleKey(
      { type: 't'.repeat(100), id: 'i'.repeat(100), tenantId: 'n'.repeat(100) },
      'c'.repeat(255)
    )
    assert.match(long, /^inbox:h:[0-9a-f]{64}$/)
  })
})
