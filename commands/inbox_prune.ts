import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

import { isPruneDays, MAX_PRUNE_DAYS } from '../src/prune_days.js'

export default class InboxPrune extends BaseCommand {
  static commandName = 'inbox:prune'
  static description =
    'Delete read or archived inbox items older than N days (unread items are kept), held digest items due that long ago, and ended announcements or those published that long ago'
  static options: CommandOptions = { startApp: true }

  @flags.number({
    description:
      'Age in days; defaults to the pruneAfterDays config option. With announcements on, it also deletes every announcement published more than that many days ago, even one without an end',
    alias: 'd',
  })
  declare days?: number

  async run() {
    // One rule with prune(days) and pruneAfterDays: 0 would delete every
    // read notification and every live announcement.
    if (this.days !== undefined && !isPruneDays(this.days)) {
      this.logger.error(
        `--days must be a positive number of days up to ${MAX_PRUNE_DAYS}, not ${this.days}`
      )
      this.exitCode = 1
      return
    }

    const manager = await this.app.container.make('inbox.manager')
    const deleted = await manager.prune(this.days)
    this.logger.success(`Deleted ${deleted} inbox item${deleted === 1 ? '' : 's'}`)
    // Held items whose send time is that old: a sender that never ran.
    if (manager.config.digests !== null) {
      const held = await manager.digests.prune(this.days)
      this.logger.success(`Deleted ${held} held digest item${held === 1 ? '' : 's'}`)
    }
    // Ended announcements, and those published that long ago, read or not.
    if (manager.announcements.enabled) {
      const gone = await manager.announcements.prune(this.days)
      this.logger.success(`Deleted ${gone} announcement${gone === 1 ? '' : 's'}`)
    }
  }
}
