import { connectErrorToasts, type ErrorToastsOption } from '../core/error_toasts.js'
import type { NotificationsPart } from '../core/parts.js'
import { connectToastSources, createToastApi, type ToastSettings } from '../core/toast_store.js'
import { registerDefaults } from '../ui/translations.js'
import { TOASTS_TRANSLATIONS } from '../ui/translations/toasts.js'

export interface ToastsOptions extends Partial<ToastSettings> {
  /**
   * A toast when a request through Inertia's http client fails (403, 419,
   * 429, 5xx, no answer), replacing Inertia's error dialog for visits. Off
   * by default (in development the dialog shows the AdonisJS error page);
   * `true` uses the `error_toast_` translations, an object replaces the text
   * per status (or `false` leaves it to Inertia), with `default` for other
   * server errors. 422 and the inbox's own requests never toast.
   * `configure({ errorToasts })` changes it.
   */
  errorToasts?: ErrorToastsOption
}

/**
 * The toasts: those the server flashes or sends in a header, and `toast()`.
 * Needs no other part.
 */
export function toasts(options: ToastsOptions = {}): NotificationsPart<'toasts'> {
  const { errorToasts, ...settings } = options
  return {
    name: 'toasts',
    requires: [],
    options: { ...options },
    setup({ bindings, flashKey }) {
      registerDefaults(TOASTS_TRANSLATIONS)
      const toast = createToastApi({ settings, bindings })
      const disposers: Array<() => void> = []
      let offErrorToasts: () => void = () => {}
      try {
        disposers.push(connectToastSources(toast, bindings, flashKey))
        offErrorToasts = connectErrorToasts(toast, bindings, errorToasts)
        // Read at dispose time: `configure()` may have swapped it.
        disposers.push(() => offErrorToasts())
      } catch (error) {
        for (const dispose of disposers.splice(0)) dispose()
        throw error
      }
      return {
        api: toast,
        configure(changes) {
          if (changes.errorToasts === undefined) return
          offErrorToasts()
          offErrorToasts = connectErrorToasts(toast, bindings, changes.errorToasts)
        },
        destroy() {
          for (const dispose of disposers.splice(0)) dispose()
          // Clears toasts and every pending timer; nothing may fire after destroy.
          toast.destroy()
        },
      }
    },
  }
}
