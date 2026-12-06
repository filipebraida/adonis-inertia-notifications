// Adapted from inertiaui/notifications, MIT, © Protone Media B.V.

import { v7 } from 'uuid'

import { translate, type Translator } from '../i18n.js'
import { isImageUrl } from '../url_rule.js'
import type { ToastData, ToastPosition, ToastType } from '../types.js'
import { ToastAction } from './toast_action.js'

export type { ToastData, ToastPosition, ToastType }

/**
 * Custom types end up in class names, `data-*` attributes and component
 * lookups on the client, so they are kept to a plain identifier.
 */
const TYPE_PATTERN = /^[a-z][a-z0-9-]*$/

const POSITIONS: readonly ToastPosition[] = [
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
]

/** Defaults applied to every new toast; see `Toast.configureUsing`. */
let configure: ((toast: Toast) => void) | null = null

/**
 * A transient message shown once by the client. Unlike inbox items it is
 * never stored. Title and description stay untranslated, with their
 * placeholder values, until `serialize(ctx.i18n)` delivers the toast.
 */
export class Toast {
  #id: string = v7()
  /** Whether `.id()` was called; see `ToastData.explicitId`. */
  #explicitId = false
  #type: ToastType
  #title: string
  #titleValues: Record<string, unknown> = {}
  #description: string | null = null
  #descriptionValues: Record<string, unknown> = {}
  /** `undefined` leaves the choice to the client, `null` is persistent. */
  #duration: number | null | undefined = undefined
  #actions: ToastAction[] = []
  #icon: string | false | null = null
  #image: string | null = null
  #progress: number | null = null
  #dismissible = true
  #position: ToastPosition | null = null
  #toaster: string | null = null
  #data: Record<string, unknown> = {}

  private constructor(title: string, type: ToastType) {
    if (!TYPE_PATTERN.test(type)) {
      throw new TypeError(
        `"${type}" is not a valid toast type. Use lowercase letters, digits and dashes, with a letter first.`
      )
    }
    this.#title = title
    this.#type = type
    // A loading toast waits for the toast that replaces it (same id).
    if (type === 'loading') this.#duration = null
    // After the type's own defaults, so the app's defaults can override them.
    configure?.(this)
  }

  /**
   * Defaults for every toast created afterwards, such as a position. The
   * callback receives the new toast; options set on the toast itself win.
   *
   * Process-wide: call it once at boot, never per request. Each call
   * replaces the previous callback and `null` removes it.
   */
  static configureUsing(callback: ((toast: Toast) => void) | null): void {
    configure = callback
  }

  static make(title: string, type: ToastType = 'info'): Toast {
    return new Toast(title, type)
  }

  static default(title: string): Toast {
    return new Toast(title, 'default')
  }

  static success(title: string): Toast {
    return new Toast(title, 'success')
  }

  static info(title: string): Toast {
    return new Toast(title, 'info')
  }

  static warning(title: string): Toast {
    return new Toast(title, 'warning')
  }

  static error(title: string): Toast {
    return new Toast(title, 'error')
  }

  /** Persistent by default; give it an id so a later toast can replace it. */
  static loading(title: string): Toast {
    return new Toast(title, 'loading')
  }

  /** Placeholder values for the title: `Toast.success('Saved {name}').values({ name })`. */
  values(values: Record<string, unknown>): this {
    this.#titleValues = { ...values }
    return this
  }

  /** Secondary text, a translation key or a literal with `{placeholders}`. */
  description(text: string | null, values: Record<string, unknown> = {}): this {
    this.#description = text
    this.#descriptionValues = { ...values }
    return this
  }

  /**
   * Milliseconds on screen; `null` keeps it until dismissed. A negative, NaN
   * or infinite value is ignored.
   */
  duration(ms: number | null): this {
    if (ms !== null && (!Number.isFinite(ms) || ms < 0)) return this
    this.#duration = ms
    return this
  }

  persistent(): this {
    return this.duration(null)
  }

  /**
   * A stable id lets the client replace a toast instead of stacking a new one.
   */
  id(id: string): this {
    this.#id = id
    this.#explicitId = true
    return this
  }

  /**
   * Adds a button: a `ToastAction`, or a label with a url for the common
   * case of a GET visit, `.action('View', '/invoices/1')`.
   */
  action(action: ToastAction | string, url?: string): this {
    if (typeof action === 'string') {
      const made = ToastAction.make(action)
      if (url !== undefined) made.url(url)
      action = made
    }
    this.#actions.push(action)
    return this
  }

  /**
   * An icon name the client resolves, in place of the type's icon; `false`
   * shows none, `null` restores the type's icon. Never a url.
   */
  icon(name: string | false | null): this {
    this.#icon = name
    return this
  }

  /** An image url shown in place of the icon, such as an avatar. */
  image(src: string | null): this {
    // Only rooted paths and http(s) urls; the client applies the same rule.
    this.#image = isImageUrl(src) ? src : null
    return this
  }

  /**
   * How much of the work is done, from 0 to 1, shown as a bar. Out-of-range
   * values are clamped; `NaN` or `null` hide the bar.
   */
  progress(value: number | null): this {
    this.#progress = value === null || Number.isNaN(value) ? null : Math.min(1, Math.max(0, value))
    return this
  }

  /** `false` hides the dismiss button and ignores Escape and swipes. */
  dismissible(flag = true): this {
    this.#dismissible = flag
    return this
  }

  /** Overrides the Toaster's position for this toast. */
  position(position: ToastPosition): this {
    if (!POSITIONS.includes(position)) {
      throw new TypeError(
        `"${position}" is not a valid toast position. Use one of ${POSITIONS.join(', ')}.`
      )
    }
    this.#position = position
    return this
  }

  /** Shows the toast in the Toaster with this name instead of the default one. */
  toaster(name: string | null): this {
    this.#toaster = name
    return this
  }

  /**
   * Data for the component that renders the toast's type. Each call adds to
   * the earlier ones. It travels as JSON.
   */
  with(data: Record<string, unknown>): this {
    this.#data = { ...this.#data, ...data }
    return this
  }

  /**
   * The wire shape, with title, description and the action texts resolved
   * by the translator (`ctx.i18n`); without one, placeholders are only
   * interpolated.
   */
  serialize(translator: Translator = null): ToastData {
    const json: ToastData = {
      id: this.#id,
      explicitId: this.#explicitId,
      type: this.#type,
      title: translate(this.#title, this.#titleValues, translator),
      description:
        this.#description === null
          ? null
          : translate(this.#description, this.#descriptionValues, translator),
      actions: this.#actions.map((action) => action.serialize(translator)),
      icon: this.#icon,
      image: this.#image,
      progress: this.#progress,
      dismissible: this.#dismissible,
      position: this.#position,
      toaster: this.#toaster,
    }
    // Left out, not undefined, so the shape survives a JSON round trip.
    if (this.#duration !== undefined) json.duration = this.#duration
    // Only sent when set: an always-present `{}` would make every server
    // toast look like one with data, which is never deduplicated.
    if (Object.keys(this.#data).length > 0) json.data = { ...this.#data }
    return json
  }

  /**
   * Without a translator: placeholders are interpolated, keys stay keys. Takes
   * no argument because `JSON.stringify` passes the property key.
   */
  toJSON(): ToastData {
    return this.serialize(null)
  }
}
