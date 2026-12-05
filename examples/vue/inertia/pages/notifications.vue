<!-- #region readme -->
<script setup lang="ts">
import { NotificationList, type NotificationListPageProps } from 'adonis-inertia-notifications/vue'
import AppLayout from '~/layouts/app.vue'

defineOptions({ layout: AppLayout })
// The props of `inbox.page(ctx)`, as the route returned them.
const props = defineProps<NotificationListPageProps>()
</script>

<template>
  <div class="page">
    <h1 class="page__title">Notifications</h1>
    <NotificationList :initial="props" />
  </div>
</template>
<!-- #endregion -->
