// Adapted from inertiaui/notifications (src/Console/UnsnoozeCommand.php), MIT, © Protone Media B.V.
import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * Optional: the reads already bring a user's ended snoozes back (and an
 * open tab reads at `counts.wakeAt`). Scheduled every minute, this also
 * brings them back for users who are not around, on time: each item comes
 * back on top as new and is announced on realtime (open tabs count it).
 * Nothing else is sent: no mail nor any other channel. The reference's
 * `inertia-notifications:unsnooze`.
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
