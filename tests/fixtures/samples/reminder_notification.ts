import { Notification } from '@facteurjs/core/types'

/** An async sample. */
export default class ReminderNotification extends Notification<any, { text: string }> {
  static options = { name: 'reminder', deliverBy: { a: true } as Record<string, boolean> }

  static async sample() {
    return { text: 'Do not forget' }
  }

  asAMessage() {
    return { text: this.params.text }
  }
}
