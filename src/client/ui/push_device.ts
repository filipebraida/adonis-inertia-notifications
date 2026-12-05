// Adapted from inertiaui/notifications (js/push.ts: `pushDeviceState`, `pushDeviceView`, `otherPushDevices`), MIT, © Protone Media B.V.
//
// Framework-free view model of the push control of `<NotificationPreferences>`:
// what the control says and offers in each state of this device, and the
// list of the user's other devices. Pure: no DOM, so any framework (and a
// server render) shares it.
import type { PushState } from '../core/push_store.js'
import type { PushDevice } from '../../wire.js'
import { relativeTime } from './inbox_item.js'
import {
  formatTranslation,
  trans,
  type TranslationKey,
  type TranslationParams,
  type TranslationValue,
} from './translations.js'

/** Texts of the push control and the other devices, in place of the `inbox_push_*` translations. */
export interface PushLabels {
  /** The control's name. */
  pushDevice?: TranslationValue
  pushOff?: TranslationValue
  pushOn?: TranslationValue
  pushTurnOn?: TranslationValue
  pushTurnOff?: TranslationValue
  pushTurningOn?: TranslationValue
  pushTurningOff?: TranslationValue
  pushBlocked?: TranslationValue
  pushHomeScreen?: TranslationValue
  pushInsecure?: TranslationValue
  pushBrave?: TranslationValue
  pushFailed?: TranslationValue
  pushFailedOff?: TranslationValue
  pushRetry?: TranslationValue
  /** The heading of the other devices. */
  pushDevices?: TranslationValue
  /** `{browser}` on `{platform}`. */
  pushDeviceName?: TranslationValue
  pushDeviceUnknown?: TranslationValue
  /** `{time}`, such as "5 minutes ago". */
  pushDeviceActive?: TranslationValue
  /** Active less than a minute ago. */
  pushDeviceActiveNow?: TranslationValue
  pushDeviceRemove?: TranslationValue
  /** The remove button's accessible name: `{device}`, the device's name. */
  pushDeviceRemoveLabel?: TranslationValue
  /** The toast of a device that could not be removed. */
  pushRemoveFailed?: TranslationValue
}

/** The translation key of each push label. */
export const PUSH_LABEL_KEYS = {
  pushDevice: 'inbox_push_device',
  pushOff: 'inbox_push_off',
  pushOn: 'inbox_push_on',
  pushTurnOn: 'inbox_push_turn_on',
  pushTurnOff: 'inbox_push_turn_off',
  pushTurningOn: 'inbox_push_turning_on',
  pushTurningOff: 'inbox_push_turning_off',
  pushBlocked: 'inbox_push_blocked',
  pushHomeScreen: 'inbox_push_home_screen',
  pushInsecure: 'inbox_push_insecure',
  pushBrave: 'inbox_push_brave',
  pushFailed: 'inbox_push_failed',
  pushFailedOff: 'inbox_push_failed_off',
  pushRetry: 'inbox_push_retry',
  pushDevices: 'inbox_push_devices',
  pushDeviceName: 'inbox_push_device_name',
  pushDeviceUnknown: 'inbox_push_device_unknown',
  pushDeviceActive: 'inbox_push_device_active',
  pushDeviceActiveNow: 'inbox_push_device_active_now',
  pushDeviceRemove: 'inbox_push_device_remove',
  pushDeviceRemoveLabel: 'inbox_push_device_remove_label',
  pushRemoveFailed: 'inbox_push_remove_failed',
} as const satisfies Record<keyof PushLabels, TranslationKey>

/** The text of a push label: the one given, else the translation. */
export function pushLabel(
  labels: PushLabels | undefined,
  name: keyof PushLabels,
  params: TranslationParams = {}
): string {
  const given = labels?.[name]
  return given === undefined
    ? trans(PUSH_LABEL_KEYS[name], params)
    : formatTranslation(given, params)
}

/** The control's `data-state`. */
export type PushDeviceState =
  'off' | 'on' | 'busy' | 'blocked' | 'home-screen' | 'insecure' | 'brave' | 'failed'

/**
 * The control's state, or `null` while it hides: the app sends no pushes,
 * or the browser has no web push and nothing the user does changes that.
 */
export function pushDeviceState(
  state: Pick<PushState, 'available' | 'busy' | 'reason' | 'subscribed'>
): PushDeviceState | null {
  if (!state.available || state.reason === 'unsupported') return null
  if (state.busy) return 'busy'
  return state.reason ?? (state.subscribed ? 'on' : 'off')
}

