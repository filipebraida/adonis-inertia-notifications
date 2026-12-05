// Adapted from inertiaui/notifications (vue/src/useNotifications.ts), MIT, © Protone Media B.V.
import {
  computed,
  inject,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type Ref,
  type ShallowRef,
} from 'vue'

import {
  sharedActionsOf,
  viewActionsOf,
  type InboxActions,
  type InboxViewActions,
} from '../core/bound_actions.js'
import { resolveClientStores, type ClientStores } from '../core/client_stores.js'
import {
  DEFAULT_VIEW,
  serverViewState,
  type InboxSharedState,
  type InboxState,
  type InboxViewInitial,
} from '../core/inbox_store.js'
import { startsFromServer, useFirstRender, useInboxSnapshot, VIEW_INITIAL } from './provider.js'
import { useExternalStore } from './use_store.js'

export type { InboxActions, InboxSharedActions, InboxViewActions } from '../core/bound_actions.js'

export interface UseNotificationsOptions {
  /**
   * Which list to read; created on first use, released when the last
   * component reading it unmounts. Defaults to `'default'` (never released).
   * A ref or a getter follows a view that changes.
   */
  view?: MaybeRefOrGetter<string | undefined>
  /**
   * Where the view starts when nothing renders it yet: its scope, and the
   * first page the server rendered (`inbox.page()`). It is also what the
   * server renders, and what the browser's hydration renders, so both agree
   * (with `NotificationsProvider` for the shared state). Ignored once the
   * view is rendered or loaded.
   */
  initial?: InboxViewInitial
}

/** The inbox state, one read-only ref per field, and its actions as plain functions. */
export type UseNotifications = {
  readonly [K in keyof InboxState]: Readonly<Ref<InboxState[K]>>
} & InboxActions

/**
 * The inbox state and its actions: what every list shares (counts, config,
 * `actionError`) merged with one list (`'default'` unless `view` names
 * another). `error` is that list's load error. Each field is a read-only
 * ref (`counts.value.unread` in a script, `counts.unread` in a template
 * after destructuring); the actions are plain functions.
 */
export function useNotifications(opts: UseNotificationsOptions = {}): UseNotifications {
  const stores = resolveClientStores(null)
  const { inbox } = stores
  const name = computed(() => toValue(opts.view) ?? DEFAULT_VIEW)
  // Idempotent: the view is created on first use and kept by name.
  const view = computed(() => inbox.view(name.value))
  const scoped = inject(VIEW_INITIAL, null)
  const initialOf = (current: string) =>
    opts.initial ?? (scoped?.view === current ? scoped.initial : undefined)
  const fromServer = startsFromServer()
  // Before the first read, so the browser's first render (the hydration
  // included) starts where the server's did. A no-op once anything renders
  // the view; never on the server, whose stores outlive the request.
  let hydrating = useFirstRender()
  watch(
    view,
    (current) => {
      const initial = initialOf(name.value)
      if (initial && typeof window !== 'undefined') current.prime(initial, { hydrating })
      hydrating = false
    },
    { immediate: true, flush: 'sync' }
  )

  const shared = useSharedState(stores)
  const list = useExternalStore(
    () => view.value.store,
    () => {
      if (!fromServer) return view.value.store.getSnapshot()
      const initial = initialOf(name.value)
      return initial ? serverViewState(initial) : view.value.store.getServerSnapshot()
    }
  )

  const fields: Record<string, Readonly<Ref<unknown>>> = {}
  const keys = new Set([...Object.keys(shared.value), ...Object.keys(list.value)])
  for (const key of keys) {
    fields[key] = computed(() =>
      key in list.value
        ? (list.value as unknown as Record<string, unknown>)[key]
        : (shared.value as unknown as Record<string, unknown>)[key]
    )
  }
  return {
    ...(fields as unknown as UseNotifications),
    ...sharedActionsOf(stores),
    ...followingView(() => viewActionsOf(inbox, view.value)),
  }
}

/** The view's actions, each calling the current view's (a `view` getter may change it). */
function followingView(current: () => InboxViewActions): InboxViewActions {
  const actions: Record<string, (...args: unknown[]) => unknown> = {}
  for (const key of Object.keys(current())) {
    actions[key] = (...args) =>
      (current() as unknown as Record<string, (...a: unknown[]) => unknown>)[key](...args)
  }
  return actions as unknown as InboxViewActions
}

/**
 * Internal (components): the shared state, with the provider's snapshot
 * (`NotificationsProvider`) as the first render's under it.
 */
export function useSharedState({ inbox }: ClientStores): Readonly<ShallowRef<InboxSharedState>> {
  const snapshot = useInboxSnapshot()
  const fromServer = startsFromServer()
  return useExternalStore(inbox.store, () =>
    fromServer ? (snapshot?.shared ?? inbox.store.getServerSnapshot()) : inbox.store.getSnapshot()
  )
}
