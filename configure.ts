import { access, readdir, readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import type Configure from '@adonisjs/core/commands/configure'

import { stubsRoot } from './stubs/main.js'

type Codemods = Awaited<ReturnType<Configure['createCodemods']>>

/**
 * The migration folders the app's migrate reads, as Lucid finds them: the
 * `migrations.paths` of the default connection in `config/database.ts`
 * (an app may keep them in modules, as the starter kit does), else the
 * app's migrations directory. Relative to the app root.
 */
async function migrationFolders(command: Configure): Promise<string[]> {
  const app = command.app
  const database = await databaseConfig(command)
  const paths = database?.connections?.[database?.connection]?.migrations?.paths
  const folders = Array.isArray(paths)
    ? paths.filter((path): path is string => typeof path === 'string' && path !== '')
    : []
  if (folders.length > 0) {
    return folders.map((folder) => (isAbsolute(folder) ? app.relativePath(folder) : folder))
  }
  return [app.relativePath(app.migrationsPath()) || 'database/migrations']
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
 * An app that ran the first create migration lacks the lifecycle schema
 * (snooze, mute, collapse, throttle): it gets the alter migration, once. A
 * create migration published since already has that schema (its
 * `throttled` column tells), and gets nothing.
 */
async function publishLifecycle(
  command: Configure,
  codemods: Codemods,
  folder: string,
  create: string,
  published: string[]
) {
  const action = `create ${folder}/*_inbox_lifecycle.ts`
  if (published.some((file) => file.endsWith('_inbox_lifecycle.ts'))) {
    command.logger.action(action).skipped('already exists')
    return
  }
  if (names(create, 'throttled')) {
    command.logger.action(action).skipped('the create migration already has it')
    return
  }
  await codemods.makeUsingStub(stubsRoot, 'make/migration/inbox_lifecycle.stub', {
    folder,
    time: Date.now(),
  })
}

/**
 * Same for the preferences table: an app whose create migration predates it
 * gets the migration that creates it, once, next to the create one.
 */
async function publishPreferences(
  command: Configure,
  codemods: Codemods,
  folder: string,
  create: string,
  published: string[]
) {
  const action = `create ${folder}/*_inbox_preferences.ts`
  if (published.some((file) => file.endsWith('_inbox_preferences.ts'))) {
    command.logger.action(action).skipped('already exists')
    return
  }
  if (names(create, 'inbox_preferences')) {
    command.logger.action(action).skipped('the create migration already has it')
    return
  }
  await codemods.makeUsingStub(stubsRoot, 'make/migration/inbox_preferences.stub', {
    folder,
    time: Date.now(),
  })
}

/**
 * Same for the push subscriptions table: an app whose create migration
 * predates web push gets the migration that creates it, once.
 */
async function publishPush(
  command: Configure,
  codemods: Codemods,
  folder: string,
  create: string,
  published: string[]
) {
  const action = `create ${folder}/*_inbox_push_subscriptions.ts`
  if (published.some((file) => file.endsWith('_inbox_push_subscriptions.ts'))) {
    command.logger.action(action).skipped('already exists')
    return
  }
  if (names(create, 'inbox_push_subscriptions')) {
    command.logger.action(action).skipped('the create migration already has it')
    return
  }
  await codemods.makeUsingStub(stubsRoot, 'make/migration/inbox_push_subscriptions.stub', {
    folder,
    time: Date.now(),
  })
}

/**
 * Same for the table of held messages (digests): an app whose create
 * migration predates it gets the migration that creates it, once.
 */
async function publishDigests(
  command: Configure,
  codemods: Codemods,
  folder: string,
  create: string,
  published: string[]
) {
  const action = `create ${folder}/*_inbox_digest_items.ts`
  if (published.some((file) => file.endsWith('_inbox_digest_items.ts'))) {
    command.logger.action(action).skipped('already exists')
    return
  }
  if (names(create, 'inbox_digest_items')) {
    command.logger.action(action).skipped('the create migration already has it')
    return
  }
  await codemods.makeUsingStub(stubsRoot, 'make/migration/inbox_digest_items.stub', {
    folder,
    time: Date.now(),
  })
}

/**
 * Same for the announcements tables (both in one migration): an app whose
 * create migration predates them gets the migration that creates them, once.
 */
async function publishAnnouncements(
  command: Configure,
  codemods: Codemods,
  folder: string,
  create: string,
  published: string[]
) {
  const action = `create ${folder}/*_inbox_announcements.ts`
  if (published.some((file) => file.endsWith('_inbox_announcements.ts'))) {
    command.logger.action(action).skipped('already exists')
    return
  }
  if (names(create, 'inbox_announcements')) {
    command.logger.action(action).skipped('the create migration already has it')
    return
  }
  await codemods.makeUsingStub(stubsRoot, 'make/migration/inbox_announcements.stub', {
    folder,
    time: Date.now(),
  })
}

export async function configure(command: Configure) {
  const codemods = await command.createCodemods()

  // Read before anything is written: without the app's migration folders,
  // configure would publish into the wrong one.
  let folders: string[]
  try {
    folders = await migrationFolders(command)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    command.logger.error(
      `Cannot import config/database.ts to find the app's migration folders: ${reason}. ` +
        'Nothing was changed. Run configure again where the app imports it (with its environment set).'
    )
    command.exitCode = 1
    return
  }

  await codemods.makeUsingStub(stubsRoot, 'config/inbox.stub', {})
  /**
   * The migration file name carries a timestamp, so running configure again
   * would publish a second copy and the next migrate would fail with "table
   * already exists". Publish it only once, looking in every folder the
   * app's migrate reads; the migrations that bring an older table up to
   * date go next to it.
   */
  const migrations = await publishedMigrations(command, folders)
  const published = migrations.map(({ file }) => file)
  const create = migrations.find(({ file }) =>
    file.endsWith('_create_inbox_notifications_table.ts')
  )
  if (create) {
    command.logger
      .action(`create ${create.folder}/*_create_inbox_notifications_table.ts`)
      .skipped('already exists')
    const contents = await readFile(
      join(command.app.makePath(create.folder), create.file),
      'utf8'
    ).catch(() => '')
    await publishLifecycle(command, codemods, create.folder, contents, published)
    await publishPreferences(command, codemods, create.folder, contents, published)
    await publishPush(command, codemods, create.folder, contents, published)
    await publishDigests(command, codemods, create.folder, contents, published)
    await publishAnnouncements(command, codemods, create.folder, contents, published)
  } else {
    await codemods.makeUsingStub(stubsRoot, 'make/migration/inbox_notifications.stub', {
      folder: folders[0],
      time: Date.now(),
    })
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
