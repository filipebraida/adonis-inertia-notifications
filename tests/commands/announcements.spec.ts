import { test } from '@japa/runner'
import { Kernel } from '@adonisjs/core/ace'

import InboxAnnounce from '../../commands/inbox_announce.ts'
import InboxAnnouncementsWithdraw from '../../commands/inbox_announcements_withdraw.ts'
import InboxPrune from '../../commands/inbox_prune.ts'
import { getCommand, getMetaData } from '../../commands/main.ts'
import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.ts'
import { InboxMessage } from '../../src/inbox/inbox_message.ts'
import type { InboxConfig } from '../../src/types.ts'
import { setupApp, teardownApp } from '../helpers.ts'

/**
 * `node ace inbox:announce` and `node ace inbox:announcements:withdraw`
 * (Stage 7, Task 6, decision 13), and the announcements in `inbox:prune`
 * (decision 5).
 */

const apps: Array<Awaited<ReturnType<typeof setupApp>>['app']> = []

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** A whole second in the past: the stamps of SQLite and MySQL keep whole seconds. */
const T0 = new Date('2025-03-01T10:00:00.000Z').getTime()

const CONFIG: InboxConfig = {
  announcements: { audiences: { role: () => true } },
}

async function setup(inbox: InboxConfig = CONFIG) {
  const { app, db } = await setupApp({ inbox })
  apps.push(app)
  const manager = await app.container.make('inbox.manager')
  let now = T0
  manager[INBOX_TEST_HOOKS]().setClock(() => now)
  /** Runs a command on a bare kernel (the app's own would load this repo's commands folder too). */
  async function run(command: any, args: string[]) {
    const ace = new Kernel(app)
    ace.ui.switchMode('raw')
    const created = await ace.create(command, args)
    await created.exec()
    const output = ace.ui.logger
      .getLogs()
      .map((log) => log.message)
      .join('\n')
    return { exitCode: created.exitCode ?? 0, output }
  }
  const rows = () => db.from('inbox_announcements').select('*').orderBy('id')
  return {
    app,
    db,
    manager,
    run,
    rows,
    setNow: (time: number) => {
      now = time
    },
  }
}

const dataOf = (row: Record<string, unknown>) =>
  typeof row.data === 'string' ? JSON.parse(row.data) : row.data

