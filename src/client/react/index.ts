import { http, router } from '@inertiajs/react'

import type { ActionData } from '../../wire.js'
import type { ActionClick } from '../core/toast_store.js'
import {
  createInertiaBindings,
  getNotificationsClient,
  initNotifications as initCore,
  runAction as runActionWith,
  type InitOptions,
  type NotificationsClient,
  type PromiseMessages,
  type PromiseToast,
  type ToastApi,
  type ToastCloseReason,
  type ToastOptions,
  type ToastUpdate,
  type TrackMessages,
  type TrackVisitOptions,
  type VisitCallbacks,
} from '../core/index.js'

export {
  DEFAULT_TRANSLATIONS,
  actorsText,
  createSeenTracker,
  getNotificationsClient,
  groupItems,
  isSnoozed,
  itemControls,
  itemHref,
  unreadCount,
  requestNotificationPermission,
  resolveIcon,
  runItemAction,
  runBatchControl,
  runItemControl,
  setIconResolver,
  setTranslations,
  snoozeOptions,
  snoozeTime,
  stackedActors,
  trans,
  transmitAdapter,
} from '../core/index.js'
export type {
  AlertsOptions,
  BatchControl,
  BatchControlActions,
  InboxGroup,
  InboxItemLabels,
  ItemControl,
  ItemControlActions,
  ItemControls,
  ItemControlsOptions,
  SnoozeOption,
  ErrorToastContent,
  ErrorToastEntry,
  ErrorToastKey,
  ErrorToastMessages,
  ErrorToastsOption,
  IconContext,
  IconResolverFn,
  TranslationKey,
  TranslationOverrideKey,
  TranslationParams,
  TranslationValue,
  InboxBatchAction,
  InboxFilter,
  SeenTracker,
  SeenTrackerOptions,
  VisibilitySource,
  InboxSharedState,
  InboxState,
  InboxViewState,
  LoadOptions,
  MarkAllScope,
  OpenClick,
  InitOptions,
  RuntimeOptions,
  NotificationsClient,
  PromiseMessages,
  PromiseToast,
  RealtimeAdapter,
  ToastAction,
  ToastActionInput,
  ToastApi,
  ToastCloseReason,
  ToastContent,
  ToastInput,
  ToastOptions,
  ToastSettings,
  ToastState,
  ToastUpdate,
  TrackMessages,
  TrackVisitOptions,
  VisibleToast,
  VisitCallbacks,
} from '../core/index.js'
export type {
  ActionData,
  InboxCategory,
  InboxCounts,
  InboxItem,
  InboxMuteEntry,
  InboxTab,
  ToastData,
  ToastType,
} from '../../wire.js'
export type { ActionClick } from '../core/toast_store.js'
export { useNotifications } from './use_notifications.js'
export type {
  InboxActions,
  InboxSharedActions,
  InboxViewActions,
  UseNotificationsOptions,
} from './use_notifications.js'
export { useToasts } from './use_toasts.js'
export type { ToastActions } from './use_toasts.js'
export { Toaster } from './toaster.js'
export type {
  ToastComponentProps,
  ToasterLabels,
  ToasterProps,
  ToastRenderHelpers,
} from './toaster.js'
export { NotificationItem } from './notification_item.js'
export type { NotificationItemProps } from './notification_item.js'
export { ItemGroup } from './item_group.js'
export type { ItemGroupProps } from './item_group.js'
export { Tooltip } from './tooltip.js'
export type { TooltipProps } from './tooltip.js'
export type { InboxClasses, ToastClasses } from './classes.js'
export { InboxHeader } from './inbox_header.js'
export type {
  InboxHeaderPauseChoice,
  InboxHeaderProps,
  InboxHeaderRenderProps,
} from './inbox_header.js'
export type { PauseChoice } from '../core/index.js'
export { SelectionBar } from './selection_bar.js'
export type { SelectionBarProps } from './selection_bar.js'
export { useSelection } from './use_selection.js'
export type { Selection } from './use_selection.js'
export type { InboxHeaderClasses } from './classes.js'
export {
  batchControls,
  inboxTabId,
  inboxTabs,
  listHref,
  listScope,
  tabForKey,
  toggleSelected,
} from '../core/index.js'
export type {
  InboxHeaderLabels,
  InboxScope,
  InboxTabProps,
  SelectionBarLabels,
} from '../core/index.js'
export type { IconComponent, IconValue, ReactIconResolver } from './parts.js'
export { NotificationCenter } from './notification_center.js'
export type {
  NotificationCenterBadgeProps,
  NotificationCenterEmptyProps,
  NotificationCenterErrorProps,
  NotificationCenterFooterProps,
  NotificationCenterHeaderProps,
  NotificationCenterLabels,
  NotificationCenterProps,
  NotificationCenterTriggerProps,
} from './notification_center.js'
export type { NotificationCenterClasses } from './classes.js'
export { NotificationList } from './notification_list.js'
export type {
  NotificationListEmptyProps,
  NotificationListErrorProps,
  NotificationListInitial,
  NotificationListLabels,
  NotificationListProps,
} from './notification_list.js'
export type { NotificationListClasses } from './classes.js'
export { NotificationPreferences, PushDevices } from './notification_preferences.js'
export type { NotificationPreferencesProps, PushDevicesProps } from './notification_preferences.js'
export { NotificationHoursEditor } from './notification_hours_editor.js'
export type {
  NotificationHoursClasses,
  NotificationHoursEditorProps,
} from './notification_hours_editor.js'
export type {
  FrequencyCell,
  HoursViewOptions,
  HoursDayView,
  HoursRangeView,
  HoursView,
  NotificationHoursChange,
  NotificationHoursLabels,
  PreferencesInvalid,
  PreferencesProblem,
} from '../core/index.js'
export type { InboxDigestFrequency, InboxNotificationHours, InboxWeekday } from '../../wire.js'
export { usePreferences } from './use_preferences.js'
export { usePush } from './use_push.js'
export type { UsePush } from './use_push.js'
export type { UsePreferences, UsePreferencesOptions } from './use_preferences.js'
export type { PreferencesClasses } from './classes.js'
export type {
  PreferencesCell,
  PreferencesColumn,
  PreferencesGlobalCell,
  PreferencesLabels,
  PreferencesRow,
  PreferencesSection,
  PreferencesTable,
} from '../core/index.js'
export type { PreferencesState } from '../core/index.js'
export type {
  OtherPushDevice,
  PushDeviceState,
  PushDeviceView,
  PushLabels,
  PushReason,
  PushRequestState,
  PushState,
  PushStore,
} from '../core/index.js'
export type { InboxPushSettings, PushDevice } from '../../wire.js'
export type { PreferencesResponse } from '../../wire.js'
export { NotificationsProvider, useNotificationLabels } from './notifications_provider.js'
export type {
  NotificationLabels,
  NotificationsPage,
  NotificationsProviderProps,
  ProvidedLabels,
} from './notifications_provider.js'
export type { InboxViewInitial } from '../core/inbox_store.js'
export type { NotificationListPageProps } from '../../wire.js'
export {
  InboxAbortedError,
  InboxHttpError,
  InboxTimeoutError,
  claimActionErrors,
} from '../core/index.js'
export type { TranslationOverrides } from '../core/index.js'
export type { ArrivalToastsOption } from '../core/index.js'
export type { ToastPosition } from '../../wire.js'

