/**
 * Compile-only mirror of the documentation's test channel configuration example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// config/notifications.ts
import app from '@adonisjs/core/services/app'
import { channels, defineConfig } from '@facteurjs/adonisjs'
import { inboxChannel } from 'adonis-inertia-notifications'
import { TestChannel } from 'adonis-inertia-notifications/testing'

// In tests, the mail goes to this channel, which records it and sends nothing.
export const sentMail = new TestChannel('mail')

const config = defineConfig({
  // ...
  channels: {
    inbox: inboxChannel(),
    mail: app.inTest ? sentMail : channels.mail(),
  },
})
// #endregion

void config
