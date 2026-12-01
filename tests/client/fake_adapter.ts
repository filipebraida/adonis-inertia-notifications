import type { RealtimeAdapter } from '../../src/client/core/realtime.ts'
import type { RealtimeMessage } from '../../src/wire.ts'

/** Records subscriptions; `emit` plays a message on a live channel. */
export function fakeAdapter() {
  const live = new Map<string, (msg: RealtimeMessage) => void>()
  const reconnects = new Set<() => void>()
  const log: string[] = []
  const adapter: RealtimeAdapter & {
    log: string[]
    live: typeof live
    emit(channel: string, msg: unknown): void
    reconnect(): void
  } = {
    log,
    live,
    subscribe(channel, onMessage) {
      log.push(`+${channel}`)
      live.set(channel, onMessage)
      return () => {
        log.push(`-${channel}`)
        live.delete(channel)
      }
    },
    uid: () => 'uid-1',
    onReconnect(listener) {
      reconnects.add(listener)
      return () => {
        reconnects.delete(listener)
      }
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
