// Announcement subscriptions adapted from inertiaui/notifications (js/realtime.ts), MIT, © Protone
// Media B.V.
import type { InboxCountsApi } from './inbox_counts.js'
import type { InboxItemsApi } from './inbox_items.js'
import { isAnnouncementMessage, type RealtimeChannels } from './realtime.js'

const LOG_PREFIX = '[adonis-inertia-notifications]'

/**
 * Keeps the announcement channels the shared prop names subscribed, and
 * hands their messages to `inbox.receiveAnnouncement`. Anything else on them
 * is dropped.
 */
export function connectAnnouncements(
  inbox: Pick<InboxCountsApi, 'store'> & Pick<InboxItemsApi, 'receiveAnnouncement'>,
  channels: RealtimeChannels
): () => void {
  let disposed = false
  // The channels subscribed, with their unsubscribe; only those the prop names.
  const shared = new Map<string, () => void>()

  function sync() {
    const wanted = new Set(disposed ? [] : inbox.store.getSnapshot().announcementChannels)
    for (const [name, off] of [...shared]) {
      if (wanted.has(name)) continue
      shared.delete(name)
      off()
    }
    for (const name of wanted) {
      if (shared.has(name)) continue
      // Drops messages in flight from a subscription already let go of.
      let live = true
      try {
        const off = channels.subscribe(name, (msg) => {
          if (live && isAnnouncementMessage(msg)) void inbox.receiveAnnouncement(msg)
        })
        shared.set(name, () => {
          live = false
          off()
        })
      } catch (error) {
        // Recorded, so a failure is not retried on every store update.
        shared.set(name, () => {})
        console.error(`${LOG_PREFIX} could not subscribe to "${name}"`, error)
      }
    }
  }

  const offStore = inbox.store.subscribe(sync)
  sync()

  return () => {
    if (disposed) return
    disposed = true
    offStore()
    sync()
  }
}
