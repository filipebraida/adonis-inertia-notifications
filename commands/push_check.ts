// Adapted from inertiaui/notifications (src/Console/CheckPushCommand.php), MIT, © Protone Media B.V.
import { readFile } from 'node:fs/promises'

import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'
import type { Database } from '@adonisjs/lucid/database'

import { PUSH_CHANNEL, pushWithoutKeys } from '../src/define_config.js'
import { registeredWorkerRoute } from '../src/http/routes.js'
import type { InboxManager } from '../src/inbox/inbox_manager.js'
import { vapidKeyProblem } from '../src/push/keys.js'
import { redacted } from '../src/push/push_manager.js'
import { OWNER_OF_WARNING } from '../src/push/session_listeners.js'

/**
 * The domains of a subject Apple's push service refuses (403
 * `BadJwtToken`). Reported by the reference
 * (`REF/src/WebPush/Vapid.php`, `REF/docs/notification-center/web-push.md`),
 * not verified here.
 */
const PLACEHOLDER_DOMAINS = ['localhost', 'example.com', 'example.net', 'example.org']

const MIGRATE =
  'run "node ace migration:run" (an app installed before web push publishes the migration first with "node ace configure adonis-inertia-notifications")'

/**
 * Checks each part of the web push setup, one line per part, and says the
 * fix of each failure on the line after it. Exits with 1 when any part
 * fails, so a deploy can run it; a warning (something that works but
 * often goes wrong later) does not fail. Prints no key material but the
 * public key, shortened.
 *
 * The app boots inside the command (not before it), so keys that stop
 * the boot (not one P-256 pair, decision 18 of Stage 5, or only some of
 * them set) are reported as a failed check with their fix.
 */
export default class PushCheck extends BaseCommand {
  static commandName = 'inbox:push:check'
  static description = 'Check the web push setup and say how to fix each problem'
  static options: CommandOptions = { startApp: false }

  #failures = 0
  #db: Database | null = null

