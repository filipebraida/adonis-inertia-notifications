<script setup lang="ts">
import { useData, withBase } from 'vitepress'
import { computed, ref, watch } from 'vue'

const { page } = useData()
const file = computed(() => withBase(`/${page.value.relativePath}`))
const copied = ref(false)
watch(file, () => (copied.value = false))

async function copy() {
  const text = fetch(file.value).then((answer) => answer.text())
  try {
    // The promise goes in as it is: Safari refuses a copy that starts after a wait.
    const blob = text.then((it) => new Blob([it], { type: 'text/plain' }))
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
  } catch {
    // No clipboard here (plain http, or refused): the page to copy by hand.
    location.assign(file.value)
    return
  }
  copied.value = true
  setTimeout(() => (copied.value = false), 2000)
}
</script>

<template>
  <div class="page-markdown">
    <button type="button" aria-live="polite" @click="copy">
      {{ copied ? 'Copied' : 'Copy page as Markdown' }}
    </button>
    <a :href="file" target="_blank" rel="noreferrer">View as Markdown</a>
  </div>
</template>
