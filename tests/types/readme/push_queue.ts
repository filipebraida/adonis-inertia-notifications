/**
 * Compile-only mirror of the documentation's persistent-queue example for
 * `push.dispatch`, checked by `pnpm typecheck` (tsconfig.types.json) and kept
 * equal to the documentation block tagged `<!-- mirror: tests/types/readme/<this file> -->`
 * by tests/readme_mirrors.spec.ts. Never executed.
 */
/** Any queue that stores its jobs as JSON (Redis, a database table). */
declare const queue: {
  add(name: string, data: unknown): Promise<void>
  process(name: string, handler: (data: unknown) => Promise<void>): void
}

// #region readme
// config/inbox.ts: hand each push to the queue as a job (plain JSON).
import env from '#start/env'
import { defineConfig } from 'adonis-inertia-notifications'

export default defineConfig({
  push: {
    publicKey: env.get('VAPID_PUBLIC_KEY'),
    privateKey: env.get('VAPID_PRIVATE_KEY'),
    subject: env.get('VAPID_SUBJECT'),
    dispatch: (_send, job) => queue.add('inbox-push', job),
  },
})

// The queue's worker, in another process: the row is read again there.
import type { PushJob } from 'adonis-inertia-notifications'
import inbox from 'adonis-inertia-notifications/services/main'

queue.process('inbox-push', (data) => inbox.push.deliver(data as PushJob))
// #endregion
