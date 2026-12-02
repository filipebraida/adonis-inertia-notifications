import { configProvider } from '@adonisjs/core'
import type { ConfigProvider } from '@adonisjs/core/types'
import { kTargetSymbol } from '@facteurjs/core/types'
import type { Channel, ChannelSendParams } from '@facteurjs/core/types'

import { E_INBOX_MISSING_TARGET } from '../errors.js'
import type { NotifiableRef } from '../types.js'
import type { InboxManager } from './inbox_manager.js'
import type { InboxMessage } from './inbox_message.js'
import type { InboxNotification } from './models/inbox_notification.js'

/**
 * What a notifiable returns under `inbox` in `notificationTargets()`. The
 * type defaults to the configured `notifiableType`, so apps with a single
 * kind of recipient only pass the id.
 */
export interface InboxTargets {
  notifiableId: string
  notifiableType?: string
}

/**
 * Facteur channel that stores notifications in the inbox table. All the
 * rules (unique keys, transactions, broadcasting) live in the manager; the
 * channel only turns Facteur's send params into a notifiable reference.
 */
export class InboxChannel implements Channel<
  {},
  InboxMessage,
  InboxNotification | null,
  InboxTargets
> {
  // Only carries the targets type for Facteur's inference, like its own channels.
  [kTargetSymbol] = null as unknown as InboxTargets

  name = 'inbox'

  constructor(protected manager: InboxManager) {}

  async send(
    params: ChannelSendParams<InboxMessage, InboxTargets>
  ): Promise<InboxNotification | null> {
    const { targets, tenantId, message } = params
    const target = inboxTargetOf(this.manager, targets, tenantId)
    if (!target) throw new E_INBOX_MISSING_TARGET()
    return this.manager.store(target, message)
  }
}

/**
 * The notifiable a send goes to, from Facteur's `inbox` targets and tenant:
 * the type defaults to the configured `notifiableType`, and the id and the
 * tenant are stored as strings. `null` when the targets name no id. Shared
 * by the channel and `withInboxRules()`, so both check the same inbox.
 *
 * @internal
 */
export function inboxTargetOf(
  manager: Pick<InboxManager, 'config'>,
  targets: Partial<InboxTargets> | null | undefined,
  tenantId: unknown
): NotifiableRef | null {
  if (!targets || targets.notifiableId === undefined || targets.notifiableId === null) return null
  return {
    type: targets.notifiableType ?? manager.config.notifiableType,
    id: String(targets.notifiableId),
    tenantId: tenantId === undefined || tenantId === null ? null : String(tenantId),
  }
}

/**
 * Channel factory for the `channels` list of `config/notifications.ts`. It is
 * resolved lazily so the manager comes from the container with the app's
 * inbox config.
 */
export function inboxChannel(): ConfigProvider<InboxChannel> {
  return configProvider.create(async (app) => {
    return new InboxChannel(await app.container.make('inbox.manager'))
  })
}

declare module '@facteurjs/core/types' {
  interface NotificationChannels {
    inbox: InboxChannel
  }
}
