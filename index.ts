export { stubsRoot } from './stubs/main.js'
export { defineConfig } from './src/define_config.js'
export { InboxManager } from './src/inbox/inbox_manager.js'
export { inboxChannel, InboxChannel } from './src/inbox/inbox_channel.js'
export type { InboxTargets } from './src/inbox/inbox_channel.js'
export { InboxMessage } from './src/inbox/inbox_message.js'
export { ToastAction } from './src/toast/toast_action.js'
export * as errors from './src/errors.js'
export type {
  InboxConfig,
  ResolvedInboxConfig,
  ToastType,
  NotifiableRef,
  InboxBroadcaster,
  InboxChange,
} from './src/types.js'
