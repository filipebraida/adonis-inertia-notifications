import { Transmit } from '@adonisjs/transmit-client'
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
  transmitAdapter,
  useCounts,
} from 'adonis-inertia-notifications/react'

initNotifications({
  parts: [
    toasts(),
    counts(),
    item(),
    realtime(transmitAdapter(new Transmit({ baseUrl: '' }))),
    arrivalToasts(),
    crossTab(),
  ],
})

function Bell() {
  const { counts: current } = useCounts()
  return createElement('span', null, current.unread)
}

createRoot(document.body).render(
  createElement(NotificationsProvider, null, createElement(Toaster), createElement(Bell))
)
