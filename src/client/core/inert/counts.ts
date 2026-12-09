import { createInboxCounts, type CountsHandle, type InboxCountsApi } from '../inbox_counts.js'
import { inertHttp } from './http.js'

let handle: CountsHandle | null = null

/** The counts a server render reads without a client; the inert item and lists stand on them. */
export function inertCountsHandle(): CountsHandle {
  return (handle ??= createInboxCounts(inertHttp()))
}

export function inertCounts(): InboxCountsApi {
  return inertCountsHandle().api
}
