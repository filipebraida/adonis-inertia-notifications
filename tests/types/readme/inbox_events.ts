/**
 * Compile-only mirror of the documentation's preferences and pause events example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// start/events.ts
import emitter from '@adonisjs/core/services/emitter'

emitter.on('inbox:preferences_changed', ({ target, categories, channels }) => {
  // Only what this save changed: { comments: { mail: false } }, { mail: true }
  console.log(target.id, categories, channels)
})
emitter.on('inbox:paused', ({ target, until }) => console.log(target.id, until))
emitter.on('inbox:resumed', ({ target }) => console.log(target.id))
// #endregion
