import { connectAnnouncements } from '../core/announcements.js'
import type { NotificationsPart } from '../core/parts.js'

/**
 * Subscribes the announcement channels the shared prop names and fetches
 * what they tell. Needs `realtime`, `counts` and `item`.
 */
export function announcements(): NotificationsPart<'announcements'> {
  return {
    name: 'announcements',
    requires: ['realtime', 'counts', 'item'],
    setup(ctx) {
      return {
        destroy: connectAnnouncements(ctx.get('item').withCounts, ctx.get('realtime')),
      }
    },
  }
}
