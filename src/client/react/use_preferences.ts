// Adapted from inertiaui/notifications (react/src/usePreferences.ts), MIT, © Protone Media B.V.
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import type { PreferencesResponse } from '../../wire.js'
import {
  readPreferences,
  type PreferencesState,
  type PreferencesStore,
} from '../core/preferences_store.js'
import { resolveClientStores, type ClientStores } from './client.js'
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

/**
 * The notification preferences of the signed-in user and the actions that
 * change them, for building your own preferences screen. Every component
 * shares one store. While the app offers preferences, it loads the table
 * when the component mounts (after showing `initial`, if given).
 */
export function usePreferences(opts: UsePreferencesOptions = {}): UsePreferences {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const store = stores.preferences
  const { preferences: enabled } = useSharedState(stores)
  const state = useSyncExternalStore(store.subscribe, store.getState, serverState)

  const initial = useMemo(
    () => (opts.initial ? readPreferences(opts.initial) : null),
    [opts.initial]
  )
  // The page's table read once: the store's own table wins as soon as it has one.
  const firstTable = useRef(initial)
  useEffect(() => {
    if (!enabled) return
    if (firstTable.current) store.hydrate(firstTable.current)
    void store.load()
  }, [enabled, store])

  const shown = useMemo<PreferencesState>(
    () =>
      state.data === null && initial !== null && state.status !== 'error'
        ? { status: 'ready', data: initial, reloading: false }
        : state,
    [state, initial]
  )

  return {
    ...shown,
    enabled,
    setPreference: store.setPreference,
    setChannel: store.setChannel,
    reload: store.load,
  }
}
