// The first screen with the center's bell: its panel is fetched on demand.
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { arrivalToasts } from 'adonis-inertia-notifications/client/arrival-toasts'
import { counts } from 'adonis-inertia-notifications/client/counts'
import { crossTab } from 'adonis-inertia-notifications/client/cross-tab'
import { item } from 'adonis-inertia-notifications/client/item'
import { realtime } from 'adonis-inertia-notifications/client/realtime'
import { transmitRealtime } from 'adonis-inertia-notifications/client/transmit'
import { toasts } from 'adonis-inertia-notifications/client/toasts'
import { NotificationCenter } from 'adonis-inertia-notifications/react/inbox'
import {
  NotificationsProvider,
  Toaster,
  initNotifications,
} from 'adonis-inertia-notifications/react/toaster'

initNotifications({
  parts: [toasts(), counts(), item(), realtime(transmitRealtime()), arrivalToasts(), crossTab()],
})

createRoot(document.body).render(
  createElement(
    NotificationsProvider,
    null,
    createElement(Toaster),
    createElement(NotificationCenter, { href: '/notifications' })
  )
)
