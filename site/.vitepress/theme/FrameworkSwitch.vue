<script setup lang="ts">
import { onMounted } from 'vue'

import { useFramework, type Framework } from './framework'

const { framework, restore, choose } = useFramework()
const choices: Array<[Framework, string]> = [
  ['react', 'React'],
  ['vue', 'Vue'],
]
onMounted(restore)
</script>

<template>
  <div class="framework-switch" role="group" aria-label="Framework">
    <button
      v-for="[name, label] in choices"
      :key="name"
      type="button"
      :data-choice="name"
      :aria-pressed="framework === name"
      @click="choose(name)"
    >
      {{ label }}
    </button>
  </div>
</template>
