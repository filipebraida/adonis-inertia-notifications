import { countsWithItem } from '../inbox_items.js'
import { createPushStore, type PushStore } from '../push_store.js'
import { inertCountsHandle } from './counts.js'
import { inertHttp } from './http.js'
import { inertItemsHandle } from './item.js'

let push: PushStore | null = null

/** Push as a server render sees it without a client: unavailable. */
export function inertPush(): PushStore {
  return (push ??= createPushStore({
    http: inertHttp(),
    inbox: countsWithItem(inertCountsHandle(), inertItemsHandle()),
  }))
}
