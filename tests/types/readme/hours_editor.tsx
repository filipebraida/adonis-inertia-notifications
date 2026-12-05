/**
 * Compile-only mirror of the documentation's notification hours editor example,
 * checked by `pnpm typecheck` (tsconfig.types.json) and kept equal to the
 * documentation block tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// inertia/pages/settings/quiet_hours.tsx
import {
  NotificationHoursEditor,
  type PreferencesResponse,
} from 'adonis-inertia-notifications/react'

export default function QuietHours(props: { preferences: PreferencesResponse | null }) {
  return (
    <section>
      <h2>When we notify you</h2>
      <NotificationHoursEditor
        initial={props.preferences}
        labels={{ title: 'Quiet hours' }}
        classes={{ hours: 'rounded-lg border' }}
      />
    </section>
  )
}
// #endregion
