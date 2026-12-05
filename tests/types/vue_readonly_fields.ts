// Final review B m7: every Vue composable's fields are read-only (decision 4),
// `useSelection().selected` aside (made for `v-model:selected`). Checked by
// `pnpm typecheck`: each `@ts-expect-error` fails when its line compiles.
import type { Ref } from 'vue'

import type {
  UseNotifications,
  UsePreferences,
  UsePush,
  UseToasts,
} from 'adonis-inertia-notifications/vue'

declare const ref: Ref<never>

export function readonlyFields(
  notifications: UseNotifications,
  toasts: UseToasts,
  preferences: UsePreferences,
  push: UsePush
) {
  // @ts-expect-error read-only
  notifications.items = ref
  // @ts-expect-error read-only
  toasts.toasts = ref
  // @ts-expect-error read-only
  toasts.state = ref
  // @ts-expect-error read-only
  preferences.status = ref
  // @ts-expect-error read-only
  push.status = ref
}
