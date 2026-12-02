import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'

import { test } from '@japa/runner'
import { IgnitorFactory } from '@adonisjs/core/factories'
import Configure from '@adonisjs/core/commands/configure'

import { configure } from '../configure.ts'
import { BASE_URL } from './helpers.ts'

const ADONISRC = `import { defineConfig } from '@adonisjs/core/app'

export default defineConfig({
  commands: [() => import('@adonisjs/core/commands')],
  providers: [() => import('@adonisjs/core/providers/app_provider')],
})
`

const KERNEL = `import router from '@adonisjs/core/services/router'
import server from '@adonisjs/core/services/server'

server.use([() => import('@adonisjs/core/bodyparser_middleware')])

router.use([
  () => import('@adonisjs/core/bodyparser_middleware'),
  () => import('@adonisjs/session/session_middleware'),
])
`

const APP_DIR = new URL('./tests/tmp/configure-app/', BASE_URL)

/**
 * Runs the real Configure command against a scratch app, so the codemods
 * actually rewrite adonisrc.ts and start/kernel.ts.
 */
async function runConfigure(times = 1, migrations: Record<string, string> = {}) {
  await rm(APP_DIR, { recursive: true, force: true })
  await mkdir(new URL('start/', APP_DIR), { recursive: true })
  await mkdir(new URL('database/migrations/', APP_DIR), { recursive: true })
  for (const [name, contents] of Object.entries(migrations)) {
    await writeFile(new URL(`database/migrations/${name}`, APP_DIR), contents)
  }
  await writeFile(new URL('adonisrc.ts', APP_DIR), ADONISRC)
  await writeFile(new URL('start/kernel.ts', APP_DIR), KERNEL)
  await writeFile(new URL('package.json', APP_DIR), JSON.stringify({ type: 'module' }))
  await writeFile(
    new URL('tsconfig.json', APP_DIR),
    JSON.stringify({ extends: new URL('tsconfig.json', BASE_URL).pathname })
  )

  const ignitor = new IgnitorFactory()
    .withCoreProviders()
    .withCoreConfig()
    .create(APP_DIR, {
      importer: (filePath) => {
        if (filePath.startsWith('./') || filePath.startsWith('../')) {
          return import(new URL(filePath, APP_DIR).href)
        }
        return import(filePath)
      },
    })

  const app = ignitor.createApp('console')
  await app.init()
  await app.boot()

  const ace = await app.container.make('ace')
  ace.ui.switchMode('raw')
  const command = await ace.create(Configure, ['adonis-inertia-notifications'])
  for (let i = 0; i < times; i++) {
    await configure(command)
    // Timestamps are in milliseconds; make sure a second run would get a new one.
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return { app, logs: ace.ui.logger.getLogs().map((log) => log.message) }
}

const read = (path: string) => readFile(new URL(path, APP_DIR), 'utf8')

/**
 * The create migration as the first release published it: no lifecycle
 * schema, which is what tells configure the app needs the alter one.
 */
const LEGACY_CREATE = readFile(
  new URL('tests/migrations/1_create_inbox_notifications_table.ts', BASE_URL),
  'utf8'
)

async function published(suffix: string) {
  const files = await readdir(new URL('database/migrations/', APP_DIR))
  return files.filter((file) => file.endsWith(suffix))
}

test.group('configure', (group) => {
  // The codemods load ts-morph, which is slow to start (more so under c8).
  group.each.timeout(30_000)

  group.teardown(async () => {
    await rm(APP_DIR, { recursive: true, force: true })
  })

  test('publishes the config and the migration', async ({ assert }) => {
    await runConfigure()

    assert.include(await read('config/inbox.ts'), 'defineConfig({')
    const migrations = await readdir(new URL('database/migrations/', APP_DIR))
    assert.lengthOf(
      migrations.filter((file) => /^\d+_create_inbox_notifications_table\.ts$/.test(file)),
      1
    )
  })

  test('registers the provider and the commands in adonisrc.ts', async ({ assert }) => {
    await runConfigure()

    const rc = await read('adonisrc.ts')
    assert.include(rc, 'adonis-inertia-notifications/notifications_provider')
    assert.include(rc, 'adonis-inertia-notifications/commands')
  })

  test('registers the toast middleware after the session one', async ({ assert }) => {
    await runConfigure()

    const kernel = await read('start/kernel.ts')
    assert.include(kernel, 'adonis-inertia-notifications/toast_middleware')
    assert.isAbove(
      kernel.indexOf('adonis-inertia-notifications/toast_middleware'),
      kernel.indexOf('session_middleware')
    )
  })

  test('does not publish a second migration when run again', async ({ assert }) => {
    await runConfigure(2)

    const migrations = await readdir(new URL('database/migrations/', APP_DIR))
    assert.lengthOf(
      migrations.filter((file) => file.endsWith('_create_inbox_notifications_table.ts')),
      1
    )
  })

  // Fails if configure stops adding the alter migration to apps that ran the
  // first create migration, or adds it on every run.
  test('publishes the lifecycle migration once for an app with the old table', async ({
    assert,
  }) => {
    await runConfigure(2, {
      '1700000000000_create_inbox_notifications_table.ts': await LEGACY_CREATE,
    })

    assert.lengthOf(await published('_create_inbox_notifications_table.ts'), 1)
    const lifecycle = await published('_inbox_lifecycle.ts')
    assert.lengthOf(lifecycle, 1)
    assert.match(lifecycle[0], /^\d+_inbox_lifecycle\.ts$/)
    // After the create one, so it runs on an existing table.
    assert.isAbove(Number.parseInt(lifecycle[0]), 1700000000000)
    assert.include(await read(`database/migrations/${lifecycle[0]}`), 'alterTable')
  })

  // Fails if a new app gets the alter migration on top of a create one that
  // already has the lifecycle schema (its migrate would fail).
  test('a new app gets only the create migration, however often it runs', async ({ assert }) => {
    await runConfigure(2)

    assert.lengthOf(await published('_create_inbox_notifications_table.ts'), 1)
    assert.lengthOf(await published('_inbox_lifecycle.ts'), 0)
  })

  // Fails if configure only recognizes the lifecycle schema written with
  // single quotes: a create migration a formatter rewrote would get a
  // duplicate alter, and its migrate would fail.
  for (const quote of ['"', '`']) {
    test(`a create migration with the schema in ${quote} quotes gets no alter`, async ({
      assert,
    }) => {
      await runConfigure()
      const [name] = await published('_create_inbox_notifications_table.ts')
      const current = await read(`database/migrations/${name}`)
      assert.include(current, "'throttled'")

      await runConfigure(1, { [name]: current.replaceAll("'", quote) })
      assert.lengthOf(await published('_inbox_lifecycle.ts'), 0)
    })
  }

  test('prints the next steps', async ({ assert }) => {
    const { logs } = await runConfigure()

    const output = logs.join('\n')
    assert.include(output, 'inbox: inboxChannel()')
    assert.include(output, 'compose(BaseModel, withInbox())')
    assert.include(output, 'notificationTargets()')
    assert.include(output, 'router.notifications({ middleware: [middleware.auth()] })')
    assert.include(output, '...shareInbox(ctx)')
    assert.include(output, '...flashToasts(ctx)')
    assert.include(output, 'session')
  })
})
