// Adapted from inertiaui/notifications (react/src/usePreferences.ts), MIT, © Protone Media B.V.
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import type { PreferencesResponse } from '../../wire.js'
import {
  readPreferences,
  type PreferencesState,
  type PreferencesStore,
} from '../core/preferences_store.js'
import { resolveClientStores, type ClientStores } from './client.js'
import { useLocale } from './notifications_provider.js'
import { useSharedState } from './use_notifications.js'

/** The preferences of the signed-in user, and the actions that change them. */
export interface UsePreferences extends PreferencesState {
  /**
   * Whether the app offers preferences (the inbox shared prop's
   * `preferences`). While `false` nothing loads: the routes answer 404.
   */
  enabled: boolean
  /** Turns a category on or off on a channel, shown at once; a failure puts it back with a toast. */
  setPreference: PreferencesStore['setPreference']
  /** Turns a channel with its own switch on or off for every category. */
  setChannel: PreferencesStore['setChannel']
  /**
   * Sets how often a category's digest channels reach the user, with the
   * browser's zone; as `setPreference`. Ignored without `frequencies`
   * (digests off, or an older server).
   */
  setFrequency: PreferencesStore['setFrequency']
  /**
   * Turns the notification hours on or off and changes the ranges of the
   * given days, with the browser's zone; as `setPreference`. Ignored
   * without `notificationHours` (the hours off, or an older server).
   */
  setNotificationHours: PreferencesStore['setNotificationHours']
  /** Reads the table again (the retry of an error); `reloading` while a table shows. */
  reload(): Promise<void>
}

export interface UsePreferencesOptions {
  /**
   * The table the page already has (a page prop from `GET /preferences`'s
   * shape): shown on the server render and until the store has its own, so
   * the page starts with the table instead of a spinner. The store still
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

/** The load each store was asked for by the effects running now. */
const sharedLoads = new WeakMap<PreferencesStore, Promise<void>>()

/**
 * Loads the table once for every component whose effects ask in the same
 * commit (a table and a standalone hours editor mount together): one GET,
 * not one each. Only that commit shares it, so a later mount, a reset or a
 * reload still reads again.
 */
function loadShared(store: PreferencesStore): Promise<void> {
  const shared = sharedLoads.get(store)
  if (shared) return shared
  const running = store.load()
  sharedLoads.set(store, running)
  queueMicrotask(() => {
    if (sharedLoads.get(store) === running) sharedLoads.delete(store)
  })
  return running
}

/**
 * The notification preferences of the signed-in user and the actions that
 * change them, for building your own preferences screen. Every component
 * shares one store. While the app offers preferences, it loads the table
 * when the component mounts (after showing `initial`, if given), and again
 * when the provider's `locale` changes (the labels are translated by the
 * server), keeping the table shown meanwhile.
 */
export function usePreferences(opts: UsePreferencesOptions = {}): UsePreferences {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const store = stores.preferences
  const { preferences: enabled } = useSharedState(stores)
  const state = useSyncExternalStore(store.subscribe, store.getState, serverState)

  const given = opts.initial ?? null
  const initial = useMemo(() => (given ? readPreferences(given) : null), [given])
  // The page prop each was last hydrated from: a given object is shown and
  // hydrated once. After the store reset for another user, the same object
  // (the previous user's table) is not shown again; a new one is.
  const hydrated = useRef<PreferencesResponse | null>(null)
  useEffect(() => {
    if (!enabled || given === null || hydrated.current === given) return
    hydrated.current = given
    if (initial) store.hydrate(initial)
  }, [enabled, store, given, initial])
  // After the hydration above (declared first, so it runs first on mount).
  useEffect(() => {
    if (enabled) void loadShared(store)
  }, [enabled, store])
  // The labels are the server's, in the language of the request: when the
  // app's language changes (the provider's `locale`), the table is read
  // again, staying on screen meanwhile. Not on mount: the load above runs.
  const locale = useLocale(undefined)
  const localeSeen = useRef(locale)
  useEffect(() => {
    if (localeSeen.current === locale) return
    localeSeen.current = locale
    if (enabled) void loadShared(store)
  }, [locale, enabled, store])

  const shown = useMemo<PreferencesState>(
    () =>
      state.data === null &&
      initial !== null &&
      hydrated.current !== given &&
      state.status !== 'error'
        ? { status: 'ready', data: initial, reloading: false }
        : state,
    // `hydrated` is a ref, written by the effect: `state` changes with it.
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
