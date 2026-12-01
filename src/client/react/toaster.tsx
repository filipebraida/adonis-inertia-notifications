// Adapted from inertiaui/notifications (react/src/Toaster.tsx), MIT, © Protone Media B.V.
import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

import { isSafeUrl } from '../../url_rule.js'
import type { ActionData, ToastPosition } from '../../wire.js'
import type { ToastApi, VisibleToast } from '../core/toast_store.js'
import { cn } from '../ui/cn.js'
import { icons as builtInIcons, own } from '../ui/icons.js'
import {
  DEFAULT_HOTKEY,
  createToasterController,
  dismissLabel,
  regionLabel,
  toastsByPosition,
  typeLabel,
  type ToasterSettings,
} from '../ui/toaster.js'
import { formatTranslation, trans, type TranslationValue } from '../ui/translations.js'
import * as styles from './classes.js'
import type { ToastClasses } from './classes.js'
import { resolveClientStores, type ClientStores } from './client.js'
import { Icon, PathIcon, customIconNode, type IconValue, type ReactIconResolver } from './parts.js'

/** What `renderToast` and the `components` receive to act on their toast. */
export interface ToastRenderHelpers {
  /** Closes the toast, as its dismiss button does. */
  dismiss: () => void
  /**
   * Runs one of its actions through `runAction` and the URL rule, then
   * closes it unless the action has `keepOpen`. Pass the click event: a
   * modified or non-primary click (new tab, new window) is left to the
   * browser and runs nothing; a plain click is prevented and runs it.
   */
  runAction: (index: number, event?: MouseEvent | globalThis.MouseEvent) => void
}

/** The props of a component in the Toaster's `components` prop, which renders the toasts of one type. */
export interface ToastComponentProps extends ToastRenderHelpers {
  toast: VisibleToast
}

/** Texts of one Toaster, in place of the app-wide translations. */
export interface ToasterLabels {
  /** The accessible name of the region, in place of `toaster_label`. The shortcut is added to it. */
  region?: string
  /** Each dismiss button's accessible name, in place of `toast_dismiss`; `{title}` is the toast's title. */
  dismiss?: TranslationValue
  /** The duplicate counter, in place of `toast_count`; `{count}` is the number. */
  count?: TranslationValue
  /** The words announced before a toast's title, by type, in place of the `toast_type_` translations. */
  types?: Readonly<Partial<Record<string, string>>>
}

export interface ToasterProps {
  /** Where toasts without a position of their own show. Defaults to `bottom-right`. */
  position?: ToastPosition
  /** Shows only the toasts whose `toaster` option has this name. */
  name?: string
  /** Show every toast at full height instead of stacking them. */
  expand?: boolean
  /** Whether a toast can be swiped away toward its edge. Defaults to true. */
  swipe?: boolean
  /**
   * `KeyboardEvent.code` of the key that focuses the newest toast, or codes
   * and modifier names such as `['altKey', 'KeyT']`. `false` turns it off.
   * Defaults to `'F8'`.
   */
  hotkey?: string | readonly string[] | false
  /** Keep the toasts usable above modal dialogs and dialog popovers. Defaults to true. */
  aboveModals?: boolean
  /** How many toasts show in the collapsed stack. Defaults to 3. */
  visibleToasts?: number
  /** Show a bar that counts down the time left on timed toasts. */
  progress?: boolean
  /** Distance from the edges of the screen, any CSS length. */
  offset?: string
  /** Space between expanded toasts, any CSS length. */
  gap?: string
  /** Texts of this Toaster, in place of the translations. */
  labels?: ToasterLabels
  /** Icons by name: for a toast's `icon`, for a type, or replacing a built-in one such as `dismiss`. */
  icons?: Readonly<Record<string, IconValue>>
  /** Resolves the icons that `icons` does not have, in place of the global `setIconResolver()`. */
  iconResolver?: ReactIconResolver | null
  /** Class names added to the parts of each toast. */
  classes?: ToastClasses
  /** Components that render the toasts of a type in place of the default content, keyed by type. */
  components?: Readonly<Record<string, ComponentType<ToastComponentProps>>>
  /** Replaces the content of each toast. Stacking, timers, swipe, keyboard and announcements still apply. */
  renderToast?: (toast: VisibleToast, helpers: ToastRenderHelpers) => ReactNode
  /** Replaces the icon of each toast. */
  renderIcon?: (toast: VisibleToast) => ReactNode
}

