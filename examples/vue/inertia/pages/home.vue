<script setup lang="ts">
import { Form } from '@adonisjs/inertia/vue'
import { usePage } from '@inertiajs/vue3'
import Page from '~/components/page.vue'
import AppLayout from '~/layouts/app.vue'
import UnreadSummary from '~/components/unread_summary.vue'
import PeekCenter from '~/components/peek_center.vue'
import CsrfField from '~/components/csrf_field.vue'

defineOptions({ layout: AppLayout })
defineProps<{ canSignIn: boolean }>()

const page = usePage()
</script>

<template>
  <Page title="Notifications example">
    <section v-if="page.props.user" class="panel">
      <p>
        Signed in as <strong>{{ page.props.user.fullName }}</strong>. Send a reply notification to
        the other user; open a second browser (or a private window) signed in as them to see it
        arrive.
      </p>
      <Form route="send" class="send-form">
        <CsrfField />
        <button type="submit" class="btn btn--primary">Send a reply to the other user</button>
      </Form>
    </section>
    <section v-if="page.props.user" class="panel">
      <h2 class="section__title">Built with the composables</h2>
      <UnreadSummary />
    </section>
    <section v-if="page.props.user" class="panel">
      <h2 class="section__title">Built with slots and events</h2>
      <PeekCenter />
    </section>
    <section v-else class="panel">
      <p v-if="canSignIn">Development sign-in (not registered in production):</p>
      <p v-else>Nobody is signed in.</p>
      <div v-if="canSignIn" class="send-form">
        <Form route="dev.sign_in" :params="{ who: 'alice' }">
          <CsrfField />
          <button type="submit" class="btn btn--primary">Sign in as Alice</button>
        </Form>
        <Form route="dev.sign_in" :params="{ who: 'bob' }">
          <CsrfField />
          <button type="submit" class="btn btn--secondary">Sign in as Bob</button>
        </Form>
      </div>
    </section>
  </Page>
</template>
