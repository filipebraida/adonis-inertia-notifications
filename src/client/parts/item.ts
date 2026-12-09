import { connectActionErrorToasts } from '../core/action_error_toasts.js'
import { countsWithItem, createInboxItems } from '../core/inbox_items.js'
import type { NotificationsPart } from '../core/parts.js'
import { registerDefaults } from '../ui/translations.js'
import { ITEM_TRANSLATIONS } from '../ui/translations/item.js'

/**
 * The single-item actions (read, archive, snooze...) and the arrivals they
 * hear of. Needs `counts`. With the `toasts` part, a failed action that
 * nothing on screen shows raises an error toast.
 */
export function item(): NotificationsPart<'item'> {
  return {
    name: 'item',
    requires: ['counts'],
    setup(ctx) {
      registerDefaults(ITEM_TRANSLATIONS)
      const counts = ctx.get('counts')
      const handle = createInboxItems(counts, counts.http, { bindings: ctx.bindings })
      const withCounts = countsWithItem(counts, handle)
      // Looked up at each failure, so a toasts part in any order (or added later) counts.
      const offErrors = connectActionErrorToasts(withCounts, () =>
        ctx.has('toasts') ? ctx.get('toasts') : null
      )
      return {
        api: { ...handle, withCounts },
        destroy: offErrors,
      }
    },
  }
}
