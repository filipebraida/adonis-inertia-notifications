import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import adonisjs from '@adonisjs/vite/client'

export default defineConfig({
  plugins: [
    vue(),
    tailwindcss(),
    adonisjs({
      entryPoints: ['inertia/app.ts'],
      // The server entry, built with the app: without it `node ace build`
      // has no server bundle, and every page of the production build fails.
      serverEntryPoints: ['inertia/ssr.ts'],
      reload: ['resources/views/**/*.edge'],
    }),
  ],

  resolve: {
    alias: {
      '~/': `${import.meta.dirname}/inertia/`,
      '@generated': `${import.meta.dirname}/.adonisjs/client/`,
    },
  },

  server: {
    // Its own HMR port, so it runs next to another AdonisJS app (24678 is
    // Vite's default). This only tells the browser where to connect: the dev
    // server listens on `VITE_HMR_PORT` (set in .env.example), the one
    // setting @adonisjs/vite reads for the middleware-mode Vite it creates.
    hmr: { port: 24691 },
    watch: {
      ignored: ['**/storage/**', '**/tmp/**'],
    },
  },
})
