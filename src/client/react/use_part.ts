import { useRef } from 'react'

import type { InertiaBindings } from '../core/inertia.js'
import {
  useBindings,
  useOptionalPart,
  usePart,
  type ClientPartName,
  type ClientParts,
} from '../core/part_lookup.js'
import type { NotificationsPart } from '../core/parts.js'

/**
 * Internal: the client's `name` part, held across renders so a component
 * still mounted after `destroy()` keeps it (see `usePart`). The inert copy
 * comes from the caller, which imports only its own part's; so does
 * `start`, which starts the part on a client made without it.
 */
export function useClientPart<K extends ClientPartName>(
  name: K,
  component: string,
  inert: () => ClientParts[K],
  start?: () => NotificationsPart
): ClientParts[K] {
  const held = useRef<ClientParts[K] | null>(null)
  return (held.current = usePart(name, held.current, component, inert, start))
}

/** Internal: like `useClientPart`, for a component that can do without the part. */
export function useOptionalClientPart<K extends ClientPartName>(
  name: K,
  inert: () => ClientParts[K]
): ClientParts[K] {
  const held = useRef<ClientParts[K] | null>(null)
  return (held.current = useOptionalPart(name, held.current, inert))
}

/** Internal: the bindings `runAction` visits through, held the same way. */
export function useClientBindings(): InertiaBindings {
  const held = useRef<InertiaBindings | null>(null)
  return (held.current = useBindings(held.current))
}
