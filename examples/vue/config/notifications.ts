import { defineConfig } from '@facteurjs/adonisjs'
import { inboxChannel } from 'adonis-inertia-notifications'
import type { InferChannels } from '@facteurjs/adonisjs/types'

const config = defineConfig({
  channels: {
    inbox: inboxChannel(),
  },
})

export default config

declare module '@facteurjs/adonisjs/types' {
  interface NotificationChannels extends InferChannels<typeof config> {}
}
