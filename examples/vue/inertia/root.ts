import { h, type Component, type Ref } from 'vue'
import type { Page } from '@inertiajs/core'
import { TuyauProvider } from '@adonisjs/inertia/vue'
import { NotificationsProvider, Toaster } from 'adonis-inertia-notifications/vue'
import { client } from '~/client'
import { labelsFor, type Locale } from '~/labels'

/**
 * The tree both entries render, so the server and the browser build the same
 * one at the same position: the provider around the app and the Toaster.
 * The language is a ref: switching it re-renders the texts, no reload.
 */
export function root(App: Component, props: object, page: Page, locale: Ref<Locale>) {
  const timeZone = typeof page.props.tz === 'string' ? page.props.tz : undefined
  return () =>
    h(
      NotificationsProvider,
      { page, labels: labelsFor(locale.value), locale: locale.value, timeZone },
      () => [h(TuyauProvider, { client }, () => h(App, props)), h(Toaster)]
    )
}
