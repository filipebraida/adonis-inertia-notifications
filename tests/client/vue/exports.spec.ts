import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { test } from '@japa/runner'
import ts from 'typescript'

import * as client from '../../../src/client/core/index.ts'
import * as react from '../../../src/client/react/index.ts'
import * as vue from '../../../src/client/vue/index.ts'
import { BASE_URL } from '../../helpers.ts'

/**
 * `./vue` and `./react` hand out the same names (decision 12): the same
 * values at runtime, the same types at compile time, apart from the icon
 * resolver type each framework names after itself. `tests/types/vue_parity.ts`
 * is the compile-time witness; this spec keeps both lists complete.
 */

/** Only in one entry, for good. */
const REACT_ONLY = ['ReactIconResolver']
/**
 * The Vue-only type names: its icon resolver, and the return types of the
 * composables (a React hook returns `InboxState`-shaped values an app can
 * name already; Vue's refs need a name of their own).
 */
const VUE_ONLY = ['VueIconResolver', 'UseNotifications', 'UseToasts']

/**
 * Flipped to `true` by the last task of Stage 8 (Task 6): from then on
 * `PENDING_VUE` must be empty.
 */
const STAGE_8_COMPLETE = false

/**
 * Not in `./vue` yet: the components of the later tasks of Stage 8 and
 * their types. Each task removes the names it adds; empty at the end.
 */
export const PENDING_VUE: readonly string[] = [
  // Task 3: the item, the group, the header and the selection bar.
  'NotificationItem',
  'NotificationItemProps',
  'ItemGroup',
  'ItemGroupProps',
  'InboxHeader',
  'InboxHeaderPauseChoice',
  'InboxHeaderProps',
  'InboxHeaderRenderProps',
  'SelectionBar',
  'SelectionBarProps',
  // Task 4: the notification center.
  'NotificationCenter',
  'NotificationCenterBadgeProps',
  'NotificationCenterEmptyProps',
  'NotificationCenterErrorProps',
  'NotificationCenterFooterProps',
  'NotificationCenterHeaderProps',
  'NotificationCenterLabels',
  'NotificationCenterProps',
  'NotificationCenterTriggerProps',
  // Task 5: the list page.
  'NotificationList',
  'NotificationListEmptyProps',
  'NotificationListErrorProps',
  'NotificationListInitial',
  'NotificationListLabels',
  'NotificationListProps',
  // Task 6: preferences, push devices and hours.
  'NotificationPreferences',
  'NotificationPreferencesProps',
  'PushDevices',
  'PushDevicesProps',
  'NotificationHoursEditor',
  'NotificationHoursClasses',
  'NotificationHoursEditorProps',
  'usePreferences',
  'UsePreferences',
  'UsePreferencesOptions',
  'usePush',
  'UsePush',
]

let names: { react: string[]; vue: string[] } | undefined

/** Every name an entry exports, types included, read by the TypeScript checker (once). */
function exportedNames(): { react: string[]; vue: string[] } {
  names ??= readExportedNames()
  return names
}

function readExportedNames(): { react: string[]; vue: string[] } {
  const root = fileURLToPath(BASE_URL)
  const entries = {
    react: `${root}src/client/react/index.ts`,
    vue: `${root}src/client/vue/index.ts`,
  }
  const program = ts.createProgram(Object.values(entries), {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ESNext,
    jsx: ts.JsxEmit.ReactJSX,
    noEmit: true,
    skipLibCheck: true,
    allowImportingTsExtensions: true,
  })
  const checker = program.getTypeChecker()
  const of = (file: string) => {
    const source = program.getSourceFile(file)!
    const symbol = checker.getSymbolAtLocation(source)!
    return checker
      .getExportsOfModule(symbol)
      .map((s) => s.name)
      .sort()
  }
  return { react: of(entries.react), vue: of(entries.vue) }
}

test.group('./vue exports', () => {
  test('the same value names as ./react, apart from the pending ones', ({ assert }) => {
    const expected = Object.keys(react)
      .filter((name) => !PENDING_VUE.includes(name))
      .sort()
    assert.deepEqual(Object.keys(vue).sort(), expected)
  })

  test('the same type names as ./react, apart from each framework’s own', ({ assert }) => {
    const { react: reactNames, vue: vueNames } = exportedNames()
    assert.deepEqual(
      vueNames.filter((name) => !VUE_ONLY.includes(name)),
      reactNames.filter((name) => !REACT_ONLY.includes(name) && !PENDING_VUE.includes(name))
    )
    for (const name of VUE_ONLY) assert.include(vueNames, name)
  }).timeout(60_000)

  // Review m10: a typo or a renamed React name in the list would pass silently.
  test('every pending name is one ./react exports', ({ assert }) => {
    const { react: reactNames } = exportedNames()
    assert.deepEqual(
      PENDING_VUE.filter((name) => !reactNames.includes(name)),
      []
    )
  }).timeout(60_000)

  test('nothing is pending once Stage 8 is complete', ({ assert }) => {
    if (STAGE_8_COMPLETE) assert.deepEqual(PENDING_VUE, [])
    else assert.isAbove(PENDING_VUE.length, 0, 'empty: flip STAGE_8_COMPLETE')
  })

  // Review m10: the compile-time witness lists every type name of ./vue, no more.
  test('tests/types/vue_parity.ts imports every type-only name of ./vue', ({ assert }) => {
    const { vue: vueNames } = exportedNames()
    const typeOnly = vueNames.filter((name) => !(name in vue)).sort()
    const source = readFileSync(
      fileURLToPath(new URL('tests/types/vue_parity.ts', BASE_URL)),
      'utf8'
    )
    const list = source.slice(source.indexOf('import type {') + 13, source.indexOf('} from'))
    const imported = list
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
      .sort()
    assert.deepEqual(imported, typeOnly)
  }).timeout(60_000)

  test('the pending names are still missing from ./vue', ({ assert }) => {
    // A task that adds one must take it off the list.
    const { vue: vueNames } = exportedNames()
    assert.deepEqual(
      PENDING_VUE.filter((name) => vueNames.includes(name)),
      []
    )
  }).timeout(60_000)

  test('toast, runAction and the core helpers are the same objects in every entry', ({
    assert,
  }) => {
    assert.strictEqual(vue.toast, react.toast)
    assert.strictEqual(vue.runAction, react.runAction)
    for (const name of [
      'setTranslations',
      'trans',
      'setIconResolver',
      'resolveIcon',
      'DEFAULT_TRANSLATIONS',
      'InboxHttpError',
      'claimActionErrors',
      'getNotificationsClient',
      'requestNotificationPermission',
    ] as const) {
      assert.strictEqual(vue[name], client[name], name)
    }
  })
})
