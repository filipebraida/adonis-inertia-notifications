import { Transmit } from '@adonisjs/transmit-client'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import {
  NotificationCenter,
  Toaster,
  initNotifications,
  transmitAdapter,
} from 'adonis-inertia-notifications/react'

// @ts-expect-error the 0.5 call, measured as is until the fixtures move to parts
initNotifications({ realtime: transmitAdapter(new Transmit({ baseUrl: '' })) })
createRoot(document.body).render(
  createElement('div', null, createElement(Toaster), createElement(NotificationCenter))
)
