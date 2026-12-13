import { DEFAULT_REQUEST_TIMEOUT, InboxHttp } from '../core/http.js'
import { createInboxCounts } from '../core/inbox_counts.js'
import { readInboxProp } from '../core/inbox_snapshot.js'
import { rememberTimeZone } from '../core/time_zone_cookie.js'
import type { CountsPage, NotificationsPart } from '../core/parts.js'
import { registerDefaults } from '../ui/translations.js'
import { COUNTS_TRANSLATIONS } from '../ui/translations/counts.js'

export interface CountsOptions {
  /** Name of the inbox shared prop. Defaults to 'inbox'. */
  sharedProp?: string
  /**
   * How long an inbox request may wait for its answer, in ms (default
   * 30000). Past it the request is aborted: an action rolls back and sets
   * `actionError`, a load ends in the list's `error`.
   */
  requestTimeout?: number
}

const LOG_PREFIX = '[adonis-inertia-notifications]'

/**
 * The counts of the inbox (the bell): fed by each page's shared prop, with
 * `refresh`, the pause and the snooze wake. Needs no other part.
 */
export function counts(options: CountsOptions = {}): NotificationsPart<'counts'> {
  return {
    name: 'counts',
    requires: [],
    options: { ...options },
    setup({ bindings }) {
      registerDefaults(COUNTS_TRANSLATIONS)
      rememberTimeZone()
      const sharedProp = options.sharedProp ?? 'inbox'
      const requestTimeout = options.requestTimeout ?? DEFAULT_REQUEST_TIMEOUT
      // `setTimeout` fires at once past 2^31 − 1 ms (24.8 days).
      if (
        !(requestTimeout > 0) ||
        !Number.isFinite(requestTimeout) ||
        requestTimeout > 2 ** 31 - 1
      ) {
        throw new RangeError(
          `${LOG_PREFIX} requestTimeout must be a positive number of ms, at most 2147483647`
        )
      }

      // The realtime part sets it; without one, requests carry no uid.
      let uid: () => string | null = () => null
      // A 401 means the session expired: the inbox is shown signed out, as on a
      // page without the prop, until a page brings it back.
      const signOut = () => {
        if (!handle.api.store.getSnapshot().signedOut) handle.api.hydrate(null)
      }
      // The url is read lazily, so `handle` is only used once a request is made.
      const createHttp = () =>
        new InboxHttp(bindings, {
          baseUrl: () => handle.api.store.getSnapshot().url,
          uid: () => uid(),
          timeout: requestTimeout,
          onUnauthorized: signOut,
        })
      const http = createHttp()
      const handle = createInboxCounts(http, { bindings })

      const pageListeners = new Set<(page: CountsPage) => void>()
      let last: CountsPage | null = null
      const offPage = bindings.onPage((props, source) => {
        const prop = readInboxProp(props, sharedProp)
        // A page without the key: nothing to hydrate, but a waiting load ends.
        if (prop === undefined) return handle.api.hydrate(undefined)
        // `router.push()` reuses the props in memory and announces them like
        // a server visit. A server answer is always a new object, so seeing
        // the same one again must not hydrate: it would undo confirmed counts.
        if (prop !== null && prop === last?.prop) return
        last = { prop, source }
        handle.api.hydrate(prop, { source })
        // After the counts, whose reset (another user) the others hear first.
        for (const fn of [...pageListeners]) fn(last)
      })

      return {
        api: {
          ...handle,
          http,
          createHttp,
          setUid(next) {
            uid = next
          },
          onPage(listener) {
            const fn = (page: CountsPage) => listener(page)
            pageListeners.add(fn)
            return () => {
              pageListeners.delete(fn)
            }
          },
          lastPage: () => last,
        },
        destroy() {
          offPage()
          pageListeners.clear()
          handle.api.destroy()
        },
      }
    },
  }
}
