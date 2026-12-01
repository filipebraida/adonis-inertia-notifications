/**
 * The framework-agnostic client. Only what an app or a framework binding
 * needs is public; the stores, the http layer and the realtime plumbing
 * stay internal so they can change without a breaking release.
 */
export { getNotificationsClient, initNotifications } from './init.js'
export type { InitOptions, NotificationsClient } from './init.js'
export { createInertiaBindings } from './inertia.js'
export type { InertiaBindings, PageSource } from './inertia.js'
export { transmitAdapter } from './realtime.js'
export type { RealtimeAdapter } from './realtime.js'
export { runAction } from './actions.js'
export { InboxHttpError } from './http.js'
export type { InboxApi, InboxState } from './inbox_store.js'
export type { InboxFilter } from './inbox_reducers.js'
export type { ToastApi, ToastState } from './toast_store.js'
export { DEFAULT_TRANSLATIONS, setTranslations, trans } from '../ui/translations.js'
export type { TranslationKey, TranslationParams, TranslationValue } from '../ui/translations.js'
export { resolveIcon, setIconResolver } from '../ui/icon_resolver.js'
export type { IconContext, IconResolverFn } from '../ui/icon_resolver.js'
