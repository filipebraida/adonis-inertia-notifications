// The Vue 3 layer: the twin of `./react`. Only `init.ts` imports Inertia's Vue adapter.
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
  reconnectingEventSource,
  trans,
  transmitAdapter,
} from '../core/index.js'
// The parts, each also on its own entry (`./client/<part>`).
export {
  alerts,
  allParts,
  announcements,
  arrivalToasts,
  counts,
  crossTab,
  inbox,
  item,
  preferences,
  push,
  realtime,
  toasts,
} from '../core/index.js'
export type {
  AllPartsOptions,
  ArrivalToastsOptions,
  CountsOptions,
  NotificationsPart,
  PartContext,
  PartName,
  RealtimePartOptions,
  ToastsOptions,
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
  PluralForms,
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
  ReconnectingEventSourceOptions,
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
export { useCounts } from './use_counts.js'
export type { UseCounts } from './use_counts.js'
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
export { NotificationPreferences } from './notification_preferences.js'
export { PushDevices } from './push_devices.js'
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
  claimRequestFailure,
  openPanel,
} from '../core/index.js'
export type { TranslationOverrides } from '../core/index.js'
export type { ArrivalToastsOption } from '../core/index.js'
export type { ToastPosition } from '../../wire.js'

export { initNotifications } from './init.js'

export { runActiveAction as runAction, toast } from '../core/facade.js'
export type { ToastFunction } from '../core/facade.js'
