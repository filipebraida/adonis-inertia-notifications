import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { test } from '@japa/runner'
import ts from 'typescript'

import config from '../../tsdown.config.ts'
import { entryOf, type PartName } from '../../src/client/core/parts.ts'
import * as vue from '../../src/client/vue/index.ts'
import { BASE_URL } from '../helpers.ts'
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
  ArrivalToastsOption,
  NotificationCenterBadgeProps,
  NotificationCenterClasses,
  NotificationCenterEmptyProps,
  NotificationCenterErrorProps,
  NotificationCenterFooterProps,
  NotificationCenterHeaderProps,
  NotificationCenterLabels,
  NotificationCenterProps,
  NotificationCenterTriggerProps,
  InboxHeaderRenderProps,
  NotificationListProps,
  NotificationListLabels,
  NotificationListClasses,
  NotificationListInitial,
  NotificationListEmptyProps,
  NotificationListErrorProps,
  NotificationsProviderProps,
  NotificationsPage,
  InboxViewInitial,
  NotificationLabels,
  NotificationListPageProps,
  ProvidedLabels,
  TranslationOverrides,
  UsePush,
  PushState,
  PushDevice,
  PushLabels,
  PushDeviceView,
  OtherPushDevice,
} from '../../src/client/react/index.ts'
import type {
  InboxViewInitial as ClientInboxViewInitial,
  TranslationOverrides as ClientTranslationOverrides,
} from '../../src/client/core/index.ts'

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
  ArrivalToastsOption,
  NotificationCenterBadgeProps,
  NotificationCenterClasses,
  NotificationCenterEmptyProps,
  NotificationCenterErrorProps,
  NotificationCenterFooterProps,
  NotificationCenterHeaderProps,
  NotificationCenterLabels,
  NotificationCenterProps,
  NotificationCenterTriggerProps,
  InboxHeaderRenderProps,
  NotificationListProps,
  NotificationListLabels,
  NotificationListClasses,
  NotificationListInitial,
  NotificationListEmptyProps,
  NotificationListErrorProps,
  NotificationsProviderProps,
  NotificationsPage,
  InboxViewInitial,
  NotificationLabels,
  NotificationListPageProps,
  ProvidedLabels,
  TranslationOverrides,
  ClientInboxViewInitial,
  ClientTranslationOverrides,
  UsePush,
  PushState,
  PushDevice,
  PushLabels,
  PushDeviceView,
  OtherPushDevice,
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
    assert.deepEqual(
      Object.keys(client).sort(),
      [
        'DEFAULT_TRANSLATIONS',
        'InboxAbortedError',
        'InboxHttpError',
        'InboxTimeoutError',
        'actorsText',
        // The notification hours editor's logic.
        'addRange',
        'batchControls',
        'claimActionErrors',
        'claimRequestFailure',
        'createInertiaBindings',
        'createSeenTracker',
        'dayProblem',
        // The frequency column.
        'frequencyApplies',
        'frequencyCell',
        'frequencyColumn',
        'getNotificationsClient',
        'groupItems',
        'headerMenu',
        'hoursView',
        'inboxTabId',
        'inboxTabs',
        'initNotifications',
        'isLocked',
        'isSnoozed',
        'itemControls',
        'itemHref',
        'listHref',
        'listScope',
        // A panel of the app's own holds the arrival toasts while open.
        'openPanel',
        // Web push on this device: the device control's view model.
        'otherPushDevices',
        'pauseChoices',
        'pauseEnd',
        'pausedLine',
        'preferencesTable',
        'preferencesView',
        'pushDeviceView',
        // The tag of an item on a device, shared with the server.
        'pushTagOf',
        'receives',
        'removeRange',
        'reconnectingEventSource',
        'requestNotificationPermission',
        'resolveIcon',
        'runAction',
        'runBatchControl',
        'runItemAction',
        'runItemControl',
        'setIconResolver',
        'setRange',
        'setTranslations',
        'snoozeOptions',
        'snoozeTime',
        'stackedActors',
        'tabForKey',
        'toggleDay',
        'toggleSelected',
        'trans',
        'transmitAdapter',
        'unreadCount',
        'weekdayName',
        // The part factories.
        ...FACTORIES,
      ].sort()
    )
  })

  test('./react exposes the components, the hooks, toast and init helpers', ({ assert }) => {
    assert.deepEqual(
      Object.keys(react).sort(),
      [
        'DEFAULT_TRANSLATIONS',
        'InboxAbortedError',
        'InboxHeader',
        'InboxHttpError',
        'InboxTimeoutError',
        'ItemGroup',
        'NotificationCenter',
        'NotificationHoursEditor',
        'NotificationItem',
        'NotificationList',
        'NotificationPreferences',
        'NotificationsProvider',
        'PushDevices',
        'SelectionBar',
        'Toaster',
        'Tooltip',
        'actorsText',
        'batchControls',
        'claimActionErrors',
        'claimRequestFailure',
        'createSeenTracker',
        'getNotificationsClient',
        'groupItems',
        'inboxTabId',
        'inboxTabs',
        'initNotifications',
        'isSnoozed',
        'itemControls',
        'itemHref',
        'listHref',
        'listScope',
        'openPanel',
        'reconnectingEventSource',
        'requestNotificationPermission',
        'resolveIcon',
        'runAction',
        'runBatchControl',
        'runItemAction',
        'runItemControl',
        'setIconResolver',
        'setTranslations',
        'snoozeOptions',
        'snoozeTime',
        'stackedActors',
        'tabForKey',
        'toast',
        'toggleSelected',
        'trans',
        'transmitAdapter',
        'unreadCount',
        'useCounts',
        'useNotificationLabels',
        'useNotifications',
        'usePreferences',
        'usePush',
        'useSelection',
        'useToasts',
        // The part factories.
        ...FACTORIES,
      ].sort()
    )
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

  test('./react hands out the error class and the claim of the same client module', ({
    assert,
  }) => {
    // `error instanceof InboxHttpError` must hold whichever entry the app imports from.
    assert.strictEqual(react.InboxHttpError, client.InboxHttpError)
    assert.strictEqual(react.claimActionErrors, client.claimActionErrors)
    assert.strictEqual(react.claimRequestFailure, client.claimRequestFailure)
  })

  test('./react hands out the permission request of the client module', ({ assert }) => {
    assert.isFunction(client.requestNotificationPermission)
    assert.strictEqual(react.requestNotificationPermission, client.requestNotificationPermission)
  })
})

