import { test } from '@japa/runner'
import { Kernel } from '@adonisjs/core/ace'
import { v7 } from 'uuid'

import InboxDigestsSend from '../../commands/inbox_digests_send.ts'
import InboxPrune from '../../commands/inbox_prune.ts'
import { getCommand, getMetaData } from '../../commands/main.ts'
import { InboxMessage } from '../../src/inbox/inbox_message.ts'
import { closeHoldApps } from '../digests/hold_app.ts'
import { Note, owner, person, SEND, sendApp } from '../digests/send_app.ts'

/**
 * `node ace inbox:digests:send`, `inbox.digests.forgetOwner()` and the held
 * items in `inbox:prune` (Task 6 of Stage 6).
 */

const me = owner('1')

function held(sendAt: string) {
  return {
    sendId: v7(),
    kind: 'digest' as const,
    channel: 'mail',
    category: 'billing',
    data: InboxMessage.make('Held').type('note').toData(),
    key: null,
    group: null,
    unlessRead: false,
    inInbox: false,
    digestAt: null,
    sendAt: new Date(sendAt),
  }
}

async function run(app: Awaited<ReturnType<typeof sendApp>>, command: any, args: string[] = []) {
  // A bare kernel, as the prune command's test: the app's own would also
  // load this repo's commands folder through the file-system loader.
  const ace = new Kernel(app.app)
  ace.ui.switchMode('raw')
  const created = await ace.create(command, args)
  await created.exec()
  const output = ace.ui.logger
    .getLogs()
    .map((log) => log.message)
    .join('\n')
  return { exitCode: created.exitCode ?? 0, output }
}

test.group('commands | inbox:digests:send', (group) => {
  group.each.teardown(closeHoldApps)

  test('is listed in the commands index', async ({ assert }) => {
    const meta = await getMetaData()
    const entry = meta.find((item) => item.commandName === 'inbox:digests:send')
    assert.isDefined(entry)
    assert.strictEqual(await getCommand(entry!), InboxDigestsSend)
  })

  // Fails if the command does not send what is due on the manager's clock, or hides the counts.
  test('sends what is due and prints the counts', async ({ assert }) => {
    const app = await sendApp()
    for (const id of ['1', '2']) {
      await app.manager.savePreferences(owner(id), { frequencies: { billing: 'daily' } })
      await app.facteur.notification(Note).params({}).to(person(id)).send()
    }
    app.setNow('2027-01-14T08:00:00Z')

    const { exitCode, output } = await run(app, InboxDigestsSend)
    assert.equal(exitCode, 0)
    assert.include(output, 'Sent 2 digests to 2 owners (0 left out, 0 failed, 0 moved)')
    assert.lengthOf(app.digests(), 2)
  })

  // Task 11 review m-5. Fails if a run with failed sends is not readable
  // by a monitor: the counts as one JSON line on stdout, and exit 0 (the
  // failed sends are retried by the next run).
  test('a failed send: exit 0, and the counts as one JSON line for a monitor', async ({
    assert,
  }) => {
    const app = await sendApp()
    await app.manager.savePreferences(me, { frequencies: { billing: 'daily' } })
    await app.facteur.notification(Note).params({}).to(person('1')).send()
    app.mail.send = () => {
      throw new Error('refused')
    }
    app.setNow('2027-01-14T08:00:00Z')

    const { exitCode, output } = await run(app, InboxDigestsSend)

    assert.equal(exitCode, 0)
    assert.include(output, 'Sent 0 digests to 1 owner (0 left out, 1 failed, 0 moved)')
    assert.include(output.split('\n'), '{"owners":1,"sent":0,"left":0,"failed":1,"moved":0}')
  })

  // Fails if --limit is not passed on, or a bad one is taken.
  test('--limit sends that many owners; a bad one is refused', async ({ assert }) => {
    const app = await sendApp()
    for (const id of ['1', '2']) {
      await app.manager.savePreferences(owner(id), { frequencies: { billing: 'daily' } })
      await app.facteur.notification(Note).params({}).to(person(id)).send()
    }
    app.setNow('2027-01-14T08:00:00Z')

    const limited = await run(app, InboxDigestsSend, ['--limit=1'])
    assert.include(limited.output, 'Sent 1 digest to 1 owner')
    const bad = await run(app, InboxDigestsSend, ['--limit=0'])
    assert.equal(bad.exitCode, 1)
    assert.include(bad.output, '--limit must be a positive whole number')
    assert.lengthOf(app.digests(), 1)
  })

  // Fails if an app without digests gets a failure from its scheduled command.
  test('digests off: exit 0 and one line saying so', async ({ assert }) => {
    const app = await sendApp({ ...SEND, digests: false })
    const { exitCode, output } = await run(app, InboxDigestsSend)
    assert.equal(exitCode, 0)
    assert.include(output, 'Digests are off')
  })
})

