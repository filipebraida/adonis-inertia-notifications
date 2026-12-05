/**
 * Compile-only mirror of the documentation's withInboxRules() example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
interface User {
  notificationTargets(): { inbox: { notifiableId: string } }
}
interface Issue {
  id: number
  number: number
}

// #region readme
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage, withInboxRules } from 'adonis-inertia-notifications'

export default class ReplyPosted extends withInboxRules(Notification<User, { issue: Issue }>) {
  asInboxMessage() {
    return InboxMessage.make('New reply on #{number}', { number: this.params.issue.number })
      .from(this)
      .group(`issue:${this.params.issue.id}`)
  }
  // asMailMessage() { ... }: skipped too while the thread is muted
}
// #endregion
