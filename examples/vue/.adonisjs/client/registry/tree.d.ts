/* eslint-disable prettier/prettier */
import type { routes } from './index.ts'

export interface ApiDefinition {
  inbox: {
    index: typeof routes['inbox.index']
    counts: typeof routes['inbox.counts']
    readAll: typeof routes['inbox.read_all']
    seenAll: typeof routes['inbox.seen_all']
    seenItems: typeof routes['inbox.seen_items']
    archiveAll: typeof routes['inbox.archive_all']
    batch: typeof routes['inbox.batch']
    mutes: typeof routes['inbox.mutes']
    unmuteGroup: typeof routes['inbox.unmute_group']
    preferences: typeof routes['inbox.preferences']
    updatePreferences: typeof routes['inbox.update_preferences']
    pause: typeof routes['inbox.pause']
    resume: typeof routes['inbox.resume']
    push: {
      subscribe: typeof routes['inbox.push.subscribe']
      unsubscribe: typeof routes['inbox.push.unsubscribe']
      release: typeof routes['inbox.push.release']
      devices: typeof routes['inbox.push.devices']
      removeDevice: typeof routes['inbox.push.remove_device']
      worker: typeof routes['inbox.push.worker']
    }
    show: typeof routes['inbox.show']
    open: typeof routes['inbox.open']
    read: typeof routes['inbox.read']
    unread: typeof routes['inbox.unread']
    archive: typeof routes['inbox.archive']
    unarchive: typeof routes['inbox.unarchive']
    delete: typeof routes['inbox.delete']
    complete: typeof routes['inbox.complete']
    snooze: typeof routes['inbox.snooze']
    unsnooze: typeof routes['inbox.unsnooze']
    mute: typeof routes['inbox.mute']
    unmute: typeof routes['inbox.unmute']
  }
  eventStream: typeof routes['event_stream']
  subscribe: typeof routes['subscribe']
  unsubscribe: typeof routes['unsubscribe']
  home: typeof routes['home']
  dev: {
    signIn: typeof routes['dev.sign_in']
  }
  send: typeof routes['send']
  notifications: typeof routes['notifications']
  settings: {
    notifications: typeof routes['settings.notifications']
  }
  session: {
    destroy: typeof routes['session.destroy']
  }
}