/**
 * Starts the notifications client on Inertia's own router and http client
 * (re-exported by @inertiajs/react, so the app needs no extra package).
 * Call it before `createInertiaApp`, or the first page's props are missed.
 */
export function initNotifications(opts?: InitOptions): NotificationsClient {
  return initCore(createInertiaBindings(router, http), opts)
}

let warnedToast = false
let warnedAction = false

/** Calls `fn` on the active client, or warns once and returns `fallback`. */
function viaClient<T>(fn: (api: ToastApi) => T, fallback: T): T {
  const client = getNotificationsClient()
  if (client) return fn(client.toast)
  if (!warnedToast) {
    warnedToast = true
    console.warn('[adonis-inertia-notifications] toast called before initNotifications(); ignored')
  }
  return fallback
}

/**
 * Runs a notification or toast action (Inertia visit, external link or DOM
 * event) through the active client, for code outside components. Before
 * `initNotifications` there is no router to visit with, so the call is
 * dropped with one warning.
 */
export function runAction(action: ActionData): void {
  const client = getNotificationsClient()
  if (client) {
    runActionWith(action, client.bindings)
    return
  }
  if (!warnedAction) {
    warnedAction = true
    console.warn(
      '[adonis-inertia-notifications] runAction called before initNotifications(); ignored'
    )
  }
}

