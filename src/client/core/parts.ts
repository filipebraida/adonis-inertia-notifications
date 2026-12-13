import type { InboxSharedProp } from '../../wire.js'
import type { ArrivalToastsOption } from './arrival_toasts.js'
import type { AlertsOptions } from './browser_alerts.js'
import type { ErrorToastsOption } from './error_toasts.js'
import type { InboxHttp } from './http.js'
import type { CountsHandle, InboxCountsApi } from './inbox_counts.js'
import type { InboxItemsApi, ItemsHandle } from './inbox_items.js'
import type { InboxApi } from './inbox_store.js'
import type { InertiaBindings, PageSource } from './inertia.js'
import type { PreferencesStore } from './preferences_store.js'
import type { PushStore } from './push_store.js'
import type { RealtimeChannels } from './realtime.js'
import type { ToastApi } from './toast_store.js'

export type PartName =
  | 'toasts'
  | 'counts'
  | 'item'
  | 'realtime'
  | 'arrivalToasts'
  | 'crossTab'
  | 'announcements'
  | 'inbox'
  | 'preferences'
  | 'push'
  | 'alerts'

/** A page's prop as the `counts` part took it. */
export interface CountsPage {
  /** `null`: signed out. */
  prop: InboxSharedProp | null
  source: PageSource
}

/** What the `counts` part hands to the parts that require it. */
export interface CountsPartApi extends CountsHandle {
  /** The requests of the counts, the item, the lists and the preferences. */
  http: InboxHttp
  /** Another client of the same routes, aborted on its own (push keeps its requests). */
  createHttp(): InboxHttp
  /** Where requests read the realtime connection's id from, so the server skips the echo. */
  setUid(uid: () => string | null): void
  /** Each page's prop, once the counts took it. Returns the function that stops it. */
  onPage(listener: (page: CountsPage) => void): () => void
  /** The last page whose prop the counts took, `null` before one. */
  lastPage(): CountsPage | null
}

/** What the `item` part hands to the parts that require it. */
export interface ItemPartApi extends ItemsHandle {
  /** The counts and the item as one object (see `countsWithItem`). */
  withCounts: InboxCountsApi & InboxItemsApi
}

/** What each part hands to the parts that require it (`undefined`: nothing). */
export interface PartApis {
  toasts: ToastApi
  counts: CountsPartApi
  item: ItemPartApi
  realtime: RealtimeChannels
  arrivalToasts: undefined
  crossTab: undefined
  announcements: undefined
  inbox: InboxApi
  preferences: PreferencesStore
  push: PushStore
  alerts: undefined
}

/** Options that can change while the client runs. */
export interface RuntimeOptions {
  /** See the `toasts` part's `errorToasts`; `undefined` leaves the current setting. */
  errorToasts?: ErrorToastsOption
  /** See the `arrivalToasts` part; `undefined` leaves the current setting. */
  arrivalToasts?: ArrivalToastsOption
  /** See the `alerts` part; an option left out keeps its value. */
  alerts?: AlertsOptions
}

/** What a part sees while it starts. */
export interface PartContext {
  bindings: InertiaBindings
  /** Flash key the server puts toasts under. */
  flashKey: string
  /** The api of a registered part; throws when the part is not registered. */
  get<K extends keyof PartApis>(name: K): PartApis[K]
  has(name: PartName): boolean
  onPage: InertiaBindings['onPage']
}

/** What a part leaves running. */
export interface PartSetup<K extends PartName = PartName> {
  api?: PartApis[K]
  /** Takes the runtime options this part owns, one at a time. */
  configure?(opts: RuntimeOptions): void
  destroy(): void
}

export interface NotificationsPart<K extends PartName = PartName> {
  readonly name: K
  /** Parts that must start before this one. */
  readonly requires: readonly PartName[]
  /** The options the part was made with; a repeated `initNotifications()` compares them. */
  readonly options?: object
  setup(ctx: PartContext): PartSetup<K>
}

export interface InitOptions {
  /** The parts this page uses, in any order: each starts after the parts it requires. */
  parts: NotificationsPart[]
  /** Flash key the server puts toasts under. Defaults to 'notifications'. */
  flashKey?: string
}

