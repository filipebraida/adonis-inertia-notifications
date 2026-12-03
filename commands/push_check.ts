// Adapted from inertiaui/notifications (src/Console/CheckPushCommand.php), MIT, © Protone Media B.V.
import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'
import type { Database } from '@adonisjs/lucid/database'

import type { InboxManager } from '../src/inbox/inbox_manager.js'

/**
 * What the checks use of the package, imported when the command runs:
 * `node ace` imports every command module to list it, so the module
 * itself loads nothing but Ace (the push layer, the models, vine and
 * Lucid would load with every Ace command of the app).
 */
async function load() {
  const [config, routes, keys, manager, listeners, provider, fs] = await Promise.all([
    import('../src/define_config.js'),
    import('../src/http/routes.js'),
    import('../src/push/keys.js'),
    import('../src/push/push_manager.js'),
    import('../src/push/session_listeners.js'),
    import('../providers/notifications_provider.js'),
    import('node:fs/promises'),
  ])
  return {
    PUSH_CHANNEL: config.PUSH_CHANNEL,
    pushWithoutKeys: config.pushWithoutKeys,
    registeredWorkerRoute: routes.registeredWorkerRoute,
    vapidKeyProblem: keys.vapidKeyProblem,
    redacted: manager.redacted,
    OWNER_OF_WARNING: listeners.OWNER_OF_WARNING,
    PUSH_WORKER_FILE: provider.PUSH_WORKER_FILE,
    readFile: fs.readFile,
  }
}
type Lib = Awaited<ReturnType<typeof load>>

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
 * The app boots inside the command (not before it), so a boot that fails
 * is reported as a failed check with its own message: keys that are not
 * one P-256 pair (decision 18 of Stage 5) or only some of them set, with
 * the VAPID fix, or any other reason, said as it is.
 */
export default class PushCheck extends BaseCommand {
  static commandName = 'inbox:push:check'
  static description = 'Check the web push setup and say how to fix each problem'
  static options: CommandOptions = { startApp: false }

  #failures = 0
  #db: Database | null = null
  #lib!: Lib

  async run() {
    this.#failures = 0
    this.#lib = await load()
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

  /** The manager of the booted app, or `null` (a failed check) when the app cannot boot. */
  async #bootedManager(): Promise<InboxManager | null> {
    try {
      if (!this.app.isBooted) await this.app.boot()
      if (!this.app.isReady) await this.app.start(() => {})
    } catch (error) {
      // Said as it is: keys that are not one pair, or only some of them set,
      // but also any other reason. A message of the package names the key
      // and its fix, never a key's value; any url in it is redacted.
      const message = this.#lib.redacted(error)
      const keys = /VAPID|"push\./.test(message)
      this.#fail(
        'App boot',
        `the app could not boot: ${message}`,
        keys
          ? 'fix the VAPID_* variables or the "push" block of config/inbox.ts as said above, then run this check again'
          : 'fix the error above, then run this check again'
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
    if (this.#lib.pushWithoutKeys(manager.config)) {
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
    const problem = this.#lib.vapidKeyProblem(push.publicKey, push.privateKey)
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
        `the database could not be reached: ${this.#lib.redacted(error)}`,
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
   * The worker route is registered and serves the worker file of the
   * installed package (no request is made). Its path is read from the
   * route itself, with any prefix of a group the app wrapped it in.
   */
  async #checkWorker(manager: InboxManager) {
    const label = 'Service worker route'
    const { registeredWorkerRoute, readFile, PUSH_WORKER_FILE } = this.#lib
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
    const column = preferences.channels.find((channel) =>
      channel.via.includes(this.#lib.PUSH_CHANNEL)
    )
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
      this.#pass(
        label,
        `${origin} (each device's origin; set push.url only when a proxy adds a sub-path the router does not know)`
      )
      return
    }
    // A fresh deploy: no device yet. Without push.url each device's links
    // use the origin it subscribes from, which is what most apps want.
    this.#pass(
      label,
      "each device's origin (no push.url): nothing to check until a device subscribes"
    )
  }

  /** The same warning as at boot. */
  #checkOwner(manager: InboxManager) {
    if (manager.config.push!.ownerOf === null && manager.hasNotifiableResolver()) {
      this.#warn(
        'Owner at sign-in',
        this.#lib.OWNER_OF_WARNING.replace(/^adonis-inertia-notifications: /, ''),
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
