// The browser reconnects an event stream after a network error, but not after
// an HTTP error: a 502 or 503 from a proxy during a deploy closes it for good,
// and Transmit never opens another one.

type Listener = EventListenerOrEventListenerObject

/** Options of `reconnectingEventSource`. */
export interface ReconnectingEventSourceOptions {
  /**
   * Waits before each new attempt, in ms; the last one repeats. Each wait is
   * shortened at random by up to half, so the tabs do not all come back at
   * once. Default `[1000, 2000, 5000, 10000, 30000]`.
   */
  delays?: readonly number[]
}

/** Internal: what tests replace. */
export interface ReopeningDeps {
  open(url: string | URL, init: { withCredentials: boolean }): EventSource
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(timer: unknown): void
  random(): number
}

const DELAYS = [1000, 2000, 5000, 10000, 30000]

/**
 * An `eventSourceFactory` for `@adonisjs/transmit-client` that opens the
 * stream again when the server or a proxy closed it with an HTTP error, such
 * as a 502 during a deploy. Transmit then subscribes its channels again, as
 * after a network error. Pair it with `maxReconnectAttempts:
 * Number.POSITIVE_INFINITY`: once Transmit gives up, the stream stays closed.
 */
export function reconnectingEventSource(
  options: ReconnectingEventSourceOptions = {}
): (url: string | URL, init: { withCredentials: boolean }) => EventSource {
  return reopening(options, {
    open: (url, init) => new EventSource(url, init),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    random: Math.random,
  })
}

/** Internal: `reconnectingEventSource` with its dependencies given. */
export function reopening(
  options: ReconnectingEventSourceOptions,
  deps: ReopeningDeps
): (url: string | URL, init: { withCredentials: boolean }) => EventSource {
  const delays = options.delays?.length ? options.delays : DELAYS
  return (url, init) => new ReopeningSource(url, init, delays, deps) as unknown as EventSource
}

class ReopeningSource {
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSED = 2
  #source: EventSource
  #listeners: [type: string, listener: Listener][] = []
  #attempts = 0
  #timer: unknown = null
  #closed = false

  constructor(
    readonly url: string | URL,
    private readonly init: { withCredentials: boolean },
    private readonly delays: readonly number[],
    private readonly deps: ReopeningDeps
  ) {
    this.#source = this.#open()
  }

  get withCredentials() {
    return this.init.withCredentials
  }

  /** Between two streams it reads as connecting: another attempt is coming. */
  get readyState() {
    if (this.#closed) return this.CLOSED
    return this.#timer === null ? this.#source.readyState : this.CONNECTING
  }

  addEventListener(type: string, listener: Listener) {
    this.#listeners.push([type, listener])
    this.#source.addEventListener(type, listener)
  }

  removeEventListener(type: string, listener: Listener) {
    this.#listeners = this.#listeners.filter(([t, l]) => t !== type || l !== listener)
    this.#source.removeEventListener(type, listener)
  }

  close() {
    this.#closed = true
    if (this.#timer !== null) this.deps.clearTimer(this.#timer)
    this.#timer = null
    this.#source.close()
  }

  #open(): EventSource {
    const source = this.deps.open(this.url, this.init)
    // Before the app's listeners, so they already see the attempt planned.
    source.addEventListener('open', () => {
      this.#attempts = 0
    })
    source.addEventListener('error', () => {
      if (source.readyState === this.CLOSED && !this.#closed) this.#reopenLater()
    })
    for (const [type, listener] of this.#listeners) source.addEventListener(type, listener)
    return source
  }

  #reopenLater() {
    if (this.#timer !== null) return
    const delay = this.delays[Math.min(this.#attempts++, this.delays.length - 1)]
    this.#timer = this.deps.setTimer(
      () => {
        this.#timer = null
        if (!this.#closed) this.#source = this.#open()
      },
      delay * (0.5 + this.deps.random() / 2)
    )
  }
}
