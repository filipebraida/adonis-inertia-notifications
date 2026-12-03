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

/** The payload of a push: Declarative Web Push JSON, or text that becomes the body. */
const parse = (data) => {
  if (!data) return {}
  try {
    const payload = data.json()
    return payload !== null && typeof payload === 'object'
      ? payload
      : { notification: { body: payload === null ? undefined : String(payload) } }
  } catch {
    return { notification: { body: data.text() } }
  }
}

const text = (value) => (typeof value === 'string' ? value : undefined)

/** The windows of the app, also those this worker does not control (which is all of them: its scope holds no page). */
const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true })

// Always shows a notification: a browser limits or revokes a subscription
// whose pushes show nothing (Chrome shows its own "This site has been
// updated in the background" instead). While the user looks at a window of
// the app, which shows the toast, it arrives silently. Once it shows, every
// window hears of it, so a page that showed the toast first closes it.
self.addEventListener('push', (event) => {
  const notification = parse(event.data).notification ?? {}
  const tag = text(notification.tag)
  const id = text(notification.data && notification.data.id)

  event.waitUntil(
    windows().then(async (clients) => {
      const focused = clients.some((client) => client.focused)
      await self.registration.showNotification(
        text(notification.title) ?? self.location.hostname,
        {
          body: text(notification.body),
          icon: text(notification.icon),
          tag,
          timestamp: typeof notification.timestamp === 'number' ? notification.timestamp : undefined,
          lang: text(notification.lang),
          dir: text(notification.dir),
          silent: focused || notification.silent === true,
          data: { navigate: text(notification.navigate), id },
        }
      )
      for (const client of clients) client.postMessage({ type: SHOWN_MESSAGE, tag, id })
    })
  )
})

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
  const data = event.notification.data || {}
  const url = text(data.navigate) ?? new URL('/', self.location.origin).href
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