/** The factory of every part, in every barrel. */
const FACTORIES = [
  'alerts',
  'allParts',
  'announcements',
  'arrivalToasts',
  'counts',
  'crossTab',
  'inbox',
  'item',
  'preferences',
  'push',
  'realtime',
  'toasts',
]

interface Entry {
  subpath: string
  /** Under `src/client`, without the extension. */
  source: string
  /** The barrel of the same layer, which hands out the same objects. */
  barrel: 'core' | 'react' | 'vue'
  values: string[]
  types: string[]
}

const clientEntry = (
  name: string,
  values: string[],
  types: string[] = [],
  file = name.replace('-', '_')
): Entry => ({
  subpath: `./client/${name}`,
  source: `entries/${file}`,
  barrel: 'core',
  values,
  types,
})

const TOASTER = {
  values: ['NotificationsProvider', 'Toaster', 'initNotifications', 'toast', 'useToasts'],
  types: [
    'InitOptions',
    'NotificationsClient',
    'NotificationsPage',
    'NotificationsProviderProps',
    'ToastActions',
    'ToastClasses',
    'ToastComponentProps',
    'ToastFunction',
    'ToastRenderHelpers',
    'ToasterLabels',
    'ToasterProps',
  ],
}
const COUNTS = { values: ['useCounts'], types: ['InboxCounts', 'UseCounts'] }
const INBOX = {
  values: [
    'InboxHeader',
    'ItemGroup',
    'NotificationCenter',
    'NotificationItem',
    'NotificationList',
    'SelectionBar',
    'Tooltip',
    'useNotifications',
    'useSelection',
  ],
  types: [
    'InboxActions',
    'InboxClasses',
    'InboxHeaderClasses',
    'InboxHeaderPauseChoice',
    'InboxHeaderProps',
    'InboxHeaderRenderProps',
    'InboxSharedActions',
    'InboxViewActions',
    'ItemGroupProps',
    'NotificationCenterBadgeProps',
    'NotificationCenterClasses',
    'NotificationCenterEmptyProps',
    'NotificationCenterErrorProps',
    'NotificationCenterFooterProps',
    'NotificationCenterHeaderProps',
    'NotificationCenterLabels',
    'NotificationCenterProps',
    'NotificationCenterTriggerProps',
    'NotificationItemProps',
    'NotificationListClasses',
    'NotificationListEmptyProps',
    'NotificationListErrorProps',
    'NotificationListInitial',
    'NotificationListLabels',
    'NotificationListProps',
    'Selection',
    'SelectionBarProps',
    'TooltipProps',
    'UseNotificationsOptions',
  ],
}
const PREFERENCES = {
  values: [
    'NotificationHoursEditor',
    'NotificationPreferences',
    'PushDevices',
    'usePreferences',
    'usePush',
  ],
  types: [
    'NotificationHoursClasses',
    'NotificationHoursEditorProps',
    'NotificationPreferencesProps',
    'PreferencesClasses',
    'PushDevicesProps',
    'UsePreferences',
    'UsePreferencesOptions',
    'UsePush',
  ],
}

