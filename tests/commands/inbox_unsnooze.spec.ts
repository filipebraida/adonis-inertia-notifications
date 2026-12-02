import { test } from '@japa/runner'
import { Kernel } from '@adonisjs/core/ace'

import InboxUnsnooze from '../../commands/inbox_unsnooze.ts'
import { getCommand, getMetaData } from '../../commands/main.ts'
import { InboxMessage } from '../../src/inbox/inbox_message.ts'
import type { NotifiableRef } from '../../src/types.ts'
import { setupApp, teardownApp } from '../helpers.ts'

/**
 * `node ace inbox:unsnooze`, after the reference's unsnooze command tests
 * (`REF/tests/InboxTest.php`): the optional sweep for apps that want ended
 * snoozes back on a schedule, without waiting for the user's next read.
 */

const me: NotifiableRef = { type: 'users', id: '1', tenantId: null }
const other: NotifiableRef = { type: 'users', id: '2', tenantId: 'org-9' }

test.group('commands | inbox:unsnooze', () => {
  // Fails if the command is not in the package's command index.
  test('is listed in the commands index', async ({ assert }) => {
    const meta = await getMetaData()
    const entry = meta.find((item) => item.commandName === 'inbox:unsnooze')
    assert.isDefined(entry)
    assert.strictEqual(await getCommand(entry!), InboxUnsnooze)
  })

  // Fails if the command wakes only one owner, a running snooze, or does
  // not print the total.
  test('brings back the ended snoozes of two owners and prints the total', async ({ assert }) => {
    const { app, db } = await setupApp()
    const manager = await app.container.make('inbox.manager')
    const arrived: Array<{ target: NotifiableRef; replaces?: string }> = []
    manager.setBroadcaster({
      arrived: (target, payload) => {
        arrived.push({ target, replaces: payload.replaces })
      },
      changed: () => {},
    })
    const store = async (target: NotifiableRef, title: string) => {
      const row = await manager.store(target, InboxMessage.make(title).type('test'))
      return row!.id
    }
    const mine = await store(me, 'Mine')
    const later = await store(me, 'Later')
    const theirs = await store(other, 'Theirs')
    arrived.length = 0
    const past = new Date(Date.now() - 30_000)
    await manager.snooze(me, [mine], past)
    await manager.snooze(other, [theirs], past)
    await manager.snooze(me, [later], new Date(Date.now() + 60 * 60_000))

    // A bare kernel, as the prune command's test: the app's own would also
    // load this repo's commands folder through the file-system loader.
    const ace = new Kernel(app)
    ace.ui.switchMode('raw')
    const command = await ace.create(InboxUnsnooze, [])
    await command.exec()

    assert.equal(command.exitCode ?? 0, 0)
    const output = ace.ui.logger
      .getLogs()
      .map((log) => log.message)
      .join('\n')
    assert.include(output, 'Brought back 2 snoozed inbox items')
    assert.sameMembers(
      arrived.map((a) => a.replaces),
      [mine, theirs]
    )
    const left = await db.from('inbox_notifications').whereNotNull('snoozed_until').select('id')
    assert.deepEqual(
      left.map((row) => row.id),
      [later]
    )
    await teardownApp(app)
  })
})
