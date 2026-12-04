import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

/**
 * Whether a transaction is nested (a savepoint): its `after('commit')`
 * hooks run when it is released, with the outer transaction still open.
 */
export function isNested(trx: TransactionClientContract): boolean {
  return Boolean((trx.knexClient as { parentTransaction?: unknown }).parentTransaction)
}

/**
 * The outermost transaction of a savepoint, as knex holds it: its
 * `executionPromise` settles once it committed or rolled back.
 */
export function rootTransaction(trx: TransactionClientContract): {
  executionPromise: Promise<unknown>
} {
  type Knex = { parentTransaction?: Knex; executionPromise: Promise<unknown> }
  let current = trx.knexClient as unknown as Knex
  while (current.parentTransaction) current = current.parentTransaction
  return current
}

/** A root rollback's statement (not a savepoint's `ROLLBACK TO SAVEPOINT`). */
const ROOT_ROLLBACK = /^\s*rollback\s*;?\s*$/i

type Root = {
  executionPromise: Promise<unknown>
  on?: (event: 'query', listener: (query: { sql?: unknown }) => void) => void
  removeListener?: (event: 'query', listener: (query: { sql?: unknown }) => void) => void
}

/** What waits on each root: one `query` listener, however many writes wait. */
const waiting = new WeakMap<Root, Array<() => void>>()

/**
 * Runs `fn` once the outermost transaction of a savepoint committed, never
 * when it rolled back. Knex settles the outermost transaction's
 * `executionPromise` either way (a rollback resolves it too), so its own
 * `ROLLBACK` statement, watched from the release on, tells them apart. One
 * listener per root, shared by every write waiting on it (Task 5 review
 * m-2: one each would pass Node's ten-listener warning), removed when the
 * root settles.
 */
export function afterOutermostCommit(trx: TransactionClientContract, fn: () => void): void {
  const root = rootTransaction(trx) as Root
  const queued = waiting.get(root)
  if (queued) {
    queued.push(fn)
    return
  }
  const fns = [fn]
  waiting.set(root, fns)
  let rolledBack = false
  const watch = (query: { sql?: unknown }) => {
    if (typeof query?.sql === 'string' && ROOT_ROLLBACK.test(query.sql)) rolledBack = true
  }
  root.on?.('query', watch)
  const stop = () => {
    root.removeListener?.('query', watch)
    waiting.delete(root)
  }
  root.executionPromise.then(() => {
    stop()
    if (rolledBack) return
    for (const each of fns) {
      try {
        each()
      } catch {
        // One that throws does not keep the others from running.
      }
    }
  }, stop)
}
