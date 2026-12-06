// The announcement channels are adapted from inertiaui/notifications, MIT,
// © Protone Media B.V.
import type { NotifiableRef } from '../types.js'

/**
 * The patterns Transmit authorizes. They differ in segment count, so a
 * channel matches only one.
 */
export const CHANNEL_PATTERNS = [
  'notifications/:type/:id',
  'notifications/tenants/:tenant/:type/:id',
] as const

/**
 * The channel a notifiable's browser subscribes to. Every segment is
 * encoded: Transmit splits on `/`, so a raw slash would add a segment and
 * slip past the authorized patterns.
 *
 * `null` when a segment is empty: Transmit lets anyone into a channel no
 * pattern secures, so no channel (no realtime) is the safe failure.
 */
export function channelName(target: NotifiableRef): string | null {
  if (target.type === '' || target.id === '' || target.tenantId === '') return null
  const type = encodeURIComponent(target.type)
  const id = encodeURIComponent(target.id)
  if (target.tenantId === null) return `notifications/${type}/${id}`
  return `notifications/tenants/${encodeURIComponent(target.tenantId)}/${type}/${id}`
}

/**
 * The patterns of the announcement channels: everyone's, and a tenant's.
 * Two and four segments, so they never match an owner's pattern (three and
 * five). Both are authorized by `authorizeInboxChannels`.
 */
export const ANNOUNCEMENT_CHANNEL_PATTERNS = [
  'notifications/announcements',
  'notifications/tenants/:tenant/announcements',
] as const

/**
 * The channel an announcement is told on: everyone's for `null`, else its
 * tenant's. `null` for an empty tenant.
 */
export function announcementChannel(tenantId: string | null): string | null {
  if (tenantId === null) return 'notifications/announcements'
  if (tenantId === '') return null
  return `notifications/tenants/${encodeURIComponent(tenantId)}/announcements`
}

/**
 * The announcement channels a person's browser listens to: everyone's, and
 * their tenant's when they have one.
 */
export function announcementChannelsFor(target: NotifiableRef): string[] {
  const everyone = announcementChannel(null)!
  const tenantId = target.tenantId
  if (tenantId === null || tenantId === '') return [everyone]
  return [everyone, announcementChannel(tenantId)!]
}