test.group('digests | forgetOwner and prune', (group) => {
  group.each.teardown(closeHoldApps)

  // Fails if forgetting a person misses a tenant, or reaches another person.
  test("forgetOwner removes the person's items in every tenant", async ({ assert }) => {
    const app = await sendApp()
    await app.manager.hold(me, held('2027-01-14T08:00:00Z'), null)
    await app.manager.hold(owner('1', 'org-9'), held('2027-01-14T08:00:00Z'), null)
    await app.manager.hold(owner('2'), held('2027-01-14T08:00:00Z'), null)

    assert.equal(await app.manager.digests.forgetOwner(me), 2)
    const left = await app.items()
    assert.deepEqual(
      left.map((item) => item.owner),
      ['users:2']
    )
  })

  // Final review Minor 5. Fails if a person removed from one team keeps
  // getting that team's digest (no way to forget one tenant's items), or
  // if forgetting one tenant reaches another tenant or person.
  test("forgetOwnerIn removes the person's items in that tenant only", async ({ assert }) => {
    const app = await sendApp()
    await app.manager.hold(me, held('2027-01-14T08:00:00Z'), null)
    await app.manager.hold(owner('1', 'org-9'), held('2027-01-14T08:00:00Z'), null)
    await app.manager.hold(owner('1', 'org-3'), held('2027-01-14T08:00:00Z'), null)
    await app.manager.hold(owner('2', 'org-9'), held('2027-01-14T08:00:00Z'), null)

    assert.equal(await app.manager.digests.forgetOwnerIn(owner('1', 'org-9')), 1)
    const left = await app.items()
    assert.sameMembers(
      left.map((item) => `${item.owner}@${item.tenantId}`),
      ['users:1@', 'users:1@org-3', 'users:2@org-9']
    )
    // No tenant: the items held without one.
    assert.equal(await app.manager.digests.forgetOwnerIn(me), 1)
    assert.lengthOf(await app.items(), 2)
  })

  // Fails if prune removes items not yet that old, or keeps older ones; or
  // if inbox:prune leaves the held items alone.
  test('prune removes items whose send time is older than the days given', async ({ assert }) => {
    const app = await sendApp()
    // The manager's clock: Wednesday 2027-01-13 10:00 UTC.
    await app.manager.hold(me, held('2026-12-01T10:00:00Z'), null)
    await app.manager.hold(me, held('2027-01-10T10:00:00Z'), null)
    await app.manager.hold(me, held('2027-01-14T08:00:00Z'), null)

    assert.equal(await app.manager.digests.prune(30), 1)
    assert.lengthOf(await app.items(), 2)

    const { output } = await run(app, InboxPrune, ['--days=1'])
    assert.include(output, 'Deleted 1 held digest item')
    const kept = await app.items()
    assert.deepEqual(
      kept.map((item) => item.sendAt),
      ['2027-01-14T08:00:00.000Z']
    )
  })

  // Stage 7 Task 6 review m-4. Fails if prune takes 0 days (every held
  // item) or a day count that is not a number.
  test('prune refuses days that are not a positive number, deleting nothing', async ({
    assert,
  }) => {
    const app = await sendApp()
    await app.manager.hold(me, held('2026-12-01T10:00:00Z'), null)
    // Final review A, m-3: a count that overflows a Date.
    for (const days of [0, -1, Number.NaN, 365_001, 400_000, 100_000_001]) {
      await assert.rejects(() => app.manager.digests.prune(days), /positive number/)
    }
    assert.lengthOf(await app.items(), 1)
  })

  // Task 6 review I-2. Fails if a digest that keeps failing is retried
  // forever (its send time moves ahead on every try), or one that failed
  // for less than the days given is removed.
  test('prune removes items that kept failing for longer than the days given', async ({
    assert,
  }) => {
    const app = await sendApp()
    await app.manager.hold(me, held('2027-01-13T10:30:00Z'), null)
    await app.manager.hold(owner('2'), held('2027-01-13T10:30:00Z'), null)
    const table = app.manager.config.digestTable
    // 1+2+4+8+16+32 minutes, then an hour per try: 29 tries waited a day
    // (1443 minutes), 28 did not (1383).
    await app.db.from(table).where('notifiable_id', '1').update({ attempts: 29 })
    await app.db.from(table).where('notifiable_id', '2').update({ attempts: 28 })

    assert.equal(await app.manager.digests.prune(1), 1)
    const kept = await app.items()
    assert.deepEqual(
      kept.map((item) => item.owner),
      ['users:2']
    )
  })
})
