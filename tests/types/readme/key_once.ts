/**
 * Compile-only mirror of the documentation's key() and once() example, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
import { InboxMessage } from 'adonis-inertia-notifications'

// #region readme
InboxMessage.make('Exporting your files…').key('export-7').once('export-7:started')
InboxMessage.make('Your files are ready').key('export-7').once('export-7:ready')
// Sent again: skipped, the item keeps "Your files are ready".
InboxMessage.make('Exporting your files…').key('export-7').once('export-7:started')
// #endregion
