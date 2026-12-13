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
  useCounts,
} from 'adonis-inertia-notifications/vue'
import { transmitRealtime } from 'adonis-inertia-notifications/client/transmit'

initNotifications({
  parts: [toasts(), counts(), item(), realtime(transmitRealtime()), arrivalToasts(), crossTab()],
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
