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

/**
 * Runs `fn` once the outermost transaction of a savepoint committed, never
 * when it rolled back. Knex settles the outermost transaction's
 * `executionPromise` either way (a rollback resolves it too), so its own
 * `ROLLBACK` statement, watched from the release on, tells them apart.
 */
export function afterOutermostCommit(trx: TransactionClientContract, fn: () => void): void {
  type Root = {
    executionPromise: Promise<unknown>
    on?: (event: 'query', listener: (query: { sql?: unknown }) => void) => void
    removeListener?: (event: 'query', listener: (query: { sql?: unknown }) => void) => void
  }
  const root = rootTransaction(trx) as Root
  let rolledBack = false
  const watch = (query: { sql?: unknown }) => {
    if (typeof query?.sql === 'string' && ROOT_ROLLBACK.test(query.sql)) rolledBack = true
  }
  root.on?.('query', watch)
  const stop = () => root.removeListener?.('query', watch)
  root.executionPromise.then(() => {
    stop()
    if (!rolledBack) fn()
  }, stop)
}
