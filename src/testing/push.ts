// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.: the push
// fake and its assertions (`src/Testing/PushFake.php`, `Push::fake()` in
// `src/Push.php`, and `fakePush`, `createPushSubscription`, `assertPushed`,
// `assertNotPushed`, `assertNothingPushed` in
// `src/Testing/InteractsWithNotificationCenter.php`).
import { createECDH, randomBytes, randomUUID } from 'node:crypto'

import {
  PUSH_FAKE,
  type PushFakeHook,
  type PushSource,
  type RecordedPush,
} from '../push/fake_hook.js'
import type { PushManager } from '../push/push_manager.js'
import type { NotifiableRef, ResolvedInboxConfig } from '../types.js'
import type { PushPayload } from '../wire.js'
import type { ToastAssert } from './toasts.js'

export type { PushSource, RecordedPush }

/**
 * The part of the manager the push helpers use: any `InboxManager` fits,
 * such as the app's `adonis-inertia-notifications/services/main`. It is
 * passed in, not resolved here, so this entry imports no AdonisJS module.
 */
export type PushTestManager = {
  config: Pick<ResolvedInboxConfig, 'push'>
  push: Pick<PushManager, 'subscribe' | 'settled' | 'hasDevices'>
}

/** What `fakePush()` returns. */
export interface PushFake {
  /**
   * Every push recorded so far, oldest first: one per device it went to.
   * A push is recorded once dispatched, so await `inbox.push.settled()`
   * before reading it (the assertion helpers do).
   */
  recorded(): RecordedPush[]
  /**
   * Waits for the pushes in flight, then sends for real again (and turns
   * push off again when the fake turned it on). What was recorded stays.
   * Another `fakePush()` is valid once it resolved; calling it again does
   * nothing.
   */
  restore(): Promise<void>
}

/** What the fake's assertions read beside the recorded pushes. */
const managers = new WeakMap<PushFake, PushTestManager>()

/**
 * Replaces the sending of pushes with a recorder, and returns it. Each push
 * that would go to a device is recorded with the device's owner, its id and
 * the payload as it would be sent: the real sender's rules still apply to
 * each device (an expired one is removed; one on a host off `push.hosts`,
 * of another VAPID key or without a base for its link is skipped), only
 * the request is not made. While it is installed a push runs at once, not
 * through `push.dispatch`.
 *
 * A push is recorded when it is dispatched, that is after its send's
 * transaction committed: under a test suite's global transaction, a send
 * made in a transaction of its own is not pushed (nor recorded) until the
 * global transaction commits, which it does not in that test (rolled back
 * after it). One that commits (`db.commitGlobalTransaction()`) pushes it
 * then.
 *
 * Each record also says what the push was built from (`source`: the row's
 * id, type and category, and the title as the message gave it, with its
 * values), so a test can match the message's title whatever
 * `push.preview` or the translation made of the title sent.
 *
 * With a `push` block whose keys and subject are unset (a test environment
 * without `VAPID_*`), it turns the sending on with a key pair generated
 * once per process and the block's other options. Throws while the config
 * has no `push` block, and while another fake is installed on the same
 * inbox (await its `restore()` first).
 *
 *   const fake = fakePush(inbox)
 *   // ... send, then
 *   await assertPushed(assert, fake, target, 'Invoice paid')
 *   await fake.restore()
 */
export function fakePush(inbox: PushTestManager): PushFake {
  const pushes: RecordedPush[] = []
  const hook = hookOf(inbox)
  hook((push) => pushes.push(push))
  let restored: Promise<void> | null = null
  const fake: PushFake = {
    recorded: () => pushes.map((push) => structuredClone(push)),
    restore() {
      // Once: a later call must not remove a fake installed since.
      restored ??= inbox.push.settled().then(() => hook(null))
      return restored
    },
  }
  managers.set(fake, inbox)
  return fake
}

function hookOf(inbox: PushTestManager): PushFakeHook {
  const hook = (inbox.push as unknown as Record<symbol, unknown>)[PUSH_FAKE]
  if (typeof hook !== 'function') {
    throw new TypeError(
      'fakePush() needs the inbox manager of this package (adonis-inertia-notifications/services/main)'
    )
  }
  return (record) => (hook as PushFakeHook).call(inbox.push, record)
}

