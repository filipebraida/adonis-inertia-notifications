import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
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
} from 'adonis-inertia-notifications/react'
import { transmitRealtime } from 'adonis-inertia-notifications/client/transmit'

initNotifications({
  parts: [toasts(), counts(), item(), realtime(transmitRealtime()), arrivalToasts(), crossTab()],
})

function Bell() {
  const { counts: current } = useCounts()
  return createElement('span', null, current.unread)
}

createRoot(document.body).render(
  createElement(NotificationsProvider, null, createElement(Toaster), createElement(Bell))
)
