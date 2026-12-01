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
 */
export function channelName(target: NotifiableRef): string {
  const type = encodeURIComponent(target.type)
  const id = encodeURIComponent(target.id)
  if (target.tenantId === null) return `notifications/${type}/${id}`
  return `notifications/tenants/${encodeURIComponent(target.tenantId)}/${type}/${id}`
}
