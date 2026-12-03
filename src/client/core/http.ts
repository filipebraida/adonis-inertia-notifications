import {
  TRANSMIT_UID_HEADER,
  type ChangeResponse,
  type CountsResponse,
  type ItemResponse,
  type ListResponse,
  type MutesResponse,
  type PreferencesResponse,
  type PreferencesUpdate,
  type PushDevicesResponse,
  type PushSubscribeRequest,
  type PushSubscribeResponse,
} from '../../wire.js'
import type { InertiaBindings } from './inertia.js'

export type ItemAction =
  | 'read'
  | 'unread'
  | 'archive'
  | 'unarchive'
  | 'delete'
  | 'complete'
  | 'snooze'
  | 'unsnooze'
  | 'mute'
  | 'unmute'
export type BulkAction = 'read' | 'seen' | 'archive'
/** What `POST {url}/batch` takes; `'seen'` has its own route (`seenItems`). */
export type BatchRouteAction =
  'read' | 'unread' | 'archive' | 'unarchive' | 'delete' | 'snooze' | 'unsnooze'

/** How long an inbox request may take before it fails, by default (ms). */
export const DEFAULT_REQUEST_TIMEOUT = 30_000

export interface ListQuery {
  filter?: string
  tab?: string | null
  category?: string | null
  cursor?: string | null
  perPage?: number
}

/**
 * An inbox request that got no answer within the timeout
 * (`initNotifications({ requestTimeout })`). The request is aborted; the
 * action it carried fails like any other (rolled back, `actionError`), a
 * load ends in the list's `error`.
 */
export class InboxTimeoutError extends Error {
  constructor(readonly timeout: number) {
    super(`Inbox request got no answer within ${timeout} ms`)
    this.name = 'InboxTimeoutError'
  }
}

/** The timers a request's timeout runs on; tests pass their own. */
export interface HttpTimers {
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
}

