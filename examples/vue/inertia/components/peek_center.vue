<!-- #region readme -->
<script setup lang="ts">
import { ref } from 'vue'
import {
  NotificationCenter,
  NotificationItem,
  type InboxItem,
} from 'adonis-inertia-notifications/vue'

// `v-model:open`: the page reads whether the panel is open, and closes it.
const open = ref(false)
const picked = ref<InboxItem | null>(null)
const lastAction = ref<string | null>(null)

// `.prevent` takes the click over: the item is shown on this page, not visited.
function pick(_event: MouseEvent, item: InboxItem) {
  picked.value = item
  open.value = false
}

// Not prevented: the action runs as usual, and the page notes it.
function noted(_event: MouseEvent, item: InboxItem, index: number) {
  lastAction.value = `${item.actions[index]?.label} on “${item.title}”`
}
</script>

<template>
  <NotificationCenter v-model:open="open" view="peek" @item-click.prevent="pick" @action="noted">
    <!-- The bell's content: the count the badge would show. -->
    <template #trigger="{ count }">Peek ({{ count }})</template>
    <!-- Unread items as a plain link (`data-inbox-link` opens them), the rest built in. -->
    <template #item="{ item, props }">
      <a v-if="item.readAt === null && item.url" :href="item.url" data-inbox-link>
        {{ item.title }}
      </a>
      <NotificationItem v-else v-bind="props" />
    </template>
  </NotificationCenter>
  <p v-if="picked">Picked: {{ picked.title }}</p>
  <p v-if="lastAction">Last action: {{ lastAction }}</p>
</template>
<!-- #endregion -->
