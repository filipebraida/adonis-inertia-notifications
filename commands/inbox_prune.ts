import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

export default class InboxPrune extends BaseCommand {
  static commandName = 'inbox:prune'
  static description =
    'Delete read or archived inbox items older than N days (unread items are kept)'
  static options: CommandOptions = { startApp: true }

  @flags.number({
    description: 'Age in days; defaults to the pruneAfterDays config option',
    alias: 'd',
  })
  declare days?: number

  async run() {
    if (this.days !== undefined && (!Number.isFinite(this.days) || this.days < 0)) {
      this.logger.error('--days must be a non-negative number.')
      this.exitCode = 1
      return
    }

    const manager = await this.app.container.make('inbox.manager')
    const deleted = await manager.prune(this.days)
    this.logger.success(`Deleted ${deleted} inbox item${deleted === 1 ? '' : 's'}`)
  }
}
