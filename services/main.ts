import app from '@adonisjs/core/services/app'
import type { InboxManager } from '../src/inbox/inbox_manager.js'

let inbox: InboxManager

await app.booted(async () => {
  inbox = await app.container.make('inbox.manager')
})

export { inbox as default }
