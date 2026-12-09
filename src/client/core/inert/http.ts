// The server's stand-in parts share one http client that never sends.
import { InboxHttp } from '../http.js'
import { detachedBindings } from '../part_lookup.js'

let http: InboxHttp | null = null

export function inertHttp(): InboxHttp {
  return (http ??= new InboxHttp(detachedBindings, { baseUrl: () => '', uid: () => null }))
}
