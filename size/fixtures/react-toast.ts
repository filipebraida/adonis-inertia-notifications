import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { toasts } from 'adonis-inertia-notifications/client/toasts'
import {
  NotificationsProvider,
  Toaster,
  initNotifications,
  toast,
} from 'adonis-inertia-notifications/react/toaster'

initNotifications({ parts: [toasts()] })
createRoot(document.body).render(createElement(NotificationsProvider, null, createElement(Toaster)))
toast('Saved')
