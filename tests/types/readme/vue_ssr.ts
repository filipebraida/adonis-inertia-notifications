/** Mirror of the documentation's Vue server entry (Client > Vue). */
// #region readme
// inertia/ssr.ts (server entry): the same tree at the same position,
// and no initNotifications
import { createSSRApp, h, type DefineComponent } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createInertiaApp } from '@inertiajs/vue3'
import { resolvePageComponent } from '@adonisjs/inertia/helpers'
import type { Page } from '@inertiajs/core'
import { NotificationsProvider, Toaster } from 'adonis-inertia-notifications/vue'

export default function render(page: Page) {
  return createInertiaApp({
    page,
    render: renderToString,
    resolve: (name) =>
      resolvePageComponent(
        `./pages/${name}.vue`,
        import.meta.glob<DefineComponent>('./pages/**/*.vue', { eager: true })
      ),
    setup: ({ App, props, plugin }) =>
      createSSRApp({
        render: () =>
          h(NotificationsProvider, { page: props.initialPage }, () => [h(App, props), h(Toaster)]),
      }).use(plugin),
  })
}
// #endregion

// What Vite adds to import.meta (vite/client), which this package does not install.
declare global {
  interface ImportMeta {
    glob<T>(pattern: string, options?: { eager?: boolean }): Record<string, T>
  }
}
