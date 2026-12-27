import tailwind from '@tailwindcss/vite'
import { defineConfig, type DefaultTheme } from 'vitepress'

import { baseLayer } from './plugins/base_layer'
import { frameworkBlocks } from './plugins/framework'
import { fromSite } from './plugins/imports'
import { outsideLinks } from './plugins/links'
import { writeLlms } from './plugins/llms'
import { slug } from './plugins/slug'
import { codeTheme } from './theme/code'
import { FRAMEWORK_SCRIPT } from './theme/framework'

const REPO = 'filipebraida/adonis-inertia-notifications'
const BASE = '/adonis-inertia-notifications/'
const SITE = `https://filipe.braida.com.br${BASE}`

type Link = [text: string, page: string]

const group = (text: string, links: Link[]): DefaultTheme.SidebarItem => ({
  text,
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
  sitemap: { hostname: SITE },
  head: [['script', {}, FRAMEWORK_SCRIPT]],
  transformHead: ({ page }) =>
    page === 'index.md' || page === '404.md'
      ? []
      : [['link', { rel: 'alternate', type: 'text/markdown', href: SITE + page }]],
  buildEnd: (config) =>
    writeLlms(config, {
      repo: REPO,
      notes: [
        'For AdonisJS 7 with Inertia 3, in React 19 or Vue 3.5. Notifications are sent with Facteur.',
        'Start with Getting started: the other pages assume its steps are done.',
        'A page shows React and Vue one after the other, each under its name.',
        'The npm package ships the same pages for the version you installed, and a skill that says',
        'which to read: node_modules/adonis-inertia-notifications/skills/adonis-inertia-notifications/SKILL.md',
      ].join('\n'),
    }),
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
      { text: 'Docs', link: '/start/getting-started', activeMatch: '^/(?!reference/|$)' },
      { text: 'Reference', link: '/reference/configuration', activeMatch: '^/reference/' },
      { text: 'GitHub', link: `https://github.com/${REPO}`, noIcon: true },
    ],
    sidebar: [
      group('Start', [
        ['Getting started', '/start/getting-started'],
        ['App setup in detail', '/start/app-setup'],
        ['For coding agents', '/start/coding-agents'],
        ['Coming from inertiaui', '/start/coming-from-inertiaui'],
      ]),
      group('Send', [
        ['Messages', '/sending/messages'],
        ['Toasts from the server', '/sending/toasts'],
        ['Replace, collapse, throttle', '/sending/repeats'],
        ['Announcements', '/sending/announcements'],
        ['Audiences and open tabs', '/sending/announcement-audiences'],
        ['Import existing', '/sending/import'],
      ]),
      group('Interface', [
        ['Ready-made components', '/interface/components'],
        ['The bell', '/interface/bell'],
        ['The notifications page', '/interface/notifications-page'],
        ['The Toaster', '/interface/toaster'],
        ['Error toasts', '/interface/error-toasts'],
        ['Texts and languages', '/interface/texts'],
        ['Icons', '/interface/icons'],
        ['Build your own', '/interface/build-your-own'],
        ['useNotifications', '/interface/use-notifications'],
        ['Item actions', '/interface/item-actions'],
        ['Arrivals and live lists', '/interface/arrivals'],
        ['useToasts', '/interface/use-toasts'],
        ['Building blocks', '/interface/building-blocks'],
      ]),
      group('What people decide', [
        ['Preferences', '/people/preferences'],
        ['The preferences screen', '/people/preferences-screen'],
        ['Pause, snooze, mute', '/people/pause-snooze-mute'],
        ['Digests', '/people/digests'],
        ['Notification hours', '/people/notification-hours'],
        ['Unread only and held mail', '/people/held-mail'],
      ]),
      group('Delivery', [
        ['Realtime', '/delivery/realtime'],
        ['Browser alerts', '/delivery/browser-alerts'],
        ['Web push', '/delivery/web-push'],
        ['Devices and shared computers', '/delivery/push-devices'],
        ['On the device', '/delivery/push-behavior'],
        ['Running web push', '/delivery/push-operations'],
        ['Push troubleshooting', '/delivery/push-troubleshooting'],
      ]),
      group('Operate', [
        ['Production', '/operate/production'],
        ['Testing', '/operate/testing'],
        ['Testing push, digests, announcements', '/operate/testing-features'],
        ['Upgrading', '/operate/upgrading'],
        ['Changelog', '/changelog'],
      ]),
      group('Reference', [
        ['Configuration', '/reference/configuration'],
        ['Client options', '/reference/client-options'],
        ['Text keys', '/reference/text-keys'],
        ['Inbox manager', '/reference/inbox-manager'],
        ['Routes', '/reference/routes'],
        ['Shared prop and types', '/reference/shared-prop'],
        ['Database tables', '/reference/database'],
        ['Commands and errors', '/reference/commands-and-errors'],
      ]),
    ],
  },
})
