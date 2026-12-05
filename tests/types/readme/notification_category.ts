/**
 * Compile-only mirror of the documentation's notificationCategory() example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import type { TestChannel } from 'adonis-inertia-notifications/testing'

// An app's channels, as its config/notifications.ts declares them.
declare module '@facteurjs/core/types' {
  interface NotificationChannels {
    mail: TestChannel<{ subject: string }, { to: string }>
  }
}

interface User {
  id: number
  notificationTargets(): { mail: { to: string } }
}

// #region readme
import { Notification } from '@facteurjs/adonisjs/types'
import { withInboxRules } from 'adonis-inertia-notifications'

export default class WeeklyDigest extends withInboxRules(Notification<User, { team: string }>) {
  static options = { name: 'Weekly digest', deliverBy: { mail: true } }

  // No inbox message to carry a category: the class names it.
  notificationCategory() {
    return this.params.team === 'ops' ? 'deploys' : 'comments'
  }

  // asMailMessage() { ... }: skipped while the user switched the category off by mail
}
// #endregion
