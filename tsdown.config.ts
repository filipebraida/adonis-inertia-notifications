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
    './src/client/core/index.ts',
    './src/client/react/index.ts',
    // In the same list as the other client entries: the core they share
    // (the `toast` facade, the client) is one chunk, one object.
    './src/client/vue/index.ts',
  ],
  outDir: './build',
  external: ['./stubs/main.js', '../stubs/main.js'],
  clean: true,
  format: 'esm',
  minify: 'dce-only',
  fixedExtension: false,
  dts: false,
  treeshake: false,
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
