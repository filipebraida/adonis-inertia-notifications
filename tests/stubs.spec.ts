import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { test } from '@japa/runner'
import { compile } from 'tempura'

import string from '@adonisjs/core/helpers/string'

import { stubsRoot } from '../stubs/main.js'

/** Mirrors how AdonisJS renders a stub: data keys become template props. */
function render(source: string): string {
  const data = {
    app: {
      migrationsPath: (name: string) => `database/migrations/${name}`,
      configPath: (name: string) => `config/${name}`,
      makePath: (...parts: string[]) => parts.join('/'),
    },
    string,
    name: 'InvoicePaid',
    time: 1700000000000,
    exports: (value: unknown) => `<!--EXPORT_START-->${JSON.stringify(value)}<!--EXPORT_END-->`,
  }
  return compile(source, { props: Object.keys(data) })(data).trim()
}

test.group('stubs', () => {
  test('migration stub renders its destination and table', async ({ assert }) => {
    const source = await readFile(
      join(stubsRoot, 'make/migration/inbox_notifications.stub'),
      'utf8'
    )
    const output = render(source)
    assert.include(
      output,
      '"to":"database/migrations/1700000000000_create_inbox_notifications_table.ts"'
    )
    assert.include(output, 'inbox_notifications')
    assert.include(output, 'BaseSchema')
    // Postgres apps want jsonb (indexable, and what their lint rules ask
    // for); knex maps it to json or text elsewhere.
    assert.include(output, "table.jsonb('data')")
    assert.notInclude(output, 'table.json(')
  })

  // Fails if the alter stub stops rendering (tempura chokes on a backtick
  // in a comment) or loses its destination.
  test('lifecycle migration stub renders its destination and alters the table', async ({
    assert,
  }) => {
    for (const name of ['inbox_notifications', 'inbox_lifecycle']) {
      const source = await readFile(join(stubsRoot, `make/migration/${name}.stub`), 'utf8')
      assert.notInclude(source, '`', name)
    }
    const source = await readFile(join(stubsRoot, 'make/migration/inbox_lifecycle.stub'), 'utf8')
    const output = render(source)
    assert.include(output, '"to":"database/migrations/1700000000000_inbox_lifecycle.ts"')
    assert.include(output, 'alterTable(this.tableName')
    assert.include(output, 'createTable(this.mutesTableName')
  })

  test('notification stub renders an inbox-aware notification class', async ({ assert }) => {
    const source = await readFile(join(stubsRoot, 'make/notification.stub'), 'utf8')
    const output = render(source)
    assert.include(output, 'app/notifications/invoice_paid_notification.ts')
    assert.include(output, 'export default class InvoicePaidNotification extends Notification')
    assert.include(output, "from '@facteurjs/adonisjs/types'")
    assert.include(output, "from 'adonis-inertia-notifications'")
    assert.include(output, "name: 'Invoice paid'")
    assert.include(output, 'deliverBy: { inbox: true }')
    assert.include(output, 'asInboxMessage()')
    assert.include(output, '.from(this)')
  })

  test('config stub lists every option with its default', async ({ assert }) => {
    const source = await readFile(join(stubsRoot, 'config/inbox.stub'), 'utf8')
    const output = render(source)
    assert.include(output, '"to":"config/inbox.ts"')
    assert.include(output, 'defineConfig({')
    assert.include(output, "// routePrefix: '/_notifications'")
    assert.include(output, '// pruneAfterDays: 90')
    assert.include(output, "// realtime: 'auto'")
    // Fails if the stage 3 options are missing from the stub: the actions
    // and the tabs comment must know snooze and mute, and the mutes table and
    // the throttle must be there to uncomment.
    assert.include(output, 'snooze: true, mute: true')
    assert.include(output, "// mutesTable: 'inbox_mutes'")
    assert.include(output, '// throttle: {')
    assert.include(output, "// throttleStore: 'redis'")
    assert.include(output, 'All, Unread, Snoozed and Archived')
    // Regression: tempura 0.4.1 (the engine Adonis uses) failed to compile this
    // stub while a comment in it contained backticks.
    assert.include(output, 'inbox:prune')
    assert.notInclude(source, '`')
  })
})
