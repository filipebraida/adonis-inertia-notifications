<!-- #region readme -->
<script setup lang="ts">
import { NotificationCenter } from 'adonis-inertia-notifications/vue'
import AppNav from '~/components/app_nav.vue'
</script>

<template>
  <header class="header header--bar">
    <div class="header__inner">
      <AppNav />
      <NotificationCenter href="/notifications" />
    </div>
  </header>
  <main class="app-main">
    <slot />
  </main>
</template>
<!-- #endregion -->