/** What `createPushSubscription()` stored, with the keys of its browser. */
export type PushTestDevice = {
  /** The device's id (`PushDevice.id`, `RecordedPush.subscription`). */
  id: string
  endpoint: string
  /** The browser's public key and auth secret, as the browser sent them (URL-safe base64). */
  keys: { p256dh: string; auth: string }
  /**
   * The browser's private key (a P-256 scalar, URL-safe base64): with
   * `keys.auth`, what decrypts a push really sent to `endpoint` (RFC 8291),
   * for a test that sends to a push service of its own.
   */
  privateKey: string
}

/** What `createPushSubscription()` may set. */
export type PushTestDeviceOptions = {
  /**
   * Defaults to `https://fcm.googleapis.com/fcm/send/<random>` when
   * `push.hosts` allows it, else a random path on the first host it allows.
   */
  endpoint?: string
  /** The user agent the device list reads the browser and system from. Defaults to none. */
  userAgent?: string | null
  /** The origin the browser subscribed from, the base of its links without `push.url`. Defaults to `http://localhost`. */
  origin?: string | null
  /** When the subscription expires, in ms since the epoch. Defaults to never. */
  expirationTime?: number | null
}

/**
 * Stores a device of the target's person, as `POST /push/subscribe` does,
 * with a key pair generated for it, and returns it with that pair. Call
 * `fakePush()` first when the test environment has no VAPID keys: the
 * device is stored with the public key push runs with. Throws while push
 * is off.
 */
export async function createPushSubscription(
  inbox: PushTestManager,
  target: NotifiableRef,
  overrides: PushTestDeviceOptions = {}
): Promise<PushTestDevice> {
  const browser = createECDH('prime256v1')
  browser.generateKeys()
  const keys = {
    p256dh: browser.getPublicKey().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  }
  const endpoint = overrides.endpoint ?? defaultEndpoint(inbox.config.push?.hosts ?? [])
  const stored = await inbox.push.subscribe(
    target,
    { endpoint, expirationTime: overrides.expirationTime ?? null, keys },
    {
      origin: overrides.origin === undefined ? 'http://localhost' : overrides.origin,
      userAgent: overrides.userAgent ?? null,
      previous: null,
    }
  )
  if (stored === null) {
    throw new Error('createPushSubscription(): the device was moved or removed while it was stored')
  }
  return {
    id: stored.id,
    endpoint,
    keys,
    // Node drops leading zero bytes of the scalar: put them back (32 bytes).
    privateKey: Buffer.concat([Buffer.alloc(32), browser.getPrivateKey()])
      .subarray(-32)
      .toString('base64url'),
  }
}

/** A random endpoint on a host `push.hosts` allows, Chrome's when it may. */
function defaultEndpoint(hosts: string[]): string {
  const path = `/fcm/send/${randomUUID()}`
  if (hosts.includes('fcm.googleapis.com')) return `https://fcm.googleapis.com${path}`
  const host = hosts.find((one) => !one.startsWith('*.')) ?? hosts[0]
  // No host (push off): `subscribe()` throws, saying so.
  if (host === undefined) return `https://fcm.googleapis.com${path}`
  return `https://${host.startsWith('*.') ? `web.${host.slice(2)}` : host}${path}`
}

/**
 * A title, or a test of the push's notification (and the whole record,
 * with `source`). A title matches the title sent, the message's title as
 * it gave it (a translation key or a literal) or that title formatted with
 * its values, untranslated.
 */
export type PushMatcher =
  string | ((notification: PushPayload['notification'], push: RecordedPush) => boolean)

function fail(assert: ToastAssert, message: string): never {
  assert.fail(message)
  // `assert.fail` of @japa/assert throws; a plain object might not.
  throw new Error(message)
}

function managerOf(fake: PushFake): PushTestManager {
  const inbox = managers.get(fake)
  if (!inbox) throw new TypeError('Pass the fake fakePush() returned')
  return inbox
}

/** The pushes recorded once every push dispatched so far is done. */
async function settledPushes(fake: PushFake): Promise<RecordedPush[]> {
  await managerOf(fake).push.settled()
  return fake.recorded()
}

const ownerText = (owner: { type: string; id: string }) => `${owner.type}:${owner.id}`

/** Devices are a person's: a target's tenant does not narrow them. */
const ownedBy = (target: NotifiableRef) => (push: RecordedPush) =>
  push.owner.type === target.type && push.owner.id === String(target.id)

const describe = (matcher: PushMatcher) =>
  typeof matcher === 'string' ? `push "${matcher}"` : 'push matching the predicate'

const matches = (matcher: PushMatcher) => (push: RecordedPush) =>
  typeof matcher === 'string'
    ? push.payload.notification.title === matcher ||
      push.source?.title === matcher ||
      push.source?.untranslatedTitle === matcher
    : matcher(push.payload.notification, push) === true

