/**
 * Compile-only mirror of the documentation's for-every-recipient example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import inbox from 'adonis-inertia-notifications/services/main'
import { InboxMessage } from 'adonis-inertia-notifications'

// #region readme
// Everyone who got the build-42 notification sees it pass, in place.
await inbox.updateAll('build-42', InboxMessage.make('Build #42 passed').type('build'))

// Or a message per recipient: the row tells whose it is.
await inbox.updateAll('build-42', (row) =>
  InboxMessage.make('Build #42 passed').type('build').with({ for: row.notifiableId })
)

await inbox.completeAll('approval-7', { message: 'Approved by Sophie' })
await inbox.revertResultAll('approval-7')
await inbox.retractAll('invite-9')
// #endregion

export {}
