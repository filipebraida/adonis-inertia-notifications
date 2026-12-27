<script setup lang="ts">
import { Content, useData, withBase } from 'vitepress'
import { useTemplateRef } from 'vue'

import Demo from '../../demo/Demo.vue'

const { frontmatter } = useData()
const demo = useTemplateRef<{ run(): void }>('demo')
</script>

<template>
  <main v-if="frontmatter.home" class="home">
    <section class="home-hero">
      <p class="home-note">{{ frontmatter.home.note }}</p>
      <h1>{{ frontmatter.home.title }}</h1>
      <p class="home-text">{{ frontmatter.home.text }}</p>
      <div class="home-start">
        <a class="home-button" :href="withBase(frontmatter.home.start.link)">{{
          frontmatter.home.start.text
        }}</a>
        <code>{{ frontmatter.home.command }}</code>
      </div>
    </section>

    <section class="home-demo">
      <div>
        <h2>{{ frontmatter.home.code.title }}</h2>
        <p>{{ frontmatter.home.code.text }}</p>
        <Content class="vp-doc" />
        <button type="button" class="home-button" @click="demo?.run()">
          {{ frontmatter.home.demo.run }}
        </button>
      </div>
      <div>
        <h2>{{ frontmatter.home.demo.title }}</h2>
        <p>{{ frontmatter.home.demo.text }}</p>
        <Demo ref="demo" />
      </div>
    </section>

    <section class="home-features">
      <header>
        <h2>{{ frontmatter.home.features.title }}</h2>
        <a :href="withBase(frontmatter.home.start.link)">{{ frontmatter.home.features.all }} →</a>
      </header>
      <a
        v-for="feature in frontmatter.home.features.items"
        :key="feature.title"
        :href="withBase(feature.link)"
        class="home-feature"
      >
        <span class="home-feature-title">{{ feature.title }}</span>
        <span class="home-feature-text">{{ feature.text }}</span>
        <span aria-hidden="true" class="home-feature-arrow">→</span>
      </a>
    </section>
  </main>
</template>
