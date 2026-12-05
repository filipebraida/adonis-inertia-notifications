/**
 * Compile-only mirror of the documentation's unlessReadWithin example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
interface User {
  notificationTargets(): { inbox: { notifiableId: string }; mail: { to: string } }
}

// #region readme
// app/notifications/comment_posted.ts
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage, withInboxRules } from 'adonis-inertia-notifications'

export default class CommentPosted extends withInboxRules(
  Notification<User, { issueId: number; author: string }>
) {
  static options = {
    name: 'comment-posted',
    category: 'comments',
    deliverBy: { inbox: true, mail: true },
  }

  asInboxMessage() {
    return InboxMessage.make('{author} commented', { author: this.params.author })
      .from(this)
      .url(`/issues/${this.params.issueId}`)
      .push()
      .unlessReadWithin(30, ['mail', 'push']) // mail and push only if still unread in 30 minutes
  }
  // asMailMessage() { ... }: built when the wait ends, if the comment is still unread
}

// config/inbox.ts, in digests: the classes a wait sends again, by options.name
// redeliver: { 'comment-posted': () => import('#notifications/comment_posted') },
// #endregion
