import { createInboxList } from '../core/inbox_list.js'
import { composeInboxApi } from '../core/inbox_store.js'
import type { NotificationsPart } from '../core/parts.js'
import { registerDefaults } from '../ui/translations.js'
import { INBOX_TRANSLATIONS } from '../ui/translations/inbox.js'

/**
 * The lists of the notification center and the list page, over the same
 * counts and item. Can be added after init (`client.use(inbox())`): it starts
 * from the page the counts already took. Needs `counts` and `item`.
 */
export function inbox(): NotificationsPart<'inbox'> {
  return {
    name: 'inbox',
    requires: ['counts', 'item'],
    setup(ctx) {
      registerDefaults(INBOX_TRANSLATIONS)
      const counts = ctx.get('counts')
      const item = ctx.get('item')
      const list = createInboxList(counts, item, counts.http, { bindings: ctx.bindings })
      return { api: composeInboxApi(counts, item, list), destroy: list.destroy }
    },
  }
}
