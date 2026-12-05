import { defineConfig } from 'adonis-inertia-notifications'

/**
 * The example turns on what the Vue components show: categories as chips,
 * selection, the preferences table, the pause and the notification hours.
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
})
