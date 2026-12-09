import { createInboxList } from '../inbox_list.js'
import { composeInboxApi, type InboxApi } from '../inbox_store.js'
import { inertCountsHandle } from './counts.js'
import { inertHttp } from './http.js'
import { inertItemsHandle } from './item.js'

let inbox: InboxApi | null = null

/** The lists a server render reads without a client: empty, never loading. */
export function inertInbox(): InboxApi {
  if (!inbox) {
    const counts = inertCountsHandle()
    const items = inertItemsHandle()
    inbox = composeInboxApi(counts, items, createInboxList(counts, items, inertHttp()))
  }
  return inbox
}
