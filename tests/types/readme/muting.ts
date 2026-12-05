/**
 * Compile-only mirror of the documentation's muting example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import inbox from 'adonis-inertia-notifications/services/main'
import type { NotifiableRef } from 'adonis-inertia-notifications'

declare const target: NotifiableRef

// #region readme
await inbox.mute(target, 'issue:42')
await inbox.isMuted(target, 'issue:42') // true
await inbox.mutedGroups(target, ['issue:42', 'issue:43']) // Set { 'issue:42' }
await inbox.mutes(target) // [{ group: 'issue:42', mutedAt: '2026-12-02T10:00:00.000Z' }]
await inbox.unmute(target, 'issue:42')
// #endregion

export {}
