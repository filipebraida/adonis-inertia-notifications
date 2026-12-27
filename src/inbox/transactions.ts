import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

/**
 * Whether a transaction is a savepoint. Before Lucid 22.6 its `after('commit')`
 * hooks run on release, with the outer transaction still open; from 22.6 on,
 * once the outermost one committed.
 */
export function isNested(trx: TransactionClientContract): boolean {
  return Boolean((trx.knexClient as { parentTransaction?: unknown }).parentTransaction)
}

/** The outermost transaction of a savepoint; its `executionPromise` settles on commit or rollback. */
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
 * Runs `fn` once the outermost transaction committed, never on a rollback.
 * Knex resolves `executionPromise` either way, so the root's own `ROLLBACK`
 * statement tells them apart. One shared listener per root, to stay under
 * Node's ten-listener warning.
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
        // One that throws must not stop the others.
      }
    }
  }, stop)
}
