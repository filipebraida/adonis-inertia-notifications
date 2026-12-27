<script setup lang="ts">
import { defineAsyncComponent, onMounted, ref, useTemplateRef, watch } from 'vue'

import DemoStill from './DemoStill.vue'
import './demo.css'

// In the browser only, and in a file of its own: the page shows the still until it loads.
const Live = defineAsyncComponent({
  loader: () => import('./Live.vue'),
  loadingComponent: DemoStill,
  delay: 0,
})
const mounted = ref(false)
const live = useTemplateRef<{ run?: () => void }>('live')
onMounted(() => (mounted.value = true))

// A click that comes before the components do runs once they are here.
let waiting = false
watch(live, (loaded) => {
  if (!waiting || !loaded?.run) return
  waiting = false
  loaded.run()
})

defineExpose({
  run() {
    if (live.value?.run) live.value.run()
    else waiting = true
  },
})
</script>

<template>
  <Live v-if="mounted" ref="live" />
  <DemoStill v-else />
</template>
