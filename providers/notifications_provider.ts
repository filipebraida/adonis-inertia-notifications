import type { ApplicationService } from '@adonisjs/core/types'

import { defineConfig } from '../src/define_config.js'
import { InboxNotification } from '../src/inbox/models/inbox_notification.js'
import { InboxManager } from '../src/inbox/inbox_manager.js'
import type { InboxConfig, ResolvedInboxConfig } from '../src/types.js'

export default class NotificationsProvider {
  constructor(protected app: ApplicationService) {}

  /**
   * Resolved once the config is known so the model follows the table the
   * app configured, without the model importing the container.
   */
  async boot() {
    const manager = await this.app.container.make('inbox.manager')
    InboxNotification.table = manager.config.table
  }

  register() {
    this.app.container.singleton('inbox.manager', async () => {
      // The config key is "inbox" because "notifications" belongs to Facteur.
      // A config that already went through defineConfig is used as is;
      // anything else (including a missing file) is resolved with defaults.
      const raw = this.app.config.get<InboxConfig | ResolvedInboxConfig>('inbox', {})
      const config = defineConfig(raw as InboxConfig)
      const db = await this.app.container.make('lucid.db')
      const emitter = await this.app.container.make('emitter')
      const logger = await this.app.container.make('logger')
      return new InboxManager(config, db, emitter, logger)
    })
  }
}
