import { test } from '@japa/runner'
import { compose } from '@adonisjs/core/helpers'
import { BaseModel, column } from '@adonisjs/lucid/orm'

import { withInbox } from '../../index.js'
import { InboxMessage } from '../../src/inbox/inbox_message.js'
import type { NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'

class User extends compose(BaseModel, withInbox()) {
  @column({ isPrimary: true })
  declare id: number
}

test.group('withInbox', (group) => {
  let app: Awaited<ReturnType<typeof setupApp>>['app'] | null = null
  group.each.teardown(async () => {
    if (app) await teardownApp(app)
    app = null
  })

  test('inbox() and inboxCounts() follow the manager for the same user', async ({ assert }) => {
    const setup = await setupApp()
    app = setup.app
    const manager = await app.container.make('inbox.manager')
    const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }

    for (let i = 0; i < 3; i++) await manager.store(me, InboxMessage.make(`m${i}`).type('t'))
    await manager.store({ ...me, id: '2' }, InboxMessage.make('other').type('t'))
    await manager.store({ ...me, tenantId: 'org-9' }, InboxMessage.make('org').type('t'))
    const [first] = await manager.query(me)
    await manager.mark(me, [first.id], 'read')

    const user = new User()
    user.id = 1

    assert.deepEqual(await user.inboxCounts(), await manager.counts(me))
    assert.deepEqual(await user.inboxCounts(), { unread: 2, unseen: 2 })
    assert.lengthOf(await user.inbox(), 3)
    assert.lengthOf(await user.inbox().whereNull('read_at'), 2)
  })
})
