import { createInboxItems, type ItemsHandle } from '../inbox_items.js'
import { inertCountsHandle } from './counts.js'
import { inertHttp } from './http.js'

let handle: ItemsHandle | null = null

/** The single-item actions a server render reads without a client. */
export function inertItemsHandle(): ItemsHandle {
  return (handle ??= createInboxItems(inertCountsHandle(), inertHttp()))
}
