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

/** An owner (notifiable type, id or tenant id) longer than its column. */
export const E_INBOX_OWNER_TOO_LONG = createError<[string, number, number]>(
  'Inbox owner field "%s" is %d characters long; the inbox table stores at most %d',
  'E_INBOX_OWNER_TOO_LONG',
  500
)

/**
 * A message field (key, type, category or group) longer than its column.
 * Refused before writing: MySQL's `INSERT IGNORE` would store it cut short.
 */
export const E_INBOX_FIELD_TOO_LONG = createError<[string, number, number]>(
  'Inbox field "%s" is %d characters long; the inbox table stores at most %d',
  'E_INBOX_FIELD_TOO_LONG',
  500
)

/** Raised by `page()` when nobody is logged in. */
export const E_INBOX_UNAUTHENTICATED = createError(
  'Unauthenticated: the inbox page needs a logged in user',
  'E_INBOX_UNAUTHENTICATED',
  401
)

/** `toRoute()` or `routeUrl()` was called before the app booted. */
export const E_INBOX_NO_ROUTER = createError(
  'toRoute() and routeUrl() need the booted app to resolve a route name; use url() with a ready link instead',
  'E_INBOX_NO_ROUTER',
  500
)

/** A tab key the config does not have, passed by the app's own code. */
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
 * A message whose options cannot go together: `collapse()` needs
 * `group()` and cannot be combined with `key()` or `once()`.
 */
export const E_INBOX_INVALID_MESSAGE = createError<[string]>(
  'Invalid inbox message: %s',
  'E_INBOX_INVALID_MESSAGE',
  500
)

/** An import whose id is already used by a row of another owner. */
export const E_INBOX_IMPORT_ID_TAKEN = createError<[string]>(
  'Cannot import: the id "%s" is already used by another recipient\'s notification',
  'E_INBOX_IMPORT_ID_TAKEN',
  500
)

/**
 * `inbox.pause()` with an end that is not a date, not in the future, or
 * more than 366 days ahead. Nothing is saved.
 */
export const E_INBOX_INVALID_PAUSE = createError<[string]>(
  'Invalid pause: %s',
  'E_INBOX_INVALID_PAUSE',
  422
)

/**
 * A preferences save with notification hours or a time zone that cannot be
 * kept (a bad range, too many ranges, hours on with no range, a zone that
 * is not an IANA name). Nothing is written; `field` names the input.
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
 * A push subscription `inbox.push.subscribe()` refuses: an endpoint outside
 * `push.hosts`, bad keys or an expiration time out of range.
 */
export const E_INBOX_INVALID_PUSH_SUBSCRIPTION = createError<[string]>(
  'Invalid push subscription: %s',
  'E_INBOX_INVALID_PUSH_SUBSCRIPTION',
  422
)

/**
 * A preferences save kept conflicting with other saves of the same owner
 * and gave up. Nothing was written; safe to try again.
 */
export const E_INBOX_PREFERENCES_BUSY = createError(
  'The preferences could not be saved: other saves kept conflicting with this one. Try again.',
  'E_INBOX_PREFERENCES_BUSY',
  503
)

/** An announcement for an audience not in `announcements.audiences`. */
export const E_INBOX_UNKNOWN_AUDIENCE = createError<[string]>(
  'Unknown announcement audience "%s": it is not in the "announcements.audiences" of config/inbox.ts',
  'E_INBOX_UNKNOWN_AUDIENCE',
  500
)

/** An announcement was published, edited or withdrawn while announcements are off. */
export const E_INBOX_ANNOUNCEMENTS_OFF = createError(
  'Announcements are off: set "announcements" in config/inbox.ts to publish, edit or withdraw one',
  'E_INBOX_ANNOUNCEMENTS_OFF',
  500
)

/**
 * `publish()` with a `key` held by an announcement the current transaction
 * cannot read yet (MySQL's REPEATABLE READ). Nothing was written; try again
 * in a new transaction.
 */
export const E_INBOX_ANNOUNCEMENT_KEY_BUSY = createError<[string]>(
  'The announcement key "%s" is taken by an announcement this transaction cannot read yet. Publish again in a new transaction.',
  'E_INBOX_ANNOUNCEMENT_KEY_BUSY',
  503
)
