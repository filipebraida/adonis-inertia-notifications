// Adapted from inertiaui/notifications (react/src/usePreferences.ts), MIT, © Protone Media B.V.
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import type { PreferencesResponse } from '../../wire.js'
import {
  readPreferences,
  type PreferencesState,
  type PreferencesStore,
} from '../core/preferences_store.js'
import { inertCounts } from '../core/inert/counts.js'
import { inertPreferences } from '../core/inert/preferences.js'
import { preferences as startPreferences } from '../parts/preferences.js'
import { useClientPart } from './use_part.js'
import { useLocale } from './notifications_provider.js'
import { useSharedState } from './use_counts.js'

/** The preferences of the signed-in user, and the actions that change them. */
export interface UsePreferences extends PreferencesState {
  /** Whether the app offers preferences. While `false` nothing loads. */
  enabled: boolean
  /** Turns a category on or off on a channel, shown at once; a failure puts it back with a toast. */
  setPreference: PreferencesStore['setPreference']
  /** Turns a channel with its own switch on or off for every category. */
  setChannel: PreferencesStore['setChannel']
  /** Sets how often a category's digest channels reach the user, with the browser's zone. Ignored without `frequencies`. */
  setFrequency: PreferencesStore['setFrequency']
  /** Turns the notification hours on or off and changes the ranges of the given days. Ignored without `notificationHours`. */
  setNotificationHours: PreferencesStore['setNotificationHours']
  /** Reads the table again (the retry of an error); `reloading` while a table shows. */
  reload(): Promise<void>
}

export interface UsePreferencesOptions {
  /**
   * The table the page already has (the shape of `GET /preferences`), shown
   * on the server render and until the store has its own. The store still
   * loads the current table after mount.
   */
  initial?: PreferencesResponse | null
}

/** What the server renders and the browser's hydration starts from: nothing loaded. */
const SERVER_STATE: PreferencesState = Object.freeze({
  status: 'idle',
  data: null,
  reloading: false,
})
const serverState = () => SERVER_STATE

/**
 * The notification preferences of the signed-in user and the actions that
 * change them, for your own preferences screen. Every component shares one
 * store. It loads the table on mount and again when the provider's `locale`
 * changes, keeping the old table shown meanwhile.
 */
export function usePreferences(opts: UsePreferencesOptions = {}): UsePreferences {
  const store = useClientPart('preferences', 'usePreferences()', inertPreferences, startPreferences)
  // `preferences` requires `counts`: a client with the one has the other.
  const { preferences: enabled } = useSharedState(
    useClientPart('counts', 'usePreferences()', inertCounts)
  )
  const state = useSyncExternalStore(store.subscribe, store.getState, serverState)

  const given = opts.initial ?? null
  const initial = useMemo(() => (given ? readPreferences(given) : null), [given])
  // The page prop last hydrated from: after the store resets for another
  // user, the same object (the previous user's table) is not shown again.
  const hydrated = useRef<PreferencesResponse | null>(null)
  useEffect(() => {
    if (!enabled || given === null || hydrated.current === given) return
    hydrated.current = given
    if (initial) store.hydrate(initial)
  }, [enabled, store, given, initial])
  // Declared after the hydration above, so it runs after it on mount.
  useEffect(() => {
    if (enabled) void store.loadOnce()
  }, [enabled, store])
  // The labels come translated from the server: reload when the locale changes.
  const locale = useLocale(undefined)
  const localeSeen = useRef(locale)
  useEffect(() => {
    if (localeSeen.current === locale) return
    localeSeen.current = locale
    if (enabled) void store.load()
  }, [locale, enabled, store])

  const shown = useMemo<PreferencesState>(
    () =>
      state.data === null &&
      initial !== null &&
      hydrated.current !== given &&
      state.status !== 'error'
        ? { status: 'ready', data: initial, reloading: false }
        : state,
    // `hydrated` is a ref written by the effect; `state` changes with it.
    [state, initial, given]
  )

  return {
    ...shown,
    enabled,
    setPreference: store.setPreference,
    setChannel: store.setChannel,
    setFrequency: store.setFrequency,
    setNotificationHours: store.setNotificationHours,
    reload: store.load,
  }
}
