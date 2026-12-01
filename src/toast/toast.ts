import { v7 } from 'uuid'

import type { ActionData, ToastType } from '../types.js'
import type { ToastAction } from './toast_action.js'

/**
 * What the frontend receives for each toast, whether it arrives through the
 * session flash (redirects and renders) or the JSON response header.
 */
export interface ToastData {
  id: string
  type: ToastType
  title: string
  description: string | null
  duration: number | null
  actions: ActionData[]
}

const DEFAULT_DURATION = 5000

/**
 * A transient message shown once by the client. Unlike inbox items it is
 * never stored: it lives in the request (or one session flash) and is gone.
 */
export class Toast {
  #id: string = v7()
  #type: ToastType
  #title: string
  #description: string | null = null
  #duration: number | null = DEFAULT_DURATION
  #actions: ToastAction[] = []

  private constructor(title: string, type: ToastType) {
    this.#title = title
    this.#type = type
  }

  static make(title: string, type: ToastType = 'info'): Toast {
    return new Toast(title, type)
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

  description(text: string): this {
    this.#description = text
    return this
  }

  /** Milliseconds on screen; `null` keeps it until the user dismisses it. */
  duration(ms: number | null): this {
    this.#duration = ms
    return this
  }

  persistent(): this {
    return this.duration(null)
  }

  /**
   * A stable id lets the client replace a toast instead of stacking a new
   * one (a progress message updated across requests, for example).
   */
  id(id: string): this {
    this.#id = id
    return this
  }

  action(action: ToastAction): this {
    this.#actions.push(action)
    return this
  }

  toJSON(): ToastData {
    return {
      id: this.#id,
      type: this.#type,
      title: this.#title,
      description: this.#description,
      duration: this.#duration,
      actions: this.#actions.map((action) => action.toJSON()),
    }
  }
}
