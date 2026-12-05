import { test } from '@japa/runner'

import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import { assertAnnouncementHidden, assertAnnouncementVisible } from '../../src/testing/main.js'
import type { InboxConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

/**
 * The announcement helpers of `./testing` (decision 14), after the
 * reference's `REF/docs/notification-center/testing.md:30-45`: they read
 * the same visibility query as the notification center, and match by the
 * untranslated key and by the values (decision I-1 of Stage 5). Each one
 * passes when it should and fails when it should, and each failure is
 * read for what it says was found.
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: null }

const CONFIG: InboxConfig = {
  announcements: { audiences: { onlyMe: (owner) => owner.id === '1' } },
}

/** Fails like @japa/assert does, so a failing helper can be observed. */
type Failing = { fail(message: string): never }

async function failure(run: (assert: Failing) => unknown) {
  const messages: string[] = []
  const assert: Failing = {
    fail(message: string): never {
      messages.push(message)
      throw new Error(message)
    },
  }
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
  manager[INBOX_TEST_HOOKS]().setClock(() => Date.parse('2027-03-01T10:00:00.000Z'))
  return { manager }
}

test.group('testing | announcement helpers', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('assertAnnouncementVisible passes by the untranslated key, by the values and with no matcher', async ({
    assert,
  }) => {
    const { manager } = await setup()
    const published = await manager.announcements.publish(
      InboxMessage.make('announcements.maintenance', { day: 'Sunday' }),
      { audience: 'onlyMe' }
    )
    await assertAnnouncementVisible(assert, manager, me)
    await assertAnnouncementVisible(assert, manager, me, 'announcements.maintenance')
    await assertAnnouncementVisible(assert, manager, me, published.id)
    await assertAnnouncementVisible(
      assert,
      manager,
      me,
      (row) => row.data.titleValues.day === 'Sunday' && row.readAt === null
    )
  })

  test('assertAnnouncementVisible fails, listing what is visible', async ({ assert }) => {
    const { manager } = await setup()
    const published = await manager.announcements.publish(
      InboxMessage.make('announcements.maintenance', { day: 'Sunday' })
    )
    const wrongKey = await failure((fails) =>
      assertAnnouncementVisible(fails, manager, me, 'announcements.other')
    )
    assert.include(wrongKey, 'Expected an announcement matching "announcements.other"')
    assert.include(wrongKey, 'users:1')
    assert.include(wrongKey, `${published.id} "announcements.maintenance"`)

    const wrongValue = await failure((fails) =>
      assertAnnouncementVisible(fails, manager, me, (row) => row.data.titleValues.day === 'Monday')
    )
    assert.include(wrongValue, 'Expected an announcement matching the predicate')
    assert.include(wrongValue, `${published.id} "announcements.maintenance"`)

    await manager.announcements.withdraw(published.id)
    const none = await failure((fails) => assertAnnouncementVisible(fails, manager, me))
    assert.include(none, 'but none is visible')
  })

  test('assertAnnouncementVisible fails for a person outside the audience', async ({ assert }) => {
    const { manager } = await setup()
    await manager.announcements.publish(InboxMessage.make('announcements.maintenance'), {
      audience: 'onlyMe',
    })
    const message = await failure((fails) =>
      assertAnnouncementVisible(fails, manager, other, 'announcements.maintenance')
    )
    assert.include(message, 'users:2')
    assert.include(message, 'none is visible')
  })

  test('assertAnnouncementHidden passes when nothing matches and fails naming the match', async ({
    assert,
  }) => {
    const { manager } = await setup()
    const published = await manager.announcements.publish(
      InboxMessage.make('announcements.maintenance', { day: 'Sunday' }),
      { audience: 'onlyMe', tenantId: 'org-9' }
    )
    await assertAnnouncementHidden(assert, manager, other, 'announcements.maintenance')
    await assertAnnouncementHidden(assert, manager, me, 'announcements.maintenance')
    const meInOrg = { ...me, tenantId: 'org-9' }
    await assertAnnouncementHidden(assert, manager, meInOrg, 'announcements.other')
    await assertAnnouncementHidden(
      assert,
      manager,
      meInOrg,
      (row) => row.data.titleValues.day === 'Monday'
    )

    const message = await failure((fails) =>
      assertAnnouncementHidden(fails, manager, meInOrg, 'announcements.maintenance')
    )
    assert.include(message, 'Expected no announcement matching "announcements.maintenance"')
    assert.include(message, 'users:1 in tenant "org-9"')
    assert.include(message, `${published.id} "announcements.maintenance"`)
  })

  test('a predicate matches only when it returns true itself, as the other helpers', async ({
    assert,
  }) => {
    const { manager } = await setup()
    await manager.announcements.publish(InboxMessage.make('announcements.maintenance'), {
      audience: 'onlyMe',
    })
    // An async predicate answers a promise, which is truthy for every row:
    // fails if a truthy answer counts as a match.
    const forgotten = (async () => false) as unknown as () => boolean
    await assertAnnouncementHidden(assert, manager, me, forgotten)
    const message = await failure((fails) =>
      assertAnnouncementVisible(fails, manager, me, forgotten)
    )
    assert.include(message, 'Expected an announcement matching the predicate')
  })

  test('both fail while announcements are off', async ({ assert }) => {
    const { manager } = await setup({})
    const visible = await failure((fails) => assertAnnouncementVisible(fails, manager, me))
    assert.include(visible, 'announcements are off')
    const hidden = await failure((fails) =>
      assertAnnouncementHidden(fails, manager, me, 'announcements.maintenance')
    )
    assert.include(hidden, 'announcements are off')
  })
})
