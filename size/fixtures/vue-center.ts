// The first screen with the center's bell: its panel is fetched on demand.
import { createApp, h } from 'vue'
import { arrivalToasts } from 'adonis-inertia-notifications/client/arrival-toasts'
import { counts } from 'adonis-inertia-notifications/client/counts'
import { crossTab } from 'adonis-inertia-notifications/client/cross-tab'
import { item } from 'adonis-inertia-notifications/client/item'
import { realtime } from 'adonis-inertia-notifications/client/realtime'
import { transmitRealtime } from 'adonis-inertia-notifications/client/transmit'
import { toasts } from 'adonis-inertia-notifications/client/toasts'
import { NotificationCenter } from 'adonis-inertia-notifications/vue/inbox'
import {
  NotificationsProvider,
  Toaster,
  initNotifications,
} from 'adonis-inertia-notifications/vue/toaster'

initNotifications({
  parts: [toasts(), counts(), item(), realtime(transmitRealtime()), arrivalToasts(), crossTab()],
})

createApp({
  render: () =>
    h(NotificationsProvider, null, {
      default: () => [h(Toaster), h(NotificationCenter, { href: '/notifications' })],
    }),
}).mount('body')
