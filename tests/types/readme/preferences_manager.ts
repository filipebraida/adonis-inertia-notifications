/**
 * Compile-only mirror of the documentation's preferences manager example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import inbox from 'adonis-inertia-notifications/services/main'
import type { NotifiableRef } from 'adonis-inertia-notifications'

declare const target: NotifiableRef

// #region readme
await inbox.preferencesFor(target) // { channels, groups, categories }: the table
await inbox.setPreferences(target, {
  preferences: { comments: { mail: false } }, // a category on a channel
  channels: { mail: true }, // a channel's own switch
})
await inbox.allows(target, 'comments', 'mail') // false: a Facteur channel name
await inbox.channelVerdicts(target, 'comments') // { inbox: true, mail: false }
// #endregion

export {}