export interface NotificationsClient {
  /** With the `toasts` part. */
  toast?: ToastApi
  /** With the `counts` part. */
  counts?: InboxCountsApi
  /** With the `item` part. */
  item?: InboxItemsApi
  /** With the `inbox` part. */
  inbox?: InboxApi
  /** The user's preferences table, with the `preferences` part. Reset when the inbox changes hands. */
  preferences?: PreferencesStore
  /** Web push on this device, with the `push` part. Reset when the inbox changes hands. */
  push?: PushStore
  /**
   * The Inertia bindings the client runs on, used by the bound `runAction`.
   * @internal
   */
  bindings: InertiaBindings
  /** Starts a part after init (a page loaded later). A part already registered by name is skipped. */
  use(part: NotificationsPart): void
  has(name: PartName): boolean
  /** Changes options without re-creating the client. Ignored after `destroy()`. */
  configure(opts: RuntimeOptions): void
  destroy(): void
}

const LOG_PREFIX = '[adonis-inertia-notifications]'

/** The entry a part's factory comes from: `arrivalToasts` is `client/arrival-toasts`. */
export function entryOf(name: PartName): string {
  const path = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
  return `adonis-inertia-notifications/client/${path}`
}

/** The part each runtime option belongs to, in the order `configure()` applies them. */
const OPTION_OWNERS: Record<keyof RuntimeOptions, PartName> = {
  errorToasts: 'toasts',
  arrivalToasts: 'arrivalToasts',
  alerts: 'alerts',
}

/** Options `configure()` merges into the current ones rather than replacing them. */
const MERGED: ReadonlySet<string> = new Set(['alerts'])

/** Inline objects (`toasts: { limit: 3 }`) compare by their entries, not by reference. */
function sameValue(a: unknown, b: unknown) {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  return (
    ka.length === kb.length &&
    ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k])
  )
}

/** A key left out and one set to `undefined` are the same option. */
function sameOptions(a: Record<string, unknown>, b: Record<string, unknown>) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every((key) => sameValue(a[key], b[key]))
}

/** Parts `allParts()` still starts for the apps that read them from the client. */
const kept = new WeakSet<NotificationsPart>()

/** Internal: marks a part `allParts()` starts only until 0.10 (see `askedFor`). */
export function keptForNow<K extends PartName>(part: NotificationsPart<K>): NotificationsPart<K> {
  kept.add(part)
  return part
}

/** Internal: what a component tells the client before it reads a part. */
const asking = new WeakMap<NotificationsClient, (name: PartName) => void>()

/** Internal: a component reads `name`, so the client does not warn about it. */
export function askedFor(client: NotificationsClient, name: PartName): void {
  asking.get(client)?.(name)
}

/** The first part of each name; one the app listed itself wins over one `allParts()` keeps. */
function byName(parts: readonly NotificationsPart[]) {
  const named = new Map<PartName, NotificationsPart>()
  for (const part of parts) {
    const first = named.get(part.name)
    if (!first || (kept.has(first) && !kept.has(part))) named.set(part.name, part)
  }
  return named
}

export interface PartsClient {
  client: NotificationsClient
  /** Whether a repeated init asks for the same parts, with the same options. */
  matches(opts: InitOptions): boolean
}

/**
 * A client over the parts `opts` lists. `onDestroy` runs once, after every
 * part stopped.
 */
