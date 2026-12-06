import { access, readdir, readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import type Configure from '@adonisjs/core/commands/configure'

import { stubsRoot } from './stubs/main.js'

type Codemods = Awaited<ReturnType<Configure['createCodemods']>>

/** The dialect the migrations are written for: `any` checks it when they run. */
type Dialect = 'mysql' | 'other' | 'any'

/**
 * Where and for which database the app's migrations go, from the default
 * connection in `config/database.ts`: its `migrations.paths` (an app may
 * keep them in modules, as the starter kit does), else the app's
 * migrations directory, relative to the app root; and its `client`.
 */
async function migrationTarget(
  command: Configure
): Promise<{ folders: string[]; dialect: Dialect }> {
  const app = command.app
  const database = await databaseConfig(command)
  const connection = database?.connections?.[database?.connection]
  const client = connection?.client
  const dialect: Dialect =
    typeof client !== 'string' ? 'any' : /^mysql2?$/.test(client) ? 'mysql' : 'other'
  const paths = connection?.migrations?.paths
  const folders = Array.isArray(paths)
    ? paths.filter((path): path is string => typeof path === 'string' && path !== '')
    : []
  if (folders.length > 0) {
    return {
      folders: folders.map((folder) => (isAbsolute(folder) ? app.relativePath(folder) : folder)),
      dialect,
    }
  }
  return { folders: [app.relativePath(app.migrationsPath()) || 'database/migrations'], dialect }
}

/**
 * The app's database config. `node ace configure` does not boot the app, so
 * `app.config` is not loaded there: the config file is imported instead
 * (it reads `#start/env`, which loads `.env`). `null` when the app has no
 * such file; the app's migrations directory is used then. A file that fails
 * to import (a failed env validation) throws: its folders are unknown.
 */
async function databaseConfig(command: Configure): Promise<any> {
  const app = command.app
  // `app.config` is a getter over a config that exists only once booted.
  const loaded = (app as { config?: { get<T>(key: string, fallback: T): T } }).config
  if (loaded) return loaded.get<any>('database', null)
  const exists = (name: string) =>
    access(app.configPath(name)).then(
      () => true,
      () => false
    )
  if (!(await exists('database.ts')) && !(await exists('database.js'))) return null
  // A URL: the app's importer hands an absolute path to `import()`, which
  // Node on Windows refuses.
  const module = await app.import(pathToFileURL(app.configPath('database.js')).href)
  return (module as { default?: unknown }).default ?? null
}

/** The migrations already in the app, each with the folder it is in. */
async function publishedMigrations(command: Configure, folders: string[]) {
  const found: Array<{ folder: string; file: string }> = []
  for (const folder of folders) {
    const files = await readdir(command.app.makePath(folder)).catch(() => [] as string[])
    for (const file of files) found.push({ folder, file })
  }
  return found
}

/** Whether a migration's source names a table, in any quote style (a formatter may rewrite them). */
const names = (contents: string, word: string) => new RegExp(`(['"\`])${word}\\1`).test(contents)

/**
 * The tables of each feature, one migration each, after the create one.
 * An app whose create migration already makes a feature's table (the
 * single migration of 0.1.0 and 0.2.0) does not get it again.
 */
const FEATURES = [
  { stub: 'inbox_preferences', table: 'inbox_preferences' },
  { stub: 'inbox_push_subscriptions', table: 'inbox_push_subscriptions' },
  { stub: 'inbox_digest_items', table: 'inbox_digest_items' },
  { stub: 'inbox_announcements', table: 'inbox_announcements' },
]

/**
 * Publishes a migration once: skipped when the app has it already, or
 * when `has` says its tables are made elsewhere.
 */
async function publish(
  command: Configure,
  codemods: Codemods,
  migration: { stub: string; file: string; folder: string; dialect: Dialect; time: number },
  published: string[],
  has: string | null
) {
  const action = `create ${migration.folder}/*_${migration.file}.ts`
  if (published.some((file) => file.endsWith(`_${migration.file}.ts`))) {
    command.logger.action(action).skipped('already exists')
    return
  }
  if (has) {
    command.logger.action(action).skipped(has)
    return
  }
  await codemods.makeUsingStub(stubsRoot, `make/migration/${migration.stub}.stub`, {
    folder: migration.folder,
    dialect: migration.dialect,
    time: migration.time,
  })
}

export async function configure(command: Configure) {
  const codemods = await command.createCodemods()

  // Read before anything is written: without the app's migration folders,
  // configure would publish into the wrong one.
  let target: Awaited<ReturnType<typeof migrationTarget>>
  try {
    target = await migrationTarget(command)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    command.logger.error(
      `Cannot import config/database.ts to find the app's migration folders: ${reason}. ` +
        'Nothing was changed. Run configure again where the app imports it (with its environment set).'
    )
    command.exitCode = 1
    return
  }
  const { folders, dialect } = target

  await codemods.makeUsingStub(stubsRoot, 'config/inbox.stub', {})
  /**
   * A migration's file name carries a timestamp, so running configure again
   * would publish a second copy and the next migrate would fail with "table
   * already exists". Each one is published once, looking in every folder
   * the app's migrate reads; the others go next to the create one. The
   * timestamps follow each other, so they run in order.
   */
  const migrations = await publishedMigrations(command, folders)
  const published = migrations.map(({ file }) => file)
  const create = migrations.find(({ file }) =>
    file.endsWith('_create_inbox_notifications_table.ts')
  )
  const folder = create?.folder ?? folders[0]
  const contents = create
    ? await readFile(join(command.app.makePath(create.folder), create.file), 'utf8').catch(() => '')
    : ''
  let time = Date.now()
  const next = (stub: string, file = stub) => ({ stub, file, folder, dialect, time: time++ })

  await publish(
    command,
    codemods,
    next('inbox_notifications', 'create_inbox_notifications_table'),
    published,
    null
  )
  if (create) {
    // A create migration from before the lifecycle schema (its `throttled`
    // column tells) gets the alter migration that brings it up to date.
    const hasLifecycle = names(contents, 'throttled') ? 'the create migration already has it' : null
    await publish(command, codemods, next('inbox_lifecycle'), published, hasLifecycle)
  }
  for (const feature of FEATURES) {
    const has = names(contents, feature.table) ? 'the create migration already has it' : null
    await publish(command, codemods, next(feature.stub), published, has)
  }

  await codemods.updateRcFile((rcFile) => {
    rcFile.addProvider('adonis-inertia-notifications/notifications_provider')
    rcFile.addCommand('adonis-inertia-notifications/commands')
  })

  /**
   * Router middleware runs after the session middleware in the default
   * kernel, which the toast middleware needs: its flash is only committed
   * when it runs inside the session.
   */
  await codemods.registerMiddleware('router', [
    { path: 'adonis-inertia-notifications/toast_middleware' },
  ])

  const log = (line = '') => command.logger.log(line)
  command.logger.info('adonis-inertia-notifications is configured. Finish the wiring:')
  log()
  log('  1. Add the channel to config/notifications.ts (Facteur):')
  log("       import { inboxChannel } from 'adonis-inertia-notifications'")
  log('       // channels: { inbox: inboxChannel() }')
  log()
  log('  2. Make your User model a recipient:')
  log("       import { withInbox } from 'adonis-inertia-notifications'")
  log('       export default class User extends compose(BaseModel, withInbox()) {')
  log('         notificationTargets() {')
  log('           return { inbox: { notifiableId: String(this.id) } }')
  log('         }')
  log('       }')
  log()
  log('  3. Register the routes in start/routes.ts:')
  log('       router.notifications({ middleware: [middleware.auth()] })')
  log()
  log('  4. Share the inbox and the toasts in your Inertia middleware:')
  log('       share(ctx) { return { ...shareInbox(ctx) } }')
  log('       flash(ctx) { return { ...flashToasts(ctx) } }')
  log()
  log('  The toast middleware was added to the router stack in start/kernel.ts. It must')
  log('  stay after the session middleware, or the flash is not committed.')
  log()
  log('  Run your formatter on the files changed above: they follow the defaults of')
  log('  the AdonisJS codemods, not your project style.')
}
