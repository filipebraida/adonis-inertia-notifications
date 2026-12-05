import { Notification } from '@facteurjs/core/types'

export interface GreetingParams {
  name: string
  /** A channel whose send throws, to show a failure. */
  fail?: 'a' | 'b'
}

/** Sends a greeting on two channels; its sample greets the notifiable by name. */
export default class GreetingNotification extends Notification<any, GreetingParams> {
  static options = {
    name: 'greeting',
    deliverBy: { a: true, b: true } as Record<string, boolean>,
  }

  static sample(to: { name: string; fail?: 'a' | 'b' }): GreetingParams {
    return { name: to.name, fail: to.fail }
  }

  asAMessage() {
    return { text: `Hi ${this.params.name}`, fail: this.params.fail === 'a' }
  }

  asBMessage() {
    return { text: `Hi ${this.params.name}`, fail: this.params.fail === 'b' }
  }
}