/**
 * A push's title in a message: the title sent, after the message's title
 * when they differ (`"invoices.paid" sent as "Fatura INV-7 paga"`).
 */
function titleOf(push: RecordedPush): string {
  const sent = JSON.stringify(push.payload.notification.title)
  const given = push.source?.title
  return given === undefined || given === push.payload.notification.title
    ? sent
    : `${JSON.stringify(given)} sent as ${sent}`
}

/** `"A", "B"`: the titles, each once, in the order first pushed. */
function titles(pushes: RecordedPush[]): string {
  return [...new Set(pushes.map(titleOf))].join(', ')
}

/** `"A" to users:1, "B" to users:2`: each title and owner, once. */
function titlesAndOwners(pushes: RecordedPush[]): string {
  const seen = new Set(pushes.map((push) => `${titleOf(push)} to ${ownerText(push.owner)}`))
  return [...seen].join(', ')
}

/**
 * Whether the manager's database holds a global transaction (Lucid's
 * `withGlobalTransaction()`), read loosely: only to explain a failure.
 */
function inGlobalTransaction(inbox: PushTestManager): boolean {
  try {
    const db = (inbox as unknown as { db?: { connectionGlobalTransactions?: unknown } }).db
    const open = db?.connectionGlobalTransactions
    return open instanceof Map && open.size > 0
  } catch {
    return false
  }
}

/**
 * Fails unless a push to the target's person matches: a title (the title
 * sent, the message's title as it gave it, or that title formatted with
 * its values, untranslated), or the predicate given the payload's
 * `notification` (`title`, `body`, `navigate`, `tag`, `data`...) and the
 * whole record (with `source`). Waits for the pushes in flight first. The
 * message says what was pushed instead.
 *
 *   await assertPushed(assert, fake, target, 'Invoice paid')
 */
export async function assertPushed(
  assert: ToastAssert,
  fake: PushFake,
  target: NotifiableRef,
  titleOrPredicate: PushMatcher
): Promise<void> {
  const inbox = managerOf(fake)
  const all = await settledPushes(fake)
  const mine = all.filter(ownedBy(target))
  if (mine.some(matches(titleOrPredicate))) return
  const who = ownerText({ type: target.type, id: String(target.id) })
  const expected = `Expected a ${describe(titleOrPredicate)} to ${who}`
  const others = all.length === 0 ? 'nothing' : titlesAndOwners(all)
  const waiting = inGlobalTransaction(inbox)
    ? ' (a global transaction is open: a send made in a transaction of its own is pushed only once the outermost transaction commits)'
    : ''
  if (mine.length > 0) {
    fail(assert, `${expected}, but it was not pushed${waiting}. Pushed to ${who}: ${titles(mine)}`)
  }
  if (!(await inbox.push.hasDevices(target))) {
    fail(
      assert,
      `${expected}, but ${who} has no device that receives pushes (store one with createPushSubscription()). Pushed: ${others}`
    )
  }
  fail(assert, `${expected}, but nothing was pushed to ${who}${waiting}. Pushed: ${others}`)
}

/**
 * Fails if a push to the target's person matches (see `assertPushed`).
 * Waits for the pushes in flight first. Under a global transaction, a
 * send made in a transaction of its own is not pushed during the test, so
 * this passes for it whatever the rules say.
 */
export async function assertNotPushed(
  assert: ToastAssert,
  fake: PushFake,
  target: NotifiableRef,
  titleOrPredicate: PushMatcher
): Promise<void> {
  const all = await settledPushes(fake)
  const found = all.filter(ownedBy(target)).filter(matches(titleOrPredicate))
  if (found.length === 0) return
  const who = ownerText({ type: target.type, id: String(target.id) })
  const devices = new Set(found.map((push) => push.subscription)).size
  fail(
    assert,
    `Expected no ${describe(titleOrPredicate)} to ${who}, but it was pushed: ${titles(found)} to ${devices} ${devices === 1 ? 'device' : 'devices'}`
  )
}

/** Fails if anything was pushed to anyone. Waits for the pushes in flight first. */
export async function assertNothingPushed(assert: ToastAssert, fake: PushFake): Promise<void> {
  const all = await settledPushes(fake)
  if (all.length === 0) return
  fail(
    assert,
    `Expected nothing to be pushed, but ${all.length} ${all.length === 1 ? 'push was' : 'pushes were'}: ${titlesAndOwners(all)}`
  )
}
