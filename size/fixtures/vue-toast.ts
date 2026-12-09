import { createApp, h } from 'vue'
import { Toaster, initNotifications, toast } from 'adonis-inertia-notifications/vue'

initNotifications()
createApp({ render: () => h(Toaster) }).mount('body')
toast('Saved')
