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

/**
 * What an inbox push was built from: its row, and the title as the message
 * gave it (a translation key or a literal, with its values), before the
 * translation and `push.preview` made the title sent.
 */
export type PushSource = {
  /** The row's id (`notification.data.id`). */
  id: string
  type: string
  category: string | null
  /** The title as the message gave it: a translation key, or a literal. */
  title: string
  /** Its values, as the message gave them. */
  titleValues: Record<string, unknown>
  /** The title formatted with its values (and actors), not translated. */
  untranslatedTitle: string
}

/** One push the fake recorded: what the sender would have sent to one device. */
export type RecordedPush = {
  /** The device's owner (a person: devices are in no tenant). */
  owner: { type: string; id: string }
  /** The device's id (`PushDevice.id`). */
  subscription: string
  /** The payload as the sender built it for this device, before encryption. */
  payload: PushPayload
  /**
   * What the push was built from, for a push of an inbox row; `null` for a
   * payload sent as is (`inbox.push.send()`, the test push).
   */
  source: PushSource | null
}

/**
 * What `inbox.push[PUSH_FAKE]` takes: a recorder installs the fake, `null`
 * removes it.
 *
 * @internal
 */
export type PushFakeHook = (record: ((push: RecordedPush) => void) | null) => void
