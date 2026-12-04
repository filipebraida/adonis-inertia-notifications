import { args, BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * Withdraws an announcement from everyone, by its id or its key:
 * `inbox.announcements.withdraw()`. Exits 1 when none has that id or key,
 * and while announcements are off.
 */
export default class InboxAnnouncementsWithdraw extends BaseCommand {
  static commandName = 'inbox:announcements:withdraw'
  static description = 'Withdraw an announcement from everyone, by its id or its key'
  static options: CommandOptions = { startApp: true }

  @args.string({ description: 'The id or the key of the announcement' })
  declare idOrKey: string

  async run() {
    const manager = await this.app.container.make('inbox.manager')
    if (!manager.announcements.enabled) {
      this.logger.error('Announcements are off: set "announcements" in config/inbox.ts')
      this.exitCode = 1
      return
    }
    if (await manager.announcements.withdraw(this.idOrKey)) {
      this.logger.success(`Withdrew announcement ${this.idOrKey}`)
      return
    }
    this.logger.error(`No announcement has the id or key "${this.idOrKey}"`)
    this.exitCode = 1
  }
}
