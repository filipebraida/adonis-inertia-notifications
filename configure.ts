import { access, readdir } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'

import type Configure from '@adonisjs/core/commands/configure'

import { stubsRoot } from './stubs/main.js'

/** The dialect the migrations are written for: `any` checks it when they run. */
type Dialect = 'mysql' | 'other' | 'any'

/**
 * Where and for which database the app's migrations go: the default
 * connection's `migrations.paths` (else the app's migrations directory) and
 * its `client`.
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
 * The app's database config. `configure` does not boot the app, so the
 * config file is imported instead; `null` when there is none. A file that
 * fails to import throws, since its folders are unknown.
 */
async function databaseConfig(command: Configure): Promise<any> {
  const app = command.app
  // `app.config` only exists once the app is booted.
  const loaded = (app as { config?: { get<T>(key: string, fallback: T): T } }).config
  if (loaded) return loaded.get<any>('database', null)
  const exists = (name: string) =>
    access(app.configPath(name)).then(
      () => true,
      () => false
    )
  if (!(await exists('database.ts')) && !(await exists('database.js'))) return null
  // A URL: Node on Windows refuses an absolute path in `import()`.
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

/** The package's tables, one migration each, in the order they run. */
const TABLES = [
  'inbox_notifications',
  'inbox_preferences',
  'inbox_push_subscriptions',
  'inbox_digest_items',
  'inbox_announcements',
]

export async function configure(command: Configure) {
  const codemods = await command.createCodemods()

  // Read before writing anything: configure would publish into the wrong folder.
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
   * would publish a second copy. Each is published once, looking in every
   * folder the app's migrate reads, with increasing timestamps.
   */
  const migrations = await publishedMigrations(command, folders)
  const create = migrations.find(({ file }) =>
    file.endsWith('_create_inbox_notifications_table.ts')
  )
  const folder = create?.folder ?? folders[0]
  let time = Date.now()
  for (const table of TABLES) {
    const file = `create_${table}_table`
    const action = `create ${folder}/*_${file}.ts`
    if (migrations.some((migration) => migration.file.endsWith(`_${file}.ts`))) {
      command.logger.action(action).skipped('already exists')
      continue
    }
    await codemods.makeUsingStub(stubsRoot, `make/migration/${table}.stub`, {
      folder,
      dialect,
      time: time++,
    })
  }

  await codemods.updateRcFile((rcFile) => {
    rcFile.addProvider('adonis-inertia-notifications/notifications_provider')
    rcFile.addCommand('adonis-inertia-notifications/commands')
  })

  /**
   * Router middleware runs after the session middleware, which the toast
   * middleware needs to commit its flash.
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
