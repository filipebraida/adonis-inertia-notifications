// What a toast-only app needs: start the client, wrap the app, show the toasts.
export { initNotifications } from '../init.js'
export type { InitOptions, NotificationsClient } from '../../core/parts.js'
export { NotificationsProvider } from '../notifications_provider.js'
export type { NotificationsPage, NotificationsProviderProps } from '../notifications_provider.js'
export { Toaster } from '../toaster.js'
export type {
  ToastComponentProps,
  ToasterLabels,
  ToasterProps,
  ToastRenderHelpers,
} from '../toaster.js'
export type { ToastClasses } from '../../ui/classes.js'
export { useToasts } from '../use_toasts.js'
export type { ToastActions } from '../use_toasts.js'
export { toast } from '../../core/facade.js'
export type { ToastFunction } from '../../core/facade.js'