/**
 * The url a GET action can render as a link, so the browser offers "open in
 * new tab" and the like. The same rule `runAction` applies: unsafe urls and
 * other methods get a button.
 */
function actionHref(action: ActionData): string | undefined {
  return action.method === 'get' && isSafeUrl(action.url) ? action.url : undefined
}

/** A click the browser handles itself: a middle or other button, or one with a modifier key. */
function isModifiedClick(
  event: Pick<globalThis.MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>
): boolean {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
}

/** The built-in types with an icon of their own; others show a dot. */
const TYPE_ICONS = new Set(['success', 'info', 'warning', 'error'])

const subscribeNothing = () => () => {}

/**
 * An api that always calls the current client's, so the controller, created
 * once, follows a client replaced by HMR or a new `initNotifications()`.
 * Its functions close over their store, so forwarding them is enough.
 */
function forwardingApi(ref: { current: ToastApi }): ToastApi {
  return new Proxy({} as ToastApi, {
    get: (_, key) => Reflect.get(ref.current, key),
  })
}

function TypeIcon({
  toast,
  icons,
  resolver,
}: {
  toast: VisibleToast
  icons?: Readonly<Record<string, IconValue>>
  resolver?: ReactIconResolver | null
}) {
  // The store keeps only rooted paths and http(s) urls as images.
  if (toast.image) return <img src={toast.image} alt="" className={styles.imageClass} />

  // The toast's own icon is a name, never a url: from the props or a
  // resolver, else a built-in icon of that name.
  if (toast.icon) {
    const custom = customIconNode(toast.icon, 'toast', icons, resolver, styles.typeIconClass)
    if (custom !== undefined) return <>{custom}</>
    const path = toast.icon === 'spinner' ? undefined : own(builtInIcons, toast.icon)
    if (path !== undefined) return <PathIcon path={path} className={styles.typeIconClass} />
  }

  const custom = customIconNode(toast.type, 'toast', icons, resolver, styles.typeIconClass)
  if (custom !== undefined) return <>{custom}</>

  if (toast.type === 'loading') {
    return (
      <Icon
        name="spinner"
        context="toast"
        icons={icons}
        resolver={resolver}
        className={styles.spinnerClass}
      />
    )
  }

  // The default type, and custom types without an icon.
  if (!TYPE_ICONS.has(toast.type)) return <span className={styles.dotClass} />

  return <PathIcon path={builtInIcons[toast.type]} className={styles.typeIconClass} />
}

/**
 * Shows the toasts. Render one in a persistent layout; several with
 * different `name`s each show the toasts sent to them.
 *
 * Nothing renders on the server or during hydration: the toasts render,
 * through a portal, into an element of their own that the controller may
 * move into an open modal dialog.
 */
