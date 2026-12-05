/**
 * Compile-only mirror of the documentation's settled() example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
declare const target: { type: string; id: string; tenantId: null }

// #region readme
// A script that stores a notification in its own transaction, then exits.
import db from '@adonisjs/lucid/services/db'
import { InboxMessage } from 'adonis-inertia-notifications'
import inbox from 'adonis-inertia-notifications/services/main'

await db.transaction(async (trx) => {
  // ...the script's own writes, with trx
  const message = InboxMessage.make('Import finished').type('import.finished').push()
  await inbox.store(target, message.useTransaction(trx))
  // Here the push is not dispatched yet: settled() would not wait for it.
})
// After the commit: the push is out once this resolves.
await inbox.push.settled()
// #endregion
