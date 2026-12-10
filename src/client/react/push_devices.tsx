import { PUSH_LABEL_KEYS } from '../ui/push_device.js'
import type { PreferencesClasses } from '../ui/classes.js'
import { PushDeviceControl, type PushDevicesProps } from './notification_preferences.js'
import { useLabels, useLocale } from './provided.js'
import { usePushFor } from './use_push.js'

const NO_CLASSES: PreferencesClasses = {}

/**
 * Web push on this device, on its own: what `<NotificationPreferences>`
 * shows below its table, for an app that wants it elsewhere. Renders
 * nothing while the app sends no pushes or the browser has no web push,
 * and nothing on the server or while hydrating.
 */
export function PushDevices({
  labels: labelsProp,
  classes,
  locale,
  ref,
  ...attributes
}: PushDevicesProps) {
  const labels = useLabels(labelsProp, PUSH_LABEL_KEYS)
  return (
    <PushDeviceControl
      owner="PushDevices"
      push={usePushFor('PushDevices')}
      labels={labels}
      classes={classes ?? NO_CLASSES}
      locale={useLocale(locale)}
      ref={ref}
      attributes={attributes}
    />
  )
}
