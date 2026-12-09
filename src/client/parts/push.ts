import { pushFailureToast } from '../core/action_error_toasts.js'
import type { CountsPage, NotificationsPart } from '../core/parts.js'
import { createPushStore } from '../core/push_store.js'
import { registerDefaults } from '../ui/translations.js'
import { PUSH_TRANSLATIONS } from '../ui/translations/push.js'

/**
 * Web push on this device. Needs `counts` and `item`; with the `toasts`
 * part, a device that cannot be removed raises an error toast.
 */
export function push(): NotificationsPart<'push'> {
  return {
    name: 'push',
    requires: ['counts', 'item'],
    setup(ctx) {
      registerDefaults(PUSH_TRANSLATIONS)
      const counts = ctx.get('counts')
      const toast = () => (ctx.has('toasts') ? ctx.get('toasts') : null)
      const store = createPushStore({
        // Its own http: the inbox aborts its requests when it changes hands (a
        // tenant switch), but the device belongs to the person.
        http: counts.createHttp(),
        inbox: ctx.get('item').withCounts,
        bindings: ctx.bindings,
        seesToast: (id) =>
          toast()
            ?.store.getSnapshot()
            .toasts.some((t) => t.id === id && t.state !== 'closing') === true,
        onFailure: () => {
          const current = toast()
          if (current) pushFailureToast(current)()
        },
      })
      const hydrate = ({ prop, source }: CountsPage) =>
        store.hydrate(prop?.push, { stale: source === 'history' || source === 'cached' })
      // Added after the first page: start from the one the counts took.
      const last = counts.lastPage()
      if (last) hydrate(last)
      const offPage = counts.onPage(hydrate)
      return {
        api: store,
        destroy() {
          offPage()
          store.destroy()
        },
      }
    },
  }
}
