import type { RealtimeAdapter } from '../../src/client/core/realtime.ts'
import type { RealtimeMessage } from '../../src/wire.ts'

/**
 * Records subscriptions; `emit` plays a message on a live channel. Like a
 * real transport, a subscription reports ready asynchronously (a microtask
 * later), unless `manualReady` leaves it to `ready(channel)`.
 */
export function fakeAdapter(opts: { manualReady?: boolean } = {}) {
  const live = new Map<string, (msg: RealtimeMessage) => void>()
  const pendingReady = new Map<string, () => void>()
  const reconnects = new Set<() => void>()
  const statuses = new Set<(up: boolean) => void>()
  const log: string[] = []
  const adapter: RealtimeAdapter & {
    log: string[]
    live: typeof live
    emit(channel: string, msg: unknown): void
    reconnect(): void
    ready(channel: string): void
    status(up: boolean): void
  } = {
    log,
    live,
    subscribe(channel, onMessage, onReady) {
      log.push(`+${channel}`)
      live.set(channel, onMessage)
      if (onReady) {
        if (opts.manualReady) pendingReady.set(channel, onReady)
        else queueMicrotask(onReady)
      }
      return () => {
        log.push(`-${channel}`)
        live.delete(channel)
        pendingReady.delete(channel)
      }
    },
    ready(channel) {
      const fn = pendingReady.get(channel)
      pendingReady.delete(channel)
      fn?.()
    },
    uid: () => 'uid-1',
    onReconnect(listener) {
      reconnects.add(listener)
      return () => {
        reconnects.delete(listener)
      }
    },
    onStatus(listener) {
      statuses.add(listener)
      return () => {
        statuses.delete(listener)
      }
    },
    status(up) {
      for (const fn of [...statuses]) fn(up)
    },
    emit(channel, msg) {
      live.get(channel)?.(msg as RealtimeMessage)
    },
    reconnect() {
      for (const fn of [...reconnects]) fn()
    },
  }
  return adapter
}
