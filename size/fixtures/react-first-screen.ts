import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { arrivalToasts } from 'adonis-inertia-notifications/client/arrival-toasts'
import { counts } from 'adonis-inertia-notifications/client/counts'
import { crossTab } from 'adonis-inertia-notifications/client/cross-tab'
import { item } from 'adonis-inertia-notifications/client/item'
import { realtime } from 'adonis-inertia-notifications/client/realtime'
import { transmitRealtime } from 'adonis-inertia-notifications/client/transmit'
import { toasts } from 'adonis-inertia-notifications/client/toasts'
import { useCounts } from 'adonis-inertia-notifications/react/counts'
import {
  NotificationsProvider,
  Toaster,
  initNotifications,
} from 'adonis-inertia-notifications/react/toaster'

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
