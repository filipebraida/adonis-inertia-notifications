import { defineConfig } from 'adonis-inertia-notifications'

/**
 * The example turns on what the Vue components show: categories as chips,
 * selection, the preferences table, the pause and the notification hours,
 * and `findNotifiable` for `node ace inbox:send`.
 * Every other option keeps its default (see the package's documentation).
 */
export default defineConfig({
  categories: {
    replies: { label: 'Replies', description: 'Someone answered you.' },
    mentions: { label: 'Mentions', description: 'Someone mentioned you.' },
  },
  categoryFilter: true,
  selectable: true,
  preferences: {
    channels: {
      inbox: { label: 'In the app' },
    },
  },
  pause: { presets: [30, 60, 'tomorrow'] },
  notificationHours: {
    days: { saturday: [], sunday: [] },
  },
  // Who `node ace inbox:send` sends to: an email or an id, as typed.
  async findNotifiable(search) {
    const { default: User } = await import('#models/user')
    return search.includes('@') ? User.findBy('email', search) : User.find(search)
  },
})
