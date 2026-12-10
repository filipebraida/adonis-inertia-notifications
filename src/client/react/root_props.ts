import { useMemo, type HTMLAttributes, type Ref, type RefCallback } from 'react'

import { cn } from '../ui/cn.js'

/**
 * The attributes, handlers and ref a component hands to its root element,
 * as a Vue component's fallthrough attributes. `Taken` names the component's
 * own props that share a name with an attribute and keep their own meaning.
 */
export type RootAttributes<E extends Element, Taken extends PropertyKey = never> = Omit<
  HTMLAttributes<E>,
  Taken | 'children' | 'dangerouslySetInnerHTML'
> & { ref?: Ref<E> }

type Props = Record<string, unknown>
type Handler = (...args: unknown[]) => unknown

const HANDLER = /^on[A-Z]/

function setRef<T>(ref: Ref<T> | undefined, value: T | null): void | (() => void) {
  if (typeof ref === 'function') return ref(value)
  if (ref) (ref as { current: T | null }).current = value
}

/** One callback ref that sets every ref, and clears each (or runs its cleanup) on detach. */
export function mergeRefs<T>(...refs: Array<Ref<T> | undefined>): RefCallback<T> {
  return (value) => {
    const cleanups = refs.map((ref) => setRef(ref, value))
    return () => {
      refs.forEach((ref, index) => {
        const cleanup = cleanups[index]
        if (typeof cleanup === 'function') cleanup()
        else setRef(ref, null)
      })
    }
  }
}

/**
 * The root element's props: the library's (`own`) with the app's merged in.
 * Classes are joined (the app's last), styles spread (the app's over), both
 * handlers run (the app's first), refs merged. Any other attribute the
 * library sets stays its own; the rest pass through.
 */
export function rootProps(app: Props, own: Props): Props {
  const merged: Props = { ...own }
  for (const key of Object.keys(app)) {
    const value = app[key]
    if (value === undefined || key === 'children' || key === 'dangerouslySetInnerHTML') continue
    const mine = own[key]
    if (key === 'className') {
      merged.className = cn(mine as string | undefined, value as string)
    } else if (key === 'style') {
      merged.style = mine ? { ...(mine as object), ...(value as object) } : value
    } else if (key === 'ref') {
      merged.ref = mine ? mergeRefs(value as Ref<unknown>, mine as Ref<unknown>) : value
    } else if (HANDLER.test(key) && typeof value === 'function') {
      merged[key] =
        typeof mine === 'function'
          ? (...args: unknown[]) => {
              ;(value as Handler)(...args)
              return (mine as Handler)(...args)
            }
          : value
    } else if (!(key in own)) {
      merged[key] = value
    }
  }
  return merged
}

/** Both refs as one, kept across renders so React does not attach it again. */
export function useMergedRef<T>(
  app: Ref<T> | undefined,
  own: Ref<T> | undefined
): Ref<T> | undefined {
  return useMemo(() => (app && own ? mergeRefs(app, own) : (app ?? own)), [app, own])
}
