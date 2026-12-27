import tailwind from '@tailwindcss/vite'
import { defineConfig, type DefaultTheme } from 'vitepress'

import { baseLayer } from './plugins/base_layer'
import { frameworkBlocks } from './plugins/framework'
import { fromSite } from './plugins/imports'
import { outsideLinks } from './plugins/links'
import { slug } from './plugins/slug'
import { codeTheme } from './theme/code'
import { FRAMEWORK_SCRIPT } from './theme/framework'

const REPO = 'filipebraida/adonis-inertia-notifications'
const BASE = '/adonis-inertia-notifications/'

type Link = [text: string, page: string]

const group = (text: string, links: Link[]): DefaultTheme.SidebarItem => ({
  text,
  collapsed: true,
  items: links.map(([label, link]) => ({ text: label, link })),
})

export default defineConfig({
  srcDir: '../docs',
  srcExclude: ['superpowers/**'],
  base: BASE,
  cleanUrls: true,
  lang: 'en',
  title: 'adonis-inertia-notifications',
  description:
    'A notification inbox, a bell and toasts for AdonisJS apps that use Inertia, with React or Vue.',
  sitemap: { hostname: `https://filipe.braida.com.br${BASE}` },
  head: [['script', {}, FRAMEWORK_SCRIPT]],
  markdown: {
    theme: codeTheme,
    anchor: { slugify: slug },
    config: (md) => {
      frameworkBlocks(md)
      outsideLinks(md, REPO)
    },
  },
  vite: {
    plugins: [fromSite(), baseLayer(), tailwind()],
  },
  themeConfig: {
    search: { provider: 'local' },
    outline: { level: [2, 3], label: 'On this page' },
    editLink: {
      pattern: `https://github.com/${REPO}/edit/main/docs/:path`,
      text: 'Edit on GitHub',
    },
    footer: {
      message: 'MIT license',
      copyright: 'For AdonisJS 7 with Inertia, in React 19 or Vue 3.5',
    },
    nav: [
      { text: 'Docs', link: '/getting-started', activeMatch: '^/(?!reference|$)' },
      { text: 'Reference', link: '/reference' },
      { text: 'GitHub', link: `https://github.com/${REPO}`, noIcon: true },
    ],
    sidebar: [
      group('Start', [
        ['Getting started', '/getting-started'],
        ['Coming from inertiaui', '/coming-from-inertiaui'],
      ]),
      group('Send', [
        ['Sending notifications', '/sending'],
        ['Item lifecycle', '/item-lifecycle'],
        ['Announcements', '/announcements'],
      ]),
      group('Interface', [
        ['Ready-made components', '/components'],
        ['Build your own', '/custom-ui'],
        ['Translations and icons', '/translations-and-icons'],
      ]),
      group('What people decide', [
        ['Preferences and pause', '/preferences-and-pause'],
        ['Digests and hours', '/digests-and-hours'],
      ]),
      group('Delivery', [
        ['Realtime', '/realtime'],
        ['Browser alerts and web push', '/web-push'],
      ]),
      group('Operate', [
        ['Production', '/production'],
        ['Testing', '/testing'],
        ['Upgrading', '/migration'],
        ['Changelog', `https://github.com/${REPO}/blob/main/CHANGELOG.md`],
      ]),
      group('Reference', [['Reference', '/reference']]),
    ],
  },
})
