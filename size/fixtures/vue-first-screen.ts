import { Transmit } from '@adonisjs/transmit-client'
import { createApp, h } from 'vue'
import {
  NotificationCenter,
  Toaster,
  initNotifications,
  transmitAdapter,
} from 'adonis-inertia-notifications/vue'

// @ts-expect-error the 0.5 call, measured as is until the fixtures move to parts
initNotifications({ realtime: transmitAdapter(new Transmit({ baseUrl: '' })) })
createApp({ render: () => h('div', [h(Toaster), h(NotificationCenter)]) }).mount('body')
