// `announced` and the announcement channels' authorization adapted from
// inertiaui/notifications (src/Events/AnnouncementPublished.php,
// src/NotificationsServiceProvider.php), MIT, © Protone Media B.V.
import type { HttpContext } from '@adonisjs/core/http'

import type { InboxManager } from '../inbox/inbox_manager.js'
import type { InboxBroadcaster, NotifiableRef } from '../types.js'
import type { AnnouncementMessage, InboxChange, InboxCounts, RealtimeMessage } from '../wire.js'
import {
  ANNOUNCEMENT_CHANNEL_PATTERNS,
  CHANNEL_PATTERNS,
  announcementChannel,
  announcementChannelsFor,
  channelName,
} from './channels.js'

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

  channelFor(target: NotifiableRef): string | null {
    return channelName(target)
  }

  /** Nothing is published for a notifiable without a channel (see `channelName`). */
  arrived(
    target: NotifiableRef,
    payload: { id: string; counts: InboxCounts; replaces?: string; quiet?: true }
  ): void {
    const channel = channelName(target)
    if (channel === null) return
    const message: RealtimeMessage = { event: 'arrived', id: payload.id, counts: payload.counts }
    // Only when they apply, so an ordinary arrival is the message it always was.
    if (payload.replaces !== undefined) message.replaces = payload.replaces
    if (payload.quiet) message.quiet = true
    this.#transmit.broadcast(channel, message)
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
    const channel = channelName(target)
    if (channel === null) return
    const message: RealtimeMessage = {
      event: 'changed',
      change: payload.change,
      counts: payload.counts,
    }
    if (exceptUid) {
      this.#transmit.broadcastExcept(channel, message, exceptUid)
    } else {
      this.#transmit.broadcast(channel, message)
    }
  }

  /**
   * An announcement published, edited or withdrawn (Stage 7): its id and
   * action only, on everyone's channel or its tenant's. Nothing for an
   * empty tenant (see `announcementChannel`).
   */
  announced(payload: {
    id: string
    action: AnnouncementMessage['action']
    tenantId: string | null
  }): void {
    const channel = announcementChannel(payload.tenantId)
    if (channel === null) return
    const message: AnnouncementMessage = {
      event: 'announcement',
      id: payload.id,
      action: payload.action,
    }
    this.#transmit.broadcast(channel, message)
  }

  announcementChannelsFor(target: NotifiableRef): string[] {
    return announcementChannelsFor(target)
  }
}

/**
 * Only the notifiable itself, in its own tenant, may subscribe to its
 * channel; the announcement channels, any resolved owner (a tenant's, an
 * owner of that tenant). Transmit passes the params as they appear in the
 * channel, still URL-encoded, so they are decoded before comparing with
 * the request's notifiable. Any failure (a malformed escape, a resolver that throws)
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

  // Stage 7: the announcement channels carry ids only, yet are secured all
  // the same (Transmit lets anyone into a channel no pattern secures):
  // everyone's to any request with a resolved owner, a tenant's only to an
  // owner of that tenant. Registered whether announcements are on or not,
  // so the names are never open; while they or their broadcast are off,
  // they are nobody's (an app's own message there would reach no one).
  const announcements = async (ctx: HttpContext, params: { tenant?: string }) => {
    if (manager.config.announcements?.broadcast !== true) return false
    try {
      const target = await manager.targetFor(ctx)
      if (!target) return false
      if (params.tenant === undefined) return true
      return decodeURIComponent(params.tenant) === target.tenantId
    } catch {
      return false
    }
  }
  for (const pattern of ANNOUNCEMENT_CHANNEL_PATTERNS) {
    transmit.authorize<{ tenant?: string }>(pattern, announcements)
  }
}
