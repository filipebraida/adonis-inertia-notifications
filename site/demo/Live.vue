<script setup lang="ts">
import { onBeforeUnmount, useTemplateRef, watch } from 'vue'

import {
  arrivalToasts,
  counts,
  inbox,
  initNotifications,
  item,
  realtime,
  toasts,
} from 'adonis-inertia-notifications/client'
import { NotificationCenter, NotificationList } from 'adonis-inertia-notifications/vue/inbox'
import { Toaster } from 'adonis-inertia-notifications/vue/toaster'

import { createDemo } from './client'
import { animateArrivals } from './motion'

const demo = createDemo()
const client = initNotifications(demo.bindings, {
  parts: [toasts(), counts(), item(), inbox(), realtime(demo.adapter), arrivalToasts()],
})
demo.start()
onBeforeUnmount(() => client.destroy())

const root = useTemplateRef<HTMLElement>('root')
watch(root, (element, _before, cleanup) => {
  if (element) cleanup(animateArrivals(element))
})

defineExpose({ run: demo.send })
</script>

<template>
  <!-- vp-raw: VitePress leaves the links inside alone. -->
  <div ref="root" class="demo vp-raw" data-demo="live">
    <div class="demo-bar">
      Your app
      <NotificationCenter locale="en" />
    </div>
    <NotificationList locale="en" :sync-url="false" :group-by-day="false" />
  </div>
  <Toaster locale="en" />
</template>
