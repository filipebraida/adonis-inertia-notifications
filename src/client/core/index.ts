/**
 * The framework-agnostic client. Only what an app or a framework binding
 * needs is public; the stores, the http layer and the realtime plumbing
 * stay internal so they can change without a breaking release.
 */
export { getNotificationsClient, initNotifications } from './init.js'
export type { InitOptions, NotificationsClient, RuntimeOptions } from './init.js'
export type { ArrivalToastsOption } from './arrival_toasts.js'
// The browser alerts are turned on by `initNotifications({ alerts })`; the
// permission of system notifications is asked from a click in the app.
export { requestNotificationPermission } from './browser_alerts.js'
export type { AlertsOptions } from './browser_alerts.js'
export type {
  ErrorToastContent,
  ErrorToastEntry,
  ErrorToastKey,
  ErrorToastMessages,
  ErrorToastsOption,
} from './error_toasts.js'
export { createInertiaBindings } from './inertia.js'
export type { BindingsOptions, InertiaBindings, PageSource, RequestFailure } from './inertia.js'
export { transmitAdapter } from './realtime.js'
export type { RealtimeAdapter } from './realtime.js'
export { runAction, runItemAction } from './actions.js'
// The tracker is a UI helper (it watches elements a component renders) and
// lives with the other UI helpers; it is exported here so custom lists on
// any framework reach it from the same entry as the inbox it feeds.
export { createSeenTracker } from '../ui/seen_tracker.js'
export type { SeenTracker, SeenTrackerOptions, VisibilitySource } from '../ui/seen_tracker.js'
export { InboxAbortedError, InboxHttpError, InboxTimeoutError } from './http.js'
// A custom list that shows `actionError` itself says so, and the failed
// action's toast stays away while it is on screen.
export { claimActionErrors } from './action_error_toasts.js'
export { itemHref, unreadCount } from './inbox_store.js'
// The tag of an item on a device (decision 12 of Stage 5), shared with the server.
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
// The end of a pause preset ("for 30 minutes", "until tomorrow"), for a
// custom pause menu: hand it to `inbox.pause()` at the moment of the click.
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
export { DEFAULT_TRANSLATIONS, setTranslations, trans } from '../ui/translations.js'
export type {
  TranslationKey,
  TranslationOverrideKey,
  TranslationOverrides,
  TranslationParams,
  TranslationValue,
} from '../ui/translations.js'
// What a custom item or list on any framework needs to offer the same
// controls and groups as the built-in components.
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
// The header's tabs and links, and the selection, for a custom header or
// list on any framework.
export { batchControls, runBatchControl } from '../ui/inbox_item.js'
export { inboxTabs, listHref, listScope, tabForKey, toggleSelected } from '../ui/inbox_header.js'
export { inboxTabId } from '../ui/inbox_header.js'
export type {
  InboxHeaderLabels,
  InboxScope,
  InboxTabProps,
  SelectionBarLabels,
} from '../ui/inbox_header.js'
// The "More actions" menu and the pause, for a custom header on any
// framework: give them `inbox.serverNow()` as `now`.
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
// The notification hours editor: the view of each day and the edits, as
// pure functions that return the next week.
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
