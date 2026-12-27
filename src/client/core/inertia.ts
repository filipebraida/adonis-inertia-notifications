import type { http as InertiaHttp, router as InertiaRouter } from '@inertiajs/core'

/** A response as the client sees it: lowercased header names and a lazily parsed body. */
export interface HttpResponseLike {
  status: number
  headers: Record<string, string>
  data: unknown
}

/**
 * Where a page's props came from. Only `server` is a fresh answer; `client`
 * visits reuse props in memory, and `history` and `cached` pages may be old.
 */
export type PageSource = 'server' | 'client' | 'history' | 'cached'

export interface BindingsOptions {
  /**
   * How long, in ms, a failure from Inertia's http client waits for the
   * `request()` calls in flight to settle before it is reported anyway.
   * Defaults to 10000.
   */
  claimTimeout?: number
}

/** A failed request: an error status, or no answer at all. `url` as the client reported it. */
export type RequestFailure =
  | { type: 'response'; url: string | null; response: HttpResponseLike }
  | { type: 'network'; url: string | null }

/** `true`/`false`, or decided per page once the visit's answer is known. */
export type PreserveOption = boolean | ((page: { url: string }) => boolean)

/** The slice of Inertia's visit options the client uses (`@inertiajs/core` 3.11 names). */
export interface VisitOptions {
  method?: string
  data?: Record<string, unknown> | null
  preserveScroll?: PreserveOption
  preserveState?: PreserveOption
  /** Partial reload: only these props are fetched again. */
  only?: string[]
  onSuccess?: (page: unknown) => void
  /** Runs after every visit, also a failed or cancelled one. */
  onFinish?: () => void
}

/** What the client core needs from Inertia, so it is testable without a router. */
export interface InertiaBindings {
  onFlash(listener: (flash: Record<string, unknown>) => void): () => void
  /**
   * Fires with the page props after every navigation (the initial one too,
   * if subscribed before Inertia fires it) and every successful visit.
   */
  onPage(listener: (props: Record<string, unknown>, source: PageSource) => void): () => void
  /** Every response that goes through Inertia's http client, errors included. */
  onHttpResponse(listener: (res: HttpResponseLike) => void): () => void
  /**
   * A visit got an answer Inertia would show in its error dialog. Return
   * `false` to cancel the default. Requests made with `request()` never fire it.
   */
  onHttpException(listener: (res: HttpResponseLike) => boolean | void): () => void
  /**
   * A request through Inertia's http client failed (visits, `useHttp`, the
   * `http` helpers), except those made with `request()` and those claimed with
   * `claimRequestFailure()`. Cancellations are left out. Reported after the
   * request's own callbacks, once any `request()` calls in flight have settled.
   */
  onRequestFailure(listener: (failure: RequestFailure) => void): () => void
  visit(url: string, opts: VisitOptions): void
  /**
   * Changes the address bar without a request, through Inertia's
   * client-side visit (`router.push`, or `router.replace` with `replace`),
   * keeping props, state and scroll. Optional: without it the url is left
   * to `history.replaceState`.
   *
   * May return a promise that settles once the address is written or the
   * visit was dropped (Inertia's `onFinish`); the list page then takes the
   * address bar as its url again. Settling earlier, such as an `async`
   * function that only calls `router.push`, makes the list flash the old tab.
   */
  setUrl?(url: string, opts?: { replace?: boolean }): void | Promise<void>
  /**
   * `opts.signal` aborts the request (the inbox's timeout); bindings that
   * cannot abort may ignore it. `data` is a JSON body for `'post'` and `'delete'`.
   */
  request(
    method: 'get' | 'post' | 'delete',
    url: string,
    data?: Record<string, unknown>,
    headers?: Record<string, string>,
    opts?: { signal?: AbortSignal }
  ): Promise<HttpResponseLike>
}

type VisitMethod = 'get' | 'post' | 'put' | 'patch' | 'delete'

interface RawResponse {
  status: number
  headers: Record<string, string>
  data: unknown
}

interface PageLike {
  props: Record<string, unknown>
}

/** Inertia's cancelable events: `defaultPrevented` once a listener returned `false`. */
interface CancelableEvent<D> {
  detail: D
  defaultPrevented: boolean
}

/**
 * The slices of Inertia 3's `router` and `http` we use. Inertia's `.d.ts`
 * files use extensionless imports that NodeNext cannot follow (they degrade
 * to `any`), so we declare the shapes to keep the adapter type-checked.
 */
interface ClientVisitParams {
  url: string
  preserveScroll: boolean
  preserveState: boolean
  /** Called once the visit is over, also when dropped for a newer one. */
  onFinish: () => void
}

