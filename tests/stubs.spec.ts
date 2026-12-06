import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { test } from '@japa/runner'
import { compile } from 'tempura'

import string from '@adonisjs/core/helpers/string'

import { stubsRoot } from '../stubs/main.js'

/** Mirrors how AdonisJS renders a stub: data keys become template props. */
function render(source: string, dialect: 'mysql' | 'other' | 'any' = 'other'): string {
  const data = {
    app: {
      migrationsPath: (name: string) => `database/migrations/${name}`,
      configPath: (name: string) => `config/${name}`,
      makePath: (...parts: string[]) => parts.join('/'),
    },
    string,
    folder: 'database/migrations',
    name: 'InvoicePaid',
    time: 1700000000000,
    dialect,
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
    // The inbox and its mutes only: each feature has a migration of its own.
    assert.include(output, "mutesTableName = 'inbox_mutes'")
    assert.isBelow(
      output.indexOf('dropTable(this.mutesTableName)'),
      output.indexOf('dropTable(this.tableName)')
    )
    for (const table of [
      'inbox_preferences',
      'inbox_push_subscriptions',
      'inbox_digest_items',
      'inbox_announcements',
    ]) {
      assert.notInclude(output, table)
    }
  })

  // Fails if a migration carries another database's code: a Postgres app
  // would read MySQL's collation, a MySQL app would lose it, and an app
  // whose database configure could not read would get neither.
  test('migration stubs carry only the code of the app database', ({ assert }) => {
    for (const name of [
      'inbox_notifications',
      'inbox_lifecycle',
      'inbox_preferences',
      'inbox_push_subscriptions',
      'inbox_digest_items',
      'inbox_announcements',
    ]) {
      const source = readFileSync(join(stubsRoot, `make/migration/${name}.stub`), 'utf8')
      const other = render(source, 'other')
      assert.notInclude(other, 'utf8mb4', name)
      assert.notInclude(other, 'exact(', name)
      assert.notMatch(other, /mysql/i, name)

      const mysql = render(source, 'mysql')
      const creates = mysql.match(/createTable\(/g)!.length
      assert.equal(mysql.match(/table\.collate\('utf8mb4_0900_bin'\)/g)?.length, creates, name)
      assert.notInclude(mysql, 'exact(', name)
      assert.notInclude(mysql, 'dialect.name', name)

      const any = render(source, 'any')
      assert.equal(any.match(/ {6}exact\(table\)/g)?.length, creates, name)
      assert.include(any, "this.db.dialect.name !== 'mysql'", name)
    }
  })

  // Fails if a migration stub ignores the folder configure picks: an app whose
  // migrations live in a module would get a file its migrate never runs.
  test('migration stubs publish into the given folder', ({ assert }) => {
    const data = {
      app: { makePath: (...parts: string[]) => parts.join('/') },
      folder: 'app/notifications/database/migrations',
      time: 1700000000000,
      dialect: 'other',
      exports: (value: unknown) => `<!--EXPORT_START-->${JSON.stringify(value)}<!--EXPORT_END-->`,
    }
    for (const [name, file] of [
      ['inbox_notifications', 'create_inbox_notifications_table'],
      ['inbox_lifecycle', 'inbox_lifecycle'],
      ['inbox_preferences', 'inbox_preferences'],
      ['inbox_push_subscriptions', 'inbox_push_subscriptions'],
      ['inbox_digest_items', 'inbox_digest_items'],
      ['inbox_announcements', 'inbox_announcements'],
    ]) {
      const source = readFileSync(join(stubsRoot, `make/migration/${name}.stub`), 'utf8')
      const output = compile(source, { props: Object.keys(data) })(data)
      assert.include(
        output,
        `"to":"app/notifications/database/migrations/1700000000000_${file}.ts"`,
        name
      )
    }
  })

  // Fails if the preferences stub stops rendering or loses its table.
  test('preferences migration stub renders its destination and creates only its table', async ({
    assert,
  }) => {
    const source = await readFile(join(stubsRoot, 'make/migration/inbox_preferences.stub'), 'utf8')
    assert.notInclude(source, '`')
    const output = render(source)
    assert.include(output, '"to":"database/migrations/1700000000000_inbox_preferences.ts"')
    assert.include(output, 'createTable(this.tableName')
    assert.include(output, "tableName = 'inbox_preferences'")
    assert.notInclude(output, 'inbox_notifications')
    assert.notInclude(output, 'table.json(')
  })

  // Fails if the digest items stub stops rendering or loses its table.
  test('digest items migration stub renders its destination and creates only its table', async ({
    assert,
  }) => {
    const source = await readFile(join(stubsRoot, 'make/migration/inbox_digest_items.stub'), 'utf8')
    assert.notInclude(source, '`')
    const output = render(source)
    assert.include(output, '"to":"database/migrations/1700000000000_inbox_digest_items.ts"')
    assert.include(output, 'createTable(this.tableName')
    assert.include(output, "tableName = 'inbox_digest_items'")
    assert.notInclude(output, 'inbox_notifications')
    assert.notInclude(output, 'table.json(')
  })

  // Fails if the announcements stub stops rendering or loses a table.
  test('announcements migration stub renders its destination and creates only its tables', async ({
    assert,
  }) => {
    const source = await readFile(
      join(stubsRoot, 'make/migration/inbox_announcements.stub'),
      'utf8'
    )
    assert.notInclude(source, '`')
    const output = render(source)
    assert.include(output, '"to":"database/migrations/1700000000000_inbox_announcements.ts"')
    assert.include(output, "tableName = 'inbox_announcements'")
    assert.include(output, "statesTableName = 'inbox_announcement_states'")
    assert.include(output, 'createTable(this.tableName')
    assert.include(output, 'createTable(this.statesTableName')
    assert.isBelow(
      output.indexOf('dropTable(this.statesTableName)'),
      output.indexOf('dropTable(this.tableName)')
    )
    assert.notInclude(output, 'inbox_notifications')
    assert.notInclude(output, 'inbox_digest_items')
    assert.notInclude(output, 'table.json(')
  })

  // Fails if the alter stub stops rendering (tempura chokes on a backtick
  // in a comment) or loses its destination.
  test('lifecycle migration stub renders its destination and alters the table', async ({
    assert,
  }) => {
    for (const name of ['inbox_notifications', 'inbox_lifecycle', 'inbox_push_subscriptions']) {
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
    assert.include(output, "// preferencesTable: 'inbox_preferences'")
    assert.include(output, '// throttle: {')
    assert.include(output, "// throttleStore: 'redis'")
    assert.include(output, 'All, Unread, Snoozed and Archived')
    // Fails if preferences and pause are missing from the stub, or shown on:
    // both stay off until uncommented.
    assert.include(output, '// preferences: {')
    assert.include(output, "//     inbox: { label: 'In the app' },")
    assert.include(output, "account: { label: 'Account', locked: true }")
    assert.include(output, "// pause: { presets: [30, 60, 120, 'tomorrow'] },")
    // Fails if the Stage 6 options are missing from the stub, or shown on.
    assert.include(output, "// digestTable: 'inbox_digest_items'")
    assert.include(output, '// timezoneOf: async (owner)')
    assert.include(output, '// notificationHours: {')
    assert.include(output, '// digests: {')
    assert.include(output, "//   channels: ['mail'],")
    assert.include(output, "//   time: '08:00',")
    assert.include(output, '//   notifiableOf: async (owner)')
    assert.include(output, 'npm install luxon')
    assert.include(output, 'inbox:digests:send')
    // Fails if the Stage 7 options are missing from the stub, or shown on.
    assert.include(output, '// announcements: {')
    assert.include(output, '//   audiences: {')
    assert.include(output, '//   broadcast: false,')
    assert.include(output, '//   spread: 1000,')
    assert.include(output, '//   audienceTimeout: 1000,')
    assert.include(output, "// announcementsTable: 'inbox_announcements'")
    assert.include(output, "// announcementStatesTable: 'inbox_announcement_states'")
    assert.notMatch(output, /^\s*announcements:/m)
    // Final review B, I-3: fails if a hook example leads to a model imported
    // at the top of config/inbox.ts (its imports wait for the boot, which
    // waits for this config): every hook imports the model when it runs.
    assert.notInclude(output, 'User.find(')
    assert.include(output, "await import('#models/user')")
    // Regression: tempura 0.4.1 (the engine Adonis uses) failed to compile this
    // stub while a comment in it contained backticks.
    assert.include(output, 'inbox:prune')
    assert.notInclude(source, '`')
  })
})
