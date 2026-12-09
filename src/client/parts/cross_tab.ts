import { connectCrossTab } from '../core/cross_tab.js'
import type { NotificationsPart } from '../core/parts.js'

/** Relays this tab's actions to the other tabs of the app. Needs `counts` and `item`. */
export function crossTab(): NotificationsPart<'crossTab'> {
  return {
    name: 'crossTab',
    requires: ['counts', 'item'],
    setup(ctx) {
      // Node also has a BroadcastChannel; a server render must not open one.
      const off = typeof window === 'undefined' ? () => {} : connectCrossTab(ctx.get('counts').api)
      return { destroy: off }
    },
  }
}
