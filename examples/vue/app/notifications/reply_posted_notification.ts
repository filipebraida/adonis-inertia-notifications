import type User from '#models/user'
import { Notification } from '@facteurjs/adonisjs/types'
import { InboxMessage } from 'adonis-inertia-notifications'

/** One user answered another: what the "Send" button on the home page sends. */
export default class ReplyPostedNotification extends Notification<User, { from: User }> {
  static options = {
    name: 'Reply posted',
    deliverBy: { inbox: true },
  }

  asInboxMessage() {
    const from = this.params.from
    return InboxMessage.make('{name} replied to your post', { name: from.fullName })
      .body('“Sounds good, ship it.”')
      .category('replies')
      .url('/')
      .from(this)
  }
}