/** What the control shows in one state. */
export interface PushDeviceView {
  state: PushDeviceState
  /** The control's name ("Push notifications on this device"). */
  title: string
  /** What the state means, or what to do (`hint`). */
  text: string
  /** The text tells the user what to do (blocked, home screen, insecure, brave, failed). */
  hint: boolean
  /**
   * The button: turns push on or off, or tries the failed request again
   * (the same action); `null` where only the user can change things.
   */
  button: { label: string; action: 'subscribe' | 'unsubscribe'; primary: boolean } | null
}

/** What the control shows for the state, or `null` while it hides. */
export function pushDeviceView(state: PushState, labels?: PushLabels): PushDeviceView | null {
  const device = pushDeviceState(state)
  if (device === null) return null
  const t = (name: keyof PushLabels) => pushLabel(labels, name)
  // The action of the request that runs, or failed and the button tries again.
  const action = state.request?.action ?? 'subscribe'
  const off = action === 'unsubscribe'
  const view = (
    text: keyof PushLabels,
    hint: boolean,
    button: PushDeviceView['button']
  ): PushDeviceView => ({ state: device, title: t('pushDevice'), text: t(text), hint, button })
  switch (device) {
    case 'off':
      return view('pushOff', false, {
        label: t('pushTurnOn'),
        action: 'subscribe',
        primary: true,
      })
    case 'on':
      return view('pushOn', false, {
        label: t('pushTurnOff'),
        action: 'unsubscribe',
        primary: false,
      })
    case 'busy':
      return view(off ? 'pushTurningOff' : 'pushTurningOn', false, {
        label: t(off ? 'pushTurnOff' : 'pushTurnOn'),
        action,
        primary: !off,
      })
    case 'blocked':
      return view('pushBlocked', true, null)
    case 'home-screen':
      return view('pushHomeScreen', true, null)
    case 'insecure':
      return view('pushInsecure', true, null)
    case 'brave':
      return view('pushBrave', true, { label: t('pushRetry'), action, primary: false })
    case 'failed':
      return view(off ? 'pushFailedOff' : 'pushFailed', true, {
        label: t('pushRetry'),
        action,
        primary: false,
      })
  }
}

/** A row of the other devices: its name, when it was last active, and its remove button's name. */
export interface OtherPushDevice {
  id: string
  name: string
  /** "Active 5 minutes ago". */
  active: string
  /** When it was last active (ISO), for a `<time>`. */
  activeAt: string
  removeLabel: string
}

/**
 * The devices other than this one, as the server ordered them (the most
 * recently active first). `now` is the time "Active 5 minutes ago" counts
 * from: the server's clock estimate once the page hydrated.
 */
export function otherPushDevices(
  devices: readonly PushDevice[] | null,
  labels: PushLabels | undefined,
  locale: string | undefined,
  now: number
): OtherPushDevice[] {
  return (devices ?? [])
    .filter((device) => !device.current)
    .map((device) => {
      const browser = device.browser ?? pushLabel(labels, 'pushDeviceUnknown')
      const name =
        device.platform === null
          ? browser
          : pushLabel(labels, 'pushDeviceName', { browser, platform: device.platform })
      const time = relativeTime(device.activeAt, now, locale, '')
      return {
        id: device.id,
        name,
        // An unreadable date says nothing rather than "just now".
        active: Number.isNaN(Date.parse(device.activeAt))
          ? ''
          : time === ''
            ? pushLabel(labels, 'pushDeviceActiveNow')
            : pushLabel(labels, 'pushDeviceActive', { time }),
        activeAt: device.activeAt,
        removeLabel: pushLabel(labels, 'pushDeviceRemoveLabel', { device: name }),
      }
    })
}

/**
 * After another device was removed (it leaves the list at once): the focus
 * goes to the remove button now at `index` (the next device's), else the
 * last one, else the control's button, else the control itself, so it
 * never stays on a button that is gone.
 */
export function focusAfterDeviceRemoval(
  list: Element | null,
  index: number,
  button: HTMLElement | null,
  section: HTMLElement | null
): void {
  const buttons = list?.querySelectorAll<HTMLElement>('[data-inbox-push-other-device-remove]')
  const next =
    buttons && buttons.length > 0
      ? buttons[Math.min(index, buttons.length - 1)]
      : (button ?? section)
  next?.focus()
}
