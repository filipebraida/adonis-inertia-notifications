import { defineComponent, h, type PropType } from 'vue'

import { inertPush } from '../core/inert/push.js'
import type { PreferencesClasses } from '../ui/classes.js'
import { PUSH_LABEL_KEYS, type PushLabels } from '../ui/push_device.js'
import { PushDeviceControl } from './notification_preferences.js'
import { useLabels, useLocale } from './provided.js'
import { useClient } from './use_store.js'

const NO_CLASSES: Pick<PreferencesClasses, 'push' | 'label' | 'description'> = {}

/**
 * Web push on this device, on its own: what `<NotificationPreferences>` shows below its table, for
 * an app that wants it elsewhere. Renders nothing without push (no `push` in the shared prop, or
 * no browser support), on the server, or while hydrating. An app's class and attributes go on the
 * section.
 */
export const PushDevices = defineComponent({
  name: 'PushDevices',
  props: {
    labels: { type: Object as PropType<PushLabels>, default: undefined },
    classes: {
      type: Object as PropType<Pick<PreferencesClasses, 'push' | 'label' | 'description'>>,
      default: undefined,
    },
    locale: { type: String, default: undefined },
  },
  setup(props) {
    const store = useClient().part('push', inertPush, 'PushDevices')
    const labels = useLabels(() => props.labels, PUSH_LABEL_KEYS)
    const locale = useLocale(() => props.locale)
    return () =>
      h(PushDeviceControl, {
        labels: labels.value,
        classes: props.classes ?? NO_CLASSES,
        locale: locale.value,
        store,
        owner: 'PushDevices',
      })
  },
})