export function Toaster({
  position = 'bottom-right',
  name,
  expand = false,
  swipe = true,
  hotkey = DEFAULT_HOTKEY,
  aboveModals = true,
  visibleToasts = 3,
  progress = false,
  offset,
  gap,
  labels = {},
  icons = {},
  iconResolver,
  classes = {},
  components = {},
  renderToast,
  renderIcon,
}: ToasterProps) {
  const held = useRef<ClientStores | null>(null)
  const stores = (held.current = resolveClientStores(held.current))
  const api = stores.toast
  const { toasts } = useSyncExternalStore(
    api.store.subscribe,
    api.store.getSnapshot,
    api.store.getServerSnapshot
  )
  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false
  )
  // Created here, never placed by React: the controller moves it into
  // modal dialogs and back. `null` on the server.
  const [host] = useState(() =>
    typeof window === 'undefined' || typeof document === 'undefined'
      ? null
      : Object.assign(document.createElement('div'), { className: 'notifications-toaster-host' })
  )

  const currentSettings = (): ToasterSettings => ({
    position,
    expand,
    swipe,
    hotkey,
    aboveModals,
    offset,
    gap,
    // An empty name is the unnamed Toaster, as `toaster: ''` is no name either.
    name: name || null,
    visibleToasts,
    typeLabels: labels.types,
  })
  const settings = useRef<ToasterSettings>(currentSettings())
  const apiRef = useRef<ToastApi>(api)
  const [controller] = useState(() =>
    createToasterController(
      forwardingApi(apiRef),
      () => host,
      () => settings.current
    )
  )

  // One ref callback per toast, kept across renders, so React does not
  // detach and re-attach every toast element (and the controller re-observe
  // it) on each render. Entries of toasts that are gone are pruned in the
  // layout effect below, never during render.
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>())
  const refFor = (id: string) => {
    let ref = refs.current.get(id)
    if (!ref) {
      ref = (el) => controller.onToastElement(id, el)
      refs.current.set(id, ref)
    }
    return ref
  }

  // The controller reads the latest props when it handles a key press or announces a toast.
  useLayoutEffect(() => {
    settings.current = currentSettings()
    apiRef.current = api
  })

  useLayoutEffect(() => {
    if (!host || !hydrated) return
    document.body.append(host)
    const dispose = controller.mount()
    return () => {
      dispose()
      host.remove()
    }
  }, [host, hydrated])

  // The controller lays out, observes and announces what this component rendered.
  useLayoutEffect(() => {
    // Forget the callbacks of toasts that left the store. React still calls
    // a removed element's own callback with null, so nothing is missed.
    for (const id of refs.current.keys()) {
      if (!toasts.some((toast) => toast.id === id)) refs.current.delete(id)
    }
    controller.update()
  })

  if (!host || !hydrated) return null

  const groups = toastsByPosition(
    toasts.filter((toast) => toast.toaster === (name || null)),
    position
  )

  const typeClass = (toast: VisibleToast) =>
    own(styles.typeClasses, toast.type) ?? styles.typeClasses.default

  const content = (toast: VisibleToast) => {
    const helpers: ToastRenderHelpers = {
      dismiss: () => api.dismiss(toast.id, 'dismiss'),
      runAction: (index, event) => {
        if (event) {
          // While an action runs the links are aria-disabled, but a link
          // still navigates: whatever the click (modified ones included)
          // is swallowed, so nothing runs twice or leaves the page.
          if (toast.pendingAction !== null) {
            event.preventDefault()
            return
          }
          // As the reference: the browser opens the link its own way, and
          // the toast stays as it is.
          if (isModifiedClick(event)) return
          event.preventDefault()
        }
        api.runToastAction(toast.id, index)
      },
    }
    const TypeComponent = own(components, toast.type)
    if (TypeComponent) return <TypeComponent toast={toast} {...helpers} />
    if (renderToast) return renderToast(toast, helpers)

    const typeName = typeLabel(toast.type, labels.types)
    const count =
      labels.count === undefined
        ? trans('toast_count', { count: toast.count })
        : formatTranslation(labels.count, { count: toast.count })

    return (
      <>
        <span aria-hidden="true" className={cn(styles.iconClass, typeClass(toast), classes.icon)}>
          {renderIcon ? (
            renderIcon(toast)
          ) : (
            <TypeIcon toast={toast} icons={icons} resolver={iconResolver} />
          )}
        </span>
        <div className={styles.contentClass}>
          <p className={cn(styles.titleClass, classes.title)}>
            {typeName && <span className={styles.srOnlyClass}>{typeName}: </span>}
            {toast.title}
            {toast.count > 1 && (
              <span data-toast-count="" aria-hidden="true" className={styles.countClass}>
                {count}
              </span>
            )}
          </p>
          {toast.description && (
            <p className={cn(styles.descriptionClass, classes.description)}>{toast.description}</p>
          )}
          {toast.progress !== null && (
            <div
              role="progressbar"
              aria-label={toast.title}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(toast.progress * 100)}
              data-toast-progressbar=""
              className={styles.progressBarClass}
            >
              <div
                className={cn(styles.progressBarFillClass, typeClass(toast))}
                style={{ width: `${toast.progress * 100}%` }}
              />
            </div>
          )}
          {toast.actions.length > 0 && (
            <div className={cn(styles.actionsClass, classes.actions)}>
              {toast.actions.map((action, index) => {
                const props = {
                  'aria-disabled': toast.pendingAction !== null || undefined,
                  'aria-busy': toast.pendingAction === index || undefined,
                  'data-toast-action': '',
                  'className': cn(
                    index === 0 ? styles.primaryActionClass : styles.secondaryActionClass,
                    classes.action
                  ),
                  'onClick': (event: MouseEvent) => helpers.runAction(index, event),
                  // A middle click fires auxclick, which also opens a link.
                  'onAuxClick': (event: MouseEvent) => {
                    if (toast.pendingAction !== null) event.preventDefault()
                  },
                }
                const children = (
                  <>
                    {toast.pendingAction === index && (
                      <Icon
                        name="spinner"
                        context="toast"
                        icons={icons}
                        resolver={iconResolver}
                        className={styles.actionSpinnerClass}
                      />
                    )}
                    {action.label}
                  </>
                )
                const href = actionHref(action)
                return href === undefined ? (
                  <button key={index} type="button" {...props}>
                    {children}
                  </button>
                ) : (
                  <a
                    key={index}
                    href={href}
                    target={action.newTab ? '_blank' : undefined}
                    rel={action.newTab ? 'noopener noreferrer' : undefined}
                    {...props}
                  >
                    {children}
                  </a>
                )
              })}
            </div>
          )}
        </div>
        {toast.dismissible && (
          <button
            type="button"
            aria-label={dismissLabel(labels.dismiss, toast)}
            className={cn(styles.dismissClass, classes.dismiss)}
            onClick={helpers.dismiss}
          >
            <Icon
              name="dismiss"
              context="toast"
              icons={icons}
              resolver={iconResolver}
              className={styles.dismissIconClass}
            />
          </button>
        )}
      </>
    )
  }

  return createPortal(
    <section
      aria-label={regionLabel(labels.region, hotkey)}
      tabIndex={-1}
      className={styles.toasterClass}
      data-toaster={name || ''}
    >
      {groups.map(([listPosition, items]) => (
        <ol
          key={listPosition}
          role="list"
          data-toast-list=""
          data-position={listPosition}
          className={styles.listClass}
        >
          {items.map((toast) => (
            <li
              key={toast.id}
              ref={refFor(toast.id)}
              data-toast-id={toast.id}
              data-type={toast.type}
              data-state={toast.state}
              data-dismissible={String(toast.dismissible)}
              aria-busy={toast.type === 'loading' || undefined}
              tabIndex={0}
              className={cn(styles.toastClass, classes.toast)}
            >
              <div data-toast-body="" className={styles.bodyClass}>
                {content(toast)}
              </div>
              {progress && toast.duration !== null && (
                <div
                  data-toast-progress=""
                  aria-hidden="true"
                  className={cn(styles.progressClass, typeClass(toast), classes.progress)}
                />
              )}
            </li>
          ))}
        </ol>
      ))}
      <div
        data-toaster-live="polite"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className={styles.srOnlyClass}
      />
      <div
        data-toaster-live="assertive"
        aria-live="assertive"
        aria-atomic="true"
        className={styles.srOnlyClass}
      />
    </section>,
    host
  )
}
