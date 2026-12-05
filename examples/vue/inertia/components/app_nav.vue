<script setup lang="ts">
import { usePage } from '@inertiajs/vue3'
import { Form, Link } from '@adonisjs/inertia/vue'
import Logo from '~/components/logo.vue'
import LocaleSwitch from '~/components/locale_switch.vue'

const page = usePage()
const links = [
  { route: 'home', href: '/', label: 'Home' },
  { route: 'notifications', href: '/notifications', label: 'Notifications' },
  { route: 'settings.notifications', href: '/settings/notifications', label: 'Settings' },
] as const
const current = (href: string) => page.url.split('?')[0] === href
</script>

<template>
  <nav class="app-nav">
    <Logo :size="26" />
    <Link
      v-for="link in links"
      :key="link.href"
      :route="link.route"
      class="subnav__item"
      :aria-current="current(link.href) ? 'page' : undefined"
    >
      {{ link.label }}
    </Link>
    <LocaleSwitch />
    <Form v-if="page.props.user" route="session.destroy">
      <button type="submit" class="btn btn--secondary btn--sm">
        Log out {{ page.props.user.fullName }}
      </button>
    </Form>
  </nav>
</template>
