import { Transmit } from '@adonisjs/transmit-client'
import { createApp, h } from 'vue'
import {
  NotificationsProvider,
  Toaster,
  arrivalToasts,
  counts,
  crossTab,
  initNotifications,
  item,
  realtime,
  toasts,
  reconnectingEventSource,
  transmitAdapter,
  useCounts,
} from 'adonis-inertia-notifications/vue'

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
