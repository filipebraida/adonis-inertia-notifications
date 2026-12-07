import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

import { test } from '@japa/runner'
import { IgnitorFactory } from '@adonisjs/core/factories'
import Configure from '@adonisjs/core/commands/configure'

import { configure } from '../configure.ts'
import { BASE_URL, scratchDir } from './helpers.ts'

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

/** The group's scratch folder (see `scratchDir`), made by its setup. */
let ROOT_DIR: URL
/**
 * The scratch app of the current run: a folder of its own per run, since
 * Node caches an imported `config/database.ts` by its URL.
 */
let APP_DIR: URL
let runs = 0

/**
 * Runs the real Configure command against a scratch app, so the codemods
 * actually rewrite adonisrc.ts and start/kernel.ts.
 */
async function runConfigure(
  times = 1,
  migrations: Record<string, string> = {},
  opts: {
    /** Where the given migrations are written; `database/migrations` by default. */
    dir?: string
    /**
     * The app's `config/database.ts`, for the migration paths it names. With
     * `asAce`, a string is the file's source as is.
     */
    database?: Record<string, unknown> | string
    /** Other files of the app (with `asAce`), by path from its root. */
    files?: Record<string, string>
    /**
     * Run as `node ace configure` does: the app initiated, not booted, so
     * `app.config` is not loaded yet. `database` is then written to
     * `config/database.ts` instead of being merged into the config.
     */
    asAce?: boolean
  } = {}
) {
  const dir = opts.dir ?? 'database/migrations'
  APP_DIR = new URL(`app-${++runs}/`, ROOT_DIR)
  await mkdir(new URL('start/', APP_DIR), { recursive: true })
  await mkdir(new URL('database/migrations/', APP_DIR), { recursive: true })
  await mkdir(new URL(`${dir}/`, APP_DIR), { recursive: true })
  for (const [name, contents] of Object.entries(migrations)) {
    await writeFile(new URL(`${dir}/${name}`, APP_DIR), contents)
  }
  if (opts.asAce && opts.database) {
    await mkdir(new URL('config/', APP_DIR), { recursive: true })
    await writeFile(
      new URL('config/database.ts', APP_DIR),
      typeof opts.database === 'string'
        ? opts.database
        : `export default ${JSON.stringify(opts.database)}\n`
    )
  }
  for (const [path, contents] of Object.entries(opts.files ?? {})) {
    await writeFile(new URL(path, APP_DIR), contents)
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
    .merge({ config: opts.database && !opts.asAce ? { database: opts.database } : {} })
    .create(APP_DIR, {
      // The importer of an app's `bin/console.ts`.
      importer: (filePath) => {
        if (filePath.startsWith('./') || filePath.startsWith('../')) {
          return import(new URL(filePath, APP_DIR).href)
        }
        // Node on Windows refuses an absolute path (`C:\\app\\…`) with
        // ERR_UNSUPPORTED_ESM_URL_SCHEME; refused on every platform here, so
        // a path handed where a URL is needed fails the suite anywhere.
        if (opts.asAce && isAbsolute(filePath)) {
          return Promise.reject(
            Object.assign(
              new Error(`Only URLs with a scheme in: file, data, and node are supported`),
              {
                code: 'ERR_UNSUPPORTED_ESM_URL_SCHEME',
              }
            )
          )
        }
        return import(filePath)
      },
    })

  const app = ignitor.createApp('console')
  await app.init()
  if (opts.asAce) {
    // What ace does for a command that does not start the app: no boot, so
    // no config and no providers; the container only binds ace's kernel.
    const { Kernel } = await import('@adonisjs/core/ace')
    app.container.bindValue('ace', new Kernel(app))
  } else {
    await app.boot()
  }

  const ace = await app.container.make('ace')
  ace.ui.switchMode('raw')
  const command = await ace.create(Configure, ['adonis-inertia-notifications'])
  for (let i = 0; i < times; i++) {
    await configure(command)
    // Timestamps are in milliseconds; make sure a second run would get a new one.
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return { app, command, logs: ace.ui.logger.getLogs().map((log) => log.message) }
}

const read = (path: string) => readFile(new URL(path, APP_DIR), 'utf8')

async function published(suffix: string, dir = 'database/migrations') {
  const files = await readdir(new URL(`${dir}/`, APP_DIR)).catch(() => [] as string[])
  return files.filter((file) => file.endsWith(suffix))
}

/** An app like the starter kit: its migrations live in modules. */
const MODULE_DIR = 'app/notifications/database/migrations'
const MODULE_DATABASE = {
  connection: 'postgres',
  connections: {
    postgres: {
      client: 'pg',
      migrations: { paths: ['app/core/database/migrations', MODULE_DIR] },
    },
  },
}

test.group('configure', (group) => {
  // The codemods load ts-morph, which is slow to start (more so under c8).
  group.each.timeout(30_000)

  group.setup(async () => {
    ROOT_DIR = await scratchDir('configure-app')
    return () => rm(ROOT_DIR, { recursive: true, force: true })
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

  // Fails if a new app's tables are not one migration per feature, in an
  // order that runs, or if a second run adds any.
  test('a new app gets one migration per feature, in order, once', async ({ assert }) => {
    await runConfigure(2)
    const order = [
      '_create_inbox_notifications_table.ts',
      '_create_inbox_preferences_table.ts',
      '_create_inbox_push_subscriptions_table.ts',
      '_create_inbox_digest_items_table.ts',
      '_create_inbox_announcements_table.ts',
    ]
    const files = []
    for (const suffix of order) {
      const found = await published(suffix)
      assert.lengthOf(found, 1, suffix)
      files.push(found[0])
    }
    assert.deepEqual([...files].sort(), files)
    const create = await read(`database/migrations/${files[0]}`)
    assert.include(create, "'inbox_notifications'")
    assert.include(create, "'inbox_mutes'")
    assert.notInclude(create, "'inbox_preferences'")
    const announcements = await read(`database/migrations/${files[4]}`)
    assert.include(announcements, "'inbox_announcement_states'")
  })

  // Fails if the migrations ignore the app's database: a Postgres app would
  // read MySQL's collation, a MySQL app would compare keys loosely.
  test('the migrations are written for the database the app uses', async ({ assert }) => {
    const database = (client: string) => ({
      connection: 'main',
      connections: { main: { client, migrations: { paths: ['database/migrations'] } } },
    })

    await runConfigure(1, {}, { database: database('pg') })
    for (const file of await published('.ts')) {
      const source = await read(`database/migrations/${file}`)
      assert.notInclude(source, 'utf8mb4', file)
      assert.notInclude(source, 'exact(', file)
    }

    await runConfigure(1, {}, { database: database('mysql2') })
    for (const file of await published('.ts')) {
      const source = await read(`database/migrations/${file}`)
      assert.include(source, "table.collate('utf8mb4_0900_bin')", file)
      assert.notInclude(source, 'exact(', file)
    }

    // No config/database.ts: the migrations check the database when they run.
    await runConfigure(1, {}, { asAce: true })
    for (const file of await published('.ts')) {
      const source = await read(`database/migrations/${file}`)
      assert.include(source, 'exact(table)', file)
    }
  })

  // Fails if configure only looks in database/migrations: an app whose
  // migrations live in a module (the starter kit) would get a second create
  // migration, and its migrate would fail with "table already exists"; or
  // the new one would land in a folder its migrate never reads.
  test('finds the create migration in a module folder the app configured', async ({ assert }) => {
    await runConfigure(
      2,
      { '1700000000000_create_inbox_notifications_table.ts': '' },
      { dir: MODULE_DIR, database: MODULE_DATABASE }
    )

    assert.lengthOf(await published('_create_inbox_notifications_table.ts'), 0)
    assert.lengthOf(await published('_create_inbox_preferences_table.ts'), 0)
    assert.lengthOf(await published('_create_inbox_notifications_table.ts', MODULE_DIR), 1)
    // Next to the create one, where the app's migrate reads.
    assert.lengthOf(await published('_create_inbox_preferences_table.ts', MODULE_DIR), 1)
    assert.lengthOf(await published('_create_inbox_push_subscriptions_table.ts'), 0)
    assert.lengthOf(await published('_create_inbox_push_subscriptions_table.ts', MODULE_DIR), 1)
    assert.lengthOf(await published('_create_inbox_digest_items_table.ts'), 0)
    assert.lengthOf(await published('_create_inbox_digest_items_table.ts', MODULE_DIR), 1)
    assert.lengthOf(await published('_create_inbox_announcements_table.ts'), 0)
    assert.lengthOf(await published('_create_inbox_announcements_table.ts', MODULE_DIR), 1)
  })

  // Fails if configure reads `app.config` as if the app were booted: `node ace
  // configure` does not boot it, and every real install threw "Cannot read
  // properties of undefined (reading 'get')" before publishing a migration.
  test('run by ace, the app not booted: publishes the migration', async ({ assert }) => {
    // No config/database.ts: the app's migrations directory, quietly.
    const { logs, command } = await runConfigure(1, {}, { asAce: true })

    assert.lengthOf(await published('_create_inbox_notifications_table.ts'), 1)
    assert.include(logs.join('\n'), 'Finish the wiring')
    assert.notInclude(logs.join('\n'), 'config/database')
    assert.notEqual(command.exitCode, 1)
  })

  // Fails if configure hands the config's absolute path to the app's
  // importer, which passes it to `import()`: Node on Windows refuses it, and
  // the migrations went to database/migrations, next to none of the app's.
  test('run by ace: reads a config/database.ts that imports another module', async ({ assert }) => {
    await runConfigure(
      1,
      { '1700000000000_create_inbox_notifications_table.ts': '' },
      {
        dir: MODULE_DIR,
        database: `import { paths } from './paths.js'

export default {
  connection: 'postgres',
  connections: { postgres: { client: 'pg', migrations: { paths } } },
}
`,
        files: {
          'config/paths.ts': `export const paths = ${JSON.stringify(MODULE_DATABASE.connections.postgres.migrations.paths)}\n`,
        },
        asAce: true,
      }
    )

    assert.lengthOf(await published('_create_inbox_notifications_table.ts'), 0)
    assert.lengthOf(await published('_create_inbox_preferences_table.ts'), 0)
    assert.lengthOf(await published('_create_inbox_preferences_table.ts', MODULE_DIR), 1)
  })

  // Fails if a config/database.ts that throws (a failed env validation, in a
  // build stage without .env) is taken for a missing one: the app's migrations
  // folders are unknown, and the default folder may be the wrong one.
  test('run by ace: stops when config/database.ts throws', async ({ assert }) => {
    const { logs, command } = await runConfigure(
      1,
      { '1700000000000_create_inbox_notifications_table.ts': '' },
      {
        dir: MODULE_DIR,
        database: `throw new Error('Missing environment variable "DB_HOST"')\n`,
        asAce: true,
      }
    )

    const output = logs.join('\n')
    assert.include(output, 'config/database')
    assert.include(output, 'Missing environment variable "DB_HOST"')
    assert.notInclude(output, 'Finish the wiring')
    assert.equal(command.exitCode, 1)
    assert.lengthOf(await published('_create_inbox_notifications_table.ts'), 0)
    assert.lengthOf(await published('_create_inbox_preferences_table.ts', MODULE_DIR), 0)
    assert.isFalse(
      await read('config/inbox.ts').then(
        () => true,
        () => false
      )
    )
  })

  test('run by ace: reads the migration folders from config/database.ts', async ({ assert }) => {
    await runConfigure(
      1,
      { '1700000000000_create_inbox_notifications_table.ts': '' },
      { dir: MODULE_DIR, database: MODULE_DATABASE, asAce: true }
    )

    assert.lengthOf(await published('_create_inbox_notifications_table.ts'), 0)
    assert.lengthOf(await published('_create_inbox_preferences_table.ts'), 0)
    assert.lengthOf(await published('_create_inbox_preferences_table.ts', MODULE_DIR), 1)
  })

  // Fails if a run by ace reads the config of an earlier run: Node caches a
  // module by its URL, so each run needs an app of its own.
  test('run by ace: each run reads its own config/database.ts', async ({ assert }) => {
    const other = 'app/other/database/migrations'
    await runConfigure(1, {}, { dir: MODULE_DIR, database: MODULE_DATABASE, asAce: true })
    await runConfigure(
      1,
      {},
      {
        dir: other,
        database: {
          connection: 'sqlite',
          connections: { sqlite: { client: 'better-sqlite3', migrations: { paths: [other] } } },
        },
        asAce: true,
      }
    )

    assert.lengthOf(await published('_create_inbox_notifications_table.ts', other), 1)
  })

  test('a new app with module folders gets the create migration in the first one', async ({
    assert,
  }) => {
    const { logs } = await runConfigure(2, {}, { dir: MODULE_DIR, database: MODULE_DATABASE })

    assert.lengthOf(await published('_create_inbox_notifications_table.ts'), 0)
    assert.lengthOf(
      await published('_create_inbox_notifications_table.ts', 'app/core/database/migrations'),
      1
    )
    assert.lengthOf(await published('_create_inbox_notifications_table.ts', MODULE_DIR), 0)
    assert.notInclude(logs.join('\n'), 'error')
  })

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
