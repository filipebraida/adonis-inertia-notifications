/**
 * Compile-only mirror of the documentation's sample of a notification (`inbox:send`), checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// app/notifications/member_invited_notification.ts
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage } from 'adonis-inertia-notifications'
import type User from '#models/user'

type Params = { invitee: string }

export default class MemberInvitedNotification extends Notification<User, Params> {
  static options = {
    name: 'member-invited',
    deliverBy: { inbox: true },
  }

  // What `node ace inbox:send` sends: the params of a real invitation.
  static sample(): Params {
    return { invitee: 'Sample Invitee' }
  }

  asInboxMessage() {
    return InboxMessage.make('{name} was invited', { name: this.params.invitee }).from(this)
  }
}
// #endregion