export function createPartsClient(
  bindings: InertiaBindings,
  opts: InitOptions,
  onDestroy: (client: NotificationsClient) => void
): PartsClient {
  const flashKey = opts.flashKey ?? 'notifications'
  // In start order; `destroy()` walks it backwards.
  const running = new Map<PartName, PartSetup>()
  const warned = new Set<string>()
  let destroyed = false

  const ctx: PartContext = {
    bindings,
    flashKey,
    onPage: bindings.onPage,
    has: (name) => running.has(name),
    get<K extends keyof PartApis>(name: K): PartApis[K] {
      const setup = running.get(name)
      if (!setup) throw new Error(`${LOG_PREFIX} the "${name}" part is not registered`)
      return setup.api as PartApis[K]
    },
  }

  const client: NotificationsClient = {
    bindings,
    use(part) {
      if (destroyed) return
      start([part])
    },
    has: (name) => running.has(name),
    configure(changes) {
      if (destroyed) return
      for (const key of Object.keys(OPTION_OWNERS) as Array<keyof RuntimeOptions>) {
        const value = changes[key]
        if (value === undefined) continue
        const owner = OPTION_OWNERS[key]
        const setup = running.get(owner)
        if (!setup) {
          if (!warned.has(key)) {
            warned.add(key)
            console.warn(`${LOG_PREFIX} configure(): "${key}" needs the "${owner}" part`)
          }
          continue
        }
        setup.configure?.({ [key]: value })
        // Keep the recorded options current, or a repeated init (HMR) warns.
        const recorded = initial.get(owner)
        if (recorded) {
          recorded[key] = MERGED.has(key)
            ? { ...(recorded[key] as object | undefined), ...(value as object) }
            : value
        }
      }
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      for (const setup of [...running.values()].reverse()) setup.destroy()
      onDestroy(client)
    },
  }

  // The parts `allParts()` starts only until 0.10, and those a component asked for.
  const keptRunning = new Set<PartName>()
  const asked = new Set<PartName>()
  asking.set(client, (name) => asked.add(name))

  /** `client.inbox` and `client.preferences`: read by the app, they warn while `allParts()` alone starts them. */
  function exposeKept(field: 'inbox' | 'preferences', name: PartName, api: unknown) {
    if (api === undefined || !keptRunning.has(name)) {
      Object.defineProperty(client, field, {
        value: api,
        writable: true,
        configurable: true,
        enumerable: true,
      })
      return
    }
    Object.defineProperty(client, field, {
      configurable: true,
      enumerable: true,
      get() {
        if (!asked.has(name) && !warned.has(`kept:${name}`)) {
          warned.add(`kept:${name}`)
          console.warn(
            `${LOG_PREFIX} client.${field}: from 0.10, allParts() leaves the "${name}" part out, and the components start it when they need it. To keep reading client.${field} here, add ${name}() from '${entryOf(name)}' to parts.`
          )
        }
        return api
      },
    })
  }

  function expose(name: PartName, api: unknown) {
    if (name === 'toasts') client.toast = api as ToastApi | undefined
    else if (name === 'counts') client.counts = (api as CountsHandle | undefined)?.api
    else if (name === 'item') client.item = (api as ItemsHandle | undefined)?.api
    else if (name === 'inbox') exposeKept('inbox', name, api)
    else if (name === 'preferences') exposeKept('preferences', name, api)
    else if (name === 'push') client.push = api as PushStore | undefined
  }

  /**
   * The new parts in an order where each comes after what it requires. Throws,
   * before any part starts, when a required part is neither running nor among
   * them, or when parts require each other.
   */
  function order(parts: readonly NotificationsPart[]) {
    const batch = byName(parts.filter((part) => !running.has(part.name)))
    const sorted: NotificationsPart[] = []
    const state = new Map<PartName, 'visiting' | 'done'>()
    const visit = (part: NotificationsPart, path: PartName[]) => {
      const seen = state.get(part.name)
      if (seen === 'done') return
      if (seen === 'visiting') {
        const loop = [...path.slice(path.indexOf(part.name)), part.name]
        throw new Error(
          `${LOG_PREFIX} the ${loop.map((n) => `"${n}"`).join(' → ')} parts need each other`
        )
      }
      state.set(part.name, 'visiting')
      for (const need of part.requires) {
        if (running.has(need)) continue
        const dependency = batch.get(need)
        if (!dependency) {
          throw new Error(
            `${LOG_PREFIX} the "${part.name}" part needs "${need}": add ${need}() from '${entryOf(need)}'`
          )
        }
        visit(dependency, [...path, part.name])
      }
      state.set(part.name, 'done')
      sorted.push(part)
    }
    for (const part of batch.values()) visit(part, [])
    return sorted
  }

  /** Starts the parts; one that throws stops the ones this call started. */
  function start(parts: readonly NotificationsPart[]) {
    const started: PartName[] = []
    try {
      for (const part of order(parts)) {
        const setup = part.setup(ctx)
        running.set(part.name, setup)
        if (kept.has(part)) keptRunning.add(part.name)
        started.push(part.name)
        expose(part.name, setup.api)
      }
    } catch (error) {
      for (const name of started.reverse()) {
        const setup = running.get(name)!
        running.delete(name)
        keptRunning.delete(name)
        expose(name, undefined)
        setup.destroy()
      }
      throw error
    }
  }

  // What a repeated init is compared with: the parts passed here, not the ones `use()` adds.
  const initial = new Map<PartName, Record<string, unknown>>()
  for (const part of byName(opts.parts).values()) {
    initial.set(part.name, { ...(part.options as Record<string, unknown> | undefined) })
  }

  start(opts.parts)

  return {
    client,
    matches(next) {
      if ((next.flashKey ?? 'notifications') !== flashKey) return false
      const named = byName(next.parts)
      if (named.size !== initial.size) return false
      return [...named.values()].every((part) => {
        const recorded = initial.get(part.name)
        return (
          recorded !== undefined &&
          sameOptions(recorded, { ...(part.options as Record<string, unknown> | undefined) })
        )
      })
    },
  }
}
