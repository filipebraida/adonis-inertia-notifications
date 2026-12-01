import type { HttpContext } from '@adonisjs/core/http'

import type { InboxManager } from '../inbox/inbox_manager.js'
import type { InboxBroadcaster, NotifiableRef } from '../types.js'
import type { InboxChange, InboxCounts, RealtimeMessage } from '../wire.js'
import { CHANNEL_PATTERNS, channelName } from './channels.js'

/**
 * The part of the Transmit instance this package uses. Written out instead
 * of imported because @adonisjs/transmit is an optional peer: an app without
 * it must still load this package.
 */
export interface TransmitLike {
  broadcast(channel: string, payload: any): void
  broadcastExcept(channel: string, payload: any, uid: string | string[]): void
  authorize<P extends Record<string, string>>(
    channel: string,
    cb: (ctx: HttpContext, params: P) => boolean | Promise<boolean>
  ): void
}

/** Publishes inbox events on the notifiable's Transmit channel. */
export class TransmitBroadcaster implements InboxBroadcaster {
  #transmit: TransmitLike

  constructor(transmit: TransmitLike) {
    this.#transmit = transmit
  }

  channelFor(target: NotifiableRef): string {
    return channelName(target)
  }

  arrived(target: NotifiableRef, payload: { id: string; counts: InboxCounts }): void {
    const message: RealtimeMessage = { event: 'arrived', id: payload.id, counts: payload.counts }
    this.#transmit.broadcast(channelName(target), message)
  }

  /**
   * The tab that made the change already applied it from the HTTP response,
   * so it is left out when its uid is known.
   */
  changed(
    target: NotifiableRef,
    payload: { change: InboxChange; counts: InboxCounts },
    exceptUid?: string
  ): void {
    const message: RealtimeMessage = {
      event: 'changed',
      change: payload.change,
      counts: payload.counts,
    }
    if (exceptUid) {
      this.#transmit.broadcastExcept(channelName(target), message, exceptUid)
    } else {
      this.#transmit.broadcast(channelName(target), message)
    }
  }
}

/**
 * Only the notifiable itself, in its own tenant, may subscribe to its
 * channel. Transmit passes the params as they appear in the channel, still
 * URL-encoded, so they are decoded before comparing with the request's
 * notifiable. Any failure (a malformed escape, a resolver that throws)
 * refuses the subscription.
 */
export function authorizeInboxChannels(transmit: TransmitLike, manager: InboxManager): void {
  const check = async (
    ctx: HttpContext,
    params: { type: string; id: string; tenant?: string }
  ): Promise<boolean> => {
    try {
      const target = await manager.targetFor(ctx)
      if (!target) return false
      const tenant = params.tenant === undefined ? null : decodeURIComponent(params.tenant)
      return (
        decodeURIComponent(params.type) === target.type &&
        decodeURIComponent(params.id) === target.id &&
        tenant === target.tenantId
      )
    } catch {
      return false
    }
  }

  for (const pattern of CHANNEL_PATTERNS) {
    transmit.authorize<{ type: string; id: string; tenant?: string }>(pattern, check)
  }
}
