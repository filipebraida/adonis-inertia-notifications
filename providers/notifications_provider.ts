import { HttpContext, Router } from '@adonisjs/core/http'
import type { ApplicationService } from '@adonisjs/core/types'

import { defineConfig } from '../src/define_config.js'
import { InboxNotification } from '../src/inbox/models/inbox_notification.js'
import { InboxManager } from '../src/inbox/inbox_manager.js'
import { registerInboxRoutes, type InboxRoutesOptions } from '../src/http/routes.js'
import { registerSharedManager } from '../src/http/shared_props.js'
import { ToastQueue } from '../src/toast/toast_queue.js'
import type { InboxConfig, ResolvedInboxConfig } from '../src/types.js'

const managers = new WeakMap<Router, InboxManager>()

export default class NotificationsProvider {
  constructor(protected app: ApplicationService) {}

  /**
   * Resolved once the config is known so the model follows the table the
   * app configured, without the model importing the container.
   */
  async boot() {
    const manager = await this.app.container.make('inbox.manager')
    InboxNotification.table = manager.config.table
    registerSharedManager(manager)

    // Each router remembers its own manager: the macro lives on the Router
    // class, which is shared by every app in the process (tests boot many).
    const router = await this.app.container.make('router')
    managers.set(router, manager)
    Router.macro('notifications', function (this: Router, opts?: InboxRoutesOptions) {
      const owner = managers.get(this)
      if (!owner) {
        throw new Error('router.notifications() needs the notifications provider to be booted')
      }
      return registerInboxRoutes(this, owner, opts)
    })

    // One queue per request: the getter is a singleton on each context,
    // created the first time a toast is queued or read.
    HttpContext.getter('toast', () => new ToastQueue(), true)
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
