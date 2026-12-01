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
