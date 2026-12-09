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
  type InboxSharedActions,
} from '../core/bound_actions.js'
import {
  DEFAULT_VIEW,
  serverViewState,
  type InboxApi,
  type InboxSharedState,
  type InboxState,
  type InboxViewInitial,
} from '../core/inbox_store.js'
import { inertInbox } from '../core/inert/inbox.js'
import type { ExternalStore } from '../core/store.js'
import { startsFromServer, useFirstRender, useInboxSnapshot, VIEW_INITIAL } from './provider.js'
import {
  following,
  inSetup,
  useClient,
  useExternalStore,
  useInboxView,
  type ClientHandle,
} from './use_store.js'

export type { InboxActions, InboxSharedActions, InboxViewActions } from '../core/bound_actions.js'

export interface UseNotificationsOptions {
  /**
   * Which list to read; created on first use and released when its last reader unmounts. A ref or
   * getter follows a changing view. Defaults to `'default'` (never released).
   */
  view?: MaybeRefOrGetter<string | undefined>
  /**
   * The view's scope and first page (`inbox.page()`), used while nothing renders it yet so the
   * server and the hydration agree. Ignored once the view is rendered or loaded. A ref or getter
   * is allowed.
   */
  initial?: MaybeRefOrGetter<InboxViewInitial | undefined>
}

/** The inbox state, one read-only ref per field, and its actions as plain functions. */
export type UseNotifications = {
  readonly [K in keyof InboxState]: Readonly<Ref<InboxState[K]>>
} & InboxActions

/**
 * The inbox state and its actions: what every list shares (counts, config, `actionError`) merged
 * with one list (`'default'` unless `view` names another). `error` is that list's load error.
 * Fields are read-only refs; actions are plain functions.
 */
export function useNotifications(opts: UseNotificationsOptions = {}): UseNotifications {
  inSetup('useNotifications')
  const client = useClient()
  const inbox = client.part('inbox', inertInbox, 'useNotifications()')
  const name = computed(() => toValue(opts.view) ?? DEFAULT_VIEW)
  // Idempotent: the view is created on first use and kept by name.
  const view = useInboxView(client, inbox, () => name.value)
  const scoped = inject(VIEW_INITIAL, null)
  const initialOf = (current: string) =>
    toValue(opts.initial) ?? (scoped?.view === current ? scoped.initial : undefined)
  const fromServer = startsFromServer()
  // Before the first read, so the hydration starts where the server did. A no-op once the view
  // renders; never on the server, whose stores outlive the request.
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

  const shared = useSharedState(inbox)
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
    ...useSharedActions(client, inbox),
    // Each calls the current view's (a `view` getter may change it).
    ...following(() => viewActionsOf(inbox.value, view.value)),
  }
}

const sharedActions = new WeakMap<ClientHandle, InboxSharedActions>()

/** Internal (components): the inbox's shared functions, each calling the current client's. */
export function useSharedActions(
  client: ClientHandle,
  inbox: Readonly<Ref<InboxApi>>
): InboxSharedActions {
  let actions = sharedActions.get(client)
  if (!actions) {
    actions = following(() => sharedActionsOf(inbox.value, client.bindings.value))
    sharedActions.set(client, actions)
  }
  return actions
}

/** Internal (components): the shared state, with the provider's snapshot as the first render's. */
export function useSharedState(
  counts: Readonly<Ref<{ store: ExternalStore<InboxSharedState> }>>
): Readonly<ShallowRef<InboxSharedState>> {
  const snapshot = useInboxSnapshot()
  const fromServer = startsFromServer()
  const store = () => counts.value.store
  return useExternalStore(store, () =>
    fromServer ? (snapshot?.shared ?? store().getServerSnapshot()) : store().getSnapshot()
  )
}