const realTimers: HttpTimers = {
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/**
 * A request the store let go of (`abortAll()`: a destroy, another inbox):
 * whoever made it no longer wants its answer. The store ignores it; the
 * one call that hands its result to the app, `mutes()`, rejects with it,
 * so a screen can tell it from a failure (exported from `./client` and
 * `./react`).
 */
export class InboxAbortedError extends Error {
  constructor() {
    super('Inbox request aborted')
    this.name = 'InboxAbortedError'
  }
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
  // The requests in flight, each by the function that aborts it.
  #inflight = new Set<() => void>()

  constructor(
    private bindings: InertiaBindings,
    private opts: {
      baseUrl: () => string
      uid: () => string | null
      /** Ms before a request without an answer fails ({@link DEFAULT_REQUEST_TIMEOUT}). */
      timeout?: number
      timers?: HttpTimers
    }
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

  /**
   * At most 100 ids per call (the server's limit). 404 when the app turned
   * `selectable` off. `until` (ISO) is the time of a `snooze`.
   */
  batch(action: BatchRouteAction, ids: string[], until?: string): Promise<ChangeResponse> {
    return this.send('post', this.path('batch'), until ? { action, ids, until } : { action, ids })
  }

  /** The muted threads (`GET /mutes`); 404 with `actions.mute` off. */
  mutes(): Promise<MutesResponse> {
    return this.send('get', this.path('mutes'))
  }

  /** Ends the mute of a thread by its group (`DELETE /mutes`); idempotent. */
  unmuteGroup(group: string): Promise<ChangeResponse> {
    return this.send('delete', this.path('mutes'), { group })
  }

  /** The user's preferences table (`GET /preferences`); 404 while preferences are off. */
  preferences(): Promise<PreferencesResponse> {
    return this.send('get', this.path('preferences'))
  }

  /** Saves the given choices (`POST /preferences`); answers the whole table. */
  savePreferences(update: PreferencesUpdate): Promise<PreferencesResponse> {
    return this.send('post', this.path('preferences'), update)
  }

  /** Pauses the user's notifications until `until` (ISO, `POST /pause`); 404 while pausing is off. */
  pause(until: string): Promise<ChangeResponse> {
    return this.send('post', this.path('pause'), { until })
  }

  /** Ends the user's pause (`POST /resume`); 404 while pausing is off. */
  resume(): Promise<ChangeResponse> {
    return this.send('post', this.path('resume'))
  }

  /**
   * Saves this browser's push subscription as a device of the user (`POST
   * /push/subscribe`); with `refresh`, only re-saves a device the server
   * already knows as this user's, and answers `subscribed: false` otherwise.
   * 404 while push is off.
   */
  pushSubscribe(body: PushSubscribeRequest): Promise<PushSubscribeResponse> {
    return this.send('post', this.path('push/subscribe'), body)
  }

  /**
   * Forgets the user's own subscription of this endpoint (`POST
   * /push/unsubscribe`). `current` when it is the browser's own
   * subscription (turning push off here): the server also removes the
   * user's device the cookie names, should the endpoint have been renewed.
   */
  pushUnsubscribe(
    endpoint: string,
    options: { current?: boolean } = {}
  ): Promise<PushSubscribeResponse> {
    return this.send(
      'post',
      this.path('push/unsubscribe'),
      options.current === true ? { endpoint, current: true } : { endpoint }
    )
  }

  /** Forgets any subscription of this endpoint, whoever owns it (`POST /push/release`). */
  pushRelease(endpoint: string): Promise<PushSubscribeResponse> {
    return this.send('post', this.path('push/release'), { endpoint })
  }

  /** The user's devices (`GET /push/devices`). */
  pushDevices(): Promise<PushDevicesResponse> {
    return this.send('get', this.path('push/devices'))
  }

  /** Removes one of the user's devices (`DELETE /push/devices/:id`); answers the list. */
  removePushDevice(id: string): Promise<PushDevicesResponse> {
    return this.send('delete', this.path(`push/devices/${encodeURIComponent(id)}`))
  }

  /** Marks the given items seen; available whatever `selectable` says. At most 100 ids. */
  seenItems(ids: string[]): Promise<ChangeResponse> {
    return this.send('post', this.path('seen/items'), { ids })
  }

  /**
   * Aborts every request in flight and clears its timeout timer: the store
   * that made them was destroyed, or holds another inbox now. Each one
   * rejects with an {@link InboxAbortedError}, which the store ignores.
   */
  abortAll(): void {
    for (const abort of [...this.#inflight]) abort()
  }

  private base() {
    return this.opts.baseUrl().replace(/\/+$/, '')
  }

  private path(suffix: string) {
    return `${this.base()}/${suffix}`
  }

  private async send<T>(method: 'get' | 'post' | 'delete', url: string, body?: object): Promise<T> {
    // The uid lets the server leave this tab out of the realtime echo of
    // its own action.
    const headers: Record<string, string> = {}
    const uid = this.opts.uid()
    if (uid !== null) headers[TRANSMIT_UID_HEADER] = uid

    // A request the server never answers would keep its action open (the
    // item's lock, its step) or its list loading for good: past the timeout
    // it fails, and the request is aborted where the transport allows it.
    const timeout = this.opts.timeout ?? DEFAULT_REQUEST_TIMEOUT
    const timers = this.opts.timers ?? realTimers
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    let timer: unknown = null
    let abort = () => {}
    const expired = new Promise<never>((_, reject) => {
      timer = timers.setTimer(() => {
        timer = null
        reject(new InboxTimeoutError(timeout))
        controller?.abort()
      }, timeout)
      abort = () => {
        if (timer !== null) timers.clearTimer(timer)
        timer = null
        reject(new InboxAbortedError())
        controller?.abort()
      }
    })
    this.#inflight.add(abort)
    let res: Awaited<ReturnType<InertiaBindings['request']>>
    try {
      res = await Promise.race([
        this.bindings.request(
          method,
          url,
          body as Record<string, unknown> | undefined,
          headers,
          controller ? { signal: controller.signal } : undefined
        ),
        expired,
      ])
    } finally {
      this.#inflight.delete(abort)
      if (timer !== null) timers.clearTimer(timer)
    }
    if (res.status < 200 || res.status >= 300) throw new InboxHttpError(res.status, res.data)
    return res.data as T
  }
}
