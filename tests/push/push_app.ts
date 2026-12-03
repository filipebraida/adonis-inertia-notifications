// An app with web push on, its devices and a fake push service, for the
// sender's and the delivery's tests. Every request the sender makes goes
// through the test seam (`useFetch`, reached only through the package's
// internal test hooks): it checks the host is one of the test's own
// (`*.push.invalid`, which never resolves), rewrites only the URL to the
// fake service on 127.0.0.1, and calls Node's own `fetch` (undici, kept
// before happy-dom replaced the global) with the sender's init unchanged:
// its redirect mode, headers, body and deadline are what runs. The one
// adaptation: happy-dom also replaced the global `AbortSignal`, which
// undici refuses, so the sender's signal is mirrored onto a Node one
// (aborted when it aborts, with its reason).
import { v7 } from 'uuid'

import { nodeFetch, NodeAbortController } from '../node_fetch.js'

import { INBOX_TEST_HOOKS } from '../../src/inbox/internal.js'
import { sqlDateTime } from '../../src/inbox/inbox_query.js'
import { generateVapidKeys } from '../../src/push/keys.js'
import { endpointHash } from '../../src/push/push_manager.js'
import type { InboxConfig, InboxPushConfig, NotifiableRef } from '../../src/types.js'
import { setupApp, teardownApp } from '../helpers.js'
import { fakePushService, newBrowser, pushJson, type BrowserKeys } from './web_push.js'

export const SUBJECT = 'mailto:ops@acme.test'
export const ORIGIN = 'https://app.acme.test'
/** The push services of the tests: `.invalid` never resolves, should a request escape. */
export const HOSTS = ['fcm.push.invalid', '*.push.invalid']

export type Device = { id: string; endpoint: string; browser: BrowserKeys }

type Answer = Parameters<typeof fakePushService>[0]

export async function pushApp(
  opts: {
    inbox?: InboxConfig
    push?: Partial<InboxPushConfig>
    answer?: Answer
  } = {}
) {
  const keys = generateVapidKeys()
  const { app, db } = await setupApp({
    inbox: {
      ...opts.inbox,
      push: { ...keys, subject: SUBJECT, hosts: HOSTS, ...opts.push },
    },
  })
  const manager = await app.container.make('inbox.manager')
  const service = await fakePushService(opts.answer)
  const fetched: Array<{ url: string; init: RequestInit }> = []
  const hooks = (manager.push as any)[INBOX_TEST_HOOKS]()
  hooks.useFetch(async (url: string, init: RequestInit) => {
    fetched.push({ url, init })
    const target = new URL(url)
    if (!target.hostname.endsWith('.push.invalid')) {
      throw new Error(`the test seam refuses ${target.hostname}`)
    }
    return forward(`${service.url}${target.pathname}${target.search}`, init)
  })

  const logged: Array<{ level: string; args: unknown[] }> = []
  const logger = await app.container.make('logger')
  for (const level of ['warn', 'error', 'info'] as const) {
    logger[level] = ((...args: unknown[]) => {
      logged.push({ level, args })
    }) as any
  }

  /** A device of `owner` stored directly, with a browser whose keys the test holds. */
  async function device(
    owner: NotifiableRef,
    options: {
      endpoint?: string
      origin?: string | null
      vapidPublicKey?: string
      expiresAt?: Date | null
      p256dh?: string
      userAgent?: string | null
    } = {}
  ): Promise<Device> {
    const browser = newBrowser()
    const endpoint = options.endpoint ?? `https://fcm.push.invalid/send/${v7()}`
    const client = db.connection()
    const now = sqlDateTime(client, new Date())
    const id = v7()
    await db.table('inbox_push_subscriptions').insert({
      id,
      notifiable_type: owner.type,
      notifiable_id: owner.id,
      endpoint,
      endpoint_hash: endpointHash(endpoint),
      p256dh: options.p256dh ?? browser.p256dh,
      auth: browser.authText,
      origin: options.origin === undefined ? ORIGIN : options.origin,
      user_agent: options.userAgent ?? null,
      expires_at: options.expiresAt ? sqlDateTime(client, options.expiresAt) : null,
      vapid_public_key: options.vapidPublicKey ?? keys.publicKey,
      created_at: now,
      updated_at: now,
    })
    return { id, endpoint, browser }
  }

  /** The requests the push service received for a device, in order. */
  const receivedBy = (one: Device) =>
    service.received.filter((request) => request.path === new URL(one.endpoint).pathname)

  /** The payload of each push a device received, decrypted with its keys. */
  const pushedTo = (one: Device) =>
    receivedBy(one).map((request) => pushJson(request.body, one.browser))

  /** What the logs say, as one string per call (to check no secret is in them). */
  const logText = () => logged.map((entry) => JSON.stringify(entry.args)).join('\n')

  async function close() {
    await manager.push.settled()
    await service.close()
    await teardownApp(app)
  }

  return {
    app,
    db,
    manager,
    keys,
    service,
    fetched,
    hooks,
    logged,
    logText,
    device,
    receivedBy,
    pushedTo,
    close,
  }
}

export type PushApp = Awaited<ReturnType<typeof pushApp>>

/** The sender's request, to `url`, through Node's own `fetch` with the sender's init. */
function forward(url: string, init: RequestInit): Promise<Response> {
  const signal = init.signal ?? null
  let mirrored: AbortSignal | undefined
  if (signal !== null) {
    const controller = new NodeAbortController()
    if (signal.aborted) controller.abort(signal.reason)
    else signal.addEventListener('abort', () => controller.abort(signal.reason))
    mirrored = controller.signal
  }
  return nodeFetch(url, { ...init, signal: mirrored })
}
