import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster, initNotifications, toast } from 'adonis-inertia-notifications/react'

initNotifications()
createRoot(document.body).render(createElement(Toaster))
toast('Saved')
