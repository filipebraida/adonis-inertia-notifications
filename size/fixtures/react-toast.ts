import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster, initNotifications, toast } from 'adonis-inertia-notifications/react'

// @ts-expect-error the 0.5 call, measured as is until the fixtures move to parts
initNotifications()
createRoot(document.body).render(createElement(Toaster))
toast('Saved')
