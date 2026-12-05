<!-- #region readme -->
<script setup lang="ts">
import { onMounted } from 'vue'
import { SelectionBar, useNotifications, useSelection } from 'adonis-inertia-notifications/vue'

// One read-only ref per field (`counts.value` in the script, `counts` in the
// template) and the actions as plain functions.
const { counts, items, loaded, load, read } = useNotifications({ view: 'summary' })
// `selected` is writable: it is what `v-model:selected` binds.
const { selected, isSelected, toggle } = useSelection('summary')

// A view loads when asked: in the browser, once mounted.
onMounted(() => load())
</script>

<template>
  <section>
    <p>{{ counts.unread }} unread</p>
    <SelectionBar v-model:selected="selected" view="summary" />
    <ul v-if="loaded">
      <li v-for="item in items" :key="item.id">
        <input
          type="checkbox"
          :checked="isSelected(item.id)"
          :aria-label="item.title"
          @change="toggle(item.id, ($event.target as HTMLInputElement).checked)"
        />
        {{ item.title }}
        <button v-if="item.readAt === null" type="button" @click="read(item.id)">
          Mark as read
        </button>
      </li>
    </ul>
  </section>
</template>
<!-- #endregion -->
