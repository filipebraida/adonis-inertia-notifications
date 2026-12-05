import { readFile, rm } from 'node:fs/promises'

import { test } from '@japa/runner'
import { Kernel } from '@adonisjs/core/ace'
import { IgnitorFactory } from '@adonisjs/core/factories'
import { DateTime } from 'luxon'

import InboxPrune from '../commands/inbox_prune.ts'
import MakeInboxNotification from '../commands/make_inbox_notification.ts'
import { getCommand, getMetaData } from '../commands/main.ts'
import { InboxMessage } from '../src/inbox/inbox_message.ts'
import { scratchDir, setupApp, teardownApp } from './helpers.ts'

test.group('commands | index', () => {
  test('exposes every command', async ({ assert }) => {
    const meta = await getMetaData()
    assert.sameMembers(
      meta.map((item) => item.commandName),
      [
        'inbox:prune',
        'inbox:unsnooze',
        'inbox:send',
        'inbox:digests:send',
        'inbox:announce',
        'inbox:announcements:withdraw',
        'inbox:push:vapid',
        'inbox:push:check',
        'inbox:push:test',
        'make:inbox-notification',
      ]
    )
    const prune = meta.find((item) => item.commandName === 'inbox:prune')!
    assert.strictEqual(await getCommand(prune), InboxPrune)
    assert.isNull(await getCommand({ commandName: 'nope' } as never))
  })
})

test.group('commands | inbox:prune', () => {
  // Final review A, m-2 (decision 5, kept): --days also ends announcements
  // older than that, whether or not they have an end; the help says so.
  test('--days says in its help that it also deletes older announcements', ({ assert }) => {
    const days = InboxPrune.flags.find((flag) => flag.name === 'days')!
    assert.match(days.description ?? '', /announcements/i)
    assert.match(days.description ?? '', /without an end|no end|even/i)
  })

  test('--days=30 deletes read rows older than 30 days and keeps new ones', async ({ assert }) => {
    const { app, db } = await setupApp()
    const manager = await app.container.make('inbox.manager')
    const target = { type: 'users', id: '1', tenantId: null }

    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const row = await manager.store(target, InboxMessage.make(`Item ${i}`).type('test'))
      ids.push(row!.id)
    }
    const old = DateTime.now().minus({ days: 60 }).toFormat('yyyy-MM-dd HH:mm:ss')
    const recent = DateTime.now().minus({ days: 1 }).toFormat('yyyy-MM-dd HH:mm:ss')
    await db
      .connection()
      .from('inbox_notifications')
      .whereIn('id', [ids[0], ids[1]])
      .update({ read_at: old })
    await db
      .connection()
      .from('inbox_notifications')
      .where('id', ids[2])
      .update({ read_at: recent })

    // A bare kernel: the app's "ace" binding would also load this repo's
    // own commands/ folder through the file-system loader.
    const ace = new Kernel(app)
    ace.ui.switchMode('raw')
    const command = await ace.create(InboxPrune, ['--days=30'])
    await command.exec()

    assert.equal(command.exitCode ?? 0, 0)
    assert.include(
      ace.ui.logger
        .getLogs()
        .map((log) => log.message)
        .join('\n'),
      'Deleted 2'
    )
    const left = await db.connection().from('inbox_notifications').count('* as total')
    assert.equal(Number(left[0].total), 1)
    await teardownApp(app)
  })

  // Stage 7 Task 6 review m-4. Fails if --days 0 runs: it would delete
  // every read notification and, with announcements, every live one.
  // Final review A, m-3: a count that overflows a Date is refused too.
  // Final re-review I-2: 400 000 days put the cutoff in the year 931,
  // which SQLite compared as text, after every row: everything went.
  for (const days of ['0', '-1', '-0.5', '365001', '400000', '100000001']) {
    test(`--days ${days} is refused with exit 1 and nothing deleted`, async ({
      assert,
      cleanup,
    }) => {
      const { app, db } = await setupApp({ inbox: { announcements: {} } })
      cleanup(() => teardownApp(app))
      const manager = await app.container.make('inbox.manager')
      const target = { type: 'users', id: '1', tenantId: null }
      const row = await manager.store(target, InboxMessage.make('Item').type('test'))
      await manager.mark(target, [row!.id], 'read')
      await manager.announcements.publish(InboxMessage.make('live'))

      const ace = new Kernel(app)
      ace.ui.switchMode('raw')
      const command = await ace.create(InboxPrune, ['--days', days])
      await command.exec()

      assert.equal(command.exitCode, 1)
      assert.include(
        ace.ui.logger
          .getLogs()
          .map((log) => log.message)
          .join('\n'),
        '--days must be a positive number of days'
      )
      const left = await db.connection().from('inbox_notifications').count('* as total')
      assert.equal(Number(left[0].total), 1)
      assert.lengthOf(await db.connection().from('inbox_announcements'), 1)
    })
  }

  // Final re-review I-2: the bound itself runs, and deletes nothing recent.
  test('--days 365000 runs and keeps every recent row', async ({ assert, cleanup }) => {
    const { app, db } = await setupApp({ inbox: { announcements: {} } })
    cleanup(() => teardownApp(app))
    const manager = await app.container.make('inbox.manager')
    const target = { type: 'users', id: '1', tenantId: null }
    const row = await manager.store(target, InboxMessage.make('Item').type('test'))
    await manager.mark(target, [row!.id], 'read')
    await manager.announcements.publish(InboxMessage.make('live'))

    const ace = new Kernel(app)
    ace.ui.switchMode('raw')
    const command = await ace.create(InboxPrune, ['--days', '365000'])
    await command.exec()

    assert.equal(command.exitCode ?? 0, 0)
    const left = await db.connection().from('inbox_notifications').count('* as total')
    assert.equal(Number(left[0].total), 1)
    assert.lengthOf(await db.connection().from('inbox_announcements'), 1)
  })
})

