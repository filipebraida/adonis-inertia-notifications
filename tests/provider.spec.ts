import { test } from '@japa/runner'
import { InboxManager } from '../src/inbox/inbox_manager.js'
import { setupApp, teardownApp } from './helpers.js'

test.group('NotificationsProvider', () => {
  test('registers inbox.manager with the configured values', async ({ assert }) => {
    const { app } = await setupApp({ inbox: { perPage: 30 } })
    const manager = await app.container.make('inbox.manager')
    assert.instanceOf(manager, InboxManager)
    assert.equal(manager.config.table, 'inbox_notifications')
    assert.equal(manager.config.perPage, 30)
    await teardownApp(app)
  })

  test('falls back to the defaults when config/inbox is missing', async ({ assert }) => {
    const { app } = await setupApp()
    const manager = await app.container.make('inbox.manager')
    assert.equal(manager.config.perPage, 20)
    await teardownApp(app)
  })
})
