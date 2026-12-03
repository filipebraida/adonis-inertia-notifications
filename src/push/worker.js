// The service worker of adonis-inertia-notifications' web push, served by the
// package at `{prefix}/push/worker.js` with its scope `{prefix}/push/`, so it
// lives beside any service worker of the app. Plain JavaScript, no imports:
// the browser runs this file as it is.
//
// For now it only takes over at once. The `push` and `notificationclick`
// handlers (showing the notification, opening its link) come with the
// browser side of web push.

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})
