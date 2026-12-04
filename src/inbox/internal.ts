import type { NotifiableRef } from '../types.js'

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
 * `withInboxRules()` read an owner's preferences for a send: it marks the
 * message with the owner and the `inbox` verdict (allowed or not), so
 * `store()` does not read them again when it stores for that same owner.
 * For any other target (a `.via()` inbox) `store()` reads its own.
 * Registered symbols, like {@link MARK_CRITICAL}, so a message of another
 * copy of the package carries the same marks. Not part of the message's API.
 */
export const MARK_INBOX_VERDICT: unique symbol = Symbol.for(
  'adonis-inertia-notifications.markInboxVerdict'
)
/** Reads what {@link MARK_INBOX_VERDICT} recorded, or `null`. */
export const INBOX_VERDICT: unique symbol = Symbol.for('adonis-inertia-notifications.inboxVerdict')

/**
 * The inbox verdict `withInboxRules()` recorded for one owner. `holdsOnce`:
 * the class has a channel builder other than `asInboxMessage`, so another
 * channel depends on a `once()` key and `store()` keeps it in a hidden row
 * when the inbox is switched off. `push`: see below.
 */
export type InboxVerdict = {
  target: NotifiableRef
  allowed: boolean
  holdsOnce?: boolean
  /**
   * The owner's verdict for web push (the column covering `push`), read in
   * the same query, so the push after the commit reads nothing again.
   * Absent when no column covers it, or from an older copy of the package.
   */
  push?: boolean
}

/**
 * `withInboxRules()` minted the send id of this send (a UUID v7, decision 4
 * of Stage 6): `store()` uses it as the new row's id, or as the new id of
 * the row a `key()`, a collapse or a send of a snoozed row moves, for the
 * owner of the send's {@link MARK_INBOX_VERDICT} only. A held item keeps it
 * and finds its row with `linkHeld()`. Registered, like the marks above; a
 * message of an older copy of the package has no such mark and stores
 * under an id of its own (its held item then has no link).
 */
/**
 * On a `withInboxRules()` class (and its subclasses): the sender tells a
 * class that refused a send again from one that lost the mixin (final
 * review Minor 2).
 */
export const RULES_CLASS: unique symbol = Symbol.for('adonis-inertia-notifications.rulesClass')

export const MARK_SEND_ID: unique symbol = Symbol.for('adonis-inertia-notifications.markSendId')

/**
 * `withInboxRules()` marks, for its owner, the builders of the channels
 * other than the inbox that the send runs, held or at once
 * (`asMailMessage`, …). `store()` records the send as the newest one of
 * each (`collapsed.sends`): a held item of an earlier send is superseded
 * only by a later send of its own channel (Task 9 review m-4), never by a
 * store that mails nothing. Read with {@link SEND_BUILDERS}.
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
 * `withInboxRules()` resolved a category the config marks `locked` (from
 * `notificationCategory()`, the message or Facteur's options): the message
 * then goes through a mute and the preferences even when it carries no
 * category itself, like {@link MARK_CRITICAL}.
 */
export const MARK_LOCKED: unique symbol = Symbol.for('adonis-inertia-notifications.markLocked')
/** Reads whether {@link MARK_LOCKED} was set. */
export const IS_MARKED_LOCKED: unique symbol = Symbol.for(
  'adonis-inertia-notifications.isMarkedLocked'
)

/**
 * `withInboxRules(Base, { hold: false })` sent this message: none of the
 * class's channels wait, the inbox's push included (Task 8 review m-6).
 */
export const MARK_NO_HOLD: unique symbol = Symbol.for('adonis-inertia-notifications.markNoHold')
/** Reads whether {@link MARK_NO_HOLD} was set. */
export const IS_MARKED_NO_HOLD: unique symbol = Symbol.for(
  'adonis-inertia-notifications.isMarkedNoHold'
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

/**
 * Whether `error`, met in a transaction, rolled that whole transaction back
 * (final review I-3): a MySQL deadlock does, savepoints included, so
 * nothing the caller does on it afterwards is in a transaction any more. A
 * Postgres deadlock in a savepoint leaves the transaction usable.
 */
export function endsTransaction(error: unknown): boolean {
  const { code, errno } = (error ?? {}) as { code?: unknown; errno?: unknown }
  return code === 'ER_LOCK_DEADLOCK' || errno === 1213
}