const frameworkEntries = (barrel: 'react' | 'vue'): Entry[] =>
  (
    [
      ['toaster', TOASTER, barrel === 'vue' ? ['UseToasts'] : []],
      ['counts', COUNTS, []],
      ['inbox', INBOX, barrel === 'vue' ? ['ItemSlotProps', 'UseNotifications'] : []],
      ['preferences', PREFERENCES, []],
    ] as const
  ).map(([name, list, own]) => ({
    subpath: `./${barrel}/${name}`,
    source: `${barrel}/entries/${name}`,
    barrel,
    values: list.values,
    types: [...list.types, ...own],
  }))

const ENTRIES: Entry[] = [
  clientEntry(
    'toasts',
    ['claimRequestFailure', 'toasts'],
    ['ErrorToastsOption', 'ToastSettings', 'ToastsOptions']
  ),
  clientEntry('counts', ['counts'], ['CountsOptions']),
  clientEntry('item', ['item']),
  clientEntry(
    'realtime',
    ['realtime', 'reconnectingEventSource', 'transmitAdapter'],
    [
      'RealtimeAdapter',
      'RealtimePartOptions',
      'ReconnectingEventSourceOptions',
      'TransmitLike',
      'TransmitSource',
      'TransmitSubscriptionLike',
    ]
  ),
  clientEntry(
    'arrival-toasts',
    ['arrivalToasts', 'openPanel'],
    ['ArrivalToastsOption', 'ArrivalToastsOptions']
  ),
  clientEntry('cross-tab', ['crossTab']),
  clientEntry('announcements', ['announcements']),
  clientEntry('inbox', ['inbox']),
  clientEntry('preferences', ['preferences']),
  clientEntry('push', ['push']),
  clientEntry('alerts', ['alerts', 'requestNotificationPermission'], ['AlertsOptions']),
  clientEntry('all', ['allParts'], ['AllPartsOptions']),
  ...frameworkEntries('react'),
  ...frameworkEntries('vue'),
]

// The types that come with the parts, which /client, /react and /vue all export.
const PART_TYPES = [
  'AllPartsOptions',
  'ArrivalToastsOption',
  'ArrivalToastsOptions',
  'CountsOptions',
  'InitOptions',
  'NotificationsClient',
  'NotificationsPart',
  'PartContext',
  'PartName',
  'RealtimePartOptions',
  'RuntimeOptions',
  'ToastsOptions',
]
const ROOT = fileURLToPath(BASE_URL)
const PKG = JSON.parse(readFileSync(`${ROOT}package.json`, 'utf8'))
const PART_NAMES: PartName[] = [
  'toasts',
  'counts',
  'item',
  'realtime',
  'arrivalToasts',
  'crossTab',
  'announcements',
  'inbox',
  'preferences',
  'push',
  'alerts',
]
const sourceOf = (entry: Entry) => `${ROOT}src/client/${entry.source}.ts`

