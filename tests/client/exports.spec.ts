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
  ToasterLabels,
  ToasterProps,
  ToastPosition,
  ToastRenderHelpers,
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
  ToasterLabels,
  ToasterProps,
  ToastPosition,
  ToastRenderHelpers,
]

test.group('public exports', () => {
  test('./client exposes only the app-facing api', ({ assert }) => {
    // Stores, http and realtime plumbing are internal: changing them must
    // not be a breaking release.
    assert.deepEqual(Object.keys(client).sort(), [
      'DEFAULT_TRANSLATIONS',
      'InboxHttpError',
      'createInertiaBindings',
      'getNotificationsClient',
      'initNotifications',
      'resolveIcon',
      'runAction',
      'setIconResolver',
      'setTranslations',
      'trans',
      'transmitAdapter',
    ])
  })

  test('./react exposes the Toaster, the hooks, toast and init helpers', ({ assert }) => {
    assert.deepEqual(Object.keys(react).sort(), [
      'Toaster',
      'getNotificationsClient',
      'initNotifications',
      'runAction',
      'toast',
      'transmitAdapter',
      'useNotifications',
      'useToasts',
    ])
  })
})
