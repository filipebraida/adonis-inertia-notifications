import type { Translator } from '../inbox/serializer.js'
import type { ToastType } from '../types.js'
import { Toast, type ToastData } from './toast.js'

type ToastOptions = { description?: string }

/**
 * Toasts queued during one request (`ctx.toast`). They are serialized only
 * when drained, so a toast can still be configured after being queued:
 * `ctx.toast.error('Failed').persistent()`.
 */
export class ToastQueue {
  #toasts: Toast[] = []

  #add(type: ToastType, title: string, opts?: ToastOptions): Toast {
    const toast = Toast.make(title, type)
    if (opts?.description !== undefined) toast.description(opts.description)
    return this.push(toast)
  }

  default(title: string, opts?: ToastOptions): Toast {
    return this.#add('default', title, opts)
  }

  success(title: string, opts?: ToastOptions): Toast {
    return this.#add('success', title, opts)
  }

  info(title: string, opts?: ToastOptions): Toast {
    return this.#add('info', title, opts)
  }

  warning(title: string, opts?: ToastOptions): Toast {
    return this.#add('warning', title, opts)
  }

  error(title: string, opts?: ToastOptions): Toast {
    return this.#add('error', title, opts)
  }

  /** Persistent by default, like `Toast.loading`. */
  loading(title: string, opts?: ToastOptions): Toast {
    return this.#add('loading', title, opts)
  }

  push(toast: Toast): Toast {
    this.#toasts.push(toast)
    return toast
  }

  /**
   * Hands the toasts over and empties the queue, so whoever delivers them
   * (the page render or the middleware) is the only one that does. The
   * translator is the request's `ctx.i18n`, so titles and descriptions are
   * resolved in the locale of the request that delivers them.
   */
  drain(translator: Translator = null): ToastData[] {
    const toasts = this.#toasts.map((toast) => toast.serialize(translator))
    this.#toasts = []
    return toasts
  }

  isEmpty(): boolean {
    return this.#toasts.length === 0
  }
}
