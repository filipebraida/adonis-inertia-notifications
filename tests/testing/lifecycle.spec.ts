import { test } from '@japa/runner'

import { InboxMessage } from '../../src/inbox/inbox_message.js'
import {
  assertMuted,
  assertNotMuted,
  assertNotSnoozed,
  assertSnoozed,
} from '../../src/testing/main.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * The snooze and mute helpers of `./testing`, on the suite's database. Each
 * failing case checks the message names what was expected and what was
 * found, so a helper that only fails (or only passes) is caught.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const sophie: NotifiableRef = { type: 'users', id: '2', tenantId: null }
const meInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }

const DAY = 24 * 60 * 60 * 1000

/** Fails like @japa/assert does, so a failing helper can be observed. */
const failing = () => {
  const messages: string[] = []
  return {
    messages,
    assert: {
      fail(message: string) {
        messages.push(message)
        throw new Error(message)
      },
    },
  }
}

/** The message a helper failed with, or null when it passed. */
async function failure(run: (assert: ReturnType<typeof failing>['assert']) => Promise<void>) {
  const { assert, messages } = failing()
  try {
    await run(assert)
  } catch (error) {
    // The helper throws even when `assert.fail` does not (see the toasts helpers).
    return messages[0] ?? (error as Error).message
  }
  return null
}

async function setup(inbox?: InboxConfig) {
  const { app } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  const send = async (target: NotifiableRef, group = 'thread:7') => {
    const row = await manager.store(
      target,
      InboxMessage.make('Sophie replied').type('reply').group(group)
    )
    return row!.id
  }
  return { app, manager, send }
}

test.group('testing: assertSnoozed / assertNotSnoozed', (group) => {
  group.each.teardown(async () => {
    while (apps.length) await teardownApp(apps.pop()!)
  })

  test('a running snooze passes assertSnoozed and fails assertNotSnoozed with its time', async ({
    assert,
  }) => {
    const { manager, send } = await setup()
    const id = await send(me)
    const until = new Date(Date.now() + DAY)
    await manager.snooze(me, [id], until)

    assert.isNull(await failure((fake) => assertSnoozed(fake, manager, me, id)))
    const message = await failure((fake) => assertNotSnoozed(fake, manager, me, id))
    // Fails if assertNotSnoozed stops reading snoozed_until, or stops naming it.
    assert.include(message ?? '', `Expected notification ${id} not to be snoozed`)
    assert.include(
      message ?? '',
      `snoozed until ${new Date(Math.floor(until.getTime() / 1000) * 1000).toISOString()}`
    )
  })

  test('an item never snoozed fails assertSnoozed and passes assertNotSnoozed', async ({
    assert,
  }) => {
    const { manager, send } = await setup()
    const id = await send(me)

    assert.isNull(await failure((fake) => assertNotSnoozed(fake, manager, me, id)))
    const message = await failure((fake) => assertSnoozed(fake, manager, me, id))
    assert.include(message ?? '', `Expected notification ${id} to be snoozed`)
    assert.include(message ?? '', 'it is not snoozed')
  })

  test('a snooze that ended but was not brought back yet is not snoozed, and says so', async ({
    assert,
  }) => {
    const { manager, send } = await setup()
    const id = await send(me)
    // 30 s ago: within the clock skew snooze() allows, so the row is due.
    await manager.snooze(me, [id], new Date(Date.now() - 30_000))

    const message = await failure((fake) => assertSnoozed(fake, manager, me, id))
    // Fails if the helper compares only "snoozed_until is set", not with now.
    assert.include(message ?? '', 'its snooze ended at')
    assert.include(message ?? '', 'not brought back yet')
    assert.isNull(await failure((fake) => assertNotSnoozed(fake, manager, me, id)))
    // The helper reads; it never wakes the row (a wake would give it a new id).
    const row = await manager.find(me, id)
    assert.equal(row?.id, id)
  })

  test('an archived item is not snoozed, even with a time left', async ({ assert }) => {
    const { manager, send } = await setup()
    const id = await send(me)
    await manager.snooze(me, [id], new Date(Date.now() + DAY))
    await manager.mark(me, [id], 'archive')

    const message = await failure((fake) => assertSnoozed(fake, manager, me, id))
    // Fails if the helper ignores archived_at (the server lists it in Archived only).
    assert.include(message ?? '', 'it is archived')
    assert.isNull(await failure((fake) => assertNotSnoozed(fake, manager, me, id)))
  })

  test('an id of another owner or tenant is not found, for both helpers', async ({ assert }) => {
    const { manager, send } = await setup()
    const id = await send(sophie)
    await manager.snooze(sophie, [id], new Date(Date.now() + DAY))
    const inOrg = await send(meInOrg)
    await manager.snooze(meInOrg, [inOrg], new Date(Date.now() + DAY))

    // Fails if the helpers stop scoping the read to the owner and the tenant.
    for (const [target, wanted] of [
      [me, id],
      [me, inOrg],
    ] as const) {
      const snoozed = await failure((fake) => assertSnoozed(fake, manager, target, wanted))
      assert.include(snoozed ?? '', 'it was not found')
      assert.include(snoozed ?? '', 'users:1')
      const notSnoozed = await failure((fake) => assertNotSnoozed(fake, manager, target, wanted))
      assert.include(notSnoozed ?? '', 'it was not found')
    }
    const inTenant = await failure((fake) => assertSnoozed(fake, manager, me, inOrg))
    assert.notInclude(inTenant ?? '', 'tenant')
    assert.isNull(await failure((fake) => assertSnoozed(fake, manager, meInOrg, inOrg)))
  })

  test('an id the row had before it moved to the top is followed to the row', async ({
    assert,
  }) => {
    const { manager, send } = await setup()
    const id = await send(me)
    await manager.snooze(me, [id], new Date(Date.now() - 30_000))
    await manager.wake(me)
    const { rows } = await manager.list(me)
    const [moved] = rows

    // The woken row carries the old id in its previous ids: the helper
    // finds it, and it is no longer snoozed.
    const message = await failure((fake) => assertSnoozed(fake, manager, me, id))
    assert.include(message ?? '', `found as ${moved.id}`)
    assert.include(message ?? '', 'it is not snoozed')
    assert.isNull(await failure((fake) => assertNotSnoozed(fake, manager, me, id)))
  })

  test('the helpers read the manager they are given', async ({ assert }) => {
    const { manager: real } = await setup()
    // A stand-in manager that knows one snoozed row the database lacks.
    const until = new Date(Date.now() + DAY)
    const manager = {
      config: { actions: { mute: true } },
      findByAnyId: async (_target: NotifiableRef, wanted: string) =>
        ({ id: wanted, archivedAt: null, snoozedUntil: { toJSDate: () => until } }) as any,
      isMuted: async () => true,
    }
    const id = '01a231c5-85d3-7067-ad87-1c462667fa6c'

    // Fails if the helpers read anything but the manager passed in.
    assert.isNull(await failure((fake) => assertSnoozed(fake, manager, me, id)))
    assert.isNull(await failure((fake) => assertMuted(fake, manager, me, 'thread:7')))
    const fromDb = await failure((fake) => assertSnoozed(fake, real, me, id))
    assert.include(fromDb ?? '', 'not found')
  })
})

