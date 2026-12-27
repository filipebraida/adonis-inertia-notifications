import { defineConfig } from 'tsdown'

/** Whether a module belongs to the browser client (`src/client/**`). */
const isClientModule = (id: string) => id.replaceAll('\\', '/').includes('/src/client/')

export default defineConfig({
  entry: [
    './index.ts',
    './stubs/main.ts',
    './src/types.ts',
    './src/wire.ts',
    './src/testing/main.ts',
    './providers/notifications_provider.ts',
    './services/main.ts',
    './src/toast/toast_middleware.ts',
    './commands/main.ts',
    './commands/inbox_prune.ts',
    './commands/inbox_unsnooze.ts',
    './commands/inbox_digests_send.ts',
    './commands/inbox_announce.ts',
    './commands/inbox_announcements_withdraw.ts',
    './commands/push_vapid.ts',
    './commands/push_check.ts',
    './commands/push_test.ts',
    './commands/make_inbox_notification.ts',
    // All the client entries in one list: the core they share (the `toast`
    // facade, the client) is one chunk, one object, whichever an app imports.
    './src/client/core/index.ts',
    './src/client/react/index.ts',
    './src/client/vue/index.ts',
    './src/client/entries/toasts.ts',
    './src/client/entries/counts.ts',
    './src/client/entries/item.ts',
    './src/client/entries/realtime.ts',
    './src/client/entries/transmit.ts',
    './src/client/entries/arrival_toasts.ts',
    './src/client/entries/cross_tab.ts',
    './src/client/entries/announcements.ts',
    './src/client/entries/inbox.ts',
    './src/client/entries/preferences.ts',
    './src/client/entries/push.ts',
    './src/client/entries/alerts.ts',
    './src/client/entries/all.ts',
    './src/client/entries/translations_pt_br.ts',
    './src/client/react/entries/toaster.ts',
    './src/client/react/entries/counts.ts',
    './src/client/react/entries/inbox.ts',
    './src/client/react/entries/preferences.ts',
    './src/client/vue/entries/toaster.ts',
    './src/client/vue/entries/counts.ts',
    './src/client/vue/entries/inbox.ts',
    './src/client/vue/entries/preferences.ts',
  ],
  outDir: './build',
  deps: { neverBundle: ['./stubs/main.js', '../stubs/main.js'] },
  clean: true,
  format: 'esm',
  minify: 'dce-only',
  fixedExtension: false,
  dts: false,
  treeshake: true,
  // One file per module: an app's bundler then sees what each component
  // really imports, and splits off what loads on demand (the center's panel)
  // instead of pulling it in through a shared chunk.
  unbundle: true,
  target: 'esnext',
  outputOptions: {
    // The app's Tailwind scans `build/src/client` (the documented `@source`),
    // so a chunk shared by the client entries must land there too, or the
    // classes it holds would never be generated.
    chunkFileNames: (chunk) =>
      chunk.moduleIds.length > 0 && chunk.moduleIds.every(isClientModule)
        ? 'src/client/[name]-[hash].js'
        : '[name]-[hash].js',
  },
})
