import { test } from '@japa/runner'
import { Facteur } from '@facteurjs/core'
import { Notification } from '@facteurjs/core/types'

import { inboxChannel } from '../../src/inbox/inbox_channel.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { withInboxRules } from '../../src/inbox/with_inbox_rules.js'
import {
  assertChannelPreferenceSet,
  assertNotPaused,
  assertPaused,
  assertPreferenceSet,
  TestChannel,
} from '../../src/testing/main.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * The preference and pause helpers of `./testing`, after the reference's
 * `REF/src/Testing/InteractsWithNotificationCenter.php` (:150-195,
 * :329-370), and the test channel that records what a real send hands it.
 * Each failing case checks the message names what was expected and what
 * was found, so a helper that only fails (or only passes) is caught.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const meInOrg: NotifiableRef = { type: 'users', id: '1', tenantId: 'org-9' }

const HOUR = 3_600_000

const CONFIG: InboxConfig = {
  categories: {
    billing: { label: 'Billing' },
    product: { label: 'Product updates', optIn: true, channels: ['inbox'] },
    account: { label: 'Account', locked: true },
  },
  preferences: {
    channels: {
      inbox: { label: 'In the app', globalSwitch: false },
      mail: { label: 'Email' },
    },
  },
  pause: {},
}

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
    return messages[0] ?? (error as Error).message
  }
  return null
}

async function setup(inbox: InboxConfig = CONFIG) {
  const { app } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  return { app, manager }
}

test.group('testing: assertPreferenceSet', (group) => {
  group.each.teardown(async () => {
    while (apps.length) await teardownApp(apps.pop()!)
  })

  // Fails if the helper does not read the effective choice: the default
  // (on, off for opt-in) without a stored row, then what was saved.
  test('passes on the effective choice and fails on the other value', async ({ assert }) => {
    const { manager } = await setup()
    assert.isNull(
      await failure((a) => assertPreferenceSet(a, manager, me, 'billing', 'mail', true))
    )
    assert.isNull(
      await failure((a) => assertPreferenceSet(a, manager, me, 'product', 'inbox', false))
    )

    await manager.setPreferences(me, { preferences: { billing: { mail: false } } })
    assert.isNull(
      await failure((a) => assertPreferenceSet(a, manager, me, 'billing', 'mail', false))
    )
    const message = await failure((a) =>
      assertPreferenceSet(a, manager, me, 'billing', 'mail', true)
    )
    assert.include(message ?? '', 'Expected "billing" on "mail" to be on for users:1')
    assert.include(message ?? '', 'but it is off')
  })

  // Fails if the helper reads another tenant's choices.
  test('reads the choices of the target tenant', async ({ assert }) => {
    const { manager } = await setup()
    await manager.setPreferences(meInOrg, { preferences: { billing: { inbox: false } } })
    assert.isNull(
      await failure((a) => assertPreferenceSet(a, manager, meInOrg, 'billing', 'inbox', false))
    )
    assert.isNull(
      await failure((a) => assertPreferenceSet(a, manager, me, 'billing', 'inbox', true))
    )
    const message = await failure((a) =>
      assertPreferenceSet(a, manager, meInOrg, 'billing', 'inbox', true)
    )
    assert.include(message ?? '', 'users:1 in tenant "org-9"')
  })

  // Fails if a typo in a category or a channel reads as "off" (or "on").
  test('fails for an unknown category or a channel the category does not offer', async ({
    assert,
  }) => {
    const { manager } = await setup()
    for (const enabled of [true, false]) {
      const unknown = await failure((a) =>
        assertPreferenceSet(a, manager, me, 'biling', 'mail', enabled)
      )
      assert.include(unknown ?? '', 'the category "biling" is not in the preferences table')
      assert.include(unknown ?? '', 'billing, product, account')
      const offered = await failure((a) =>
        assertPreferenceSet(a, manager, me, 'product', 'mail', enabled)
      )
      assert.include(offered ?? '', 'the category "product" does not offer the channel "mail"')
      assert.include(offered ?? '', 'it offers: inbox')
    }
  })

  // Fails if a locked category reads as anything but on.
  test('a locked category is always on', async ({ assert }) => {
    const { manager } = await setup()
    assert.isNull(
      await failure((a) => assertPreferenceSet(a, manager, me, 'account', 'mail', true))
    )
    const message = await failure((a) =>
      assertPreferenceSet(a, manager, me, 'account', 'mail', false)
    )
    assert.include(message ?? '', 'but it is on (the category is locked)')
  })

  // Fails if the helper passes, or names a missing category, while
  // preferences are off: say why instead.
  test('fails while preferences are off', async ({ assert }) => {
    const { manager } = await setup({ categories: { billing: { label: 'Billing' } } })
    const message = await failure((a) =>
      assertPreferenceSet(a, manager, me, 'billing', 'inbox', true)
    )
    assert.include(message ?? '', 'preferences are off')
  })
})

