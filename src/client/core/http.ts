import {
  TRANSMIT_UID_HEADER,
  type ChangeResponse,
  type CountsResponse,
  type ItemResponse,
  type ListResponse,
} from '../../wire.js'
import type { InertiaBindings } from './inertia.js'

export type ItemAction = 'read' | 'unread' | 'archive' | 'unarchive' | 'delete' | 'complete'
export type BulkAction = 'read' | 'seen' | 'archive'
/** What `POST {url}/batch` takes; `'seen'` has its own route (`seenItems`). */
export type BatchRouteAction = 'read' | 'unread' | 'archive' | 'unarchive' | 'delete'

export interface ListQuery {
  filter?: string
  tab?: string | null
  category?: string | null
  cursor?: string | null
  perPage?: number
}

/** A response outside 2xx from the inbox routes. */
export class InboxHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown
  ) {
    super(`Inbox request failed with status ${status}`)
    this.name = 'InboxHttpError'
  }
}

/**
 * Typed client for the inbox routes. The base url is read on every call
 * because it comes from a shared prop that may change between pages.
 */
export class InboxHttp {
  constructor(
    private bindings: InertiaBindings,
    private opts: { baseUrl: () => string; uid: () => string | null }
  ) {}

  list(q: ListQuery): Promise<ListResponse> {
    const params = new URLSearchParams()
    const entries: Array<[string, unknown]> = [
      ['filter', q.filter],
      ['tab', q.tab],
      ['category', q.category],
      ['cursor', q.cursor],
      ['per_page', q.perPage],
    ]
    for (const [name, value] of entries) {
      if (value !== undefined && value !== null) params.set(name, String(value))
    }
    const query = params.toString()
    return this.send('get', query ? `${this.base()}?${query}` : this.base())
  }

  counts(): Promise<CountsResponse> {
    return this.send('get', this.path('counts'))
  }

  item(id: string): Promise<ItemResponse> {
    return this.send('get', this.path(encodeURIComponent(id)))
  }

  act(id: string, action: ItemAction, body?: object): Promise<ChangeResponse> {
    return this.send('post', this.path(`${encodeURIComponent(id)}/${action}`), body)
  }

  bulk(
    action: BulkAction,
    body?: { before?: string; category?: string; tab?: string; onlyRead?: true }
  ): Promise<ChangeResponse> {
    return this.send('post', this.path(action), body)
  }

  /** At most 100 ids per call (the server's limit). 404 when the app turned `selectable` off. */
  batch(action: BatchRouteAction, ids: string[]): Promise<ChangeResponse> {
    return this.send('post', this.path('batch'), { action, ids })
  }

  /** Marks the given items seen; available whatever `selectable` says. At most 100 ids. */
  seenItems(ids: string[]): Promise<ChangeResponse> {
    return this.send('post', this.path('seen/items'), { ids })
  }

  private base() {
    return this.opts.baseUrl().replace(/\/+$/, '')
  }

  private path(suffix: string) {
    return `${this.base()}/${suffix}`
  }

  private async send<T>(method: 'get' | 'post', url: string, body?: object): Promise<T> {
    // The uid lets the server leave this tab out of the realtime echo of
    // its own action.
    const headers: Record<string, string> = {}
    const uid = this.opts.uid()
    if (uid !== null) headers[TRANSMIT_UID_HEADER] = uid

    const res = await this.bindings.request(
      method,
      url,
      body as Record<string, unknown> | undefined,
      headers
    )
    if (res.status < 200 || res.status >= 300) throw new InboxHttpError(res.status, res.data)
    return res.data as T
  }
}
