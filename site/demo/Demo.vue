<script setup lang="ts">
import { defineAsyncComponent, onMounted, ref, useTemplateRef } from 'vue'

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

defineExpose({ run: () => live.value?.run?.() })
</script>

<template>
  <Live v-if="mounted" ref="live" />
  <DemoStill v-else />
</template>