test.group('testing: assertChannelPreferenceSet', (group) => {
  group.each.teardown(async () => {
    while (apps.length) await teardownApp(apps.pop()!)
  })

  // Fails if the helper reads anything but the channel's own switch.
  test("passes on the channel's switch and fails on the other value", async ({ assert }) => {
    const { manager } = await setup()
    assert.isNull(await failure((a) => assertChannelPreferenceSet(a, manager, me, 'mail', true)))
    await manager.setPreferences(me, { channels: { mail: false } })
    assert.isNull(await failure((a) => assertChannelPreferenceSet(a, manager, me, 'mail', false)))
    const message = await failure((a) => assertChannelPreferenceSet(a, manager, me, 'mail', true))
    assert.include(message ?? '', 'Expected the channel "mail" to be on for users:1')
    assert.include(message ?? '', 'but it is off')
    // The category choice under it is kept.
    assert.isNull(
      await failure((a) => assertPreferenceSet(a, manager, me, 'billing', 'mail', true))
    )
  })

  // Fails if a channel without a switch, or an unknown one, reads as on.
  test('fails for a channel without a switch or not configured', async ({ assert }) => {
    const { manager } = await setup()
    const noSwitch = await failure((a) => assertChannelPreferenceSet(a, manager, me, 'inbox', true))
    assert.include(noSwitch ?? '', 'the channel "inbox" has no switch (globalSwitch: false)')
    const unknown = await failure((a) => assertChannelPreferenceSet(a, manager, me, 'sms', true))
    assert.include(unknown ?? '', 'the channel "sms" is not in the preferences table')
    assert.include(unknown ?? '', 'inbox, mail')
  })

  test('fails while preferences are off', async ({ assert }) => {
    const { manager } = await setup({ pause: {} })
    const message = await failure((a) => assertChannelPreferenceSet(a, manager, me, 'mail', true))
    assert.include(message ?? '', 'preferences are off')
  })
})

