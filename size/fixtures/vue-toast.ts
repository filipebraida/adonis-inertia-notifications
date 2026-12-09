import { createApp, h } from 'vue'
import { toasts } from 'adonis-inertia-notifications/client/toasts'
import {
  NotificationsProvider,
  Toaster,
  initNotifications,
  toast,
} from 'adonis-inertia-notifications/vue/toaster'

initNotifications({ parts: [toasts()] })
createApp({
  render: () => h(NotificationsProvider, null, { default: () => h(Toaster) }),
}).mount('body')
toast('Saved')
