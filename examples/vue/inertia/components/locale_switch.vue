<script setup lang="ts">
import type { Locale } from '~/labels'
import { useLocale } from '~/locale'

const locale = useLocale()

// No reload: the provider's labels and locale follow the ref, and the cookie
// tells the server for the next page it renders.
function choose(next: Locale) {
  locale.value = next
  document.documentElement.lang = next
  document.cookie = `locale=${encodeURIComponent(next)}; path=/; max-age=31536000; samesite=lax`
}
</script>

<template>
  <div class="locale-switch" role="group" aria-label="Language">
    <button
      v-for="option in ['en', 'pt-BR'] as const"
      :key="option"
      type="button"
      class="btn btn--ghost btn--sm"
      :aria-pressed="locale === option"
      @click="choose(option)"
    >
      {{ option === 'en' ? 'EN' : 'PT-BR' }}
    </button>
  </div>
</template>
