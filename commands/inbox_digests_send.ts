// Adapted from inertiaui/notifications (src/Console/SendDigestsCommand.php), MIT, © Protone Media B.V.
import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * Sends the digests that are due: `inbox.digests.sendDue()`. Run it every
 * minute (cron, a process manager, or call `sendDue()` from a scheduled
 * job); two runs at once never send one digest twice. The reference's
 * `inertia-notifications:send-digests`.
 */
export default class InboxDigestsSend extends BaseCommand {
  static commandName = 'inbox:digests:send'
  static description = 'Send the notification digests that are due (run it every minute)'
  static options: CommandOptions = { startApp: true }

  @flags.number({
    description: 'Owners sent per run at most; defaults to ten batches of digests.batch',
  })
  declare limit?: number

  async run() {
    if (this.limit !== undefined && (!Number.isInteger(this.limit) || this.limit <= 0)) {
      this.logger.error('--limit must be a positive whole number.')
      this.exitCode = 1
      return
    }
    const manager = await this.app.container.make('inbox.manager')
    if (manager.config.digests === null) {
      this.logger.info('Digests are off ("digests" is not set in config/inbox.ts): nothing to send')
      return
    }
    const run = await manager.digests.sendDue(this.limit === undefined ? {} : { limit: this.limit })
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
    this.logger.success(
      `Sent ${plural(run.sent, 'digest')} to ${plural(run.owners, 'owner')} (${run.left} left out, ${run.failed} failed, ${run.moved} moved)`
    )
    // Exit 0 also with failed sends (the next run tries them again): a
    // monitor reads the counts from this line instead.
    this.logger.log(JSON.stringify(run))
  }
}
