/**
 * Keys of the manager's internals that only the package's own tests reach.
 * This module is no entry of the package (see `exports` in package.json
 * and `tsdown.config.ts`), so apps cannot import the symbol, and a method
 * keyed by it is not part of the manager's API.
 */
export const INBOX_TEST_HOOKS: unique symbol = Symbol('adonis-inertia-notifications.testHooks')

/**
 * Marks an `InboxMessage` critical from outside: `withInboxRules()` reads
 * Facteur's `critical` off the class itself, so the bypass does not depend
 * on the builder calling `.from(this)`. Not part of the message's API.
 * A registered symbol, so a message built by another copy of the package
 * installed side by side carries the same mark.
 */
export const MARK_CRITICAL: unique symbol = Symbol.for('adonis-inertia-notifications.markCritical')

/**
 * `withInboxRules()` read the preferences for a send and found the `inbox`
 * channel on: it marks the message with the owner it read them for, so
 * `store()` does not read them again for that owner. Registered symbols,
 * like {@link MARK_CRITICAL}, so a message of another copy of the package
 * carries the same marks. Not part of the message's API.
 */
export const MARK_INBOX_ALLOWED: unique symbol = Symbol.for(
  'adonis-inertia-notifications.markInboxAllowed'
)
/** Reads the owner {@link MARK_INBOX_ALLOWED} recorded, or `null`. */
export const INBOX_ALLOWED_FOR: unique symbol = Symbol.for(
  'adonis-inertia-notifications.inboxAllowedFor'
)

/**
 * A row the manager was about to change is no longer there (deleted, or
 * moved by someone else, between reading it and writing it). Internal: the
 * callers treat it as "gone" and skip the row; it never reaches an app.
 */
export class InboxRowGoneError extends Error {
  constructor(readonly id: string) {
    super(`adonis-inertia-notifications: row ${id} of this owner was not found`)
    this.name = 'InboxRowGoneError'
  }
}
