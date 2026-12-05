/**
 * Compile-only mirror of the documentation's custom pause control example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
import { useNotifications } from 'adonis-inertia-notifications/react'

function PauseControl() {
  const { pauseOptions, pausedUntil, pause, resume } = useNotifications()
  if (pauseOptions === null) return null // the app does not offer pausing
  if (pausedUntil !== null) {
    return (
      <button type="button" onClick={() => void resume()}>
        Resume
      </button>
    )
  }
  return pauseOptions.presets.map((preset) => (
    <button key={String(preset)} type="button" onClick={() => void pause(preset)}>
      {preset === 'tomorrow' ? 'Until tomorrow' : `For ${preset} minutes`}
    </button>
  ))
}
// #endregion

export { PauseControl }
