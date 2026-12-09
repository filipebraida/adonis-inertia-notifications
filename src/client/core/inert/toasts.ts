import { createToastApi, type ToastApi } from '../toast_store.js'

let toasts: ToastApi | null = null

/** The toasts a server render reads without a client: none, ever. */
export function inertToasts(): ToastApi {
  return (toasts ??= createToastApi())
}
