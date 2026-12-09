// every Vue composable's fields are read-only,
// `useSelection().selected` aside (made for `v-model:selected`). Checked by
// `pnpm typecheck`: each `@ts-expect-error` fails when its line compiles.
import type { Ref } from 'vue'

import type {
  UseCounts,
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
  push: UsePush,
  counts: UseCounts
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
  // @ts-expect-error read-only
  counts.ready = ref
}
