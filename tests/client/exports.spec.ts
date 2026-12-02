import { test } from '@japa/runner'

import * as client from '../../src/client/core/index.ts'
import type {
  BindingsOptions,
  InboxApi,
  InboxFilter,
  InboxState,
  InertiaBindings,
  InitOptions,
  NotificationsClient,
  RealtimeAdapter,
  RequestFailure,
  ToastApi,
  ToastState,
} from '../../src/client/core/index.ts'
import * as react from '../../src/client/react/index.ts'
import type {
  ActionData,
  InboxCounts,
  InboxFilter as ReactInboxFilter,
  InboxItem,
  IconComponent,
  ReactIconResolver,
  ToastClasses,
  ToastComponentProps,
  ToastData,
  InboxClasses,
  InboxGroup,
  InboxItemLabels,
  ItemControl,
  ItemGroupProps,
  NotificationItemProps,
  TooltipProps,
  InboxHeaderProps,
  InboxHeaderClasses,
  InboxHeaderLabels,
  InboxScope,
  InboxTabProps,
  Selection,
  SelectionBarLabels,
  SelectionBarProps,
  ToasterLabels,
  ToasterProps,
  ToastPosition,
  ToastRenderHelpers,
  TranslationKey,
  TranslationOverrideKey,
  TranslationParams,
  TranslationValue,
  ToastType,
  IconContext,
  IconResolverFn,
  ActionClick,
  ErrorToastContent,
  ErrorToastEntry,
  ErrorToastMessages,
  ToastFunction,
  VisibleToast,
} from '../../src/client/react/index.ts'

// Compile-time only: the public types must stay importable.
export type PublicTypes = [
  BindingsOptions,
  InboxApi,
  InboxFilter,
  InboxState,
  InertiaBindings,
  InitOptions,
  NotificationsClient,
  RealtimeAdapter,
  RequestFailure,
  ToastApi,
  ToastState,
  ActionData,
  InboxCounts,
  ReactInboxFilter,
  InboxItem,
  ToastData,
  IconComponent,
  ReactIconResolver,
  ToastClasses,
  ToastComponentProps,
  InboxClasses,
  InboxGroup,
  InboxItemLabels,
  ItemControl,
  ItemGroupProps,
  NotificationItemProps,
  TooltipProps,
  InboxHeaderProps,
  InboxHeaderClasses,
  InboxHeaderLabels,
  InboxScope,
  InboxTabProps,
  Selection,
  SelectionBarLabels,
  SelectionBarProps,
  ToasterLabels,
  ToasterProps,
  ToastPosition,
  ToastRenderHelpers,
  TranslationKey,
  TranslationOverrideKey,
  TranslationParams,
  TranslationValue,
  ToastType,
  IconContext,
  IconResolverFn,
  ActionClick,
  ErrorToastContent,
  ErrorToastEntry,
  ErrorToastMessages,
  ToastFunction,
  VisibleToast,
]

/** Compile-time: the store's internal hooks are not part of the public `ToastApi`. */
export function internalsStayInternal(api: ToastApi) {
  // @ts-expect-error `attach` is internal (Toaster and useToasts only)
  api.attach(null)
  // @ts-expect-error neither is the old name of `runAction`
  api.runToastAction('id', 0)
}

test.group('public exports', () => {
  test('./client exposes only the app-facing api', ({ assert }) => {
    // Stores, http and realtime plumbing are internal: changing them must
    // not be a breaking release.
    assert.deepEqual(Object.keys(client).sort(), [
      'DEFAULT_TRANSLATIONS',
      'InboxHttpError',
      'batchControls',
      'createInertiaBindings',
      'createSeenTracker',
      'getNotificationsClient',
      'groupItems',
      'inboxTabId',
      'inboxTabs',
      'initNotifications',
      'itemControls',
      'itemHref',
      'listHref',
      'listScope',
      'resolveIcon',
      'runAction',
      'runItemAction',
      'runItemControl',
      'setIconResolver',
      'setTranslations',
      'tabForKey',
      'toggleSelected',
      'trans',
      'transmitAdapter',
      'unreadCount',
    ])
  })

  test('./react exposes the components, the hooks, toast and init helpers', ({ assert }) => {
    assert.deepEqual(Object.keys(react).sort(), [
      'DEFAULT_TRANSLATIONS',
      'InboxHeader',
      'ItemGroup',
      'NotificationItem',
      'SelectionBar',
      'Toaster',
      'Tooltip',
      'batchControls',
      'createSeenTracker',
      'getNotificationsClient',
      'groupItems',
      'inboxTabId',
      'inboxTabs',
      'initNotifications',
      'itemControls',
      'itemHref',
      'listHref',
      'listScope',
      'resolveIcon',
      'runAction',
      'runItemAction',
      'runItemControl',
      'setIconResolver',
      'setTranslations',
      'tabForKey',
      'toast',
      'toggleSelected',
      'trans',
      'transmitAdapter',
      'unreadCount',
      'useNotifications',
      'useSelection',
      'useToasts',
    ])
  })

  test('./react hands custom toast components the same translations and icons', ({ assert }) => {
    // One module instance: a resolver or a translation set through either
    // entry is the one the Toaster reads.
    assert.strictEqual(react.setTranslations, client.setTranslations)
    assert.strictEqual(react.trans, client.trans)
    assert.strictEqual(react.setIconResolver, client.setIconResolver)
    assert.strictEqual(react.resolveIcon, client.resolveIcon)
    assert.strictEqual(react.DEFAULT_TRANSLATIONS, client.DEFAULT_TRANSLATIONS)
  })
})
