import { useCallback, useContext, useSyncExternalStore } from 'react'

import type { InboxCounts } from '../../wire.js'
import type { InboxSharedState } from '../core/inbox_counts.js'
import { inertCounts } from '../core/inert/counts.js'
import type { ExternalStore } from '../core/store.js'
import { InboxSnapshotContext } from './notifications_provider.js'
import { useClientPart } from './use_part.js'

/** What `useCounts()` gives: the badge's numbers and whether there is anyone to count for. */
export interface UseCounts {
  /** The server's latest counts: `unread`, `unseen`, and their `at` stamp. */
  counts: InboxCounts
  /** The inbox prop is `null`: nobody is signed in. The counts are zero. */
  signedOut: boolean
  /** The shared prop was seen at least once. */
  ready: boolean
}

/**
 * The inbox counts, for a bell of the app's own: only the `counts` part is
 * needed, not the list. On the server, inside `<NotificationsProvider>`,
 * the page's counts; without a provider, zero until hydration.
 */
export function useCounts(): UseCounts {
  const counts = useClientPart('counts', 'useCounts()', inertCounts)
  const { counts: current, signedOut, ready } = useSharedState(counts)
  return { counts: current, signedOut, ready }
}

/** Internal: the shared state, with the provider's snapshot as the server's. */
export function useSharedState(counts: {
  store: ExternalStore<InboxSharedState>
}): InboxSharedState {
  const { store } = counts
  const snapshot = useContext(InboxSnapshotContext)
  const serverShared = snapshot?.shared
  const getServerShared = useCallback(
    () => serverShared ?? store.getServerSnapshot(),
    [serverShared, store]
  )
  return useSyncExternalStore(store.subscribe, store.getSnapshot, getServerShared)
}
