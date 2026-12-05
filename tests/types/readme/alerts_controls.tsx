/**
 * Compile-only mirror of the documentation's browser alerts controls (the
 * permission button and the mute toggle), checked by `pnpm typecheck`
 * (tsconfig.types.json) and kept equal to the documentation block tagged
 * `<!-- mirror: tests/types/readme/<this file> -->` by
 * tests/readme_mirrors.spec.ts. Never executed.
 */
// #region readme
import { useEffect, useState } from 'react'
import {
  getNotificationsClient,
  requestNotificationPermission,
} from 'adonis-inertia-notifications/react'

// Asks from a click: browsers refuse (or hide) a prompt that comes on load.
// The permission is read after hydration, so the server render matches.
function AllowNotificationsButton() {
  const [permission, setPermission] = useState<NotificationPermission>('denied')
  useEffect(() => {
    if (typeof Notification === 'function') setPermission(Notification.permission)
  }, [])
  if (permission !== 'default') return null // granted, or the browser said no
  return (
    <button
      type="button"
      onClick={async () => setPermission(await requestNotificationPermission())}
    >
      Show notifications on this computer
    </button>
  )
}

// The mute switch is the app's: it keeps the choice and turns the sound off.
const MUTED = 'notifications-muted'
const SOUND = true // or '/sounds/ping.mp3'

function readMuted() {
  try {
    return localStorage.getItem(MUTED) === '1'
  } catch {
    return false // no storage (the server, a blocked private window): not muted
  }
}

// Call once at startup, after `initNotifications()`.
export function applyMuted() {
  getNotificationsClient()?.configure({ alerts: { sound: readMuted() ? false : SOUND } })
}

function MuteToggle() {
  const [muted, setMuted] = useState(false)
  useEffect(() => setMuted(readMuted()), [])
  const toggle = () => {
    try {
      localStorage.setItem(MUTED, muted ? '0' : '1')
    } catch {}
    getNotificationsClient()?.configure({ alerts: { sound: muted ? SOUND : false } })
    setMuted(!muted)
  }
  return (
    <button type="button" aria-pressed={muted} onClick={toggle}>
      {muted ? 'Unmute' : 'Mute'}
    </button>
  )
}
// #endregion

export { AllowNotificationsButton, MuteToggle }
