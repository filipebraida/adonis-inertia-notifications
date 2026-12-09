import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import {
  NotificationsProvider,
  Toaster,
  initNotifications,
  toast,
  toasts,
} from 'adonis-inertia-notifications/react'

initNotifications({ parts: [toasts()] })
createRoot(document.body).render(createElement(NotificationsProvider, null, createElement(Toaster)))
toast('Saved')
