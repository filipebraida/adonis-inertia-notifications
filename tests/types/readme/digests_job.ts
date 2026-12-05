/**
 * Compile-only mirror of the documentation's scheduled digests job, checked by
 * `pnpm typecheck` (tsconfig.types.json) and kept equal to the documentation block
 * tagged `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
// A job your scheduler runs every minute: a scheduled durable workflow
// (one step), a queue's repeatable job, a timer in a worker process.
import logger from '@adonisjs/core/services/logger'
import inbox from 'adonis-inertia-notifications/services/main'

export async function sendDigests() {
  let run
  try {
    run = await inbox.digests.sendDue() // { owners, sent, left, failed, moved }
  } catch (error) {
    // Nothing could be sent (the database down, a table missing): say it in
    // the app's log, then fail the run as before, so the scheduler sees it.
    logger.error({ err: error }, 'digests failed')
    throw error
  }
  // Counts only, and only for a minute that did something.
  if (run.owners > 0 || run.moved > 0) logger.info(run, 'digests sent')
  return run
}
// #endregion
