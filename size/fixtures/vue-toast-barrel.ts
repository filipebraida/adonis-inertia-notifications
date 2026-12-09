import { createApp, h } from 'vue'
import { Toaster, initNotifications, toast } from 'adonis-inertia-notifications/vue'

// @ts-expect-error the 0.5 call, measured as is until the fixtures move to parts
initNotifications()
createApp({ render: () => h(Toaster) }).mount('body')
toast('Saved')
