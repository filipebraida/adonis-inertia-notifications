/**
 * Compile-only mirror of the README's scheduled digests job, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the README block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// A job your scheduler runs every minute: a scheduled durable workflow
// (one step), a queue's repeatable job, a timer in a worker process.
import logger from '@adonisjs/core/services/logger'
import inbox from 'adonis-inertia-notifications/services/main'

export async function sendDigests() {
  const run = await inbox.digests.sendDue() // { owners, sent, left, failed, moved }
  // Counts only, and only for a minute that did something.
  if (run.owners > 0 || run.moved > 0) logger.info(run, 'digests sent')
  return run
}
// #endregion
