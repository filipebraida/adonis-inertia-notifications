import { createError } from '@adonisjs/core/exceptions'

export const E_INBOX_MISSING_TYPE = createError(
  'Inbox notifications need a type. Call ".from(this)" or ".type(\'name\')" on the notification before sending it.',
  'E_INBOX_MISSING_TYPE',
  500
)

export const E_INBOX_INVALID_CONFIG = createError<[string]>(
  'Invalid inbox config: %s',
  'E_INBOX_INVALID_CONFIG',
  500
)

export const E_INBOX_MISSING_TARGET = createError(
  'Cannot send an inbox notification without targets. Return "{ inbox: { notifiableId } }" from "notificationTargets()" on the notifiable.',
  'E_INBOX_MISSING_TARGET',
  500
)

/**
 * An owner (notifiable type, notifiable id or tenant id) longer than its
 * column. Without the check the database would refuse the insert with its
 * own error on Postgres and MySQL, far from the resolver that produced it.
 */
export const E_INBOX_OWNER_TOO_LONG = createError<[string, number, number]>(
  'Inbox owner field "%s" is %d characters long; the inbox table stores at most %d',
  'E_INBOX_OWNER_TOO_LONG',
  500
)

/**
 * A message field (key, once key, type, category or group) longer than its
 * column, refused by `store()` before anything is written: MySQL's
 * `INSERT IGNORE` would store it cut short, a row no later send with the
 * same key ever matches.
 */
export const E_INBOX_FIELD_TOO_LONG = createError<[string, number, number]>(
  'Inbox field "%s" is %d characters long; the inbox table stores at most %d',
  'E_INBOX_FIELD_TOO_LONG',
  500
)

/**
 * Raised by `page()` when nobody is logged in. A plain 401 rather than the
 * auth package's error: the package does not depend on @adonisjs/auth, and
 * a page route is expected to sit behind the app's auth middleware anyway.
 */
export const E_INBOX_UNAUTHENTICATED = createError(
  'Unauthenticated: the inbox page needs a logged in user',
  'E_INBOX_UNAUTHENTICATED',
  401
)

/**
 * `toRoute()` and `routeUrl()` resolve the name when the message is built,
 * which needs the app's router: before the provider boots there is nothing
 * to ask.
 */
export const E_INBOX_NO_ROUTER = createError(
  'toRoute() and routeUrl() need the booted app to resolve a route name; use url() with a ready link instead',
  'E_INBOX_NO_ROUTER',
  500
)

/**
 * A tab key the config does not have, passed by the app's own code
 * (`list({ tab })`, `page(ctx, { tab })`). Request input never gets here:
 * the routes answer 422 and `page()` ignores an unknown `?tab=`.
 */
export const E_INBOX_UNKNOWN_TAB = createError<[string]>(
  'Unknown inbox tab "%s": it is not in the "tabs" of config/inbox.ts',
  'E_INBOX_UNKNOWN_TAB',
  500
)

/** Same as `E_INBOX_UNKNOWN_TAB`, for a category once `categories` are configured. */
export const E_INBOX_UNKNOWN_CATEGORY = createError<[string]>(
  'Unknown inbox category "%s": it is not in the "categories" of config/inbox.ts',
  'E_INBOX_UNKNOWN_CATEGORY',
  500
)

/**
 * A message whose options cannot go together, refused by `store()` before
 * anything is written: `collapse()` needs `group()`, and cannot be
 * combined with `key()` or `once()`.
 */
export const E_INBOX_INVALID_MESSAGE = createError<[string]>(
  'Invalid inbox message: %s',
  'E_INBOX_INVALID_MESSAGE',
  500
)

/**
 * An import whose id is already used by a row of another owner: a hash
 * collision, or a row written by other means. Raised instead of skipping
 * the import as "already imported", which would lose it in silence.
 */
export const E_INBOX_IMPORT_ID_TAKEN = createError<[string]>(
  'Cannot import: the id "%s" is already used by another recipient\'s notification',
  'E_INBOX_IMPORT_ID_TAKEN',
  500
)

/**
 * `inbox.pause()` with an end that is not a date, not in the future, or
 * more than 366 days ahead: nothing is saved. The
 * `POST /pause` route refuses the same times with a 422 first.
 */
export const E_INBOX_INVALID_PAUSE = createError<[string]>(
  'Invalid pause: %s',
  'E_INBOX_INVALID_PAUSE',
  422
)

/**
 * A preferences save with notification hours or a time zone the server
 * cannot keep: a range that is not `HH:MM-HH:MM`, more than 4 ranges in a
 * day, hours turned on (or kept on) with no range in the whole week, or a
 * zone that is not an IANA name (a fixed offset such as `+03:00` is
 * refused). Nothing of the save is written. `field` names the input it is
 * about (`notificationHours.days`, `timezone`); the `POST /preferences`
 * route answers 422 with it.
 */
export const E_INBOX_INVALID_PREFERENCES = class InvalidPreferences extends createError<[string]>(
  'Invalid preferences: %s',
  'E_INBOX_INVALID_PREFERENCES',
  422
) {
  /** The input the refusal is about, such as `notificationHours.days.monday`. */
  declare field?: string
}

/**
 * A push subscription `inbox.push.subscribe()` refuses, before anything is
 * written: an endpoint that is not an `https` URL of a push service in
 * `push.hosts` (or is longer than 2048 characters, or names a user), keys
 * that are not a P-256 point and a 16-byte secret, or an expiration time
 * out of range. The `POST /push/subscribe` route answers 422 first.
 */
export const E_INBOX_INVALID_PUSH_SUBSCRIPTION = createError<[string]>(
  'Invalid push subscription: %s',
  'E_INBOX_INVALID_PUSH_SUBSCRIPTION',
  422
)

/**
 * A save of preferences kept conflicting with other saves of the same
 * owner (a deadlock or a serialization failure each time) and gave up: no
 * change was written. Safe to try again.
 */
export const E_INBOX_PREFERENCES_BUSY = createError(
  'The preferences could not be saved: other saves kept conflicting with this one. Try again.',
  'E_INBOX_PREFERENCES_BUSY',
  503
)

/**
 * An announcement published (or edited) for an audience the config does
 * not name in `announcements.audiences`: nothing is written.
 */
export const E_INBOX_UNKNOWN_AUDIENCE = createError<[string]>(
  'Unknown announcement audience "%s": it is not in the "announcements.audiences" of config/inbox.ts',
  'E_INBOX_UNKNOWN_AUDIENCE',
  500
)

/**
 * An announcement published, edited or withdrawn while the config turns
 * announcements off (no `announcements` in config/inbox.ts).
 */
export const E_INBOX_ANNOUNCEMENTS_OFF = createError(
  'Announcements are off: set "announcements" in config/inbox.ts to publish, edit or withdraw one',
  'E_INBOX_ANNOUNCEMENTS_OFF',
  500
)

/**
 * `inbox.announcements.publish()` with a `key` that an announcement holds
 * which the publish cannot read yet (committed after the snapshot of the
 * app's transaction, MySQL's REPEATABLE READ): nothing was written by this
 * publish. Safe to try again, in a new transaction.
 */
export const E_INBOX_ANNOUNCEMENT_KEY_BUSY = createError<[string]>(
  'The announcement key "%s" is taken by an announcement this transaction cannot read yet. Publish again in a new transaction.',
  'E_INBOX_ANNOUNCEMENT_KEY_BUSY',
  503
)
