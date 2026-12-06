import { kTargetSymbol } from '@facteurjs/core/types'
import type { Channel, ChannelSendParams } from '@facteurjs/core/types'

/** What one send handed the channel. */
export interface TestChannelSend<Message = unknown, Targets = unknown> {
  /** What `as<Channel>Message()` built. */
  message: Message
  /** The notifiable's `notificationTargets()` entry for this channel, or `.via()`'s. */
  targets: Targets | undefined
  /** The send's tenant, as Facteur passes it (`undefined` without one). */
  tenantId: string | number | undefined
  /** The notifiable (`undefined` for an anonymous `.via()` send). */
  to: unknown
}

/**
 * A Facteur channel that sends nothing and records each message it is
 * handed. Unlike Facteur's `fake()`, which records before `shouldSend()`
 * runs, it shows whether a mute, a `once()` key or a preference skipped the
 * channel. Use it in `config/notifications.ts` where a channel goes:
 *
 *   export const mailbox = new TestChannel('mail')
 *   // channels: { mail: app.inTest ? mailbox : channels.mail() }
 *
 * Call `clear()` before each test.
 */
export class TestChannel<Message = unknown, Targets = unknown> implements Channel<
  {},
  Message,
  void,
  Targets
> {
  // Carries the targets type for Facteur's inference.
  [kTargetSymbol] = null as unknown as Targets

  /** Marks it as a config provider. */
  readonly type = 'provider' as const

  /** Every send since the last `clear()`, oldest first. */
  readonly sent: Array<TestChannelSend<Message, Targets>> = []

  constructor(readonly name: string) {}

  /** What Facteur's channels config resolves, given the app. */
  resolver = async (_app?: unknown): Promise<this> => this

  send(params: ChannelSendParams<Message, Targets>): void {
    this.sent.push({
      message: params.message,
      targets: params.targets,
      tenantId: params.tenantId,
      to: params.to,
    })
  }

  /** Forgets every recorded send. */
  clear(): void {
    this.sent.length = 0
  }
}