interface RouterLike {
  on(type: 'flash', cb: (event: { detail: { flash: unknown } }) => void): () => void
  // A callback returning `false` makes Inertia call preventDefault().
  on(
    type: 'httpException',
    cb: (event: CancelableEvent<{ response: RawResponse }>) => boolean | void
  ): () => void
  on(
    type: 'navigate' | 'success' | 'clientVisit',
    cb: (event: {
      detail: { page: PageLike; type?: string; cached?: boolean; visitId?: unknown }
    }) => void
  ): () => void
  on(
    type: 'before' | 'start' | 'finish',
    cb: (event: { detail: { visit: { id?: unknown; prefetch?: boolean } } }) => void
  ): () => void
  visit(
    url: string,
    options: {
      method: VisitMethod
      data?: Record<string, unknown>
      preserveScroll?: PreserveOption
      preserveState?: PreserveOption
      only?: string[]
      onSuccess?: (page: unknown) => void
      onFinish?: () => void
    }
  ): void
  push(params: ClientVisitParams): void
  replace(params: ClientVisitParams): void
}

interface HttpLike {
  getClient(): {
    request(config: {
      method: 'get' | 'post' | 'delete'
      url: string
      data?: unknown
      params?: Record<string, unknown>
      headers?: Record<string, unknown>
      signal?: AbortSignal
    }): Promise<RawResponse>
  }
  onResponse(handler: (response: RawResponse) => RawResponse | Promise<RawResponse>): () => void
  onError(handler: (error: unknown) => void | Promise<void>): () => void
}

/**
 * Lowercases header names (a custom client may not) and parses the body on
 * first read: every response, whole pages included, reaches the listeners,
 * and most only need the headers.
 */
function normalize(res: RawResponse): HttpResponseLike {
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(res.headers ?? {})) {
    headers[name.toLowerCase()] = value
  }
  let parsed = false
  let body: unknown
  return {
    status: res.status,
    headers,
    get data() {
      if (!parsed) {
        body = parseBody(res.data)
        parsed = true
      }
      return body
    },
  }
}

/** Inertia 3 hands the body over as text; non-JSON text is kept as is. */
function parseBody(data: unknown): unknown {
  if (typeof data !== 'string') return data ?? null
  if (data.trim() === '') return null
  try {
    return JSON.parse(data)
  } catch {
    return data
  }
}

/** Reads the response of Inertia's `HttpResponseError` by shape, as a second copy of the package would break `instanceof`. */
function responseOf(error: unknown): RawResponse | null {
  if (typeof error !== 'object' || error === null || !('response' in error)) return null
  const response = (error as { response: unknown }).response
  if (typeof response !== 'object' || response === null || !('status' in response)) return null
  return response as RawResponse
}

/** What a client error says about the request, or null for a cancellation or any other error. Checked by shape. */
function failureOf(error: unknown): RequestFailure | null {
  if (typeof error !== 'object' || error === null) return null
  const { code, url } = error as { code?: unknown; url?: unknown }
  if (code === 'ERR_CANCELLED') return null
  const where = typeof url === 'string' ? url : null
  const response = responseOf(error)
  if (response) return { type: 'response', url: where, response: normalize(response) }
  if (code === 'ERR_NETWORK') return { type: 'network', url: where }
  return null
}

/** Errors somebody else shows: the app's claims and those of `request()` calls. */
const claimed = new WeakSet<object>()

/**
 * Says the app shows this failure itself, so `errorToasts` raises no toast
 * for it; other failures still toast, at the same url too. Call it with the
 * error a visit or `useHttp` hands to `onNetworkError`, inside that callback:
 * after an `await` or in an effect, the toast may already be open.
 */
export function claimRequestFailure(error: unknown): void {
  if (typeof error === 'object' && error !== null) claimed.add(error)
}

/** Reports a listener's error instead of throwing, so it cannot break Inertia's pipeline. */
function safely(fn: () => void) {
  try {
    fn()
  } catch (error) {
    if (typeof globalThis.reportError === 'function') globalThis.reportError(error)
    else console.error(error)
  }
}

/**
 * Adapts Inertia 3's `router` and `http` to `InertiaBindings`. Safe during
 * SSR: nothing is touched until a method is called.
 *
 * Inertia 3 has no getter for the current page: the initial page arrives
 * through `navigate` after `createInertiaApp` mounts. Later subscribers must
 * read the initial props from the app (`usePage`).
 */
