import { Transmit } from '@adonisjs/transmit-client'
import {
  NotificationCenter,
  Toaster,
  initNotifications,
  transmitAdapter,
} from 'adonis-inertia-notifications/vue'

initNotifications({ realtime: transmitAdapter(new Transmit({ baseUrl: '' })) })
console.log(Toaster, NotificationCenter)
