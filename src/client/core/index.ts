/**
 * The framework-agnostic client. Only what an app or a framework binding
 * needs is public; the stores, the http layer and the realtime plumbing
 * stay internal so they can change without a breaking release.
 */
export { getNotificationsClient, initNotifications } from './init.js'
export type {
  InitOptions,
  NotificationsClient,
  NotificationsPart,
  PartContext,
  PartName,
  RuntimeOptions,
} from './parts.js'
// The parts, each also on its own entry (`./client/<part>`).
export { alerts } from '../parts/alerts.js'
export { allParts } from '../parts/all.js'
export type { AllPartsOptions } from '../parts/all.js'
export { announcements } from '../parts/announcements.js'
export { arrivalToasts } from '../parts/arrival_toasts.js'
export type { ArrivalToastsOptions } from '../parts/arrival_toasts.js'
export { counts } from '../parts/counts.js'
export type { CountsOptions } from '../parts/counts.js'
export { crossTab } from '../parts/cross_tab.js'
export { inbox } from '../parts/inbox.js'
export { item } from '../parts/item.js'
export { preferences } from '../parts/preferences.js'
export { push } from '../parts/push.js'
export { realtime } from '../parts/realtime.js'
export type { RealtimePartOptions } from '../parts/realtime.js'
export { toasts } from '../parts/toasts.js'
export type { ToastsOptions } from '../parts/toasts.js'
export type { ArrivalToastsOption } from './arrival_toasts.js'
// Alerts are the `alerts()` part, or `allParts({ alerts })`; ask the permission from a click.
export { requestNotificationPermission } from './browser_alerts.js'
export type { AlertsOptions } from './browser_alerts.js'
export type {
  ErrorToastContent,
  ErrorToastEntry,
  ErrorToastKey,
  ErrorToastMessages,
  ErrorToastsOption,
} from './error_toasts.js'
// A form that shows a failure inline claims it, which leaves its error toast out.
export { claimRequestFailure, createInertiaBindings } from './inertia.js'
export type { BindingsOptions, InertiaBindings, PageSource, RequestFailure } from './inertia.js'
export { transmitAdapter } from './realtime.js'
export { reconnectingEventSource } from './reopening_event_source.js'
export type { ReconnectingEventSourceOptions } from './reopening_event_source.js'
export type {
  RealtimeAdapter,
  TransmitLike,
  TransmitSource,
  TransmitSubscriptionLike,
} from './realtime.js'
export { runAction, runItemAction } from './actions.js'
// A UI helper, exported here so custom lists reach it from the same entry as the inbox.
export { createSeenTracker } from '../ui/seen_tracker.js'
export type { SeenTracker, SeenTrackerOptions, VisibilitySource } from '../ui/seen_tracker.js'
export { InboxAbortedError, InboxHttpError, InboxTimeoutError } from './http.js'
// A custom list that shows `actionError` itself claims it, which silences the toast.
export { claimActionErrors } from './action_error_toasts.js'
// A panel of the app's own holds the arrival toasts while it is open.
export { openPanel } from './arrival_toasts.js'
export { itemHref, unreadCount } from './inbox_store.js'
// The tag of an item on a device, shared with the server.
export { pushTagOf } from '../../push/tag.js'
export { frequencyApplies, isLocked, receives } from './preferences_store.js'
export type {
  NotificationHoursChange,
  PreferencesInvalid,
  PreferencesProblem,
  PreferencesState,
  PreferencesStore,
} from './preferences_store.js'
// Web push on this device (`client.push`), and the device control's view
// model, for a control of your own on any framework.
export type { PushReason, PushRequestState, PushState, PushStore } from './push_store.js'
export { otherPushDevices, pushDeviceView } from '../ui/push_device.js'
export type {
  OtherPushDevice,
  PushDeviceState,
  PushDeviceView,
  PushLabels,
} from '../ui/push_device.js'
export type {
  InboxApi,
  InboxBatchAction,
  InboxPauseOptions,
  InboxSharedState,
  InboxState,
  InboxView,
  InboxViewInitial,
  InboxViewState,
  LoadOptions,
  MarkAllScope,
  OpenClick,
} from './inbox_store.js'
export type { InboxFilter } from './inbox_reducers.js'
// The end of a pause preset, for a custom pause menu: call it at the click and pass it to
// `inbox.pause()`.
export { isSnoozed, pauseEnd } from './inbox_reducers.js'
export type {
  ActionClick,
  PromiseMessages,
  PromiseToast,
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
} from './toast_store.js'
export type { ActionOutcome, RunnableAction } from './actions.js'
export type { VisitOptions } from './inertia.js'
export { setTranslations, trans } from '../ui/translations.js'
// Every part's texts together, for an app that lists the keys.
export { DEFAULT_TRANSLATIONS } from '../ui/translations/all.js'
export type {
  TranslationKey,
  TranslationOverrideKey,
  TranslationOverrides,
  TranslationParams,
  PluralForms,
  TranslationValue,
} from '../ui/translations.js'
// For custom items and lists: the same controls and groups as the built-in components.
export { groupItems, itemControls, runItemControl } from '../ui/inbox_item.js'
export type {
  BatchControl,
  BatchControlActions,
  InboxGroup,
  InboxItemLabels,
  ItemControl,
  ItemControlActions,
  ItemControls,
  ItemControlsOptions,
  SnoozeOption,
} from '../ui/inbox_item.js'
// The snooze times (the default of a `snooze` prop) and the actors' texts.
export { actorsText, snoozeOptions, snoozeTime, stackedActors } from '../ui/inbox_item.js'
// The header's tabs, links and selection, for a custom header or list.
export { batchControls, runBatchControl } from '../ui/inbox_item.js'
export { inboxTabs, listHref, listScope, tabForKey, toggleSelected } from '../ui/inbox_header.js'
export { inboxTabId } from '../ui/inbox_header.js'
export type {
  InboxHeaderLabels,
  InboxScope,
  InboxTabProps,
  SelectionBarLabels,
} from '../ui/inbox_header.js'
// The "More actions" menu and the pause, for a custom header: pass `inbox.serverNow()` as `now`.
export { headerMenu, pauseChoices, pausedLine } from '../ui/inbox_header.js'
export type { HeaderMenu, PauseChoice, PausePreset } from '../ui/inbox_header.js'
// The preferences table and its states, for a custom preferences screen.
export {
  frequencyCell,
  frequencyColumn,
  preferencesTable,
  preferencesView,
} from '../ui/preferences.js'
export type {
  FrequencyCell,
  PreferencesCell,
  PreferencesColumn,
  PreferencesGlobalCell,
  PreferencesLabels,
  PreferencesRow,
  PreferencesSection,
  PreferencesTable,
  PreferencesView,
} from '../ui/preferences.js'
// The notification hours editor: pure functions that return the next week.
export {
  addRange,
  dayProblem,
  hoursView,
  removeRange,
  setRange,
  toggleDay,
  weekdayName,
} from '../ui/notification_hours.js'
export type {
  HoursViewOptions,
  HoursDays,
  HoursDayView,
  HoursRangeView,
  HoursView,
  NotificationHoursLabels,
} from '../ui/notification_hours.js'
export { resolveIcon, setIconResolver } from '../ui/icon_resolver.js'
export type { IconContext, IconResolverFn } from '../ui/icon_resolver.js'
