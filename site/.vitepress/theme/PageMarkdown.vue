<script setup lang="ts">
import { useData, withBase } from 'vitepress'
import { computed, ref, watch } from 'vue'

const { page } = useData()
const file = computed(() => withBase(`/${page.value.relativePath}`))
const status = ref('')
watch(file, () => (status.value = ''))

async function copy() {
  const from = file.value
  status.value = ''
  let result = 'Copied'
  try {
    // The promise goes in as it is: Safari refuses a copy that starts after a wait.
    const blob = fetch(from).then(async (answer) => {
      if (!answer.ok) throw new Error(`${from} answered ${answer.status}`)
      return new Blob([await answer.text()], { type: 'text/plain' })
    })
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
  } catch {
    result = 'Could not copy'
  }
  if (file.value === from) status.value = result
}
</script>

<template>
  <div class="page-markdown">
    <button type="button" @click="copy">Copy page as Markdown</button>
    <a :href="file" target="_blank" rel="noreferrer">View as Markdown</a>
    <span role="status">{{ status }}</span>
  </div>
</template>
