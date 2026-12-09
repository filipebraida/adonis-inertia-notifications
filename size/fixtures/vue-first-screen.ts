import { Transmit } from '@adonisjs/transmit-client'
import { createApp, h } from 'vue'
import {
  NotificationCenter,
  Toaster,
  initNotifications,
  transmitAdapter,
} from 'adonis-inertia-notifications/vue'

initNotifications({ realtime: transmitAdapter(new Transmit({ baseUrl: '' })) })
createApp({ render: () => h('div', [h(Toaster), h(NotificationCenter)]) }).mount('body')
