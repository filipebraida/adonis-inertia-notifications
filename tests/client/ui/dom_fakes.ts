// Fakes for the DOM controllers' specs: an IntersectionObserver a test
// reports by hand, animation frames it runs by hand, and a count of the
// window listeners a controller leaves behind.

/** An IntersectionObserver whose entries a test reports by hand. */
export function fakeIntersection() {
  const instances: FakeObserver[] = []
  class FakeObserver {
    observed = new Set<Element>()
    disconnected = false
    constructor(
      public callback: IntersectionObserverCallback,
      public options: IntersectionObserverInit = {}
    ) {
      instances.push(this)
    }
    observe(el: Element) {
      this.disconnected = false
      this.observed.add(el)
    }
    unobserve(el: Element) {
      this.observed.delete(el)
    }
    disconnect() {
      this.disconnected = true
      this.observed.clear()
    }
    takeRecords() {
      return []
    }
    report(el: Element, entry: Partial<IntersectionObserverEntry>) {
      if (!this.observed.has(el)) return
      this.callback(
        [
          {
            target: el,
            isIntersecting: false,
            rootBounds: null,
            ...entry,
          } as IntersectionObserverEntry,
        ],
        this as unknown as IntersectionObserver
      )
    }
  }
  const real = Object.getOwnPropertyDescriptor(globalThis, 'IntersectionObserver')
  Object.defineProperty(globalThis, 'IntersectionObserver', {
    configurable: true,
    writable: true,
    value: FakeObserver,
  })
  return {
    instances,
    /** Observers still watching something. */
    live: () => instances.filter((o) => !o.disconnected && o.observed.size > 0),
    restore() {
      if (real) Object.defineProperty(globalThis, 'IntersectionObserver', real)
      else Reflect.deleteProperty(globalThis, 'IntersectionObserver')
    },
  }
}

/** Animation frames run by hand. */
export function fakeFrames() {
  const real = {
    request: globalThis.requestAnimationFrame,
    cancel: globalThis.cancelAnimationFrame,
  }
  const frames = new Map<number, FrameRequestCallback>()
  let next = 1
  globalThis.requestAnimationFrame = ((fn: FrameRequestCallback) => {
    const id = next++
    frames.set(id, fn)
    return id
  }) as typeof requestAnimationFrame
  globalThis.cancelAnimationFrame = ((id: number) => void frames.delete(id)) as never
  return {
    pending: () => frames.size,
    run() {
      const due = [...frames.values()]
      frames.clear()
      due.forEach((fn) => fn(0))
    },
    restore() {
      globalThis.requestAnimationFrame = real.request
      globalThis.cancelAnimationFrame = real.cancel
    },
  }
}

/** Counts the listeners added to `target` and not removed, by event type. */
export function listenerCount(target: EventTarget) {
  const add = target.addEventListener
  const remove = target.removeEventListener
  const own = Object.hasOwn(target, 'addEventListener')
  const capture = (options?: boolean | EventListenerOptions) =>
    typeof options === 'boolean' ? options : (options?.capture ?? false)
  // [type, listener, capture] of each live listener, removed by match.
  const entries: Array<[string, unknown, boolean]> = []
  target.addEventListener = function (type, listener, options) {
    entries.push([type, listener, capture(options)])
    return add.call(this, type, listener, options)
  }
  target.removeEventListener = function (type, listener, options) {
    const at = entries.findIndex(
      ([t, l, c]) => t === type && l === listener && c === capture(options)
    )
    if (at >= 0) entries.splice(at, 1)
    return remove.call(this, type, listener, options)
  }
  return {
    count: (type?: string) => entries.filter(([t]) => type === undefined || t === type).length,
    restore() {
      if (own) {
        target.addEventListener = add
        target.removeEventListener = remove
      } else {
        Reflect.deleteProperty(target, 'addEventListener')
        Reflect.deleteProperty(target, 'removeEventListener')
      }
    },
  }
}
