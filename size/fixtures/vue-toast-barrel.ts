import { createApp, h } from 'vue'
import {
  NotificationsProvider,
  Toaster,
  initNotifications,
  toast,
  toasts,
} from 'adonis-inertia-notifications/vue'

initNotifications({ parts: [toasts()] })
createApp({
  render: () => h(NotificationsProvider, null, { default: () => h(Toaster) }),
}).mount('body')
toast('Saved')
