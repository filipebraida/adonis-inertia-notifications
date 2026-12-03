/**
 * In-memory Web Locks (`navigator.locks`), shared by the "tabs" of a test
 * the way one browser shares them. Exclusive locks only, as the alerts'
 * election uses them. Like the real API: a request is granted
 * asynchronously, in order; the lock is held until the callback's promise
 * settles; `signal` withdraws a request still waiting (its promise rejects
 * with an AbortError); `steal` takes the lock at once, ahead of the queue,
 * and the previous holder's request rejects with an AbortError while its
 * callback keeps running. `query()` reports what is held and waiting.
 */
export class FakeLockManager {
  #held = new Map<string, Grant>()
  #pending: Grant[] = []

  request(
    name: string,
    options: { steal?: boolean; signal?: AbortSignal },
    callback: (lock: { name: string }) => unknown
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const grant: Grant = { name, callback, resolve, reject, done: false }
      if (options.signal?.aborted) {
        reject(abortError())
        return
      }
      if (options.steal) {
        const holder = this.#held.get(name)
        if (holder) {
          holder.done = true
          holder.reject(abortError())
        }
        this.#held.delete(name)
        this.#grant(grant)
        return
      }
      options.signal?.addEventListener('abort', () => {
        const index = this.#pending.indexOf(grant)
        if (index === -1) return
        this.#pending.splice(index, 1)
        reject(abortError())
      })
      this.#pending.push(grant)
      queueMicrotask(() => this.#next(name))
    })
  }

  query() {
    return Promise.resolve({
      held: [...this.#held.values()].map(({ name }) => ({ name })),
      pending: this.#pending.map(({ name }) => ({ name })),
    })
  }

  /** The number of requests held and waiting for `name`. */
  count(name: string) {
    return {
      held: this.#held.has(name) ? 1 : 0,
      pending: this.#pending.filter((grant) => grant.name === name).length,
    }
  }

  #next(name: string) {
    if (this.#held.has(name)) return
    const index = this.#pending.findIndex((grant) => grant.name === name)
    if (index === -1) return
    const [grant] = this.#pending.splice(index, 1)
    this.#grant(grant)
  }

  #grant(grant: Grant) {
    this.#held.set(grant.name, grant)
    queueMicrotask(() => {
      let result: unknown
      try {
        result = grant.callback({ name: grant.name })
      } catch (error) {
        result = Promise.reject(error)
      }
      Promise.resolve(result).then(
        (value) => this.#release(grant, () => grant.resolve(value)),
        (error) => this.#release(grant, () => grant.reject(error))
      )
    })
  }

  #release(grant: Grant, settle: () => void) {
    // A stolen lock was already rejected and is not this grant's to free.
    if (grant.done) return
    grant.done = true
    if (this.#held.get(grant.name) === grant) this.#held.delete(grant.name)
    settle()
    this.#next(grant.name)
  }
}

interface Grant {
  name: string
  callback: (lock: { name: string }) => unknown
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
  done: boolean
}

function abortError() {
  return new DOMException('The request was aborted.', 'AbortError')
}
