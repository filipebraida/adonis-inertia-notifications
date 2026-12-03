/**
 * Compile-only (`pnpm typecheck`, tsconfig.types.json): what `inbox.page()`
 * returns must go into `inertia.render()` of a page whose props are declared
 * with `NotificationListPageProps`, and those props into `<NotificationList
 * initial>`, without a cast. It is never executed.
 */
import type { JSONDataTypes } from '@adonisjs/core/types/transformers'
import type { AsPageProps, ComponentProps } from '@adonisjs/inertia/types'

import type { InboxPageProps } from '../../index.js'
import type { NotificationListInitial } from '../../src/client/react/index.js'
import type {
  ActionData,
  InboxItem,
  InboxResult,
  InboxSharedProp,
  NotificationListPageProps,
  PreferencesResponse,
  PreferencesUpdate,
} from '../../src/wire.js'

/** Fails to compile unless `Value` is assignable to `Target`. */
type Assignable<Value extends Target, Target> = Value

// Every shape a page prop nests is JSON as AdonisJS' transformers define it.
export type ItemIsJson = Assignable<InboxItem, JSONDataTypes>
export type ActionIsJson = Assignable<ActionData, JSONDataTypes>
export type ResultIsJson = Assignable<InboxResult, JSONDataTypes>
export type SharedPropIsJson = Assignable<InboxSharedProp, JSONDataTypes>

// Preferences can be handed to a page as a prop (no spinner before the
// table on the server render), and the shared prop keeps being JSON with
// the pause and preferences fields set.
export type PreferencesAreJson = Assignable<PreferencesResponse, JSONDataTypes>
export type PreferencesArePageProps = Assignable<
  { preferences: PreferencesResponse },
  ComponentProps
>
export type UpdateIsJson = Assignable<PreferencesUpdate, JSONDataTypes>
export const sharedWithPause = {
  pause: { presets: [30, 'tomorrow'] },
  preferences: true,
} satisfies Pick<InboxSharedProp, 'pause' | 'preferences'>
export const sharedWithoutPause: Pick<InboxSharedProp, 'pause'> = { pause: null }

// The page's props are what `@adonisjs/inertia` 5 asks of a component
// (`InertiaPages[page] extends ComponentProps`, a record of JSON values)...
export type PagePropsAreComponentProps = Assignable<NotificationListPageProps, ComponentProps>

// ...and `inertia.render(page, props)` takes `AsPageProps` of them: the
// result of `inbox.page()` (a scroll prop for `notifications`) is one.
export type PageResultRenders = Assignable<InboxPageProps, AsPageProps<NotificationListPageProps>>

// The component reads the same props as its first page.
export type PagePropsAreInitial = Assignable<NotificationListPageProps, NotificationListInitial>

// The list page can be the Snoozed tab (fails if `'snoozed'` leaves the union).
export const SnoozedFilter: NotificationListPageProps['filter'] = 'snoozed'

export function renders(
  render: (props: AsPageProps<NotificationListPageProps>) => void,
  page: InboxPageProps
) {
  render(page)
}

export function rejectsWhatIsNotJson() {
  // The checks bite: a function is not JSON, so an item carrying one is refused.
  // @ts-expect-error a function is not a JSON value
  const bad: Assignable<{ meta: { fn: () => void } }, JSONDataTypes> = { meta: { fn: () => {} } }
  return bad
}

export function rejectsIncompleteProps(
  render: (props: AsPageProps<NotificationListPageProps>) => void,
  page: Omit<InboxPageProps, 'revision'>
) {
  // And `AsPageProps` is the real constraint, not `any`: props missing a key are refused.
  // @ts-expect-error `revision` is required
  render(page)
}
