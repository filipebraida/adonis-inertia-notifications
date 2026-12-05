/**
 * Compile-only mirror of the documentation's "showing toasts with sonner" example,
 * checked by `pnpm typecheck` (tsconfig.types.json). Sonner is not a
 * dependency of the package, so its `toast` is declared here with the
 * options the example uses (sonner 2's names and shapes). Never executed.
 */
import { useEffect, useRef } from 'react'

import { useToasts } from '../../src/client/react/index.js'

interface SonnerOptions {
  id?: string | number
  description?: string
  duration?: number
  action?: { label: string; onClick: () => void }
  onDismiss?: () => void
  onAutoClose?: () => void
}
type SonnerShow = (title: string, options?: SonnerOptions) => string | number
declare const sonner: Record<
  'info' | 'success' | 'warning' | 'error' | 'loading' | 'message',
  SonnerShow
>

const SONNER_TYPES = ['info', 'success', 'warning', 'error', 'loading'] as const
const show = (type: string) =>
  (SONNER_TYPES as readonly string[]).includes(type)
    ? sonner[type as (typeof SONNER_TYPES)[number]]
    : sonner.message

export function SonnerBridge() {
  const { toasts, dismiss, pause, runAction } = useToasts()
  const shown = useRef(new Set<string>())
  useEffect(() => {
    for (const t of toasts) {
      if (t.state !== 'visible' || shown.current.has(t.id)) continue
      shown.current.add(t.id)
      pause(t.id, 'sonner')
      const close = () => dismiss(t.id)
      const action = t.actions[0]
      show(t.type)(t.title, {
        id: t.id,
        description: t.description ?? undefined,
        duration: t.duration ?? Infinity,
        action: action && { label: action.label, onClick: () => runAction(t.id, 0) },
        onDismiss: close,
        onAutoClose: close,
      })
    }
  }, [toasts, dismiss, pause, runAction])
  return null
}
