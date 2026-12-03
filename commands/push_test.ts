// Adapted from inertiaui/notifications (src/Console/TestPushCommand.php), MIT, © Protone Media B.V.
import { args, BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

import { pushWithoutKeys } from '../src/define_config.js'
import { PushSubscription } from '../src/push/models/push_subscription.js'
import type { NotifiableRef } from '../src/types.js'

/**
 * Sends a test push to every device of one owner (the configured
 * `notifiableType` and the given id) right away, through the real sender
 * (`inbox.push.sendTest`), and prints what each push service answered.
 * Nothing is stored in the inbox: the push carries a test title and body
 * (translatable: `inbox.push_test_title`, `inbox.push_test_body`) and
 * opens the app's root. Each line names the browser, the push service's
 * host (never the endpoint, which is a secret capability), the status and
 * the reason. Fails when push is off, the owner has no device, or no
 * device accepted the push.
 */
export default class PushTest extends BaseCommand {
  static commandName = 'inbox:push:test'
  static description =
    'Send a test push to every device of a user and print how each push service answered'
  static options: CommandOptions = { startApp: true }

  @args.string({ description: 'The id of the user (an owner of the configured notifiableType)' })
  declare id: string

  async run() {
    const manager = await this.app.container.make('inbox.manager')
    const config = manager.config
    if (!config.push) {
      this.logger.error(
        pushWithoutKeys(config)
          ? 'Web push is off because no key is set: set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (generate them with "node ace inbox:push:vapid")'
          : 'Web push is not configured: add a "push" block to config/inbox.ts ("node ace inbox:push:vapid" prints it)'
      )
      this.exitCode = 1
      return
    }

    const target: NotifiableRef = { type: config.notifiableType, id: this.id, tenantId: null }
    // Read before sending: a device the push service no longer knows is
    // removed by the send, and still reported.
    const devices = await PushSubscription.query()
      .where('notifiable_type', target.type)
      .where('notifiable_id', target.id)
    if (devices.length === 0) {
      this.logger.error(
        `${target.type} ${target.id} has no device that receives pushes: sign in as them in a browser (https:// or localhost), turn push on and allow notifications`
      )
      this.exitCode = 1
      return
    }

    const results = await manager.push.sendTest(target)
    await manager.push.settled()

    const byId = new Map(devices.map((device) => [device.id, device]))
    let delivered = 0
    for (const result of results) {
      const device = byId.get(result.subscription)
      const name = device ? deviceName(device) : 'A device'
      const host = device ? hostOf(device.endpoint) : 'unknown host'
      const status = result.status === null ? 'not sent' : String(result.status)
      if (result.delivered) {
        delivered++
        this.logger.success(`${name} · ${host} · ${status} · accepted`)
        continue
      }
      const what = result.removed ? 'removed' : 'refused'
      const reason = result.reason === null ? '' : `: ${result.reason}`
      this.logger.error(`${name} · ${host} · ${status} · ${what}${reason}`)
    }

    if (delivered === 0) {
      this.logger.error(`No device of ${target.type} ${target.id} accepted the test push`)
      this.exitCode = 1
      return
    }
    this.logger.info(
      `${delivered} of ${results.length} device${results.length === 1 ? '' : 's'} accepted the test push; a device that is offline shows it once it is back online`
    )
  }
}

/** "Chrome on macOS", as the device list names it. */
function deviceName(device: PushSubscription): string {
  const browser = device.browser() ?? 'A browser'
  const platform = device.platform()
  return platform === null ? browser : `${browser} on ${platform}`
}

/** The push service's host: the endpoint itself is a secret capability. */
function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host
  } catch {
    return 'unknown host'
  }
}
