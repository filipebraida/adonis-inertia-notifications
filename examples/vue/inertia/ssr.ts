import { createInertiaApp } from '@inertiajs/vue3'
import type { Page, SharedPageProps } from '@inertiajs/core'
import { renderToString } from 'vue/server-renderer'
import { createSSRApp, ref, type DefineComponent } from 'vue'
import { resolvePageComponent } from '@adonisjs/inertia/helpers'
import type { Locale } from '~/labels'
import { LOCALE } from '~/locale'
import { root } from '~/root'

// No initNotifications() here: the server renders from the page's props.
export default function render(page: Page<SharedPageProps>) {
  return createInertiaApp({
    page,
    render: renderToString,
    resolve: (name) => {
      return resolvePageComponent(
        `./pages/${name}.vue`,
        import.meta.glob<DefineComponent>('./pages/**/*.vue', { eager: true })
      )
    },
    setup: ({ App, props, plugin }) => {
      const locale = ref<Locale>(props.initialPage.props.locale)
      return createSSRApp({ render: root(App, props, props.initialPage, locale) })
        .provide(LOCALE, locale)
        .use(plugin)
    },
  })
}
