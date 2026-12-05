import { inject, type InjectionKey, type Ref } from 'vue'
import type { Locale } from '~/labels'

/**
 * The app's language, one ref per app (each server render creates its own):
 * the entries give it to the provider, and the switch in the layout writes it.
 */
export const LOCALE: InjectionKey<Ref<Locale>> = Symbol('locale')

export function useLocale(): Ref<Locale> {
  const locale = inject(LOCALE)
  if (!locale) throw new Error('useLocale() needs the LOCALE the app entries provide')
  return locale
}
