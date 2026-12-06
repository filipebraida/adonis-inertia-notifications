import type { PushPayload } from '../wire.js'

/**
 * The key of `inbox.push`'s hook for `fakePush()` of `./testing`. A registered symbol, so the
 * testing entry and the app's manager agree even from two copies of the package.
 *
 * @internal
 */
export const PUSH_FAKE: unique symbol = Symbol.for('adonis-inertia-notifications.pushFake')

/** What an inbox push was built from: its row, and the title as the message gave it, before translation and `push.preview`. */
export type PushSource = {
  id: string
  type: string
  category: string | null
  title: string
  titleValues: Record<string, unknown>
  untranslatedTitle: string
}

export type RecordedPush = {
  owner: { type: string; id: string }
  subscription: string
  payload: PushPayload
  source: PushSource | null
}

/**
 * What `inbox.push[PUSH_FAKE]` takes: a recorder installs the fake, `null` removes it.
 *
 * @internal
 */
export type PushFakeHook = (record: ((push: RecordedPush) => void) | null) => void