test.group('commands | inbox:announce', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('both commands are listed in the commands index', async ({ assert }) => {
    const meta = await getMetaData()
    const announce = meta.find((item) => item.commandName === 'inbox:announce')
    const withdraw = meta.find((item) => item.commandName === 'inbox:announcements:withdraw')
    assert.strictEqual(await getCommand(announce!), InboxAnnounce)
    assert.strictEqual(await getCommand(withdraw!), InboxAnnouncementsWithdraw)
  })

  // Fails if an option is dropped, if the end is not counted on the
  // manager's clock, or if the id is not printed.
  test('publishes with every option and prints the id', async ({ assert }) => {
    const { run, rows, manager } = await setup()
    const { exitCode, output } = await run(InboxAnnounce, [
      'Maintenance tonight',
      '--body=From 22:00 to 23:00',
      '--url=/status',
      '--icon=wrench',
      '--category=product',
      '--audience=role:admin,owner',
      '--tenant=org-1',
      '--expires=7d',
      '--key=maintenance-2025-03',
    ])
    assert.equal(exitCode, 0, output)
    const [row] = await rows()
    assert.include(output, String(row.id))
    const data = dataOf(row)
    assert.equal(data.title, 'Maintenance tonight')
    assert.equal(data.body, 'From 22:00 to 23:00')
    assert.equal(data.url, '/status')
    assert.equal(data.icon, 'wrench')
    assert.equal(row.category, 'product')
    assert.equal(row.audience, 'role:admin,owner')
    assert.equal(row.tenant_id, 'org-1')
    assert.equal(row.unique_key, 'maintenance-2025-03')
    const found = await manager.announcements.find(String(row.id))
    assert.equal(found!.expiresAt!.toMillis(), T0 + 7 * DAY)
  })

  // Fails if a unit is misread.
  for (const [given, ms] of [
    ['30m', 30 * MINUTE],
    ['12h', 12 * HOUR],
    ['1d', DAY],
  ] as const) {
    test(`--expires=${given} ends ${given} after the manager's now`, async ({ assert }) => {
      const { run, manager } = await setup()
      const { exitCode, output } = await run(InboxAnnounce, ['Hello', `--expires=${given}`])
      assert.equal(exitCode, 0, output)
      const [announcement] = await manager.announcements.visibleTo({
        type: 'users',
        id: '1',
        tenantId: null,
      })
      assert.equal(new Date(announcement.expiresAt!).getTime(), T0 + ms)
    })
  }

  test('--expires takes an ISO date with its offset', async ({ assert }) => {
    const { run, manager } = await setup()
    const { exitCode, output } = await run(InboxAnnounce, [
      'Hello',
      '--expires=2025-03-02T12:00:00+02:00',
    ])
    assert.equal(exitCode, 0, output)
    const [announcement] = await manager.announcements.visibleTo({
      type: 'users',
      id: '1',
      tenantId: null,
    })
    assert.equal(
      new Date(announcement.expiresAt!).getTime(),
      Date.parse('2025-03-02T10:00:00.000Z')
    )
  })

  // Fails if a nonsense end is published (as no end at all, say).
  for (const given of ['0d', '-1d', '7w', 'soon', '2025-02-30', '2025-03-01T09:00:00Z']) {
    test(`--expires=${given} is refused with exit 1 and nothing published`, async ({ assert }) => {
      const { run, rows } = await setup()
      const { exitCode, output } = await run(InboxAnnounce, ['Hello', `--expires=${given}`])
      assert.equal(exitCode, 1)
      assert.match(output, /expires/i)
      assert.lengthOf(await rows(), 0)
    })
  }

  // Task 6 review m-10. Fails if a relative end past the year 9999 reaches
  // the database (a raw driver error and a stack trace).
  test('--expires 3000000d (past the year 9999) is refused with exit 1 and nothing published', async ({
    assert,
  }) => {
    const { run, rows } = await setup()
    const { exitCode, output } = await run(InboxAnnounce, ['Hello', '--expires', '3000000d'])
    assert.equal(exitCode, 1)
    assert.include(output, 'year 9999')
    assert.lengthOf(await rows(), 0)
  })

  // The form the documentation uses: a space between the flag and its value.
  test('takes its flags with a space, as the documentation writes them', async ({ assert }) => {
    const { run, rows, manager } = await setup()
    const { exitCode, output } = await run(InboxAnnounce, [
      'announcements.welcome',
      '--body',
      'announcements.welcome_body',
      '--audience',
      'role:admin',
      '--tenant',
      '42',
      '--expires',
      '7d',
      '--key',
      'terms-2027:42',
    ])
    assert.equal(exitCode, 0, output)
    const [row] = await rows()
    assert.equal(dataOf(row).body, 'announcements.welcome_body')
    assert.equal(row.audience, 'role:admin')
    assert.equal(row.tenant_id, '42')
    assert.equal(row.unique_key, 'terms-2027:42')
    const found = await manager.announcements.find(String(row.id))
    assert.equal(found!.expiresAt!.toMillis(), T0 + 7 * DAY)
  })

  test('an audience not in the config: exit 1 with the error, nothing published', async ({
    assert,
  }) => {
    const { run, rows } = await setup()
    const { exitCode, output } = await run(InboxAnnounce, ['Hello', '--audience=plan:pro'])
    assert.equal(exitCode, 1)
    assert.include(output, 'Unknown announcement audience "plan"')
    assert.lengthOf(await rows(), 0)
  })

  test('a refused value (a tenant too long): exit 1 with the error', async ({ assert }) => {
    const { run, rows } = await setup()
    const { exitCode, output } = await run(InboxAnnounce, ['Hello', `--tenant=${'t'.repeat(101)}`])
    assert.equal(exitCode, 1)
    assert.include(output, 'tenant')
    assert.lengthOf(await rows(), 0)
  })

  // Fails if running the command twice (a retried deploy step) publishes twice.
  test('the same --key twice publishes once and prints the same id', async ({ assert }) => {
    const { run, rows } = await setup()
    const first = await run(InboxAnnounce, ['Hello', '--key=welcome'])
    const second = await run(InboxAnnounce, ['Hello again', '--key=welcome'])
    assert.equal(first.exitCode, 0)
    assert.equal(second.exitCode, 0)
    const stored = await rows()
    assert.lengthOf(stored, 1)
    assert.include(first.output, String(stored[0].id))
    assert.include(second.output, String(stored[0].id))
  })

  test('announcements off: exit 1 with one line saying so', async ({ assert }) => {
    const { run } = await setup({})
    const { exitCode, output } = await run(InboxAnnounce, ['Hello'])
    assert.equal(exitCode, 1)
    assert.include(output, 'Announcements are off')
    assert.lengthOf(output.split('\n'), 1)
  })
})

test.group('commands | inbox:announcements:withdraw', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('withdraws by id and by key (exit 0), and answers 1 when none is found', async ({
    assert,
  }) => {
    const { run, rows, manager } = await setup()
    const one = await manager.announcements.publish(InboxMessage.make('one'))
    await manager.announcements.publish(InboxMessage.make('two'), { key: 'two' })

    const byId = await run(InboxAnnouncementsWithdraw, [one.id])
    assert.equal(byId.exitCode, 0, byId.output)
    assert.include(byId.output, one.id)
    const byKey = await run(InboxAnnouncementsWithdraw, ['two'])
    assert.equal(byKey.exitCode, 0, byKey.output)
    assert.lengthOf(await rows(), 0)

    const missing = await run(InboxAnnouncementsWithdraw, ['two'])
    assert.equal(missing.exitCode, 1)
    assert.include(missing.output, 'No announcement')
  })

  test('announcements off: exit 1 with one line saying so', async ({ assert }) => {
    const { run } = await setup({})
    const { exitCode, output } = await run(InboxAnnouncementsWithdraw, ['x'])
    assert.equal(exitCode, 1)
    assert.include(output, 'Announcements are off')
  })
})

test.group('commands | inbox:prune with announcements', (group) => {
  group.each.teardown(async () => {
    for (const app of apps.splice(0)) await teardownApp(app)
  })

  test('deletes the ended announcements and prints how many', async ({ assert }) => {
    const { run, rows, manager, setNow } = await setup()
    await manager.announcements.publish(InboxMessage.make('ended'), {
      expiresAt: new Date(T0 + HOUR),
    })
    await manager.announcements.publish(InboxMessage.make('live'))
    setNow(T0 + HOUR)
    const { exitCode, output } = await run(InboxPrune, [])
    assert.equal(exitCode, 0)
    assert.include(output, 'Deleted 1 announcement')
    assert.lengthOf(await rows(), 1)
  })

  test('says nothing of announcements while they are off', async ({ assert }) => {
    const { run } = await setup({})
    const { exitCode, output } = await run(InboxPrune, [])
    assert.equal(exitCode, 0)
    assert.notInclude(output, 'announcement')
  })
})