test.group('commands | make:inbox-notification', (group) => {
  /** The scratch app: a folder of its own per test and run (see `scratchDir`). */
  let root: URL

  group.each.setup(async () => {
    root = await scratchDir('make-app')
  })
  group.each.teardown(async () => {
    await rm(root, { recursive: true, force: true })
  })

  async function make(name: string) {
    const ignitor = new IgnitorFactory().withCoreConfig().withCoreProviders().create(root)
    const app = ignitor.createApp('console')
    await app.init()
    await app.boot()
    const ace = await app.container.make('ace')
    ace.ui.switchMode('raw')
    const command = await ace.create(MakeInboxNotification, [name])
    await command.exec()
  }

  for (const name of [
    'invoice_paid_notification',
    'InvoicePaid',
    'InvoicePaidNotification',
    'invoice-paid-notification',
  ]) {
    test(`normalizes "${name}"`, async ({ assert }) => {
      await make(name)

      const file = await readFile(
        new URL('app/notifications/invoice_paid_notification.ts', root),
        'utf8'
      )
      assert.include(file, 'export default class InvoicePaidNotification extends Notification')
      assert.include(file, "name: 'Invoice paid'")
      assert.include(file, '.from(this)')
    })
  }

  test('the generated file imports names its modules really export', async ({ assert }) => {
    await make('InvoicePaid')
    const file = await readFile(
      new URL('app/notifications/invoice_paid_notification.ts', root),
      'utf8'
    )

    /**
     * Type-checking never sees the stub, and a wrong specifier only fails
     * when the app loads the notification. Import each one for real; the
     * package itself is resolved to its source.
     */
    const imports = [...file.matchAll(/import \{ ([^}]+) \} from '([^']+)'/g)]
    assert.isAbove(imports.length, 0)
    for (const [, names, specifier] of imports) {
      const mod =
        specifier === 'adonis-inertia-notifications'
          ? await import('../index.ts')
          : await import(specifier)
      for (const name of names.split(',').map((n) => n.trim())) {
        assert.isDefined(mod[name], `${specifier} does not export ${name}`)
      }
    }
  })
})