/** The `toast` function: `toast(title, opts?)` shows an info toast; the methods are the client's. */
export type ToastFunction = ((title: string, opts?: ToastOptions) => string) &
  Omit<ToastApi, 'store' | 'clear' | 'destroy' | 'configure'>

const noop = () => {}

/**
 * Shows toasts from anywhere (event handlers, plain modules) through the
 * active client. Before `initNotifications` there is nowhere to show them,
 * so calls are dropped (with one warning) and the ids returned are empty;
 * `promise` and `track` still run the work and the visit's own callbacks.
 */
export const toast: ToastFunction = Object.assign(
  (title: string, opts?: ToastOptions) => viaClient((api) => api.show(title, opts), ''),
  {
    show: (title: string, opts?: ToastOptions) => viaClient((api) => api.show(title, opts), ''),
    default: (title: string, opts?: Omit<ToastOptions, 'type'>) =>
      viaClient((api) => api.default(title, opts), ''),
    info: (title: string, opts?: Omit<ToastOptions, 'type'>) =>
      viaClient((api) => api.info(title, opts), ''),
    success: (title: string, opts?: Omit<ToastOptions, 'type'>) =>
      viaClient((api) => api.success(title, opts), ''),
    warning: (title: string, opts?: Omit<ToastOptions, 'type'>) =>
      viaClient((api) => api.warning(title, opts), ''),
    error: (title: string, opts?: Omit<ToastOptions, 'type'>) =>
      viaClient((api) => api.error(title, opts), ''),
    loading: (title: string, opts?: Omit<ToastOptions, 'type'>) =>
      viaClient((api) => api.loading(title, opts), ''),
    update: (id: string, patch: ToastUpdate) =>
      viaClient((api) => api.update(id, patch), undefined),
    dismiss: (id?: string, reason?: ToastCloseReason) =>
      viaClient((api) => api.dismiss(id, reason), undefined),
    promise<T>(p: Promise<T> | (() => Promise<T>), msgs: PromiseMessages<T>): PromiseToast<T> {
      const client = getNotificationsClient()
      if (client) return client.toast.promise(p, msgs)
      viaClient(noop, undefined)
      let result: Promise<T>
      try {
        result = Promise.resolve(typeof p === 'function' ? p() : p)
      } catch (reason) {
        result = Promise.reject(reason)
      }
      result.catch(() => {})
      return { id: '', unwrap: () => result }
    },
    track<V extends TrackVisitOptions = Record<never, never>>(
      msgs: TrackMessages,
      visit?: V
    ): V & VisitCallbacks {
      const client = getNotificationsClient()
      if (client) return client.toast.track(msgs, visit)
      viaClient(noop, undefined)
      const own = (visit ?? {}) as Partial<VisitCallbacks>
      return {
        ...(visit as V),
        onStart: (e: unknown) => own.onStart?.(e),
        onProgress: (e: unknown) => own.onProgress?.(e),
        onSuccess: (e: unknown) => own.onSuccess?.(e),
        onError: (e: unknown) => own.onError?.(e),
        onFinish: (e: unknown) => own.onFinish?.(e),
      }
    },
    fromHeaders: (headers: Headers | Record<string, string>) =>
      viaClient((api) => api.fromHeaders(headers), undefined),
    pause: (id?: string, reason?: string) => viaClient((api) => api.pause(id, reason), undefined),
    resume: (id?: string, reason?: string) => viaClient((api) => api.resume(id, reason), undefined),
    timer: (id: string) => viaClient((api) => api.timer(id), null),
    runAction: (id: string, index: number, event?: ActionClick) =>
      viaClient((api) => api.runAction(id, index, event), undefined),
  }
)
