/** Mirror of the documentation's Vue browser entry (Client > Vue). */
// #region readme
// inertia/app.ts (browser entry)
import { createSSRApp, h, type DefineComponent } from 'vue'
import { createInertiaApp } from '@inertiajs/vue3'
import { resolvePageComponent } from '@adonisjs/inertia/helpers'
import { Transmit } from '@adonisjs/transmit-client'
import {
  allParts,
  initNotifications,
  NotificationsProvider,
  reconnectingEventSource,
  Toaster,
  transmitAdapter,
} from 'adonis-inertia-notifications/vue'

// Before createInertiaApp, in the browser entry only.
initNotifications({
  parts: allParts({
    realtime: transmitAdapter(
      new Transmit({
        baseUrl: window.location.origin,
        // The default gives up after ~15 s: keep retrying through an outage.
        maxReconnectAttempts: Number.POSITIVE_INFINITY,
        // A 502 from a proxy during a deploy closes the stream for good: open it again.
        eventSourceFactory: reconnectingEventSource(),
      })
    ),
  }),
})

createInertiaApp({
  resolve: (name) =>
    resolvePageComponent(
      `./pages/${name}.vue`,
      import.meta.glob<DefineComponent>('./pages/**/*.vue')
    ),
  setup({ el, App, props, plugin }) {
    // createSSRApp: hydrate the markup the server rendered.
    createSSRApp({
      render: () =>
        h(NotificationsProvider, { page: props.initialPage }, () => [h(App, props), h(Toaster)]),
    })
      .use(plugin)
      .mount(el)
  },
})
// #endregion

// What Vite adds to import.meta (vite/client), which this package does not install.
declare global {
  interface ImportMeta {
    glob<T>(pattern: string, options?: { eager?: boolean }): Record<string, T>
  }
}
