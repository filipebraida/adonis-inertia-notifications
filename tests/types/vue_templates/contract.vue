<script setup lang="ts">
// Each form of the Vue contract an app writes in a template, and the wrong
// use of each, which must not compile (`@vue-expect-error` fails the check
// when its line compiles).
import { ref } from 'vue'
import {
  NotificationCenter,
  NotificationItem,
  Toaster,
  type InboxItem,
  type ItemSlotProps,
} from 'adonis-inertia-notifications/vue'

const open = ref(false)
const clicked = (event: MouseEvent, item: InboxItem) => [event.button, item.id]
const acted = (event: MouseEvent, item: InboxItem, index: number) => [event, item, index]
const wrongPayload = (item: InboxItem, event: MouseEvent) => [item.id, event.button]
const custom = (slot: ItemSlotProps) => `${slot.item.title} ${slot.now}`
</script>

<template>
  <NotificationCenter
    v-model:open="open"
    view="contract"
    @item-click.prevent="clicked"
    @action="acted"
  >
    <template #trigger="{ count }">{{ count + 1 }}</template>
    <template #item="{ item, now, props }">
      <NotificationItem v-if="item.readAt === null" v-bind="props" />
      <span v-else>{{ custom({ item, now, props }) }}</span>
    </template>
  </NotificationCenter>
  <Toaster>
    <template #toast="{ toast, helpers }">
      <button type="button" @click="helpers.dismiss()">{{ toast.title }}</button>
    </template>
  </Toaster>

  <!-- A prop the component does not have. -->
  <!-- @vue-expect-error -->
  <NotificationCenter view="contract" :dense="true" />
  <!-- A prop of the wrong type. -->
  <!-- @vue-expect-error -->
  <NotificationCenter :max-count="'99'" />
  <!-- A slot prop the slot does not pass. -->
  <NotificationCenter>
    <!-- @vue-expect-error -->
    <template #item="{ notification }">{{ notification }}</template>
  </NotificationCenter>
  <!-- A slot prop used as the wrong type. -->
  <NotificationCenter>
    <template #trigger="{ count }">
      <!-- @vue-expect-error -->
      {{ count.toUpperCase() }}
    </template>
  </NotificationCenter>
  <!-- An event handler for another payload (the click comes first). -->
  <!-- @vue-expect-error -->
  <NotificationCenter @item-click="wrongPayload" />
  <!-- `v-model:open` bound to something that is not a boolean. -->
  <!-- @vue-expect-error -->
  <NotificationCenter v-model:open="custom" />
</template>
