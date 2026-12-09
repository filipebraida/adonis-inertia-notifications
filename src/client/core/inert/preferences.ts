import { createPreferencesStore, type PreferencesStore } from '../preferences_store.js'
import { inertHttp } from './http.js'

let preferences: PreferencesStore | null = null

/** The preferences a server render reads without a client: nothing loaded. */
export function inertPreferences(): PreferencesStore {
  return (preferences ??= createPreferencesStore(inertHttp(), { url: () => '' }))
}
