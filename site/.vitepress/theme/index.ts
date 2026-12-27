import type { Theme } from 'vitepress'
import DefaultTheme from 'vitepress/theme-without-fonts'

import Landing from './Landing.vue'
import Layout from './Layout.vue'
import './style.css'

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp: ({ app }) => {
    app.component('Landing', Landing)
  },
} satisfies Theme
