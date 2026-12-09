import { connectArrivalToasts, type ArrivalToastsOption } from '../core/arrival_toasts.js'
import type { NotificationsPart } from '../core/parts.js'
import { registerDefaults } from '../ui/translations.js'
import { ITEM_TRANSLATIONS } from '../ui/translations/item.js'

export interface ArrivalToastsOptions {
  /**
   * Which real-time arrivals show a toast: `'requested'` (the default) only
   * those that called `.toast(type)`, `'all'` every unread one, `'none'`
   * none. The toast's id is the notification's id, so a server toast with
   * that id is not shown twice. None shows while a panel is open
   * (`panelOpen`). `configure({ arrivalToasts })` changes it.
   */
  mode?: ArrivalToastsOption
}

/** A toast for each arrival, kept in step with its notification. Needs `toasts`, `counts` and `item`. */
export function arrivalToasts(
  options: ArrivalToastsOptions = {}
): NotificationsPart<'arrivalToasts'> {
  const initial = options.mode ?? 'requested'
  return {
    name: 'arrivalToasts',
    requires: ['toasts', 'counts', 'item'],
    // Keyed by the option's name, which `configure()` keeps current.
    options: { arrivalToasts: initial },
    setup(ctx) {
      registerDefaults(ITEM_TRANSLATIONS)
      let mode = initial
      const off = connectArrivalToasts(ctx.get('item').withCounts, ctx.get('toasts'), () => mode)
      return {
        configure(changes) {
          if (changes.arrivalToasts !== undefined) mode = changes.arrivalToasts
        },
        destroy: off,
      }
    },
  }
}
