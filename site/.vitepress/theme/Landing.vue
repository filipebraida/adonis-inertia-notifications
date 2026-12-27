<script setup lang="ts">
import { Content, useData, withBase } from 'vitepress'
import { useTemplateRef } from 'vue'

import Demo from '../../demo/Demo.vue'

const { frontmatter } = useData()
const demo = useTemplateRef<{ run(): void }>('demo')
const code = useTemplateRef<HTMLElement>('code')

/** Lights the lines that send, one after the other, then the page answers. */
function run() {
  const lines = [...(code.value?.querySelectorAll<HTMLElement>('.line') ?? [])]
  const sending = lines.slice(-frontmatter.value.home.code.runs)
  if (!sending.length || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    demo.value?.run()
    return
  }
  const color = getComputedStyle(code.value!).getPropertyValue('--docs-line')
  for (const [index, line] of sending.entries()) {
    line.animate([{ backgroundColor: color }, { backgroundColor: 'transparent' }], {
      id: 'line',
      delay: index * 50,
      duration: 900,
      easing: 'ease-in',
    })
  }
  setTimeout(() => demo.value?.run(), sending.length * 50)
}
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
        <div ref="code"><Content class="vp-doc" /></div>
      </div>
      <div>
        <header>
          <div>
            <h2>{{ frontmatter.home.demo.title }}</h2>
            <p>{{ frontmatter.home.demo.text }}</p>
          </div>
          <button type="button" class="home-button" @click="run">
            {{ frontmatter.home.demo.run }}
          </button>
        </header>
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

    <section v-if="frontmatter.home.agents" class="home-agents">
      <div>
        <h2>{{ frontmatter.home.agents.title }}</h2>
        <ul>
          <li v-for="item in frontmatter.home.agents.items" :key="item.title">
            <h3>
              <a v-if="item.link" :href="withBase(item.link)" target="_self">{{ item.title }}</a>
              <template v-else>{{ item.title }}</template>
            </h3>
            <p>{{ item.text }}</p>
          </li>
        </ul>
        <p>{{ frontmatter.home.agents.text }}</p>
        <code>{{ frontmatter.home.agents.line }}</code>
        <a :href="withBase(frontmatter.home.agents.more.link)"
          >{{ frontmatter.home.agents.more.text }} →</a
        >
      </div>
    </section>
  </main>
</template>
