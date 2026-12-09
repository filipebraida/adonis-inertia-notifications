import { preferencesFailureToast } from '../core/action_error_toasts.js'
import { onInboxReset } from '../core/inbox_counts.js'
import type { NotificationsPart } from '../core/parts.js'
import { createPreferencesStore } from '../core/preferences_store.js'
import { registerDefaults } from '../ui/translations.js'
import { PREFERENCES_TRANSLATIONS } from '../ui/translations/preferences.js'

/**
 * The user's notification preferences table. Needs `counts`; with the
 * `toasts` part, a save that fails raises an error toast.
 */
export function preferences(): NotificationsPart<'preferences'> {
  return {
    name: 'preferences',
    requires: ['counts'],
    setup(ctx) {
      registerDefaults(PREFERENCES_TRANSLATIONS)
      const counts = ctx.get('counts')
      let destroyed = false
      const store = createPreferencesStore(counts.http, {
        // No url once destroyed, so a table still on screen loads nothing.
        url: () => (destroyed ? '' : counts.api.store.getSnapshot().url),
        onFailure: () => {
          if (ctx.has('toasts')) preferencesFailureToast(ctx.get('toasts'))()
        },
      })
      // Another user, tenant or a logout: the table and pending answers are stale.
      const offReset = onInboxReset(counts.api, () => store.reset())
      return {
        api: store,
        destroy() {
          destroyed = true
          offReset()
          store.reset()
        },
      }
    },
  }
}