  async run() {
    this.#failures = 0
    const manager = await this.#bootedManager()
    if (manager !== null && this.#checkConfigured(manager)) await this.#checkParts(manager)

    if (this.#failures > 0) {
      this.logger.error(
        `Web push is not ready: ${this.#failures} check${this.#failures === 1 ? '' : 's'} failed`
      )
      this.exitCode = 1
      return
    }
    this.logger.success('Web push is ready. Send a test push with "node ace inbox:push:test <id>"')
  }

  /** The manager of the booted app, or `null` (a failed check) when the config stops the boot. */
  async #bootedManager(): Promise<InboxManager | null> {
    try {
      if (!this.app.isBooted) await this.app.boot()
      if (!this.app.isReady) await this.app.start(() => {})
    } catch (error) {
      if ((error as { code?: unknown })?.code !== 'E_INBOX_INVALID_CONFIG') throw error
      // The message names the key and its fix, never a key's value.
      this.#fail(
        'Inbox config',
        redacted(error).replace(/^Invalid inbox config: /, ''),
        'fix config/inbox.ts or the VAPID_* variables as said above, then run this check again'
      )
      return null
    }
    this.#db = await this.app.container.make('lucid.db')
    return this.app.container.make('inbox.manager')
  }

  /** Whether push is on at all; says why not otherwise. */
  #checkConfigured(manager: InboxManager): boolean {
    if (manager.config.push) {
      this.#pass('Push configured')
      return true
    }
    if (pushWithoutKeys(manager.config)) {
      this.#fail(
        'Push configured',
        'push is off because no key is set',
        'set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (generate them with "node ace inbox:push:vapid")'
      )
    } else {
      this.#fail(
        'Push configured',
        'push is not configured',
        'add a "push" block to config/inbox.ts ("node ace inbox:push:vapid" prints it with the keys)'
      )
    }
    return false
  }

  async #checkParts(manager: InboxManager) {
    const push = manager.config.push!
    const problem = vapidKeyProblem(push.publicKey, push.privateKey)
    if (problem === null) {
      this.#pass(
        'VAPID keys',
        `${push.publicKey.slice(0, 8)}…${push.publicKey.slice(-4)} (one P-256 pair)`
      )
    } else {
      // Unreachable once booted (the provider refuses such keys); kept for an app that skipped it.
      this.#fail('VAPID keys', problem, 'generate a new pair with "node ace inbox:push:vapid"')
    }

    this.#checkSubject(push.subject)
    const table = await this.#checkTable(manager)
    await this.#checkWorker(manager)
    this.#checkPreferences(manager)
    await this.#checkLinks(manager, table)
    this.#checkOwner(manager)
  }

  /** The scheme is checked at boot; a subject Apple refuses is only warned about. */
  #checkSubject(subject: string) {
    const scheme = subject.startsWith('mailto:') || subject.startsWith('https://')
    if (!scheme) {
      this.#fail(
        'VAPID subject',
        `"${subject}" is neither a mailto: address nor an https:// URL`,
        'set VAPID_SUBJECT to one, such as mailto:support@your-app.com'
      )
      return
    }
    if (placeholderDomain(subject)) {
      this.#warn(
        'VAPID subject',
        `Apple refuses the pushes of a subject on localhost or example.com (${subject})`,
        'set VAPID_SUBJECT to an address on a domain you own, such as mailto:support@your-app.com'
      )
      return
    }
    this.#pass('VAPID subject', subject)
  }

  /** Whether the devices' table exists. */
  async #checkTable(manager: InboxManager): Promise<boolean> {
    const table = manager.config.pushTable
    let exists: boolean
    try {
      exists = await this.#db!.connection().schema.hasTable(table)
    } catch (error) {
      this.#fail(
        'Subscriptions table',
        `the database could not be reached: ${redacted(error)}`,
        'check the database connection of config/database.ts'
      )
      return false
    }
    if (exists) {
      this.#pass('Subscriptions table', table)
      return true
    }
    this.#fail('Subscriptions table', `the table "${table}" does not exist`, MIGRATE)
    return false
  }

  /**
   * The worker route is registered, its url resolves to it through the
   * router (no request is made), and it serves the worker file of the
   * installed package.
   */
  async #checkWorker(manager: InboxManager) {
    const label = 'Service worker route'
    const registered = registeredWorkerRoute(manager)
    if (registered === null) {
      this.#fail(
        label,
        'the routes of the inbox are not registered',
        'call router.notifications() in start/routes.ts'
      )
      return
    }
    const { router, route } = registered
    if (!router.commited) router.commit()
    const json = route.toJSON()
    const hostname = json.domain === 'root' ? undefined : json.domain
    const matched = router.match(json.pattern, 'GET', false, hostname)
    if (
      matched === null ||
      matched.route.pattern !== json.pattern ||
      matched.route.name !== json.name
    ) {
      this.#fail(
        label,
        `${json.pattern} is answered by another route${matched?.route.name ? ` (${matched.route.name})` : ''}`,
        'register router.notifications() before the route that takes its url in start/routes.ts'
      )
      return
    }
    const { PUSH_WORKER_FILE } = await import('../providers/notifications_provider.js')
    let file: string | null = null
    try {
      file = await readFile(PUSH_WORKER_FILE, 'utf8')
    } catch {
      file = null
    }
    if (file === null || manager.push.workerSource() !== file) {
      this.#fail(
        label,
        `${json.pattern} does not serve the worker file of the installed package (${PUSH_WORKER_FILE})`,
        'reinstall adonis-inertia-notifications if the file is missing, then restart the app so it reads the file again'
      )
      return
    }
    this.#pass(label, json.pattern)
  }

  /** Decision 14 of Stage 5: the app declares the push column. */
  #checkPreferences(manager: InboxManager) {
    const label = 'Push preference column'
    const preferences = manager.config.preferences
    if (preferences === null || preferences === undefined) {
      this.#pass(label, 'no preferences configured: every push() is sent')
      return
    }
    const column = preferences.channels.find((channel) => channel.via.includes(PUSH_CHANNEL))
    if (column) {
      this.#pass(label, column.key)
      return
    }
    this.#warn(
      label,
      'no preference channel covers push: pushes follow the in-app choice alone',
      "add push: { label: 'Push', via: ['push'] } to preferences.channels in config/inbox.ts"
    )
  }

  /** The base of a push's link: `push.url`, else the origin each device subscribed from. */
  async #checkLinks(manager: InboxManager, table: boolean) {
    const label = 'Links'
    const url = manager.config.push!.url
    if (url !== null) {
      this.#pass(label, url)
      return
    }
    let origin: string | null = null
    if (table) {
      try {
        const row = await this.#db!.connection()
          .from(manager.config.pushTable)
          .whereNotNull('origin')
          .select('origin')
          .first()
        origin = (row?.origin as string | undefined) ?? null
      } catch {
        origin = null
      }
    }
    if (origin !== null) {
      this.#pass(label, `${origin} (each device's origin; set push.url in production)`)
      return
    }
    this.#warn(
      label,
      'no push.url and no device with an origin: a push has no absolute link to open',
      'set push.url in config/inbox.ts to the public url of the app'
    )
  }

  /** The same warning as at boot. */
  #checkOwner(manager: InboxManager) {
    if (manager.config.push!.ownerOf === null && manager.hasNotifiableResolver()) {
      this.#warn(
        'Owner at sign-in',
        OWNER_OF_WARNING.replace(/^adonis-inertia-notifications: /, ''),
        'set push.ownerOf in config/inbox.ts'
      )
    }
  }

  #pass(label: string, detail?: string) {
    this.logger.success(detail === undefined ? label : `${label}: ${detail}`)
  }

  #warn(label: string, problem: string, fix: string) {
    this.logger.warning(`${label}: ${problem}`)
    this.logger.log(`  → ${fix}`)
  }

  #fail(label: string, problem: string, fix: string) {
    this.#failures++
    this.logger.error(`${label}: ${problem}`)
    this.logger.log(`  → ${fix}`)
  }
}

/** Whether a subject's domain is one Apple refuses, or under one. */
function placeholderDomain(subject: string): boolean {
  let domain: string
  if (subject.startsWith('mailto:')) {
    domain = (subject.slice('mailto:'.length).split('?')[0].split('@').pop() ?? '').toLowerCase()
  } else {
    try {
      domain = new URL(subject).hostname.toLowerCase()
    } catch {
      return false
    }
  }
  return PLACEHOLDER_DOMAINS.some((name) => domain === name || domain.endsWith(`.${name}`))
}
