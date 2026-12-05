import { test } from '@japa/runner'
import { Kernel } from '@adonisjs/core/ace'
import { Facteur } from '@facteurjs/core'
import type { ApplicationService } from '@adonisjs/core/types'

import InboxSend from '../../commands/inbox_send.ts'
import { getCommand, getMetaData } from '../../commands/main.ts'
import type { InboxConfig } from '../../src/types.ts'
import { setupApp, teardownApp } from '../helpers.ts'

/**
 * `node ace inbox:send`: tries one of the app's notifications out on a
 * user, with the params its class gives in `static sample(to)`, through
 * every channel. The notifications are the ones Facteur discovered (here
 * tests/fixtures/samples); the user comes from `findNotifiable` in the
 * config.
 */

type Person = { id: number; name: string; fail?: 'a' | 'b' }

const ana: Person = { id: 1, name: 'Ana' }
const bruno: Person = { id: 2, name: 'Bruno', fail: 'b' }
const people = [ana, bruno]

const findNotifiable: NonNullable<InboxConfig['findNotifiable']> = async (search) =>
  people
    .filter((person) => String(person.id) === search || person.name === search)
    .map((person) => ({ ...person, notificationTargets: () => ({ a: {}, b: {} }) }))[0] ?? null

/** A Facteur with channels `a` and `b`, which record what they sent and throw when told to. */
function facteurOn(sent: string[]) {
  const channel = (name: string) => ({
    name,
    send: async ({ message }: { message: { text: string; fail: boolean } }) => {
      if (message.fail) throw new Error(`${name} is down`)
      sent.push(`${name}: ${message.text}`)
    },
  })
  return new Facteur({
    channels: { a: channel('a'), b: channel('b') } as any,
    discoverer: { searchDirectory: new URL('../fixtures/samples/', import.meta.url) },
  })
}

async function appWith(inbox: InboxConfig, sent: string[] | null) {
  const { app } = await setupApp({ inbox })
  if (sent) app.container.singleton('notifications.manager' as any, () => facteurOn(sent))
  return app
}

/** Runs the command on a bare kernel, in raw mode; `answer` sets up its prompts. */
async function run(app: ApplicationService, args: string[], answer?: (command: InboxSend) => void) {
  const ace = new Kernel(app)
  ace.ui.switchMode('raw')
  const command = await ace.create(InboxSend, args)
  answer?.(command)
  await command.exec()
  const output = ace.ui.logger
    .getLogs()
    .map((log) => log.message)
    .join('\n')
  return { exitCode: command.exitCode ?? 0, output }
}

test.group('commands | inbox:send', () => {
  // Fails if the command is not in the package's command index.
  test('is listed in the commands index', async ({ assert }) => {
    const meta = await getMetaData()
    const entry = meta.find((item) => item.commandName === 'inbox:send')
    assert.isDefined(entry)
    assert.strictEqual(await getCommand(entry!), InboxSend)
  })

  // Fails if the sample does not get the notifiable, or a channel is skipped.
  test('sends the sample through every channel and prints each one', async ({ assert }) => {
    const sent: string[] = []
    const app = await appWith({ findNotifiable }, sent)
    const { exitCode, output } = await run(app, ['greeting', '1'])
    assert.equal(exitCode, 0)
    assert.sameMembers(sent, ['a: Hi Ana', 'b: Hi Ana'])
    assert.include(output, 'a: sent')
    assert.include(output, 'b: sent')
    await teardownApp(app)
  })

  // Fails if a failing channel stops the others or is not reported.
  test('a failing channel is printed with its reason and fails the command', async ({ assert }) => {
    const sent: string[] = []
    const app = await appWith({ findNotifiable }, sent)
    const { exitCode, output } = await run(app, ['greeting', 'Bruno'])
    assert.equal(exitCode, 1)
    assert.deepEqual(sent, ['a: Hi Bruno'])
    assert.include(output, 'a: sent')
    assert.include(output, 'b: failed (b is down)')
    await teardownApp(app)
  })

  // Fails if an async sample is sent as a promise.
  test('a sample may be async', async ({ assert }) => {
    const sent: string[] = []
    const app = await appWith({ findNotifiable }, sent)
    const { exitCode } = await run(app, ['reminder', '1'])
    assert.equal(exitCode, 0)
    assert.deepEqual(sent, ['a: Do not forget'])
    await teardownApp(app)
  })

  // Fails if a class without sample() can be sent, or the known ones are not named.
  test('a notification without sample() is unknown, and the known ones are listed', async ({
    assert,
  }) => {
    const sent: string[] = []
    const app = await appWith({ findNotifiable }, sent)
    const { exitCode, output } = await run(app, ['silent', '1'])
    assert.equal(exitCode, 1)
    assert.deepEqual(sent, [])
    assert.include(output, 'Unknown notification "silent"')
    assert.include(output, 'greeting, reminder')
    await teardownApp(app)
  })

  // Fails if the prompts are not asked when the arguments are left out.
  test('asks for the notification and the user when they are left out', async ({ assert }) => {
    const sent: string[] = []
    const app = await appWith({ findNotifiable }, sent)
    const { exitCode } = await run(app, [], (command) => {
      command.prompt.trap('Which notification?').chooseOption(0)
      command.prompt.trap('Send it to').replyWith('Ana')
    })
    assert.equal(exitCode, 0)
    assert.sameMembers(sent, ['a: Hi Ana', 'b: Hi Ana'])
    await teardownApp(app)
  })

  // Fails if a user the hook does not find is sent to anyway.
  test('a user the hook does not find fails', async ({ assert }) => {
    const sent: string[] = []
    const app = await appWith({ findNotifiable }, sent)
    const { exitCode, output } = await run(app, ['greeting', 'nobody'])
    assert.equal(exitCode, 1)
    assert.deepEqual(sent, [])
    assert.include(output, 'No user found for "nobody"')
    await teardownApp(app)
  })

  // Fails if the command runs without the hook, or does not say where to set it.
  test('without findNotifiable it says what to add to config/inbox.ts', async ({ assert }) => {
    const sent: string[] = []
    const app = await appWith({}, sent)
    const { exitCode, output } = await run(app, ['greeting', '1'])
    assert.equal(exitCode, 1)
    assert.deepEqual(sent, [])
    assert.include(output, '"findNotifiable"')
    await teardownApp(app)
  })

  // Fails if the command crashes without Facteur instead of naming it.
  test('without Facteur it says so', async ({ assert }) => {
    const app = await appWith({ findNotifiable }, null)
    const { exitCode, output } = await run(app, ['greeting', '1'])
    assert.equal(exitCode, 1)
    assert.include(output, '@facteurjs/adonisjs')
    await teardownApp(app)
  })
})

test.group('config | findNotifiable', () => {
  // Fails if a findNotifiable that is not a function passes the boot.
  test('must be a function', async ({ assert }) => {
    const { defineConfig } = await import('../../src/define_config.ts')
    assert.throws(
      () => defineConfig({ findNotifiable: 'users' as any }),
      /"findNotifiable" must be a function/
    )
  })
})
