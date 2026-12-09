// Push as a page without the push part sees it: off, with no store behind it.
import type { PushState, PushStore } from './push_store.js'

/** The state before anything is known, while the app sends no pushes, and on the server. */
export const INITIAL_PUSH: PushState = Object.freeze({
  available: false,
  supported: false,
  permission: 'default',
  subscribed: false,
  busy: false,
  reason: null,
  request: null,
  devices: null,
})

const done = () => Promise.resolve()
const nothing = () => {}

/** Push that is never available: no listeners, no requests. */
export const pushOff: PushStore = Object.freeze({
  subscribe: () => nothing,
  getSnapshot: () => INITIAL_PUSH,
  getServerSnapshot: () => INITIAL_PUSH,
  enable: done,
  disable: done,
  loadDevices: done,
  removeDevice: done,
  reset: nothing,
  hydrate: nothing,
  registration: () => Promise.resolve(undefined),
  destroy: nothing,
})
