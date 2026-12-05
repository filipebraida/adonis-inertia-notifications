<!-- #region readme -->
<script setup lang="ts">
import {
  NotificationHoursEditor,
  NotificationPreferences,
  type PreferencesResponse,
} from 'adonis-inertia-notifications/vue'
import AppLayout from '~/layouts/app.vue'

defineOptions({ layout: AppLayout })
defineProps<{ preferences: PreferencesResponse | null }>()
</script>

<template>
  <div class="page">
    <h1 class="page__title">Notification settings</h1>
    <NotificationPreferences :initial="preferences" :hours-editor="false" />
    <!-- The notification hours, in a section of their own. -->
    <NotificationHoursEditor :initial="preferences" />
  </div>
</template>
<!-- #endregion -->
