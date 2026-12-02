import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * Optional: the reads already bring a user's ended snoozes back (and an
 * open tab reads at `counts.wakeAt`). Scheduled every minute, this also
 * brings them back for users who are not around, so their other channels
 * and open tabs hear of it on time. Adapted from the reference's
 * `inertia-notifications:unsnooze` (`REF/src/Console/UnsnoozeCommand.php`).
 */
export default class InboxUnsnooze extends BaseCommand {
  static commandName = 'inbox:unsnooze'
  static description = 'Bring back the snoozed inbox items whose time has come, as new ones'
  static options: CommandOptions = { startApp: true }

  async run() {
    const manager = await this.app.container.make('inbox.manager')
    const woken = await manager.wakeAll()
    this.logger.success(`Brought back ${woken} snoozed inbox item${woken === 1 ? '' : 's'}`)
  }
}
