import { computed, type Ref, type ShallowRef } from 'vue'

import type { InboxCounts } from '../../wire.js'
import type { InboxSharedState } from '../core/inbox_counts.js'
import { inertCounts } from '../core/inert/counts.js'
import type { ExternalStore } from '../core/store.js'
import { startsFromServer, useInboxSnapshot } from './provider.js'
import { inSetup, useClient, useExternalStore } from './use_store.js'

/** What `useCounts()` gives, one read-only ref per field. */
export interface UseCounts {
  /** The server's latest counts: `unread`, `unseen`, and their `at` stamp. */
  readonly counts: Readonly<Ref<InboxCounts>>
  /** The inbox prop is `null`: nobody is signed in. The counts are zero. */
  readonly signedOut: Readonly<Ref<boolean>>
  /** The shared prop was seen at least once. */
  readonly ready: Readonly<Ref<boolean>>
}

/**
 * The inbox counts, for a bell of the app's own: only the `counts` part is needed, not the list.
 * The first render, on the server and while hydrating, uses `<NotificationsProvider>`'s page;
 * without a provider, zero until mounted.
 */
export function useCounts(): UseCounts {
  inSetup('useCounts')
  const counts = useClient().part('counts', inertCounts, 'useCounts()')
  const shared = useSharedState(counts)
  return {
    counts: computed(() => shared.value.counts),
    signedOut: computed(() => shared.value.signedOut),
    ready: computed(() => shared.value.ready),
  }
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
