import type { NotificationsPart } from '../core/parts.js'
import { connectRealtime, startPolling, type RealtimeAdapter } from '../core/realtime.js'

export interface RealtimePartOptions {
  /** Counts refresh interval in ms, also usable next to an adapter. Off by default (0, false, null). */
  poll?: number | false | null
  /**
   * Counts refresh interval in ms while the adapter reports its connection
   * down. Defaults to 30000; `false` turns it off. Not used when `poll` is on.
   */
  fallbackPoll?: number | false | null
}

const LOG_PREFIX = '[adonis-inertia-notifications]'

/**
 * Keeps the counts on the user's channel of `adapter` (`transmitAdapter()`
 * or any pub/sub client), with polling while it is down. Without an adapter
 * (`null`, `false`) only `poll` runs. Needs `counts`.
 */
export function realtime(
  adapter: RealtimeAdapter | null | false,
  options: RealtimePartOptions = {}
): NotificationsPart<'realtime'> {
  const fallback = options.fallbackPoll === undefined ? 30000 : options.fallbackPoll
  return {
    name: 'realtime',
    requires: ['counts'],
    options: { realtime: adapter, poll: options.poll, fallbackPoll: fallback },
    setup(ctx) {
      const counts = ctx.get('counts')
      const api = counts.api
      // Normalizes `false` too.
      const transport = adapter || null
      const disposers: Array<() => void> = []
      try {
        if (transport) {
          counts.setUid(() => transport.uid())
          // The prop was rendered before the subscription existed, so a message
          // in between is lost: refetch the counts once each subscription is confirmed.
          disposers.push(
            connectRealtime(api, transport, { onLive: () => void api.refresh({ list: false }) })
          )
          disposers.push(() => counts.setUid(() => null))
        }

        // 0, false, null and unset mean off, so `poll: condition && 5000` works.
        // NaN is not among them: it reaches startPolling and throws.
        const poll = options.poll
        const polling = poll !== undefined && poll !== null && poll !== false && poll !== 0
        if (polling) disposers.push(startPolling(api, poll))

        // Same rules as `poll`, validated here so it does not fail mid-outage.
        const fallbackOn = fallback !== null && fallback !== false && fallback !== 0
        if (fallbackOn && !(fallback > 0)) {
          throw new RangeError(`${LOG_PREFIX} fallbackPoll must be a positive number`)
        }
        if (transport?.onStatus && !polling && fallbackOn) {
          let stop: (() => void) | null = null
          disposers.push(
            transport.onStatus((up) => {
              stop?.()
              stop = up ? null : startPolling(api, fallback)
            })
          )
          disposers.push(() => stop?.())
        }
      } catch (error) {
        for (const dispose of disposers.splice(0)) dispose()
        throw error
      }

      return {
        api: {
          subscribe: (channel, onMessage) =>
            transport ? transport.subscribe(channel, onMessage) : () => {},
        },
        destroy() {
          for (const dispose of disposers.splice(0)) dispose()
        },
      }
    },
  }
}
