import {
  checkAlertsOptions,
  connectBrowserAlerts,
  genericTitleOf,
  type AlertsOptions,
  type BrowserAlerts,
} from '../core/browser_alerts.js'
import type { NotificationsPart } from '../core/parts.js'
import { registerDefaults } from '../ui/translations.js'
import { COUNTS_TRANSLATIONS } from '../ui/translations/counts.js'

/**
 * Browser alerts for a user who is not looking at the page: the unread
 * count in the tab title (`titleCount`) and app icon (`appBadge`), and, in
 * one tab, a sound (`sound`: `true` for the built-in chime or a file URL,
 * at most one per `soundInterval` ms, default 2000) and a system
 * notification while no tab is visible (`desktopNotifications`, after
 * `requestNotificationPermission()` from a click). All off by default;
 * sound and system notifications need the `realtime` part.
 * `configure({ alerts })` changes them.
 *
 * Needs `counts` and `item`. With the `push` part, in any order or added
 * later, system notifications go through the push worker's registration.
 */
export function alerts(options?: AlertsOptions): NotificationsPart<'alerts'> {
  return {
    name: 'alerts',
    requires: ['counts', 'item'],
    options: { alerts: options },
    setup(ctx) {
      registerDefaults(COUNTS_TRANSLATIONS)
      checkAlertsOptions(options)
      const counts = ctx.get('counts')
      const inbox = ctx.get('item').withCounts
      // Created when an option first turns on; does nothing without a document.
      let browser: BrowserAlerts | null = null
      const configure = (changes: AlertsOptions) => {
        if (browser) return browser.configure(changes)
        browser = connectBrowserAlerts(inbox, changes, {
          // Through the push worker's registration when active, so a click goes the way of a
          // push. Looked up each time: the push part may start after this one.
          registration: () => (ctx.has('push') ? ctx.get('push').registration() : undefined),
          // `push.preview: 'generic'` covers the page's own notification too.
          genericTitle: () => genericTitleOf(counts.lastPage()?.prop?.push),
        })
      }
      if (options) configure(options)
      return {
        configure(changes) {
          if (changes.alerts !== undefined) configure(changes.alerts)
        },
        destroy() {
          browser?.destroy()
        },
      }
    },
  }
}
