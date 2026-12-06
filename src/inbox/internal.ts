import type { NotifiableRef } from '../types.js'

/**
 * Key of the manager internals that only the package's own tests reach.
 * This module is not a package entry, so apps cannot import it.
 */
export const INBOX_TEST_HOOKS: unique symbol = Symbol('adonis-inertia-notifications.testHooks')

/**
 * Marks an `InboxMessage` critical from outside, so the bypass does not
 * depend on the builder calling `.from(this)`. Registered symbol, so another
 * copy of the package sees the same mark.
 */
export const MARK_CRITICAL: unique symbol = Symbol.for('adonis-inertia-notifications.markCritical')

/**
 * Set by `withInboxRules()` with the owner and the `inbox` verdict, so
 * `store()` does not read the preferences again for that same owner. For any
 * other target (a `.via()` inbox) `store()` reads its own.
 */
export const MARK_INBOX_VERDICT: unique symbol = Symbol.for(
  'adonis-inertia-notifications.markInboxVerdict'
)
/** Reads what {@link MARK_INBOX_VERDICT} recorded, or `null`. */
export const INBOX_VERDICT: unique symbol = Symbol.for('adonis-inertia-notifications.inboxVerdict')

/**
 * The inbox verdict `withInboxRules()` recorded for one owner. `holdsOnce`:
 * another channel depends on a `once()` key, so `store()` keeps it in a
 * hidden row when the inbox is switched off.
 */
export type InboxVerdict = {
  target: NotifiableRef
  allowed: boolean
  holdsOnce?: boolean
  /** The owner's verdict for web push, read in the same query. Absent when no column covers it. */
  push?: boolean
}

/**
 * On a `withInboxRules()` class (and its subclasses): tells a class that
 * refused a send from one that lost the mixin.
 */
export const RULES_CLASS: unique symbol = Symbol.for('adonis-inertia-notifications.rulesClass')

/**
 * The send id (a UUID v7) `withInboxRules()` minted for this send. `store()`
 * uses it as the new row's id, or as the new id of a row that `key()`, a
 * collapse or a snoozed send moves, for the owner of the send's
 * {@link MARK_INBOX_VERDICT} only. A held item keeps it to find its row with
 * `linkHeld()`.
 */
export const MARK_SEND_ID: unique symbol = Symbol.for('adonis-inertia-notifications.markSendId')

/**
 * The builders of the non-inbox channels the send runs, held or at once
 * (`asMailMessage`, ...). `store()` records the send as the newest of each
 * (`collapsed.sends`), so a held item is superseded only by a later send of
 * its own channel. Read with {@link SEND_BUILDERS}.
 */
export const MARK_SEND_BUILDERS: unique symbol = Symbol.for(
  'adonis-inertia-notifications.markSendBuilders'
)
/** Reads what {@link MARK_SEND_BUILDERS} recorded, or `null`. */
export const SEND_BUILDERS: unique symbol = Symbol.for('adonis-inertia-notifications.sendBuilders')

/** Facteur's builder of a channel: `as<Channel>Message` (its own `capitalizeFirstLetter`). */
export function builderOf(channel: string): string {
  return `as${channel.charAt(0).toUpperCase()}${channel.slice(1)}Message`
}

/**
 * Set when the resolved category is `locked` in the config: the message then
 * goes through a mute and the preferences even without a category of its own.
 */
export const MARK_LOCKED: unique symbol = Symbol.for('adonis-inertia-notifications.markLocked')
/** Reads whether {@link MARK_LOCKED} was set. */
export const IS_MARKED_LOCKED: unique symbol = Symbol.for(
  'adonis-inertia-notifications.isMarkedLocked'
)

/** Set by `withInboxRules(Base, { hold: false })`: no channel of the class waits, the inbox push included. */
export const MARK_NO_HOLD: unique symbol = Symbol.for('adonis-inertia-notifications.markNoHold')
/** Reads whether {@link MARK_NO_HOLD} was set. */
export const IS_MARKED_NO_HOLD: unique symbol = Symbol.for(
  'adonis-inertia-notifications.isMarkedNoHold'
)

/**
 * A row the manager was about to change is gone (deleted or moved by someone
 * else between the read and the write). Callers skip the row; it never
 * reaches an app.
 */
export class InboxRowGoneError extends Error {
  constructor(readonly id: string) {
    super(`adonis-inertia-notifications: row ${id} of this owner was not found`)
    this.name = 'InboxRowGoneError'
  }
}

/**
 * Whether `error` rolled the whole transaction back. A MySQL deadlock does,
 * savepoints included; a Postgres one in a savepoint leaves it usable.
 */
export function endsTransaction(error: unknown): boolean {
  const { code, errno } = (error ?? {}) as { code?: unknown; errno?: unknown }
  return code === 'ER_LOCK_DEADLOCK' || errno === 1213
}