test.group('testing: assertMuted / assertNotMuted', (group) => {
  group.each.teardown(async () => {
    while (apps.length) await teardownApp(apps.pop()!)
  })

  test('a muted group passes assertMuted and fails assertNotMuted', async ({ assert }) => {
    const { manager } = await setup()
    await manager.mute(me, 'thread:7')

    assert.isNull(await failure((fake) => assertMuted(fake, manager, me, 'thread:7')))
    const message = await failure((fake) => assertNotMuted(fake, manager, me, 'thread:7'))
    // Fails if assertNotMuted stops reading the mutes.
    assert.include(message ?? '', 'Expected the group "thread:7" not to be muted for users:1')
    assert.include(message ?? '', 'it is muted')
  })

  test('a group never muted, or unmuted, fails assertMuted', async ({ assert }) => {
    const { manager } = await setup()
    await manager.mute(me, 'thread:7')
    await manager.unmute(me, 'thread:7')

    const message = await failure((fake) => assertMuted(fake, manager, me, 'thread:7'))
    assert.include(message ?? '', 'Expected the group "thread:7" to be muted for users:1')
    assert.include(message ?? '', 'it is not muted')
    assert.isNull(await failure((fake) => assertNotMuted(fake, manager, me, 'thread:8')))
  })

  test('a mute is per owner and tenant', async ({ assert }) => {
    const { manager } = await setup()
    await manager.mute(meInOrg, 'thread:7')

    // Fails if the helpers stop scoping the mute to the tenant (decision 4).
    const message = await failure((fake) => assertMuted(fake, manager, me, 'thread:7'))
    assert.include(message ?? '', 'it is not muted')
    assert.isNull(await failure((fake) => assertMuted(fake, manager, meInOrg, 'thread:7')))
    const inOrg = await failure((fake) => assertNotMuted(fake, manager, meInOrg, 'thread:7'))
    assert.include(inOrg ?? '', 'for users:1 in tenant "org-9"')
    assert.isNull(await failure((fake) => assertNotMuted(fake, manager, sophie, 'thread:7')))
  })

  test('with muting off the stored mute still counts, and the message says muting is off', async ({
    assert,
  }) => {
    const { manager } = await setup({ actions: { mute: false } })
    await manager.mute(me, 'thread:7')
    await manager.unmute(me, 'thread:7')

    const message = await failure((fake) => assertMuted(fake, manager, me, 'thread:7'))
    // Fails if the hint about `actions.mute` is dropped from the message.
    assert.include(message ?? '', 'actions.mute is off')
  })
})
