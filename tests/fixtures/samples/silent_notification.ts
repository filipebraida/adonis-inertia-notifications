import { Notification } from '@facteurjs/core/types'

/** No `sample()`: never listed by `inbox:send`. */
export default class SilentNotification extends Notification<any, {}> {
  static options = { name: 'silent', deliverBy: { a: true } as Record<string, boolean> }

  asAMessage() {
    return { text: 'shh' }
  }
}
