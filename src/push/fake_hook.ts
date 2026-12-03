import type { PushPayload } from '../wire.js'

/**
 * The key of `inbox.push`'s hook for `fakePush()` of `./testing`: it
 * records each push instead of sending it. A registered symbol, so the
 * testing entry and the app's manager agree even from two copies of the
 * package. Not part of the manager's API.
 *
 * @internal
 */
export const PUSH_FAKE: unique symbol = Symbol.for('adonis-inertia-notifications.pushFake')

/** One push the fake recorded: what the sender would have sent to one device. */
export type RecordedPush = {
  /** The device's owner (a person: devices are in no tenant). */
  owner: { type: string; id: string }
  /** The device's id (`PushDevice.id`). */
  subscription: string
  /** The payload as the sender built it for this device, before encryption. */
  payload: PushPayload
}

/**
 * What `inbox.push[PUSH_FAKE]` takes: a recorder installs the fake, `null`
 * removes it.
 *
 * @internal
 */
export type PushFakeHook = (record: ((push: RecordedPush) => void) | null) => void
