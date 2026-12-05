// The Vue 3 layer (`adonis-inertia-notifications/vue`): the twin of `./react`,
// the same names over the same core. Only this file imports Inertia's Vue adapter.
import { http, router } from '@inertiajs/vue3'

import {
  createInertiaBindings,
  initNotifications as initCore,
  type InitOptions,
  type NotificationsClient,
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
  UseNotifications,
  UseNotificationsOptions,
} from './use_notifications.js'
export { useToasts } from './use_toasts.js'
export type { ToastActions, UseToasts } from './use_toasts.js'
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
export type { ItemGroupProps, ItemSlotProps } from './item_group.js'
export { InboxHeader } from './inbox_header.js'
export type {
  InboxHeaderPauseChoice,
  InboxHeaderProps,
  InboxHeaderRenderProps,
} from './inbox_header.js'
export { NotificationCenter } from './notification_center.js'
export { NotificationList } from './notification_list.js'
export type {
  NotificationListEmptyProps,
  NotificationListErrorProps,
  NotificationListInitial,
  NotificationListLabels,
  NotificationListProps,
} from './notification_list.js'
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
export { SelectionBar } from './selection_bar.js'
export type { SelectionBarProps } from './selection_bar.js'
export { Tooltip } from './tooltip.js'
export type { TooltipProps } from './tooltip.js'
export type { InboxClasses, ToastClasses } from '../ui/classes.js'
export type { PauseChoice } from '../core/index.js'
export { useSelection } from './use_selection.js'
export type { Selection } from './use_selection.js'
export type { InboxHeaderClasses } from '../ui/classes.js'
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
export type { IconComponent, IconValue, VueIconResolver } from './parts.js'
export type { NotificationCenterClasses } from '../ui/classes.js'
export type { NotificationListClasses } from '../ui/classes.js'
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
export type { PreferencesClasses } from '../ui/classes.js'
export { NotificationPreferences, PushDevices } from './notification_preferences.js'
export type { NotificationPreferencesProps, PushDevicesProps } from './notification_preferences.js'
export { NotificationHoursEditor } from './notification_hours_editor.js'
export type {
  NotificationHoursClasses,
  NotificationHoursEditorProps,
} from './notification_hours_editor.js'
export { usePreferences } from './use_preferences.js'
export type { UsePreferences, UsePreferencesOptions } from './use_preferences.js'
export { usePush } from './use_push.js'
export type { UsePush } from './use_push.js'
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
export { NotificationsProvider, useNotificationLabels } from './provider.js'
export type {
  NotificationLabels,
  NotificationsPage,
  NotificationsProviderProps,
  ProvidedLabels,
  UseNotificationLabels,
} from './provider.js'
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
 * (re-exported by @inertiajs/vue3, so the app needs no extra package).
 * Call it before `createInertiaApp`, or the first page's props are missed.
 */
export function initNotifications(opts?: InitOptions): NotificationsClient {
  return initCore(createInertiaBindings(router, http), opts)
}

export { runActiveAction as runAction, toast } from '../core/facade.js'
export type { ToastFunction } from '../core/facade.js'
