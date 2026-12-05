/** Mirror of the documentation's Vue composables example (Client > Vue). */
// #region readme
import { defineComponent, h } from 'vue'
import { useNotifications, type UseNotifications } from 'adonis-inertia-notifications/vue'

// The same list in a render function: composables run in setup, and only there.
export const LatestUnread = defineComponent({
  setup() {
    const inbox: UseNotifications = useNotifications({ view: 'latest' })
    return () =>
      h(
        'ul',
        inbox.items.value
          .filter((item) => item.readAt === null)
          .map((item) =>
            h('li', { key: item.id }, [
              item.title,
              h('button', { type: 'button', onClick: () => inbox.read(item.id) }, 'Mark as read'),
            ])
          )
      )
  },
})
// #endregion
