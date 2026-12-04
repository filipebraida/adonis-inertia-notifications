import { errorIds } from '../digests/hold.js'

/** Writes one log line; never throws. */
export type GuardReport = (
  level: 'warn' | 'error',
  fields: Record<string, unknown>,
  text: string
) => void

/** Marks an `if` already wrapped, so a class is guarded once. */
const GUARDED = Symbol('adonis-inertia-notifications.guardedIf')

/**
 * Guards the `deliverBy.<channel>.if` of a class the package sends or
 * rules (Task 13 (c)). Facteur calls `if` without awaiting it: a Promise
 * counts as "send", and a rejected one would be left unhandled, which ends
 * a Node process. The answer is handed on unchanged (Facteur's behaviour
 * stays), but a Promise is said once per class and channel, and its
 * rejection is caught and logged with identifiers only.
 */
export function guardAsyncIfs(notificationClass: object, report: GuardReport): void {
  const options = (notificationClass as { options?: { deliverBy?: unknown } }).options
  const deliverBy = options?.deliverBy
  if (deliverBy === null || typeof deliverBy !== 'object') return
  const notification = (notificationClass as { name?: unknown }).name
  for (const [channel, rule] of Object.entries(deliverBy as Record<string, unknown>)) {
    if (rule === null || typeof rule !== 'object') continue
    const ask = (rule as { if?: unknown }).if
    if (typeof ask !== 'function' || (ask as { [GUARDED]?: true })[GUARDED]) continue
    let said = false
    const guarded = function (this: unknown, ...args: unknown[]) {
      const answer: unknown = ask.apply(this, args)
      if (
        answer !== null &&
        typeof answer === 'object' &&
        typeof (answer as PromiseLike<unknown>).then === 'function'
      ) {
        if (!said) {
          said = true
          report(
            'warn',
            { notification, channel },
            `adonis-inertia-notifications: deliverBy.${channel}.if returned a Promise; Facteur does not await it, so the channel is always sent. Make it synchronous`
          )
        }
        ;(answer as PromiseLike<unknown>).then(undefined, (error: unknown) =>
          report(
            'error',
            { notification, channel, err: errorIds(error) },
            `adonis-inertia-notifications: deliverBy.${channel}.if rejected; Facteur does not await it, so the channel was sent`
          )
        )
      }
      return answer
    }
    Object.defineProperty(guarded, GUARDED, { value: true })
    try {
      ;(rule as { if: unknown }).if = guarded
    } catch {
      // A frozen options object: left as the app wrote it.
    }
  }
}
