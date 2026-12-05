// Adapted from inertiaui/notifications (vue/src/usePreferences.ts), MIT, © Protone Media B.V.
import { computed, shallowRef, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'

import type { PreferencesResponse } from '../../wire.js'
import {
  readPreferences,
  type PreferencesState,
  type PreferencesStore,
} from '../core/preferences_store.js'
import type { ExternalStore } from '../core/store.js'
import { startsFromServer, useLocale } from './provider.js'
import { useSharedState } from './use_notifications.js'
import { following, inSetup, useClient, useExternalStore, whileActive } from './use_store.js'

/** The preferences of the signed-in user, one read-only ref per field, and the actions that change them. */
export type UsePreferences = {
  readonly [K in keyof PreferencesState]-?: Readonly<Ref<PreferencesState[K]>>
} & {
  /**
   * Whether the app offers preferences (the inbox shared prop's
   * `preferences`). While `false` nothing loads: the routes answer 404.
   */
  readonly enabled: Readonly<Ref<boolean>>
  /** Turns a category on or off on a channel, shown at once; a failure puts it back with a toast. */
  setPreference: PreferencesStore['setPreference']
  /** Turns a channel with its own switch on or off for every category. */
  setChannel: PreferencesStore['setChannel']
  /** Sets how often a category's digest channels reach the user, with the browser's zone. */
  setFrequency: PreferencesStore['setFrequency']
  /** Turns the notification hours on or off and changes the ranges of the given days. */
  setNotificationHours: PreferencesStore['setNotificationHours']
  /** Reads the table again (the retry of an error); `reloading` while a table shows. */
  reload(): Promise<void>
}

export interface UsePreferencesOptions {
  /**
   * The table the page already has (a page prop from `GET /preferences`'s
   * shape): shown on the server render and until the store has its own, so
   * the page starts with the table instead of a spinner. The store still
   * loads the current table after mount. A ref or a getter follows a page
   * prop that changes.
   */
  initial?: MaybeRefOrGetter<PreferencesResponse | null | undefined>
}

/** What the server renders and the browser's hydration starts from: nothing loaded. */
const SERVER_STATE: PreferencesState = Object.freeze({
  status: 'idle',
  data: null,
  reloading: false,
})

/** The store as an external store (`getState` is its snapshot). */
const external = (store: PreferencesStore): ExternalStore<PreferencesState> => ({
  subscribe: store.subscribe,
  getSnapshot: store.getState,
  getServerSnapshot: () => SERVER_STATE,
})

/**
 * The notification preferences of the signed-in user and the actions that
 * change them, for building your own preferences screen. Every component
 * shares one store. While the app offers preferences, it loads the table
 * when the component mounts (after showing `initial`, if given), and again
 * when the provider's `locale` changes (the labels are translated by the
 * server), keeping the table shown meanwhile. Call it in `setup`.
 */
export function usePreferences(opts: UsePreferencesOptions = {}): UsePreferences {
  inSetup('usePreferences')
  const client = useClient()
  const store = computed(() => client.stores.value.preferences)
  const shared = useSharedState(client.stores)
  const enabled = computed(() => shared.value.preferences)
  const fromServer = startsFromServer()
  const source = computed(() => external(store.value))
  const state = useExternalStore(source, () => (fromServer ? SERVER_STATE : store.value.getState()))

  const given = computed(() => toValue(opts.initial) ?? null)
  const initial = computed(() => (given.value ? readPreferences(given.value) : null))
  // The page prop the store was last hydrated from: a given object is shown
  // and hydrated once. After the store reset for another user, the same
  // object (the previous user's table) is not shown again; a new one is.
  const hydratedFrom = shallowRef<PreferencesResponse | null>(null)
  whileActive(() => {
    const stopHydrate = watch(
      [enabled, store, given, initial],
      ([on, current, value, read]) => {
        if (!on || value === null || hydratedFrom.value === value) return
        hydratedFrom.value = value
        if (read) current.hydrate(read)
      },
      { immediate: true, flush: 'sync' }
    )
    // After the hydration above. The load on its way, if another
    // component's mount started one.
    const stopLoad = watch(
      [enabled, store],
      ([on, current]) => {
        if (on) void current.loadOnce()
      },
      { immediate: true, flush: 'sync' }
    )
    return () => {
      stopHydrate()
      stopLoad()
    }
  })
  // The labels are the server's, in the language of the request: when the
  // app's language changes (the provider's `locale`), the table is read
  // again, staying on screen meanwhile. Not on mount: the load above runs.
  const locale = useLocale(() => undefined)
  let localeSeen = locale.value
  whileActive(() => {
    localeSeen = locale.value
    return watch(locale, (current) => {
      if (localeSeen === current) return
      localeSeen = current
      if (enabled.value) void store.value.load()
    })
  })

  const shown = computed<PreferencesState>(() =>
    state.value.data === null &&
    initial.value !== null &&
    hydratedFrom.value !== given.value &&
    state.value.status !== 'error'
      ? { status: 'ready', data: initial.value, reloading: false }
      : state.value
  )

  return {
    status: computed(() => shown.value.status),
    data: computed(() => shown.value.data),
    reloading: computed(() => shown.value.reloading),
    invalid: computed(() => shown.value.invalid),
    enabled,
    // Each calls the current client's store (a new client after a hot reload).
    ...following(() => {
      const current = store.value
      return {
        setPreference: current.setPreference,
        setChannel: current.setChannel,
        setFrequency: current.setFrequency,
        setNotificationHours: current.setNotificationHours,
        reload: current.load,
      }
    }),
  }
}
