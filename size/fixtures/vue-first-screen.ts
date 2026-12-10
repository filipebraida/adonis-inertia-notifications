import { Transmit } from '@adonisjs/transmit-client'
import { createApp, h } from 'vue'
import { arrivalToasts } from 'adonis-inertia-notifications/client/arrival-toasts'
import { counts } from 'adonis-inertia-notifications/client/counts'
import { crossTab } from 'adonis-inertia-notifications/client/cross-tab'
import { item } from 'adonis-inertia-notifications/client/item'
import {
  realtime,
  reconnectingEventSource,
  transmitAdapter,
} from 'adonis-inertia-notifications/client/realtime'
import { toasts } from 'adonis-inertia-notifications/client/toasts'
import { useCounts } from 'adonis-inertia-notifications/vue/counts'
import {
  NotificationsProvider,
  Toaster,
  initNotifications,
} from 'adonis-inertia-notifications/vue/toaster'

initNotifications({
  parts: [
    toasts(),
    counts(),
    item(),
    realtime(
      transmitAdapter(new Transmit({ baseUrl: '', eventSourceFactory: reconnectingEventSource() }))
    ),
    arrivalToasts(),
    crossTab(),
  ],
})

const Bell = {
  setup() {
    const { counts: current } = useCounts()
    return () => h('span', null, current.value.unread)
  },
}

createApp({
  render: () => h(NotificationsProvider, null, { default: () => [h(Toaster), h(Bell)] }),
}).mount('body')
