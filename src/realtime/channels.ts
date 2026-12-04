// The announcement channels adapted from inertiaui/notifications
// (src/Events/AnnouncementPublished.php: `broadcastOn`; the channel authorization of
// src/NotificationsServiceProvider.php), MIT, © Protone Media B.V.
import type { NotifiableRef } from '../types.js'

/**
 * The patterns Transmit authorizes. They differ in segment count, so a
 * channel can only ever match one of them.
 */
export const CHANNEL_PATTERNS = [
  'notifications/:type/:id',
  'notifications/tenants/:tenant/:type/:id',
] as const

/**
 * The channel a notifiable's browser subscribes to. Every segment is
 * encoded: Transmit splits channels on `/`, so a raw slash in a tenant or id
 * would add a segment and slip past the authorized patterns. Transmit hands
 * the params to the authorization still encoded, which decodes them.
 *
 * `null` when a segment is empty: such a channel ("notifications/users/")
 * matches no authorized pattern, and Transmit lets anyone subscribe to a
 * channel no pattern secures. No channel means no realtime for that
 * notifiable, which is the safe failure.
 */
export function channelName(target: NotifiableRef): string | null {
  if (target.type === '' || target.id === '' || target.tenantId === '') return null
  const type = encodeURIComponent(target.type)
  const id = encodeURIComponent(target.id)
  if (target.tenantId === null) return `notifications/${type}/${id}`
  return `notifications/tenants/${encodeURIComponent(target.tenantId)}/${type}/${id}`
}

/**
 * The patterns of the announcement channels (Stage 7): everyone's, and a
 * tenant's. Two and four segments, so neither ever matches an owner's
 * pattern (three and five) nor the other way round. Transmit lets anyone
 * into a channel no pattern secures, so both are authorized
 * (`authorizeInboxChannels`): any request with a resolved owner, and on a
 * tenant's, only an owner of that tenant.
 */
export const ANNOUNCEMENT_CHANNEL_PATTERNS = [
  'notifications/announcements',
  'notifications/tenants/:tenant/announcements',
] as const

/**
 * The channel an announcement is told on: everyone's for one shown in
 * every tenant (`null`), else its tenant's, encoded as `channelName`
 * encodes it. `null` for an empty tenant (no announcement has one: it
 * would name a channel no pattern secures).
 */
export function announcementChannel(tenantId: string | null): string | null {
  if (tenantId === null) return 'notifications/announcements'
  if (tenantId === '') return null
  return `notifications/tenants/${encodeURIComponent(tenantId)}/announcements`
}

/**
 * The announcement channels a person's browser listens to: everyone's,
 * and their tenant's when they have one (an empty tenant reads as none,
 * as the announcements read it).
 */
export function announcementChannelsFor(target: NotifiableRef): string[] {
  const everyone = announcementChannel(null)!
  const tenantId = target.tenantId
  if (tenantId === null || tenantId === '') return [everyone]
  return [everyone, announcementChannel(tenantId)!]
}
