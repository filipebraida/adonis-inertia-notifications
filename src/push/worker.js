// Adapted from inertiaui/notifications (resources/push/worker.js), MIT, © Protone Media B.V.
//
// The service worker of adonis-inertia-notifications' web push, served by the
// package at `{prefix}/push/worker.js` with its scope `{prefix}/push/`, so it
// never handles the app's requests and lives beside any service worker of
// the app. It shows each push as a notification and opens the notification's
// link on a click. Plain JavaScript, no imports: the browser runs this file
// as it is.

/** Asks a window of the app to visit a link with Inertia; the page answers on the port. */
const VISIT_MESSAGE = 'adonis-inertia-notifications:visit'

/** Tells every window of the app the tag (and item) of a push that shows: a page that shows its toast closes it. */
const SHOWN_MESSAGE = 'adonis-inertia-notifications:shown'

/**
 * Milliseconds a window may take to answer the visit message before a new
 * window opens instead. Firefox only lets a worker open a window within
 * about a second of the click, so the wait leaves room for it.
 */
const VISIT_TIMEOUT = 500

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

/**
 * The title of a push that cannot be read or shown as sent: the last
 * resort, so a push never shows nothing. The site's hostname: it needs no
 * language (the worker cannot reach the app's translations) and tells the
 * user which site it is.
 */
const fallbackTitle = () => self.location.hostname

/** The tag of the last resort, so repeated unreadable pushes replace each other rather than pile up. */
const FALLBACK_TAG = 'adonis-inertia-notifications:fallback'

const text = (value) => (typeof value === 'string' ? value : undefined)

const isObject = (value) => value !== null && typeof value === 'object'

/**
 * The notification of a push (Declarative Web Push JSON), or `null` when it
 * cannot be read: not JSON, no `notification` object. Its text, if any,
 * becomes the body of the fallback.
 */
const parse = (data) => {
  if (!data) return { notification: null }
  try {
    const payload = data.json()
    return {
      notification:
        isObject(payload) && isObject(payload.notification) ? payload.notification : null,
    }
  } catch {
    try {
      return { notification: null, body: text(data.text()) }
    } catch {
      return { notification: null }
    }
  }
}

/** The windows of the app, also those this worker does not control (which is all of them: its scope holds no page); none when the lookup fails. */
const windows = () =>
  self.clients.matchAll({ type: 'window', includeUncontrolled: true }).catch(() => [])

/**
 * The notification, or the fallback one when the browser refuses it (an
 * option it rejects, such as an icon). The fallback keeps the push's tag
 * and data, so it still replaces the thread's push and closes with its
 * item; refused again, it shows under the fixed tag alone.
 */
const show = async (title, options) => {
  try {
    await self.registration.showNotification(title, options)
  } catch {
    try {
      await self.registration.showNotification(fallbackTitle(), {
        tag: options.tag ?? FALLBACK_TAG,
        ...(options.data ? { data: options.data } : {}),
      })
    } catch {
      await self.registration
        .showNotification(fallbackTitle(), { tag: FALLBACK_TAG })
        .catch(() => {})
    }
  }
}

// Always shows a notification: a browser limits or revokes a subscription
// whose pushes show nothing (Chrome shows its own "This site has been
// updated in the background" instead). Each step is guarded so a failing one
// still ends with something shown. While the user looks at a window of the
// app, which shows the toast, it arrives silently. Once it shows, every
// window hears of it, so a page that showed the toast first closes it.
self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      const { notification, body } = parse(event.data)
      const clients = await windows()
      const focused = clients.some((client) => client && client.focused)
      if (notification === null) {
        await show(fallbackTitle(), { body, tag: FALLBACK_TAG, silent: focused })
        return
      }
      const tag = text(notification.tag)
      // The test push (`inbox:push:test`) carries no item.
      const id = text(isObject(notification.data) ? notification.data.id : undefined)
      await show(text(notification.title) ?? fallbackTitle(), {
        body: text(notification.body),
        icon: text(notification.icon),
        tag,
        timestamp: typeof notification.timestamp === 'number' ? notification.timestamp : undefined,
        lang: text(notification.lang),
        dir: text(notification.dir),
        silent: focused || notification.silent === true,
        data: { navigate: text(notification.navigate), id },
      })
      for (const client of clients) {
        try {
          client.postMessage({ type: SHOWN_MESSAGE, tag, id })
        } catch {
          // A window that closed meanwhile.
        }
      }
    })()
  )
})

/**
 * The link to open: the notification's when it is of this worker's origin
 * and carries no user name or password (the payload is the server's,
 * encrypted to this device, but it is treated defensively all the same),
 * else the app's root.
 */
const linkOf = (value) => {
  const root = new URL('/', self.location.origin).href
  if (typeof value !== 'string') return root
  try {
    const url = new URL(value, self.location.origin)
    if (url.username !== '' || url.password !== '') return root
    return url.origin === self.location.origin ? url.href : root
  } catch {
    return root
  }
}

/** Asks a window to visit the link with Inertia; resolves whether it answered in time. */
const visitIn = (client, url, id) =>
  new Promise((resolve) => {
    const channel = new MessageChannel()
    const answer = (answered) => {
      clearTimeout(timer)
      channel.port1.close()
      resolve(answered)
    }
    const timer = setTimeout(() => answer(false), VISIT_TIMEOUT)
    channel.port1.onmessage = () => answer(true)
    client.postMessage({ type: VISIT_MESSAGE, url, id }, [channel.port2])
  })

// Opens the notification's link (the package's `open` route, which marks the
// item read and redirects to it) in a window of the app: the focused one,
// else a visible one, else any. A window whose page does not answer (a page
// without the package) leaves it to a new window.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = isObject(event.notification.data) ? event.notification.data : {}
  const url = linkOf(data.navigate)
  const id = text(data.id)

  event.waitUntil(
    windows().then(async (clients) => {
      const client =
        clients.find((candidate) => candidate.focused) ??
        clients.find((candidate) => candidate.visibilityState === 'visible') ??
        clients[0]
      if (client) {
        await client.focus().catch(() => {})
        if (await visitIn(client, url, id)) return
      }
      await self.clients.openWindow(url)
    })
  )
})

// No `pushsubscriptionchange` handler, on purpose: saving a subscription
// needs the CSRF token, which a worker cannot send. The next page the user
// opens checks this browser's subscription and saves the new one.
