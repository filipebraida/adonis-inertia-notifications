import '@adonisjs/core/types/http'

type ParamValue = string | number | bigint | boolean

export type ScannedRoutes = {
  ALL: {
    'inbox.index': { paramsTuple?: []; params?: {} }
    'inbox.counts': { paramsTuple?: []; params?: {} }
    'inbox.read_all': { paramsTuple?: []; params?: {} }
    'inbox.seen_all': { paramsTuple?: []; params?: {} }
    'inbox.seen_items': { paramsTuple?: []; params?: {} }
    'inbox.archive_all': { paramsTuple?: []; params?: {} }
    'inbox.batch': { paramsTuple?: []; params?: {} }
    'inbox.mutes': { paramsTuple?: []; params?: {} }
    'inbox.unmute_group': { paramsTuple?: []; params?: {} }
    'inbox.preferences': { paramsTuple?: []; params?: {} }
    'inbox.update_preferences': { paramsTuple?: []; params?: {} }
    'inbox.pause': { paramsTuple?: []; params?: {} }
    'inbox.resume': { paramsTuple?: []; params?: {} }
    'inbox.push.subscribe': { paramsTuple?: []; params?: {} }
    'inbox.push.unsubscribe': { paramsTuple?: []; params?: {} }
    'inbox.push.release': { paramsTuple?: []; params?: {} }
    'inbox.push.devices': { paramsTuple?: []; params?: {} }
    'inbox.push.remove_device': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.open': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.read': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.unread': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.archive': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.unarchive': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.delete': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.complete': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.snooze': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.unsnooze': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.mute': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.unmute': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.push.worker': { paramsTuple?: []; params?: {} }
    'event_stream': { paramsTuple?: []; params?: {} }
    'subscribe': { paramsTuple?: []; params?: {} }
    'unsubscribe': { paramsTuple?: []; params?: {} }
    'home': { paramsTuple?: []; params?: {} }
    'dev.sign_in': { paramsTuple: [ParamValue]; params: {'who': ParamValue} }
    'send': { paramsTuple?: []; params?: {} }
    'notifications': { paramsTuple?: []; params?: {} }
    'settings.notifications': { paramsTuple?: []; params?: {} }
    'session.destroy': { paramsTuple?: []; params?: {} }
  }
  GET: {
    'inbox.index': { paramsTuple?: []; params?: {} }
    'inbox.counts': { paramsTuple?: []; params?: {} }
    'inbox.mutes': { paramsTuple?: []; params?: {} }
    'inbox.preferences': { paramsTuple?: []; params?: {} }
    'inbox.push.devices': { paramsTuple?: []; params?: {} }
    'inbox.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.open': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.push.worker': { paramsTuple?: []; params?: {} }
    'event_stream': { paramsTuple?: []; params?: {} }
    'home': { paramsTuple?: []; params?: {} }
    'notifications': { paramsTuple?: []; params?: {} }
    'settings.notifications': { paramsTuple?: []; params?: {} }
  }
  HEAD: {
    'inbox.index': { paramsTuple?: []; params?: {} }
    'inbox.counts': { paramsTuple?: []; params?: {} }
    'inbox.mutes': { paramsTuple?: []; params?: {} }
    'inbox.preferences': { paramsTuple?: []; params?: {} }
    'inbox.push.devices': { paramsTuple?: []; params?: {} }
    'inbox.show': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.open': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.push.worker': { paramsTuple?: []; params?: {} }
    'event_stream': { paramsTuple?: []; params?: {} }
    'home': { paramsTuple?: []; params?: {} }
    'notifications': { paramsTuple?: []; params?: {} }
    'settings.notifications': { paramsTuple?: []; params?: {} }
  }
  POST: {
    'inbox.read_all': { paramsTuple?: []; params?: {} }
    'inbox.seen_all': { paramsTuple?: []; params?: {} }
    'inbox.seen_items': { paramsTuple?: []; params?: {} }
    'inbox.archive_all': { paramsTuple?: []; params?: {} }
    'inbox.batch': { paramsTuple?: []; params?: {} }
    'inbox.update_preferences': { paramsTuple?: []; params?: {} }
    'inbox.pause': { paramsTuple?: []; params?: {} }
    'inbox.resume': { paramsTuple?: []; params?: {} }
    'inbox.push.subscribe': { paramsTuple?: []; params?: {} }
    'inbox.push.unsubscribe': { paramsTuple?: []; params?: {} }
    'inbox.push.release': { paramsTuple?: []; params?: {} }
    'inbox.read': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.unread': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.archive': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.unarchive': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.delete': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.complete': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.snooze': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.unsnooze': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.mute': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'inbox.unmute': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
    'subscribe': { paramsTuple?: []; params?: {} }
    'unsubscribe': { paramsTuple?: []; params?: {} }
    'dev.sign_in': { paramsTuple: [ParamValue]; params: {'who': ParamValue} }
    'send': { paramsTuple?: []; params?: {} }
    'session.destroy': { paramsTuple?: []; params?: {} }
  }
  DELETE: {
    'inbox.unmute_group': { paramsTuple?: []; params?: {} }
    'inbox.push.remove_device': { paramsTuple: [ParamValue]; params: {'id': ParamValue} }
  }
}
declare module '@adonisjs/core/types/http' {
  export interface RoutesList extends ScannedRoutes {}
}