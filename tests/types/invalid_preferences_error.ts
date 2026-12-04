/**
 * Compile-only (final review B, m-7): an app that catches
 * `E_INBOX_INVALID_PREFERENCES` reads the input it is about (`field`, such
 * as `notificationHours.days.monday`) without a cast. Never executed.
 */
import { errors } from 'adonis-inertia-notifications'

export function fieldOf(error: unknown): string | undefined {
  if (error instanceof errors.E_INBOX_INVALID_PREFERENCES) return error.field
  return undefined
}