let entryTypes: Map<string, string[]> | undefined

/** Every name each entry exports, types included, read by the TypeScript checker (once). */
function entryNames(): Map<string, string[]> {
  if (entryTypes) return entryTypes
  const files = ENTRIES.map(sourceOf)
  const program = ts.createProgram(files, {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ESNext,
    jsx: ts.JsxEmit.ReactJSX,
    noEmit: true,
    skipLibCheck: true,
    allowImportingTsExtensions: true,
  })
  const checker = program.getTypeChecker()
  entryTypes = new Map(
    ENTRIES.map((entry) => {
      const source = program.getSourceFile(sourceOf(entry))
      const symbol = source && checker.getSymbolAtLocation(source)
      const names = symbol ? checker.getExportsOfModule(symbol).map((s) => s.name) : []
      return [entry.subpath, names.sort()]
    })
  )
  return entryTypes
}

const barrels = { core: client, react, vue } as Record<Entry['barrel'], Record<string, unknown>>

test.group('one entry per part', () => {
  test('the barrels hand out every part factory', ({ assert }) => {
    for (const [name, barrel] of Object.entries(barrels)) {
      for (const factory of FACTORIES) {
        assert.isFunction(barrel[factory], `${name}.${factory}`)
        assert.strictEqual(barrel[factory], client[factory as keyof typeof client], factory)
      }
    }
  })

  test('the framework barrels export the part types of /client', ({ assert }) => {
    const files = ['core', 'react', 'vue'].map((layer) => `${ROOT}src/client/${layer}/index.ts`)
    const program = ts.createProgram(files, {
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      target: ts.ScriptTarget.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
      noEmit: true,
      skipLibCheck: true,
      allowImportingTsExtensions: true,
    })
    const checker = program.getTypeChecker()
    const exported = (file: string) => {
      const symbol = checker.getSymbolAtLocation(program.getSourceFile(file)!)!
      return checker.getExportsOfModule(symbol).map((s) => s.name)
    }
    const core = exported(files[0])
    for (const file of files.slice(1)) {
      const names = exported(file)
      for (const type of PART_TYPES) {
        assert.include(core, type)
        assert.include(names, type, `${file}: ${type}`)
      }
    }
  }).timeout(60_000)

  test('{$self.subpath} exports exactly its values')
    .with(ENTRIES)
    .run(async ({ assert }, entry) => {
      const module = await import(pathToFileURL(sourceOf(entry)).href)
      assert.deepEqual(Object.keys(module).sort(), [...entry.values].sort())
      // The same objects as the barrel: one module instance whichever path the app takes.
      for (const name of entry.values) {
        assert.strictEqual(module[name], barrels[entry.barrel][name], name)
      }
    })

  test('{$self.subpath} exports exactly its types')
    .with(ENTRIES)
    .run(({ assert }, entry) => {
      const names = entryNames().get(entry.subpath)!
      assert.deepEqual(
        names.filter((name) => !entry.values.includes(name)),
        [...entry.types].sort()
      )
    })
    .timeout(60_000)

  test('{$self.subpath} is in the exports map, next to its source')
    .with(ENTRIES)
    .run(({ assert }, entry) => {
      assert.deepEqual(PKG.exports[entry.subpath], {
        types: `./build/src/client/${entry.source}.d.ts`,
        default: `./build/src/client/${entry.source}.js`,
      })
      assert.isTrue(existsSync(sourceOf(entry)), entry.source)
    })

  test('a missing part names an entry the package exports', ({ assert }) => {
    for (const name of PART_NAMES) {
      const subpath = entryOf(name).replace('adonis-inertia-notifications/', './')
      assert.isTrue(Object.hasOwn(PKG.exports, subpath), name)
      assert.include(
        ENTRIES.map((entry) => entry.subpath),
        subpath
      )
    }
  })

  test('the entries are in the build', ({ assert }) => {
    const built = new Set(
      (config as { entry: string[] }).entry.map((file) =>
        file.replace(/^\.\//, '').replace(/\.ts$/, '')
      )
    )
    for (const entry of ENTRIES) {
      assert.isTrue(built.has(`src/client/${entry.source}`), entry.source)
    }
  })
})
