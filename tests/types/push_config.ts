/**
 * Compile-only (`pnpm typecheck`, tsconfig.types.json): the push options
 * are typed for an app's `config/inbox.ts` without a cast, what they
 * resolve to can be read without one, and the wire types of push are
 * public from the root entry and `./wire`. It is never executed.
 */
import { defineConfig } from 'adonis-inertia-notifications'
import type {
  InboxPushSettings,
  InboxSharedProp,
  PushDevice,
  PushDevicesResponse,
  PushPayload,
  PushSubscribeRequest,
  PushSubscribeResponse,
  ResolvedInboxConfig,
  ResolvedInboxPush,
} from 'adonis-inertia-notifications'
import type * as wire from 'adonis-inertia-notifications/wire'

declare const env: { get(key: string): string | undefined }

export const config = defineConfig({
  preferences: {
    channels: { inbox: { label: 'In the app' }, push: { label: 'Push', via: ['push'] } },
  },
  push: {
    // Possibly undefined (a machine without the keys): all three unset is push off.
    publicKey: env.get('VAPID_PUBLIC_KEY'),
    privateKey: env.get('VAPID_PRIVATE_KEY'),
    subject: env.get('VAPID_SUBJECT'),
    ttl: 3600,
    urgency: 'high',
    icon: 'https://app.acme.test/icon.png',
    url: 'https://app.acme.test',
    hosts: ['fcm.googleapis.com', '*.push.apple.com'],
    preview: 'generic',
    dispatch: (send) => void send(),
    // The guard tells an admin from a user; a bigint id is accepted.
    ownerOf: (user, { guardName }) =>
      guardName === 'admin'
        ? { type: 'admins', id: BigInt((user as { id: number }).id) }
        : { type: 'users', id: (user as { id: number }).id },
  },
  pushTable: 'devices',
})

export function read(resolved: ResolvedInboxConfig) {
  const push: ResolvedInboxPush | null = resolved.push
  const table: string = resolved.pushTable
  return { push, table }
}

export const settings: InboxPushSettings = {
  publicKey: 'k',
  worker: '/w.js?v=1',
  subscribed: false,
  owner: 'opaque-person-key',
}
export const prop: InboxSharedProp['push'] = settings
export const request: PushSubscribeRequest = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/x',
  expirationTime: null,
  keys: { p256dh: 'p', auth: 'a' },
  refresh: true,
}
export const answered: PushSubscribeResponse = { subscribed: true }
const device: PushDevice = {
  id: 'id',
  browser: null,
  platform: 'macOS',
  activeAt: '2026-12-03T10:00:00.000Z',
  current: true,
}
export const devices: PushDevicesResponse = { devices: [device] }
export const payload: wire.PushPayload = {
  web_push: 8030,
  notification: {
    title: 'Invoice paid',
    navigate: 'https://app.acme.test/_notifications/x/open',
    tag: 'k:abc',
    silent: false,
    dir: 'auto',
    timestamp: 0,
    data: { id: 'x' },
  },
  mutable: true,
} satisfies PushPayload

export function rejects() {
  // @ts-expect-error the subject is required (it may be undefined, not left out)
  defineConfig({ push: { publicKey: 'a', privateKey: 'b' } })
  // @ts-expect-error urgency is one of the RFC 8030 values
  defineConfig({ push: { publicKey: 'a', privateKey: 'b', subject: 's', urgency: 'urgent' } })
  // @ts-expect-error preview is 'full' or 'generic'
  defineConfig({ push: { publicKey: 'a', privateKey: 'b', subject: 's', preview: 'none' } })
}
