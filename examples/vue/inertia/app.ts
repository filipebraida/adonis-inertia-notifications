import './css/app.css'
import { createSSRApp, ref, watch, type DefineComponent } from 'vue'
import { createInertiaApp } from '@inertiajs/vue3'
import { Transmit } from '@adonisjs/transmit-client'
import { resolvePageComponent } from '@adonisjs/inertia/helpers'
import {
  allParts,
  initNotifications,
  setTranslations,
  transmitAdapter,
} from 'adonis-inertia-notifications/vue'
import { labelsFor, type Locale } from '~/labels'
import { LOCALE } from '~/locale'
import { root } from '~/root'

const appName = import.meta.env.VITE_APP_NAME || 'AdonisJS'

// Before createInertiaApp: the first page's inbox prop only reaches a client
// that is already listening when Inertia boots.
initNotifications({
  parts: allParts({
    realtime: transmitAdapter(
      new Transmit({
        baseUrl: window.location.origin,
        maxReconnectAttempts: Number.POSITIVE_INFINITY,
      })
    ),
  }),
})

// The browser tells the server its time zone (read back in the Inertia middleware).
document.cookie = `tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}; path=/; max-age=31536000; samesite=lax`

createInertiaApp({
  title: (title) => (title ? `${title} - ${appName}` : appName),
  resolve: (name) => {
    return resolvePageComponent(
      `./pages/${name}.vue`,
      import.meta.glob<DefineComponent>('./pages/**/*.vue')
    )
  },
  setup({ el, App, props, plugin }) {
    const locale = ref<Locale>(props.initialPage.props.locale)
    // Texts made outside components (error toasts, arrival toasts) read the
    // global table: browser only, never on the server. `replace`, since
    // `setTranslations` merges by default: English is `{}`, and a merge
    // would keep the Portuguese texts after a switch back.
    watch(locale, (value) => setTranslations(labelsFor(value), { replace: true }), {
      immediate: true,
    })
    // createSSRApp, not createApp: the server rendered this markup, so hydrate it.
    createSSRApp({ render: root(App, props, props.initialPage, locale) })
      .provide(LOCALE, locale)
      .use(plugin)
      .mount(el)
  },
  progress: {
    color: '#4B5563',
  },
})
