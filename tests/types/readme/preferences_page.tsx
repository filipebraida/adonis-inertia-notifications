/**
 * Compile-only mirror of the README's preferences page example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the README block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// inertia/pages/settings/notifications.tsx
import {
  NotificationPreferences,
  type PreferencesResponse,
} from 'adonis-inertia-notifications/react'

export default function NotificationSettings(props: { preferences: PreferencesResponse | null }) {
  return (
    <section>
      <h2>Notifications</h2>
      <NotificationPreferences initial={props.preferences} />
    </section>
  )
}
// #endregion
