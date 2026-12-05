/* eslint-disable prettier/prettier */
import type { AdonisEndpoint } from '@tuyau/core/types'
import type { Registry } from './schema.d.ts'
import type { ApiDefinition } from './tree.d.ts'

export type { Route, Path } from './schema.d.ts'

const placeholder: any = {}

const routes = {
  'inbox.index': {
    methods: ["GET","HEAD"],
    pattern: '/_notifications',
    tokens: [[0,"_notifications"]],
    types: placeholder as Registry['inbox.index']['types'],
  },
  'inbox.counts': {
    methods: ["GET","HEAD"],
    pattern: '/_notifications/counts',
    tokens: [[0,"_notifications"],[0,"counts"]],
    types: placeholder as Registry['inbox.counts']['types'],
  },
  'inbox.read_all': {
    methods: ["POST"],
    pattern: '/_notifications/read',
    tokens: [[0,"_notifications"],[0,"read"]],
    types: placeholder as Registry['inbox.read_all']['types'],
  },
  'inbox.seen_all': {
    methods: ["POST"],
    pattern: '/_notifications/seen',
    tokens: [[0,"_notifications"],[0,"seen"]],
    types: placeholder as Registry['inbox.seen_all']['types'],
  },
  'inbox.seen_items': {
    methods: ["POST"],
    pattern: '/_notifications/seen/items',
    tokens: [[0,"_notifications"],[0,"seen"],[0,"items"]],
    types: placeholder as Registry['inbox.seen_items']['types'],
  },
  'inbox.archive_all': {
    methods: ["POST"],
    pattern: '/_notifications/archive',
    tokens: [[0,"_notifications"],[0,"archive"]],
    types: placeholder as Registry['inbox.archive_all']['types'],
  },
  'inbox.batch': {
    methods: ["POST"],
    pattern: '/_notifications/batch',
    tokens: [[0,"_notifications"],[0,"batch"]],
    types: placeholder as Registry['inbox.batch']['types'],
  },
  'inbox.mutes': {
    methods: ["GET","HEAD"],
    pattern: '/_notifications/mutes',
    tokens: [[0,"_notifications"],[0,"mutes"]],
    types: placeholder as Registry['inbox.mutes']['types'],
  },
  'inbox.unmute_group': {
    methods: ["DELETE"],
    pattern: '/_notifications/mutes',
    tokens: [[0,"_notifications"],[0,"mutes"]],
    types: placeholder as Registry['inbox.unmute_group']['types'],
  },
  'inbox.preferences': {
    methods: ["GET","HEAD"],
    pattern: '/_notifications/preferences',
    tokens: [[0,"_notifications"],[0,"preferences"]],
    types: placeholder as Registry['inbox.preferences']['types'],
  },
  'inbox.update_preferences': {
    methods: ["POST"],
    pattern: '/_notifications/preferences',
    tokens: [[0,"_notifications"],[0,"preferences"]],
    types: placeholder as Registry['inbox.update_preferences']['types'],
  },
  'inbox.pause': {
    methods: ["POST"],
    pattern: '/_notifications/pause',
    tokens: [[0,"_notifications"],[0,"pause"]],
    types: placeholder as Registry['inbox.pause']['types'],
  },
  'inbox.resume': {
    methods: ["POST"],
    pattern: '/_notifications/resume',
    tokens: [[0,"_notifications"],[0,"resume"]],
    types: placeholder as Registry['inbox.resume']['types'],
  },
  'inbox.push.subscribe': {
    methods: ["POST"],
    pattern: '/_notifications/push/subscribe',
    tokens: [[0,"_notifications"],[0,"push"],[0,"subscribe"]],
    types: placeholder as Registry['inbox.push.subscribe']['types'],
  },
  'inbox.push.unsubscribe': {
    methods: ["POST"],
    pattern: '/_notifications/push/unsubscribe',
    tokens: [[0,"_notifications"],[0,"push"],[0,"unsubscribe"]],
    types: placeholder as Registry['inbox.push.unsubscribe']['types'],
  },
  'inbox.push.release': {
    methods: ["POST"],
    pattern: '/_notifications/push/release',
    tokens: [[0,"_notifications"],[0,"push"],[0,"release"]],
    types: placeholder as Registry['inbox.push.release']['types'],
  },
  'inbox.push.devices': {
    methods: ["GET","HEAD"],
    pattern: '/_notifications/push/devices',
    tokens: [[0,"_notifications"],[0,"push"],[0,"devices"]],
    types: placeholder as Registry['inbox.push.devices']['types'],
  },
  'inbox.push.remove_device': {
    methods: ["DELETE"],
    pattern: '/_notifications/push/devices/:id',
    tokens: [[0,"_notifications"],[0,"push"],[0,"devices"],[1,"id"]],
    types: placeholder as Registry['inbox.push.remove_device']['types'],
  },
  'inbox.show': {
    methods: ["GET","HEAD"],
    pattern: '/_notifications/:id',
    tokens: [[0,"_notifications"],[1,"id"]],
    types: placeholder as Registry['inbox.show']['types'],
  },
  'inbox.open': {
    methods: ["GET","HEAD"],
    pattern: '/_notifications/:id/open',
    tokens: [[0,"_notifications"],[1,"id"],[0,"open"]],
    types: placeholder as Registry['inbox.open']['types'],
  },
  'inbox.read': {
    methods: ["POST"],
    pattern: '/_notifications/:id/read',
    tokens: [[0,"_notifications"],[1,"id"],[0,"read"]],
    types: placeholder as Registry['inbox.read']['types'],
  },
  'inbox.unread': {
    methods: ["POST"],
    pattern: '/_notifications/:id/unread',
    tokens: [[0,"_notifications"],[1,"id"],[0,"unread"]],
    types: placeholder as Registry['inbox.unread']['types'],
  },
  'inbox.archive': {
    methods: ["POST"],
    pattern: '/_notifications/:id/archive',
    tokens: [[0,"_notifications"],[1,"id"],[0,"archive"]],
    types: placeholder as Registry['inbox.archive']['types'],
  },
  'inbox.unarchive': {
    methods: ["POST"],
    pattern: '/_notifications/:id/unarchive',
    tokens: [[0,"_notifications"],[1,"id"],[0,"unarchive"]],
    types: placeholder as Registry['inbox.unarchive']['types'],
  },
  'inbox.delete': {
    methods: ["POST"],
    pattern: '/_notifications/:id/delete',
    tokens: [[0,"_notifications"],[1,"id"],[0,"delete"]],
    types: placeholder as Registry['inbox.delete']['types'],
  },
  'inbox.complete': {
    methods: ["POST"],
    pattern: '/_notifications/:id/complete',
    tokens: [[0,"_notifications"],[1,"id"],[0,"complete"]],
    types: placeholder as Registry['inbox.complete']['types'],
  },
  'inbox.snooze': {
    methods: ["POST"],
    pattern: '/_notifications/:id/snooze',
    tokens: [[0,"_notifications"],[1,"id"],[0,"snooze"]],
    types: placeholder as Registry['inbox.snooze']['types'],
  },
  'inbox.unsnooze': {
    methods: ["POST"],
    pattern: '/_notifications/:id/unsnooze',
    tokens: [[0,"_notifications"],[1,"id"],[0,"unsnooze"]],
    types: placeholder as Registry['inbox.unsnooze']['types'],
  },
  'inbox.mute': {
    methods: ["POST"],
    pattern: '/_notifications/:id/mute',
    tokens: [[0,"_notifications"],[1,"id"],[0,"mute"]],
    types: placeholder as Registry['inbox.mute']['types'],
  },
  'inbox.unmute': {
    methods: ["POST"],
    pattern: '/_notifications/:id/unmute',
    tokens: [[0,"_notifications"],[1,"id"],[0,"unmute"]],
    types: placeholder as Registry['inbox.unmute']['types'],
  },
  'inbox.push.worker': {
    methods: ["GET","HEAD"],
    pattern: '/_notifications/push/worker.js',
    tokens: [[0,"_notifications"],[0,"push"],[0,"worker.js"]],
    types: placeholder as Registry['inbox.push.worker']['types'],
  },
  'event_stream': {
    methods: ["GET","HEAD"],
    pattern: '/__transmit/events',
    tokens: [[0,"__transmit"],[0,"events"]],
    types: placeholder as Registry['event_stream']['types'],
  },
  'subscribe': {
    methods: ["POST"],
    pattern: '/__transmit/subscribe',
    tokens: [[0,"__transmit"],[0,"subscribe"]],
    types: placeholder as Registry['subscribe']['types'],
  },
  'unsubscribe': {
    methods: ["POST"],
    pattern: '/__transmit/unsubscribe',
    tokens: [[0,"__transmit"],[0,"unsubscribe"]],
    types: placeholder as Registry['unsubscribe']['types'],
  },
  'home': {
    methods: ["GET","HEAD"],
    pattern: '/',
    tokens: [[0,"/"]],
    types: placeholder as Registry['home']['types'],
  },
  'dev.sign_in': {
    methods: ["POST"],
    pattern: '/dev/sign-in/:who',
    tokens: [[0,"dev"],[0,"sign-in"],[1,"who"]],
    types: placeholder as Registry['dev.sign_in']['types'],
  },
  'send': {
    methods: ["POST"],
    pattern: '/send',
    tokens: [[0,"send"]],
    types: placeholder as Registry['send']['types'],
  },
  'notifications': {
    methods: ["GET","HEAD"],
    pattern: '/notifications',
    tokens: [[0,"notifications"]],
    types: placeholder as Registry['notifications']['types'],
  },
  'settings.notifications': {
    methods: ["GET","HEAD"],
    pattern: '/settings/notifications',
    tokens: [[0,"settings"],[0,"notifications"]],
    types: placeholder as Registry['settings.notifications']['types'],
  },
  'session.destroy': {
    methods: ["POST"],
    pattern: '/logout',
    tokens: [[0,"logout"]],
    types: placeholder as Registry['session.destroy']['types'],
  },
} as const satisfies Record<string, AdonisEndpoint>

export { routes }

export const registry = {
  routes,
  $tree: {} as ApiDefinition,
}

declare module '@tuyau/core/types' {
  export interface UserRegistry {
    routes: typeof routes
    $tree: ApiDefinition
  }
}