test.group('testing: assertPaused / assertNotPaused', (group) => {
  group.each.teardown(async () => {
    while (apps.length) await teardownApp(apps.pop()!)
  })

  // Fails if the helpers do not read the running pause.
  test('a running pause passes assertPaused and fails assertNotPaused', async ({ assert }) => {
    const { manager } = await setup()
    const until = new Date(Date.now() + HOUR)
    await manager.pause(me, until)

    assert.isNull(await failure((a) => assertPaused(a, manager, me)))
    assert.isNull(await failure((a) => assertPaused(a, manager, me, until)))
    // The pause is the person's: it holds in every tenant.
    assert.isNull(await failure((a) => assertPaused(a, manager, meInOrg, until)))
    const message = await failure((a) => assertNotPaused(a, manager, me))
    assert.include(message ?? '', 'Expected users:1 not to be paused')
    assert.include(message ?? '', `paused until ${until.toISOString()}`)
  })

  // Fails if `until` is compared to the millisecond, or not compared.
  test('compares the end to the second', async ({ assert }) => {
    const { manager } = await setup()
    const until = new Date(Math.floor((Date.now() + HOUR) / 1000) * 1000 + 300)
    await manager.pause(me, until)
    const sameSecond = new Date(until.getTime() - 300)
    assert.isNull(await failure((a) => assertPaused(a, manager, me, sameSecond)))
    const other = new Date(until.getTime() + 60_000)
    const message = await failure((a) => assertPaused(a, manager, me, other))
    assert.include(message ?? '', `Expected users:1 to be paused until ${other.toISOString()}`)
    assert.include(message ?? '', `but it is paused until ${until.toISOString()}`)
  })

  // Fails if a resumed or never-started pause reads as paused.
  test('no pause passes assertNotPaused and fails assertPaused', async ({ assert }) => {
    const { manager } = await setup()
    assert.isNull(await failure((a) => assertNotPaused(a, manager, me)))
    await manager.pause(me, new Date(Date.now() + HOUR))
    await manager.resume(me)
    assert.isNull(await failure((a) => assertNotPaused(a, manager, me)))
    const message = await failure((a) => assertPaused(a, manager, me))
    assert.include(message ?? '', 'Expected users:1 to be paused, but it is not paused')
  })

  // Fails if either helper passes while pausing is off: a stored pause
  // does nothing then.
  test('both fail while pausing is off', async ({ assert }) => {
    const { manager } = await setup({ categories: { billing: { label: 'Billing' } } })
    await manager.pause(me, new Date(Date.now() + HOUR))
    for (const run of [
      (a: ReturnType<typeof failing>['assert']) => assertPaused(a, manager, me),
      (a: ReturnType<typeof failing>['assert']) => assertNotPaused(a, manager, me),
    ]) {
      const message = await failure(run)
      assert.include(message ?? '', 'pausing is off (no "pause" in config/inbox.ts)')
    }
  })
})

/** A billing notice by mail and in the app, with the rules of every channel. */
class InvoicePaid extends withInboxRules(Notification<any, {}>) {
  static options = {
    name: 'InvoicePaid',
    category: 'billing',
    deliverBy: { inbox: true, mail: true } as Record<string, boolean>,
  }

  asInboxMessage() {
    return InboxMessage.make('Invoice paid').from(this)
  }

  asMailMessage() {
    return { subject: 'Invoice paid' }
  }
}

test.group('testing: TestChannel', (group) => {
  group.each.teardown(async () => {
    while (apps.length) await teardownApp(apps.pop()!)
  })

  // Fails if the channel stops recording what a send hands it, or cannot
  // stand where config/notifications.ts expects a channel provider.
  test('records each send and stands in for a channel provider', async ({ assert }) => {
    const { app, manager } = await setup()
    const mail = new TestChannel('mail')
    assert.equal(mail.name, 'mail')
    assert.equal(mail.type, 'provider')
    assert.strictEqual(await mail.resolver(app), mail)

    const facteur = new Facteur({
      channels: { inbox: await inboxChannel().resolver(app), mail } as any,
      discoverer: { searchDirectory: new URL('../fixtures/notifications/', import.meta.url) },
    })
    const user = {
      id: 1,
      notificationTargets: () => ({ inbox: { notifiableId: '1' }, mail: { to: 'me@x.test' } }),
    }

    await facteur.notification(InvoicePaid).params({}).to(user).send()
    assert.lengthOf(mail.sent, 1)
    assert.deepEqual(mail.sent[0].message, { subject: 'Invoice paid' })
    assert.deepEqual(mail.sent[0].targets, { to: 'me@x.test' })
    assert.strictEqual(mail.sent[0].to, user)
    assert.isUndefined(mail.sent[0].tenantId)

    // A real send applies the preferences: Facteur's fake() would not.
    await manager.setPreferences(me, { preferences: { billing: { mail: false } } })
    mail.clear()
    await facteur.notification(InvoicePaid).params({}).to(user).send()
    assert.lengthOf(mail.sent, 0)
    const { rows } = await manager.list(me)
    assert.lengthOf(rows, 2)
  })
})
