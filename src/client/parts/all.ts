import type { ArrivalToastsOption } from '../core/arrival_toasts.js'
import type { AlertsOptions } from '../core/browser_alerts.js'
import type { ErrorToastsOption } from '../core/error_toasts.js'
import type { NotificationsPart } from '../core/parts.js'
import type { RealtimeAdapter } from '../core/realtime.js'
import type { ToastSettings } from '../core/toast_store.js'
import { alerts } from './alerts.js'
import { announcements } from './announcements.js'
import { arrivalToasts } from './arrival_toasts.js'
import { counts } from './counts.js'
import { crossTab } from './cross_tab.js'
import { item } from './item.js'
import { push } from './push.js'
import { realtime } from './realtime.js'
import { toasts } from './toasts.js'

/** The options of every part, in one object. */
export interface AllPartsOptions {
  /** See `counts()`. */
  sharedProp?: string
  /** See `counts()`. */
  requestTimeout?: number
  /** The adapter of `realtime()`; without one only `poll` runs. */
  realtime?: RealtimeAdapter | null | false
  /** See `realtime()`. */
  poll?: number | false | null
  /** See `realtime()`. Defaults to 30000. */
  fallbackPoll?: number | false | null
  /** Relays this tab's actions to the other tabs (`crossTab()`). Defaults to true. */
  crossTab?: boolean
  /** Toast durations, limit and queue; see `toasts()`. */
  toasts?: Partial<ToastSettings>
  /** See `toasts()`. */
  errorToasts?: ErrorToastsOption
  /** The `mode` of `arrivalToasts()`. Defaults to `'requested'`. */
  arrivalToasts?: ArrivalToastsOption
  /** See `alerts()`. */
  alerts?: AlertsOptions
}

/**
 * Every part a page runs: toasts, counts, item, arrival toasts, push,
 * realtime, cross-tab, announcements and browser alerts. The lists
 * (`inbox()`) and the preferences (`preferences()`) are left out: the
 * components start them when they need them. Code that reads `client.inbox`
 * or `client.preferences` outside them lists the part itself.
 */
export function allParts(options: AllPartsOptions = {}): NotificationsPart[] {
  return [
    toasts({ ...options.toasts, errorToasts: options.errorToasts }),
    counts({ sharedProp: options.sharedProp, requestTimeout: options.requestTimeout }),
    item(),
    arrivalToasts({ mode: options.arrivalToasts }),
    push(),
    realtime(options.realtime ?? null, { poll: options.poll, fallbackPoll: options.fallbackPoll }),
    ...(options.crossTab === false ? [] : [crossTab()]),
    announcements(),
    alerts(options.alerts),
  ]
}
