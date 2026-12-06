// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.
import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * Optional: reads already bring a user's ended snoozes back. Scheduled every
 * minute, this also does it for users who are not around: each item comes
 * back on top as new and is announced on realtime. Nothing else is sent.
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
