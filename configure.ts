import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type Configure from '@adonisjs/core/commands/configure'

import { stubsRoot } from './stubs/main.js'

/**
 * An app that ran the first create migration lacks the lifecycle schema
 * (snooze, mute, collapse, throttle): it gets the alter migration, once. A
 * create migration published since already has that schema (its
 * `throttled` column tells), and gets nothing.
 */
async function publishLifecycle(
  command: Configure,
  codemods: Awaited<ReturnType<Configure['createCodemods']>>,
  createPath: string,
  published: string[]
) {
  const action = 'create database/migrations/*_inbox_lifecycle.ts'
  if (published.some((file) => file.endsWith('_inbox_lifecycle.ts'))) {
    command.logger.action(action).skipped('already exists')
    return
  }
  const contents = await readFile(createPath, 'utf8').catch(() => '')
  // Any quote style: a formatter may have rewritten the published file.
  if (/(['"`])throttled\1/.test(contents)) {
    command.logger.action(action).skipped('the create migration already has it')
    return
  }
  await codemods.makeUsingStub(stubsRoot, 'make/migration/inbox_lifecycle.stub', {
    time: Date.now(),
  })
}

export async function configure(command: Configure) {
  const codemods = await command.createCodemods()

  await codemods.makeUsingStub(stubsRoot, 'config/inbox.stub', {})
  /**
   * The migration file name carries a timestamp, so running configure again
   * would publish a second copy and the next migrate would fail with "table
   * already exists". Publish it only once.
   */
  const migrationsDir = command.app.migrationsPath()
  const published = await readdir(migrationsDir).catch(() => [] as string[])
  const create = published.find((file) => file.endsWith('_create_inbox_notifications_table.ts'))
  if (create) {
    command.logger
      .action('create database/migrations/*_create_inbox_notifications_table.ts')
      .skipped('already exists')
    await publishLifecycle(command, codemods, join(migrationsDir, create), published)
  } else {
    await codemods.makeUsingStub(stubsRoot, 'make/migration/inbox_notifications.stub', {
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
