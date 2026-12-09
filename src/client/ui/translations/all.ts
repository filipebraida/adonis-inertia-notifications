import { COUNTS_TRANSLATIONS } from './counts.js'
import { INBOX_TRANSLATIONS } from './inbox.js'
import { ITEM_TRANSLATIONS } from './item.js'
import { PREFERENCES_TRANSLATIONS } from './preferences.js'
import { PUSH_TRANSLATIONS } from './push.js'
import { TOASTS_TRANSLATIONS } from './toasts.js'

/**
 * The English text of every built-in string, for an app that lists the keys.
 * Each part registers only its own share when it starts.
 */
export const DEFAULT_TRANSLATIONS = {
  ...TOASTS_TRANSLATIONS,
  ...COUNTS_TRANSLATIONS,
  ...ITEM_TRANSLATIONS,
  ...INBOX_TRANSLATIONS,
  ...PREFERENCES_TRANSLATIONS,
  ...PUSH_TRANSLATIONS,
}
