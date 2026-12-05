/**
 * Compile-only mirror of the documentation's collapse() example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage } from 'adonis-inertia-notifications'

interface User {
  notificationTargets(): { inbox: { notifiableId: string } }
}

export class Commented extends Notification<User, { author: { name: string; avatar?: string } }> {
  // #region readme
  asInboxMessage() {
    return InboxMessage.make('{actors} commented on issue #{number}', { number: 42 })
      .from(this)
      .group('issue:42')
      .actor(this.params.author) // { name, avatar?, key? } or toInboxActor()
      .collapse(10) // minutes, 60 by default, at most 366 days
  }
  // #endregion
}
