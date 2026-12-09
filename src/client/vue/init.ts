import { http, router } from '@inertiajs/vue3'

import { initNotifications as initCore } from '../core/init.js'
import { createInertiaBindings } from '../core/inertia.js'
import type { InitOptions, NotificationsClient } from '../core/parts.js'

/**
 * Starts the notifications client on Inertia's own router and http client. Call it before
 * `createInertiaApp`, or the first page's props are missed.
 */
export function initNotifications(opts: InitOptions): NotificationsClient {
  return initCore(createInertiaBindings(router, http), opts)
}
