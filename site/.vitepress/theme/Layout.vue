<script setup lang="ts">
import { useData } from 'vitepress'
import DefaultTheme from 'vitepress/theme-without-fonts'

import FrameworkSwitch from './FrameworkSwitch.vue'

const { frontmatter } = useData()
</script>

<template>
  <DefaultTheme.Layout>
    <template #doc-before>
      <FrameworkSwitch v-if="frontmatter.hasFrameworks" />
    </template>
    <template #aside-top>
      <FrameworkSwitch v-if="frontmatter.hasFrameworks" />
    </template>
  </DefaultTheme.Layout>
</template>
