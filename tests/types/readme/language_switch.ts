/** Mirror of the documentation's language switch (Translations and icons). */
import { setTranslations, type NotificationLabels } from 'adonis-inertia-notifications/react'

declare function labelsFor(locale: string): NotificationLabels

// #region readme
// browser entry, on each language switch (English included, even as `{}`)
function onLanguageChange(locale: string) {
  setTranslations(labelsFor(locale), { replace: true })
}
// #endregion

export { onLanguageChange }
