<script setup lang="ts">
/** The demo as it starts, drawn with the same classes, until the real components load. */
const items = [
  {
    title: 'Lena assigned you a task',
    body: 'Review the contract',
    time: '12 minutes ago',
    unread: true,
  },
  { title: 'Backup finished', body: 'Nightly job', time: '6 hours ago', unread: false },
]
const BELL =
  'M10 2a6 6 0 0 0-6 6c0 1.887-.454 3.665-1.257 5.234a.75.75 0 0 0 .515 1.076 32.91 32.91 0 0 0 3.256.508 3.5 3.5 0 0 0 6.972 0 32.903 32.903 0 0 0 3.256-.508.75.75 0 0 0 .515-1.076A11.448 11.448 0 0 1 16 8a6 6 0 0 0-6-6ZM8.05 14.943a33.54 33.54 0 0 0 3.9 0 2 2 0 0 1-3.9 0Z'
const TAB = '-mb-px inline-flex items-center gap-1.5 border-b-2 px-1.5 py-2 text-sm font-medium'
</script>

<template>
  <div class="demo" data-demo="still">
    <div class="demo-bar">
      Your app
      <span class="text-inbox-icon relative inline-flex size-9 items-center justify-center">
        <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" class="size-5">
          <path fill-rule="evenodd" clip-rule="evenodd" :d="BELL" />
        </svg>
        <span
          class="bg-inbox-badge text-inbox-badge-foreground absolute -end-0.5 -top-0.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1 text-[0.6875rem] leading-none font-semibold tabular-nums"
          >1</span
        >
      </span>
    </div>
    <div class="border-inbox-border flex flex-wrap-reverse items-stretch border-b pe-4">
      <div class="border-inbox-border -mb-px flex min-w-0 flex-auto gap-1 border-b ps-2.5 pe-8">
        <span :class="TAB" class="border-inbox-accent text-inbox-accent">All</span>
        <span :class="TAB" class="text-inbox-muted-foreground border-transparent">
          Unread
          <span
            class="bg-inbox-accent-subtle text-inbox-accent rounded-full px-1.5 text-xs/5 tabular-nums"
            >1</span
          >
        </span>
      </div>
      <div class="-me-1.5 flex shrink-0 items-center gap-1 py-2 ps-2.5">
        <span class="text-inbox-muted-foreground px-1.5 py-1 text-xs font-medium"
          >Mark all as read</span
        >
      </div>
    </div>
    <ul role="list" class="divide-inbox-border divide-y">
      <li v-for="item in items" :key="item.title" class="flex gap-3 px-4 py-3">
        <span class="relative flex shrink-0 self-start">
          <span
            class="bg-inbox-control-hover text-inbox-icon-hover flex size-9 items-center justify-center rounded-full"
          >
            <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" class="size-5">
              <path fill-rule="evenodd" clip-rule="evenodd" :d="BELL" />
            </svg>
          </span>
          <span
            v-if="item.unread"
            class="bg-inbox-unread ring-inbox-surface absolute end-0 top-0 size-2.5 rounded-full ring-2"
          />
        </span>
        <div class="min-w-0 flex-1">
          <p class="text-inbox-foreground text-sm" :class="{ 'font-semibold': item.unread }">
            {{ item.title }}
          </p>
          <p class="text-inbox-muted-foreground mt-0.5 text-sm">{{ item.body }}</p>
          <span class="text-inbox-muted-foreground mt-1 block text-xs">{{ item.time }}</span>
        </div>
      </li>
    </ul>
  </div>
</template>
