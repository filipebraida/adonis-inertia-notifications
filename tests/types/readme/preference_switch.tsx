/**
 * Compile-only mirror of the documentation's custom preference switch example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
import { usePreferences } from 'adonis-inertia-notifications/react'

function MailSwitch({ category }: { category: string }) {
  const { enabled, data, setPreference } = usePreferences()
  const entry = data?.categories.find((candidate) => candidate.key === category)
  // Preferences off, the table not loaded yet, or no mail for this category.
  if (!enabled || !entry || !('mail' in entry.channels)) return null
  const on = entry.channels.mail
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-disabled={entry.locked}
      onClick={() => {
        if (!entry.locked) void setPreference(category, 'mail', !on)
      }}
    >
      Email
    </button>
  )
}
// #endregion

export { MailSwitch }
