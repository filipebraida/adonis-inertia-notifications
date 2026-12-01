/**
 * In-memory BroadcastChannel. happy-dom's one clashes with Node's own
 * (Node rejects happy-dom's MessageEvent), so tests inject this instead.
 * Like the real one, a message reaches every other open instance with the
 * same name, never the sender, and asynchronously.
 */
export class FakeBroadcastChannel {
  static instances = new Set<FakeBroadcastChannel>()
  static posted: Array<{ name: string; data: unknown }> = []

  static reset() {
    FakeBroadcastChannel.instances.clear()
    FakeBroadcastChannel.posted = []
  }

  onmessage: ((event: { data: unknown }) => void) | null = null
  closed = false

  constructor(readonly name: string) {
    FakeBroadcastChannel.instances.add(this)
  }

  postMessage(data: unknown) {
    if (this.closed) throw new Error('BroadcastChannel is closed')
    FakeBroadcastChannel.posted.push({ name: this.name, data })
    // Structured clone, as the real channel does.
    const copy = structuredClone(data)
    for (const other of FakeBroadcastChannel.instances) {
      if (other === this || other.name !== this.name) continue
      queueMicrotask(() => {
        if (!other.closed) other.onmessage?.({ data: copy })
      })
    }
  }

  close() {
    this.closed = true
    FakeBroadcastChannel.instances.delete(this)
  }
}