export function createInertiaBindings(
  inertiaRouter: typeof InertiaRouter,
  inertiaHttp: typeof InertiaHttp,
  options: BindingsOptions = {}
): InertiaBindings {
  const router = inertiaRouter as unknown as RouterLike
  const http = inertiaHttp as unknown as HttpLike
  const claimTimeout = options.claimTimeout ?? 10_000
  /** One promise per `request()` call in flight, resolved once it settled. */
  const inFlight = new Set<Promise<void>>()
  return {
    onFlash(listener) {
      return router.on('flash', (event) => {
        listener((event.detail.flash ?? {}) as Record<string, unknown>)
      })
    },

    onPage(listener) {
      // A visit fires `navigate` then `success` with the same page: report it once.
      let last: PageLike | null = null
      const emit = (page: PageLike, source: PageSource) => {
        if (page === last) return
        last = page
        listener(page.props, source)
      }
      const offNavigate = router.on('navigate', (event) => {
        // History and prefetched pages may be old.
        const { page, type, cached } = event.detail
        emit(page, type === 'history' ? 'history' : cached ? 'cached' : 'server')
      })
      // A visit answered from the prefetch cache fires `before` but never
      // `start`, and with `replace` no `navigate` either, so `success` is
      // where a cached page is told apart.
      const announced = new Set<unknown>()
      const started = new Set<unknown>()
      const forget = (id: unknown) => {
        announced.delete(id)
        started.delete(id)
      }
      const offBefore = router.on('before', (event) => {
        const visit = event.detail.visit
        if (visit.prefetch) return
        // A cancelled visit never reaches `success`: bound the set.
        if (announced.size >= 50) forget(announced.values().next().value)
        announced.add(visit.id)
      })
      const offStart = router.on('start', (event) => {
        if (announced.has(event.detail.visit.id)) started.add(event.detail.visit.id)
      })
      const offFinish = router.on('finish', (event) => forget(event.detail.visit.id))
      const offSuccess = router.on('success', (event) => {
        const id = event.detail.visitId
        const cached = announced.has(id) && !started.has(id)
        forget(id)
        emit(event.detail.page, cached ? 'cached' : 'server')
      })
      const offClient = router.on('clientVisit', (event) => emit(event.detail.page, 'client'))
      return () => {
        offNavigate()
        offSuccess()
        offClient()
        offBefore()
        offStart()
        offFinish()
      }
    },

    onHttpResponse(listener) {
      const offResponse = http.onResponse((response) => {
        safely(() => listener(normalize(response)))
        return response
      })
      // Inertia 3 sends error statuses to the error handlers; they can carry toasts too.
      const offError = http.onError((error) => {
        const response = responseOf(error)
        if (response) safely(() => listener(normalize(response)))
      })
      return () => {
        offResponse()
        offError()
      }
    },

    onHttpException(listener) {
      return router.on('httpException', (event) => {
        // Already handled by an earlier listener.
        if (event.defaultPrevented) return
        return listener(normalize(event.detail.response))
      })
    },

    onRequestFailure(listener) {
      let active = true
      const timers = new Set<ReturnType<typeof setTimeout>>()
      const report = (error: unknown, failure: RequestFailure) => {
        if (active && !claimed.has(error as object)) safely(() => listener(failure))
      }
      const off = http.onError((error) => {
        const failure = failureOf(error)
        if (!failure) return
        const calls = [...inFlight]
        // Inertia runs the error handlers, then rethrows the same error
        // object to `request()` or to the app's `onNetworkError`, all in
        // microtasks. The next task comes after them, claims included.
        // Not returned: Inertia awaits handlers, which would hold those
        // callbacks back.
        const nextTask = setTimeout(() => {
          timers.delete(nextTask)
          if (claimed.has(error as object)) return
          // With every call settled it cannot be one of ours.
          const pending = calls.filter((call) => inFlight.has(call))
          if (pending.length === 0) return report(error, failure)
          // An app handler that waits delays the rethrow, so one of ours may
          // not be claimed yet: wait for the calls to settle, bounded so a
          // hung request cannot hold a toast forever.
          let timer: ReturnType<typeof setTimeout> | undefined
          const bound = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, claimTimeout)
            timers.add(timer)
          })
          void Promise.race([Promise.all(pending), bound]).then(() => {
            clearTimeout(timer)
            timers.delete(timer!)
            report(error, failure)
          })
        }, 0)
        timers.add(nextTask)
      })
      return () => {
        active = false
        off()
        for (const timer of timers) clearTimeout(timer)
        timers.clear()
      }
    },

    visit(url, opts) {
      const { method, data, ...rest } = opts
      // Only options that were set, so Inertia's defaults apply to the rest.
      const extra = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))
      router.visit(url, {
        method: (method ?? 'get').toLowerCase() as VisitMethod,
        data: data ?? undefined,
        ...extra,
      })
    },

    setUrl(url, opts = {}) {
      // No request and the same props (the shared prop keeps its identity,
      // so the store ignores it). Inertia drops it if a newer visit
      // supersedes it, and calls `onFinish` either way.
      return new Promise<void>((resolve) => {
        const params = { url, preserveScroll: true, preserveState: true, onFinish: () => resolve() }
        if (opts.replace) router.replace(params)
        else router.push(params)
      })
    },

    async request(method, url, data, headers = {}, opts = {}) {
      // Inertia's client sends the XSRF cookie back as a header; fetch would not.
      const config = {
        method,
        url,
        headers: { Accept: 'application/json', ...headers },
        ...(method === 'get' ? { params: data } : { data }),
        ...(opts.signal ? { signal: opts.signal } : {}),
      }
      let settle!: () => void
      const settled = new Promise<void>((resolve) => (settle = resolve))
      inFlight.add(settled)
      try {
        return normalize(await http.getClient().request(config))
      } catch (error) {
        // Keep our errors out of onRequestFailure.
        claimRequestFailure(error)
        // An error status is an answer; network errors and cancellations propagate.
        const response = responseOf(error)
        if (response) return normalize(response)
        throw error
      } finally {
        // After the catch, so waiters see the claim.
        inFlight.delete(settled)
        settle()
      }
    },
  }
}
