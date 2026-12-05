<script setup lang="ts">
import { usePage } from '@inertiajs/vue3'

// The CSRF token in the form itself: a click before hydration submits the
// server-rendered form natively, without Inertia's XSRF header, and shield
// accepts this field instead. After hydration Inertia sends it along.
const page = usePage()
</script>

<template>
  <input v-if="page.props.csrfToken" type="hidden" name="_csrf" :value="page.props.csrfToken" />
</template>
